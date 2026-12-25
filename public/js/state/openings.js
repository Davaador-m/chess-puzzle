// The openings lab: exploring variations on the board, and testing them.
import { batch, signal } from '../lib.js';
import { INITIAL_FEN, moveFromSan, opposite, uciOf } from '../core/chess.js';
import { analysisEngine } from '../core/engine.js';
import { bookAt, library, loadBook, loadLibrary, openingAt } from '../core/openings.js';
import { moveSound, playSound } from '../core/sound.js';
import { persistent } from '../core/store.js';
import { canTest, pickLines, recordLine, sharedPlies } from '../core/trainer.js';
import { GameTree } from '../core/tree.js';
import { finalScore, requestFor } from '../ui/engine.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** A move this common among strong players is a fair answer, just not the one asked for. */
const FAIR_SHARE = 0.08;

class Openings {
  tree = signal(new GameTree());
  node = signal(this.tree.value.root);
  orientation = signal('white');
  query = signal('');
  sort = signal('games');
  family = signal(undefined);
  /** The side being studied: tests ask for this side's moves. */
  side = signal('white');
  engineOn = persistent('openings.engine', true);
  options = persistent('openings.options', { size: 10 });
  test = signal(undefined);

  load() {
    return Promise.all([loadLibrary(), loadBook()]).catch((err) => (this.error = err.message));
  }

  openFamily(family) {
    this.family.value = family;
    this.setSide(family.side);
    this.show(family.main);
  }

  setSide(side) {
    this.side.value = side;
    this.orientation.value = side;
  }

  /** Puts a variation on the board. */
  show(opening) {
    const tree = new GameTree();
    const last = tree.addSanLine(tree.root, opening.sans);
    batch(() => {
      this.test.value = undefined;
      this.tree.value = tree;
      this.node.value = last;
      const family = library.peek()?.byFamily.get(opening.family);
      if (family && family !== this.family.peek()) {
        this.family.value = family;
        this.setSide(family.side);
      }
    });
    moveSound(last.san);
  }

  closeFamily() {
    this.family.value = undefined;
  }

  play(uci) {
    const next = this.tree.peek().add(this.node.peek(), uci);
    if (next) this.select(next);
  }
  playLine(ucis) {
    this.node.value = this.tree.peek().addLine(this.node.peek(), ucis);
  }
  select(node) {
    if (!node) return;
    if (node.parent === this.node.peek()) moveSound(node.san);
    this.node.value = node;
  }
  prev() { this.select(this.node.peek().parent); }
  next() { this.select(this.node.peek().children[0]); }
  first() { this.select(this.tree.peek().root); }
  last() {
    let n = this.node.peek();
    while (n.children[0]) n = n.children[0];
    this.node.value = n;
  }
  flip() { this.orientation.value = opposite(this.orientation.peek()); }

  // ---------------------------------------------------------------- testing

  /** Starts a test on the given variations (or the best choice among many). */
  startTest(candidates, size = this.options.peek().size) {
    const side = this.side.peek();
    const lines = candidates.length === 1 ? candidates.filter((o) => canTest(o, side)) : pickLines(candidates, side, size);
    if (!lines.length) return;
    this.#runTest(lines, side);
  }

  #runTest(lines, side) {
    this.orientation.value = side;
    this.test.value = new OpeningTest(this, lines, side);
    this.test.value.begin(0);
  }

  endTest() {
    const test = this.test.peek();
    if (!test) return;
    test.cancel();
    this.show(test.line.value ?? test.lines.at(-1));
  }

  retryMissed() {
    const test = this.test.peek();
    this.#runTest(test.lines.filter((_, i) => !test.results.peek()[i]?.clean), test.side);
  }
}

class OpeningTest {
  constructor(lab, lines, side) {
    this.lab = lab;
    this.lines = lines;
    this.side = side;
    this.index = signal(0);
    this.line = signal(lines[0]);
    /** opponent | answer | wrong | done | finished */
    this.phase = signal('opponent');
    /** { kind: 'wrong'|'other', san, name?, share?, yours?, book? } about the last answer */
    this.feedback = signal(undefined);
    this.mark = signal(undefined);
    this.help = signal(0); // 0 none, 1 which piece, 2 the move
    this.misses = signal(0);
    this.results = signal([]);
    this.tokens = {};
  }

  cancel() {
    this.token = undefined;
    this.comparing?.abort();
  }

  get expected() {
    return this.line.peek().sans[this.ply];
  }

  /** The expected move as UCI, for hints. Called while drawing, so it must not touch any signal. */
  expectedUci() {
    const { pos } = this.lab.node.peek();
    return uciOf(pos, moveFromSan(pos, this.expected));
  }

  async begin(index) {
    const token = (this.token = {});
    const line = this.lines[index];
    // Skip what the previous line already proved, up to where the two part.
    let from = index ? sharedPlies(this.lines[index - 1].sans, line.sans) : 0;
    const mine = (ply) => (ply % 2 === 0) === (this.side === 'white');
    while (from > 0 && !line.sans.some((_, ply) => ply >= from && mine(ply))) from--;
    const tree = new GameTree(INITIAL_FEN);
    batch(() => {
      this.index.value = index;
      this.line.value = line;
      this.misses.value = 0;
      this.feedback.value = undefined;
      this.mark.value = undefined;
      this.help.value = 0;
      this.phase.value = 'opponent';
      this.lab.tree.value = tree;
      this.lab.node.value = tree.addSanLine(tree.root, line.sans.slice(0, from));
    });
    this.ply = from;
    await wait(from ? 500 : 250);
    if (this.token === token) this.#continue();
  }

  async #continue() {
    const token = this.token;
    const line = this.line.peek();
    const mine = () => (this.ply % 2 === 0) === (this.side === 'white');
    while (this.ply < line.sans.length && !mine()) {
      this.phase.value = 'opponent';
      await wait(420);
      if (this.token !== token) return;
      this.#playExpected();
    }
    if (this.ply >= line.sans.length) return void this.#lineDone();
    this.help.value = 0;
    this.wrongHere = 0;
    this.phase.value = 'answer';
  }

  #playExpected() {
    const next = this.lab.tree.peek().addSan(this.lab.node.peek(), this.expected);
    this.lab.node.value = next;
    this.ply++;
    moveSound(next.san);
    return next;
  }

  async answer(uci) {
    if (this.phase.peek() !== 'answer') return;
    const token = this.token;
    const before = this.lab.node.peek();
    const tree = this.lab.tree.peek();
    const played = tree.add(before, uci);
    if (!played) return;
    if (played.san === this.expected) {
      this.ply++;
      batch(() => {
        this.phase.value = 'opponent'; // nothing is expected from the player until #continue says so
        this.help.value = 0;
        this.lab.node.value = played;
        this.feedback.value = undefined;
        this.mark.value = { square: played.uci.slice(2, 4), kind: 'good' };
      });
      moveSound(played.san);
      await wait(260);
      if (this.token !== token) return;
      this.mark.value = undefined;
      return void this.#continue();
    }
    // Not the move of this line. Is it another known move, or a mistake?
    const inBook = bookAt(before)?.moves.find((m) => m.uci === played.uci);
    const named = openingAt(played.key);
    const fair = (inBook?.share ?? 0) >= FAIR_SHARE || (named && !inBook);
    batch(() => {
      this.lab.node.value = played;
      this.phase.value = 'wrong';
      this.mark.value = { square: played.uci.slice(2, 4), kind: fair ? 'book' : 'bad' };
      this.feedback.value = { kind: fair ? 'other' : 'wrong', san: played.san, name: named?.name, share: inBook?.share };
      if (!fair) {
        this.misses.value++;
        this.wrongHere++;
      }
    });
    playSound(fair ? 'move' : 'wrong');
    this.#compare(before, played, token);
    await wait(900);
    if (this.token !== token) return;
    tree.remove(played);
    batch(() => {
      this.lab.node.value = before;
      this.mark.value = undefined;
      this.phase.value = 'answer';
      if (this.wrongHere >= 2) this.help.value = 2; // twice is enough guessing
    });
  }

  /** Lets the engine say what the played move is worth next to the line's move. */
  async #compare(before, played, token) {
    const probe = new GameTree(before.fen);
    const right = probe.addSan(probe.root, this.expected);
    const wrong = probe.add(probe.root, played.uci);
    this.comparing?.abort();
    this.comparing = new AbortController();
    const { signal } = this.comparing;
    const scoreOf = async (node) => finalScore(node.pos) ?? (await analysisEngine().search(requestFor(node, { lines: 1, limit: { movetime: 450 } }), undefined, signal)).lines[0]?.score;
    const yours = await scoreOf(wrong);
    const book = await scoreOf(right);
    const f = this.feedback.peek();
    if (this.token === token && yours && book && f?.san === played.san) this.feedback.value = { ...f, yours, book };
  }

  giveHint() {
    if (this.phase.peek() !== 'answer') return;
    this.help.value = Math.min(2, this.help.peek() + 1);
    this.misses.value = Math.max(1, this.misses.peek());
  }

  #lineDone() {
    const line = this.line.peek();
    const misses = this.misses.peek();
    const clean = misses === 0;
    recordLine(line, this.side, clean);
    const results = [...this.results.peek()];
    results[this.index.peek()] = { clean, misses };
    batch(() => {
      this.results.value = results;
      this.phase.value = 'done';
      this.help.value = 0;
    });
    playSound('correct');
    if (clean && this.lines.length > 1) {
      const token = this.token;
      wait(1200).then(() => this.token === token && this.phase.peek() === 'done' && this.nextLine());
    }
  }

  repeatLine() {
    this.begin(this.index.peek());
  }

  nextLine() {
    const next = this.index.peek() + 1;
    if (next < this.lines.length) this.begin(next);
    else this.phase.value = 'finished';
  }

  skipLine() {
    const results = [...this.results.peek()];
    results[this.index.peek()] ??= { clean: false, skipped: true };
    this.results.value = results;
    this.nextLine();
  }
}

export const openings = new Openings();
