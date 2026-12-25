// The coach's words. Everything here turns a finding into plain sentences.
import { fenOf, playUci, sanOf } from '../core/chess.js';
import { positionsOf } from '../core/games.js';

/** motif: [one of them, several, the puzzle theme that trains it] */
export const MOTIFS = {
  hanging: ['a free piece', 'free pieces', 'hangingPiece'],
  recapture: ['a bad exchange', 'bad exchanges', 'hangingPiece'],
  mate: ['a forced mate', 'forced mates', 'mateIn2'],
  threat: ['a threat of checkmate', 'threats of checkmate', 'mateIn2'],
  fork: ['a fork', 'forks', 'fork'],
  double: ['a double attack', 'double attacks', 'fork'],
  busy: ['a defender that was busy', 'defenders that were busy', 'deflection'],
  pin: ['a pin', 'pins', 'pin'],
  skewer: ['a skewer', 'skewers', 'skewer'],
  discovered: ['a discovered attack', 'discovered attacks', 'discoveredAttack'],
  trapped: ['a trapped piece', 'trapped pieces', 'trappedPiece'],
  defender: ['a defender that could be taken', 'defenders that could be taken', 'capturingDefender'],
  deflection: ['a defender drawn away', 'defenders drawn away', 'deflection'],
  promotion: ['a pawn on its way to promotion', 'pawns on their way to promotion', 'advancedPawn'],
  sacrifice: ['a sacrifice', 'sacrifices', 'sacrifice'],
  combination: ['a combination', 'longer combinations', 'long'],
};

/** What the chart calls each kind of loss, and what it means. */
export const LEAK_NAMES = {
  loose: ['Unprotected pieces', 'Your opponent could simply take something'],
  trick: ['Tricks against you', 'Forks, pins, mates and other tactics you allowed'],
  missed: ['Missed wins', 'You could have won something'],
  opening: ['Opening moves', 'Small losses in the first ten moves'],
  middlegame: ['Middlegame moves', 'Small losses in quiet positions'],
  endgame: ['Endgame moves', 'Small losses with few pieces left'],
};

export const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const whole = (x) => Math.round(x);
const listOf = (items, last = 'and') => (items.length > 1 ? `${items.slice(0, -1).join(', ')} ${last} ${items.at(-1)}` : items[0] ?? '');

/** The tactics behind a kind of loss. `own`: the player could have used them. */
function motifLine(motifs, own) {
  const nameOf = ({ id, n }) => (own && id === 'recapture' ? ['a piece to take back', 'pieces to take back'] : MOTIFS[id])[n > 1 ? 1 : 0];
  const known = motifs.filter((m) => MOTIFS[m.id]);
  const often = known.filter((m) => m.n > 1).slice(0, 3);
  if (often.length) return `Most often ${listOf(often.map((m) => `${nameOf(m)} (${m.n})`))}.`;
  return known.length ? `For example ${listOf(known.slice(0, 2).map(nameOf), 'or')}.` : undefined;
}
const usually = (n) => `Usual for your level: ${n < 0.95 ? 'less than one' : `about ${whole(n)}`}.`;

const WHY = {
  ignored: (n, all) => `${n} of ${all} times the piece was already attacked before your move, and you played something else.`,
  into: (n, all) => `${n} of ${all} times you moved a piece to a square where it could be taken.`,
  uncovered: (n, all) => `${n} of ${all} times your move took away the protection of another piece.`,
};

const TITLES = {
  loose: ['You leave pieces unprotected', 'Pieces you left unprotected'],
  trick: ['You do not see tricks coming', 'Tricks you allowed'],
  missed: ['You walk past wins', 'Wins you missed'],
  opening: ['Your openings cost you', 'Opening moves'],
  middlegame: ['Your quiet moves cost you', 'Quiet middlegame moves'],
  endgame: ['Endgames cost you', 'Endgame moves'],
};
const WORSE = 1; // above this it is more than usual for the level, and the title says so

/** Something to work on: { title, lines } */
export function weakText(leak, report) {
  const { games, shares, openings, spared } = report;
  const inGames = `in ${plural(games, 'game')}`;
  const points = `You lose ${whole(leak.lost)} points a game this way. Usual for your level: ${whole(leak.typical)}.`;
  const [why] = leak.why;
  const lines = {
    loose: () => [`Your opponents could simply take something ${times(leak.times)} ${inGames}. ${usually(leak.usual)}`, why?.n > 1 && 2 * why.n >= leak.times && WHY[why.id](why.n, leak.times)],
    trick: () => [`You allowed a tactic ${times(leak.times)} ${inGames}. ${usually(leak.usual)}`, motifLine(leak.motifs)],
    missed: () => [
      `You missed a win ${times(leak.times)} ${inGames}. ${usually(leak.usual)}`,
      motifLine(leak.motifs, true),
      shares.chances.n >= 5 && `When your opponents slipped, you used ${shares.chances.k} of ${shares.chances.n} chances.`,
      spared > 0 && `You also missed ${spared === 1 ? 'a short checkmate' : `${spared} short checkmates`} when you were winning anyway.`,
    ],
    opening: () => {
      const hard = hardOpening(openings);
      return [points, hard && `Hardest for you: ${hard.name} as ${cap(hard.side)}. After it your winning chances were ${whole(hard.after)}%.`];
    },
    middlegame: () => [points, 'No trick was behind these. Other moves were simply stronger.'],
    endgame: () => [points, 'With few pieces left, every small slip counts more.'],
  }[leak.id]();
  return { title: TITLES[leak.id][leak.z > WORSE ? 0 : 1], lines: lines.filter(Boolean) };
}

/** The opening with the worst positions, among those played at least twice. */
export const hardOpening = (openings) => openings.filter((o) => o.games >= 2 && o.after < 48).sort((a, b) => a.after - b.after)[0];

/** Something done better than others of the same level: { title, line } */
export function strongText(id, report) {
  const { games, leaks, shares } = report;
  const inGames = `in ${plural(games, 'game')}`;
  const leak = leaks.find((l) => l.id === id);
  const share = shares[id];
  const points = leak && `You lose ${whole(leak.lost)} points a game here. Usual for your level: ${whole(leak.typical)}.`;
  switch (id) {
    case 'loose': return { title: 'You keep your pieces safe', line: `${leak.times ? `You left something unprotected only ${times(leak.times)}` : 'You never left anything unprotected'} ${inGames}. ${usually(leak.usual)}` };
    case 'trick': return { title: 'You see tricks coming', line: `${leak.times ? `You allowed a tactic only ${times(leak.times)}` : 'You never allowed a tactic'} ${inGames}. ${usually(leak.usual)}` };
    case 'missed': return { title: 'You take your chances', line: `${leak.times ? `You missed a win only ${times(leak.times)}` : 'You never missed a win'} ${inGames}. ${usually(leak.usual)}` };
    case 'opening': return { title: 'You come out of the opening well', line: points };
    case 'middlegame': return { title: 'Your quiet moves are good', line: points };
    case 'endgame': return { title: 'You are strong in endgames', line: points };
    case 'chances': return { title: 'You punish mistakes', line: `When your opponents slipped, you used ${share.k} of ${share.n} chances. Usual for your level: ${whole(share.expected)}.` };
    case 'mates': return { title: 'You finish the game', line: `You found ${share.k} of ${share.n} short checkmates. Usual for your level: ${whole(share.expected)}.` };
    case 'threats': return { title: 'You notice threats', line: `You dealt with ${share.k} of ${share.n} threats. Usual for your level: ${whole(share.expected)}.` };
    case 'again': return { title: 'You stay calm after a slip', line: `Only ${share.k} of ${share.n} slips were followed by another one. Usual for your level: ${whole(share.expected)}.` };
    case 'ahead': return { title: 'You stay careful when you are ahead', line: `${cap(plural(share.k, 'slip'))} in ${share.n} moves with a clear advantage. Usual for your level: ${whole(share.expected)}.` };
    case 'haste': return { title: 'Your quick moves are good ones', line: `${cap(plural(share.k, 'slip'))} in ${share.n} moves played in under 3 seconds. Usual for your level: ${whole(share.expected)}.` };
    default: return undefined;
  }
}

/** A habit that costs more than usual: { title, line } */
export function habitText({ id, k, n, expected }) {
  const usual = `Usual for your level: ${whole(expected)}.`;
  switch (id) {
    case 'again': return { title: 'One slip brings the next', line: `After ${k} of ${n} slips, your very next move was a slip too. ${usual} Take a breath after a bad move.` };
    case 'ahead': return { title: 'You relax when you are ahead', line: `You slipped ${times(k)} in ${n} moves with a clear advantage. ${usual} Keep checking your opponent's threats.` };
    case 'haste': return { title: 'Your quick moves cost you', line: `Of ${n} moves played in under 3 seconds, ${k} were slips. ${usual} Give each move a few seconds more.` };
    default: return undefined;
  }
}

const BLIND = {
  'seen.pawn': 'pawn moves', 'seen.knight': 'knight moves', 'seen.bishop': 'bishop moves', 'seen.rook': 'rook moves', 'seen.queen': 'queen moves', 'seen.king': 'king moves',
  'seen.back': 'moves that go backwards', 'seen.long': 'long moves across the board', 'seen.quiet': 'quiet moves, without a check or a capture', 'seen.check': 'checks', 'seen.capture': 'captures',
};
export const blindText = ({ id, k, n, expected }) => `You overlook ${BLIND[id]}: they were ${k} of the ${n} strong moves you did not see. Usual for your level: ${whole(expected)}.`;

/** One rule to play by, for each kind of loss. */
export const RULES = {
  loose: 'Before every move, ask: can my opponent take something for free after this?',
  trick: 'Before every move, look at every check and every capture your opponent will have.',
  missed: 'After every move of your opponent, ask: what has it left unprotected?',
  opening: 'Bring your pieces out and castle before you start anything else.',
  middlegame: 'When nothing is happening, improve the piece that is doing the least.',
  endgame: 'In the endgame, bring your king to the centre early.',
};

const cap = (s) => String(s)[0].toUpperCase() + String(s).slice(1);

/** What a strong move does: [verb, object, how] */
function effectOf(idea, own) {
  const it = `the ${idea.target}`;
  switch (idea.kind) {
    case 'mate': return idea.mate === 1 ? ['give', 'checkmate'] : ['force', `mate in ${idea.mate}`];
    case 'hanging': return ['take', `a free ${idea.target}`];
    case 'threat': return ['threaten', 'checkmate', 'and wins material'];
    case 'recapture': return own ? ['take', `back ${it}`] : ['win', 'material'];
    case 'fork': case 'pin': case 'skewer': return ['win', it, `with a ${idea.kind}`];
    case 'double': return ['win', it, 'by attacking two pieces at once'];
    case 'busy': return ['win', it, 'because taking back would cost more'];
    case 'discovered': return ['win', it, 'with a discovered attack'];
    case 'trapped': return ['win', it, 'because it has no way out'];
    case 'defender': return ['win', it, 'by taking its defender'];
    case 'deflection': return ['win', it, 'by drawing its defender away'];
    case 'promotion': return ['bring', 'a pawn through'];
    case 'sacrifice': return ['win', 'material', 'after a sacrifice'];
    default: return ['win', 'material', 'a few moves later'];
  }
}
const REASONS = { into: 'It could be taken there.', ignored: 'It was already attacked.', uncovered: 'Your move took away its protection.' };

/**
 * One moment from a game, ready to show.
 * @returns {{ fen, lastUci, uci, number, played, best, short, long }}
 *   fen, lastUci: the board to show; uci: the move that matters there;
 *   best: the engine's first choice instead of the move played; short, long: what happened
 */
export function describe({ game, decision: d }) {
  const before = positionsOf(game)[d.ply];
  const played = keep(sanOf(before, d.played));
  const key = d.idea?.uci ?? d.best; // the move that wins something, if another one only comes in between
  const wins = keep(sanOf(before, key));
  const base = { number: moveNumber(d.number), played, best: keep(sanOf(before, d.best)) };
  const { error, idea } = d;
  if (error?.kind === 'loose' || error?.kind === 'trick') {
    const after = playUci(before, d.played).pos;
    const reply = keep(sanOf(after, error.uci));
    const [verb, what, how] = effectOf(error.reply);
    return {
      ...base, fen: fenOf(after), lastUci: d.played, uci: error.uci,
      short: `${played} let ${reply} ${verb} ${what}`,
      long: `You played ${played}. ${reply} ${verb}s ${what}${how ? ` ${how}` : ''}. ${error.reply.kind === 'hanging' ? REASONS[error.why] : ''}`.trim(),
    };
  }
  const shown = { ...base, fen: fenOf(before), lastUci: d.ply ? game.moves.split(' ')[d.ply - 1] : undefined, uci: key };
  if (error?.kind === 'drift') return { ...shown, short: `${wins} instead of ${played}`, long: `You played ${played}. ${wins} was clearly better.` };
  const [verb, what, how] = effectOf(idea, true);
  const does = `${verb}s ${what}`;
  return {
    ...shown,
    short: error ? `${played}, but ${wins} ${does}` : `${wins} ${does}`,
    long: `${error ? `You played ${played}. ` : ''}${wins} ${does}${how ? ` ${how}` : ''}.`,
  };
}

/** Keeps castling on one line. */
const keep = (san) => san.replaceAll('-', '\u2060-\u2060');
const moveNumber = (ply) => `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'}`;
export const against = (game) => (game.level ? `level ${game.level}` : game.against ? `${game.against}` : 'your opponent');
export const dayOf = (game) => (Number.isNaN(Date.parse(game.at)) ? '' : new Date(game.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }));
