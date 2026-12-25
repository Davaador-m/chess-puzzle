// What a line of moves achieves, in the words players use: a fork, a pin, a
// piece left hanging. The engine says how good a move is; this says why.
import { attacks, between, bishopAttacks, kingAttacks, knightAttacks, pawnAttacks, ray, rookAttacks } from '../../vendor/chessops/attacks.js';
import { SquareSet } from '../../vendor/chessops/squareSet.js';
import { VALUE, moveFromUci, opposite, uciOf } from './chess.js';

const SLIDERS = ['bishop', 'rook', 'queen'];
/** Pawns' worth that makes something a real win: more than a pawn, or the exchange. */
const REAL_GAIN = 2;
const LINE_PLIES = 9;
const SHORT_MATE = 3;

// ------------------------------------------------------------- exchanges

/** Pieces of a colour that attack a square. Pass a smaller `occupied` to look through pieces that have left. */
export function attackersOf(board, square, color, occupied = board.occupied) {
  return rookAttacks(square, occupied).intersect(board.rooksAndQueens())
    .union(bishopAttacks(square, occupied).intersect(board.bishopsAndQueens()))
    .union(knightAttacks(square).intersect(board.knight))
    .union(kingAttacks(square).intersect(board.king))
    .union(pawnAttacks(opposite(color), square).intersect(board.pawn))
    .intersect(board[color])
    .intersect(occupied);
}

/** Pieces that may not leave the line to their own king: Map from square to that line. */
function pinsOn(board, color) {
  const pins = new Map();
  const king = board.kingOf(color);
  if (king === undefined) return pins;
  const snipers = rookAttacks(king, SquareSet.empty()).intersect(board.rooksAndQueens())
    .union(bishopAttacks(king, SquareSet.empty()).intersect(board.bishopsAndQueens()))
    .intersect(board[opposite(color)]);
  for (const sniper of snipers) {
    const blockers = between(king, sniper).intersect(board.occupied);
    const only = blockers.singleSquare();
    if (only !== undefined && board[color].has(only)) pins.set(only, ray(king, sniper));
  }
  return pins;
}

/** Like attackersOf, without the pieces that are pinned to their king. */
function freeAttackers(board, square, color, occupied, pins) {
  let set = attackersOf(board, square, color, occupied);
  for (const [pinned, line] of pins) if (set.has(pinned) && !line.has(square)) set = set.without(pinned);
  return set;
}

function cheapest(board, set) {
  for (const role of ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king']) {
    const square = set.intersect(board[role]).first();
    if (square !== undefined) return { square, role };
  }
  return undefined;
}

/**
 * What a move wins, in pawns, when both sides then keep taking on its square.
 * Below zero when the piece can be taken there at a profit.
 */
export function exchangeGain(board, move) {
  const piece = board.get(move.from);
  const them = opposite(piece.color);
  let occupied = board.occupied.without(move.from);
  let captured = board.getRole(move.to);
  if (!captured && piece.role === 'pawn' && (move.from & 7) !== (move.to & 7)) {
    captured = 'pawn'; // en passant
    occupied = occupied.without(move.to + (piece.color === 'white' ? -8 : 8));
  }
  occupied = occupied.with(move.to);
  const gains = [(captured ? VALUE[captured] : 0) + (move.promotion ? VALUE[move.promotion] - 1 : 0)];
  let standing = VALUE[move.promotion ?? piece.role];
  const pins = { [piece.color]: pinsOn(board, piece.color), [them]: pinsOn(board, them) };
  for (let side = them; ; side = opposite(side)) {
    const next = cheapest(board, freeAttackers(board, move.to, side, occupied, pins[side]));
    if (!next) break;
    const rest = occupied.without(next.square);
    // A king cannot take what is still protected.
    if (next.role === 'king' && freeAttackers(board, move.to, opposite(side), rest, pins[opposite(side)]).nonEmpty()) break;
    gains.push(standing - gains.at(-1));
    standing = VALUE[next.role];
    occupied = rest;
  }
  for (let i = gains.length - 1; i > 0; i--) gains[i - 1] = -Math.max(-gains[i - 1], gains[i]);
  return gains[0];
}

/** The most a side wins by simply taking something, if it were its move: { gain, from, to } or undefined. */
export function bestCapture(pos, color) {
  const { board } = pos;
  const legal = color === pos.turn ? pos.allDests() : undefined;
  const pins = pinsOn(board, color);
  let best;
  for (const to of board[opposite(color)].diff(board.king)) {
    for (const from of freeAttackers(board, to, color, board.occupied, pins)) {
      if (legal && !legal.get(from)?.has(to)) continue;
      const last = to >> 3 === 0 || to >> 3 === 7;
      const promotion = last && board.getRole(from) === 'pawn' ? 'queen' : undefined;
      const gain = exchangeGain(board, { from, to, promotion });
      if (gain > 0 && (!best || gain > best.gain)) best = { gain, from, to };
    }
  }
  return best;
}

export function balance(board, color) {
  let sum = 0;
  for (const role in VALUE) sum += VALUE[role] * (board.pieces(color, role).size() - board.pieces(opposite(color), role).size());
  return sum;
}

/** Material for `color` once the side to move has taken what is free. */
function settled(pos, color) {
  const next = bestCapture(pos, pos.turn)?.gain ?? 0;
  return balance(pos.board, color) + (pos.turn === color ? next : -next);
}

// ----------------------------------------------------------------- lines

/** Plays a line: [{ before, after, move, piece, captured }] */
function walk(pos, ucis) {
  const steps = [];
  for (const uci of ucis.slice(0, LINE_PLIES)) {
    const move = moveFromUci(pos, uci);
    if (!move) break;
    const piece = pos.board.get(move.from);
    const castling = pos.board[piece.color].has(move.to);
    const after = pos.clone();
    after.play(move);
    const enPassant = piece.role === 'pawn' && !pos.board.has(move.to) && (move.from & 7) !== (move.to & 7);
    steps.push({ before: pos, after, move, piece, castling, captured: castling ? undefined : enPassant ? 'pawn' : pos.board.getRole(move.to) });
    pos = after;
  }
  return steps;
}

/**
 * What the side to move achieves with a line.
 * @param {string[]} line moves in UCI, best play for both sides
 * @param {{ mate?: number, lastTo?: number }} [known] mate: moves until checkmate; lastTo: the square
 *   where the other side has just captured something
 * @returns {{ kind: string, gain: number, role?: string, square?: number, target?: string, targetSquare?: number, plies?: number, uci?: string }}
 *   kind: mate | threat | recapture | hanging | busy | fork | double | pin | skewer | discovered |
 *   trapped | defender | deflection | promotion | sacrifice | combination | pawn | quiet
 *   uci: the move that wins something, if it is not the first one of the line
 */
export function explainLine(pos, line, { mate, lastTo } = {}) {
  const steps = walk(pos, line);
  const [first] = steps;
  if (!first) return { kind: 'quiet', gain: 0 };
  const mover = { role: first.piece.role, square: first.move.to };
  if (!(mate > 0)) return motifOf(pos, steps, mover, lastTo);
  // Nobody sees a long mate, so say what starts it.
  const start = mate > SHORT_MATE ? motifOf(pos, steps, mover, lastTo) : undefined;
  return start && !['quiet', 'pawn', 'combination', 'promotion'].includes(start.kind) ? start : { kind: 'mate', gain: 0, mate, ...mover };
}

/** The motif by which a line wins material. */
function motifOf(pos, steps, mover, lastTo) {
  const us = pos.turn;
  const [first] = steps;
  const start = balance(pos.board, us);
  const levels = steps.map((s) => settled(s.after, us) - start);
  const gain = lasting(steps, levels);
  if (gain < 1) return { kind: 'quiet', gain, ...mover };

  const firstGain = first.castling ? 0 : exchangeGain(pos.board, first.move);
  if (first.captured && firstGain >= Math.min(REAL_GAIN, gain)) {
    const base = { gain, role: first.piece.role, square: first.move.to, target: first.captured, targetSquare: first.move.to, plies: 1 };
    if (lastTo === first.move.to) return { ...base, kind: 'recapture' };
    if (gain < REAL_GAIN) return { ...base, kind: 'pawn' };
    const pinned = pinnedGuard(first);
    if (pinned) return { ...base, kind: 'pin' };
    return { ...base, kind: 'hanging', guarded: attackersOf(pos.board, first.move.to, opposite(us)).nonEmpty() };
  }
  if (gain < REAL_GAIN) return { kind: 'pawn', gain, ...mover };

  // Something was free already, and the first move only came in between.
  const taking = steps[2];
  if (taking?.captured && isFree(pos, taking)) return { kind: 'hanging', gain, role: taking.piece.role, square: taking.move.to, target: taking.captured, targetSquare: taking.move.to, plies: 1, uci: uciOf(pos, taking.move) };

  // Look at the first own move, then at the later ones: a check may only prepare the fork.
  for (let i = 0; i < steps.length; i += 2) {
    const found = motifAt(steps, i, us);
    if (found) return { gain, plies: i + 1, ...found };
    const step = steps[i];
    if (step.move.promotion) return { kind: 'promotion', gain, plies: i + 1, role: 'pawn', square: step.move.to };
    if (!i && firstGain >= 0 && threatensMate(step.after, us)) return { kind: 'threat', gain, plies: 1, ...mover };
    // A guarded piece is taken, and taking back would cost more.
    if (!i && VALUE[first.captured] >= 3 && steps[1] && steps[1].move.to !== first.move.to) return { ...mover, kind: 'busy', gain, plies: 1, target: first.captured, targetSquare: first.move.to };
    if (i && step.captured && exchangeGain(step.before.board, step.move) >= REAL_GAIN) break; // the win itself
  }
  if (first.captured === 'pawn' && firstGain >= 1) return { kind: 'hanging', gain, role: first.piece.role, square: first.move.to, target: 'pawn', targetSquare: first.move.to, plies: 1 };
  if (first.piece.role === 'pawn' && steps.some((s, i) => i % 2 === 0 && s.move.promotion)) return { kind: 'promotion', gain, ...mover };
  if (firstGain <= -REAL_GAIN) return { kind: 'sacrifice', gain, ...mover };
  return { kind: 'combination', gain, ...mover };
}

/** What a line wins for good. A pawn or two may go back later, so the balance counts once the captures are over. */
function lasting(steps, levels) {
  const end = levels.at(-1);
  const won = steps.findIndex((s, i) => i % 2 === 0 && s.captured);
  const calm = steps.findIndex((s, i) => won >= 0 && i > won && i % 2 === 0 && !s.captured && !s.move.promotion && !s.after.isCheck());
  return end >= 1 && calm > 0 ? Math.max(end, levels[calm - 1]) : end;
}

/** The capture made later in a line could have been made at once, and would have won as much. */
function isFree(pos, { move, piece, captured }) {
  const now = pos.board.get(move.from);
  return now?.role === piece.role && now.color === piece.color && pos.board.getRole(move.to) === captured
    && pos.dests(move.from).has(move.to) && exchangeGain(pos.board, move) >= REAL_GAIN;
}

/** With one more move in a row, `color` would give checkmate. */
function threatensMate(pos, color) {
  if (pos.isCheck()) return false;
  const next = pos.clone();
  next.turn = color;
  next.epSquare = undefined;
  for (const [from, tos] of next.allDests()) {
    for (const to of tos) {
      const after = next.clone();
      after.play({ from, to, promotion: next.board.getRole(from) === 'pawn' && (to < 8 || to >= 56) ? 'queen' : undefined });
      if (after.isCheckmate()) return true;
    }
  }
  return false;
}

/** A capture that only works because the piece guarding the square is pinned. */
function pinnedGuard({ before, move, piece }) {
  const them = opposite(piece.color);
  const guards = attackersOf(before.board, move.to, them, before.board.occupied.without(move.from));
  if (guards.isEmpty()) return false;
  const pins = pinsOn(before.board, them);
  return [...guards].some((g) => pins.has(g) && !pins.get(g).has(move.to)) && [...guards].every((g) => (pins.has(g) && !pins.get(g).has(move.to)) || VALUE[before.board.getRole(g)] > 3 || before.board.king.has(g));
}

const worth = (board, square) => (board.king.has(square) ? 100 : VALUE[board.getRole(square)]);

/** Which motif the own move at `i` uses, judged by what the line wins next. */
function motifAt(steps, i, us) {
  const step = steps[i];
  const { move, after } = step;
  const them = opposite(us);
  const board = after.board;
  const role = move.promotion ?? step.piece.role;
  const reply = steps[i + 1];
  const next = steps[i + 2];
  const at = { role, square: move.to };
  if (step.castling) return undefined;

  const hit = attacks({ color: us, role }, move.to, board.occupied);
  // Targets worth more than the attacker, or free to take.
  const targets = [...hit.intersect(board[them])].filter((sq) => board.king.has(sq) || VALUE[board.getRole(sq)] > VALUE[role] || (VALUE[board.getRole(sq)] >= 3 && exchangeGain(board, { from: move.to, to: sq }) >= REAL_GAIN));

  const wins = next?.captured && VALUE[next.captured] >= 3 ? next.move.to : undefined;
  const winner = next?.move.from;

  // Another piece attacks through the square this one has left.
  const opened = openedLines(step, us).filter(({ target }) => board.king.has(target) || target === wins);
  if (opened.length) {
    const check = opened.find(({ target }) => board.king.has(target));
    if (check && wins !== undefined) return { ...at, kind: 'discovered', target: next.captured, targetSquare: wins };
    if (!check && winner === opened[0].from) return { ...at, kind: 'discovered', target: next.captured, targetSquare: wins };
  }

  if (wins === undefined) return undefined;
  const target = { target: next.captured, targetSquare: wins };
  // Where the piece that falls stood when the threat was made. It may have moved since, to sell itself dearly.
  const moved = reply?.move.to === wins;
  const victim = moved ? reply.move.from : wins;
  const pins = pinsOn(board, them);

  if (targets.length >= 2 && targets.includes(victim) && (winner === move.to || moved)) return { ...at, ...target, kind: 'fork' };

  // The front piece steps aside and the one behind it falls.
  if (winner === move.to && SLIDERS.includes(role) && reply && hit.has(reply.move.from) && ray(move.to, reply.move.from).has(wins) && between(move.to, wins).has(reply.move.from)) return { ...at, ...target, kind: 'skewer' };

  // The piece that falls could not leave its line, or the one guarding it could not.
  if (pins.has(victim) && hit.has(victim)) return { ...at, ...target, kind: 'pin' };
  if (!moved && (pins.has(victim) || pinnedGuard(next))) return { ...at, ...target, kind: 'pin' };
  if (SLIDERS.includes(role) && hit.has(victim) && !board.king.has(victim)) {
    const behind = attacks({ color: us, role }, move.to, board.occupied.without(victim)).diff(hit).intersect(ray(move.to, victim)).intersect(board[them]).first();
    if (behind !== undefined && worth(board, behind) > VALUE[board.getRole(victim)]) return { ...at, ...target, kind: 'pin' };
  }

  // What protected it has been taken, or drawn away.
  const guards = attackersOf(step.before.board, wins, them);
  if (!moved && step.captured && guards.has(move.to)) return { ...at, ...target, kind: 'defender' };
  if (isTrapped(after, victim, us)) return { ...at, ...target, kind: 'trapped' };

  // Different pieces attack two things, and only one can be saved.
  if (!after.isCheck()) {
    const free = [...board[them].diff(board.king).diff(board.pawn)].filter((sq) => [...attackersOf(board, sq, us)].some((from) => exchangeGain(board, { from, to: sq }) >= REAL_GAIN));
    if (free.length >= 2 && free.includes(victim)) return { ...at, ...target, kind: 'double' };
  }
  if (moved) return undefined;
  if (reply && guards.has(reply.move.from) && !attackersOf(next.before.board, wins, them).has(reply.move.to) && (reply.move.to === move.to || hit.has(reply.move.from))) return { ...at, ...target, kind: 'deflection' };
  return undefined;
}

/** Lines of the own sliders that a move has opened: [{ from, target }] */
function openedLines({ before, after, move, piece }, us) {
  const out = [];
  const enemies = after.board[opposite(us)];
  for (const from of after.board[us].intersect(after.board.sliders()).without(move.to)) {
    const slider = after.board.get(from);
    const fresh = attacks(slider, from, after.board.occupied).diff(attacks(slider, from, before.board.occupied));
    for (const target of fresh.intersect(enemies)) if (ray(from, target).has(move.from)) out.push({ from, target, role: piece.role });
  }
  return out;
}

/** The piece on `square` is attacked and loses material wherever it goes. */
function isTrapped(pos, square, by) {
  const { board } = pos;
  const role = board.getRole(square);
  if (!role || role === 'king' || role === 'pawn' || pos.isCheck()) return false; // in check, nothing can run away
  if (!attackersOf(board, square, by).nonEmpty()) return false;
  if (Math.max(...[...attackersOf(board, square, by)].map((from) => exchangeGain(board, { from, to: square }))) < REAL_GAIN) return false;
  for (const to of pos.dests(square)) if (exchangeGain(board, { from: square, to }) > -REAL_GAIN) return false;
  return true;
}
