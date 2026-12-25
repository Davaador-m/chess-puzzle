import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../server.mjs', import.meta.url));
let port;
let server;
const freePort = () =>
  new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const p = probe.address().port;
      probe.close(() => resolve(p));
    });
  });
const start = (p) => spawn(process.execPath, [script, '--port', String(p)], { stdio: ['ignore', 'pipe', 'pipe'] });
const firstLine = (child) => new Promise((resolve) => child.stdout.once('data', (d) => resolve(String(d))));

before(async () => {
  port = await freePort();
  server = start(port);
  assert.match(await firstLine(server), new RegExp(`http://localhost:${port}`));
});
after(() => server.kill());

/** Sends a path exactly as written; fetch() would tidy up the dots first. */
const raw = (path, method = 'GET') =>
  new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(`${method} ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`));
    let text = '';
    socket.on('data', (d) => (text += d)).on('end', () => resolve(text)).on('error', reject);
  });
const status = (response) => Number(response.split(' ')[1]);

test('pages are sent with the headers the engine needs', async () => {
  const r = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal(r.headers.get('cross-origin-embedder-policy'), 'require-corp');
  assert.match(await r.text(), /<title>Tabiya<\/title>/);
});

test('files have the right type and are not sent twice', async () => {
  const type = async (path) => (await fetch(`http://127.0.0.1:${port}${path}`, { method: 'HEAD' })).headers.get('content-type');
  assert.match(await type('/js/main.js'), /^text\/javascript/);
  assert.match(await type('/css/app.css'), /^text\/css/);
  assert.equal(await type('/vendor/stockfish/stockfish-19-lite.wasm'), 'application/wasm');
  const first = await fetch(`http://127.0.0.1:${port}/js/main.js`);
  const again = await fetch(`http://127.0.0.1:${port}/js/main.js`, { headers: { 'If-None-Match': first.headers.get('etag') } });
  assert.equal(again.status, 304);
});

test('nothing outside the public folder can be read', async () => {
  for (const path of ['/../server.mjs', '/%2e%2e/server.mjs', '/..%2fserver.mjs', '/..%5cserver.mjs', '/js/..%5c..%5c..%5cpackage.json', '/C:/Windows/win.ini', '/%00']) {
    const response = await raw(path);
    assert.ok([400, 403, 404].includes(status(response)), `${path} -> ${status(response)}`);
    assert.doesNotMatch(response, /createServer|"scripts"|\[fonts\]/);
  }
});

test('missing files, folders, bad addresses and other methods are refused', async () => {
  assert.equal(status(await raw('/nothing.html')), 404);
  assert.equal(status(await raw('/js')), 404);
  assert.equal(status(await raw('/%zz')), 400);
  assert.equal(status(await raw('/', 'POST')), 405);
});

test('starting a second time says it is already running', async () => {
  const second = start(port);
  assert.match(await firstLine(second), /Already running/);
  assert.equal(await new Promise((r) => second.on('exit', r)), 0);
});
