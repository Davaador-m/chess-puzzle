import './browser.mjs';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

/** Stands in for Stockfish: answers UCI commands, and finishes a search when told to. */
class FakeWorker {
  static all = [];
  sent = [];
  constructor(url) {
    this.url = url;
    FakeWorker.all.push(this);
  }
  postMessage(text) {
    this.sent.push(text);
    if (text === 'uci') this.say('uciok');
    if (text === 'isready') this.say('readyok');
    if (text === 'stop') this.say('bestmove e2e4');
  }
  say(text) {
    queueMicrotask(() => this.onmessage?.({ data: text }));
  }
  terminate() {
    this.terminated = true;
  }
}
globalThis.Worker = FakeWorker;
const { Engine, parseInfo } = await import('../public/js/core/engine.js');

const settle = () => new Promise((r) => setTimeout(r, 5));
const position = { fen: 'startpos-fen', turn: 'white', limit: { depth: 10 } };
let engine;
let worker;
beforeEach(async () => {
  engine = new Engine('lite');
  await engine.start();
  worker = FakeWorker.all.at(-1);
});
const goes = () => worker.sent.filter((s) => s.startsWith('go'));

test('engine output is understood', () => {
  assert.deepEqual(parseInfo('info depth 12 seldepth 18 multipv 2 score cp -34 nodes 1000 nps 50000 time 20 pv e7e5 g1f3'), {
    multipv: 2, depth: 12, seldepth: 18, score: { cp: -34 }, nodes: 1000, nps: 50000, time: 20, pv: ['e7e5', 'g1f3'],
  });
  assert.deepEqual(parseInfo('info depth 3 score mate -2 lowerbound pv a7a6').score, { mate: -2 });
});

test('scores are turned to White\'s side and lines keep their order', async () => {
  const search = engine.search({ ...position, turn: 'black', lines: 2 });
  await settle();
  worker.say('info depth 5 multipv 1 score cp 80 nodes 1 nps 1 pv e7e5');
  worker.say('info depth 5 multipv 2 score mate -3 nodes 1 nps 1 pv f7f6');
  worker.say('bestmove e7e5 ponder g1f3');
  const result = await search;
  assert.deepEqual(result.lines.map((l) => l.score), [{ cp: -80 }, { mate: 3 }]);
  assert.equal(result.best, 'e7e5');
  assert.equal(result.cancelled, false);
});

test('a new search replaces the running one', async () => {
  const first = engine.search(position);
  await settle();
  const second = engine.search({ ...position, fen: 'second' });
  assert.equal((await first).cancelled, true);
  await settle();
  assert.equal(goes().length, 2);
  worker.say('info depth 4 score cp 10 pv d2d4');
  worker.say('bestmove d2d4');
  assert.equal((await second).best, 'd2d4');
});

test('of several waiting searches only the last one runs', async () => {
  const all = ['a', 'b', 'c'].map((fen) => engine.search({ ...position, fen }));
  await settle();
  worker.say('bestmove d2d4');
  const results = await Promise.all(all);
  assert.deepEqual(results.map((r) => r.cancelled), [true, true, false]);
  assert.deepEqual(worker.sent.filter((s) => s.startsWith('position')), ['position fen c']);
});

// Regression: closing the live evaluation used to cancel a game review that had just begun.
test('cancelling one search leaves the next one alone', async () => {
  const live = new AbortController();
  const first = engine.search(position, undefined, live.signal);
  await settle();
  const review = engine.search({ ...position, fen: 'review' });
  live.abort();
  assert.equal((await first).cancelled, true);
  await settle();
  worker.say('info depth 9 score cp 25 pv c2c4');
  worker.say('bestmove c2c4');
  const result = await review;
  assert.equal(result.cancelled, false);
  assert.equal(result.lines.length, 1);
});

test('a search cancelled before it starts never reaches the engine', async () => {
  const abort = new AbortController();
  const waiting = engine.search(position, undefined, abort.signal);
  abort.abort();
  assert.equal((await waiting).cancelled, true);
  assert.equal((await engine.search(position, undefined, abort.signal)).cancelled, true);
  await settle();
  assert.equal(goes().length, 0);
});

test('idle waits for running and waiting searches', async () => {
  await engine.idle();
  let idle = false;
  engine.search(position);
  engine.idle().then(() => (idle = true));
  await settle();
  assert.equal(idle, false);
  worker.say('bestmove e2e4');
  await settle();
  assert.equal(idle, true);
});

test('options are only sent when they change', async () => {
  for (let i = 0; i < 2; i++) {
    const search = engine.search({ ...position, lines: 3, hash: 64 });
    await settle();
    worker.say('bestmove e2e4');
    await search;
  }
  assert.equal(worker.sent.filter((s) => s.includes('MultiPV')).length, 1);
});

test('a crash ends every search with an explanation', async () => {
  const search = engine.search(position);
  await settle();
  worker.onerror({ message: 'out of memory' });
  assert.equal((await search).failed, true);
  assert.equal(engine.status.value, 'failed');
  assert.equal(engine.error, 'out of memory');
});
