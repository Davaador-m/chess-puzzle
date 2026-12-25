// A game against the computer or between two people at one board.
import { batch, effect, signal } from '../lib.js';
import { chooseMove, levelOf, searchFor } from '../core/bots.js';
import { INITIAL_FEN, gameEnd, opposite, resultText } from '../core/chess.js';
import { analysisEngine, opponentEngine } from '../core/engine.js';
import { loadLibrary, openingOf } from '../core/openings.js';
import { scoreValue } from '../core/score.js';
import { moveSound, playSound } from '../core/sound.js';
import { patch, persistent, settings } from '../core/store.js';
import { GameTree, keysTo, pathTo, rootOf } from '../core/tree.js';
import { requestFor } from '../ui/engine.js';
import { toast } from '../ui/parts.js';
import { coach } from './coach.js';

export const CLOCKS = [
  ['none', 'No clock'],
  ['1+0', '1 minute'],
  ['3+2', '3 minutes + 2 seconds a move'],
  ['5+3', '5 minutes + 3 seconds a move'],
  ['10+0', '10 minutes'],
  ['15+10', '15 minutes + 10 seconds a move'],
  ['30+20', '30 minutes + 20 seconds a move'],
];
const HISTORY_SIZE = 100;
const COACH_PLIES = 10; // shorter games show nothing
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const parseClock = (text) => {
  if (text === 'none') return undefined;
  const [minutes, seconds] = text.split('+').map(Number);
  return { initial: minutes * 60000, increment: seconds * 1000 };
};

class Play {
  setup = persistent('play.setup', { opponent: 'computer', level: 3, color: 'random', clock: 'none', showEval: false, rotate: false });
  history = persistent('play.history', []);
  /** Custom start for the next game: { fen, moves, label } */
  start = signal(undefined);
  setupOpen = signal(true);
  tree = signal(new GameTree());
  node = signal(this.tree.value.root);
  /**
   * { id, opponent, level, you: 'white'|'black'|'both', clock, startPly, result, log }
   * log: what the coach wants to know besides the moves, by the number of moves before it:
   *   times (seconds), undone (first tries that were taken back), helped (played after a hint)
   */
  game = signal(undefined);
  orientation = signal('white');
  thinking = signal(false);
  hint = signal(undefined);
  /** Milliseconds left: { white, black, running } */
  clocks = signal(undefined);
  #saved = persistent('play.current', {});
  #turnStarted = 0;
  #yourTurnSince = 0;

  constructor() {
    this.#restore();
    setInterval(() => this.#tick(), 100);
    coach.adopt(this.history.peek());
    effect(() => {
      this.node.value; // a hint is only good for the position it was asked in
      this.hint.value = undefined;
    });
  }

  get last() {
    return this.tree.peek().last();
  }

  get active() {
    const g = this.game.value;
    return Boolean(g && !g.result);
  }

  // ------------------------------------------------------------- starting

  /** Prepares a new game from a position in another view. */
  startFrom(node, label) {
    const moves = pathTo(node).map((n) => n.uci);
    if (!moves.length && rootOf(node).fen === INITIAL_FEN) this.start.value = undefined;
    else this.start.value = { fen: rootOf(node).fen, moves, label: label ?? openingOf(node)?.name ?? 'Position from the analysis board' };
    this.setupOpen.value = true;
    this.#showStart();
  }

  clearStart() {
    this.start.value = undefined;
    this.#showStart();
  }

  /** While no game is running, the board shows where the next one will begin. */
  #showStart() {
    if (this.active) return;
    const s = this.start.peek();
    const tree = new GameTree(s?.fen ?? INITIAL_FEN);
    batch(() => {
      this.game.value = undefined;
      this.tree.value = tree;
      this.node.value = tree.addLine(tree.root, s?.moves ?? []);
      this.clocks.value = undefined;
    });
  }

  openSetup() {
    this.setupOpen.value = true;
    this.#showStart();
  }

  newGame(overrides = {}) {
    this.#cancelThinking();
    const s = { ...this.setup.peek(), ...overrides };
    const start = this.start.peek();
    const tree = new GameTree(start?.fen ?? INITIAL_FEN);
    const node = tree.addLine(tree.root, start?.moves ?? []);
    if (gameEnd(node.pos)) return void toast('The game is already over in that position. Choose another start.');
    const you = s.opponent === 'human' ? 'both' : s.color === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : s.color;
    const clock = parseClock(s.clock);
    batch(() => {
      this.tree.value = tree;
      this.node.value = node;
      this.game.value = { id: Date.now(), opponent: s.opponent, level: s.level, you, clock, clockName: s.clock, startPly: node.ply, result: undefined, log: { times: {}, undone: {}, helped: [] } };
      this.orientation.value = you === 'black' ? 'black' : 'white';
      this.clocks.value = clock ? { white: clock.initial, black: clock.initial, running: undefined } : undefined;
      this.setupOpen.value = false;
    });
    this.#save();
    this.#continue();
  }

  rematch() {
    const g = this.game.peek();
    this.newGame({ opponent: g.opponent, level: g.level, clock: g.clockName, color: g.you === 'both' ? 'white' : opposite(g.you) });
  }

  // -------------------------------------------------------------- playing

  /** The side the person at the board may move now. */
  movable() {
    const g = this.game.value;
    if (!g || g.result || this.node.value !== this.last) return undefined;
    return g.you === 'both' ? this.node.value.pos.turn : g.you;
  }

  move(uci) {
    const g = this.game.peek();
    const at = this.last;
    if (!g || g.result || this.node.peek() !== at) return;
    if (g.you !== 'both' && at.pos.turn !== g.you) return;
    if (g.log) g.log.times[at.ply - rootOf(at).ply] ??= Math.round((performance.now() - this.#yourTurnSince) / 100) / 10;
    this.#apply(uci);
  }

  #apply(uci) {
    const at = this.last;
    const next = this.tree.peek().add(at, uci);
    if (!next) return;
    this.#stopClock(at.pos.turn);
    const g = this.game.peek();
    batch(() => {
      if (this.clocks.peek()) next.clock = Math.round(this.clocks.peek()[at.pos.turn] / 1000);
      this.node.value = next;
      if (g.you === 'both' && this.setup.peek().rotate) this.orientation.value = next.pos.turn;
    });
    moveSound(next.san);
    this.#save();
    this.#continue();
  }

  #continue() {
    const g = this.game.peek();
    const at = this.last;
    const end = gameEnd(at.pos, keysTo(at));
    if (end) return this.#finish(end);
    if (at.ply > g.startPly) this.#startClock(at.pos.turn);
    if (g.opponent === 'computer' && at.pos.turn !== g.you) this.#computerMove();
    else this.#yourTurnSince = performance.now();
    return undefined;
  }

  async #computerMove() {
    const g = this.game.peek();
    const at = this.last;
    const job = (this.job = {});
    const began = performance.now();
    this.thinking.value = true;
    const clocks = this.clocks.peek();
    const budget = clocks ? clocks[at.pos.turn] / 30 + g.clock.increment * 0.6 : undefined;
    const engine = opponentEngine(g.level === 10 ? settings.peek().engine : 'lite');
    const { threads, hash } = requestFor(at);
    const bot = levelOf(g.level);
    const wanted = searchFor(bot, budget);
    const result = await engine.search({ ...requestFor(at), hash: Math.min(hash, 64), ...wanted, threads: wanted.threads ?? threads });
    if (this.job !== job) return;
    const uci = result.failed ? undefined : chooseMove(bot, result, at.pos.turn);
    if (!uci) {
      this.thinking.value = false;
      toast(`The computer could not move: ${engine.error ?? 'the engine stopped'}. Take back a move to try again.`, 6000);
      return;
    }
    // An instant reply feels abrupt; a short pause also leaves room for a premove.
    const pause = Math.min(300 + Math.random() * 500, budget ?? Infinity) - (performance.now() - began);
    if (pause > 0) await sleep(pause);
    if (this.job !== job) return;
    this.thinking.value = false;
    this.#apply(uci);
  }

  #cancelThinking() {
    this.job = undefined;
    if (!this.thinking.peek()) return;
    this.thinking.value = false;
    opponentEngine(this.game.peek()?.level === 10 ? settings.peek().engine : 'lite').stop();
  }

  canTakeBack() {
    const g = this.game.value;
    this.tree.value.version.value;
    if (!g || g.result) return false;
    const played = this.last.ply - g.startPly;
    const mine = g.you === 'both' ? 1 : (this.last.pos.turn === g.you ? 2 : 1);
    return played >= mine;
  }

  takeBack() {
    if (!this.canTakeBack()) return;
    const g = this.game.peek();
    const plies = g.you === 'both' || this.last.pos.turn !== g.you ? 1 : 2;
    this.#cancelThinking();
    let node = this.last;
    for (let i = 0; i < plies; i++) {
      const { uci } = node;
      node = this.tree.peek().remove(node);
      if (g.log && node.pos.turn === g.you) this.#noteUndone(g.log, node.ply - rootOf(node).ply, uci);
    }
    this.node.value = node;
    this.#yourTurnSince = performance.now();
    if (this.clocks.peek()) this.#startClock(node.pos.turn);
    if (g.you === 'both' && this.setup.peek().rotate) this.orientation.value = node.pos.turn;
    this.#save();
  }

  /** Keeps the first try in this position, and forgets what came after it. */
  #noteUndone(log, ply, uci) {
    for (const part of [log.times, log.undone]) for (const later in part) if (later > ply) delete part[later];
    log.helped = log.helped.filter((p) => p <= ply);
    log.undone[ply] ??= uci;
  }

  async askHint() {
    const at = this.last;
    const { log } = this.game.peek();
    this.node.value = at;
    this.hint.value = { waiting: true };
    const ply = at.ply - rootOf(at).ply;
    if (log && !(ply in log.undone) && !log.helped.includes(ply)) log.helped.push(ply); // a try made before still counts
    const result = await analysisEngine().search(requestFor(at, { lines: 1, limit: { movetime: 900 } }));
    if (this.node.peek() === at && this.hint.peek()?.waiting) this.hint.value = result.best ? { uci: result.best } : undefined;
  }

  resign() {
    const g = this.game.peek();
    if (!this.active) return;
    const loser = g.you === 'both' ? this.last.pos.turn : g.you;
    this.#finish({ winner: opposite(loser), reason: 'resignation' });
  }

  async offerDraw() {
    const g = this.game.peek();
    if (!this.active) return;
    if (g.you === 'both') return void this.#finish({ winner: undefined, reason: 'agreement' });
    const at = this.last;
    if (this.thinking.peek()) return void toast('Offer a draw when it is your turn.');
    if (at.ply - g.startPly < 20) return void toast('The computer wants to play on. Ask again later in the game.');
    const result = await opponentEngine('lite').search(requestFor(at, { threads: 1, hash: 64, limit: { depth: 13 } }));
    if (this.last !== at || !this.active || !result.lines[0]) return;
    const forComputer = (g.you === 'white' ? -1 : 1) * scoreValue(result.lines[0].score);
    if (forComputer <= 25) this.#finish({ winner: undefined, reason: 'agreement' });
    else toast('The computer declines. It likes its position.');
  }

  #finish(end) {
    this.#cancelThinking();
    this.#stopClock();
    const g = this.game.peek();
    const tree = this.tree.peek();
    const today = new Date();
    const names = { white: this.nameOf('white'), black: this.nameOf('black') };
    tree.headers = {
      Event: g.opponent === 'computer' ? 'Game against the computer' : 'Game at one board',
      Date: `${today.getFullYear()}.${String(today.getMonth() + 1).padStart(2, '0')}.${String(today.getDate()).padStart(2, '0')}`,
      White: names.white,
      Black: names.black,
      Result: resultText(end.winner),
      Termination: end.reason,
    };
    this.game.value = { ...g, result: end };
    this.node.value = this.last;
    playSound('end');
    this.#save();
    const entry = { id: g.id, date: today.toISOString(), ...names, you: g.you, level: g.level, winner: end.winner, reason: end.reason, plies: this.last.ply - g.startPly, opening: openingOf(this.last)?.name, pgn: tree.toPgn() };
    if (entry.plies >= 2) this.history.value = [entry, ...this.history.peek().filter((h) => h.id !== g.id)].slice(0, HISTORY_SIZE);
    if (g.opponent === 'computer' && entry.plies >= COACH_PLIES) coach.add([this.#recordFor(entry)]);
  }

  /** The game as the coach keeps it, see core/games.js. */
  #recordFor({ id, date, winner, opening }) {
    const { you, level, startPly, log } = this.game.peek();
    const { root } = this.tree.peek();
    const filled = (o) => (Object.keys(o ?? {}).length ? o : undefined);
    return {
      id: String(id), at: date, site: 'app', you, level, opening,
      result: !winner ? 0.5 : winner === you ? 1 : 0,
      fen: root.fen === INITIAL_FEN ? undefined : root.fen,
      from: startPly - root.ply,
      moves: this.tree.peek().mainline().map((n) => n.uci).join(' '),
      times: filled(log?.times), undone: filled(log?.undone), helped: filled(log?.helped),
    };
  }

  nameOf(color) {
    const g = this.game.value;
    if (!g || g.you === 'both') return color === 'white' ? 'White' : 'Black';
    return g.you === color ? 'You' : `Stockfish, level ${g.level} (${levelOf(g.level).name})`;
  }

  /** "You won by checkmate" */
  resultLine() {
    const g = this.game.value;
    if (!g?.result) return undefined;
    const { winner, reason } = g.result;
    if (!winner) return { title: 'Draw', text: reason === 'stalemate' ? 'Stalemate: no legal moves and no check.' : `By ${reason}.`, kind: '' };
    const how = { time: 'on time', resignation: 'by resignation', checkmate: 'by checkmate' }[reason] ?? reason;
    if (g.you === 'both') return { title: `${winner === 'white' ? 'White' : 'Black'} wins`, text: `Won ${how}.`, kind: 'good' };
    return winner === g.you ? { title: 'You won', text: `Won ${how}.`, kind: 'good' } : { title: 'You lost', text: `Lost ${how}.`, kind: 'bad' };
  }

  // ---------------------------------------------------------------- clock

  #startClock(color) {
    if (!this.clocks.peek()) return;
    this.#turnStarted = performance.now();
    this.clocks.value = { ...this.clocks.peek(), running: color };
  }

  #stopClock(color) {
    const c = this.clocks.peek();
    if (!c?.running) return;
    const used = performance.now() - this.#turnStarted;
    const left = Math.max(0, c[c.running] - used);
    const bonus = color === c.running ? this.game.peek().clock.increment : 0;
    this.clocks.value = { ...c, [c.running]: left + bonus, running: undefined };
  }

  #tick() {
    const c = this.clocks.peek();
    if (!c?.running || !this.active) return;
    const left = c[c.running] - (performance.now() - this.#turnStarted);
    if (left <= 0) {
      const loser = c.running;
      this.clocks.value = { ...c, [loser]: 0, running: undefined };
      const canWin = !this.last.pos.hasInsufficientMaterial(opposite(loser));
      this.#finish(canWin ? { winner: opposite(loser), reason: 'time' } : { winner: undefined, reason: 'time against insufficient material' });
      return;
    }
    const you = this.game.peek().you;
    if (left < 10000 && !c.warned?.[c.running] && (you === c.running || you === 'both')) {
      playSound('low');
      this.clocks.value = { ...c, warned: { ...c.warned, [c.running]: true } };
    }
    this.now.value = performance.now();
  }
  now = signal(0);

  /** Time to show for a side, in ms. */
  timeLeft(color) {
    const c = this.clocks.value;
    if (!c) return undefined;
    if (c.running !== color) return c[color];
    this.now.value;
    return Math.max(0, c[color] - (performance.now() - this.#turnStarted));
  }

  // ------------------------------------------------------- saved position

  #save() {
    const g = this.game.peek();
    const c = this.clocks.peek();
    this.#saved.value = {
      game: g, fen: this.tree.peek().root.fen, moves: this.tree.peek().mainline().map((n) => n.uci),
      clocks: c && { white: c.white, black: c.black }, headers: this.tree.peek().headers, orientation: this.orientation.peek(),
    };
  }

  #restore() {
    const { game, fen, moves, clocks, headers, orientation } = this.#saved.peek();
    if (!game || game.result) return;
    try {
      const tree = new GameTree(fen, headers);
      this.tree.value = tree;
      this.node.value = tree.addLine(tree.root, moves);
      this.game.value = game;
      this.orientation.value = orientation;
      this.clocks.value = clocks ?? undefined;
      this.setupOpen.value = false;
      setTimeout(() => this.#continue(), 0);
    } catch {
      this.game.value = undefined;
    }
  }

  removeFromHistory(id) {
    this.history.value = this.history.peek().filter((h) => h.id !== id);
    coach.remove(id);
  }

  setOption(changes) {
    patch(this.setup, changes);
  }

  // ----------------------------------------------------------- navigation

  select(node) {
    if (!node) return;
    this.node.value = node;
  }
  prev() { this.select(this.node.peek().parent); }
  next() { this.select(this.node.peek().children[0]); }
  first() { this.select(this.tree.peek().root); }
  goLast() { this.select(this.last); }
  flip() { this.orientation.value = this.orientation.peek() === 'white' ? 'black' : 'white'; }
}

loadLibrary().catch(() => {});
export const play = new Play();
