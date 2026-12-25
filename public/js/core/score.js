// Engine scores. Everywhere in the app a score is { cp } or { mate }, seen
// from White's side: positive is good for White.

/** Chance of White winning, 0-100 (the formula Lichess uses). */
export function winPercent(score) {
  if (!score) return 50;
  if (score.mate !== undefined) return score.mate > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, score.cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function formatScore(score) {
  if (!score) return '';
  if (score.mate !== undefined) return `${score.mate < 0 ? '−' : ''}#${Math.abs(score.mate)}`;
  const pawns = score.cp / 100;
  const text = Math.abs(pawns) >= 10 ? Math.abs(pawns).toFixed(1) : Math.abs(pawns).toFixed(2);
  return `${pawns > 0.004 ? '+' : pawns < -0.004 ? '−' : ''}${text}`;
}

/** Plain words for a score, for tooltips and screen readers. */
export function describeScore(score) {
  if (!score) return 'Not evaluated yet';
  if (score.mate !== undefined) return `${score.mate > 0 ? 'White' : 'Black'} mates in ${Math.abs(score.mate)}`;
  const side = score.cp > 0 ? 'White' : 'Black';
  const size = Math.abs(score.cp);
  if (size < 30) return 'Equal position';
  if (size < 90) return `${side} is slightly better`;
  if (size < 200) return `${side} is better`;
  return `${side} is winning`;
}

/** The data files store mates as +-(10000 - n). */
export function scoreFromNumber(value) {
  if (value === '' || value === undefined || value === null) return undefined;
  const n = Number(value);
  if (Math.abs(n) > 9000) return { mate: Math.sign(n) * (10000 - Math.abs(n)) || Math.sign(n) };
  return { cp: n };
}

/** One number for comparing scores; mates outrank any centipawn value. */
export const scoreValue = (score) =>
  score.mate !== undefined ? Math.sign(score.mate) * (100000 - Math.abs(score.mate)) : score.cp;
