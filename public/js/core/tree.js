// A game with variations. Nodes are plain objects; the tree carries a version
// signal so views re-render when moves are added, removed or annotated.
import { signal } from '../lib.js';
import { INITIAL_FEN, applyMove, fenOf, keyOf, moveFromSan, moveFromUci, positionFromFen } from './chess.js';
import { Node as PgnNode, ChildNode, makeComment, makePgn, parseComment, parsePgn } from '../../vendor/chessops/pgn.js';

let nextId = 1;

function makeNode(parent, pos, san, uci) {
  return {
    id: nextId++,
    parent,
    children: [],
    pos,
    fen: fenOf(pos),
    key: keyOf(pos),
    ply: parent ? parent.ply + 1 : (pos.fullmoves - 1) * 2 + (pos.turn === 'black' ? 1 : 0),
    san,
    uci,
    comment: '',
    nags: [],
    score: undefined, // { cp } | { mate }
    depth: 0,
    clock: undefined, // seconds left after the move
  };
}

export class GameTree {
  constructor(fen = INITIAL_FEN, headers = {}) {
    this.root = makeNode(undefined, positionFromFen(fen));
    this.headers = headers;
    this.version = signal(0);
  }

  touch() {
    this.version.value = this.version.peek() + 1; // peek: changing a tree must not subscribe anyone to it
  }

  get isStandardStart() {
    return this.root.fen === INITIAL_FEN;
  }

  /** Adds a move after `node`, or returns the existing node for it. Undefined if illegal. */
  add(node, uci) {
    const move = moveFromUci(node.pos, uci);
    return move && this.#attach(node, applyMove(node.pos, move));
  }

  addSan(node, san) {
    const move = moveFromSan(node.pos, san);
    return move && this.#attach(node, applyMove(node.pos, move));
  }

  #attach(node, step) {
    const existing = node.children.find((c) => c.uci === step.uci);
    if (existing) return existing;
    const child = makeNode(node, step.pos, step.san, step.uci);
    node.children.push(child);
    this.touch();
    return child;
  }

  /** Adds a sequence of UCI moves; returns the last node reached. */
  addLine(node, ucis) {
    for (const uci of ucis) {
      const next = this.add(node, uci);
      if (!next) break;
      node = next;
    }
    return node;
  }

  addSanLine(node, sans) {
    for (const san of sans) {
      const next = this.addSan(node, san);
      if (!next) break;
      node = next;
    }
    return node;
  }

  mainline() {
    const out = [];
    for (let n = this.root.children[0]; n; n = n.children[0]) out.push(n);
    return out;
  }

  last() {
    return this.mainline().at(-1) ?? this.root;
  }

  isMainline(node) {
    for (let n = node; n.parent; n = n.parent) if (n.parent.children[0] !== n) return false;
    return true;
  }

  /** Moves the whole branch leading to `node` up one step, or all the way to the main line. */
  promote(node, toMain = false) {
    for (let n = node; n.parent; n = n.parent) {
      const list = n.parent.children;
      const i = list.indexOf(n);
      if (i > 0) {
        list.splice(i, 1);
        list.splice(toMain ? 0 : i - 1, 0, n);
        if (!toMain) break;
      }
    }
    this.touch();
  }

  /** Deletes the node and everything after it; returns the parent. */
  remove(node) {
    if (!node.parent) return node;
    node.parent.children = node.parent.children.filter((c) => c !== node);
    this.touch();
    return node.parent;
  }

  toPgn() {
    const headers = new Map(Object.entries({ Event: 'Tabiya', Site: 'Local', Date: '????.??.??', Round: '-', White: '?', Black: '?', Result: '*', ...this.headers }));
    if (!this.isStandardStart) {
      headers.set('SetUp', '1');
      headers.set('FEN', this.root.fen);
    }
    const convert = (node, target) => {
      for (const child of node.children) {
        const data = { san: child.san, nags: child.nags.length ? child.nags : undefined };
        const comment = makeComment({
          text: child.comment,
          clock: child.clock,
          evaluation: child.score && (child.score.mate !== undefined ? { mate: child.score.mate } : { pawns: child.score.cp / 100 }),
        });
        if (comment) data.comments = [comment];
        const next = new ChildNode(data);
        target.children.push(next);
        convert(child, next);
      }
    };
    const moves = new PgnNode();
    convert(this.root, moves);
    return makePgn({ headers, moves });
  }

  /** Reads the first game in a PGN. Throws an Error with a readable message. */
  static fromPgn(text) {
    const [game] = parsePgn(text.trim());
    if (!game || (!game.moves.children.length && !game.headers.has('FEN'))) throw new Error('No moves found in that PGN.');
    const variant = (game.headers.get('Variant') ?? 'standard').toLowerCase();
    if (!['standard', 'chess', 'from position', 'fromposition'].includes(variant)) throw new Error(`Only standard chess is supported, not "${game.headers.get('Variant')}".`);
    const tree = new GameTree(game.headers.get('FEN') ?? INITIAL_FEN, Object.fromEntries(game.headers));
    let problem;
    const walk = (source, node) => {
      for (const child of source.children) {
        const move = moveFromSan(node.pos, child.data.san);
        if (!move) {
          problem ??= { san: child.data.san, ply: node.ply + 1, main: tree.isMainline(node) };
          continue;
        }
        const added = tree.#attach(node, applyMove(node.pos, move));
        added.nags = child.data.nags ?? [];
        const notes = [];
        for (const raw of [...(child.data.startingComments ?? []), ...(child.data.comments ?? [])]) {
          const c = parseComment(raw);
          if (c.text) notes.push(c.text);
          if (c.clock !== undefined) added.clock = c.clock;
          if (c.evaluation) added.score = 'mate' in c.evaluation ? { mate: c.evaluation.mate } : { cp: Math.round(c.evaluation.pawns * 100) };
        }
        added.comment = notes.join(' ');
        walk(child, added);
      }
    };
    walk(game.moves, tree.root);
    if (!tree.root.children.length && problem) throw new Error(`"${problem.san}" is not a legal move here.`);
    tree.problem = problem?.main ? `Stopped at move ${Math.ceil(problem.ply / 2)}: "${problem.san}" is not legal.` : undefined;
    return tree;
  }
}

/** Nodes from the first move up to and including `node`. */
export function pathTo(node) {
  const out = [];
  for (let n = node; n.parent; n = n.parent) out.push(n);
  return out.reverse();
}

/** Position keys from the start to `node`, for the repetition rule. */
export const keysTo = (node) => {
  const out = [];
  for (let n = node; n; n = n.parent) out.push(n.key);
  return out.reverse();
};

export const rootOf = (node) => {
  while (node.parent) node = node.parent;
  return node;
};
