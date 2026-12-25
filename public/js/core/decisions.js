// Turns a studied game into the decisions one player made: what there was to
// see on the board, whether it was seen, and why a move went wrong.
import { INITIAL_FEN, gameEnd, moveFromUci, opposite, playUci, positionFromFen } from './chess.js';
import { winPercent } from './score.js';
import { attackersOf, bestCapture, exchangeGain, explainLine } from './tactics.js';

/** How games are studied. levels.json was made with the same settings, so they have to change together. */
export const STUDY = { lines: 2, limit: { nodes: 100000 }, hash: 16, threads: 1, keep: 10 };

/** Points of winning chances (0-100) that make a slip, or a present from the opponent, worth talking about. */
export const BIG = 10;
const REAL_GAIN = 2; // in pawns
const OPENING_PLIES = 20;
const NEAR_MATE = 3;

/** Moves that win something at once. Every other win needs looking ahead. */
const SIMPLE = ['hanging', 'recapture'];
const isTactic = (e) => e.kind === 'mate' || (e.gain >= REAL_GAIN && e.kind !== 'quiet' && e.kind !== 'pawn');

function phaseOf(pos, ply) {
  const { board } = pos;
  if (board.occupied.diff(board.pawn).diff(board.king).size() <= 6) return 'endgame';
  return ply < OPENING_PLIES ? 'opening' : 'middlegame';
}

const mateFor = (color, score) => (score?.mate === undefined ? undefined : color === 'white' ? score.mate : -score.mate);

/** Score of a position that needs no search, because the game is over there. */
function endScore(pos) {
  const end = gameEnd(pos);
  if (!end) return undefined;
  return end.winner ? { mate: end.winner === 'white' ? 1 : -1 } : { cp: 0 };
}

/** What kind of move it is, to find out which ones a player tends to overlook. */
function traitsOf(pos, uci) {
  const move = moveFromUci(pos, uci);
  const role = pos.board.getRole(move.from);
  const forward = (pos.turn === 'white' ? 1 : -1) * ((move.to >> 3) - (move.from >> 3));
  const across = Math.abs((move.to & 7) - (move.from & 7));
  const after = pos.clone();
  after.play(move);
  const capture = pos.board[opposite(pos.turn)].has(move.to);
  const check = after.isCheck();
  return { role, capture, check, quiet: !capture && !check, back: forward < 0, long: role !== 'knight' && Math.max(Math.abs(forward), across) >= 4 };
}

/**
 * Everything one player decided in a game.
 * @param {{ fen?: string, moves: string[], evals: Array<{ score?, line?: string[] }>, times?: number[] }} game
 *   evals: one per position, starting with the first; times: seconds per move, of both sides
 * @param {'white'|'black'} color
 * @param {{ from?: number, helped?: number[], first?: Map<number, { uci: string, eval: object }> }} [options]
 *   from: moves before this one were set up, not played; helped: moves played with a hint;
 *   first: what was played before a take-back, which shows what the player really saw
 */
export function decisionsOf(game, color, { from = 0, helped = [], first = new Map() } = {}) {
  const them = opposite(color);
  const own = (score) => (color === 'white' ? winPercent(score) : 100 - winPercent(score));
  let pos = positionFromFen(game.fen ?? INITIAL_FEN);
  const base = (pos.fullmoves - 1) * 2 + (pos.turn === 'black' ? 1 : 0);
  const out = [];
  let last; // the move before: { to, captured }
  let hadMate = false;
  let slipped = false;
  for (let i = 0; i < game.moves.length; i++) {
    const move = moveFromUci(pos, game.moves[i]);
    if (!move) break;
    const following = pos.clone();
    following.play(move);
    if (pos.turn === color) {
      const now = game.evals[i];
      const time = game.times?.[i] ?? undefined;
      const attempt = first.get(i);
      const played = attempt?.uci ?? game.moves[i];
      const mate = mateFor(color, now?.score);
      const near = mate > 0 && mate <= NEAR_MATE;
      if (i >= from && !helped.includes(i) && now?.line?.length) {
        const next = attempt?.eval ?? game.evals[i + 1];
        const score = next?.score ?? endScore(attempt ? playUci(pos, attempt.uci).pos : following);
        if (!score) break; // the study ends here
        const before = own(now.score);
        const best = now.line[0];
        const loss = played === best ? 0 : Math.max(0, before - own(score));
        const d = { ply: i, number: base + i, phase: phaseOf(pos, base + i), before, loss, time, played, best, slipped };
        const see = () => (d.idea ??= explainLine(pos, now.line, { mate, lastTo: last?.captured ? last.to : undefined }));

        // Something of ours could simply be taken.
        const threat = !pos.isCheck() && bestCapture(pos, them);
        if (threat && threat.gain >= REAL_GAIN) d.threat = { met: loss < BIG };

        // The opponent has just gone wrong: was there something to see, and was it seen?
        const gift = i > from && game.evals[i - 1]?.score ? before - own(game.evals[i - 1].score) : 0;
        if (gift >= BIG && isTactic(see()) && d.idea.kind !== 'recapture') d.chance = { gift, found: loss < gift / 2 };

        if (near && !hadMate) {
          see();
          d.mate = { in: mate, found: played === best || mateFor(color, score) > 0 };
        }
        if (loss >= BIG || d.mate?.found === false) d.error = causeOf(pos, played, next, score, color, see(), now.line[0]);
        slipped = loss >= BIG;
        out.push(d);
      }
      hadMate = near;
    }
    last = { to: move.to, captured: pos.board[opposite(pos.turn)].has(move.to) };
    pos = following;
  }
  return out;
}

/**
 * Why a move was wrong.
 * kind: 'loose' (something could simply be taken), 'trick' (it allowed a tactic or a mate),
 *   'missed' (there was something to win) or 'drift' (no single reason)
 * traits: the move that was overlooked, the player's own or the opponent's
 */
function causeOf(pos, played, next, score, color, idea, best) {
  const them = opposite(color);
  const move = moveFromUci(pos, played);
  const after = pos.clone();
  after.play(move);
  if (next?.line?.length) {
    const took = pos.board[them].has(move.to);
    const reply = explainLine(after, next.line, { mate: mateFor(them, score), lastTo: took ? move.to : undefined });
    // Being taken back is no trick, unless more is lost than was taken.
    const net = reply.kind === 'recapture' ? -exchangeGain(pos.board, move) : reply.gain;
    if (reply.kind === 'mate' || (isTactic(reply) && net >= REAL_GAIN)) {
      const simple = SIMPLE.includes(reply.kind);
      const uci = reply.uci ?? next.line[0];
      return { kind: simple ? 'loose' : 'trick', reply, uci, why: simple ? whyLoose(pos, move, reply, them) : undefined, traits: traitsOf(after, uci) };
    }
  }
  if (isTactic(idea)) return { kind: 'missed', uci: idea.uci ?? best, traits: traitsOf(pos, idea.uci ?? best) };
  return { kind: 'drift' };
}

/** How a piece came to be free: it moved 'into' danger, a threat was 'ignored', or the move 'uncovered' it. */
function whyLoose(pos, move, reply, them) {
  const square = reply.targetSquare;
  if (square === move.to) return 'into';
  const takes = [...attackersOf(pos.board, square, them)].map((from) => exchangeGain(pos.board, { from, to: square }));
  return Math.max(0, ...takes) >= REAL_GAIN ? 'ignored' : 'uncovered';
}
