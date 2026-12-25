import './browser.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { applyMove, keyOf, moveFromSan, startPosition } from '../public/js/core/chess.js';
import { bookAt, library, lineText, loadBook, loadLibrary, newPart, openingOf, searchOpenings, shortName, tailText } from '../public/js/core/openings.js';
import { canTest, mastery, masteryOf, pickLines, progressOf, recordLine, sharedPlies } from '../public/js/core/trainer.js';
import { GameTree } from '../public/js/core/tree.js';

before(() => Promise.all([loadLibrary(), loadBook()]));
const find = (text) => searchOpenings(text)[0];
const DAY = 86400000;

test('every named variation is legal and stored under its own position', () => {
  const all = [...library.value.byId.values()];
  assert.ok(all.length > 3500, `${all.length} variations`);
  for (const o of all) {
    let pos = startPosition();
    for (const san of o.sans) {
      const move = moveFromSan(pos, san);
      assert.ok(move, `${o.name}: ${san}`);
      pos = applyMove(pos, move).pos;
    }
    assert.equal(keyOf(pos), o.id, o.name);
    assert.ok(o.score, `${o.name} has no evaluation`);
  }
});

test('the game statistics add up and every move in them is legal', () => {
  const lines = readFileSync(new URL('../public/data/openings/book.txt', import.meta.url), 'utf8').trim().split('\n');
  assert.ok(lines.length > 50000);
  const tree = new GameTree();
  const seen = new Set();
  let checked = 0;
  const walk = (node, depth) => {
    if (seen.has(node.key)) return;
    seen.add(node.key);
    const book = bookAt(node); // throws on an illegal move
    if (!book) return;
    checked++;
    assert.equal(book.white + book.draws + book.black, book.games);
    assert.ok(book.moves.reduce((n, m) => n + m.games, 0) <= book.games);
    if (depth) for (const m of book.moves.slice(0, 5)) walk(tree.add(node, m.uci), depth - 1);
  };
  walk(tree.root, 6);
  assert.ok(checked > 2000, `${checked} positions checked`);
  assert.equal(bookAt(tree.root).moves[0].san, 'e4');
});

test('search works by name, code, moves, and without accents', () => {
  assert.match(find('najdorf').name, /Najdorf/);
  assert.equal(find('B90').eco, 'B90');
  assert.match(find('1. e4 c6 2. d4 d5 3. e5').name, /^Caro-Kann Defense: Advance/);
  assert.match(find('grunfeld').name, /^Grünfeld/);
  assert.deepEqual(searchOpenings('no such opening'), []);
  assert.deepEqual(searchOpenings(''), []);
});

test('the opening name follows the moves, also when they come in another order', () => {
  const tree = new GameTree();
  const italian = tree.addSanLine(tree.root, ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
  assert.equal(openingOf(italian).name, 'Italian Game');
  const other = new GameTree();
  assert.equal(openingOf(other.addSanLine(other.root, ['Nf3', 'Nc6', 'e4', 'e5', 'Bc4'])).name, 'Italian Game');
  assert.equal(openingOf(tree.addSanLine(italian, ['a6', 'a3', 'h6', 'h3'])).name, 'Italian Game');
  assert.equal(openingOf(tree.root), undefined);
});

test('names and lines are shortened without losing what matters', () => {
  assert.equal(lineText(['e4', 'c5', 'Nf3']), '1. e4 c5 2. Nf3');
  assert.equal(lineText(['c5', 'Nf3'], 1), '1… c5 2. Nf3');
  assert.equal(tailText(['e4', 'c5']), '1. e4 c5');
  assert.equal(tailText(['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6']), '4. Nxd4 Nf6 5. Nc3 a6');
  const family = library.value.byFamily.get('Sicilian Defense');
  const english = family.openings.find((o) => o.variation === 'Najdorf Variation, English Attack');
  assert.equal(newPart(english, find('najdorf')), 'English Attack');
  assert.equal(newPart(english, undefined), english.name);
  assert.equal(shortName(family.main), 'Main position');
});

test('a family is studied by the side that chooses it', () => {
  const side = (name) => library.value.byFamily.get(name).side;
  assert.deepEqual(['Sicilian Defense', 'French Defense', 'Ruy Lopez', 'Italian Game', 'English Opening'].map(side), ['black', 'black', 'white', 'white', 'white']);
});

test('tests ask for due lines first, then new popular ones, grouped by their moves', () => {
  mastery.value = {};
  const { openings } = library.value.byFamily.get('French Defense');
  const now = Date.now();
  const lines = openings.filter((o) => canTest(o, 'black'));
  const rare = lines.at(-1);
  recordLine(rare, 'black', true, now - 5 * DAY); // due again after one day
  recordLine(lines[0], 'black', true, now); // not due yet
  const picked = pickLines(openings, 'black', 6, now);
  assert.equal(picked.length, 6);
  assert.ok(picked.includes(rare));
  assert.ok(!picked.includes(lines[0]));
  assert.ok(picked.includes(lines[1]));
  const text = picked.map((o) => o.sans.join(' '));
  assert.deepEqual(text, [...text].sort());
  assert.equal(sharedPlies(['e4', 'e6', 'd4'], ['e4', 'e6', 'Nf3']), 2);
});

test('clean runs glaze a tile step by step, a slip sets it back', () => {
  mastery.value = {};
  const line = find('caro-kann advance');
  for (let i = 0; i < 7; i++) recordLine(line, 'black', true);
  assert.equal(masteryOf(line.id, 'black').level, 5);
  assert.equal(progressOf([line], 'black'), 1);
  recordLine(line, 'black', false);
  assert.equal(masteryOf(line.id, 'black').level, 3);
  assert.equal(masteryOf(line.id, 'white'), undefined);
  mastery.value = {};
});
