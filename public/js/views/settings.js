import { html, useRef, useState } from '../lib.js';
import { canUseThreads, defaultThreads } from '../core/engine.js';
import { clearAll, exportAll, importAll, isLocal, patch, settings } from '../core/store.js';
import { playSound } from '../core/sound.js';
import { Button, Modal, Notice, Segmented, Switch } from '../ui/parts.js';

const BOARDS = [['wood', 'Wood'], ['walnut', 'Walnut'], ['glaze', 'Glaze'], ['slate', 'Slate'], ['club', 'Club'], ['print', 'Print']];
export const PIECE_SETS = [['cburnett', 'Classic'], ['merida', 'Merida'], ['celtic', 'Celtic'], ['chessnut', 'Chessnut'], ['mpchess', 'Modern'], ['fantasy', 'Fantasy'], ['spatial', 'Spatial'], ['rhosgfx', 'Cartoon']];

export function SettingsDialog({ onClose }) {
  const s = settings.value;
  const set = (changes) => patch(settings, changes);
  const file = useRef();
  const [message, setMessage] = useState();
  const [sure, setSure] = useState(false);
  const cores = navigator.hardwareConcurrency || 4;

  const save = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(exportAll())], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `tabiya-backup-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const restore = async (e) => {
    try {
      importAll(JSON.parse(await e.target.files[0].text()));
      location.reload();
    } catch (err) {
      setMessage(err instanceof SyntaxError ? 'That file is not a Tabiya backup.' : err.message);
    }
  };
  return html`
    <${Modal} title="Settings" onClose=${onClose} wide>
      <div class="stack" style="gap: 24px">
        <div class="field"><span class="label">Appearance</span>
          <${Segmented} label="Appearance" value=${s.theme} onChange=${(theme) => set({ theme })} options=${[['system', 'Same as system'], ['light', 'Light'], ['dark', 'Dark']]} /></div>
        <div class="field"><span class="label">Board</span>
          <div class="swatches" role="radiogroup" aria-label="Board">${BOARDS.map(([id, name]) => html`
            <button type="button" role="radio" key=${id} aria-checked=${s.board === id} onClick=${() => set({ board: id })}><span class=${`sample checkers ${id}`}></span>${name}</button>`)}</div></div>
        <div class="field"><span class="label">Pieces</span>
          <div class="swatches" role="radiogroup" aria-label="Pieces">${PIECE_SETS.map(([id, name]) => html`
            <button type="button" role="radio" key=${id} aria-checked=${s.pieces === id} onClick=${() => set({ pieces: id })}>
              <span class="row" style="gap: 0"><img src=${`assets/pieces/${id}/wN.svg`} width="42" height="42" alt="" /><img src=${`assets/pieces/${id}/bQ.svg`} width="42" height="42" alt="" /></span>${name}</button>`)}</div></div>
        <div class="row wrap" style="gap: 6px 28px">
          <${Switch} checked=${s.sound} onChange=${(sound) => { set({ sound }); if (sound) playSound('move'); }}>Sounds</${Switch}>
          <${Switch} checked=${s.coordinates} onChange=${(coordinates) => set({ coordinates })}>Coordinates</${Switch}>
          <${Switch} checked=${s.animation} onChange=${(animation) => set({ animation })}>Slide the pieces</${Switch}>
        </div>
        <div class="field"><span class="label">Arrows on the board</span>
          <${Segmented} label="Arrows on the board" value=${s.arrows} onChange=${(arrows) => set({ arrows })} options=${[['best', 'Best move only'], ['all', 'Three best moves'], ['off', 'None']]} /></div>
        <div class="field"><span class="label">Engine</span>
          ${!canUseThreads()
            ? html`<${Notice} kind="tip" title="Running in slow mode">The engine can use only one processor core here. Start the app with “npm start” or start.bat and open http://localhost:8064 to use them all.</${Notice}>`
            : isLocal
              ? html`<${Segmented} label="Engine" value=${s.engine} onChange=${(engine) => set({ engine })} options=${[['full', 'Stockfish 19, full strength'], ['lite', 'Stockfish 19 Lite, less memory']]} />`
              : html`<p class="muted small">Stockfish 19 Lite. The full engine is a 99 MB file, so it only comes with the version you run on your own computer.</p>`}
          <div class="row wrap" style="gap: 12px; margin-top: 4px">
            <label class="field" style="width: 170px"><span class="label">Lines shown</span><select class="select" value=${s.lines} onChange=${(e) => set({ lines: Number(e.target.value) })}>${[1, 2, 3, 4, 5].map((n) => html`<option key=${n} value=${n}>${n}</option>`)}</select></label>
            ${canUseThreads() && html`<label class="field" style="width: 200px"><span class="label">Processor threads</span><select class="select" value=${s.threads} onChange=${(e) => set({ threads: Number(e.target.value) })}><option value=${0}>Automatic (${defaultThreads()})</option>${[1, 2, 4, 6, 8, 12, 16, 24, 32].filter((n) => n <= cores).map((n) => html`<option key=${n} value=${n}>${n}</option>`)}</select></label>`}
            <label class="field" style="width: 170px"><span class="label">Memory</span><select class="select" value=${s.hash} onChange=${(e) => set({ hash: Number(e.target.value) })}>${[32, 64, 128, 256, 512].map((n) => html`<option key=${n} value=${n}>${n} MB</option>`)}</select></label>
          </div></div>
        <div class="field"><span class="label">Your progress</span>
          <p class="muted small">Games, ratings and opening progress are stored in this browser. Save a backup before clearing browser data or switching computers.</p>
          <div class="row wrap">
            <${Button} onClick=${save}>Save a backup</${Button}>
            <${Button} onClick=${() => file.current.click()}>Restore a backup</${Button}>
            <${Button} kind="danger" onClick=${() => { if (!sure) return setSure(true); clearAll(); location.reload(); return undefined; }}>${sure ? 'Erase everything? Click again' : 'Erase all progress'}</${Button}>
            <input ref=${file} type="file" accept="application/json,.json" hidden onChange=${restore} />
          </div>
          ${message && html`<${Notice} kind="bad" icon="close" title="Nothing was restored">${message}</${Notice}>`}</div>
      </div>
    </${Modal}>`;
}
