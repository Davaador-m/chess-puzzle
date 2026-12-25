import { effect, html, render, signal, useState } from './lib.js';
import { settings } from './core/store.js';
import { page } from './state/router.js';
import { Icon, Toasts } from './ui/parts.js';
import { AnalysisView } from './views/analysis.js';
import { CoachView } from './views/coach.js';
import { OpeningsView } from './views/openings.js';
import { PlayView } from './views/play.js';
import { PuzzlesView } from './views/puzzles.js';
import { SettingsDialog } from './views/settings.js';

const PAGES = [
  ['play', 'Play', PlayView],
  ['puzzles', 'Puzzles', PuzzlesView],
  ['openings', 'Openings', OpeningsView],
  ['analysis', 'Analysis', AnalysisView],
  ['coach', 'Coach', CoachView],
];

const systemDark = matchMedia('(prefers-color-scheme: dark)');
const prefersDark = signal(systemDark.matches);
systemDark.addEventListener('change', (e) => (prefersDark.value = e.matches));

effect(() => {
  const { theme, board, pieces } = settings.value;
  const root = document.documentElement;
  root.dataset.theme = theme === 'system' ? (prefersDark.value ? 'dark' : 'light') : theme;
  root.dataset.board = board;
  const sheet = document.getElementById('piece-set');
  const href = `assets/pieces/${pieces}.css`;
  if (sheet.getAttribute('href') !== href) sheet.setAttribute('href', href);
});

effect(() => {
  const name = PAGES.find(([id]) => id === page.value)[1];
  document.title = `${name} · Tabiya`;
});

function App() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const current = PAGES.find(([id]) => id === page.value);
  return html`
    <nav class="rail" aria-label="Main">
      <a class="logo" href="#/play"><img src="assets/icon.svg" alt="" />Tabiya</a>
      ${PAGES.map(([id, name]) => html`<a key=${id} class="item" href=${`#/${id}`} aria-current=${id === current[0] ? 'page' : undefined}><${Icon} name=${id} />${name}</a>`)}
      <span class="spacer"></span>
      <button type="button" class="item" onClick=${() => setSettingsOpen(true)}><${Icon} name="settings" />Settings</button>
    </nav>
    <main><${current[2]} key=${current[0]} /></main>
    ${settingsOpen && html`<${SettingsDialog} onClose=${() => setSettingsOpen(false)} />`}
    <${Toasts} />`;
}

const root = document.getElementById('app');
root.replaceChildren();
render(html`<${App} />`, root);
