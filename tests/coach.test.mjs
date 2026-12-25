import './browser.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { LEAKS, addTallies, estimate, loadLevels, momentsOf, normal, reportOf, tallyOf } from '../public/js/core/coach.js';
import { STUDY, decisionsOf } from '../public/js/core/decisions.js';
import { packStudy, playersIn, positionsOf, readPgnFile, recordFrom, unpackStudy } from '../public/js/core/games.js';
import { loadLibrary } from '../public/js/core/openings.js';

let levels;
/** Eight games of one player rated about 1290, already studied by the engine. */
let facts;
before(async () => {
  [levels] = await Promise.all([loadLevels(), loadLibrary()]);
  facts = JSON.parse(readFileSync(new URL('data/studied-games.json', import.meta.url))).map((game) => {
    const decisions = decisionsOf({ moves: game.moves.split(' '), evals: unpackStudy(game.study), times: game.times }, game.you);
    return { game, decisions, tally: tallyOf(decisions) };
  });
});

const cp = (value, line = '') => ({ score: { cp: value }, line: line.split(' ').filter(Boolean) });

// ------------------------------------------------------------- decisions

// 1 e4 e5 2 Nf3 f6? 3 a3? (Nxe5) d5 4 h3
const MOVES = ['e2e4', 'e7e5', 'g1f3', 'f7f6', 'a2a3', 'd7d5', 'h2h3'];
const EVALS = [
  cp(30, 'e2e4'), cp(30, 'e7e5 g1f3'), cp(30, 'g1f3 b8c6'), cp(30, 'b8c6 f1b5'),
  cp(260, 'f3e5 f6e5 d1h5 g7g6 h5e5 d8e7 e5h8'), cp(0, 'b8c6 f1c4'), cp(40, 'e4d5 d8d5 b1c3'), cp(40, 'd5e4'),
];

test('only the moves of one side are looked at, with what they cost', () => {
  const white = decisionsOf({ moves: MOVES, evals: EVALS, times: [1, 1, 2, 1, 7, 1, 3] }, 'white');
  assert.deepEqual(white.map((d) => d.ply), [0, 2, 4, 6]);
  assert.deepEqual(white.map((d) => d.time), [1, 2, 7, 3]);
  const slip = white[2];
  assert.equal(slip.played, 'a2a3');
  assert.equal(slip.best, 'f3e5');
  assert.ok(slip.loss > 15 && slip.loss < 30);
  assert.ok(white[0].loss === 0 && white[1].loss === 0);
});

test('a present that was not taken is a missed chance', () => {
  const [, , slip, after] = decisionsOf({ moves: MOVES, evals: EVALS }, 'white');
  assert.equal(slip.error.kind, 'missed');
  assert.equal(slip.chance.found, false);
  assert.ok(slip.chance.gift > 15);
  assert.equal(after.slipped, true, 'the next move knows that a slip came before it');
});

test('allowing something is told apart from missing something', () => {
  const [, slip] = decisionsOf({ moves: MOVES, evals: EVALS }, 'black');
  assert.equal(slip.played, 'f7f6');
  assert.equal(slip.error.kind, 'trick');
  assert.equal(slip.error.uci, 'f3e5');
});

test('set-up moves and moves played with a hint do not count', () => {
  const plies = (options) => decisionsOf({ moves: MOVES, evals: EVALS }, 'white', options).map((d) => d.ply);
  assert.deepEqual(plies({ from: 3 }), [4, 6]);
  assert.deepEqual(plies({ helped: [4] }), [0, 2, 6]);
});

test('a move that was taken back shows what the player really saw', () => {
  const first = new Map([[0, { uci: 'g2g4', eval: cp(-150, 'd7d5') }]]);
  const [d] = decisionsOf({ moves: MOVES, evals: EVALS }, 'white', { first });
  assert.equal(d.played, 'g2g4');
  assert.ok(d.loss > 10);
});

test('a finished game needs no score for its last position', () => {
  const moves = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];
  const evals = [cp(20, 'e2e4'), cp(-60, 'e7e5'), cp(-60, 'b1c3'), { score: { mate: -1 }, line: ['d8h4'] }, {}];
  const black = decisionsOf({ moves, evals }, 'black');
  assert.equal(black.at(-1).loss, 0);
  assert.deepEqual(black.at(-1).mate, { in: 1, found: true });
  assert.equal(decisionsOf({ moves, evals }, 'white').at(-1).error.reply.kind, 'mate');
});

// --------------------------------------------------------------- storage

test('storing a study keeps every finding', () => {
  for (const { game, decisions } of facts) {
    const full = new Set(decisions.flatMap((d) => [...(d.idea ? [d.ply] : []), ...(d.error ? [d.ply, d.ply + 1] : [])]));
    const positions = positionsOf(game);
    const again = packStudy(unpackStudy(game.study), (i) => (full.has(i) ? STUDY.keep : positions[i].turn === game.you ? 1 : 0));
    assert.deepEqual(decisionsOf({ moves: game.moves.split(' '), evals: unpackStudy(again), times: game.times }, game.you), decisions);
  }
});

test('mates, huge scores and finished games survive storage', () => {
  const evals = [{ score: { mate: 3 }, second: { cp: -20 }, line: ['e2e4', 'e7e5'] }, { score: { mate: -1 }, line: ['d8h4'] }, { score: { cp: 20000 }, line: ['a2a3'] }, {}];
  const [a, b, c, d] = unpackStudy(packStudy(evals, () => 9));
  assert.deepEqual(a, { score: { mate: 3 }, second: { cp: -20 }, line: ['e2e4', 'e7e5'] });
  assert.deepEqual(b.score, { mate: -1 });
  assert.deepEqual(c.score, { cp: 9000 }, 'still a score, not a mate');
  assert.equal(d.score, undefined);
});

// ------------------------------------------------------------ PGN files

const pgn = (tags, moves) => `${Object.entries({ Event: 'Rated game', Site: 'https://lichess.org/abcd1234', White: 'Ann', Black: 'Bob', Result: '1-0', UTCDate: '2026.12.01', UTCTime: '18:30:05', WhiteElo: '1500', BlackElo: '1620', TimeControl: '600+5', ...tags }).map(([k, v]) => `[${k} "${v}"]`).join('\n')}\n\n${moves} ${tags.Result ?? '1-0'}\n`;
const LONG = '1. e4 { [%clk 0:10:00] } 1... e5 { [%clk 0:10:00] } 2. Nf3 { [%clk 0:09:55] } 2... Nc6 { [%clk 0:09:50] } 3. Bb5 { [%clk 0:09:58] } 3... a6 { [%clk 0:09:40] } 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8';

test('a game from a PGN file becomes a record', () => {
  const [entry] = readPgnFile(pgn({}, LONG));
  const mine = recordFrom(entry, 'Bob');
  assert.equal(mine.at, '2026-12-01T18:30:05Z');
  assert.equal(mine.you, 'black');
  assert.equal(mine.result, 0);
  assert.deepEqual([mine.own, mine.rating, mine.site, mine.against], [1620, 1500, 'lichess', 'Ann']);
  assert.match(mine.opening, /^Ruy Lopez/);
  assert.equal(mine.moves.split(' ').length, 18);
  // 9:58 after 9:55 with five seconds added means two seconds were used.
  assert.deepEqual(mine.times.slice(0, 6), [0, 0, 10, 15, 2, 15]);
  assert.equal(recordFrom(entry, 'Ann').result, 1);
  assert.equal(recordFrom(entry, 'Carl'), undefined);
});

test('a game has the same id in every file, and no other game has it', () => {
  const idOf = (tags, moves = LONG) => recordFrom(readPgnFile(pgn(tags, moves))[0], 'Ann').id;
  assert.equal(idOf({}), idOf({ Site: 'Club', Event: 'Copy' }));
  assert.notEqual(idOf({}), idOf({ UTCTime: '19:02:00' }));
  assert.notEqual(idOf({}), idOf({}, LONG.replace('Nb8', 'Bb7')), 'two games with the same link');
});

test('a game without a proper date is kept and counts as old', () => {
  const at = (UTCDate) => recordFrom(readPgnFile(pgn({ UTCDate }, LONG))[0], 'Ann').at;
  assert.equal(at('2026.??.??'), '');
  assert.equal(at('2026.02.03'), '2026-02-03T18:30:05Z');
});

test('other variants, unfinished and very short games are left out', () => {
  const read = (tags, moves = LONG) => recordFrom(readPgnFile(pgn(tags, moves))[0], 'Ann');
  assert.ok(read({}));
  assert.equal(read({ Variant: 'Atomic' }), undefined);
  assert.equal(read({ Result: '*' }), undefined);
  assert.equal(read({}, '1. e4 e5 2. Nf3 Nc6'), undefined);
});

test('the player is the name that keeps coming back', () => {
  const text = [pgn({}, LONG), pgn({ White: 'Carl', Black: 'Ann' }, LONG), pgn({ White: 'Ann', Black: 'Dora' }, LONG)].join('\n');
  assert.deepEqual(playersIn(readPgnFile(text))[0], ['Ann', 3]);
});

// ---------------------------------------------------------------- report

test('every lost point is counted exactly once', () => {
  const report = reportOf(levels, facts);
  const lost = facts.flatMap((f) => f.decisions).filter((d) => d.loss >= 10 || (d.before >= 5 && d.before <= 97)).reduce((sum, d) => sum + d.loss, 0);
  assert.deepEqual(report.leaks.map((l) => l.id), LEAKS);
  assert.ok(Math.abs(report.leaks.reduce((sum, l) => sum + l.lost, 0) * report.games - lost) < 1e-6);
});

test('stronger players lose less in every way that needs seeing something', () => {
  for (const name of ['loose', 'trick', 'missed', 'loose.points', 'trick.points', 'missed.points', 'opening.points']) {
    for (let r = 700; r < 2200; r += 100) assert.ok(normal(levels, name, r) > normal(levels, name, r + 100), `${name} at ${r}`);
  }
  for (const name of ['chances', 'threats', 'mates']) assert.ok(normal(levels, name, 2000) > normal(levels, name, 800), name);
});

test('the level follows the moves, the results and a known rating', () => {
  const tally = addTallies(facts.map((f) => f.tally));
  const moves = estimate(levels, tally);
  assert.ok(moves.rating > 900 && moves.rating < 1900, `${moves.rating}`);
  const beats = (against) => Array.from({ length: 8 }, () => ({ against, result: 1 }));
  assert.ok(estimate(levels, tally, { results: beats(1800) }).rating > moves.rating + 100);
  assert.ok(Math.abs(estimate(levels, tally, { results: beats(400) }).rating - moves.rating) < 60, 'beating a beginner says little');
  const known = estimate(levels, tally, { own: { rating: 1290, doubt: 80 } });
  assert.ok(Math.abs(known.rating - 1290) < 100);
  assert.ok(known.spread < moves.spread);
  const worse = { ...tally, 'loose.k': 12, 'trick.k': 25 };
  assert.ok(estimate(levels, worse).rating < moves.rating - 100);
});

test('a Chess.com rating counts as a hint on another scale', () => {
  const on = (site, own) => reportOf(levels, facts.map((f) => ({ ...f, game: { ...f.game, site, own } }))).level;
  const lichess = on('lichess', 1000);
  const chessCom = on('chesscom', 1000);
  assert.ok(chessCom.rating > lichess.rating + 200);
  assert.ok(chessCom.spread > lichess.spread);
  assert.ok(chessCom.rating < on('chesscom', 1600).rating);
});

test('the report names what costs the most compared with stronger players', () => {
  // The same player, but with a piece left hanging in every game.
  const careless = facts.map((f) => ({ ...f, tally: addTallies([f.tally, { 'loose.p': 80, 'loose.k': 2 }]) }));
  const [most] = reportOf(levels, careless).leaks.toSorted((a, b) => b.gain - a.gain);
  assert.equal(most.id, 'loose');
  assert.ok(most.z > 2);
});

test('moments point at real slips, the newest and biggest first', () => {
  const now = Date.parse('2027-01-01');
  const moments = facts.flatMap((f) => momentsOf(f, now));
  assert.ok(moments.length > 10);
  for (const m of moments) {
    assert.ok(m.decision.loss >= 10 || m.decision.mate?.found === false);
    assert.equal(m.id, `${m.game.id}:${m.decision.ply}`);
    assert.ok(LEAKS.includes(m.leak));
  }
  const [slip] = momentsOf(facts[0], now);
  const older = { ...facts[0], game: { ...facts[0].game, at: '2026-06-01T00:00:00Z' } };
  assert.ok(momentsOf(older, now)[0].weight < slip.weight / 2);
});

test('nothing breaks without games', () => {
  assert.deepEqual(reportOf(levels, []), { games: 0, moves: 0 });
  assert.ok(estimate(levels, {}).rating > 0);
});
