import './browser.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEVELS, chooseMove, searchFor } from '../public/js/core/bots.js';
import { START_RD, expectedScore, updateRating } from '../public/js/core/rating.js';
import { judge, moveAccuracy, reviewGame, setJudgementNag } from '../public/js/core/review.js';
import { describeScore, formatScore, scoreFromNumber, scoreValue, winPercent } from '../public/js/core/score.js';

test('scores are written the usual way', () => {
  assert.equal(formatScore({ cp: 35 }), '+0.35');
  assert.equal(formatScore({ cp: -120 }), '−1.20');
  assert.equal(formatScore({ cp: 0 }), '0.00');
  assert.equal(formatScore({ cp: 1234 }), '+12.3');
  assert.equal(formatScore({ mate: 3 }), '#3');
  assert.equal(formatScore({ mate: -2 }), '−#2');
  assert.equal(describeScore({ mate: -2 }), 'Black mates in 2');
});

test('winning chances are symmetrical and mates count as decided', () => {
  assert.equal(winPercent({ cp: 0 }), 50);
  assert.ok(Math.abs(winPercent({ cp: 150 }) + winPercent({ cp: -150 }) - 100) < 1e-9);
  assert.equal(winPercent({ mate: 5 }), 100);
  assert.equal(winPercent({ mate: -5 }), 0);
});

test('mates sort above any other score, quicker ones first', () => {
  const sorted = [{ cp: 900 }, { mate: 4 }, { mate: -1 }, { mate: 1 }, { cp: -900 }, { mate: -6 }].sort((a, b) => scoreValue(b) - scoreValue(a));
  assert.deepEqual(sorted, [{ mate: 1 }, { mate: 4 }, { cp: 900 }, { cp: -900 }, { mate: -6 }, { mate: -1 }]);
  assert.deepEqual(scoreFromNumber(9997), { mate: 3 });
  assert.deepEqual(scoreFromNumber(-9998), { mate: -2 });
  assert.equal(scoreFromNumber(''), undefined);
});

test('puzzle rating: harder solves gain more, and it settles down over time', () => {
  const me = { rating: 1500, rd: 80 };
  const hard = updateRating(me, 1800, true).rating - 1500;
  const easy = updateRating(me, 1200, true).rating - 1500;
  assert.ok(hard > easy && easy > 0);
  assert.ok(updateRating(me, 1200, false).rating < updateRating(me, 1800, false).rating);
  const fresh = updateRating({ rating: 1500, rd: START_RD }, 1500, true);
  assert.ok(fresh.rating - 1500 > 100 && fresh.rd < START_RD);
  assert.equal(expectedScore(1500, 1500), 0.5);
});

test('puzzle rating finds a player of known strength', () => {
  let player = { rating: 1100, rd: START_RD };
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const seen = [];
  for (let i = 0; i < 400; i++) {
    const puzzle = player.rating + (random() - 0.5) * 150;
    player = updateRating(player, puzzle, random() < 1 / (1 + 10 ** ((puzzle - 1700) / 400)));
    if (i >= 200) seen.push(player.rating);
  }
  const mean = seen.reduce((a, b) => a + b, 0) / seen.length;
  assert.ok(Math.abs(mean - 1700) < 80, `settled around ${Math.round(mean)}`);
});

test('review: judgements follow the winning chances that were lost', () => {
  assert.deepEqual([3, 6, 12, 40].map((lost) => judge(60, 60 - lost)), ['good', 'inaccuracy', 'mistake', 'blunder']);
  assert.equal(moveAccuracy(50, 60), 100);
  assert.ok(moveAccuracy(50, 45) > moveAccuracy(50, 20));
  assert.deepEqual(setJudgementNag([1, 6], 'blunder'), [4, 1]);
  assert.deepEqual(setJudgementNag([1, 4], 'good'), [1]);
});

test('review: the side that blunders gets the lower accuracy', () => {
  const evals = [{ cp: 20, best: 'e2e4' }, { cp: 25 }, { cp: 30 }, { cp: 600 }, { cp: 590 }].map(({ best, ...score }) => ({ score, best }));
  const r = reviewGame(evals, ['e2e4', 'e7e5', 'g1f3', 'f7f6'].map((uci) => ({ uci })), 'white');
  assert.equal(r.moves[0].judgement, 'best');
  const black = reviewGame(evals, ['e2e4', 'e7e5', 'g1f3', 'f7f6'].map((uci) => ({ uci })), 'black');
  assert.equal(r.moves[2].judgement, 'good');
  assert.equal(black.moves[2].judgement, 'blunder');
  assert.equal(black.black.blunders, 1);
  assert.ok(black.black.accuracy < black.white.accuracy);
});

test('computer levels: weaker ones look less far and stray further', () => {
  const bots = LEVELS.filter((b) => b.slack);
  for (let i = 1; i < bots.length; i++) {
    assert.ok(bots[i].elo > bots[i - 1].elo && bots[i].depth >= bots[i - 1].depth && bots[i].slack < bots[i - 1].slack, bots[i].name);
  }
  assert.deepEqual(LEVELS.map((b) => b.level), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
});

test('computer levels: the best move is the most likely, for either colour', () => {
  const lines = [{ pv: ['a'], score: { cp: 100 } }, { pv: ['b'], score: { cp: 40 } }, { pv: ['c'], score: { cp: -300 } }];
  const share = (bot, turn) => {
    const n = { a: 0, b: 0, c: 0 };
    for (let i = 0; i < 1000; i++) {
      let first = true;
      n[chooseMove(bot, { lines }, turn, () => (first ? ((first = false), 0.99) : (i + 0.5) / 1000))]++;
    }
    return n;
  };
  const weak = share(LEVELS[0], 'white');
  const strong = share(LEVELS[8], 'white');
  assert.ok(weak.a > weak.b && weak.b > weak.c && weak.c > 0);
  assert.ok(strong.a > weak.a && strong.c === 0);
  assert.ok(share(LEVELS[4], 'black').c > 900);
});

test('computer levels: thinking time respects the clock', () => {
  assert.equal(searchFor(LEVELS[9], 200).limit.movetime, 200);
  assert.equal(searchFor(LEVELS[9]).limit.movetime, LEVELS[9].movetime);
  assert.equal(searchFor(LEVELS[2], 10).limit.movetime, 50);
});
