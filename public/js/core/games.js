// A player's own games as compact records, and the reader for PGN files with
// many games. A record holds the moves, what the engine found, and how the
// player came to each move:
//   { id, at, site, you, result, level | (against, own?, rating?), opening?, fen?, from?, moves, times?, undone?, tries?, helped?, study? }
// own and rating are the player's and the opponent's rating at that time.
import { INITIAL_FEN, applyMove, gameEnd, keyOf, moveFromSan, playUci, positionFromFen } from './chess.js';
import { hashKey } from './hash.js';
import { openingAt } from './openings.js';
import { scoreFromNumber } from './score.js';
import { parseComment, parsePgn } from '../../vendor/chessops/pgn.js';

// ------------------------------------------------- what the engine found

const MOST = 9000; // centipawns; anything above stands for a mate
const scoreToNumber = (s) => (s === undefined ? '' : s.mate !== undefined ? Math.sign(s.mate) * (10000 - Math.abs(s.mate)) : Math.max(-MOST, Math.min(MOST, s.cp)));

/** "34/12 e2e4 e7e5": the score, the second-best score and the best line. */
const packEval = (e) => (e?.score ? [`${scoreToNumber(e.score)}${e.second ? `/${scoreToNumber(e.second)}` : ''}`, ...(e.line ?? [])].join(' ') : '');
function unpackEval(text) {
  if (!text) return {};
  const [scores, ...line] = text.split(' ');
  const [score, second] = scores.split('/');
  return { score: scoreFromNumber(score), second: scoreFromNumber(second), line };
}

/**
 * Packs a study into one string. Full lines are kept only where `keep` asks
 * for them; elsewhere the best move, or just the score, is enough.
 * @param {(index: number) => number} keep how many moves of the line to keep
 */
export const packStudy = (evals, keep) => evals.map((e, i) => {
  const moves = keep(i);
  return packEval({ score: e.score, second: moves > 1 ? e.second : undefined, line: e.line?.slice(0, moves) });
}).join('|');
export const unpackStudy = (text) => text.split('|').map(unpackEval);
export { packEval, unpackEval };

// ------------------------------------------------------------ PGN files

/** "600+5" -> seconds a game takes per player, or undefined for daily and unknown time controls. */
function clockOf(text) {
  const m = /^(\d+)(?:\+(\d+(?:\.\d+)?))?$/.exec(text ?? '');
  return m ? { base: Number(m[1]), increment: Number(m[2] ?? 0) } : undefined;
}

/** Splits a PGN file into games and reads their headers. Moves are read later, only for the games that are kept. */
export function readPgnFile(text) {
  return parsePgn(text).filter((g) => g.moves.children.length).map((game) => {
    const h = (name) => game.headers.get(name);
    const variant = (h('Variant') ?? 'standard').toLowerCase();
    const at = `${(h('UTCDate') ?? h('Date') ?? '').replace(/\./g, '-')}T${h('UTCTime') ?? '00:00:00'}Z`;
    return {
      game,
      white: h('White') ?? '?',
      black: h('Black') ?? '?',
      result: h('Result'),
      at: Number.isNaN(Date.parse(at)) ? '' : at, // some files write 2026.??.??
      clock: clockOf(h('TimeControl')),
      standard: ['standard', 'chess', 'from position', 'fromposition'].includes(variant),
      link: [h('Link'), h('Site')].find((s) => /^https?:/.test(s ?? '')),
    };
  });
}

/** Player names with the number of games each, the most frequent first. */
export function playersIn(entries) {
  const counts = new Map();
  for (const e of entries) for (const name of [e.white, e.black]) if (name !== '?') counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
}

/** Turns one entry of readPgnFile into a record, or undefined when it cannot be used. */
export function recordFrom(entry, name) {
  const { game, clock } = entry;
  const you = entry.white === name ? 'white' : entry.black === name ? 'black' : undefined;
  const result = { '1-0': 1, '0-1': 0, '1/2-1/2': 0.5 }[entry.result];
  if (!you || !entry.standard || result === undefined) return undefined;
  const fen = game.headers.get('FEN');
  let pos;
  try {
    pos = positionFromFen(fen ?? INITIAL_FEN);
  } catch {
    return undefined;
  }
  const moves = [];
  const left = [];
  let opening;
  for (const node of game.moves.mainline()) {
    const move = moveFromSan(pos, node.san);
    if (!move) break;
    const step = applyMove(pos, move);
    pos = step.pos;
    moves.push(step.uci);
    left.push(node.comments?.map((c) => parseComment(c).clock).find((c) => c !== undefined));
    if (moves.length <= 24) opening = openingAt(keyOf(pos))?.name ?? opening;
  }
  if (moves.length < 16) return undefined; // too short to show anything
  // Seconds used per move, from the clock times that Lichess and Chess.com write down.
  const times = left.map((now, i) => (now === undefined ? undefined : Math.max(0, Math.round((left[i - 2] ?? clock?.base ?? now) - now + (i > 1 ? clock?.increment ?? 0 : 0)))));
  const ratingOf = (color) => Number(game.headers.get(color === 'white' ? 'WhiteElo' : 'BlackElo')) || undefined;
  return {
    // The same game in another file gets the same id. Links would not do: some files give all games the same one.
    id: hashKey([entry.at, entry.white, entry.black, ...moves].join(' ')),
    at: entry.at,
    you,
    result: you === 'white' ? result : 1 - result,
    own: ratingOf(you),
    rating: ratingOf(you === 'white' ? 'black' : 'white'),
    site: /lichess\.org/.test(entry.link ?? '') ? 'lichess' : /chess\.com/.test(entry.link ?? '') ? 'chesscom' : 'pgn',
    against: you === 'white' ? entry.black : entry.white,
    opening,
    ...(fen && fen !== INITIAL_FEN ? { fen } : {}),
    moves: moves.join(' '),
    ...(times.some((t) => t !== undefined) ? { times } : {}),
  };
}

/** The position after each move of a record, starting with the first position. */
export function positionsOf(record) {
  const out = [positionFromFen(record.fen ?? INITIAL_FEN)];
  for (const uci of record.moves.split(' ')) out.push(playUci(out.at(-1), uci).pos);
  return out;
}

export const isOver = (pos) => Boolean(gameEnd(pos));
