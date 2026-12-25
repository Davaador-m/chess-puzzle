// The score sheet: main line in two columns, side lines tucked underneath.
import { html, useEffect, useRef } from '../lib.js';
import { formatScore } from '../core/score.js';
import { JUDGEMENTS } from '../core/review.js';

const NAG_CLASS = { 1: 'good', 2: 'mistake', 3: 'good', 4: 'blunder', 5: '', 6: 'inaccuracy' };
const NAG_TEXT = { 1: '!', 2: '?', 3: '!!', 4: '??', 5: '!?', 6: '?!' };

function Mark({ node }) {
  const nag = node.nags.find((n) => NAG_TEXT[n]);
  if (!nag) return null;
  const label = Object.values(JUDGEMENTS).find((j) => j.nag === nag)?.label;
  return html`<span class=${`mark ${NAG_CLASS[nag]}`} title=${label}>${NAG_TEXT[nag]}</span>`;
}

const Cell = ({ node, current, onSelect, scores }) =>
  html`<button type="button" class=${`cell ${node === current ? 'on' : ''}`} aria-current=${node === current ? 'step' : undefined} onClick=${() => onSelect(node)}>
    <span>${node.san}<${Mark} node=${node} /></span>${scores && node.score && !node.san.endsWith('#') && html`<span class="ev">${formatScore(node.score)}</span>`}
  </button>`;

/** A side line, written inline, with its own side lines indented below. */
function SideLine({ start, current, onSelect }) {
  const parts = [];
  const nested = [];
  let first = true;
  for (let n = start; n; n = n.children[0]) {
    const white = n.ply % 2 === 1;
    if (white || first) parts.push(html`<span class="muted num" key=${`n${n.id}`}>${Math.ceil(n.ply / 2)}${white ? '. ' : '… '}</span>`);
    const node = n;
    parts.push(html`<button type="button" key=${n.id} class=${`mv ${n === current ? 'on' : ''}`} aria-current=${n === current ? 'step' : undefined} onClick=${() => onSelect(node)}>${n.san}<${Mark} node=${n} /></button> `);
    if (n.comment) parts.push(html`<span class="note" key=${`c${n.id}`}>${n.comment} </span>`);
    first = false;
    if (n !== start) for (const alt of n.parent.children.slice(1)) nested.push(alt);
  }
  return html`<div class="line">${parts}${nested.map((alt) => html`<${SideLine} key=${alt.id} start=${alt} current=${current} onSelect=${onSelect} />`)}</div>`;
}

/**
 * @param {{ tree, current, onSelect: (node) => void, scores?: boolean, result?: string, empty?: string }} props
 */
export function ScoreSheet({ tree, current, onSelect, scores = false, result, empty = 'Moves will appear here.' }) {
  tree.version.value; // re-render when the tree changes
  const box = useRef();
  useEffect(() => {
    const on = box.current?.querySelector('[aria-current=step]');
    if (!on) return void (box.current && (box.current.scrollTop = 0));
    // Scroll only this box, never the page.
    const outer = box.current.getBoundingClientRect();
    const inner = on.getBoundingClientRect();
    if (inner.top < outer.top + 34) box.current.scrollTop -= outer.top + 34 - inner.top;
    else if (inner.bottom > outer.bottom - 34) box.current.scrollTop += inner.bottom - outer.bottom + 34;
  }, [current, tree.version.value]);

  const items = [];
  let row;
  for (const node of tree.mainline()) {
    const white = node.ply % 2 === 1;
    const number = Math.ceil(node.ply / 2);
    if (white || !row || row.closed || row.black) items.push((row = { number, white: undefined, black: undefined }));
    row[white ? 'white' : 'black'] = node;
    const side = node.parent.children.slice(1);
    if (node.comment || side.length) {
      items.push({ aside: true, node, side });
      row.closed = true;
    }
  }
  const pass = { current, onSelect };
  return html`
    <div class="sheet scroll" ref=${box}>
      ${!items.length && !result && html`<p class="empty">${empty}</p>`}
      ${items.map((it) => it.aside
        ? html`<div class="aside" key=${`a${it.node.id}`}>
            ${it.node.comment && html`<div class="note">${it.node.comment}</div>`}
            ${it.side.map((s) => html`<${SideLine} key=${s.id} start=${s} ...${pass} />`)}
          </div>`
        : html`<div class="rowline" key=${`r${(it.white ?? it.black).id}`}>
            <span class="no">${it.number}</span>
            ${it.white ? html`<${Cell} node=${it.white} scores=${scores} ...${pass} />` : html`<span class="cell muted">…</span>`}
            ${it.black ? html`<${Cell} node=${it.black} scores=${scores} ...${pass} />` : html`<span class="cell"></span>`}
          </div>`)}
      ${result && html`<div class="result">${result}</div>`}
    </div>`;
}
