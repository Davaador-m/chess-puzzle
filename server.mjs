// Tiny static server for the app. No dependencies.
//
//   node server.mjs            start on http://localhost:8064
//   node server.mjs --open     ...and open the browser
//   node server.mjs --port 9000
//
// A server is needed (instead of opening index.html directly) because the
// engine runs in WebAssembly threads, which browsers only allow on pages sent
// with the two "Cross-Origin" headers below.
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const HOST = process.env.HOST || '127.0.0.1'; // this computer only
const PORT = Number(flag('--port') || process.env.PORT || 8064);
const URL_SHOWN = `http://localhost:${PORT}`;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
};

const server = http.createServer(async (req, res) => {
  res.setHeader('Server', 'tabiya');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const fail = (code, text) => {
    res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(text);
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') return fail(405, 'Method not allowed');
  try {
    let pathname = decodeURIComponent(new URL(req.url, URL_SHOWN).pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const file = path.join(ROOT, pathname);
    if (file.includes('\0') || !file.startsWith(ROOT + path.sep)) return fail(403, 'Forbidden');
    const info = await stat(file);
    if (!info.isFile()) return fail(404, 'Not found');
    const etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache'); // always revalidate, so edits show up on reload
    if (req.headers['if-none-match'] === etag) return res.writeHead(304).end();
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': info.size,
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') fail(404, 'Not found');
    else if (err instanceof URIError || err.code === 'ERR_INVALID_URL') fail(400, 'Bad request');
    else fail(500, 'Server error');
  }
});

function openBrowser() {
  const [cmd, cmdArgs] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '', URL_SHOWN]]
    : process.platform === 'darwin' ? ['open', [URL_SHOWN]]
    : ['xdg-open', [URL_SHOWN]];
  spawn(cmd, cmdArgs, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

server.on('error', async (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  // Most likely the app is already running in another window: just show it.
  const running = await fetch(`http://127.0.0.1:${PORT}/`, { method: 'HEAD' })
    .then((r) => r.headers.get('server') === 'tabiya')
    .catch(() => false);
  if (running) {
    console.log(`Already running at ${URL_SHOWN}`);
    if (args.includes('--open')) openBrowser();
    process.exitCode = 0;
  } else {
    console.error(`Port ${PORT} is used by another program. Try: node server.mjs --open --port ${PORT + 1}`);
    process.exitCode = 1;
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Tabiya is running at ${URL_SHOWN}\nKeep this window open while you play. Press Ctrl+C to stop.`);
  if (args.includes('--open')) openBrowser();
});
