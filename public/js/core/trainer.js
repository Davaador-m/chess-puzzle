// Opening tests: which lines to ask, and how well each one is known.
import { patch, persistent } from './store.js';

const DAY = 86400000;
/** Days until a line comes up again, per level. */
const INTERVALS = [0, 1, 3, 7, 16, 35];
export const MAX_LEVEL = INTERVALS.length - 1;

/** { [openingId + side]: { level, seen, clean, last, due } } */
export const mastery = persistent('openings.mastery', {});

const keyFor = (id, side) => `${id}.${side[0]}`;
export const masteryOf = (id, side) => mastery.value[keyFor(id, side)];

/** Moves the tested side has to find in a line. */
export const movesFor = (opening, side) =>
  side === 'white' ? Math.ceil(opening.sans.length / 2) : Math.floor(opening.sans.length / 2);

export const canTest = (opening, side) => movesFor(opening, side) >= 2;

/** Something known comes back later and later; a miss brings it back soon. */
export function nextReview(before = { level: 0, seen: 0, clean: 0 }, clean, now = Date.now()) {
  const level = clean ? Math.min(MAX_LEVEL, before.level + 1) : Math.max(0, before.level - 2);
  return { level, seen: before.seen + 1, clean: before.clean + (clean ? 1 : 0), last: now, due: now + INTERVALS[level] * DAY };
}

export function recordLine(opening, side, clean, now = Date.now()) {
  patch(mastery, { [keyFor(opening.id, side)]: nextReview(masteryOf(opening.id, side), clean, now) });
}

/**
 * Chooses which lines to test: due ones first, then new ones by popularity,
 * then the rest by who is due soonest. The chosen lines are ordered so that
 * neighbours share their first moves.
 */
export function pickLines(openings, side, size, now = Date.now()) {
  const rated = openings.filter((o) => canTest(o, side)).map((o) => {
    const m = masteryOf(o.id, side);
    const group = m && m.due <= now ? 0 : !m ? 1 : 2;
    return { o, group, order: group === 1 ? -o.games : m.due };
  });
  rated.sort((a, b) => a.group - b.group || a.order - b.order);
  return rated
    .slice(0, size)
    .map((r) => r.o)
    .sort((a, b) => (a.sans.join(' ') < b.sans.join(' ') ? -1 : 1));
}

/** Number of leading moves two lines have in common. */
export function sharedPlies(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/** Share of lines known, 0-1, for a family's progress. */
export function progressOf(openings, side) {
  const list = openings.filter((o) => canTest(o, side));
  if (!list.length) return 0;
  return list.reduce((sum, o) => sum + (masteryOf(o.id, side)?.level ?? 0) / MAX_LEVEL, 0) / list.length;
}
