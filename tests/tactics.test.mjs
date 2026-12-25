import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.mjs';
import { moveFromUci, positionFromFen } from '../public/js/core/chess.js';
import { bestCapture, exchangeGain, explainLine } from '../public/js/core/tactics.js';

const explain = (fen, line, known) => explainLine(positionFromFen(fen), line.split(' '), known);
const gain = (fen, uci) => {
  const pos = positionFromFen(fen);
  return exchangeGain(pos.board, moveFromUci(pos, uci));
};

test('exchanges are counted to the end', () => {
  assert.equal(gain('4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', 'd1d5'), 3, 'a free knight');
  assert.equal(gain('4k3/8/4p3/3n4/8/8/8/3RK3 w - - 0 1', 'd1d5'), -2, 'a guarded one');
  assert.equal(gain('3rk3/8/4p3/3n4/2P5/8/8/3RK3 w - - 0 1', 'c4d5'), 2, 'a pawn takes a knight and is taken back; the rooks stay out of it');
  assert.equal(gain('4k3/8/8/3p4/8/3R4/3R4/4K3 w - - 0 1', 'd3d5'), 1, 'help from behind');
});

test('the best capture leaves out moves that are not allowed', () => {
  assert.equal(bestCapture(positionFromFen('4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1'), 'white').gain, 3);
  // The rook is pinned to its king and may not take the knight.
  assert.equal(bestCapture(positionFromFen('4k3/4r3/8/8/n3R3/8/8/4K3 w - - 0 1'), 'white')?.gain ?? 0, 0);
});

// Puzzles from the Lichess database; their tags confirm the names. [kind, what falls, position, line]
const PUZZLES = [
  ['fork', 'queen', 'rnb2rk1/pp3p1p/3p4/2bNp2p/4q3/P3P3/1PPB1PPP/R2Q1RK1 w - - 1 15', 'd5f6 g8h8 f6e4'],
  ['fork', 'rook', '3qk2r/1b1pbpp1/2p1pn1p/4N3/1P2n3/1QN1P1P1/3P1PBP/B4RK1 b k - 6 17', 'e4d2 b3d1 d2f1'],
  ['pin', 'queen', 'r1bqkb1r/pp1p1ppp/2n2n2/4N3/2P5/2Q5/PP2PPPP/RNB1KB1R b KQkq - 0 6', 'f8b4 c1g5 b4c3'],
  ['skewer', 'rook', 'r3k3/4bpQ1/pq1p1n2/4p1B1/R1PnP1r1/1pNP4/1P3PPP/5RK1 w q - 2 20', 'g7h8 e8d7 h8a8'],
  ['discovered', 'queen', 'rnb4r/pp2pkbp/2p2np1/8/3q4/3B4/PPP2PPP/RNBQ1RK1 w - - 0 9', 'd3g6 h7g6 d1d4'],
  ['trapped', 'queen', 'r2qr1k1/1ppbbppp/p2p4/4n2Q/3NP3/2P5/PPB2PPP/RNB1R1K1 b - - 0 15', 'd7g4 h5g4 e5g4'],
  ['defender', 'bishop', 'r3kb1r/pp1n1ppp/4pn2/2pq2B1/3P2b1/2P2N2/PP2BPPP/RN1Q1RK1 b kq - 1 8', 'g4f3 e2f3 d5g5'],
  ['deflection', 'queen', '4Q3/5qk1/5rp1/p2p4/8/1P5P/P5P1/4R1K1 b - - 0 36', 'f6f1 e1f1 f7e8'],
  ['hanging', 'rook', '5b2/p4P2/6kP/8/2p3P1/P2r4/1P1R4/5R1K b - - 4 40', 'd3d2'],
  ['promotion', undefined, 'R7/P5kp/6p1/Nn6/1P6/3p4/r6P/5K2 w - - 0 41', 'a8g8 g7g8 a7a8q'],
  ['sacrifice', undefined, 'r4k1r/5p1p/1q3np1/1pb2N2/3p4/1Q1P4/PP2R1PP/4R1K1 w - - 0 25', 'e2e7 c5e7 e1e7 b6e6 e7e6'],
];
for (const [kind, target, fen, line] of PUZZLES) {
  test(`${kind}${target ? ` that wins a ${target}` : ''}: ${fen.split(' ')[0]}`, () => {
    const found = explain(fen, line);
    assert.equal(found.kind, kind);
    if (target) assert.equal(found.target, target);
    assert.ok(found.gain >= 2);
  });
}

test('mates come first, but a long one is told by its beginning', () => {
  assert.deepEqual(explain('rk5r/p4Q1p/2B1b2p/2bp4/3q4/7P/PPP2PP1/R5K1 w - - 0 21', 'f7b7', { mate: 1 }).kind, 'mate');
  const fork = PUZZLES[0];
  assert.equal(explain(fork[2], fork[3], { mate: 9 }).kind, 'fork');
  assert.equal(explain(fork[2], fork[3], { mate: 2 }).kind, 'mate');
});

test('taking back is not the same as taking for free', () => {
  const fen = 'r2qk2r/pp3p2/2nb1B1p/2p1p3/4P3/5P2/PPP1BP1P/R2QK2R b KQkq - 0 13';
  assert.equal(explain(fen, 'd8f6').kind, 'hanging');
  assert.equal(explain(fen, 'd8f6', { lastTo: 45 }).kind, 'recapture'); // f6
});

test('a move in between does not hide what was free already', () => {
  // White can take on b4 at once; the exchange on e6 only comes first.
  const found = explain('r2qk2r/ppp2ppp/2npb2n/4p3/1bB1P3/2P2N2/PP1P1PPP/RNBQK2R w KQkq - 1 7', 'c4e6 f7e6 c3b4 c6b4 e1g1');
  assert.equal(found.kind, 'hanging');
  assert.equal(found.target, 'bishop');
  assert.equal(found.uci, 'c3b4');
});

test('a free pawn counts when more follows', () => {
  const found = explain('rnbqk1nr/pppp1ppp/8/2b1p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', 'f3e5 b8c6 e5f3 d7d5 e4d5 c6d4 f3d4 c5d4');
  assert.equal(found.kind, 'hanging');
  assert.equal(found.target, 'pawn');
});

test('a win counts once the captures are over, even if pawns go back later', () => {
  const found = explain('1r3rk1/pb3ppp/4pq2/1pp3B1/3PQ2P/P7/1PP2PP1/3R1RK1 b - - 1 18', 'b7e4 g5f6 g7f6 d4c5 e4f5 d1d7 h7h5');
  assert.equal(found.kind, 'hanging');
  assert.equal(found.target, 'queen');
  assert.ok(found.gain >= 2);
});

test('threats of mate and busy defenders have their own names', () => {
  // Qc4 threatens Qf7 mate, so Black has to give a piece.
  assert.equal(explain('r1b1kb1r/1p4p1/2p2pnp/p3p3/4P1q1/PBQ1BN2/1PP2PPP/3R1RK1 w kq - 4 16', 'c3c4 g4e6 c4e6 c8e6 b3e6 f8e7 d1d3 h6h5').kind, 'threat');
  // Rxd5: the knight guards the bishop, but taking back would lose the rook on g6.
  const busy = explain('5rk1/1p3pp1/p1n3R1/3B4/3r3P/2N5/PP6/4R2K b - - 0 30', 'd4d5 g6g7 g8g7 c3d5 f8d8 e1g1 g7f8 d5e3');
  assert.equal(busy.kind, 'busy');
  assert.equal(busy.target, 'bishop');
});

test('a quiet line wins nothing', () => {
  assert.equal(explain('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e2e4 e7e5 g1f3 b8c6').kind, 'quiet');
});
