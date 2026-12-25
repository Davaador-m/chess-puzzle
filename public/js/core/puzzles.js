// Puzzle files: an index plus one text file per 50 rating points.
import { signal } from '../lib.js';
import { plain } from './openings.js';

const DATA = new URL('../../data/puzzles/', import.meta.url).href;

/** Set once the index has loaded. */
export const puzzleIndex = signal(undefined);
let indexPromise;
const shardCache = new Map();

export function loadPuzzleIndex() {
  indexPromise ??= fetch(`${DATA}index.json`)
    .then((r) => {
      if (!r.ok) throw new Error('The puzzle files could not be loaded.');
      return r.json();
    })
    .then((index) => {
      const codeOf = new Map(Object.entries(index.themes).map(([code, name]) => [name, code]));
      const themeTotals = {};
      const families = new Map();
      for (const shard of index.shards) {
        for (const [code, n] of Object.entries(shard.themes)) themeTotals[index.themes[code]] = (themeTotals[index.themes[code]] || 0) + n;
      }
      index.openings.forEach((tag, i) => families.set(tag, i));
      puzzleIndex.value = { ...index, codeOf, themeTotals };
      return puzzleIndex.value;
    });
  return indexPromise;
}

function loadShard(file) {
  if (!shardCache.has(file)) {
    const promise = fetch(DATA + file).then((r) => {
      if (!r.ok) throw new Error('A puzzle file could not be loaded.');
      return r.text().then((t) => t.split('\n'));
    });
    promise.catch(() => shardCache.delete(file));
    shardCache.set(file, promise);
    if (shardCache.size > 12) shardCache.delete(shardCache.keys().next().value); // keep memory small
  }
  return shardCache.get(file);
}

export function parsePuzzle(line, index) {
  const [id, fen, moves, rating, themeCodes, opening] = line.split(';');
  return {
    id,
    fen,
    moves: moves.split(' '),
    rating: Number(rating),
    themes: (themeCodes.match(/../g) ?? []).map((c) => index.themes[c]),
    opening: opening === '' || opening === undefined ? '' : index.openings[Number(opening)],
  };
}

/** Lichess tag for an opening name: "Queen's Gambit: Exchange" -> "queens gambit exchange". */
const tagText = (tag) => plain(tag.replace(/_/g, ' '));

/** Indexes of all opening tags that belong to an opening name (family or first-level variation). */
export function openingTagsFor(name) {
  const index = puzzleIndex.value;
  if (!index || !name) return [];
  const wanted = plain(name.split(',')[0]);
  const out = [];
  index.openings.forEach((tag, i) => {
    const text = tagText(tag);
    if (text === wanted || text.startsWith(`${wanted} `)) out.push(i);
  });
  return out;
}

/** How many puzzles match a filter, over all ratings. */
export function countPuzzles({ theme, opening } = {}) {
  const index = puzzleIndex.value;
  if (!index) return 0;
  if (opening) {
    const tags = openingTagsFor(opening);
    return index.shards.reduce((sum, s) => sum + tags.reduce((n, t) => n + (s.openings[t] || 0), 0), 0);
  }
  return theme ? index.themeTotals[theme] || 0 : index.total;
}

/**
 * Picks a random puzzle near a rating.
 * @param {{ rating: number, theme?: string, opening?: string, seen?: Set<string>, random?: () => number }} filter
 */
export async function pickPuzzle({ rating, theme, opening, seen = new Set(), random = Math.random }) {
  const index = await loadPuzzleIndex();
  const code = theme ? index.codeOf.get(theme) : undefined;
  if (theme && !code) return undefined;
  const tags = opening ? new Set(openingTagsFor(opening).map(String)) : undefined;

  const amount = (shard) => {
    let n = shard.count;
    if (code) n = Math.min(n, shard.themes[code] || 0);
    if (tags) n = Math.min(n, [...tags].reduce((sum, t) => sum + (shard.openings[t] || 0), 0));
    return n;
  };
  // Closest rating bands first; widen until something fits.
  const shards = index.shards
    .map((shard) => ({ shard, distance: Math.abs(shard.rating + 25 - rating), amount: amount(shard) }))
    .filter((s) => s.amount > 0)
    .sort((a, b) => a.distance - b.distance);

  for (let reach = 75; shards.length; reach *= 1.8) {
    const near = shards.filter((s) => s.distance <= reach && !s.empty);
    while (near.length) {
      // Weight by how many matching puzzles a band holds.
      let r = random() * near.reduce((sum, s) => sum + s.amount, 0);
      const pick = near.find((s) => (r -= s.amount) < 0) ?? near[0];
      const lines = (await loadShard(pick.shard.file)).filter((line) => {
        const f = line.split(';');
        if (seen.has(f[0])) return false;
        if (code && !hasCode(f[4], code)) return false;
        return !tags || tags.has(f[5]);
      });
      if (lines.length) return parsePuzzle(lines[Math.floor(random() * lines.length)], index);
      pick.empty = true;
      near.splice(near.indexOf(pick), 1);
    }
    if (reach > 4000) return undefined;
  }
  return undefined;
}

function hasCode(codes, code) {
  for (let i = 0; i < codes.length; i += 2) if (codes[i] === code[0] && codes[i + 1] === code[1]) return true;
  return false;
}

/** Finds specific puzzles again, for retrying missed ones. */
export async function findPuzzle(id, rating) {
  const index = await loadPuzzleIndex();
  const band = Math.floor(rating / 50) * 50;
  const shard = index.shards.find((s) => s.rating === band);
  if (!shard) return undefined;
  const line = (await loadShard(shard.file)).find((l) => l.startsWith(`${id};`));
  return line && parsePuzzle(line, index);
}
