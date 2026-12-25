// A small UCI driver for the command-line tools. The app itself talks to
// Stockfish through public/js/core/engine.js, inside a Web Worker.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const engineFile = (name) => fileURLToPath(new URL(`../public/vendor/stockfish/${name}.js`, import.meta.url));

/** Starts an engine. Ends the whole program with an error if the engine dies early. */
export async function startEngine(name, options = {}) {
  const child = spawn(process.execPath, [engineFile(name)], { stdio: ['pipe', 'pipe', 'inherit'] });
  let onLine = () => {};
  let rest = '';
  let closing = false;
  child.on('exit', (code) => {
    if (closing) return;
    console.error(`${name} stopped unexpectedly (exit code ${code}).`);
    process.exit(1);
  });
  child.stdout.on('data', (data) => {
    rest += data;
    for (let i; (i = rest.indexOf('\n')) >= 0; rest = rest.slice(i + 1)) onLine(rest.slice(0, i).trim());
  });

  const engine = {
    pid: child.pid,
    send: (text) => child.stdin.write(`${text}\n`),
    /** Sends commands and resolves with the first line that starts with `prefix`. */
    ask: (text, prefix, each) =>
      new Promise((resolve) => {
        onLine = (line) => {
          each?.(line);
          if (line.startsWith(prefix)) resolve(line);
        };
        engine.send(text);
      }),
    quit() {
      closing = true;
      child.kill();
    },
  };
  await engine.ask('uci', 'uciok');
  for (const [key, value] of Object.entries(options)) engine.send(`setoption name ${key} value ${value}`);
  await engine.ask('isready', 'readyok');
  return engine;
}
