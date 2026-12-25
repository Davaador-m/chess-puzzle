// Fills in missing engine evaluations for named variations with Stockfish.
// Run after build-openings.mjs. Safe to run again: it only fills the gaps.
//
// Usage: node tools/eval-openings.mjs [processes] [nodes per position]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Chess } from '../public/vendor/chessops/chess.js';
import { makeFen } from '../public/vendor/chessops/fen.js';
import { parseSan } from '../public/vendor/chessops/san.js';
import { startEngine } from './uci.mjs';

const file = fileURLToPath(new URL('../public/data/openings/names.json', import.meta.url));
const processes = Number(process.argv[2]) || 8;
const nodes = Number(process.argv[3]) || 250000;

const data = JSON.parse(readFileSync(file, 'utf8'));
const EVAL = data.fields.indexOf('eval');
const SANS = data.fields.indexOf('sans');
const todo = data.names.filter((n) => n[EVAL] === '');
console.log(`${todo.length} variations to evaluate`);

const queue = [...todo];
const t0 = Date.now();

async function run() {
  const engine = await startEngine('stockfish-19', { Hash: 32 });
  for (let item; (item = queue.shift()); ) {
    const pos = Chess.default();
    for (const san of item[SANS].split(' ')) pos.play(parseSan(pos, san));
    const sign = pos.turn === 'white' ? 1 : -1;
    if (pos.isCheckmate()) {
      item[EVAL] = -sign * 10000;
      continue;
    }
    let score = 0;
    await engine.ask(`ucinewgame\nposition fen ${makeFen(pos.toSetup())}\ngo nodes ${nodes}`, 'bestmove', (line) => {
      const m = / score (cp|mate) (-?\d+)(?! (?:upper|lower)bound)/.exec(line);
      if (m) score = m[1] === 'cp' ? Number(m[2]) : Math.sign(Number(m[2])) * (10000 - Math.abs(Number(m[2])));
    });
    item[EVAL] = sign * score || 0;
  }
  engine.quit();
}
await Promise.all(Array.from({ length: Math.min(processes, todo.length) }, run));

const head = `{"meta":${JSON.stringify(data.meta)},\n"fields":${JSON.stringify(data.fields)},\n"names":[\n`;
writeFileSync(file, `${head}${data.names.map((n) => JSON.stringify(n)).join(',\n')}\n]}\n`);
console.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
