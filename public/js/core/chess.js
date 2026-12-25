// Chess rules helpers on top of chessops. Everything else in the app talks to
// this file rather than to chessops directly.
import { Chess, castlingSide, normalizeMove } from '../../vendor/chessops/chess.js';
import { chessgroundDests } from '../../vendor/chessops/compat.js';
import { INITIAL_FEN, makeFen, parseFen } from '../../vendor/chessops/fen.js';
import { makeSan, makeSanAndPlay, parseSan } from '../../vendor/chessops/san.js';
import { makeSquare, makeUci, opposite, parseUci } from '../../vendor/chessops/util.js';
import { hashKey } from './hash.js';

export { INITIAL_FEN, opposite, makeSquare };

const FEN_PROBLEMS = {
  ERR_FEN: 'That does not look like a FEN. It should have a board, a side to move and castling rights.',
  ERR_BOARD: 'The board part of the FEN is not valid.',
  ERR_TURN: 'The side to move must be "w" or "b".',
  ERR_CASTLING: 'The castling part of the FEN is not valid.',
  ERR_EP_SQUARE: 'The en passant square is not valid.',
  ERR_HALFMOVES: 'The half-move counter is not valid.',
  ERR_FULLMOVES: 'The move number is not valid.',
  ERR_EMPTY: 'The board is empty.',
  ERR_KINGS: 'Each side needs exactly one king.',
  ERR_OPPOSITE_CHECK: 'The side that just moved is in check, so this position cannot happen.',
  ERR_PAWNS_ON_BACKRANK: 'Pawns cannot stand on the first or last rank.',
};

/** Parses a FEN into a position, or throws an Error with a readable message. */
export function positionFromFen(fen) {
  const setup = parseFen(fen.trim());
  const result = setup.isOk ? Chess.fromSetup(setup.value) : setup;
  if (result.isErr) throw new Error(FEN_PROBLEMS[result.error.message] ?? 'That position is not valid.');
  return result.value;
}

export const startPosition = () => Chess.default();
export const fenOf = (pos) => makeFen(pos.toSetup());
/** Key that is equal for equal positions, whatever moves led to them. */
export const keyOf = (pos) => hashKey(makeFen(pos.toSetup(), { epd: true }));
export const destsOf = (pos) => chessgroundDests(pos);

/** UCI as Stockfish writes it: castling is the king moving two squares. */
export function uciOf(pos, move) {
  const side = castlingSide(pos, move);
  if (!side) return makeUci(move);
  const rank = pos.turn === 'white' ? 0 : 56;
  return makeSquare(move.from) + makeSquare(rank + (side === 'h' ? 6 : 2));
}

/** Legal move for a UCI string, or undefined. Accepts both castling styles. */
export function moveFromUci(pos, uci) {
  const parsed = parseUci(uci);
  if (!parsed) return undefined;
  const move = normalizeMove(pos, parsed);
  return pos.isLegal(move) ? move : undefined;
}

export const moveFromSan = (pos, san) => parseSan(pos, san.replace(/[!?]+$/, '').replace(/0/g, 'O'));

/** Plays a UCI move on a copy: { pos, san, uci } or undefined if illegal. */
export function playUci(pos, uci) {
  const move = moveFromUci(pos, uci);
  if (!move) return undefined;
  return applyMove(pos, move);
}

export function applyMove(pos, move) {
  const next = pos.clone();
  const uci = uciOf(pos, move);
  const san = makeSanAndPlay(next, move);
  return { pos: next, san, uci };
}

export const sanOf = (pos, uci) => {
  const move = moveFromUci(pos, uci);
  return move ? makeSan(pos, move) : undefined;
};

/** Turns an engine line into [{ san, uci, fen, number, turn }]. Stops at the first illegal move. */
export function lineToSan(fen, ucis, limit = 40) {
  let pos = positionFromFen(fen);
  const out = [];
  for (const uci of ucis.slice(0, limit)) {
    const step = playUci(pos, uci);
    if (!step) break;
    out.push({ san: step.san, uci: step.uci, fen: fenOf(step.pos), number: pos.fullmoves, turn: pos.turn });
    pos = step.pos;
  }
  return out;
}

/** True when the move takes a pawn to the last rank, so a piece must be chosen. */
export function needsPromotion(pos, uci) {
  const move = parseUci(uci);
  if (!move || move.promotion) return false;
  const piece = pos.board.get(move.from);
  const rank = move.to >> 3;
  return piece?.role === 'pawn' && (rank === 0 || rank === 7);
}

/**
 * Has the game ended here? `keys` are the position keys since the start,
 * including this one, for the repetition rule.
 */
export function gameEnd(pos, keys = []) {
  if (pos.isCheckmate()) return { winner: opposite(pos.turn), reason: 'checkmate' };
  if (pos.isStalemate()) return { winner: undefined, reason: 'stalemate' };
  if (pos.isInsufficientMaterial()) return { winner: undefined, reason: 'insufficient material' };
  if (pos.halfmoves >= 100) return { winner: undefined, reason: 'the fifty-move rule' };
  const last = keys.at(-1);
  if (last && keys.filter((k) => k === last).length >= 3) return { winner: undefined, reason: 'threefold repetition' };
  return undefined;
}

export const VALUE = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 0 };
const START_COUNT = { queen: 1, rook: 2, bishop: 2, knight: 2, pawn: 8 };

/** Captured pieces per side and who is ahead in material. */
export function material(pos) {
  const count = (color, role) => pos.board.pieces(color, role).size();
  const taken = { white: [], black: [] };
  let balance = 0;
  for (const role of ['queen', 'rook', 'bishop', 'knight', 'pawn']) {
    const w = count('white', role);
    const b = count('black', role);
    balance += (w - b) * VALUE[role];
    // Pieces each side has captured from the other.
    for (let i = b; i < START_COUNT[role]; i++) taken.white.push(role);
    for (let i = w; i < START_COUNT[role]; i++) taken.black.push(role);
  }
  return { taken, balance };
}

export const resultText = (winner) => (winner === 'white' ? '1-0' : winner === 'black' ? '0-1' : '1/2-1/2');
