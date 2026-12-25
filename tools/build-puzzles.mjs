// Builds public/data/puzzles/ from the open Lichess puzzle database (CC0):
//   https://database.lichess.org/#puzzles  ->  lichess_db_puzzle.csv.zst
//
// The full database holds over six million puzzles. This keeps the ones players
// rated best, spread evenly over difficulty and with every theme well covered.
//
// Usage: node tools/build-puzzles.mjs <lichess_db_puzzle.csv.zst> [puzzles per 50 rating points]
import { createReadStream, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createZstdDecompress } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const [src, perBandArg] = process.argv.slice(2);
if (!src) {
  console.error('Usage: node tools/build-puzzles.mjs <lichess_db_puzzle.csv.zst> [puzzles per 50 rating points]');
  process.exit(1);
}
const PER_BAND = Number(perBandArg) || 7000; // best puzzles per 50 rating points
const PER_THEME = 160; // plus the best per theme and 200 rating points
const PER_OPENING = 60; // plus the best per opening variation

/** Keeps the best `size` items without holding everything in memory. */
class Best {
  constructor(size) {
    this.size = size;
    this.items = [];
    this.floor = -Infinity;
  }
  add(item) {
    if (item.score <= this.floor) return;
    this.items.push(item);
    if (this.items.length >= this.size * 2) this.trim();
  }
  trim() {
    if (this.items.length <= this.size) return this.items;
    this.items.sort((a, b) => b.score - a.score);
    this.items.length = this.size;
    this.floor = this.items[this.size - 1].score;
    return this.items;
  }
}
const pools = new Map();
const pool = (key, size) => pools.get(key) ?? pools.set(key, new Best(size)).get(key);

const t0 = Date.now();
let rows = 0;
let good = 0;
let cols;
const onLine = (line) => {
  const f = line.split(',');
  if (!cols) return void (cols = Object.fromEntries(f.map((name, i) => [name, i])));
  rows++;
  const popularity = Number(f[cols.Popularity]);
  const plays = Number(f[cols.NbPlays]);
  if (popularity < 85 || plays < 150 || Number(f[cols.RatingDeviation]) > 100) return;
  good++;
  const rating = Number(f[cols.Rating]);
  const themes = f[cols.Themes].split(' ').filter(Boolean);
  const tags = (f[cols.OpeningTags] || '').split(' ').filter(Boolean);
  const item = {
    id: f[cols.PuzzleId], fen: f[cols.FEN], moves: f[cols.Moves], rating, themes,
    opening: tags.at(-1) ?? '', score: popularity + 6 * Math.log10(plays),
  };
  pool(`r${Math.floor(rating / 50)}`, PER_BAND).add(item);
  for (const t of themes) pool(`t${t}${Math.floor(rating / 200)}`, PER_THEME).add(item);
  if (item.opening) pool(`o${item.opening}`, PER_OPENING).add(item);
};

const decoder = new TextDecoder();
let rest = '';
try {
  for await (const chunk of createReadStream(src).pipe(createZstdDecompress())) {
    const text = rest + decoder.decode(chunk, { stream: true });
    const lines = text.split('\n');
    rest = lines.pop();
    for (const line of lines) onLine(line);
  }
  if (rest.trim()) onLine(rest);
} catch (err) {
  // A partly downloaded file still yields every complete row before the cut.
  if (!rows) throw err;
  console.warn(`Input ended early (${err.code ?? err.message}); using the ${rows} rows read so far.`);
}
console.log(`${rows} puzzles read, ${good} pass the quality bar (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

const chosen = new Map();
for (const p of pools.values()) for (const item of p.trim()) chosen.set(item.id, item);
const all = [...chosen.values()].sort((a, b) => a.rating - b.rating || (a.id < b.id ? -1 : 1));

// Themes become two-letter codes, openings an index: files stay small.
const themeCount = new Map();
for (const p of all) for (const t of p.themes) themeCount.set(t, (themeCount.get(t) || 0) + 1);
const themes = [...themeCount].sort((a, b) => b[1] - a[1]).map(([t]) => t);
const code = new Map(themes.map((t, i) => [t, String.fromCharCode(65 + Math.floor(i / 26), 97 + (i % 26))]));
const openings = [...new Set(all.map((p) => p.opening).filter(Boolean))].sort();
const openingIndex = new Map(openings.map((o, i) => [o, i]));

const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public/data/puzzles');
mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) if (/^r\d+\.txt$/.test(f)) rmSync(path.join(outDir, f));

const shards = [];
let bytes = 0;
for (let from = 0; from < all.length; ) {
  const band = Math.floor(all[from].rating / 50);
  let to = from;
  while (to < all.length && Math.floor(all[to].rating / 50) === band) to++;
  const list = all.slice(from, to);
  const byTheme = {};
  const byOpening = {};
  for (const p of list) {
    for (const t of p.themes) byTheme[code.get(t)] = (byTheme[code.get(t)] || 0) + 1;
    if (p.opening) byOpening[openingIndex.get(p.opening)] = (byOpening[openingIndex.get(p.opening)] || 0) + 1;
  }
  const text = list
    .map((p) => [p.id, p.fen, p.moves, p.rating, p.themes.map((t) => code.get(t)).join(''), p.opening ? openingIndex.get(p.opening) : ''].join(';'))
    .join('\n');
  const file = `r${String(band * 50).padStart(4, '0')}.txt`;
  writeFileSync(path.join(outDir, file), text);
  bytes += text.length;
  shards.push({ file, rating: band * 50, count: list.length, themes: byTheme, openings: byOpening });
  from = to;
}
writeFileSync(
  path.join(outDir, 'index.json'),
  JSON.stringify({ total: all.length, source: rows, themes: Object.fromEntries(themes.map((t) => [code.get(t), t])), openings, shards }),
);
console.log(`${all.length} puzzles kept in ${shards.length} files, ${(bytes / 1e6).toFixed(1)} MB; ${themes.length} themes, ${openings.length} openings; ${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log('rarest themes:', [...themeCount].sort((a, b) => a[1] - b[1]).slice(0, 14).map(([t, n]) => `${t} ${n}`).join(', '));
