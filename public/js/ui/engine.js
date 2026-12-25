// Everything that shows engine output: live evaluation, lines, bar and graph.
import { html, useEffect, useLayoutEffect, useMemo, useRef, useSignal, useState } from '../lib.js';
import { gameEnd, lineToSan } from '../core/chess.js';
import { analysisEngine, analysisSettings } from '../core/engine.js';
import { JUDGEMENTS } from '../core/review.js';
import { describeScore, formatScore, winPercent } from '../core/score.js';
import { settings } from '../core/store.js';
import { pathTo, rootOf } from '../core/tree.js';
import { MiniBoard, arrow } from './board.js';
import { ScoreChip, Switch } from './parts.js';

const EMPTY = { lines: [], depth: 0 };
const THINK_MS = 15000; // then rest, so the computer stays quiet

export const requestFor = (node, extra) => {
  const { threads, hash } = analysisSettings();
  return { fen: rootOf(node).fen, moves: pathTo(node).map((n) => n.uci), turn: node.pos.turn, threads, hash, ...extra };
};

/** Score of a finished game, where there is nothing left to search. */
export function finalScore(pos) {
  const end = gameEnd(pos);
  if (!end) return undefined;
  return end.winner ? { mate: end.winner === 'white' ? 1 : -1 } : { cp: 0 };
}

/**
 * Keeps the engine looking at `node` while `enabled`. Results are remembered on
 * the node, so going back shows the last evaluation at once.
 */
export function useLiveEval(node, enabled, lines = settings.value.lines) {
  const state = useSignal(EMPTY);
  const deeper = useSignal(false);
  const { engine: flavor, threads, hash } = settings.value;

  useEffect(() => void (deeper.value = false), [node]);

  useEffect(() => {
    if (!enabled) return void (state.value = EMPTY);
    const over = finalScore(node.pos);
    if (over) return void (state.value = { lines: [], depth: 0, over, done: true });
    const known = node.live;
    state.value = known ? { ...known, searching: false } : EMPTY;
    if (known?.done && known.lines.length >= Math.min(lines, node.pos.allDests().size) && !deeper.value) return undefined;

    const engine = analysisEngine();
    const abort = new AbortController();
    const { signal } = abort;
    const show = (result, done) => {
      if (signal.aborted) return;
      // While a new search warms up, keep showing the deeper older result.
      if (known && result.depth < known.depth && !done && result.lines.length <= known.lines.length) return;
      node.live = { lines: result.lines, depth: result.depth, nps: result.nps, done };
      if (result.lines[0]) {
        node.score = result.lines[0].score;
        node.depth = result.depth;
      }
      state.value = { ...node.live, searching: !done };
    };
    const look = async () => {
      const limit = deeper.peek() ? { infinite: true } : { movetime: THINK_MS };
      while (!signal.aborted) {
        state.value = { ...state.peek(), searching: true };
        const result = await engine.search(requestFor(node, { lines, limit }), (r) => show(r, false), signal);
        if (signal.aborted) return;
        if (result.failed) return void (state.value = { ...EMPTY, failed: engine.error });
        if (!result.cancelled) return void show(result, true);
        await engine.idle(); // something else needed the engine; carry on after it
      }
    };
    const timer = setTimeout(look, 30);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [node, enabled, lines, flavor, threads, hash, deeper.value]);

  const value = state.value;
  return { ...value, score: value.over ?? value.lines[0]?.score, goDeeper: () => (deeper.value = true), isDeeper: deeper.value };
}

/** What the engine would play. One arrow, unless the user asks for more: several at once are hard to read. */
export function engineArrows(live) {
  const { arrows } = settings.value;
  if (arrows === 'off' || live.over) return [];
  return live.lines.slice(0, arrows === 'all' ? 3 : 1).map((l, i) => arrow(l.pv[0], i ? 'other' : 'best')).reverse();
}

export function EvalBar({ score, orientation }) {
  const white = winPercent(score);
  // Never quite empty or full, so the losing side stays visible.
  const height = score?.mate !== undefined ? (score.mate > 0 ? 100 : 0) : Math.max(3, Math.min(97, white));
  return html`
    <div class=${`evalbar ${orientation === 'black' ? 'flip' : ''}`} role="img" aria-label=${`Evaluation: ${describeScore(score)}`} title=${score ? `${formatScore(score)} · ${describeScore(score)}` : ''}>
      <div class="white" style=${{ height: `${height}%` }}></div><div class="mid"></div>
    </div>`;
}

const speed = (nps) => (nps >= 1e6 ? `${(nps / 1e6).toFixed(1)}M` : `${Math.round(nps / 1000)}k`);

/** Score, depth and the best lines. Moves in a line can be hovered and clicked. */
export function EnginePanel({ node, live, enabled, onToggle, onPlayLine, children }) {
  const { lines } = settings.value;
  const engine = analysisEngine();
  const status = engine.status.value;
  let info;
  if (!enabled) info = html`<b>${engine.name}</b>Turned off`;
  else if (live.failed || status === 'failed') info = html`<b>The engine could not start</b>Reload the page to try again`;
  else if (status === 'loading') info = html`<b>${engine.name}</b>Starting…`;
  else if (live.over) info = html`<b>${node.pos.isCheckmate() ? 'Checkmate' : 'Draw'}</b>The game is over here`;
  else {
    info = html`<b>${engine.name}</b>Depth ${live.depth}${live.searching && live.nps ? ` · ${speed(live.nps)} positions/s` : ''}
      ${live.done && !live.isDeeper && live.lines.length ? html` · <button type="button" class="link" onClick=${live.goDeeper}>Go deeper</button>` : ''}`;
  }
  const { over } = live;
  const result = over && (over.mate ? (over.mate > 0 ? '1–0' : '0–1') : '½–½');
  return html`
    <div class="engine-head">
      <span class="big num" title=${enabled ? describeScore(live.score) : ''}>${enabled ? result ?? (formatScore(live.score) || '…') : '–'}</span>
      <div class="info grow">${info}</div>
      <${Switch} checked=${enabled} onChange=${onToggle}><span class="sr-only">Engine</span></${Switch}>
    </div>
    ${enabled && !live.over && Array.from({ length: lines }, (_, i) => html`<${Line} key=${i} node=${node} line=${live.lines[i]} onPlay=${onPlayLine} />`)}
    ${children}`;
}

function Line({ node, line, onPlay }) {
  const [preview, setPreview] = useState();
  const moves = useMemo(() => (line ? lineToSan(node.fen, line.pv, 14) : []), [node, line?.pv.slice(0, 14).join(' ')]);
  useEffect(() => setPreview(undefined), [node]);
  if (!line) return html`<div class="pv"></div>`;
  const show = (e, m) => {
    const r = e.currentTarget.getBoundingClientRect();
    const below = r.bottom + 222 < innerHeight;
    setPreview({ fen: m.fen, uci: m.uci, left: Math.max(8, Math.min(r.left - 90, innerWidth - 220)), top: below ? r.bottom + 8 : r.top - 216 });
  };
  return html`
    <div class="pv" onMouseLeave=${() => setPreview(undefined)}>
      <${ScoreChip} score=${line.score} />
      <span class="moves num">${moves.map((m, i) => html`
        ${(m.turn === 'white' || i === 0) && html`<span class="n">${m.number}${m.turn === 'white' ? '.' : '…'}</span>`}
        <button type="button" key=${i} onMouseEnter=${(e) => show(e, m)} onClick=${() => { setPreview(undefined); onPlay(line.pv.slice(0, i + 1)); }}>${m.san}</button> `)}
      </span>
      ${preview && html`<div class="preview" style=${{ left: `${preview.left}px`, top: `${preview.top}px` }}><${MiniBoard} fen=${preview.fen} lastUci=${preview.uci} /></div>`}
    </div>`;
}

/** Width of an element, kept up to date. */
export function useWidth(ref) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setWidth(ref.current?.clientWidth ?? 0);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return width;
}

/* The graph looks the same in both themes, so its dots do too. */
const MARK_COLOR = { blunder: '#b02c49', mistake: '#d07a12', inaccuracy: '#3578ad' };

/**
 * Winning chances through the game. White's share grows from the bottom, so
 * the light area is White and the dark area is Black.
 * @param {{ nodes: Array, start, current, onSelect, judged?: Array }} props nodes: main line, without the start
 */
export function EvalGraph({ nodes, start, current, onSelect, judged }) {
  const box = useRef();
  const width = useWidth(box);
  const [hover, setHover] = useState();
  const H = 112;
  const all = [start, ...nodes];
  const step = nodes.length ? width / nodes.length : width;
  const y = (n) => H - (winPercent(n.score) / 100) * H;
  const points = all.map((n, i) => `${(i * step).toFixed(1)},${y(n).toFixed(1)}`);
  const at = all.indexOf(current);
  const pick = (e) => {
    const r = box.current.getBoundingClientRect();
    return Math.max(0, Math.min(all.length - 1, Math.round((e.clientX - r.left) / step)));
  };
  const tip = hover === undefined ? undefined : all[hover];
  const verdict = hover ? judged?.[hover - 1]?.judgement : undefined;
  return html`
    <div class="chart-box" ref=${box} onPointerMove=${(e) => setHover(pick(e))} onPointerLeave=${() => setHover(undefined)} onClick=${(e) => onSelect(all[pick(e)])}
      style=${{ cursor: 'pointer' }} role="img" aria-label="Winning chances through the game. The score sheet lists every value.">
      ${width > 0 && html`
        <svg class="chart" viewBox=${`0 0 ${width} ${H}`} height=${H} style=${{ borderRadius: '5px' }}>
          <defs><clipPath id="graph-clip"><rect width=${width} height=${H} rx="5" /></clipPath></defs>
          <g clip-path="url(#graph-clip)">
            <rect width=${width} height=${H} fill="var(--black-wins)" />
            <polygon points=${`0,${H} ${points.join(' ')} ${width},${H}`} fill="#f4f8f6" />
            <line x1="0" x2=${width} y1=${H / 2} y2=${H / 2} stroke="var(--draws)" stroke-width="1" />
            ${at >= 0 && html`<line x1=${at * step} x2=${at * step} y1="0" y2=${H} stroke="var(--saffron)" stroke-width="2" />`}
            ${tip && html`<line x1=${hover * step} x2=${hover * step} y1="0" y2=${H} stroke="var(--draws)" stroke-width="1" />`}
          </g>
          <rect x="0.5" y="0.5" width=${width - 1} height=${H - 1} rx="5" fill="none" stroke="var(--line-strong)" />
          ${judged?.map((m, i) => MARK_COLOR[m.judgement] && html`<circle key=${i} cx=${(i + 1) * step} cy=${y(nodes[i])} r="4.500" fill=${MARK_COLOR[m.judgement]} stroke="#f4f8f6" stroke-width="2" />`)}
        </svg>`}
      ${tip && html`
        <div class="chart-tip" style=${{ left: `${Math.max(70, Math.min(width - 70, hover * step))}px`, top: `${H + 6}px` }}>
          <b>${formatScore(tip.score) || '–'}</b> ${hover === 0 ? 'Start' : `${Math.ceil(tip.ply / 2)}${tip.ply % 2 ? '.' : '…'} ${tip.san}`}
          ${MARK_COLOR[verdict] ? ` · ${JUDGEMENTS[verdict].label}` : ''}
        </div>`}
    </div>`;
}

/** Rating over time: one line, so the heading names it and no legend is needed. */
export function RatingChart({ values, unit = 'puzzles', every = 1 }) {
  const box = useRef();
  const width = useWidth(box);
  const [hover, setHover] = useState();
  const H = 120;
  const pad = { left: 40, right: 14, top: 10, bottom: 10 };
  const low = Math.floor((Math.min(...values) - 20) / 50) * 50;
  const high = Math.ceil((Math.max(...values) + 20) / 50) * 50;
  const x = (i) => pad.left + (i / Math.max(1, values.length - 1)) * (width - pad.left - pad.right);
  const y = (v) => pad.top + (1 - (v - low) / (high - low)) * (H - pad.top - pad.bottom);
  const ticks = [low, Math.round((low + high) / 100) * 50, high];
  const pick = (e) => {
    const r = box.current.getBoundingClientRect();
    const t = (e.clientX - r.left - pad.left) / (width - pad.left - pad.right);
    return Math.max(0, Math.min(values.length - 1, Math.round(t * (values.length - 1))));
  };
  const last = values.length - 1;
  return html`
    <div class="chart-box" ref=${box} onPointerMove=${(e) => setHover(pick(e))} onPointerLeave=${() => setHover(undefined)} role="img" aria-label=${`Rating over the last ${values.length * every} ${unit}, from ${values[0]} to ${values[last]}`}>
      ${width > 0 && html`
        <svg class="chart" viewBox=${`0 0 ${width} ${H}`} height=${H}>
          ${[...new Set(ticks)].map((t) => html`<g key=${t}><line x1=${pad.left} x2=${width - pad.right} y1=${y(t)} y2=${y(t)} stroke="var(--line)" /><text x=${pad.left - 8} y=${y(t) + 4} text-anchor="end" font-size="12" fill="var(--ink-2)" class="num">${t}</text></g>`)}
          <polyline points=${values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')} fill="none" stroke="var(--glaze)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
          ${hover !== undefined && html`<line x1=${x(hover)} x2=${x(hover)} y1=${pad.top} y2=${H - pad.bottom} stroke="var(--line-strong)" />`}
          <circle cx=${x(hover ?? last)} cy=${y(values[hover ?? last])} r="4.500" fill="var(--glaze)" stroke="var(--surface)" stroke-width="2" />
        </svg>`}
      ${hover !== undefined && html`<div class="chart-tip" style=${{ left: `${Math.max(50, Math.min(width - 50, x(hover)))}px`, top: `${H}px` }}><b>${values[hover]}</b> ${hover === last ? 'now' : `${(last - hover) * every} ${unit} ago`}</div>`}
    </div>`;
}
