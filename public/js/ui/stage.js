// The board column every view shares: strip, evaluation bar, board, strip.
import { html } from '../lib.js';
import { Board } from './board.js';
import { EvalBar } from './engine.js';
import { Button, useKeys } from './parts.js';

export const BoardColumn = ({ top, bottom, bar, orientation, children, ...board }) => html`
  <div class="board-col">
    <div class="strip top">${top}</div>
    <div class="bar-slot">${bar !== undefined && html`<${EvalBar} score=${bar.score} orientation=${orientation} />`}</div>
    <div class="board-frame"><${Board} orientation=${orientation} ...${board} />${children}</div>
    <div class="strip bottom">${bottom}</div>
  </div>`;

/** First / back / forward / last plus flip, with the matching arrow keys. */
export function Navigator({ on, atStart, atEnd, children }) {
  useKeys((e) => {
    const act = { ArrowLeft: 'prev', ArrowRight: 'next', ArrowUp: 'first', ArrowDown: 'last', Home: 'first', End: 'last', f: 'flip' }[e.key];
    if (!act) return false;
    on[act]();
    return true;
  });
  return html`
    <div class="row" style="gap: 4px">
      <${Button} icon="first" label="First move (↑)" onClick=${() => on.first()} disabled=${atStart} />
      <${Button} icon="prev" label="Previous move (←)" onClick=${() => on.prev()} disabled=${atStart} />
      <${Button} icon="next" label="Next move (→)" onClick=${() => on.next()} disabled=${atEnd} />
      <${Button} icon="last" label="Last move (↓)" onClick=${() => on.last()} disabled=${atEnd} />
      <${Button} icon="flip" label="Flip the board (F)" onClick=${() => on.flip()} />
    </div>
    ${children}`;
}
