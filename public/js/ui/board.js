// The chessboard: a thin component around chessground.
import { html, useEffect, useLayoutEffect, useRef, useState } from '../lib.js';
import { Chessground } from '../../vendor/chessground/chessground.min.js';
import { destsOf, fenOf, needsPromotion } from '../core/chess.js';
import { settings } from '../core/store.js';

const brush = (key, color, opacity, lineWidth) => ({ key, color, opacity, lineWidth });
const BRUSHES = {
  // The first four are for drawing with the right mouse button.
  green: brush('g', '#1f7a45', 0.7, 10),
  red: brush('r', '#b02c49', 0.7, 10),
  blue: brush('b', '#2c4c8c', 0.7, 10),
  yellow: brush('y', '#d2911a', 0.75, 10),
  best: brush('best', 'var(--arrow)', 0.82, 12),
  other: brush('other', 'var(--arrow)', 0.45, 8),
  hint: brush('hint', '#c47f08', 0.9, 12),
};
const PIECES = [['q', 'queen'], ['n', 'knight'], ['r', 'rook'], ['b', 'bishop']];

/**
 * @param {{ pos, lastUci?: string, orientation?: 'white'|'black', movable?: 'white'|'black'|'both',
 *   onMove?: (uci: string) => void, shapes?: Array, premove?: boolean, marks?: Array<[string, string]> }} props
 * The position is always what `pos` says: a move that the parent does not
 * accept slides back by itself.
 */
export function Board({ pos, lastUci, orientation = 'white', movable, onMove, shapes = [], premove = false, marks }) {
  const el = useRef();
  const cg = useRef();
  const latest = useRef({});
  const applied = useRef('');
  const [promotion, setPromotion] = useState();
  const [tick, setTick] = useState(0);
  const { coordinates, animation } = settings.value;
  latest.current = { pos, onMove };

  const commit = (uci) => {
    setPromotion(undefined);
    latest.current.onMove?.(uci);
    applied.current = ''; // re-apply the position, whatever the parent decided
    setTick((n) => n + 1);
  };

  useLayoutEffect(() => {
    cg.current = Chessground(el.current, {
      disableContextMenu: true,
      movable: {
        free: false,
        events: {
          after: (from, to, meta) => {
            const uci = from + to;
            if (!needsPromotion(latest.current.pos, uci)) commit(uci);
            else if (meta.premove) commit(`${uci}q`);
            else setPromotion({ uci, color: latest.current.pos.turn });
          },
        },
      },
      draggable: { showGhost: true, distance: 4 },
      drawable: { enabled: true, brushes: BRUSHES },
    });
    return () => cg.current.destroy();
  }, []);

  useLayoutEffect(() => {
    if (promotion) return;
    const canMove = movable === 'both' || movable === pos.turn;
    const fen = fenOf(pos);
    const key = [fen, orientation, movable, lastUci, premove, coordinates, animation, marks?.join()].join('|');
    if (key === applied.current) return;
    applied.current = key;
    cg.current.set({
      fen,
      orientation,
      turnColor: pos.turn,
      check: pos.isCheck(),
      lastMove: lastUci ? [lastUci.slice(0, 2), lastUci.slice(2, 4)] : undefined,
      coordinates,
      animation: { enabled: animation, duration: 190 },
      movable: { color: movable, dests: canMove ? destsOf(pos) : new Map() },
      premovable: { enabled: premove },
      highlight: { custom: new Map(marks ?? []) },
    });
    if (premove && canMove && cg.current.state.premovable.current) setTimeout(() => cg.current?.playPremove(), 0);
    else if (!premove) cg.current.cancelPremove();
  });

  // Coordinates are drawn once per layout, so switching them needs a full redraw.
  useEffect(() => cg.current.redrawAll(), [coordinates]);

  const shapeKey = JSON.stringify(shapes);
  useEffect(() => cg.current.setAutoShapes(shapes), [shapeKey]);

  useEffect(() => {
    if (!promotion) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') commitCancel();
      const piece = PIECES.find(([c]) => c === e.key.toLowerCase());
      if (piece) commit(promotion.uci + piece[0]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [promotion]);
  const commitCancel = () => {
    applied.current = '';
    setPromotion(undefined);
  };

  return html`
    <div class="cg-wrap" ref=${el} data-tick=${tick}></div>
    ${promotion && html`<${Promotion} ...${promotion} orientation=${orientation} onPick=${(c) => commit(promotion.uci + c)} onCancel=${commitCancel} />`}`;
}

function Promotion({ uci, color, orientation, onPick, onCancel }) {
  const first = useRef();
  useEffect(() => first.current.focus({ preventScroll: true }), []);
  const file = uci.charCodeAt(2) - 97;
  const left = (orientation === 'white' ? file : 7 - file) * 12.5;
  const side = color === orientation ? 'top' : 'bottom';
  return html`
    <div class="promote" role="dialog" aria-label="Choose a piece" onClick=${onCancel}>
      ${PIECES.map(([code, role], i) => html`
        <button type="button" key=${code} ref=${i ? undefined : first} class=${`pc ${role} ${color}`} aria-label=${role} title=${role}
          style=${{ left: `${left}%`, [side]: `${i * 12.5}%` }} onClick=${(e) => { e.stopPropagation(); onPick(code); }}></button>`)}
    </div>`;
}

/** A small board that only shows a position. */
export function MiniBoard({ fen, orientation = 'white', lastUci, shapes }) {
  const el = useRef();
  const cg = useRef();
  useLayoutEffect(() => {
    cg.current = Chessground(el.current, { viewOnly: true, coordinates: false, animation: { enabled: false }, drawable: { enabled: false, visible: Boolean(shapes), brushes: BRUSHES }, fen, orientation });
    return () => cg.current.destroy();
  }, []);
  useLayoutEffect(() => {
    cg.current.set({ fen, orientation, lastMove: lastUci ? [lastUci.slice(0, 2), lastUci.slice(2, 4)] : undefined });
  }, [fen, orientation, lastUci]);
  useEffect(() => void (shapes && cg.current.setAutoShapes(shapes)), [fen, JSON.stringify(shapes)]);
  return html`<div class="mini"><div class="cg-wrap" ref=${el}></div></div>`;
}

/** An arrow for a move, in chessground's shape format. */
export const arrow = (uci, brushName = 'best') => ({ orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush: brushName });
export const ring = (square, brushName = 'hint') => ({ orig: square, brush: brushName });

const BADGES = {
  good: ['#2b7a4b', '<path d="M-13 1 l9 9 l17 -19" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>'],
  bad: ['#b02c49', '<path d="M-10 -10 l20 20 M10 -10 l-20 20" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"/>'],
  blunder: ['#b02c49', '<text y="12" text-anchor="middle" font-size="34" font-weight="700" fill="#fff" font-family="Kufam">??</text>'],
  mistake: ['#d07a12', '<text y="12" text-anchor="middle" font-size="34" font-weight="700" fill="#fff" font-family="Kufam">?</text>'],
  inaccuracy: ['#3578ad', '<text y="12" text-anchor="middle" font-size="32" font-weight="700" fill="#fff" font-family="Kufam">?!</text>'],
  book: ['#17697a', '<path d="M0 -8 C-4 -11 -9 -12 -14 -12 V9 C-9 9 -4 10 0 13 C4 10 9 9 14 9 V-12 C9 -12 4 -11 0 -8 V13" fill="none" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>'],
};
/** A round mark on the corner of a square: a tick, a cross, a book, or ?? ? ?!. */
export function badge(square, kind) {
  const [color, inner] = BADGES[kind];
  return {
    orig: square,
    customSvg: { center: 'orig', html: `<g transform="translate(84 16)"><circle r="24" fill="${color}" stroke="#fff" stroke-width="3"/>${inner}</g>` },
  };
}
