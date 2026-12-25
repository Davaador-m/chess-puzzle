// Builds public/data/openings/ from two open datasets:
//   1. lichess-org/chess-openings (CC0)            -> names of ~3,900 variations
//   2. Lichess broadcast games (CC BY-SA 4.0)      -> what strong players actually play
//
// Usage: node tools/build-openings.mjs <dir with a.tsv..e.tsv> <dir with *.pgn.zst> [workers]
import { createReadStream, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { createZstdDecompress } from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Chess } from '../public/vendor/chessops/chess.js';
import { makeFen } from '../public/vendor/chessops/fen.js';
import { makeSanAndPlay, parseSan } from '../public/vendor/chessops/san.js';
import { hash53 } from '../public/js/core/hash.js';

const MAX_PLY = 30; // how deep the book goes
const MIN_GAMES = 5; // drop positions seen in fewer games
const MIN_AVG_ELO = 2200;
const MAX_AVG_ELO = 2900; // above this it is an engine tournament
const NO_MOVE = 0xffff;
const NO_EVAL = -32768;

const epdHash = (pos) => hash53(makeFen(pos.toSetup(), { epd: true }));

if (isMainThread) await main();
else await work();

// ---------------------------------------------------------------- worker

async function work() {
  const { file } = workerData;
  const hashes = [];
  const sans = [];
  const results = [];
  const evals = [];
  const sanIds = new Map();
  const seen = new Set();
  const stats = { total: 0, used: 0, duplicates: 0, bad: 0 };
  const token = /\{([^}]*)\}|([()])|\$\d+|\d+\.+|([^\s{}()]+)/g;

  const header = (text, name) => {
    const i = text.indexOf(`[${name} "`);
    if (i < 0) return '';
    const from = i + name.length + 3;
    return text.slice(from, text.indexOf('"', from));
  };

  const onGame = (game) => {
    stats.total++;
    const split = game.search(/\r?\n\r?\n/);
    if (split < 0) return;
    const head = game.slice(0, split);
    const variant = header(head, 'Variant');
    if (variant && variant !== 'Standard') return;
    if (head.includes('[FEN "')) return;
    const result = { '1-0': 0, '1/2-1/2': 1, '0-1': 2 }[header(head, 'Result')];
    if (result === undefined) return;
    const elo = (Number(header(head, 'WhiteElo')) + Number(header(head, 'BlackElo'))) / 2;
    if (!header(head, 'WhiteElo') || !header(head, 'BlackElo')) return;
    if (!(elo >= MIN_AVG_ELO && elo <= MAX_AVG_ELO)) return;

    // First pass over the move text: SAN tokens plus the eval after each move.
    const moves = [];
    const after = [];
    let depth = 0;
    token.lastIndex = split;
    for (let m; (m = token.exec(game)); ) {
      if (m[2] === '(') depth++;
      else if (m[2] === ')') depth--;
      else if (depth > 0) continue;
      else if (m[1] !== undefined) {
        const ev = /\[%eval (-?[\d.]+)/.exec(m[1]);
        if (ev && moves.length) after[moves.length - 1] = Math.round(Number(ev[1]) * 100);
      } else if (m[3]) {
        if (moves.length === MAX_PLY || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(m[3])) break;
        moves.push(m[3].replace(/[!?]+$/, '')); // drop annotations such as "?!"
      }
    }
    if (moves.length < 4) return;
    const id = hash53(`${header(head, 'White')}|${header(head, 'Black')}|${moves.join(' ')}`);
    if (seen.has(id)) return void stats.duplicates++;
    seen.add(id);

    const pos = Chess.default();
    let here = NO_EVAL;
    for (let i = 0; i <= moves.length; i++) {
      hashes.push(epdHash(pos));
      results.push(result);
      evals.push(here);
      const move = i < moves.length ? parseSan(pos, moves[i]) : undefined;
      if (!move) {
        if (i < moves.length) stats.bad++;
        sans.push(NO_MOVE);
        break;
      }
      const san = makeSanAndPlay(pos, move);
      if (!sanIds.has(san)) sanIds.set(san, sanIds.size);
      sans.push(sanIds.get(san));
      here = after[i] === undefined || Math.abs(after[i]) > 3000 ? NO_EVAL : after[i];
    }
    stats.used++;
  };

  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of createReadStream(file).pipe(createZstdDecompress())) {
    buf += decoder.decode(chunk, { stream: true });
    let start = 0;
    for (let next; (next = buf.indexOf('\n[Event ', start + 1)) >= 0; start = next) onGame(buf.slice(start, next));
    buf = buf.slice(start);
  }
  if (buf.trim()) onGame(buf);

  const out = {
    stats,
    sanList: [...sanIds.keys()],
    hashes: Float64Array.from(hashes),
    sans: Uint16Array.from(sans),
    results: Uint8Array.from(results),
    evals: Int16Array.from(evals),
  };
  parentPort.postMessage(out, [out.hashes.buffer, out.sans.buffer, out.results.buffer, out.evals.buffer]);
}

// ---------------------------------------------------------------- main

function readNames(dir) {
  const names = [];
  const byHash = new Map();
  for (const f of ['a', 'b', 'c', 'd', 'e']) {
    for (const line of readFileSync(path.join(dir, `${f}.tsv`), 'utf8').split(/\r?\n/).slice(1)) {
      if (!line.trim()) continue;
      const [eco, name, pgn] = line.split('\t');
      const pos = Chess.default();
      const sans = [];
      for (const t of pgn.split(/\s+/)) {
        if (/^\d+\.+$/.test(t)) continue;
        const move = parseSan(pos, t);
        if (!move) throw new Error(`Illegal move ${t} in ${name}`);
        sans.push(makeSanAndPlay(pos, move));
      }
      const hash = epdHash(pos);
      if (byHash.has(hash)) continue; // same position listed twice
      const entry = { eco, name, sans: sans.join(' '), hash };
      byHash.set(hash, entry);
      names.push(entry);
    }
  }
  return { names, byHash };
}

async function main() {
  const [namesDir, gamesDir, workersArg] = process.argv.slice(2);
  if (!namesDir || !gamesDir) {
    console.error('Usage: node tools/build-openings.mjs <openings tsv dir> <broadcast pgn.zst dir> [workers]');
    process.exit(1);
  }
  const outDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public/data/openings');
  mkdirSync(outDir, { recursive: true });
  const t0 = Date.now();
  const { names, byHash } = readNames(namesDir);
  console.log(`${names.length} named positions`);

  const files = readdirSync(gamesDir).filter((f) => f.endsWith('.pgn.zst')).sort();
  const queue = [...files];
  const parts = [];
  const totals = { total: 0, used: 0, duplicates: 0, bad: 0 };
  const runOne = (file) =>
    new Promise((resolve, reject) => {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { file: path.join(gamesDir, file) } });
      w.once('message', resolve);
      w.once('error', reject);
    });
  await Promise.all(
    Array.from({ length: Number(workersArg) || 6 }, async () => {
      for (let f; (f = queue.shift()); ) {
        const part = await runOne(f);
        parts.push(part);
        for (const k in totals) totals[k] += part.stats[k];
        console.log(`  ${f}: ${part.stats.used} of ${part.stats.total} games`);
      }
    }),
  );
  console.log(`games kept ${totals.used} of ${totals.total} (${totals.duplicates} duplicates, ${totals.bad} cut short) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  const count = new Map();
  for (const p of parts) for (const h of p.hashes) count.set(h, (count.get(h) || 0) + 1);

  const nodes = new Map();
  for (const p of parts) {
    for (let i = 0; i < p.hashes.length; i++) {
      const h = p.hashes[i];
      if (count.get(h) < MIN_GAMES && !byHash.has(h)) continue;
      let node = nodes.get(h);
      if (!node) nodes.set(h, (node = { wdl: [0, 0, 0], evals: [], moves: new Map() }));
      node.wdl[p.results[i]]++;
      if (p.evals[i] !== NO_EVAL && node.evals.length < 41) node.evals.push(p.evals[i]);
      if (p.sans[i] === NO_MOVE) continue;
      const san = p.sanList[p.sans[i]];
      let m = node.moves.get(san);
      if (!m) node.moves.set(san, (m = [0, 0, 0]));
      m[p.results[i]]++;
    }
  }

  const sum = (a) => a[0] + a[1] + a[2];
  const median = (a) => (a.length ? a.sort((x, y) => x - y)[a.length >> 1] : '');
  const lines = [];
  for (const [h, node] of [...nodes].sort((a, b) => sum(b[1].wdl) - sum(a[1].wdl))) {
    const total = sum(node.wdl);
    const moves = [...node.moves].sort((a, b) => sum(b[1]) - sum(a[1])).filter(([, m], i) => i < 16 && (sum(m) >= 2 || total < 40));
    if (!moves.length && !byHash.has(h)) continue;
    node.eval = median(node.evals);
    lines.push([h.toString(36), node.eval, ...node.wdl, moves.map(([san, m]) => `${san},${m.join(',')}`).join(' ')].join(';'));
  }
  writeFileSync(path.join(outDir, 'book.txt'), lines.join('\n'));

  const list = names
    .map((n) => {
      const node = nodes.get(n.hash);
      return [n.eco, n.name, n.sans, n.hash.toString(36), node?.eval ?? '', ...(node?.wdl ?? [0, 0, 0])];
    })
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]) || a[2].length - b[2].length);
  const months = files.map((f) => /(\d{4}-\d{2})/.exec(f)?.[1]).filter(Boolean).sort();
  const meta = { games: totals.used, from: months[0], to: months.at(-1), minElo: MIN_AVG_ELO, positions: lines.length, maxPly: MAX_PLY };
  writeFileSync(path.join(outDir, 'names.json'), `{"meta":${JSON.stringify(meta)},\n"fields":["eco","name","sans","key","eval","white","draws","black"],\n"names":[\n${list.map((l) => JSON.stringify(l)).join(',\n')}\n]}\n`);
  console.log(`book: ${lines.length} positions, ${(lines.join('\n').length / 1e6).toFixed(1)} MB; names without games ${list.filter((l) => !(l[5] + l[6] + l[7])).length}, without eval ${list.filter((l) => l[4] === '').length}; total ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
