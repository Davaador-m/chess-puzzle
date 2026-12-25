import './browser.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { playUci, positionFromFen } from '../public/js/core/chess.js';
import { countPuzzles, findPuzzle, loadPuzzleIndex, parsePuzzle, pickPuzzle, puzzleIndex } from '../public/js/core/puzzles.js';
import { THEME_GROUPS, themeHint, themeName } from '../public/js/core/themes.js';

let index;
const read = (shard) => readFileSync(new URL(`../public/data/puzzles/${shard.file}`, import.meta.url), 'utf8').trim().split('\n');
before(async () => (index = await loadPuzzleIndex()));

test('the index matches the files', () => {
  let total = 0;
  const ids = new Set();
  for (const shard of index.shards) {
    const lines = read(shard);
    assert.equal(lines.length, shard.count, shard.file);
    total += lines.length;
    for (const line of lines) ids.add(line.slice(0, line.indexOf(';')));
  }
  assert.equal(total, index.total);
  assert.equal(ids.size, total, 'no puzzle appears twice');
});

test('a sample of 5,600 puzzles is legal, and the mates really are mates', () => {
  let mates = 0;
  for (const shard of index.shards) {
    const lines = read(shard);
    for (let i = 0; i < 100; i++) {
      const line = lines[Math.floor((i / 100) * lines.length)];
      if (!line) continue;
      const puzzle = parsePuzzle(line, index);
      assert.ok(puzzle.rating >= shard.rating && puzzle.rating < shard.rating + 50 || shard === index.shards.at(-1), puzzle.id);
      assert.ok(puzzle.moves.length >= 2 && puzzle.moves.length % 2 === 0, `${puzzle.id} ends on the solver's move`);
      let pos = positionFromFen(puzzle.fen);
      for (const uci of puzzle.moves) {
        const step = playUci(pos, uci);
        assert.ok(step, `${puzzle.id}: ${uci}`);
        pos = step.pos;
      }
      if (puzzle.themes.includes('mate')) {
        mates++;
        assert.ok(pos.isCheckmate(), `${puzzle.id} should end in mate`);
      }
    }
  }
  assert.ok(mates > 1000);
});

test('picking respects rating, theme, opening and what was seen', async () => {
  for (const rating of [600, 1500, 2600]) {
    const puzzle = await pickPuzzle({ rating });
    assert.ok(Math.abs(puzzle.rating - rating) <= 125, `${puzzle.rating} for ${rating}`);
  }
  assert.ok((await pickPuzzle({ rating: 1500, theme: 'smotheredMate' })).themes.includes('smotheredMate'));
  assert.match((await pickPuzzle({ rating: 1500, opening: 'Caro-Kann Defense' })).opening, /^Caro-Kann_Defense/);
  const first = await pickPuzzle({ rating: 1500, random: () => 0.5 });
  const second = await pickPuzzle({ rating: 1500, random: () => 0.5, seen: new Set([first.id]) });
  assert.notEqual(first.id, second.id);
  assert.equal(await pickPuzzle({ rating: 1500, theme: 'noSuchTheme' }), undefined);
});

test('a missed puzzle can be found again', async () => {
  const puzzle = await pickPuzzle({ rating: 1800 });
  assert.deepEqual(await findPuzzle(puzzle.id, puzzle.rating), puzzle);
  assert.equal(await findPuzzle('zzzzz', 1800), undefined);
});

test('every theme on offer has a name, an explanation and puzzles', () => {
  for (const theme of THEME_GROUPS.flatMap((g) => g.themes)) {
    assert.ok(themeName(theme) && themeHint(theme), theme);
    assert.ok(countPuzzles({ theme }) > 0, `${theme} has no puzzles`);
  }
  assert.ok(countPuzzles({ opening: 'Sicilian Defense' }) > countPuzzles({ opening: 'Sicilian Defense: Najdorf Variation' }));
  assert.equal(countPuzzles(), puzzleIndex.value.total);
});
