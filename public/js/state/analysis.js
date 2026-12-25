// The analysis board: one tree, the move being looked at, and the game review.
import { effect, signal } from '../lib.js';
import { analysisEngine } from '../core/engine.js';
import { loadLibrary, openingAt } from '../core/openings.js';
import { JUDGEMENTS, reviewGame, setJudgementNag } from '../core/review.js';
import { moveSound } from '../core/sound.js';
import { persistent } from '../core/store.js';
import { GameTree, pathTo } from '../core/tree.js';
import { finalScore, requestFor } from '../ui/engine.js';

/** A review shares one time budget between its positions, so long games do not take minutes. */
const REVIEW_MS = 24000;
const reviewLimit = (positions) => ({ depth: 20, movetime: Math.round(Math.max(200, Math.min(800, REVIEW_MS / positions))) });

class Analysis {
  tree = signal(new GameTree());
  node = signal(this.tree.value.root);
  orientation = signal('white');
  engineOn = persistent('analysis.engine', true);
  /** undefined | { running, done, total } | { nodes, moves, white, black } */
  review = signal(undefined);
  #saved = persistent('analysis.saved', { pgn: '', path: [], orientation: 'white' });

  constructor() {
    const { pgn, path, orientation } = this.#saved.peek();
    if (pgn) {
      try {
        const tree = GameTree.fromPgn(pgn);
        this.tree.value = tree;
        this.node.value = path.reduce((n, i) => n.children[i] ?? n, tree.root);
        this.orientation.value = orientation;
      } catch {
        // An unreadable save is not worth an error message; start fresh.
      }
    }
    let timer;
    effect(() => {
      const tree = this.tree.value;
      const node = this.node.value;
      const side = this.orientation.value;
      tree.version.value;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const empty = !tree.root.children.length && tree.isStandardStart;
        const steps = pathTo(node).map((n) => n.parent.children.indexOf(n));
        this.#saved.value = { pgn: empty ? '' : tree.toPgn(), path: steps, orientation: side };
      }, 400);
    });
  }

  load(tree, { node, orientation, review = false } = {}) {
    this.cancelReview();
    this.review.value = undefined;
    this.tree.value = tree;
    this.node.value = node ?? tree.root;
    if (orientation) this.orientation.value = orientation;
    if (review) this.runReview();
  }

  reset() {
    this.load(new GameTree(), { orientation: 'white' });
  }

  select(node, sound = true) {
    if (!node || node === this.node.peek()) return;
    const forward = node.parent === this.node.peek();
    this.node.value = node;
    if (sound && forward) moveSound(node.san);
  }

  play(uci) {
    const next = this.tree.peek().add(this.node.peek(), uci);
    if (next) this.select(next);
  }

  playLine(ucis) {
    const last = this.tree.peek().addLine(this.node.peek(), ucis);
    this.select(last, false);
    moveSound(last.san);
  }

  prev() { this.select(this.node.peek().parent); }
  next() { this.select(this.node.peek().children[0]); }
  first() { this.select(this.tree.peek().root); }
  last() {
    let n = this.node.peek();
    while (n.children[0]) n = n.children[0];
    this.select(n, false);
  }
  flip() { this.orientation.value = this.orientation.peek() === 'white' ? 'black' : 'white'; }

  remove(node) {
    const parent = this.tree.peek().remove(node);
    const inside = pathTo(this.node.peek()).includes(node);
    if (inside) this.node.value = parent;
    this.review.value = undefined;
  }

  cancelReview() {
    if (!this.review.peek()?.running) return;
    this.reviewing.abort();
    this.review.value = undefined;
  }

  /** Evaluates every main-line position, last one first so the engine can reuse its work. */
  async runReview() {
    const tree = this.tree.peek();
    const nodes = tree.mainline();
    if (!nodes.length || this.review.peek()?.running) return;
    this.reviewing = new AbortController();
    const { signal } = this.reviewing;
    const all = [tree.root, ...nodes];
    const found = new Map();
    const limit = reviewLimit(all.length);
    this.review.value = { running: true, done: 0, total: all.length };
    await loadLibrary().catch(() => {});
    analysisEngine().newGame();
    for (let i = all.length - 1; i >= 0; i--) {
      const node = all[i];
      const over = finalScore(node.pos);
      if (over) found.set(node, { score: over });
      else {
        let result;
        let engine;
        do {
          engine = analysisEngine();
          await engine.idle(); // a position someone is looking at goes first
          result = await engine.search(requestFor(node, { lines: 1, limit }), undefined, signal);
          if (signal.aborted) return;
        } while (result.cancelled && !result.failed);
        if (result.failed || !result.lines[0]) {
          this.review.value = { error: engine.error ?? 'The engine stopped. Please try again.' };
          return;
        }
        found.set(node, { score: result.lines[0].score, best: result.best, line: result.lines[0].pv });
      }
      this.review.value = { running: true, done: all.length - i, total: all.length };
    }
    let inBook = true;
    const moves = nodes.map((n) => {
      inBook &&= Boolean(openingAt(n.key));
      return { uci: n.uci, book: inBook };
    });
    const result = reviewGame(all.map((n) => found.get(n)), moves, tree.root.pos.turn);
    all.forEach((n) => {
      const f = found.get(n);
      n.score = f.score;
      n.best = f.best;
      n.bestLine = f.line;
    });
    nodes.forEach((n, i) => {
      n.judgement = result.moves[i].judgement;
      n.nags = setJudgementNag(n.nags, n.judgement);
    });
    tree.touch();
    this.review.value = { nodes, ...result };
  }
}

export const analysis = new Analysis();

/** "Mistake. Best was 14. Nf3" for the move on the board, once reviewed. */
export function verdictOf(node) {
  if (!node?.parent || !node.judgement || node.judgement === 'good') return undefined;
  return { ...JUDGEMENTS[node.judgement], kind: node.judgement, best: node.parent.best, line: node.parent.bestLine };
}
