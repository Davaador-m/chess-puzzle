// Opening names, master statistics and the family/variation library.
import { signal } from '../lib.js';
import { applyMove, keyOf, moveFromSan } from './chess.js';
import { scoreFromNumber } from './score.js';

const DATA = new URL('../../data/openings/', import.meta.url).href;

/** Set once the names file has loaded; views read it to know they can render. */
export const library = signal(undefined);
/** Set once the statistics have loaded. */
export const bookReady = signal(false);

let namesPromise;
let bookPromise;
let book = new Map();

/**
 * @typedef {{ id: string, eco: string, name: string, family: string, variation: string, sans: string[],
 *   score?: object, white: number, draws: number, black: number, games: number }} Opening
 */

export function loadLibrary() {
  namesPromise ??= fetch(`${DATA}names.json`)
    .then((r) => {
      if (!r.ok) throw new Error('The opening names could not be loaded.');
      return r.json();
    })
    .then((data) => (library.value = buildLibrary(data)));
  return namesPromise;
}

export function loadBook() {
  bookPromise ??= fetch(`${DATA}book.txt`)
    .then((r) => {
      if (!r.ok) throw new Error('The opening statistics could not be loaded.');
      return r.text();
    })
    .then((text) => {
      const map = new Map();
      for (const line of text.split('\n')) map.set(line.slice(0, line.indexOf(';')), line);
      book = map;
      bookReady.value = true;
    });
  return bookPromise;
}

export function buildLibrary(data) {
  const byId = new Map();
  const families = new Map();
  for (const [eco, name, sans, id, score, white, draws, black] of data.names) {
    const colon = name.indexOf(':');
    const opening = {
      id,
      eco,
      name,
      family: colon < 0 ? name : name.slice(0, colon),
      variation: colon < 0 ? '' : name.slice(colon + 1).trim(),
      sans: sans.split(' '),
      score: scoreFromNumber(score),
      white,
      draws,
      black,
      games: white + draws + black,
    };
    byId.set(id, opening);
    if (!families.has(opening.family)) families.set(opening.family, []);
    families.get(opening.family).push(opening);
  }
  const list = [...families].map(([name, all]) => {
    // The family's own position: the shortest line carrying the bare name.
    const main = all.filter((o) => !o.variation).sort((a, b) => a.sans.length - b.sans.length || b.games - a.games)[0]
      ?? [...all].sort((a, b) => a.sans.length - b.sans.length)[0];
    all.sort((a, b) => b.games - a.games || a.sans.length - b.sans.length);
    return {
      name,
      main,
      // Whoever makes the opening's last defining move is the side that chose it.
      side: main.sans.length % 2 ? 'white' : 'black',
      openings: all,
      games: Math.max(...all.map((o) => o.games)),
      eco: ecoRange(all),
    };
  });
  list.sort((a, b) => b.games - a.games || a.name.localeCompare(b.name));
  return { meta: data.meta, byId, families: list, byFamily: new Map(list.map((f) => [f.name, f])), count: byId.size };
}

function ecoRange(openings) {
  const codes = openings.map((o) => o.eco).sort();
  return codes[0] === codes.at(-1) ? codes[0] : `${codes[0]}–${codes.at(-1)}`;
}

/** The last named position on the way to this tree node. */
export function openingOf(node) {
  const lib = library.value;
  if (!lib) return undefined;
  for (let n = node; n; n = n.parent) {
    const found = lib.byId.get(n.key);
    if (found) return found;
  }
  return undefined;
}

export const openingAt = (key) => library.value?.byId.get(key);

/**
 * What strong players do in a position.
 * @returns {{ score?: object, white: number, draws: number, black: number, games: number,
 *   moves: Array<{ san, uci, key, white, draws, black, games, share, score, opening }> } | undefined}
 */
export function bookAt(node) {
  if (!bookReady.value) return undefined;
  const line = book.get(node.key);
  if (!line) return undefined;
  const [, score, white, draws, black, moveText] = line.split(';');
  const total = Number(white) + Number(draws) + Number(black);
  const moves = (moveText ? moveText.split(' ') : []).map((entry) => {
    const [san, w, d, b] = entry.split(',');
    const move = moveFromSan(node.pos, san);
    const step = applyMove(node.pos, move);
    const key = keyOf(step.pos);
    const child = book.get(key);
    const opening = openingAt(key);
    const games = Number(w) + Number(d) + Number(b);
    return {
      san,
      uci: step.uci,
      key,
      white: Number(w),
      draws: Number(d),
      black: Number(b),
      games,
      share: games / total,
      score: child ? scoreFromNumber(child.split(';', 2)[1]) : opening?.score,
      opening,
    };
  });
  return { score: scoreFromNumber(score), white: Number(white), draws: Number(draws), black: Number(black), games: total, moves };
}

/** Lower-case, no accents, no punctuation: "Grünfeld" matches "grunfeld". */
export const plain = (text) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9+#=]+/g, ' ').trim();

/** Finds openings by name, ECO code ("B90") or moves ("e4 c5 nf3"). */
export function searchOpenings(query, limit = 60) {
  const lib = library.value;
  const q = plain(query);
  if (!lib || !q) return [];
  const words = q.replace(/\b\d+ (?=[a-h]|[nbrqko])/g, '').split(' ').filter(Boolean);
  const looksLikeMoves = words.length > 0 && words.every((w) => /^([nbrqk]?[a-h]?[1-8]?x?[a-h][1-8]|o o( o)?|o)[+#]?$/.test(w));
  const found = [];
  for (const o of lib.byId.values()) {
    let rank;
    if (looksLikeMoves) {
      if (words.every((w, i) => o.sans[i] && plain(o.sans[i]).replace(/ /g, '') === w)) rank = 0;
    }
    if (rank === undefined && /^[a-e]\d{1,2}$/.test(q) && o.eco.toLowerCase().startsWith(q)) rank = 1;
    if (rank === undefined) {
      const name = (o.plain ??= plain(o.name));
      if (words.every((w) => name.includes(w))) rank = name.startsWith(q) ? 1 : 2;
    }
    if (rank !== undefined) found.push([rank, o]);
  }
  found.sort((a, b) => a[0] - b[0] || b[1].games - a[1].games || a[1].sans.length - b[1].sans.length);
  return found.slice(0, limit).map(([, o]) => o);
}

/** "1. e4 c5 2. Nf3", or "2… d6 3. d4" when it starts at a later ply. */
export const lineText = (sans, from = 0) =>
  sans.map((s, i) => ((i + from) % 2 ? (i ? s : `${(from + 1) / 2}… ${s}`) : `${(i + from) / 2 + 1}. ${s}`)).join(' ');

/** As much of the end of a line as fits. Neighbours share their first moves, so the end tells them apart. */
export function tailText(sans, width = 24) {
  let from = sans.length - 1;
  while (from > 0 && lineText(sans.slice(from - 1), from - 1).length <= width) from--;
  return lineText(sans.slice(from), from);
}

/** What sets a variation apart from the others in its family. */
export function shortName(opening) {
  if (opening.variation) return opening.variation;
  const main = library.peek()?.byFamily.get(opening.family)?.main;
  if (opening === main) return 'Main position';
  return `After ${lineText(opening.sans.slice(-1), opening.sans.length - 1)}`;
}

/** The part of an opening's name that `from` does not already say. */
export function newPart(opening, from) {
  if (!from || opening.family !== from.family) return opening.name;
  const known = from.variation.split(', ');
  const parts = opening.variation.split(', ');
  let i = 0;
  while (i < parts.length && parts[i] === known[i]) i++;
  return parts.slice(i).join(', ');
}
