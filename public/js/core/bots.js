// The computer opponents. Below full strength they look only a few moves ahead
// and then choose loosely among the candidate moves, so they err the way people
// do: weaker levels miss deeper ideas and settle for worse moves more often.
import { scoreValue } from './score.js';

/**
 * depth: how many half-moves ahead it looks; lines: how many moves it considers.
 * slack: how many centipawns worse a move may be and still be tempting.
 * slip:  chance of a careless moment, when much worse moves become tempting too.
 * elo:   measured with tools/calibrate-bots.mjs against Stockfish's fixed ratings.
 */
export const LEVELS = [
  { level: 1, name: 'First steps', elo: 400, depth: 1, lines: 40, slack: 450, slip: 0.4 },
  { level: 2, name: 'Beginner', elo: 650, depth: 1, lines: 40, slack: 170, slip: 0.25 },
  { level: 3, name: 'Casual', elo: 950, depth: 2, lines: 30, slack: 110, slip: 0.15 },
  { level: 4, name: 'Improver', elo: 1200, depth: 3, lines: 24, slack: 90, slip: 0.1 },
  { level: 5, name: 'Club player', elo: 1450, depth: 3, lines: 20, slack: 66, slip: 0.08 },
  { level: 6, name: 'Strong club player', elo: 1700, depth: 4, lines: 14, slack: 56, slip: 0.05 },
  { level: 7, name: 'Tournament player', elo: 2050, depth: 5, lines: 12, slack: 42, slip: 0.03 },
  { level: 8, name: 'Expert', elo: 2300, depth: 6, lines: 10, slack: 36, slip: 0.02 },
  { level: 9, name: 'Master', elo: 2650, depth: 7, lines: 8, slack: 24, slip: 0.01 },
  { level: 10, name: 'Full Stockfish', elo: 3500, movetime: 1500 },
];

export const levelOf = (n) => LEVELS[Math.max(1, Math.min(LEVELS.length, n)) - 1];

/** Engine request for a bot. `budget` caps the thinking time in timed games (ms). */
export function searchFor(bot, budget = Infinity) {
  if (bot.depth) return { lines: bot.lines, limit: { depth: bot.depth, movetime: Math.max(50, Math.min(3000, budget)) }, threads: 1 };
  return { lines: 1, limit: { movetime: Math.max(50, Math.min(bot.movetime, budget)) } };
}

/**
 * Picks the move to play from a finished search.
 * @param {{ lines: Array<{ pv: string[], score: object }>, best?: string }} result
 */
export function chooseMove(bot, result, turn, random = Math.random) {
  if (!bot.slack || result.lines.length < 2) return result.best ?? result.lines[0]?.pv[0];
  const sign = turn === 'white' ? 1 : -1;
  const value = (line) => Math.max(-1500, Math.min(1500, sign * scoreValue(line.score)));
  const best = Math.max(...result.lines.map(value));
  const slack = random() < bot.slip ? bot.slack * 3 : bot.slack;
  const weights = result.lines.map((line) => Math.exp((value(line) - best) / slack));
  let r = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r < 0) return result.lines[i].pv[0];
  }
  return result.lines[0].pv[0];
}
