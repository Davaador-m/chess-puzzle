// Measures how strong the computer levels are. The levels play each other and
// Stockfish limited to fixed ratings (UCI_Elo); the results are then fitted to
// one rating scale. It uses the app's own move choice (public/js/core/bots.js).
//
// Usage: node tools/calibrate-bots.mjs [games per pair] [games at once] [bots.json]
// bots.json: a list like LEVELS, to try out other settings.
import { readFileSync } from 'node:fs';
import { LEVELS, chooseMove, searchFor } from '../public/js/core/bots.js';
import { INITIAL_FEN, applyMove, gameEnd, keyOf, moveFromSan, playUci, startPosition } from '../public/js/core/chess.js';
import { parseInfo } from '../public/js/core/engine.js';
import { startEngine } from './uci.mjs';

const games = Number(process.argv[2]) || 30;
const parallel = Number(process.argv[3]) || 8;
const bots = process.argv[4] ? JSON.parse(readFileSync(process.argv[4], 'utf8')) : LEVELS.filter((b) => b.slack);
const MAX_PLIES = 240;

/** Stockfish picks its limited move at depth 1 + skill, so searching deeper changes nothing. */
function fixedRating(elo) {
  const e = (elo - 1320) / (3190 - 1320);
  const skill = Math.max(0, Math.min(19, ((37.2473 * e - 40.8525) * e + 22.2943) * e - 0.311438));
  return { name: `Stockfish at ${elo}`, elo, fixed: true, depth: Math.floor(skill) + 2 };
}
const players = [...bots.map((b) => ({ ...b })), ...[1320, 1500, 1700, 1900, 2100, 2300, 2500, 2700].map(fixedRating)];

const names = JSON.parse(readFileSync(new URL('../public/data/openings/names.json', import.meta.url), 'utf8')).names;
const starts = names.filter((n) => Math.abs(n[4]) < 70).map((n) => n[2].split(' ')).filter((sans) => sans.length >= 4 && sans.length <= 8);

async function pickMove(engine, player, moves, turn) {
  const { lines, limit } = player.fixed ? { lines: 1, limit: { depth: player.depth } } : searchFor(player);
  const found = [];
  const answer = await engine.ask(`setoption name MultiPV value ${lines}\nposition fen ${INITIAL_FEN} moves ${moves.join(' ')}\ngo depth ${limit.depth}`, 'bestmove', (line) => {
    if (!line.startsWith('info ') || !line.includes(' pv ')) return;
    const info = parseInfo(line);
    if (info.bound && found[info.multipv - 1]) return;
    if (turn === 'black') for (const k in info.score) info.score[k] = -info.score[k];
    found[info.multipv - 1] = info;
  });
  const best = answer.split(' ')[1];
  return player.fixed ? best : chooseMove(player, { lines: found.filter(Boolean), best }, turn);
}

/** Plays one game; returns White's score. */
async function playGame(engines, white, black, sans) {
  let pos = startPosition();
  const moves = [];
  const keys = [keyOf(pos)];
  const apply = (step) => {
    pos = step.pos;
    moves.push(step.uci);
    keys.push(keyOf(pos));
  };
  for (const san of sans) apply(applyMove(pos, moveFromSan(pos, san)));
  [white, black].forEach((p, i) => engines[i].send(`ucinewgame\nsetoption name UCI_LimitStrength value ${Boolean(p.fixed)}${p.fixed ? `\nsetoption name UCI_Elo value ${p.elo}` : ''}`));
  for (;;) {
    const end = gameEnd(pos, keys);
    if (end || moves.length > MAX_PLIES) return !end?.winner ? 0.5 : end.winner === 'white' ? 1 : 0;
    const i = pos.turn === 'white' ? 0 : 1;
    apply(playUci(pos, await pickMove(engines[i], i ? black : white, moves, pos.turn)));
  }
}

// Everyone meets the players expected to be nearest in strength.
const order = [...players].sort((a, b) => a.elo - b.elo);
const pairs = [];
order.forEach((p, i) => {
  for (const q of order.slice(i + 1, i + 4)) if (!(p.fixed && q.fixed)) pairs.push([p, q]);
});
const jobs = pairs.flatMap(([a, b], n) => Array.from({ length: games }, (_, i) => ({ white: i % 2 ? b : a, black: i % 2 ? a : b, sans: starts[((i >> 1) * 7919 + n * 104729) % starts.length] })));
const total = jobs.length;
const played = [];
const t0 = Date.now();
await Promise.all(Array.from({ length: Math.min(parallel, total) }, async () => {
  const engines = await Promise.all([0, 1].map(() => startEngine('stockfish-19-lite-single', { Hash: 16 })));
  for (let job; (job = jobs.shift()); ) played.push({ ...job, score: await playGame(engines, job.white, job.black, job.sans) });
  engines.forEach((e) => e.quit());
}));

// Fit ratings to all results at once; the fixed ones stay where they are.
const rating = new Map(players.map((p) => [p, p.elo]));
const expected = (a, b) => 1 / (1 + 10 ** ((rating.get(b) - rating.get(a)) / 400));
let info;
for (let round = 0; round < 400; round++) {
  const push = new Map(players.map((p) => [p, 0]));
  info = new Map(players.map((p) => [p, 1e-9]));
  for (const { white, black, score } of played) {
    const e = expected(white, black);
    push.set(white, push.get(white) + score - e);
    push.set(black, push.get(black) - score + e);
    for (const p of [white, black]) info.set(p, info.get(p) + e * (1 - e));
  }
  for (const p of players) if (!p.fixed) rating.set(p, rating.get(p) + Math.max(-100, Math.min(100, (0.7 * push.get(p) * (400 / Math.LN10)) / info.get(p))));
}

console.log(`${total} games in ${((Date.now() - t0) / 1000).toFixed(0)}s\n`);
for (const p of [...players].sort((a, b) => rating.get(a) - rating.get(b))) {
  if (p.fixed) continue;
  const error = (1.96 * (400 / Math.LN10)) / Math.sqrt(info.get(p));
  const against = pairs.filter((x) => x.includes(p)).map((x) => {
    const q = x[0] === p ? x[1] : x[0];
    const list = played.filter((g) => (g.white === p && g.black === q) || (g.white === q && g.black === p)).map((g) => (g.white === p ? g.score : 1 - g.score));
    return `${q.fixed ? q.elo : q.name} ${Math.round((100 * list.reduce((a, b) => a + b, 0)) / list.length)}%`;
  });
  console.log(`${String(Math.round(rating.get(p))).padStart(5)} ±${String(Math.round(error)).padEnd(4)} ${p.name.padEnd(22)} (now ${p.elo})   ${against.join(', ')}`);
}
