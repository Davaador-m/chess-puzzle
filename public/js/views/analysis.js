import { html, useRef, useSignal, useState } from '../lib.js';
import { INITIAL_FEN, fenOf, sanOf } from '../core/chess.js';
import { openingOf } from '../core/openings.js';
import { settings } from '../core/store.js';
import { GameTree } from '../core/tree.js';
import { analysis, verdictOf } from '../state/analysis.js';
import { play } from '../state/play.js';
import { go } from '../state/router.js';
import { BookCredit, BookTable, useBook } from '../ui/book.js';
import { arrow, badge } from '../ui/board.js';
import { EnginePanel, EvalGraph, useLiveEval } from '../ui/engine.js';
import { ScoreSheet } from '../ui/moves.js';
import { Button, Modal, Notice, Segmented, copyText, toast } from '../ui/parts.js';
import { BoardColumn, Navigator } from '../ui/stage.js';

export function AnalysisView() {
  const tree = analysis.tree.value;
  const node = analysis.node.value;
  const review = analysis.review.value;
  const running = Boolean(review?.running);
  const enabled = analysis.engineOn.value && !running;
  const live = useLiveEval(node, enabled);
  const book = useBook(node);
  const tab = useSignal('book');
  const [importing, setImporting] = useState(false);
  tree.version.value;

  const opening = openingOf(node);
  const verdict = verdictOf(node);
  const { White, Black, Result } = tree.headers;
  const names = White && White !== '?' ? `${White} – ${Black}${Result && Result !== '*' ? `  ${Result}` : ''}` : undefined;

  const shapes = [];
  if (enabled && settings.value.arrows && !live.over) {
    live.lines.slice(0, 3).forEach((l, i) => shapes.unshift(arrow(l.pv[0], i ? 'other' : 'best')));
  }
  if (verdict && ['blunder', 'mistake', 'inaccuracy'].includes(verdict.kind)) shapes.push(badge(node.uci.slice(2, 4), verdict.kind));

  return html`
    <div class="stage">
      <${BoardColumn}
        pos=${node.pos} lastUci=${node.uci} movable="both" onMove=${(uci) => analysis.play(uci)}
        orientation=${analysis.orientation.value} shapes=${shapes}
        bar=${{ score: running ? node.score : live.score ?? node.score }}
        top=${html`<div class="grow truncate"><strong>${names ?? 'Analysis board'}</strong>${opening && html` <span class="muted">· ${opening.eco} ${opening.name}</span>`}</div>`}
        bottom=${html`<${Navigator} on=${analysis} atStart=${!node.parent} atEnd=${!node.children.length}>
          <span class="grow"></span>
          <${Button} onClick=${() => { play.startFrom(node); go('play'); }} icon="play" title="Play against the computer from this position"><span class="wide">Play from here</span></${Button}>
          <${Button} icon="plus" onClick=${() => analysis.reset()} title="Clear the board and start over"><span class="wide">New</span></${Button}>
        </${Navigator}>`}
      />
      <aside class="panel side">
        <${EnginePanel} node=${node} live=${live} enabled=${enabled} onToggle=${(on) => (analysis.engineOn.value = on)} onPlayLine=${(ucis) => analysis.playLine(ucis)} />
        <div class="section tight row between" style="min-height: 46px">
          <h2>Moves</h2>
          ${!tree.isMainline(node) && html`
            <div class="row">
              <${Button} kind="quiet" icon="up" title="Make this side line the main line" onClick=${() => tree.promote(node, true)}>Main line</${Button}>
              <${Button} kind="quiet danger" icon="trash" label="Delete from this move on" onClick=${() => analysis.remove(node)} />
            </div>`}
        </div>
        <${ScoreSheet} tree=${tree} current=${node} onSelect=${(n) => analysis.select(n)} scores=${Boolean(review?.nodes)} empty="Move the pieces, or import a game." />
        ${verdict && html`<${Verdict} node=${node} verdict=${verdict} />`}
        <div class="section tight">
          <${Segmented} label="Tools" value=${tab.value} onChange=${(v) => (tab.value = v)} options=${[['book', 'Master games'], ['review', 'Game review'], ['share', 'Import, export']]} />
        </div>
        <div class="scroll" style="flex: 1.25">
          ${tab.value === 'book' && html`<${BookTable} node=${node} book=${book} onPlay=${(uci) => analysis.play(uci)} /><${BookCredit} />`}
          ${tab.value === 'review' && html`<${Review} review=${review} tree=${tree} node=${node} />`}
          ${tab.value === 'share' && html`<${Share} tree=${tree} node=${node} onImport=${() => setImporting(true)} />`}
        </div>
      </aside>
      ${importing && html`<${ImportDialog} onClose=${() => setImporting(false)} />`}
    </div>`;
}

function Verdict({ node, verdict }) {
  const best = verdict.best && verdict.best !== node.uci ? sanOf(node.parent.pos, verdict.best) : undefined;
  if (verdict.kind === 'best' || verdict.kind === 'book') return null;
  const kind = { blunder: 'bad', mistake: 'tip', inaccuracy: 'book' }[verdict.kind];
  return html`
    <div class="section tight">
      <div class=${`notice ${kind}`} style="padding: 8px 12px">
        <div class="grow"><b>${verdict.label}.</b> ${best && html`Best was <b>${best}</b>.`}</div>
        ${best && html`<button type="button" class="link" onClick=${() => { analysis.select(node.parent, false); analysis.playLine(verdict.line.slice(0, 1)); }}>Show it</button>`}
      </div>
    </div>`;
}

function Review({ review, tree, node }) {
  const moves = tree.mainline();
  if (review?.running) {
    const pct = Math.round((review.done / review.total) * 100);
    return html`<div class="section stack" style="border: 0">
      <div class="row between"><strong>Reviewing the game…</strong><span class="num muted">${review.done} of ${review.total}</span></div>
      <progress max="100" value=${pct} style="width: 100%; accent-color: var(--glaze)"></progress>
      <${Button} onClick=${() => analysis.cancelReview()}>Cancel</${Button}>
    </div>`;
  }
  if (!review?.nodes) {
    return html`<div class="section stack" style="border: 0">
      ${review?.error && html`<${Notice} kind="bad" title="The review did not finish">${review.error}</${Notice}>`}
      <p>The engine checks every move, marks the mistakes and works out how accurately each side played.</p>
      <${Button} kind="primary" icon="target" disabled=${!moves.length} onClick=${() => analysis.runReview()}>Review ${moves.length ? `${Math.ceil(moves.length / 2)} moves` : 'game'}</${Button}>
      ${!moves.length && html`<p class="muted small">Play some moves or import a game first.</p>`}
    </div>`;
  }
  const rows = [['Accuracy', (s) => `${s.accuracy}%`], ['Pawns lost per move', (s) => (s.averageLoss / 100).toFixed(2)], ['Inaccuracies', (s) => s.inaccuracies], ['Mistakes', (s) => s.mistakes], ['Blunders', (s) => s.blunders]];
  return html`
    <div class="section stack" style="border: 0; padding-bottom: 40px">
      <${EvalGraph} nodes=${review.nodes} start=${tree.root} current=${node} judged=${review.moves} onSelect=${(n) => analysis.select(n)} />
      <table class="table">
        <thead><tr><th></th><th class="r">${tree.headers.White && tree.headers.White !== '?' ? tree.headers.White : 'White'}</th><th class="r">${tree.headers.Black && tree.headers.Black !== '?' ? tree.headers.Black : 'Black'}</th></tr></thead>
        <tbody>${rows.map(([label, f]) => html`<tr key=${label}><td>${label}</td><td class="r"><b>${review.white ? f(review.white) : '–'}</b></td><td class="r"><b>${review.black ? f(review.black) : '–'}</b></td></tr>`)}</tbody>
      </table>
      <${Button} icon="again" onClick=${() => analysis.runReview()}>Review again</${Button}>
    </div>`;
}

function Share({ tree, node, onImport }) {
  const fen = fenOf(node.pos);
  const pgn = tree.toPgn();
  return html`
    <div class="section stack" style="border: 0">
      <${Button} kind="primary" icon="plus" onClick=${onImport}>Import a game or position</${Button}>
      <div class="field"><label class="label" for="fen">Position (FEN)</label>
        <div class="row"><input id="fen" class="input" readonly value=${fen} onFocus=${(e) => e.target.select()} /><${Button} icon="copy" label="Copy FEN" onClick=${() => copyText(fen, 'FEN')} /></div></div>
      <div class="field"><label class="label" for="pgn">Game (PGN)</label>
        <textarea id="pgn" class="input" rows="5" readonly value=${pgn} onFocus=${(e) => e.target.select()}></textarea>
        <div class="row"><${Button} icon="copy" onClick=${() => copyText(pgn, 'PGN')}>Copy PGN</${Button}></div></div>
    </div>`;
}

export function ImportDialog({ onClose }) {
  const text = useRef();
  const file = useRef();
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState();
  const load = () => {
    const value = text.current.value.trim();
    if (!value) return setError('Paste a PGN or FEN first.');
    try {
      // A FEN is one line with slashes and no move numbers or tags.
      const looksLikeFen = !value.includes('\n') && !value.includes('[') && value.split('/').length === 8;
      const tree = looksLikeFen ? new GameTree(completeFen(value)) : GameTree.fromPgn(value);
      analysis.load(tree, { orientation: looksLikeFen ? tree.root.pos.turn : undefined });
      if (tree.problem) toast(tree.problem, 6000);
      onClose();
    } catch (err) {
      setError(err.message);
    }
    return undefined;
  };
  const readFile = async (e) => {
    const chosen = e.target.files[0];
    if (!chosen) return;
    text.current.value = await chosen.text();
    setFileName(chosen.name);
    setError(undefined);
  };
  return html`
    <${Modal} title="Import a game or position" onClose=${onClose}
      footer=${html`<${Button} onClick=${onClose}>Cancel</${Button}><${Button} kind="primary" onClick=${load}>Import</${Button}>`}>
      <div class="stack">
        <div class="field"><label class="label" for="import">Paste a PGN or FEN</label>
          <textarea id="import" ref=${text} class="input" rows="9" placeholder=${`1. e4 e5 2. Nf3 Nc6 3. Bb5\n\nor\n\n${INITIAL_FEN}`} autofocus></textarea></div>
        <div class="row"><${Button} onClick=${() => file.current.click()}>Open a .pgn file</${Button}><span class="muted small truncate">${fileName}</span>
          <input ref=${file} type="file" accept=".pgn,.txt,text/plain" hidden onChange=${readFile} /></div>
        ${error && html`<${Notice} kind="bad" icon="close" title="That could not be imported">${error}</${Notice}>`}
      </div>
    </${Modal}>`;
}

/** Fills in the FEN fields people often leave out. */
const completeFen = (fen) => {
  const parts = fen.split(/\s+/);
  return [parts[0], parts[1] ?? 'w', parts[2] ?? '-', parts[3] ?? '-', parts[4] ?? '0', parts[5] ?? '1'].join(' ');
};
