// The puzzle trainer: picks puzzles, checks moves, keeps score.
import { batch, signal } from '../lib.js';
import { fenOf, opposite } from '../core/chess.js';
import { analysisEngine } from '../core/engine.js';
import { positionsOf } from '../core/games.js';
import { findPuzzle, loadPuzzleIndex, pickPuzzle } from '../core/puzzles.js';
import { START_RD, updateRating } from '../core/rating.js';
import { winPercent } from '../core/score.js';
import { moveSound, playSound } from '../core/sound.js';
import { patch, persistent } from '../core/store.js';
import { tellingThemes } from '../core/themes.js';
import { GameTree } from '../core/tree.js';
import { requestFor } from '../ui/engine.js';
import { coach } from './coach.js';

export const RUSH_MS = 180000;
export const RUSH_STRIKES = 3;
const HISTORY = 300;
const SEEN = 8000;
const CHECK_MS = 300;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A slip from one of the player's games as a puzzle: the opponent's last move, then the best answer. */
function fromOwnGame(moment) {
  const { game, decision } = moment;
  const before = decision.ply - 1;
  return { id: moment.id, own: moment, fen: fenOf(positionsOf(game)[before]), moves: [game.moves.split(' ')[before], decision.best], themes: [] };
}

class Puzzles {
  /** rating is undefined until the player has chosen a starting level */
  profile = persistent('puzzles.profile', { rating: undefined, rd: START_RD, solved: 0, failed: 0, streak: 0, bestStreak: 0, bestRush: 0 });
  /** [id, puzzle rating, solved 1/0, own rating afterwards] */
  history = persistent('puzzles.history', []);
  /** { theme: [solved, tried] } */
  themes = persistent('puzzles.themes', {});
  /** [id, rating] of puzzles to try again */
  missed = persistent('puzzles.missed', []);
  filter = persistent('puzzles.filter', { theme: '', opening: '', offset: 0, auto: false });
  #seen = persistent('puzzles.seen', []);

  /** training | streak | rush | missed | own */
  mode = signal('training');
  /** loading | intro | solve | checking | wrong | solution | done | empty | error | idle */
  phase = signal('idle');
  puzzle = signal(undefined);
  tree = signal(new GameTree());
  node = signal(this.tree.value.root);
  orientation = signal('white');
  /** What happened: { failed, hinted, hint?: 1|2, delta?, from?, other?: a good move that is not the listed one } */
  attempt = signal({});
  /** Square mark for the last move: { square, kind } */
  mark = signal(undefined);
  /** Streak and rush: { score, strikes, results: [], over, endsAt } */
  run = signal(undefined);
  timeLeft = signal(RUSH_MS);
  /** Which positions from the player's own games to practise: { leak?, game? } */
  own = signal({});
  #step = 0;
  #token = {};

  get expected() {
    return this.puzzle.peek().moves[this.#step];
  }

  start() {
    loadPuzzleIndex().catch((err) => {
      this.error = err.message;
      this.phase.value = 'error';
    });
    if (this.phase.peek() === 'idle' && this.profile.peek().rating) this.next();
  }

  place(rating) {
    patch(this.profile, { rating, rd: START_RD });
    this.next();
  }

  setFilter(changes) {
    patch(this.filter, changes);
    this.setMode('training');
  }

  practiseOwn(filter = {}) {
    this.own.value = filter;
    this.setMode('own');
  }

  setMode(mode) {
    this.mode.value = mode;
    clearInterval(this.timer);
    this.run.value = undefined;
    if (mode === 'streak' || mode === 'rush') {
      this.run.value = { score: 0, strikes: 0, results: [], over: false };
      this.timeLeft.value = RUSH_MS;
    }
    this.next();
  }

  #target() {
    const { rating } = this.profile.peek();
    const run = this.run.peek();
    // Runs start easy and climb with every solved puzzle.
    if (run) return Math.min(3000, Math.max(500, rating - 500) + run.score * (this.mode.peek() === 'rush' ? 45 : 60));
    return rating + this.filter.peek().offset;
  }

  async next() {
    const token = (this.#token = {});
    const own = this.mode.peek() === 'own';
    if (!this.profile.peek().rating && !own) return void (this.phase.value = 'idle'); // the view asks for a level first
    this.phase.value = 'loading';
    this.attempt.value = {};
    this.mark.value = undefined;
    try {
      let puzzle;
      if (own) {
        const [moment] = coach.moments(this.own.peek());
        puzzle = moment && fromOwnGame(moment);
      } else if (this.mode.peek() === 'missed') {
        const [entry] = this.missed.peek();
        if (entry) puzzle = await findPuzzle(entry[0], entry[1]);
        // A puzzle that is no longer in the files cannot be retried.
        if (entry && !puzzle) {
          this.missed.value = this.missed.peek().slice(1);
          if (this.#token === token) return void this.next();
        }
      } else {
        const { theme, opening } = this.run.peek() ? {} : this.filter.peek();
        puzzle = await pickPuzzle({ rating: this.#target(), theme, opening, seen: new Set(this.#seen.peek()) });
      }
      if (this.#token !== token) return;
      if (!puzzle) return void (this.phase.value = 'empty');
      await this.#begin(puzzle, token);
    } catch (err) {
      if (this.#token !== token) return;
      this.error = err.message;
      this.phase.value = 'error';
    }
  }

  retry() {
    const attempt = { again: true };
    this.#begin(this.puzzle.peek(), (this.#token = {}), attempt);
  }

  async #begin(puzzle, token, attempt = {}) {
    const tree = new GameTree(puzzle.fen);
    batch(() => {
      this.puzzle.value = puzzle;
      this.tree.value = tree;
      this.node.value = tree.root;
      this.orientation.value = opposite(tree.root.pos.turn);
      this.attempt.value = attempt;
      this.mark.value = undefined;
      this.phase.value = 'intro';
    });
    this.#step = 0;
    await wait(450);
    if (this.#token !== token) return;
    this.#advance();
    this.phase.value = 'solve';
    if (this.mode.peek() === 'rush' && !this.run.peek().endsAt) this.#startTimer();
  }

  /** Plays the next move of the solution. */
  #advance() {
    const next = this.tree.peek().add(this.node.peek(), this.expected);
    this.#step++;
    this.node.value = next;
    moveSound(next.san);
    return next;
  }

  async move(uci) {
    if (this.phase.peek() === 'done') return void this.#explore(uci);
    if (this.phase.peek() !== 'solve') return;
    const token = this.#token;
    const before = this.node.peek();
    const known = before.children.length;
    const played = this.tree.peek().add(before, uci);
    if (!played) return;
    const square = played.uci.slice(2, 4);
    // Any checkmate solves the puzzle, even if it is not the listed one.
    let right = played.uci === this.expected || played.pos.isCheckmate();
    const { own } = this.puzzle.peek();
    let other = false;
    if (own && !right && played.uci !== own.decision.played) {
      // Positions from real games often have more than one good move.
      batch(() => {
        this.node.value = played;
        this.phase.value = 'checking';
      });
      moveSound(played.san);
      right = other = await this.#isAsGood(before, played);
      if (this.#token !== token) return;
    }
    if (right) {
      batch(() => {
        this.node.value = played;
        this.mark.value = { square, kind: 'good' };
        this.attempt.value = { ...this.attempt.peek(), hint: undefined, other };
      });
      if (!other) moveSound(played.san);
      this.#step++;
      if (this.#step >= this.puzzle.peek().moves.length || played.pos.isCheckmate()) return void this.#finish();
      this.phase.value = 'intro';
      await wait(420);
      if (this.#token !== token) return;
      this.mark.value = undefined;
      this.#advance();
      this.phase.value = 'solve';
      return;
    }
    // Wrong: show it for a moment, then put the piece back.
    batch(() => {
      this.node.value = played;
      this.mark.value = { square, kind: 'bad' };
      this.phase.value = 'wrong';
    });
    playSound('wrong');
    this.#record(false);
    await wait(this.run.peek() ? 500 : 800);
    if (before.children.length > known) this.tree.peek().remove(played);
    if (this.#token !== token) return;
    batch(() => {
      this.node.value = before;
      this.mark.value = undefined;
      this.phase.value = 'solve';
    });
    if (this.run.peek()) this.#afterRunPuzzle(false);
  }

  /** Lets the engine compare a move with the best one. */
  async #isAsGood(before, played) {
    const best = new GameTree(before.fen);
    const chances = async (node) => {
      const result = await analysisEngine().search(requestFor(node, { lines: 1, limit: { movetime: CHECK_MS } }));
      const white = winPercent(result.lines[0]?.score);
      return before.pos.turn === 'white' ? white : 100 - white;
    };
    const answer = best.add(best.root, this.expected);
    return (await chances(answer)) - (await chances(played)) < 5;
  }

  #explore(uci) {
    const next = this.tree.peek().add(this.node.peek(), uci);
    if (!next) return;
    this.node.value = next;
    this.mark.value = undefined;
    moveSound(next.san);
  }

  #finish() {
    this.#record(true);
    playSound('correct');
    this.phase.value = 'done';
    if (this.run.peek()) return void this.#afterRunPuzzle(true);
    if (this.filter.peek().auto && !this.attempt.peek().failed) {
      const token = this.#token;
      wait(1300).then(() => this.#token === token && this.phase.peek() === 'done' && this.next());
    }
  }

  /** Counts the first result of a puzzle; anything after a mistake is practice. */
  #record(solved) {
    const attempt = this.attempt.peek();
    if (attempt.counted || attempt.again) {
      if (!solved) this.attempt.value = { ...attempt, failed: true };
      return;
    }
    const puzzle = this.puzzle.peek();
    if (puzzle.own) {
      this.attempt.value = { ...attempt, counted: true, failed: !solved };
      return void coach.recordPractice(puzzle.id, solved && !attempt.hinted);
    }
    const mode = this.mode.peek();
    const profile = this.profile.peek();
    const result = { ...attempt, counted: true, failed: !solved, from: profile.rating, delta: 0 };
    const seen = this.#seen.peek();
    this.#seen.value = [...seen, puzzle.id].slice(-SEEN);

    if (solved && !attempt.hinted) this.missed.value = this.missed.peek().filter(([id]) => id !== puzzle.id);
    if (!solved && !this.missed.peek().some(([id]) => id === puzzle.id)) this.missed.value = [...this.missed.peek(), [puzzle.id, puzzle.rating]].slice(-200);
    else if (!solved) this.missed.value = [...this.missed.peek().filter(([id]) => id !== puzzle.id), [puzzle.id, puzzle.rating]];

    if (mode === 'training') {
      const changes = { solved: profile.solved + (solved ? 1 : 0), failed: profile.failed + (solved ? 0 : 1) };
      // A solve with a hint is neither a win nor a loss.
      if (!(solved && attempt.hinted)) {
        const next = updateRating(profile, puzzle.rating, solved);
        Object.assign(changes, next);
        result.delta = next.rating - profile.rating;
        this.history.value = [...this.history.peek(), [puzzle.id, puzzle.rating, solved ? 1 : 0, next.rating]].slice(-HISTORY);
      }
      patch(this.profile, changes);
      const themes = { ...this.themes.peek() };
      for (const t of tellingThemes(puzzle.themes)) themes[t] = [(themes[t]?.[0] ?? 0) + (solved && !attempt.hinted ? 1 : 0), (themes[t]?.[1] ?? 0) + 1];
      this.themes.value = themes;
    }
    this.attempt.value = result;
  }

  hint() {
    if (this.phase.peek() !== 'solve') return;
    const a = this.attempt.peek();
    this.attempt.value = { ...a, hinted: true, hint: Math.min(2, (a.hint ?? 0) + 1) };
  }

  async showSolution() {
    if (this.phase.peek() !== 'solve') return;
    const token = this.#token;
    this.#record(false);
    this.attempt.value = { ...this.attempt.peek(), shown: true, hint: undefined };
    this.phase.value = 'solution';
    while (this.#step < this.puzzle.peek().moves.length) {
      this.#advance();
      await wait(750);
      if (this.#token !== token) return;
    }
    this.phase.value = 'done';
  }

  // ------------------------------------------------------ streak and rush

  #startTimer() {
    const endsAt = Date.now() + RUSH_MS;
    patch(this.run, { endsAt });
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      const left = Math.max(0, endsAt - Date.now());
      this.timeLeft.value = left;
      if (!left) this.#endRun();
    }, 200);
  }

  async #afterRunPuzzle(solved) {
    const token = this.#token;
    const run = this.run.peek();
    if (run.over) return;
    const next = { ...run, score: run.score + (solved ? 1 : 0), strikes: run.strikes + (solved ? 0 : 1), results: [...run.results, solved ? 1 : 0] };
    this.run.value = next;
    const limit = this.mode.peek() === 'streak' ? 1 : RUSH_STRIKES;
    if (next.strikes >= limit) return void this.#endRun();
    await wait(solved ? 350 : 0);
    if (this.#token === token) this.next();
  }

  #endRun() {
    clearInterval(this.timer);
    const run = this.run.peek();
    const best = this.mode.peek() === 'streak' ? 'bestStreak' : 'bestRush';
    const record = run.score > this.profile.peek()[best];
    if (record) patch(this.profile, { [best]: run.score });
    this.run.value = { ...run, over: true, record };
    this.attempt.value = { ...this.attempt.peek(), counted: true };
    if (this.phase.peek() !== 'done') this.phase.value = 'solve';
    playSound('end');
  }

  /** Leaves a rush running only while the page is open. */
  pause() {
    if (this.mode.peek() === 'rush' && this.run.peek() && !this.run.peek().over && this.run.peek().endsAt) this.#endRun();
  }

  // ----------------------------------------------------------- navigation

  select(node) {
    if (node && this.phase.peek() === 'done') {
      this.node.value = node;
      this.mark.value = undefined;
    }
  }
  prev() { this.select(this.node.peek().parent); }
  next1() { this.select(this.node.peek().children[0]); }
  first() { this.select(this.tree.peek().root); }
  last() { this.select(this.tree.peek().last()); }
  flip() { this.orientation.value = opposite(this.orientation.peek()); }
}

export const puzzles = new Puzzles();
