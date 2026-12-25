import './browser.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effect } from '../public/js/lib.js';
import { GameTree, keysTo, pathTo } from '../public/js/core/tree.js';

const PGN = `[Event "Club night"]
[White "Ann"]
[Black "Bo"]
[Result "1-0"]

1. e4 { [%clk 0:05:00] best by test } e5 2. Nf3 d6 $6 3. d4 Bg4 (3... exd4 4. Nxd4 (4. Qxd4 Nc6) 4... Nf6) 4. dxe5 1-0`;

test('a PGN with comments, clocks, marks and nested side lines survives a round trip', () => {
  const tree = GameTree.fromPgn(GameTree.fromPgn(PGN).toPgn());
  assert.equal(tree.headers.White, 'Ann');
  assert.deepEqual(tree.mainline().map((n) => n.san), ['e4', 'e5', 'Nf3', 'd6', 'd4', 'Bg4', 'dxe5']);
  const [e4, , , d6, d4] = tree.mainline();
  assert.equal(e4.comment, 'best by test');
  assert.equal(e4.clock, 300);
  assert.deepEqual(d6.nags, [6]);
  const side = d4.children[1];
  assert.equal(side.san, 'exd4');
  assert.deepEqual(side.children.map((n) => n.san), ['Nxd4', 'Qxd4']);
  assert.equal(side.children[0].children[0].san, 'Nf6');
});

test('evaluations are saved with the moves', () => {
  const tree = new GameTree();
  tree.addLine(tree.root, ['e2e4', 'e7e5']);
  tree.mainline()[0].score = { cp: 35 };
  tree.mainline()[1].score = { mate: -3 };
  const again = GameTree.fromPgn(tree.toPgn()).mainline();
  assert.deepEqual(again.map((n) => n.score), [{ cp: 35 }, { mate: -3 }]);
});

test('a game from a set position keeps its start', () => {
  const fen = '7k/P7/8/8/8/8/6p1/K7 b - - 0 40';
  const tree = new GameTree(fen);
  tree.addLine(tree.root, ['h8g7', 'a7a8q']);
  const again = GameTree.fromPgn(tree.toPgn());
  assert.equal(again.root.fen, fen);
  assert.deepEqual(again.mainline().map((n) => [n.san, n.ply]), [['Kg7', 80], ['a8=Q', 81]]);
});

test('broken games give a clear message and keep what is legal', () => {
  assert.throws(() => GameTree.fromPgn('this is not chess'), /No moves found/);
  assert.throws(() => GameTree.fromPgn('1. e5 e4'), /"e5" is not a legal move/);
  assert.throws(() => GameTree.fromPgn('[Variant "Atomic"]\n\n1. e4 *'), /Only standard chess/);
  const partly = GameTree.fromPgn('1. e4 e5 2. Ke3 Nc6 *');
  assert.equal(partly.mainline().length, 2);
  assert.match(partly.problem, /move 2.*Ke3/);
});

test('the same move is not added twice, and illegal moves are not added', () => {
  const tree = new GameTree();
  const a = tree.add(tree.root, 'e2e4');
  assert.equal(tree.add(tree.root, 'e2e4'), a);
  assert.equal(tree.add(tree.root, 'e2e5'), undefined);
  assert.equal(tree.root.children.length, 1);
});

test('side lines can become the main line, and lines can be deleted', () => {
  const tree = new GameTree();
  tree.addLine(tree.root, ['e2e4', 'e7e5']);
  const c4 = tree.add(tree.root, 'c2c4');
  assert.equal(tree.isMainline(c4), false);
  tree.promote(c4, true);
  assert.equal(tree.mainline()[0], c4);
  assert.equal(tree.remove(c4), tree.root);
  assert.deepEqual(tree.mainline().map((n) => n.san), ['e4', 'e5']);
  assert.deepEqual(pathTo(tree.last()).map((n) => n.uci), ['e2e4', 'e7e5']);
  assert.equal(keysTo(tree.last()).length, 3);
});

// Regression: a view that adds a move while drawing must not redraw forever.
test('changing a tree does not subscribe the caller to it', () => {
  let runs = 0;
  const stop = effect(() => {
    if (++runs > 5) throw new Error('endless loop');
    const tree = new GameTree();
    tree.addSan(tree.root, 'e4');
  });
  stop();
  assert.equal(runs, 1);
});
