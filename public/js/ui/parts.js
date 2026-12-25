// Small shared pieces: icons, controls, dialogs, toasts, statistics bars.
import { html, signal, useEffect, useRef } from '../lib.js';
import { describeScore, formatScore } from '../core/score.js';

const PATHS = {
  play: 'M12 3.4a3.1 3.1 0 1 1 0 6.2 3.1 3.1 0 0 1 0-6.200M10 9.300c0 3-.9 5.100-2.800 7.200h9.600C14.900 14.400 14 12.300 14 9.300M7.200 16.500 5.800 20.500h12.400l-1.400-4',
  puzzles: 'M9 4.500a2 2 0 1 1 4 0V6h4a1 1 0 0 1 1 1v4h-1.500a2 2 0 1 0 0 4H18v4a1 1 0 0 1-1 1h-4v-1.500a2 2 0 1 0-4 0V20H5a1 1 0 0 1-1-1v-4h1.500a2 2 0 1 0 0-4H4V7a1 1 0 0 1 1-1h4Z',
  openings: 'M12 6.500C10.300 5.200 8 4.500 4 4.500V18c4 0 6.300.700 8 2 1.700-1.300 4-2 8-2V4.500c-4 0-6.300.700-8 2ZM12 6.500V20',
  analysis: 'M4 19.500h16M5 15.500l4.500-5 3.500 3 6-8M19 9V5.500h-3.500',
  coach: 'M8.5 9.5a5.500 5.500 0 1 0 5.200 3.700L20.500 11V7H11.200ZM8.500 15h.01M12.500 7V4.500M16 7V4.500',
  settings: 'M4 7h8.500M17.500 7H20M4 17h2.500M11.500 17H20M15 4.500a2.500 2.500 0 1 1 0 5 2.500 2.500 0 0 1 0-5M9 14.500a2.500 2.500 0 1 1 0 5 2.500 2.500 0 0 1 0-5',
  flip: 'M7 4v14m0 0-3-3m3 3 3-3M17 20V6m0 0-3 3m3-3 3 3',
  first: 'M18 6l-6 6 6 6M11 6l-6 6 6 6',
  prev: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  last: 'M6 6l6 6-6 6M13 6l6 6-6 6',
  undo: 'M9 14 4.500 9.500 9 5M5 9.500h9a5.500 5.500 0 0 1 0 11h-3',
  hint: 'M9.500 18h5M10.500 21h3M12 3a6 6 0 0 0-3.600 10.800c.700.600 1.100 1.300 1.100 2.200h5c0-.900.400-1.600 1.100-2.200A6 6 0 0 0 12 3Z',
  draw: 'M12 3.500v17M5.500 7h13M5.500 7 3 13.500a2.700 2.700 0 0 0 5 0ZM18.500 7 16 13.500a2.700 2.700 0 0 0 5 0ZM8 20.500h8',
  flag: 'M6 21V4.500c4-2.300 7 2 12 0V14c-5 2-8-2.300-12 0',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.500l4.500 4.500L19 7.500',
  search: 'M11 4.500a6.500 6.500 0 1 1 0 13 6.500 6.500 0 0 1 0-13M16 16l4.500 4.500',
  copy: 'M10 8h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2',
  trash: 'M4.500 7h15M9.500 7V4.500h5V7M6.500 7l1 13h9l1-13M10 11v5.500M14 11v5.500',
  eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12ZM12 9a3 3 0 1 1 0 6 3 3 0 0 1 0-6',
  target: 'M12 3.500a8.500 8.500 0 1 1 0 17 8.500 8.500 0 0 1 0-17M12 7.700a4.300 4.300 0 1 1 0 8.600 4.300 4.300 0 0 1 0-8.600M12 12h.01',
  info: 'M12 3.500a8.500 8.500 0 1 1 0 17 8.500 8.500 0 0 1 0-17M12 11v5M12 8v.01',
  list: 'M4 6.500h16M4 12h16M4 17.500h10',
  clock: 'M12 3.500a8.500 8.500 0 1 1 0 17 8.500 8.500 0 0 1 0-17M12 7.500V12l3 2',
  again: 'M19.500 12a7.500 7.500 0 1 1-2.200-5.300M19.500 4v4h-4',
  streak: 'M12 3c1 3.500 5 5.500 5 10.500a5 5 0 0 1-10 0c0-1.700.700-3 1.700-4 .200 1.500.900 2.300 1.800 2.500C10 9 10.500 5.500 12 3Z',
  rush: 'M13 3 5.500 13.500H11L10 21l8-11h-5.500Z',
  link: 'M14 4.500h5.500V10M19 5l-8.500 8.500M10 5.500H6A1.500 1.500 0 0 0 4.500 7v11A1.500 1.500 0 0 0 6 19.500h11a1.500 1.500 0 0 0 1.500-1.500v-4',
  back: 'M10 6l-6 6 6 6M4.500 12H20',
  up: 'M12 19V6m0 0-5 5m5-5 5 5',
};

export const Icon = ({ name }) => html`
  <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${PATHS[name]} /></svg>`;

export const Button = ({ icon, label, title, kind = '', children, ...rest }) => html`
  <button type="button" class=${`btn ${kind} ${icon && !children ? 'square' : ''}`} title=${title ?? (children ? undefined : label)} aria-label=${children ? undefined : label} ...${rest}>
    ${icon && html`<${Icon} name=${icon} />`}${children}
  </button>`;

let groupId = 0;
export function Segmented({ label, options, value, onChange }) {
  const name = useRef(`seg${groupId++}`).current;
  return html`
    <div class="segmented" role="radiogroup" aria-label=${label}>
      ${options.map(([v, text]) => html`
        <label key=${v}><input type="radio" name=${name} checked=${v === value} onChange=${() => onChange(v)} /><span>${text}</span></label>`)}
    </div>`;
}

export const Switch = ({ checked, onChange, children }) => html`
  <label class="switch"><input type="checkbox" role="switch" checked=${checked} onChange=${(e) => onChange(e.target.checked)} /><span>${children}</span></label>`;

export function Modal({ title, onClose, children, footer, wide }) {
  const ref = useRef();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return html`
    <dialog class="modal" ref=${ref} style=${wide ? { width: 'min(860px, calc(100vw - 32px))' } : undefined}
      onCancel=${(e) => { e.preventDefault(); onClose(); }}
      onMouseDown=${(e) => { if (e.target === ref.current) onClose(); }}>
      <header><h1>${title}</h1><${Button} kind="quiet" icon="close" label="Close" onClick=${onClose} /></header>
      <div class="body">${children}</div>
      ${footer && html`<footer>${footer}</footer>`}
    </dialog>`;
}

const toasts = signal([]);
export function toast(text, ms = 3200) {
  const item = { id: Math.random(), text };
  toasts.value = [...toasts.value.slice(-2), item];
  setTimeout(() => (toasts.value = toasts.value.filter((t) => t !== item)), ms);
}
export const Toasts = () => html`
  <div class="toasts" role="status" aria-live="polite">${toasts.value.map((t) => html`<div class="toast" key=${t.id}>${t.text}</div>`)}</div>`;

export async function copyText(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} copied`);
  } catch {
    toast('Copying is blocked by the browser. Select the text and copy it by hand.');
  }
}

export function ScoreChip({ score }) {
  if (!score) return html`<span class="chip none">–</span>`;
  const minus = score.mate !== undefined ? score.mate < 0 : score.cp < 0;
  return html`<span class=${`chip ${minus ? 'minus' : ''}`} title=${describeScore(score)}>${formatScore(score)}</span>`;
}

/** White wins / draws / Black wins as one bar. A share is printed only where it fits (see .wdl in app.css). */
export function WdlBar({ white, draws, black }) {
  const total = white + draws + black;
  if (!total) return html`<span class="muted small">No master games</span>`;
  const pct = (n) => Math.round((n / total) * 100);
  const parts = [['w', white, 'White wins'], ['d', draws, 'Draws'], ['b', black, 'Black wins']];
  const text = parts.map(([, n, name]) => `${name} ${pct(n)}%`).join(', ');
  return html`
    <div class="wdl" role="img" aria-label=${text} title=${text}>
      ${parts.map(([c, n]) => n > 0 && html`<span class=${c} style=${{ flex: `${n} 1 0` }}><i>${pct(n)}%</i></span>`)}
    </div>`;
}

const number = new Intl.NumberFormat('en-US');
export const count = (n) => number.format(n);
export const short = (n) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export function starPoints(cx, cy, R) {
  const r = (R * Math.cos(Math.PI / 4)) / Math.cos(Math.PI / 8);
  let out = '';
  for (let i = 0; i < 16; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 8;
    const q = i % 2 ? r : R;
    out += `${(cx + q * Math.cos(a)).toFixed(2)},${(cy + q * Math.sin(a)).toFixed(2)} `;
  }
  return out;
}
const STAR = starPoints(12, 12, 11.4);

let clipId = 0;
/** An eight-pointed tile that fills up with glaze as `progress` goes from 0 to 1. */
export function Tile({ progress, title }) {
  const id = useRef(`tile${clipId++}`).current;
  const p = Math.max(0, Math.min(1, progress || 0));
  return html`
    <svg class=${`tile ${p >= 1 ? 'full' : ''}`} viewBox="0 0 24 24" role="img" aria-label=${title}>
      <title>${title}</title>
      <clipPath id=${id}><polygon points=${STAR} /></clipPath>
      <polygon class="base" points=${STAR} />
      ${p > 0 && html`<rect class="fill" clip-path=${`url(#${id})`} x="0" width="24" y=${24 - 24 * p} height=${24 * p} />`}
    </svg>`;
}
export const StarShape = () => html`<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points=${STAR} /></svg>`;

export const Notice = ({ kind = '', icon = 'info', title, children }) => html`
  <div class=${`notice ${kind}`} role="status"><${Icon} name=${icon} /><div class="grow">${title && html`<strong>${title}</strong>`}${children}</div></div>`;

/** Runs a handler for keys pressed outside text fields, dialogs and choices reached with the keyboard. */
export function useKeys(handler) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target.closest?.('input:not([type=radio]):not([type=checkbox]), input[type=radio]:focus-visible, textarea, select, dialog')) return;
      if (latest.current(e) === true) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
