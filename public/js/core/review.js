// Turns a list of engine scores into accuracy, judgements and averages.
import { winPercent } from './score.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** How much a single move gave away, as a 0-100 accuracy (Lichess's formula). */
export function moveAccuracy(before, after) {
  if (after >= before) return 100;
  return clamp(103.1668100711649 * Math.exp(-0.04354415386753951 * (before - after)) - 2.166924740191411, 0, 100);
}

export const JUDGEMENTS = {
  book: { label: 'Book', symbol: '', nag: undefined },
  best: { label: 'Best move', symbol: '', nag: undefined },
  good: { label: 'Good', symbol: '', nag: undefined },
  inaccuracy: { label: 'Inaccuracy', symbol: '?!', nag: 6 },
  mistake: { label: 'Mistake', symbol: '?', nag: 2 },
  blunder: { label: 'Blunder', symbol: '??', nag: 4 },
};
const JUDGEMENT_NAGS = [2, 4, 6];

/** Judgement from the mover's winning chances before and after the move. */
export function judge(before, after) {
  const lost = before - after;
  if (lost >= 15) return 'blunder';
  if (lost >= 10) return 'mistake';
  if (lost >= 5) return 'inaccuracy';
  return 'good';
}

export const setJudgementNag = (nags, judgement) => {
  const nag = JUDGEMENTS[judgement].nag;
  return [...(nag ? [nag] : []), ...nags.filter((n) => !JUDGEMENT_NAGS.includes(n))];
};

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const deviation = (xs) => {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
};

/**
 * @param {Array<{ score, best?: string }>} evals one per position, starting with the first position
 * @param {Array<{ uci: string, book?: boolean }>} moves the moves between them
 * @param {'white'|'black'} first side making the first move
 */
export function reviewGame(evals, moves, first = 'white') {
  const wins = evals.map((e) => winPercent(e.score));
  const size = clamp(Math.floor(moves.length / 10), 2, 8);
  // Sharp phases weigh more: weight = spread of the winning chances nearby.
  const windows = [];
  for (let i = 0; i < Math.min(size, wins.length) - 2; i++) windows.push(wins.slice(0, size));
  for (let i = 0; i + size <= wins.length; i++) windows.push(wins.slice(i, i + size));
  const weights = windows.map((w) => clamp(deviation(w), 0.5, 12));

  const sides = { white: { moves: [], loss: [] }, black: { moves: [], loss: [] } };
  const judged = moves.map((move, i) => {
    const color = (i % 2 === 0) === (first === 'white') ? 'white' : 'black';
    const own = (w) => (color === 'white' ? w : 100 - w);
    const before = own(wins[i]);
    const after = own(wins[i + 1]);
    const accuracy = moveAccuracy(before, after);
    const isBest = evals[i].best !== undefined && evals[i].best === move.uci;
    let judgement = isBest ? 'best' : judge(before, after);
    if (move.book && judgement !== 'blunder' && judgement !== 'mistake') judgement = 'book';
    const cp = (s) => (s.mate !== undefined ? Math.sign(s.mate) * 1000 : clamp(s.cp, -1000, 1000));
    const sign = color === 'white' ? 1 : -1;
    const loss = evals[i].score && evals[i + 1].score ? Math.max(0, sign * (cp(evals[i].score) - cp(evals[i + 1].score))) : 0;
    sides[color].moves.push({ accuracy, weight: weights[i] ?? 1, judgement });
    sides[color].loss.push(isBest ? 0 : loss);
    return { color, accuracy, judgement, loss: before - after };
  });

  const summary = ({ moves: list, loss }) => {
    if (!list.length) return undefined;
    const total = list.reduce((s, m) => s + m.weight, 0);
    const weighted = list.reduce((s, m) => s + m.accuracy * m.weight, 0) / total;
    const harmonic = list.length / list.reduce((s, m) => s + 1 / Math.max(m.accuracy, 1), 0);
    const count = (name) => list.filter((m) => m.judgement === name).length;
    return {
      accuracy: Math.round((weighted + harmonic) / 2),
      averageLoss: Math.round(mean(loss)),
      inaccuracies: count('inaccuracy'),
      mistakes: count('mistake'),
      blunders: count('blunder'),
      best: count('best'),
    };
  };
  return { wins, moves: judged, white: summary(sides.white), black: summary(sides.black) };
}
