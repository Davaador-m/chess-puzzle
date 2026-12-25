// The coach's memory: the player's own games, their study by a small engine in
// the background, and the positions worth another try.
import { signal } from '../lib.js';
import { INITIAL_FEN, playUci } from '../core/chess.js';
import { loadLevels, momentsOf, reportOf, tallyOf } from '../core/coach.js';
import { STUDY, decisionsOf } from '../core/decisions.js';
import { coachEngine } from '../core/engine.js';
import { isOver, packEval, packStudy, playersIn, positionsOf, readPgnFile, recordFrom, unpackEval, unpackStudy } from '../core/games.js';
import { loadLibrary } from '../core/openings.js';
import { persistent } from '../core/store.js';
import { nextReview } from '../core/trainer.js';
import { GameTree } from '../core/tree.js';
import { analysis } from './analysis.js';
import { go } from './router.js';

const MOST_GAMES = 300;
const MOST_ENGINES = 4;
const START_AFTER = 2500; // let the app open first
const SOON = 600000; // ms
/** Games faster than this show how someone moves, not what they see. */
const SLOW_ENOUGH = 300; // seconds per player, with 40 increments
const pause = () => new Promise((r) => setTimeout(r));
const newestFirst = (a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);

class Coach {
  /** The newest first; core/games.js describes the fields. */
  games = persistent('coach.games', []);
  /** Own positions that were tried again: { "game:ply": { level, due, seen, clean } } */
  practice = persistent('coach.practice', {});
  #adopted = persistent('coach.adopted', false);
  /** While games are being studied: { games, done, total, left?: seconds } or { failed } */
  work = signal(undefined);
  /** What came out of it, see reportOf in core/coach.js */
  report = signal(undefined);
  #facts = new WeakMap();
  #busy = new Set();
  #free = Array.from({ length: MOST_ENGINES }, (_, i) => i);
  #steps = { done: 0, total: 0, since: 0 };

  constructor() {
    setTimeout(() => this.resume(), START_AFTER);
  }

  // ------------------------------------------------------------- games

  /**
   * @param {object[]} records
   * @returns {{ added: number, known: number, older: number }} known: here already; older: not among the newest
   */
  add(records) {
    const known = new Set(this.games.peek().map((g) => g.id));
    const fresh = records.filter((r) => !known.has(r.id) && known.add(r.id));
    const kept = [...fresh, ...this.games.peek()].sort(newestFirst).slice(0, MOST_GAMES);
    const added = kept.filter((g) => fresh.includes(g)).length;
    if (added) {
      this.games.value = kept;
      this.resume();
    }
    return { added, known: records.length - fresh.length, older: fresh.length - added };
  }

  remove(id) {
    if (this.games.peek().some((g) => g.id === String(id))) this.games.value = this.games.peek().filter((g) => g.id !== String(id));
  }

  clear() {
    this.games.value = [];
    this.practice.value = {};
  }

  /** Shows a game on the analysis board, as it stood after a number of moves. */
  open(game, after = 0) {
    const other = game.level ? `Stockfish, level ${game.level}` : game.against ?? '?';
    const tree = new GameTree(game.fen ?? INITIAL_FEN, {
      Date: game.at.slice(0, 10).replaceAll('-', '.') || '????.??.??',
      White: game.you === 'white' ? 'You' : other,
      Black: game.you === 'black' ? 'You' : other,
      Result: game.result === 0.5 ? '1/2-1/2' : (game.result === 1) === (game.you === 'white') ? '1-0' : '0-1',
    });
    tree.addLine(tree.root, game.moves.split(' '));
    analysis.load(tree, { node: tree.mainline()[after - 1], orientation: game.you });
    go('analysis');
  }

  /** Takes over the games against the computer that were played before there was a coach. */
  async adopt(history) {
    if (this.#adopted.peek()) return;
    this.#adopted.value = true;
    await loadLibrary().catch(() => {});
    this.add(history.filter((h) => h.you !== 'both').flatMap((h) => {
      const [entry] = readPgnFile(h.pgn);
      const record = entry && recordFrom(entry, 'You');
      if (!record) return [];
      delete record.times; // the old notes leave out the increment
      return { ...record, id: String(h.id), at: h.date, site: 'app', level: h.level, against: undefined, from: Math.max(0, record.moves.split(' ').length - h.plies) };
    }));
  }

  /**
   * Reads a PGN file with the player's games.
   * @returns {Promise<{ names?: Array<[string, number]>, added?: number, known?: number, fast?: number, other?: number, older?: number }>}
   *   names: whose games are these? Call again with one of them. The numbers after `added` are games left out:
   *   here already, too fast, of no use (very short, unfinished, another kind of chess), not among the newest
   */
  async importPgn(text, name) {
    await loadLibrary().catch(() => {});
    const entries = readPgnFile(text);
    const names = playersIn(entries);
    if (!names.length) throw new Error('No games found in that file.');
    // The owner of a file is in every game of it.
    if (!name && names[0][1] === entries.length && names[1]?.[1] !== entries.length) [[name]] = names;
    if (!name) return { names: names.slice(0, 8) };
    const mine = entries.filter((e) => e.white === name || e.black === name).sort(newestFirst);
    const slow = mine.filter((e) => !e.clock || e.clock.base + 40 * e.clock.increment >= SLOW_ENOUGH);
    const records = [];
    let looked = 0;
    while (looked < slow.length && records.length < MOST_GAMES) {
      const record = recordFrom(slow[looked++], name);
      if (record) records.push(record);
      if (looked % 20 === 0) await pause();
    }
    const { added, known, older } = this.add(records);
    return { added, known, fast: mine.length - slow.length, other: looked - records.length, older: older + slow.length - looked };
  }

  // ------------------------------------------------------------- study

  /** Sends engines to work on every game that has not been studied yet. */
  resume() {
    const waiting = this.games.peek().filter((g) => !g.study && !this.#busy.has(g.id));
    if (!waiting.length) return;
    if (!this.#busy.size) this.#steps = { done: 0, total: 0, since: performance.now() };
    this.#steps.total = this.#steps.done + this.games.peek().filter((g) => !g.study).reduce((n, g) => n + sizeOf(g), 0);
    const most = Math.max(1, Math.min(MOST_ENGINES, Math.floor((navigator.hardwareConcurrency || 2) / 4)));
    const running = MOST_ENGINES - this.#free.length;
    for (let i = running; i < Math.min(most, running + waiting.length); i++) this.#run(this.#free.pop());
  }

  async #run(number) {
    const engine = coachEngine(number);
    engine.newGame();
    try {
      for (;;) {
        const game = this.games.peek().find((g) => !g.study && !this.#busy.has(g.id));
        if (!game) break;
        this.#busy.add(game.id);
        try {
          const found = await this.#study(game, engine);
          this.games.value = this.games.peek().map((g) => (g.id === game.id ? { ...g, ...found } : g));
        } finally {
          this.#busy.delete(game.id);
        }
      }
      if (!this.#busy.size) this.work.value = undefined;
    } catch (err) {
      this.work.value = { failed: err.message };
    } finally {
      engine.quit(); // gives the memory back
      this.#free.push(number);
    }
  }

  /** Every position of a game, the last one first, so that the engine can reuse what it has found. */
  async #study(game, engine) {
    const fen = game.fen ?? INITIAL_FEN;
    const moves = game.moves.split(' ');
    const positions = positionsOf(game);
    const look = async (line, pos) => {
      this.#step();
      if (isOver(pos)) return {};
      const result = await engine.search({ fen, moves: line, turn: pos.turn, lines: STUDY.lines, threads: STUDY.threads, hash: STUDY.hash, limit: STUDY.limit });
      if (result.failed || !result.lines[0]) throw new Error(engine.error ?? 'The engine stopped.');
      return { score: result.lines[0].score, second: result.lines[1]?.score, line: result.lines[0].pv.slice(0, STUDY.keep) };
    };
    engine.newGame();
    const evals = [];
    for (let i = moves.length; i >= 0; i--) evals[i] = await look(moves.slice(0, i), positions[i]);
    const tries = {};
    for (const [ply, uci] of Object.entries(game.undone ?? {})) {
      tries[ply] = packEval(await look([...moves.slice(0, ply), uci], playUci(positions[ply], uci).pos));
    }
    // Keep full lines only where the coach has something to say about them.
    const decisions = read({ ...game, tries }, evals);
    const full = new Set(decisions.flatMap((d) => [...(d.idea ? [d.ply] : []), ...(d.error ? [d.ply, d.ply + 1] : [])]));
    const study = packStudy(evals, (i) => (full.has(i) ? STUDY.keep : positions[i].turn === game.you ? 1 : 0));
    return { study, ...(game.undone ? { tries } : {}) };
  }

  #step() {
    const s = this.#steps;
    s.done++;
    const each = (performance.now() - s.since) / s.done;
    this.work.value = { games: this.games.peek().filter((g) => !g.study).length, done: s.done, total: s.total, left: s.done > 30 ? ((s.total - s.done) * each) / 1000 : undefined };
  }

  // ------------------------------------------------------------ report

  factsOf(game) {
    if (!this.#facts.has(game)) {
      const decisions = read(game, unpackStudy(game.study));
      this.#facts.set(game, { game, decisions, tally: tallyOf(decisions) });
    }
    return this.#facts.get(game);
  }

  /** Works out the report again, in small steps so the page stays responsive. */
  async refresh() {
    const token = (this.#token = {});
    const levels = await loadLevels();
    const facts = [];
    let began = performance.now();
    for (const game of this.games.peek()) {
      if (!game.study) continue;
      facts.push(this.factsOf(game));
      if (performance.now() - began < 12) continue;
      await pause();
      if (this.#token !== token) return;
      began = performance.now();
    }
    if (this.#token === token) this.report.value = reportOf(levels, facts);
  }
  #token;

  // ---------------------------------------------------------- practice

  /** Positions from the player's games to try again: those due first, then new ones, the worst slips first. */
  moments({ leak, game } = {}, now = Date.now()) {
    const all = this.games.peek().filter((g) => g.study && (!game || g.id === game)).flatMap((g) => momentsOf(this.factsOf(g)));
    const known = this.practice.peek();
    return all
      .filter((m) => m.decision.ply > 0 && (!leak || m.leak === leak))
      .map((m) => ({ ...m, due: known[m.id]?.due }))
      .filter((m) => !(m.due > now))
      .sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || b.weight - a.weight);
  }

  recordPractice(id, clean, now = Date.now()) {
    const next = nextReview(this.practice.peek()[id], clean, now);
    if (!clean) next.due = now + SOON; // not at once, or it would be the next position again
    this.practice.value = { ...this.practice.peek(), [id]: next };
  }
}

const sizeOf = (game) => game.moves.split(' ').length + 1 + Object.keys(game.undone ?? {}).length;

function read(game, evals) {
  const first = new Map(Object.entries(game.tries ?? {}).map(([ply, text]) => [Number(ply), { uci: game.undone[ply], eval: unpackEval(text) }]));
  return decisionsOf({ fen: game.fen, moves: game.moves.split(' '), evals, times: game.times }, game.you, { from: game.from, helped: game.helped, first });
}

export const coach = new Coach();
