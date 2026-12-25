// Works out what a player does well and badly from the decisions in their
// games (core/decisions.js), compared with what is normal at each rating
// (data/coach/levels.json, made by tools/build-coach-data.mjs).
import { levelOf } from './bots.js';
import { BIG } from './decisions.js';

const DATA = new URL('../../data/coach/levels.json', import.meta.url).href;
let levelsPromise;
export function loadLevels() {
  levelsPromise ??= fetch(DATA).then((r) => {
    if (!r.ok) throw new Error('The comparison data could not be loaded.');
    return r.json();
  });
  levelsPromise.catch(() => (levelsPromise = undefined));
  return levelsPromise;
}

// ---------------------------------------------------------------- tallies
//
// A tally is a flat record of numbers, so adding up games is adding up fields.
// Pairs share a prefix: "x.n" is how often something could have happened,
// "x.k" how often it did, "x.p" how many points of winning chances it cost.

/** Where lost points go. Every point belongs to exactly one of these. */
export const LEAKS = ['loose', 'trick', 'missed', 'opening', 'middlegame', 'endgame'];
const PHASES = ['opening', 'middlegame', 'endgame'];
const CAP = 10; // a single blunder says little about someone's play in a phase
const FAST = 3; // seconds

/** Positions that are already decided say nothing, unless a slip turns them around. */
const counts = (d) => d.loss >= BIG || (d.before >= 5 && d.before <= 97);
export const leakOf = (d) => (d.error && d.error.kind !== 'drift' ? d.error.kind : d.phase);

export function tallyOf(decisions) {
  const t = { games: 1 };
  const add = (key, n = 1) => void (t[key] = (t[key] ?? 0) + n);
  const share = (key, hit) => {
    add(`${key}.n`);
    if (hit) add(`${key}.k`);
  };
  for (const d of decisions) {
    if (d.chance) share('chances', d.chance.found);
    if (d.mate) share('mates', d.mate.found);
    if (!counts(d)) continue;
    const slip = d.loss >= BIG;
    const leak = leakOf(d);
    add('moves');
    add(`${leak}.p`, d.loss);
    add(`${d.phase}.n`);
    if (PHASES.includes(leak)) add(`${leak}.k`, Math.min(CAP, d.loss));
    else {
      add(`${leak}.k`);
      add('seen.n');
      for (const [trait, yes] of Object.entries(d.error.traits)) if (yes) add(`seen.${trait === 'role' ? yes : trait}`);
    }
    if (d.threat) share('threats', d.threat.met);
    if (d.slipped) share('again', slip);
    if (d.before >= 70 && d.phase !== 'opening') share('ahead', slip);
    if (d.time !== undefined && d.time < FAST && d.phase !== 'opening') share('haste', slip);
  }
  return t;
}

export function addTallies(tallies) {
  const sum = {};
  for (const t of tallies) for (const key in t) sum[key] = (sum[key] ?? 0) + t[key];
  return sum;
}

// --------------------------------------------------------------- measures

/** How each measure is read from a tally: [how often it could happen, how often it did]. */
export const MEASURES = {
  loose: { kind: 'rate', of: (t) => [t.moves, t['loose.k']] },
  trick: { kind: 'rate', of: (t) => [t.moves, t['trick.k']] },
  missed: { kind: 'rate', of: (t) => [t.moves, t['missed.k']] },
  opening: { kind: 'rate', of: (t) => [t['opening.n'], t['opening.k']] },
  middlegame: { kind: 'rate', of: (t) => [t['middlegame.n'], t['middlegame.k']] },
  endgame: { kind: 'rate', of: (t) => [t['endgame.n'], t['endgame.k']] },
  ...Object.fromEntries(['loose', 'trick', 'missed', ...PHASES].map((leak) => [`${leak}.points`, { kind: 'rate', of: (t) => [PHASES.includes(leak) ? t[`${leak}.n`] : t.moves, t[`${leak}.p`]] }])),
  ...Object.fromEntries(['chances', 'mates', 'threats', 'again', 'ahead', 'haste'].map((name) => [name, { kind: 'share', of: (t) => [t[`${name}.n`], t[`${name}.k`]] }])),
  ...Object.fromEntries(['pawn', 'knight', 'bishop', 'rook', 'queen', 'king', 'back', 'long', 'quiet', 'check', 'capture'].map((trait) => [`seen.${trait}`, { kind: 'share', of: (t) => [t['seen.n'], t[`seen.${trait}`]] }])),
};
export const read = (name, tally) => MEASURES[name].of(tally).map((v) => v ?? 0);

// ---------------------------------------------------------------- levels

const LOW = 500;
const HIGH = 2400;
const GRID = Array.from({ length: (HIGH - LOW) / 25 + 1 }, (_, i) => LOW + i * 25);

/** What is normal for a measure at a rating: a rate per chance, or a share between 0 and 1. */
export function normal(levels, name, rating) {
  const x = (Math.max(LOW, Math.min(HIGH, rating)) - 1400) / 400;
  const [a, b, c] = levels.measures[name].curve;
  const y = a + b * x + c * x * x;
  return MEASURES[name].kind === 'share' ? 1 / (1 + Math.exp(-y)) : Math.exp(y);
}

/** How well each rating on the grid explains what was counted (logarithm of the likelihood). */
function fits(levels, name, tally) {
  const [n, k] = read(name, tally);
  const { noise } = levels.measures[name];
  return GRID.map((rating) => {
    const m = normal(levels, name, rating);
    return (MEASURES[name].kind === 'share' ? k * Math.log(m) + (n - k) * Math.log(1 - m) : k * Math.log(m) - n * m) / noise;
  });
}

const bell = (d, spread) => Math.exp(-(d * d) / (2 * spread * spread));
function normalize(weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => w / sum);
}
const fromLogs = (logs) => {
  const top = Math.max(...logs);
  return logs.map((l) => Math.exp(l - top));
};
function middle(weights) {
  const mean = weights.reduce((sum, w, i) => sum + w * GRID[i], 0);
  const spread = Math.sqrt(weights.reduce((sum, w, i) => sum + w * (GRID[i] - mean) ** 2, 0));
  return { rating: mean, spread };
}

/** How likely a tally is for someone with this rating whose level in this measure varies by `spread`. */
export function evidence(levels, name, tally, rating, spread) {
  const known = fromLogs(fits(levels, name, tally));
  const weights = normalize(GRID.map((r) => bell(r - rating, spread)));
  return weights.reduce((sum, w, i) => sum + w * known[i], 0);
}

/** Measures that do not overlap, so together they show the overall level. */
const LEVEL_FROM = ['loose', 'trick', 'missed', 'opening', 'middlegame', 'endgame'];

/** What results against opponents of known strength say about each rating on the grid. */
function fromResults(results, doubt) {
  if (!results.length) return GRID.map(() => 1);
  const logs = GRID.map((r) => results.reduce((sum, { against, result }) => {
    const expected = 1 / (1 + 10 ** ((against - r) / 400));
    return sum + result * Math.log(expected) + (1 - result) * Math.log(1 - expected);
  }, 0));
  const known = fromLogs(logs);
  return GRID.map((r) => GRID.reduce((sum, q, j) => sum + bell(q - r, doubt) * known[j], 0));
}

/**
 * The overall level, and the level each measure alone points to. People are not
 * equally good at everything, so one measure never moves the whole by much, and
 * a measure with few cases stays near the overall level.
 * @param {{ results?: Array<{ against: number, result: number }>, own?: { rating: number, doubt: number } }} [known]
 *   results: games with opponents of known strength; own: the player's rating, where a site keeps one
 */
export function estimate(levels, tally, { results = [], own } = {}, measures = LEVEL_FROM) {
  const known = Object.fromEntries(measures.map((name) => [name, fromLogs(fits(levels, name, tally))]));
  const played = fromResults(results, levels.start.doubt);
  let whole = GRID.map((r, i) => Math.log(bell(r - levels.start.rating, levels.start.spread)) + Math.log(played[i]) + (own ? Math.log(bell(r - own.rating, own.doubt)) : 0));
  for (const name of LEVEL_FROM.filter((m) => known[m])) {
    const { spread } = levels.measures[name];
    whole = whole.map((log, i) => {
      let seen = 0;
      let all = 0;
      for (let j = 0; j < GRID.length; j++) {
        const w = bell(GRID[j] - GRID[i], spread);
        seen += w * known[name][j];
        all += w;
      }
      return log + Math.log(seen / all);
    });
  }
  const overall = middle(normalize(fromLogs(whole)));
  const skills = {};
  for (const name of measures) {
    const spread = Math.hypot(levels.measures[name].spread, overall.spread);
    const weights = normalize(known[name].map((w, i) => w * bell(GRID[i] - overall.rating, spread)));
    const above = weights.reduce((sum, w, i) => sum + (GRID[i] > overall.rating ? w : 0), 0);
    skills[name] = { ...middle(weights), above };
  }
  return { ...overall, skills };
}

// ---------------------------------------------------------------- report

/** Positions worth another try: a clear slip with a reason, or a very big one. */
export function momentsOf({ game, decisions }, now = Date.now()) {
  const age = Math.max(0, (now - Date.parse(game.at)) / 86400000) || 0;
  return decisions
    .filter((d) => d.error && (d.error.kind !== 'drift' || d.loss >= 2 * BIG))
    .map((d) => ({ id: `${game.id}:${d.ply}`, game, decision: d, leak: leakOf(d), weight: Math.max(d.loss, BIG) * 0.5 ** (age / 45) }));
}

/** Compares a count with what is normal at a rating. `z` says how surprising it is: beyond 2 is hardly chance. */
function compare(levels, name, tally, rating) {
  const [n, k] = read(name, tally);
  const p = normal(levels, name, rating);
  const scatter = n * p * (MEASURES[name].kind === 'share' ? 1 - p : 1) * levels.measures[name].noise;
  return { id: name, n, k, typical: p, expected: n * p, z: n ? (k - n * p) / Math.sqrt(scatter) : 0 };
}

/** The chance of at least k hits in n tries. */
function tail(n, k, p) {
  let term = (1 - p) ** n;
  let below = 0;
  for (let i = 0; i < k; i++) {
    below += term;
    term *= ((n - i) / (i + 1)) * (p / (1 - p));
  }
  return 1 - below;
}
const HARDLY_CHANCE = 0.01; // eleven kinds of moves are looked at, so one in twenty would not do

const tallyBy = (items, keyOf) => {
  const counts = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([id, n]) => ({ id, n })).sort((a, b) => b.n - a.n);
};

const STRONGER = 300; // how far ahead the next goal lies, in rating points
const TREND_GAMES = 10;
const TREND_POINTS = 40;

const RECENT = 40;

/**
 * Ratings on Chess.com are lower for the same strength, by 300 to 400 points among
 * beginners and hardly at all among masters. Players differ a lot, so this is a loose hint.
 */
const fromChessCom = (rating) => rating + Math.max(0, Math.min(350, (2500 - rating) * 0.2));

/** What else is known about the player's level, on the Lichess scale. */
function knownFrom(facts) {
  const games = facts.map((f) => f.game);
  const ratingOn = (site) => {
    const rated = games.filter((g) => g.site === site && g.own).slice(0, TREND_GAMES);
    return rated.length ? rated.reduce((sum, g) => sum + g.own, 0) / rated.length : undefined;
  };
  const lichess = ratingOn('lichess');
  const chessCom = ratingOn('chesscom');
  return {
    // Help makes a result worthless.
    results: games.filter((g) => g.level && !g.undone && !g.helped).slice(0, RECENT).map((g) => ({ against: levelOf(g.level).elo, result: g.result })),
    own: lichess ? { rating: lichess, doubt: 80 } : chessCom ? { rating: fromChessCom(chessCom), doubt: 200 } : undefined,
  };
}

/**
 * Everything the coach has to say.
 * @param {Array<{ game, decisions, tally }>} facts studied games, the newest first
 */
export function reportOf(levels, facts) {
  const games = facts.length;
  if (!games) return { games: 0, moves: 0 };
  const tally = addTallies(facts.map((f) => f.tally));
  const level = estimate(levels, tally, knownFrom(facts));
  const all = facts.flatMap((f) => f.decisions.map((d) => ({ d, game: f.game })));
  const slips = all.filter(({ d }) => d.error && counts(d));

  const leaks = LEAKS.map((id) => {
    const name = `${id}.points`;
    const [chances, lost] = read(name, tally);
    const { noise, vary } = levels.measures[name];
    const typical = chances * normal(levels, name, level.rating);
    // With few games much is chance, so what was lost counts only as far as players really differ that much.
    const trust = (vary * vary * typical) / (vary * vary * typical + noise);
    const { k, expected, z } = compare(levels, id, tally, level.rating);
    const mine = slips.filter(({ d }) => leakOf(d) === id);
    return {
      id,
      lost: lost / games,
      typical: typical / games,
      /** Points per game to win back by getting as good at this as someone clearly stronger. */
      gain: (typical + (lost - typical) * trust - chances * normal(levels, name, level.rating + STRONGER)) / games,
      z,
      times: PHASES.includes(id) ? undefined : k,
      usual: PHASES.includes(id) ? undefined : expected,
      why: tallyBy(mine, ({ d }) => d.error.why),
      motifs: tallyBy(mine, ({ d }) => (id === 'missed' ? d.idea : id === 'trick' ? d.error.reply : undefined)?.kind),
    };
  });

  const seen = Object.keys(MEASURES).filter((m) => m.startsWith('seen.')).map((m) => compare(levels, m, tally, level.rating));
  return {
    games,
    moves: tally.moves ?? 0,
    level,
    leaks,
    shares: Object.fromEntries(['chances', 'mates', 'threats', 'again', 'ahead', 'haste'].map((m) => [m, compare(levels, m, tally, level.rating)])),
    /** Kinds of moves that are overlooked more often than by others of the same level. */
    blind: seen.filter((s) => s.k >= 4 && tail(s.n, s.k, s.typical) < HARDLY_CHANCE).sort((a, b) => b.z - a.z),
    /** Checkmates that were missed when the game was won anyway; these are not among the missed wins. */
    spared: all.filter(({ d }) => d.mate?.found === false && d.error && !counts(d)).length,
    /** Strong moves that were seen, leaving out the obvious ones. */
    found: all.filter(({ d }) => d.played === d.best && ((d.chance && d.idea.kind !== 'hanging') || d.mate?.in > 1)).sort((a, b) => (b.d.chance?.gift ?? 0) - (a.d.chance?.gift ?? 0)).slice(0, 6),
    openings: openingsOf(facts),
    trend: trendOf(levels, facts),
  };
}

/** Results per opening and colour: { name, side, games, score, after: winning chances once the opening is over } */
function openingsOf(facts) {
  const groups = new Map();
  for (const { game, decisions } of facts) {
    if (!game.opening || game.from || game.fen) continue;
    const name = game.opening.split(':')[0];
    const key = `${name}|${game.you}`;
    const g = groups.get(key) ?? { name, side: game.you, games: 0, score: 0, after: 0, lost: 0 };
    const later = decisions.find((d) => d.phase !== 'opening') ?? decisions.at(-1);
    g.games++;
    g.score += game.result;
    g.after += later?.before ?? 50;
    g.lost += decisions.filter((d) => d.phase === 'opening').reduce((sum, d) => sum + d.loss, 0);
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ ...g, after: g.after / g.games, lost: g.lost / g.games })).sort((a, b) => b.games - a.games);
}

/** The level over time, each point worked out from ten games in a row: { every: games between points, values } */
function trendOf(levels, facts) {
  const oldest = facts.length - TREND_GAMES;
  if (oldest < 5) return undefined;
  const every = Math.ceil(oldest / TREND_POINTS);
  const values = [];
  for (let i = oldest - (oldest % every); i >= 0; i -= every) {
    const window = facts.slice(i, i + TREND_GAMES);
    values.push(Math.round(estimate(levels, addTallies(window.map((f) => f.tally)), knownFrom(window)).rating));
  }
  return { every, values };
}
