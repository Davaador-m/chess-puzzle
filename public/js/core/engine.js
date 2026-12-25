// Talks UCI to Stockfish running in a Web Worker.
//
// One Engine runs one search at a time. Asking for a new search stops the
// current one first; only the latest request waits, older ones are dropped.
// Several parts of the app share an engine, so each one cancels its own search
// through an AbortSignal, and long jobs wait for idle() to let others go first.
import { signal } from '../lib.js';
import { isLocal, settings } from './store.js';

const CANCELLED = { lines: [], depth: 0, cancelled: true };
const BASE = new URL('../../vendor/stockfish/', import.meta.url).href;
const FILES = {
  full: { file: 'stockfish-19.js', name: 'Stockfish 19', threads: true },
  lite: { file: 'stockfish-19-lite.js', name: 'Stockfish 19 Lite', threads: true },
  single: { file: 'stockfish-19-lite-single.js', name: 'Stockfish 19 Lite (single thread)', threads: false },
};

/** Threads need the isolation headers sent by server.mjs (or by vercel.json on a website). */
export const canUseThreads = () => globalThis.crossOriginIsolated === true && typeof SharedArrayBuffer === 'function';

/** The website leaves out the full engine: every visitor would have to download 99 MB. */
const available = (flavor) => (!canUseThreads() || flavor === 'single' ? 'single' : isLocal ? flavor : 'lite');

export function defaultThreads() {
  return Math.max(1, Math.min(8, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
}

export class Engine {
  /** @param {'full'|'lite'|'single'} flavor */
  constructor(flavor) {
    this.flavor = available(flavor);
    this.info = FILES[this.flavor];
    this.status = signal('off'); // off | loading | ready | searching | failed
    this.current = undefined;
    this.next = undefined;
    this.applied = new Map();
    this.waiters = [];
  }

  get name() {
    return this.info.name;
  }

  start() {
    this.ready ??= new Promise((resolve, reject) => {
      this.status.value = 'loading';
      this.worker = new Worker(BASE + this.info.file);
      this.worker.onerror = (e) => {
        e.preventDefault?.();
        this.#fail(e.message || 'The engine could not start.');
        reject(new Error(e.message || 'The engine could not start.'));
      };
      this.worker.onmessage = (e) => {
        if (typeof e.data !== 'string') return;
        for (const line of e.data.split('\n')) {
          if (line === 'uciok') this.#send('isready');
          else if (line === 'readyok' && this.status.value === 'loading') {
            this.status.value = 'ready';
            resolve(this);
          } else this.#onLine(line);
        }
      };
      this.#send('uci');
    });
    return this.ready;
  }

  /**
   * Searches a position.
   * @param {{ fen: string, moves?: string[], turn: 'white'|'black', lines?: number, threads?: number,
   *   hash?: number, options?: Record<string, string|number|boolean>, limit: { depth?: number,
   *   movetime?: number, nodes?: number, infinite?: boolean }, searchmoves?: string[] }} request
   * @param {(result) => void} [onUpdate] called as the search deepens
   * @param {AbortSignal} [signal] cancels this search, and no other
   * @returns {Promise<{ lines: Array, best?: string, cancelled?: boolean, depth: number }>}
   */
  search(request, onUpdate, signal) {
    return new Promise((resolve) => {
      if (signal?.aborted) return void resolve(CANCELLED);
      const job = { request, onUpdate, resolve, lines: [], depth: 0, nps: 0, nodes: 0 };
      signal?.addEventListener('abort', () => this.#cancel(job), { once: true });
      this.next?.resolve(CANCELLED);
      this.next = job;
      this.start().then(
        () => this.#pump(),
        () => {
          if (this.next === job) this.next = undefined;
          resolve({ ...CANCELLED, failed: true });
        },
      );
    });
  }

  /** Stops one search. Its promise still resolves, marked as cancelled. */
  #cancel(job) {
    if (job === this.next) {
      this.next = undefined;
      job.resolve(CANCELLED);
      if (!this.current) this.#wake();
    } else if (job === this.current && !job.stopping) {
      job.stopping = true;
      job.cancelled = true;
      this.#send('stop');
    }
  }

  /** Stops whatever is running or waiting. */
  stop() {
    if (this.next) this.#cancel(this.next);
    if (this.current) this.#cancel(this.current);
  }

  /** Resolves once nothing is running or waiting. */
  idle() {
    if (!this.current && !this.next) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  #wake() {
    for (const resolve of this.waiters.splice(0)) resolve();
  }

  newGame() {
    this.forget = true;
  }

  quit() {
    this.stop();
    this.worker?.terminate();
    this.current?.resolve(CANCELLED);
    this.current = this.next = this.ready = this.worker = undefined;
    this.applied.clear();
    this.status.value = 'off';
    this.#wake();
  }

  #send(text) {
    this.worker?.postMessage(text);
  }

  #fail(message) {
    this.error = message;
    this.status.value = 'failed';
    this.current?.resolve({ ...CANCELLED, failed: true });
    this.next?.resolve({ ...CANCELLED, failed: true });
    this.current = this.next = undefined;
    this.#wake();
  }

  #option(name, value) {
    if (this.applied.get(name) === value) return;
    this.applied.set(name, value);
    this.#send(`setoption name ${name} value ${value}`);
  }

  #pump() {
    if (this.status.peek() === 'failed') return;
    if (!this.next) {
      if (!this.current) this.#wake();
      return;
    }
    if (this.current) return void this.#cancel(this.current); // continues in #onLine when "bestmove" arrives
    const job = this.next;
    this.next = undefined;
    this.current = job;
    const { fen, moves = [], limit, searchmoves, options = {} } = job.request;
    if (this.forget) {
      this.#send('ucinewgame');
      this.forget = false;
    }
    if (this.info.threads) this.#option('Threads', job.request.threads || defaultThreads());
    this.#option('Hash', job.request.hash || 64);
    this.#option('MultiPV', job.request.lines || 1);
    for (const [name, value] of Object.entries(options)) this.#option(name, value);
    this.#send(`position fen ${fen}${moves.length ? ` moves ${moves.join(' ')}` : ''}`);
    const go = ['go'];
    if (limit.infinite) go.push('infinite');
    if (limit.depth) go.push('depth', limit.depth);
    if (limit.nodes) go.push('nodes', limit.nodes);
    if (limit.movetime) go.push('movetime', limit.movetime);
    if (searchmoves?.length) go.push('searchmoves', ...searchmoves); // must come last
    job.startedAt = performance.now();
    this.#send(go.join(' '));
    this.status.value = 'searching';
  }

  #onLine(line) {
    const job = this.current;
    if (!job) return;
    if (line.startsWith('bestmove')) {
      const best = line.split(' ')[1];
      this.current = undefined;
      this.status.value = 'ready';
      cancelAnimationFrame(job.frame);
      const result = this.#result(job);
      result.best = best && best !== '(none)' ? best : undefined;
      if (!job.cancelled) job.onUpdate?.(result);
      job.resolve(result);
      this.#pump();
      return;
    }
    if (!line.startsWith('info ') || line.startsWith('info string') || job.stopping) return;
    const info = parseInfo(line);
    if (!info.pv || !info.score) return;
    // Bounds are guesses on the way to a real score; keep the last real one.
    if (info.bound && job.lines[info.multipv - 1]) return;
    if (job.request.turn === 'black') {
      if (info.score.cp !== undefined) info.score.cp = -info.score.cp || 0;
      else info.score.mate = -info.score.mate;
    }
    job.lines[info.multipv - 1] = info;
    job.depth = Math.max(job.depth, info.depth);
    job.nps = info.nps;
    job.nodes = info.nodes;
    if (job.onUpdate && !job.frame) {
      job.frame = requestAnimationFrame(() => {
        job.frame = 0;
        if (this.current === job && !job.stopping) job.onUpdate(this.#result(job));
      });
    }
  }

  #result(job) {
    return {
      lines: job.lines.filter(Boolean),
      depth: job.depth,
      nps: job.nps,
      nodes: job.nodes,
      cancelled: Boolean(job.cancelled),
    };
  }
}

/** Parses "info depth 12 ... score cp 34 ... pv e2e4 e7e5". Score is from the side to move. */
export function parseInfo(line) {
  const t = line.split(' ');
  const info = { multipv: 1, depth: 0 };
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case 'depth': info.depth = Number(t[++i]); break;
      case 'seldepth': info.seldepth = Number(t[++i]); break;
      case 'multipv': info.multipv = Number(t[++i]); break;
      case 'nodes': info.nodes = Number(t[++i]); break;
      case 'nps': info.nps = Number(t[++i]); break;
      case 'time': info.time = Number(t[++i]); break;
      case 'score': {
        const kind = t[++i];
        info.score = { [kind]: Number(t[++i]) };
        break;
      }
      case 'lowerbound':
      case 'upperbound': info.bound = t[i]; break;
      case 'pv': info.pv = t.slice(i + 1); return info;
      default: break;
    }
  }
  return info;
}

// ---- shared instances -------------------------------------------------------

const engines = new Map();

/** The strong engine used for evaluation, following the user's settings. */
export function analysisEngine() {
  const flavor = settings.peek().engine;
  for (const [key, engine] of engines) {
    if (key.startsWith('analysis-') && key !== `analysis-${flavor}`) {
      engine.quit(); // the user switched engine: free the memory
      engines.delete(key);
    }
  }
  return shared(`analysis-${flavor}`, flavor);
}

/** A separate, light engine that plays as the opponent. */
export const opponentEngine = (flavor = 'lite') => shared(`opponent-${flavor}`, flavor);

/** Small engines with one thread each, for studying games in the background. */
export const coachEngine = (number) => shared(`coach-${number}`, 'single');

function shared(key, flavor) {
  if (engines.get(key)?.status.peek() === 'failed') engines.delete(key);
  if (!engines.has(key)) engines.set(key, new Engine(flavor));
  return engines.get(key);
}

export function analysisSettings() {
  const { threads, hash, lines } = settings.peek();
  return { threads: threads || defaultThreads(), hash, lines };
}
