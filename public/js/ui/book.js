// What strong players do in the position on the board.
import { html, useEffect, useMemo } from '../lib.js';
import { bookAt, bookReady, library, loadBook, loadLibrary, newPart, openingOf } from '../core/openings.js';
import { ScoreChip, WdlBar, count, short } from './parts.js';

export function useBook(node) {
  useEffect(() => {
    loadLibrary();
    loadBook();
  }, []);
  return useMemo(() => bookAt(node), [node.key, bookReady.value, library.value]);
}

export function BookTable({ node, book, onPlay, limit = 12 }) {
  if (!bookReady.value) return html`<p class="empty">Loading master games…</p>`;
  if (!book || !book.moves.length) {
    return html`<p class="empty">${node.ply === 0 ? 'No games start from this position.' : 'No master games reach this position. You are out of book.'}</p>`;
  }
  const here = openingOf(node);
  const nameOf = (m) => m.opening && newPart(m.opening, here);
  return html`
    <table class="table fixed">
      <colgroup><col /><col style="width: 54px" /><col style="width: 34%" /><col style="width: 70px" /></colgroup>
      <thead><tr><th>Move</th><th class="r">Games</th><th title="White wins, draws, Black wins">Results</th><th class="r">Eval</th></tr></thead>
      <tbody>
        ${book.moves.slice(0, limit).map((m) => html`
          <tr key=${m.uci} class="go" onClick=${() => onPlay(m.uci)}>
            <td><button type="button" class="san">${m.san}</button>${nameOf(m) && html`<span class="to" title=${m.opening.name}>${nameOf(m)}</span>`}</td>
            <td class="r" title=${`${count(m.games)} games`}>${short(m.games)}<span class="to">${Math.max(1, Math.round(m.share * 100))}%</span></td>
            <td><${WdlBar} ...${m} /></td>
            <td class="r"><${ScoreChip} score=${m.score} /></td>
          </tr>`)}
      </tbody>
    </table>`;
}

export function BookCredit() {
  const meta = library.value?.meta;
  return meta && html`<p class="small muted" style="padding: 10px 16px 14px">From ${count(meta.games)} over-the-board games, ${meta.from.slice(0, 4)}–${meta.to.slice(0, 4)}, average rating ${meta.minElo} or higher.</p>`;
}
