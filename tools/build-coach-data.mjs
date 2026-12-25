// Builds public/data/coach/levels.json: what is normal at each rating. The
// coach compares your games with it to tell what is weak or strong for you.
//
// It takes rapid games from the open Lichess database (CC0) and studies them
// with the same small engine and the same settings as the app:
//   https://database.lichess.org/  ->  lichess_db_standard_rated_YYYY-MM.pgn.zst
// The first 80 MB of a month are plenty; the file may be cut off anywhere.
//
// Usage: node tools/build-coach-data.mjs pick    <games.pgn.zst> <work folder>
//        node tools/build-coach-data.mjs study   <work folder> [engines at once]
//        node tools/build-coach-data.mjs fit     <work folder>
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { constants, setPriority } from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createZstdDecompress } from 'node:zlib';
import { MEASURES, addTallies, estimate, evidence, normal, read, tallyOf } from '../public/js/core/coach.js';
import { STUDY, decisionsOf } from '../public/js/core/decisions.js';
import { GameTree } from '../public/js/core/tree.js';
import { startEngine } from './uci.mjs';

const BANDS = [600, 800, 1000, 1200, 1400, 1600, 1800, 2000, 2200];
const bandOf = (rating) => BANDS.findLast((b) => rating >= b && rating < b + 200);
const PLAYERS = 20; // players per band, each with several games
const GAMES_EACH = 8;
const LEAST_GAMES = 6;
const PER_BAND = 160; // games per band; single games fill the gaps

const [step, ...args] = process.argv.slice(2);
const steps = { pick, study, fit };
if (!steps[step]) {
  console.error('Usage: node tools/build-coach-data.mjs pick|study|fit ... (see the top of the file)');
  process.exit(1);
}

// ----------------------------------------------------------------- pick

/** Yields { headers, text } for each game, up to where the file is cut off. */
async function* readGames(file) {
  const zstd = createZstdDecompress();
  const text = new PassThrough();
  zstd.on('error', () => text.end()); // the end of a partial download
  createReadStream(file).pipe(zstd).pipe(text);
  let headers = {};
  for await (const line of readline.createInterface({ input: text })) {
    if (line[0] === '[') {
      const space = line.indexOf(' ');
      headers[line.slice(1, space)] = line.slice(space + 2, -2);
    } else if (line) {
      yield { headers, text: line };
      headers = {};
    }
  }
}

async function pick(file, folder) {
  const byPlayer = new Map();
  const all = [];
  for await (const { headers: h, text } of readGames(file)) {
    if (!/^Rated Rapid game/.test(h.Event) || h.WhiteTitle === 'BOT' || h.BlackTitle === 'BOT') continue;
    const [base, increment] = h.TimeControl.split('+').map(Number);
    if (base < 480 || base > 1200 || !['Normal', 'Time forfeit'].includes(h.Termination)) continue;
    if (!text.includes(' 12... ') || !text.includes('%clk')) continue; // at least twelve moves each
    const game = { id: h.Site.split('/').pop(), white: h.White, black: h.Black, elo: { white: Number(h.WhiteElo), black: Number(h.BlackElo) }, result: h.Result, base, increment, end: h.Termination, text };
    if (!bandOf(game.elo.white) || !bandOf(game.elo.black) || Math.abs(game.elo.white - game.elo.black) > 200) continue;
    all.push(game);
    for (const color of ['white', 'black']) {
      const list = byPlayer.get(game[color]) ?? [];
      list.push({ game, color });
      byPlayer.set(game[color], list);
    }
  }
  const chosen = new Map();
  const take = (game) => chosen.get(game.id) ?? (chosen.set(game.id, { ...game, players: [] }), chosen.get(game.id));
  const inBand = Object.fromEntries(BANDS.map((b) => [b, 0]));
  for (const band of BANDS) {
    const regulars = [...byPlayer.values()].filter((list) => list.length >= LEAST_GAMES && bandOf(list[0].game.elo[list[0].color]) === band);
    for (const list of regulars.slice(0, PLAYERS)) for (const { game, color } of list.slice(0, GAMES_EACH)) take(game).players.push(color);
  }
  for (const g of chosen.values()) inBand[bandOf((g.elo.white + g.elo.black) / 2)]++;
  for (const game of all) {
    const band = bandOf((game.elo.white + game.elo.black) / 2);
    if (chosen.has(game.id) || inBand[band] >= PER_BAND) continue;
    take(game);
    inBand[band]++;
  }
  const lines = [];
  for (const { text, ...game } of chosen.values()) {
    const nodes = GameTree.fromPgn(text).mainline();
    lines.push(JSON.stringify({ ...game, moves: nodes.map((n) => n.uci), clocks: nodes.map((n) => n.clock) }));
  }
  writeFileSync(path.join(folder, 'games.jsonl'), `${lines.join('\n')}\n`);
  console.log(`${lines.length} of ${all.length} games picked`, inBand);
}

// ---------------------------------------------------------------- study

function readLines(file) {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}

/** Studies every game that is not in the result file yet, so it can be stopped and continued. */
async function study(folder, engines = '8') {
  const out = path.join(folder, 'studies.jsonl');
  const done = new Set(readLines(out).map((s) => s.id));
  const games = readLines(path.join(folder, 'games.jsonl')).filter((g) => !done.has(g.id));
  // One game from each band in turn, so that an early stop still leaves a balanced set.
  const rank = new Map();
  const order = games.map((g) => {
    const band = bandOf((g.elo.white + g.elo.black) / 2);
    rank.set(band, (rank.get(band) ?? 0) + 1);
    return [rank.get(band), g];
  });
  const queue = order.sort((a, b) => a[0] - b[0]).map(([, g]) => g);
  const total = queue.length;
  const t0 = Date.now();
  let finished = 0;
  await Promise.all(Array.from({ length: Math.min(Number(engines), total) }, async () => {
    const engine = await startEngine('stockfish-19-lite-single', { Hash: STUDY.hash, MultiPV: STUDY.lines });
    setPriority(engine.pid, constants.priority.PRIORITY_BELOW_NORMAL);
    for (let game; (game = queue.shift()); ) {
      const evals = await studyMoves(engine, game.moves);
      appendFileSync(out, `${JSON.stringify({ id: game.id, evals })}\n`);
      if (++finished % 50 === 0) console.log(`${finished}/${total} in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
    }
    engine.quit();
  }));
  console.log(`${finished} games studied in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
}

/** Same work as in state/coach.js: every position, the last one first. Scores are from White's side. */
async function studyMoves(engine, moves) {
  const evals = [];
  await engine.ask('ucinewgame\nisready', 'readyok');
  for (let i = moves.length; i >= 0; i--) {
    const sign = i % 2 ? -1 : 1;
    const found = [];
    await engine.ask(`position startpos moves ${moves.slice(0, i).join(' ')}\ngo nodes ${STUDY.limit.nodes}`, 'bestmove', (line) => {
      const m = / multipv (\d) score (cp|mate) (-?\d+) (lowerbound|upperbound)?.* pv (.+)/.exec(line);
      if (!m || (m[4] && found[m[1] - 1])) return;
      found[m[1] - 1] = { [m[2]]: sign * Number(m[3]) || 0, line: m[5].split(' ').slice(0, STUDY.keep) };
    });
    const [first, second] = found;
    const plain = (f) => f && (f.mate !== undefined ? { mate: f.mate } : { cp: f.cp });
    evals[i] = { score: plain(first), line: first?.line, second: plain(second) }; // no score: the game is over here
  }
  return evals;
}


// ------------------------------------------------------------------ fit

/** One row per player and game: { player, rating, tally, regular } */
function readRows(folder) {
  const games = new Map(readLines(path.join(folder, 'games.jsonl')).map((g) => [g.id, g]));
  const rows = [];
  for (const { id, evals } of readLines(path.join(folder, 'studies.jsonl'))) {
    const g = games.get(id);
    const times = g.clocks.map((left, i) => (i > 1 ? Math.max(0, g.clocks[i - 2] - left + g.increment) : 0));
    for (const color of ['white', 'black']) {
      rows.push({ player: g[color], rating: g.elo[color], against: g.elo[color === 'white' ? 'black' : 'white'], result: g.result === '1/2-1/2' ? 0.5 : (g.result === '1-0') === (color === 'white') ? 1 : 0, regular: g.players.includes(color), tally: tallyOf(decisionsOf({ moves: g.moves, evals, times }, color)) });
    }
  }
  return rows;
}

/** Fits a curve a + bx + cx² for one measure, by weighted least squares repeated until it settles. */
function fitCurve(name, rows) {
  const { kind } = MEASURES[name];
  const data = rows.map((r) => [(r.rating - 1400) / 400, ...read(name, r.tally)]).filter(([, n]) => n > 0);
  const total = data.reduce((s, [, n, k]) => [s[0] + n, s[1] + k], [0, 0]);
  const start = total[1] / total[0];
  let curve = [kind === 'share' ? Math.log(start / (1 - start)) : Math.log(start), 0, 0];
  const mean = (x) => {
    const y = curve[0] + curve[1] * x + curve[2] * x * x;
    return kind === 'share' ? 1 / (1 + Math.exp(-y)) : Math.exp(y);
  };
  for (let round = 0; round < 40; round++) {
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 1e-3 * total[0]]]; // the last one holds back the bend
    const g = [0, 0, -1e-3 * total[0] * curve[2]];
    for (const [x, n, k] of data) {
      const m = mean(x);
      const weight = n * (kind === 'share' ? m * (1 - m) : m);
      const v = [1, x, x * x];
      for (let i = 0; i < 3; i++) {
        g[i] += v[i] * (k - n * m);
        for (let j = 0; j < 3; j++) A[i][j] += v[i] * v[j] * weight;
      }
    }
    curve = curve.map((c, i) => c + solve(A, g)[i]);
  }
  // How much more single games scatter than pure chance would.
  const noise = data.reduce((s, [x, n, k]) => s + (k - n * mean(x)) ** 2 / (n * (kind === 'share' ? mean(x) * (1 - mean(x)) : mean(x))), 0) / data.length;
  return { curve: curve.map((c) => Number(c.toFixed(4))), noise: Number(Math.max(1, noise).toFixed(2)) };
}

function solve(A, b) {
  const m = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < 3; i++) {
    for (let j = i + 1; j < 3; j++) {
      const f = m[j][i] / m[i][i];
      for (let k = i; k < 4; k++) m[j][k] -= f * m[i][k];
    }
  }
  const x = [0, 0, 0];
  for (let i = 2; i >= 0; i--) x[i] = (m[i][3] - x.reduce((s, v, k) => s + (k > i ? m[i][k] * v : 0), 0)) / m[i][i];
  return x;
}

/** Players with several games in the sample, their games added up. */
function regulars(rows) {
  const by = new Map();
  for (const r of rows) if (r.regular) by.set(r.player, [...(by.get(r.player) ?? []), r]);
  return [...by.values()].filter((list) => list.length >= LEAST_GAMES).map((list) => ({
    rating: list.reduce((s, r) => s + r.rating, 0) / list.length,
    games: list,
    tally: addTallies(list.map((r) => r.tally)),
  }));
}

/** How far a player's level in one measure lies from their rating: the spread that explains the regulars best. */
function fitSpread(name, levels, players) {
  let best;
  for (const spread of [100, 150, 200, 250, 300, 400, 500, 650]) {
    const score = players.reduce((sum, p) => sum + Math.log(evidence(levels, name, p.tally, p.rating, spread)), 0);
    if (!best || score > best.score) best = { spread, score };
  }
  return best.spread;
}

/** How much players of the same rating differ in one measure, as a part of the usual amount, once chance is taken out. */
function fitVary(name, levels, players) {
  let over = 0;
  let all = 0;
  for (const p of players) {
    const [n, k] = read(name, p.tally);
    const usual = n * normal(levels, name, p.rating);
    over += (k - usual) ** 2 - usual * levels.measures[name].noise;
    all += usual ** 2;
  }
  return Number(Math.sqrt(Math.max(0.01, over / all)).toFixed(2));
}

function build(rows) {
  const levels = { start: { rating: 1450, spread: 450, doubt: 200 }, measures: {} };
  for (const name of Object.keys(MEASURES)) levels.measures[name] = fitCurve(name, rows);
  const players = regulars(rows);
  for (const name of Object.keys(MEASURES)) {
    if (name.endsWith('.points')) levels.measures[name].vary = fitVary(name, levels, players);
    else levels.measures[name].spread = fitSpread(name, levels, players);
  }
  return levels;
}

async function fit(folder) {
  const rows = readRows(folder);
  // Honest check first: learn from one half of the players, estimate the other half.
  const names = [...new Set(rows.map((r) => r.player))];
  const half = new Set(names.filter((_, i) => i % 2));
  const trained = build(rows.filter((r) => half.has(r.player)));
  const unseen = regulars(rows.filter((r) => !half.has(r.player)));
  for (const size of [1, 3, LEAST_GAMES]) {
    for (const withResults of [false, true]) {
      const guesses = unseen.map((p) => {
        const list = p.games.slice(0, size);
        const { rating, spread } = estimate(trained, addTallies(list.map((g) => g.tally)), { results: withResults ? list : [] });
        return { error: rating - p.rating, spread };
      });
      const share = (test) => Math.round((100 * guesses.filter(test).length) / guesses.length);
      const typical = Math.sqrt(guesses.reduce((s, g) => s + g.error ** 2, 0) / guesses.length);
      console.log(`${size} games, ${withResults ? 'moves and results' : 'moves only'}: typical error ${Math.round(typical)} points, ${share((g) => Math.abs(g.error) <= 200)}% within 200, ${share((g) => Math.abs(g.error) <= g.spread)}% inside the stated range (${unseen.length} players the curves have not seen)`);
    }
  }
  const levels = build(rows);
  const out = fileURLToPath(new URL('../public/data/coach/levels.json', import.meta.url));
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify({ source: 'https://database.lichess.org/ (CC0), rapid games', games: rows.length / 2, ...levels }, undefined, 1)}\n`);
  for (const name of Object.keys(MEASURES)) {
    const m = levels.measures[name];
    console.log(name.padEnd(20), [800, 1200, 1600, 2000].map((r) => normal(levels, name, r).toFixed(3).padStart(8)).join(''), `  noise ${m.noise}, ${m.vary ? `vary ${m.vary}` : `spread ${m.spread}`}`);
  }
}

await steps[step](...args);
