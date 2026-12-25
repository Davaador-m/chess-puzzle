import './browser.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fenOf, gameEnd, keyOf, lineToSan, material, needsPromotion, playUci, positionFromFen, sanOf, startPosition } from '../public/js/core/chess.js';

const play = (fen, ...ucis) => ucis.reduce((pos, uci) => playUci(pos, uci).pos, fen ? positionFromFen(fen) : startPosition());

test('castling works as king two squares or king takes rook, and is written the UCI way', () => {
  const ready = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1';
  for (const [typed, uci, san] of [['e1g1', 'e1g1', 'O-O'], ['e1h1', 'e1g1', 'O-O'], ['e1c1', 'e1c1', 'O-O-O'], ['e1a1', 'e1c1', 'O-O-O']]) {
    const step = playUci(positionFromFen(ready), typed);
    assert.equal(step.uci, uci);
    assert.equal(step.san, san);
  }
});

test('castling through check is refused', () => {
  assert.equal(playUci(positionFromFen('4k3/8/8/8/8/5r2/8/4K2R w K - 0 1'), 'e1g1'), undefined);
});

test('en passant is only possible on the very next move', () => {
  const pos = play(undefined, 'e2e4', 'a7a6', 'e4e5', 'd7d5');
  assert.equal(sanOf(pos, 'e5d6'), 'exd6');
  assert.equal(sanOf(playUci(playUci(pos, 'h2h3').pos, 'h7h6').pos, 'e5d6'), undefined);
});

test('promotion asks for a piece only when a pawn reaches the last rank', () => {
  const pos = positionFromFen('7k/P7/8/8/8/8/6p1/K7 w - - 0 1');
  assert.equal(needsPromotion(pos, 'a7a8'), true);
  assert.equal(needsPromotion(pos, 'a7a8n'), false);
  assert.equal(needsPromotion(pos, 'a1a2'), false);
  assert.equal(playUci(pos, 'a7a8n').san, 'a8=N');
});

test('every way a game can end is recognised', () => {
  assert.deepEqual(gameEnd(play(undefined, 'f2f3', 'e7e5', 'g2g4', 'd8h4')), { winner: 'black', reason: 'checkmate' });
  assert.equal(gameEnd(positionFromFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).reason, 'stalemate');
  assert.equal(gameEnd(positionFromFen('7k/8/6K1/8/8/8/8/6N1 w - - 0 1')).reason, 'insufficient material');
  assert.equal(gameEnd(positionFromFen('7k/8/6K1/8/8/8/8/6R1 w - - 100 90')).reason, 'the fifty-move rule');
  assert.equal(gameEnd(startPosition()), undefined);
  const keys = [];
  let pos = startPosition();
  keys.push(keyOf(pos));
  for (const uci of ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']) {
    assert.equal(gameEnd(pos, keys), undefined);
    pos = playUci(pos, uci).pos;
    keys.push(keyOf(pos));
  }
  assert.equal(gameEnd(pos, keys).reason, 'threefold repetition');
});

test('equal positions share a key, whatever moves led to them', () => {
  assert.equal(keyOf(play(undefined, 'e2e4', 'e7e5', 'g1f3', 'b8c6')), keyOf(play(undefined, 'g1f3', 'b8c6', 'e2e4', 'e7e5')));
  assert.notEqual(keyOf(play(undefined, 'e2e3', 'e7e5')), keyOf(play(undefined, 'e2e4', 'e7e5')));
});

test('a bad FEN gives a readable message', () => {
  for (const [fen, words] of [['hello', /FEN/], ['8/8/8/8/8/8/8/8 w - - 0 1', /empty/i], ['8/8/8/8/8/8/8/K7 w - - 0 1', /king/], ['4k3/8/8/8/8/8/4R3/4K3 w - - 0 1', /in check/]]) {
    assert.throws(() => positionFromFen(fen), words, fen);
  }
});

test('captured pieces and material balance', () => {
  const { taken, balance } = material(play(undefined, 'e2e4', 'd7d5', 'e4d5', 'd8d5', 'b1c3', 'd5a5'));
  assert.deepEqual(taken, { white: ['pawn'], black: ['pawn'] });
  assert.equal(balance, 0);
  assert.equal(material(positionFromFen('4k3/8/8/8/8/8/8/Q3K3 w - - 0 1')).balance, 9);
});

test('engine lines become readable moves and stop at anything illegal', () => {
  const line = lineToSan(fenOf(startPosition()), ['e2e4', 'e7e5', 'g1f3', 'a1a8', 'b8c6']);
  assert.deepEqual(line.map((m) => m.san), ['e4', 'e5', 'Nf3']);
  assert.deepEqual([line[2].number, line[2].turn], [2, 'white']);
});
