// The improvement plan: a handful of tasks chosen from the coach's report.
// Progress is read from what the player does elsewhere in the app.
import { LEVELS, levelOf } from '../core/bots.js';
import { loadLibrary, library } from '../core/openings.js';
import { persistent } from '../core/store.js';
import { canTest, mastery } from '../core/trainer.js';
import { MOTIFS, RULES, hardOpening } from '../ui/coachText.js';
import { coach } from './coach.js';
import { openings } from './openings.js';
import { play } from './play.js';
import { puzzles } from './puzzles.js';
import { go } from './router.js';

export const PLAN_DAYS = 7;
export const MIN_GAMES = 3; // fewer say too little to plan anything
const CLOCK = '15+10';

/** { since, games, leak, tasks: [{ type, goal, from, ... }] }; games: how many had been studied */
const NONE = { since: 0, leak: undefined, tasks: [] };
export const plan = persistent('coach.plan', NONE);

/** Weak spots, the one with the most to win first. What is better than usual is left out. */
export const weakSpots = (report) => report.leaks.filter((l) => l.gain > 0 && l.lost > 0 && l.z > -1).sort((a, b) => b.gain - a.gain);

/** The computer level to play next: one where games are open. */
export function fittingLevel(report) {
  const games = coach.games.peek().filter((g) => g.level).slice(0, 10);
  const usual = games.length >= 3 ? games.map((g) => g.level).sort((a, b) => a - b)[games.length >> 1] : undefined;
  if (!usual) return LEVELS.filter((l) => l.elo <= report.level.rating).at(-1)?.level ?? 1;
  const list = games.filter((g) => g.level === usual);
  const score = list.reduce((sum, g) => sum + g.result, 0) / list.length;
  return Math.max(1, Math.min(LEVELS.length, usual + (score >= 0.7 ? 1 : score <= 0.25 ? -1 : 0)));
}

function trainingFor(leak, report, taken) {
  const theme = (name) => (taken.has(name) ? undefined : { type: 'theme', theme: name, goal: 15 });
  if (leak.id === 'opening') {
    // Some openings are over before one side has two moves to find.
    for (const { name, side } of [hardOpening(report.openings), ...report.openings].filter(Boolean)) {
      const lines = library.peek().byFamily.get(name)?.openings.filter((o) => canTest(o, side)).length;
      if (lines) return { type: 'lines', family: name, side, goal: Math.min(5, lines) };
    }
    return theme('opening');
  }
  const wanted = {
    loose: ['hangingPiece'],
    trick: [...leak.motifs.map((m) => MOTIFS[m.id]?.[2]), 'fork', 'pin'],
    missed: [...leak.motifs.map((m) => MOTIFS[m.id]?.[2]), 'hangingPiece', 'fork'],
    middlegame: ['quietMove', 'defensiveMove'],
    endgame: ['endgame', 'rookEndgame'],
  }[leak.id];
  return wanted.filter((t) => t && t !== 'long').map(theme).find(Boolean);
}

export function makePlan(report) {
  const weak = weakSpots(report);
  const tasks = [];
  const own = coach.moments().length;
  if (own) tasks.push({ type: 'own', goal: Math.min(10, own) });
  const taken = new Set();
  for (const leak of weak) {
    if (tasks.length >= (own ? 3 : 2)) break;
    const task = trainingFor(leak, report, taken);
    if (!task) continue;
    taken.add(task.theme);
    tasks.push({ ...task, leak: leak.id });
  }
  tasks.push({ type: 'play', level: fittingLevel(report), goal: 3 });
  const since = Date.now();
  plan.value = { since, games: report.games, leak: weak[0]?.id, tasks: tasks.map((t) => ({ ...t, from: countOf(t, since) })) };
}

/** Makes the first plan once all games are studied, and a better one as long as nothing has been done yet. */
export function keepPlanFresh(report) {
  if (coach.work.value || !library.value) return;
  const { tasks, games } = plan.value;
  if (!tasks.length || (games !== report.games && !tasks.some(progressOf))) makePlan(report);
}

/** Forgets all games and the plan, for example when someone else's games were added by mistake. */
export function startOver() {
  coach.clear();
  plan.value = NONE;
}

/** What the player has done so far that counts for a task. */
function countOf(task, since) {
  switch (task.type) {
    case 'own': return Object.values(coach.practice.value).reduce((sum, p) => sum + p.seen, 0);
    case 'theme': return puzzles.themes.value[task.theme]?.[1] ?? 0;
    case 'lines': {
      const family = library.value?.byFamily.get(task.family);
      return (family?.openings ?? []).reduce((sum, o) => sum + (mastery.value[`${o.id}.${task.side[0]}`]?.seen ?? 0), 0);
    }
    default: return coach.games.value.filter((g) => g.level >= task.level && Date.parse(g.at) >= since).length;
  }
}
export const progressOf = (task) => Math.max(0, Math.min(task.goal, countOf(task, plan.value.since) - (task.type === 'play' ? 0 : task.from)));

/** Opens the right page and starts the task. */
export async function startTask(task) {
  if (task.type === 'own') {
    puzzles.practiseOwn();
    go('puzzles');
  } else if (task.type === 'theme') {
    puzzles.setFilter({ theme: task.theme, opening: '' });
    go('puzzles');
  } else if (task.type === 'lines') {
    await loadLibrary();
    const family = library.peek().byFamily.get(task.family);
    openings.openFamily(family);
    openings.setSide(task.side);
    go('openings');
    openings.startTest(family.openings, task.goal);
  } else {
    play.setOption({ opponent: 'computer', level: task.level, clock: CLOCK });
    play.openSetup();
    go('play');
  }
}

export const ruleOf = () => RULES[plan.value.leak];
export const levelName = (n) => levelOf(n).name;
