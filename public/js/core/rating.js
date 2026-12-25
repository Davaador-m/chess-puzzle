// Puzzle rating: Glicko-1, one puzzle per rating period. The puzzle's own
// rating is already well established, so only the player's changes.
const Q = Math.LN10 / 400;
const PUZZLE_RD = 80;
export const START_RD = 300;
const MIN_RD = 60; // never settle completely, so the rating keeps following you

const g = (rd) => 1 / Math.sqrt(1 + (3 * Q * Q * rd * rd) / (Math.PI * Math.PI));

export const expectedScore = (rating, puzzleRating) =>
  1 / (1 + 10 ** ((-g(PUZZLE_RD) * (rating - puzzleRating)) / 400));

/** @returns {{ rating: number, rd: number }} */
export function updateRating({ rating, rd }, puzzleRating, solved) {
  const gp = g(PUZZLE_RD);
  const e = expectedScore(rating, puzzleRating);
  const d2 = 1 / (Q * Q * gp * gp * e * (1 - e));
  const precision = 1 / (rd * rd) + 1 / d2;
  const next = rating + (Q / precision) * gp * ((solved ? 1 : 0) - e);
  return {
    rating: Math.round(Math.max(400, Math.min(3200, next))),
    rd: Math.max(MIN_RD, Math.sqrt(1 / precision)),
  };
}
