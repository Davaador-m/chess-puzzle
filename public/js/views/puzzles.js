import { html, useEffect, useMemo, useSignal, useState } from '../lib.js';
import { countPuzzles, puzzleIndex } from '../core/puzzles.js';
import { isLocal } from '../core/store.js';
import { library, loadLibrary, plain } from '../core/openings.js';
import { THEME_GROUPS, tellingThemes, themeHint, themeName } from '../core/themes.js';
import { GameTree, pathTo } from '../core/tree.js';
import { analysis } from '../state/analysis.js';
import { coach } from '../state/coach.js';
import { RUSH_STRIKES, puzzles } from '../state/puzzles.js';
import { go } from '../state/router.js';
import { arrow, badge, ring } from '../ui/board.js';
import { LEAK_NAMES, against, dayOf, describe } from '../ui/coachText.js';
import { EnginePanel, RatingChart, engineArrows, useLiveEval } from '../ui/engine.js';
import { Button, Icon, Modal, Notice, Segmented, Switch, count, useKeys } from '../ui/parts.js';
import { BoardColumn, Navigator } from '../ui/stage.js';

const other = (c) => (c === 'white' ? 'black' : 'white');
const cap = (s) => s[0].toUpperCase() + s.slice(1);

export function PuzzlesView() {
  const phase = puzzles.phase.value;
  const node = puzzles.node.value;
  const puzzle = puzzles.puzzle.value;
  const attempt = puzzles.attempt.value;
  const run = puzzles.run.value;
  const mark = puzzles.mark.value;
  const engineOn = useSignal(false);
  const [choosing, setChoosing] = useState(false);
  puzzles.tree.value.version.value;
  useEffect(() => {
    puzzles.start();
    return () => puzzles.pause();
  }, []);
  useEffect(() => void (phase !== 'done' && (engineOn.value = false)), [phase]);

  const done = phase === 'done' && !run;
  const live = useLiveEval(node, done && engineOn.value);
  const solver = puzzle ? other(puzzle.fen.split(' ')[1] === 'w' ? 'white' : 'black') : 'white';
  const next = () => puzzles.next();

  useKeys((e) => {
    if ((e.key === ' ' || e.key === 'Enter') && done && !e.target.closest('button')) return next(), true;
    if (e.key === 'h' && phase === 'solve' && !run) return puzzles.hint(), true;
    return false;
  });

  const shapes = [];
  if (mark) shapes.push(badge(mark.square, mark.kind));
  if (attempt.hint && phase === 'solve') shapes.push(attempt.hint === 1 ? ring(puzzles.expected.slice(0, 2)) : arrow(puzzles.expected, 'hint'));
  if (done && engineOn.value) shapes.unshift(...engineArrows(live));

  const movable = phase === 'done' ? (run ? undefined : 'both') : phase === 'solve' && !run?.over ? solver : undefined;
  const nav = { first: () => puzzles.first(), prev: () => puzzles.prev(), next: () => puzzles.next1(), last: () => puzzles.last(), flip: () => puzzles.flip() };
  return html`
    <div class="stage">
      <${BoardColumn}
        pos=${node.pos} lastUci=${node.uci} orientation=${puzzles.orientation.value} movable=${movable}
        onMove=${(uci) => puzzles.move(uci)} shapes=${shapes}
        bar=${done && engineOn.value ? { score: live.score } : undefined}
        top=${puzzle && phase !== 'loading' && html`<div class="player"><span class=${`dot ${solver}`}></span><span class="name">${cap(solver)} to play</span></div>${run && !run.over && puzzles.mode.value === 'rush' && html`<${RushClock} />`}`}
        bottom=${html`<${Navigator} on=${nav} atStart=${!done || !node.parent} atEnd=${!done || !node.children.length}><span class="grow"></span>
          ${done && html`<${Button} icon="analysis" title="Open on the analysis board" onClick=${() => (puzzle.own ? coach.open(puzzle.own.game, puzzle.own.decision.ply) : analyse(puzzle))}><span class="wide">Analysis board</span></${Button}>`}</${Navigator}>`}
      />
      <aside class="panel side">
        <div class="section tight" style="border: 0; padding-top: 14px">
          <${Segmented} label="Mode" value=${['missed', 'own'].includes(puzzles.mode.value) ? 'training' : puzzles.mode.value} onChange=${(m) => puzzles.setMode(m)} options=${[['training', 'Training'], ['streak', 'Streak'], ['rush', 'Rush']]} />
        </div>
        <div class="scroll">
          ${!puzzles.profile.value.rating && puzzles.mode.value !== 'own' ? html`<${Placement} />` : html`
            ${run ? html`<${RunPanel} run=${run} phase=${phase} solver=${solver} />` : html`<${Status} phase=${phase} solver=${solver} puzzle=${puzzle} attempt=${attempt} onNext=${next} />`}
            ${done && html`<div style="border-top: 1px solid var(--line)"><${EnginePanel} node=${node} live=${live} enabled=${engineOn.value} onToggle=${(on) => (engineOn.value = on)} onPlayLine=${(ucis) => { for (const u of ucis) puzzles.move(u); }} /></div>`}
            ${!run && html`<${Practice} onChoose=${() => setChoosing(true)} />`}
            ${puzzles.mode.value !== 'own' && html`<${Progress} />`}`}
        </div>
      </aside>
      ${choosing && html`<${ThemePicker} onClose=${() => setChoosing(false)} />`}
    </div>`;
}

function analyse(puzzle) {
  const tree = new GameTree(puzzle.fen, { Event: `Lichess puzzle ${puzzle.id}` });
  tree.addLine(tree.root, puzzle.moves);
  const path = pathTo(puzzles.node.peek()).map((n) => n.uci);
  analysis.load(tree, { node: tree.addLine(tree.root, path), orientation: puzzles.orientation.peek() });
  go('analysis');
}

function Placement() {
  const levels = [[700, 'New to puzzles', 'I know how the pieces move'], [1100, 'Casual player', 'I see simple forks and mates in one'], [1500, 'Club player', 'I calculate a few moves ahead'], [1900, 'Strong player', 'I play tournaments']];
  const total = puzzleIndex.value?.total;
  return html`
    <div class="section stack" style="border: 0">
      <div><h1>How strong are you at tactics?</h1><p class="muted">This only sets the first puzzle. Your rating adjusts quickly after that.</p></div>
      ${levels.map(([rating, name, hint]) => html`<button key=${rating} type="button" class="btn block" style="justify-content: space-between; min-height: 52px" onClick=${() => puzzles.place(rating)}><span style="text-align: left"><b>${name}</b><br /><span class="small muted" style="font-weight: 400">${hint}</span></span><span class="num muted">${rating}</span></button>`)}
      ${total && html`<p class="small muted">${count(total)} puzzles from real games, taken from the open Lichess database.</p>`}
    </div>`;
}

function Status({ phase, solver, puzzle, attempt, onNext }) {
  const missedMode = puzzles.mode.value === 'missed';
  const ownMode = puzzles.mode.value === 'own';
  if (phase === 'loading' || phase === 'idle') return html`<div class="section" style="border: 0; min-height: 150px"><p class="muted">Finding a puzzle…</p></div>`;
  if (phase === 'error') return html`<div class="section stack" style="border: 0"><${Notice} kind="bad" icon="close" title="Puzzles could not be loaded">${puzzles.error} ${isLocal ? 'Check that the server window is still open.' : 'Check your internet connection.'}</${Notice}><${Button} onClick=${onNext}>Try again</${Button}></div>`;
  if (phase === 'empty' && ownMode) {
    return html`<div class="section stack" style="border: 0">
      <${Notice} kind="good" icon="check" title="Nothing left for now">Positions you solved come back in a few days, so they stick. New ones come from your next games.</${Notice}>
      <${Button} kind="primary" onClick=${() => go('coach')}>Back to the coach</${Button}></div>`;
  }
  if (phase === 'empty') {
    return html`<div class="section stack" style="border: 0">
      <${Notice} icon="check" title=${missedMode ? 'Nothing left to retry' : 'You have solved them all'}>${missedMode ? 'Puzzles you miss are collected here.' : 'There are no more new puzzles for this choice.'}</${Notice}>
      <${Button} kind="primary" onClick=${() => puzzles.setFilter({ theme: '', opening: '' })}>Back to all puzzles</${Button}></div>`;
  }
  if (puzzle.own) return html`<${OwnStatus} phase=${phase} moment=${puzzle.own} attempt=${attempt} onNext=${onNext} />`;
  if (phase === 'done') {
    const good = !attempt.failed;
    const title = attempt.shown ? 'Here is the solution' : attempt.failed ? 'Solved after a mistake' : attempt.hinted ? 'Solved with a hint' : 'Correct';
    const tags = tellingThemes(puzzle.themes);
    return html`
      <div class="section stack" style="border: 0">
        <${Notice} kind=${good ? 'good' : attempt.shown ? '' : 'bad'} icon=${good ? 'check' : 'info'} title=${title}>
          Puzzle rated ${puzzle.rating}.
          ${attempt.delta ? html` Your rating: ${attempt.from + attempt.delta} (<b class=${attempt.delta > 0 ? 'up' : 'down'}>${attempt.delta > 0 ? '+' : '−'}${Math.abs(attempt.delta)}</b>)` : attempt.again ? ' Practice, so your rating stays the same.' : ''}
        </${Notice}>
        <div class="row wrap">
          <${Button} kind="primary big" onClick=${onNext} title="Space">Next puzzle</${Button}>
          <${Button} icon="again" onClick=${() => puzzles.retry()}>Try again</${Button}>
          <a class="btn" href=${`https://lichess.org/training/${puzzle.id}`} target="_blank" rel="noreferrer" title="Opens lichess.org"><${Icon} name="link" />Lichess</a>
        </div>
        ${tags.length > 0 && html`<div class="tags">${tags.map((t) => html`<button type="button" class="tag" key=${t} title=${`${themeHint(t)}. Practise this theme`} onClick=${() => puzzles.setFilter({ theme: t, opening: '' })}>${themeName(t)}</button>`)}</div>`}
      </div>`;
  }
  const wrong = phase === 'wrong' || (attempt.failed && phase === 'solve');
  return html`
    <div class="section stack" style="border: 0">
      <${Notice} kind=${wrong ? 'bad' : attempt.hint ? 'tip' : ''} icon=${wrong ? 'close' : attempt.hint ? 'hint' : 'target'} title=${wrong ? 'Not that one' : `Find the best move for ${cap(solver)}`}>
        ${wrong ? 'Try again, or look at the solution.' : attempt.hint === 1 ? 'Move the marked piece.' : attempt.hint === 2 ? 'Play the move the arrow shows.' : puzzles.filter.value.theme && !missedMode ? `${themeName(puzzles.filter.value.theme)}: ${themeHint(puzzles.filter.value.theme).toLowerCase()}.` : 'There is only one good answer.'}
      </${Notice}>
      <div class="row">
        <${Button} icon="hint" disabled=${phase !== 'solve' || attempt.hint === 2} onClick=${() => puzzles.hint()} title="H">${attempt.hint ? 'Show the move' : 'Hint'}</${Button}>
        <${Button} icon="eye" disabled=${phase !== 'solve'} onClick=${() => puzzles.showSolution()}>Solution</${Button}>
      </div>
    </div>`;
}

/** The same for a position from one of the player's own games. */
function OwnStatus({ phase, moment, attempt, onNext }) {
  const slip = describe(moment);
  if (phase === 'done') {
    const good = !attempt.failed;
    const title = attempt.shown ? `Better was ${slip.best}` : attempt.failed ? 'Solved after a mistake' : attempt.hinted ? 'Solved with a hint' : attempt.other ? 'That works too' : 'Correct';
    return html`
      <div class="section stack" style="border: 0">
        <${Notice} kind=${good ? 'good' : attempt.shown ? '' : 'bad'} icon=${good ? 'check' : 'info'} title=${title}>
          ${attempt.other ? `The engine's first choice was ${slip.best}. ` : ''}In the game: ${slip.long[0].toLowerCase()}${slip.long.slice(1)}</${Notice}>
        <div class="row wrap">
          <${Button} kind="primary big" onClick=${onNext} title="Space">Next position</${Button}>
          <${Button} icon="again" onClick=${() => puzzles.retry()}>Try again</${Button}>
        </div>
      </div>`;
  }
  const wrong = phase === 'wrong' || (attempt.failed && phase === 'solve');
  const title = phase === 'checking' ? 'Checking your move…' : wrong ? 'There is something better' : 'Find a better move';
  return html`
    <div class="section stack" style="border: 0">
      <${Notice} kind=${wrong ? 'bad' : attempt.hint ? 'tip' : ''} icon=${wrong ? 'close' : attempt.hint ? 'hint' : 'target'} title=${title}>
        ${attempt.hint === 1 ? 'Move the marked piece.' : attempt.hint === 2 ? 'Play the move the arrow shows.' : wrong ? 'Try again, or look at the solution.' : `From your game against ${against(moment.game)}${dayOf(moment.game) ? `, ${dayOf(moment.game)}` : ''}. Here you played ${slip.number} ${slip.played}.`}
      </${Notice}>
      <div class="row">
        <${Button} icon="hint" disabled=${phase !== 'solve' || attempt.hint === 2} onClick=${() => puzzles.hint()} title="H">${attempt.hint ? 'Show the move' : 'Hint'}</${Button}>
        <${Button} icon="eye" disabled=${phase !== 'solve'} onClick=${() => puzzles.showSolution()}>Solution</${Button}>
      </div>
    </div>`;
}

function RushClock() {
  const left = puzzles.timeLeft.value;
  const s = Math.ceil(left / 1000);
  return html`<span class=${`clock running ${left < 20000 ? 'low' : ''}`} role="timer">${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}</span>`;
}

function RunPanel({ run, phase, solver }) {
  const rush = puzzles.mode.value === 'rush';
  const profile = puzzles.profile.value;
  const best = rush ? profile.bestRush : profile.bestStreak;
  return html`
    <div class="section stack" style="border: 0">
      ${run.over
        ? html`<${Notice} kind=${run.record ? 'good' : ''} icon=${rush ? 'rush' : 'streak'} title=${run.record ? `New best: ${run.score}` : `You solved ${run.score}`}>
            ${rush ? (run.strikes >= RUSH_STRIKES ? 'Three misses end the rush.' : 'Time is up.') : 'One miss ends the streak.'} ${!run.record && best ? `Your best is ${best}.` : ''}</${Notice}>
          <div class="row wrap"><${Button} kind="primary big" onClick=${() => puzzles.setMode(puzzles.mode.peek())}>Go again</${Button}
            ><${Button} onClick=${() => puzzles.setMode('training')}>Back to training</${Button}></div>`
        : html`<${Notice} kind=${phase === 'wrong' ? 'bad' : ''} icon=${rush ? 'rush' : 'streak'} title=${phase === 'wrong' ? 'Missed' : `Best move for ${cap(solver)}`}>
            ${rush ? `Solve as many as you can. ${RUSH_STRIKES - run.strikes} ${RUSH_STRIKES - run.strikes === 1 ? 'miss' : 'misses'} left.${run.endsAt ? '' : ' The clock starts when the first puzzle appears.'}` : 'Puzzles get harder as you go. One miss ends the streak.'}</${Notice}>`}
      <div class="stats"><div class="stat"><div class="k">Solved</div><div class="v">${run.score}</div></div><div class="stat"><div class="k">Best</div><div class="v">${best || '–'}</div></div></div>
      <div class="marks" aria-hidden="true">${run.results.map((ok, i) => html`<i key=${i} class=${ok ? 'ok' : 'no'}></i>`)}</div>
    </div>`;
}

function Practice({ onChoose }) {
  const f = puzzles.filter.value;
  const missed = puzzles.missed.value.length;
  const inMissed = puzzles.mode.value === 'missed';
  const inOwn = puzzles.mode.value === 'own';
  coach.games.value;
  coach.practice.value;
  // Reading many games takes a moment, so the first time it is done in small steps.
  const ready = inOwn || coach.report.value !== undefined;
  useEffect(() => void (ready || coach.refresh().catch(() => {})), []);
  const own = useMemo(() => (ready ? coach.moments(inOwn ? puzzles.own.value : {}).length : 0), [ready, coach.games.value, coach.practice.value, inOwn, puzzles.own.value]);
  if (inOwn) return html`<${OwnPractice} left=${own} />`;
  puzzleIndex.value;
  const label = inMissed ? 'Puzzles you missed' : f.opening ? f.opening : f.theme ? themeName(f.theme) : 'All themes';
  const n = inMissed ? missed : countPuzzles(f);
  return html`
    <div class="section stack">
      <div class="row between">
        <div class="grow"><h2 class="truncate">${label}</h2><span class="small muted">${count(n)} puzzles</span></div>
        ${(f.theme || f.opening || inMissed) && html`<${Button} kind="quiet" icon="close" label="Back to all puzzles" onClick=${() => puzzles.setFilter({ theme: '', opening: '' })} />`}
        <${Button} onClick=${onChoose}>Choose theme</${Button}>
      </div>
      ${!inMissed && html`<${Segmented} label="Difficulty" value=${f.offset} onChange=${(offset) => puzzles.setFilter({ offset })} options=${[[-300, 'Easier'], [0, 'My level'], [300, 'Harder']]} />`}
      <div class="row wrap between">
        <${Switch} checked=${f.auto} onChange=${(auto) => (puzzles.filter.value = { ...f, auto })}>Go straight to the next puzzle</${Switch}>
        ${missed > 0 && !inMissed && html`<button type="button" class="link" onClick=${() => puzzles.setMode('missed')}>Retry ${missed} missed</button>`}
      </div>
      ${own > 0 && !inMissed && html`<button type="button" class="link" style="justify-self: start" onClick=${() => puzzles.practiseOwn()}>${own === 1 ? 'One position' : `${own} positions`} from your own games</button>`}
    </div>`;
}

function OwnPractice({ left }) {
  const { leak, game } = puzzles.own.value;
  return html`
    <div class="section row between">
      <div class="grow"><h2 class="truncate">${game ? 'From your last game' : 'From your own games'}</h2>
        <span class="small muted">${leak ? `${LEAK_NAMES[leak][0]}. ` : ''}${left === 1 ? 'One position' : `${left} positions`} to try</span></div>
      <${Button} kind="quiet" icon="close" label="Back to all puzzles" onClick=${() => puzzles.setFilter({ theme: '', opening: '' })} />
    </div>`;
}

function Progress() {
  const p = puzzles.profile.value;
  const history = puzzles.history.value;
  const tried = p.solved + p.failed;
  const themes = Object.entries(puzzles.themes.value).filter(([, [, n]]) => n >= 4).map(([t, [ok, n]]) => ({ t, n, share: ok / n })).sort((a, b) => a.share - b.share);
  return html`
    <div class="section stack">
      <h2>Your progress</h2>
      <div class="stats">
        <div class="stat"><div class="k">Rating</div><div class="v">${p.rating}</div></div>
        <div class="stat"><div class="k">Solved</div><div class="v">${count(p.solved)}</div></div>
        <div class="stat"><div class="k">Success</div><div class="v">${tried ? `${Math.round((p.solved / tried) * 100)}%` : '–'}</div></div>
      </div>
      ${history.length > 0 && html`<div class="marks" role="img" aria-label="Your last results">${history.slice(-20).map(([id, r, ok], i) => html`<i key=${i} class=${ok ? 'ok' : 'no'} title=${`Rated ${r}: ${ok ? 'solved' : 'missed'}`}></i>`)}</div>`}
      ${history.length >= 3 && html`<${RatingChart} values=${history.slice(-100).map((h) => h[3])} />`}
      ${themes.length > 0 && html`
        <div><h3>Themes to work on</h3>
          ${themes.slice(0, 5).map(({ t, n, share }) => html`<button type="button" key=${t} class="theme-item" style="width: 100%" onClick=${() => puzzles.setFilter({ theme: t, opening: '' })}><b>${themeName(t)}</b><span class="n">${Math.round(share * 100)}% of ${n}</span></button>`)}
        </div>`}
    </div>`;
}

function ThemePicker({ onClose }) {
  const [tab, setTab] = useState('themes');
  const [query, setQuery] = useState('');
  useEffect(() => void loadLibrary(), []);
  const current = puzzles.filter.value;
  const q = plain(query);
  const pick = (changes) => {
    puzzles.setFilter({ theme: '', opening: '', ...changes });
    onClose();
  };
  const match = (text) => !q || plain(text).includes(q);
  const families = (library.value?.families ?? []).map((f) => ({ name: f.name, n: countPuzzles({ opening: f.name }) })).filter((f) => f.n >= 20).sort((a, b) => b.n - a.n);
  return html`
    <${Modal} title="Choose what to practise" onClose=${onClose} wide>
      <div class="stack">
        <div class="row wrap">
          <div style="width: 250px"><${Segmented} label="Choose by" value=${tab} onChange=${setTab} options=${[['themes', 'By theme'], ['openings', 'By opening']]} /></div>
          <div class="search grow"><${Icon} name="search" /><input class="input" placeholder=${tab === 'themes' ? 'Fork, pin, mate in 2…' : 'Sicilian, French, Italian…'} value=${query} onInput=${(e) => setQuery(e.target.value)} aria-label="Search" /></div>
          <${Button} onClick=${() => pick({})}>All puzzles</${Button}>
        </div>
        ${tab === 'themes' && THEME_GROUPS.map((g) => {
          const list = g.themes.filter((t) => match(`${themeName(t)} ${themeHint(t)}`) && puzzleIndex.value?.themeTotals[t]);
          return list.length > 0 && html`<section key=${g.name}><h2 style="margin: 4px 0 6px 10px">${g.name}</h2>
            <div class="themes">${list.map((t) => html`<button type="button" key=${t} class=${`theme-item ${current.theme === t ? 'on' : ''}`} onClick=${() => pick({ theme: t })}><b>${themeName(t)}</b><span class="n">${count(puzzleIndex.value.themeTotals[t])}</span><span class="d">${themeHint(t)}</span></button>`)}</div></section>`;
        })}
        ${tab === 'openings' && html`<div class="themes">${families.filter((f) => match(f.name)).map((f) => html`<button type="button" key=${f.name} class=${`theme-item ${current.opening === f.name ? 'on' : ''}`} onClick=${() => pick({ opening: f.name })}><b>${f.name}</b><span class="n">${count(f.n)}</span></button>`)}</div>`}
      </div>
    </${Modal}>`;
}
