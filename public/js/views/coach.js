import { html, useEffect, useMemo, useRef, useState } from '../lib.js';
import { momentsOf } from '../core/coach.js';
import { library, loadLibrary } from '../core/openings.js';
import { themeName } from '../core/themes.js';
import { coach } from '../state/coach.js';
import { openings } from '../state/openings.js';
import { MIN_GAMES, PLAN_DAYS, keepPlanFresh, levelName, makePlan, plan, progressOf, ruleOf, startOver, startTask, weakSpots } from '../state/plan.js';
import { play } from '../state/play.js';
import { puzzles } from '../state/puzzles.js';
import { go } from '../state/router.js';
import { MiniBoard, arrow } from '../ui/board.js';
import { LEAK_NAMES, against, blindText, dayOf, describe, habitText, plural, strongText, weakText } from '../ui/coachText.js';
import { RatingChart } from '../ui/engine.js';
import { Button, Icon, Modal, Notice, Tile, count } from '../ui/parts.js';

const round = (x, step) => Math.round(x / step) * step;

export function CoachView() {
  const games = coach.games.value;
  const report = coach.report.value;
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState();
  useEffect(() => void loadLibrary().catch(() => {}), []);
  useEffect(() => void coach.refresh().then(() => setError(undefined), (err) => setError(err.message)), [games]);
  const open = () => setImporting(true);
  return html`
    <div class="page scroll">
      ${!games.length ? html`<${Welcome} onImport=${open} />` : html`
        <div class="page-grid">
          <div class="stack">
            <header class="page-head"><h1>Coach</h1><${Button} icon="plus" onClick=${open}>Add games you played online</${Button}></header>
            <${Working} />
            ${error && html`<${Notice} kind="bad" icon="close" title="The coach could not finish">${error}</${Notice}>`}
            ${report?.games >= MIN_GAMES && html`<${Report} report=${report} />`}
            ${report?.games > 0 && report.games < MIN_GAMES && html`<${FirstGames} report=${report} />`}
          </div>
          <aside class="stack">
            <${Plan} report=${report} />
            <${Games} games=${games} />
          </aside>
        </div>`}
      ${importing && html`<${ImportGames} onClose=${() => setImporting(false)} />`}
    </div>`;
}

function Welcome({ onImport }) {
  const parts = [['eye', 'What you miss', 'The kinds of moves you overlook, with positions from your own games.'], ['check', 'What you do well', 'Where you are better than other players of your level.'], ['target', 'What to work on', 'A short plan with puzzles, openings and games that fit you.']];
  return html`
    <div class="welcome stack">
      <h1>Your own coach</h1>
      <p>The coach studies your games on this computer and shows you what to improve. It learns from every game you play against the computer here. You can also add games you played online.</p>
      <div class="welcome-parts">${parts.map(([icon, title, text]) => html`<div key=${title}><${Icon} name=${icon} /><h2>${title}</h2><p class="muted">${text}</p></div>`)}</div>
      <div class="row wrap"><${Button} kind="primary big" icon="play" onClick=${() => { play.openSetup(); go('play'); }}>Play a game</${Button}><${Button} kind="big" icon="plus" onClick=${onImport}>Add games you played online</${Button}></div>
    </div>`;
}

/** Progress of the study in the background. */
function Working() {
  const work = coach.work.value;
  if (!work) return null;
  if (work.failed) return html`<${Notice} kind="bad" icon="close" title="Your games could not be studied">${work.failed} <button type="button" class="link" onClick=${() => coach.resume()}>Try again</button></${Notice}>`;
  const minutes = Math.ceil((work.left ?? 0) / 60);
  return html`
    <div class="notice" role="status"><${Icon} name="clock" />
      <div class="grow"><strong>${work.games === 1 ? 'Studying your game' : `Studying ${work.games} games`}</strong>
        <progress max=${work.total} value=${work.done} aria-label="Progress"></progress>
        <span class="small">${work.left === undefined ? '' : minutes > 1 ? `About ${minutes} minutes left. ` : 'Less than a minute left. '}You can keep using the app.</span></div></div>`;
}

/** Shown until there is a plan. */
function Soon() {
  const missing = MIN_GAMES - coach.games.value.length;
  return html`
    <section class="panel plan"><div class="section stack close" style="border: 0"><h2>Your plan</h2>
      <p>${missing > 0 ? `After ${plural(missing, 'more game')} the coach knows enough to make you a plan.` : 'Your plan comes as soon as your games are studied.'}</p>
      ${missing > 0 && html`<${Button} kind="primary" icon="play" onClick=${() => { play.openSetup(); go('play'); }}>Play a game</${Button}>`}</div></section>`;
}

// ---------------------------------------------------------------- report

function Report({ report }) {
  const { level, games, moves, trend } = report;
  const few = games < 10;
  return html`
    <section class="panel level-card">
      <div class="level-now">
        <h2>You play at about</h2>
        <span class="level-number num">${round(level.rating, 50)}</span>
        <span class="small muted">Give or take ${Math.max(50, round(level.spread, 50))}, on the Lichess scale. From ${plural(games, 'game')} with ${count(moves)} moves.${few ? ' More games make this more certain.' : ''}</span>
      </div>
      <div class="level-trend">${trend ? html`<h3>Over time</h3><${RatingChart} values=${trend.values} every=${trend.every} unit="games" />` : html`<${Summary} report=${report} />`}</div>
    </section>
    <section class="panel"><div class="section stack" style="border: 0"><div><h2>Where your points go</h2><p class="small muted">Points you lose in an average game. Throwing away a won game costs 100.</p></div><${LeakChart} leaks=${report.leaks} /></div></section>
    <${Weak} report=${report} />
    <${Strong} report=${report} />
    <${Openings} list=${report.openings.filter((o) => o.games > 1)} />`;
}

/** One or two games say too little for numbers, but their positions are worth another look. */
function FirstGames({ report }) {
  const slips = useMemo(() => examplesOf(), [report]);
  const left = useMemo(() => coach.moments().length, [report]);
  return html`
    <section class="panel">
      <div class="section" style="border: 0; padding-bottom: 4px"><h2>${report.games === 1 ? 'Your first game' : 'Your first games'}</h2></div>
      ${slips.length > 0 && html`<div class="section spot">
        <div class="stack close"><h3>Worth another look</h3><p>There was something better in these positions.</p>
          ${left > 0 && html`<${Button} icon="target" onClick=${() => { puzzles.practiseOwn(); go('puzzles'); }}>Find the ${left === 1 ? 'move' : 'moves'}</${Button}>`}</div>
        <div class="examples">${slips.map((m) => html`<${Example} key=${m.id} moment=${m} />`)}</div></div>`}
      <${Finds} report=${report} />
      ${!slips.length && !report.found.length && html`<div class="section"><p>No big slips so far. Well played.</p></div>`}
    </section>`;
}

function Summary({ report }) {
  const [most] = weakSpots(report);
  const [best] = strengths(report);
  return html`<div class="stack close">
    ${most && html`<div class="row"><${Icon} name="target" /><span>Work on this first: <b>${LEAK_NAMES[most.id][0].toLowerCase()}</b></span></div>`}
    ${best && html`<div class="row"><${Icon} name="check" /><span>${strongText(best, report).title}</span></div>`}
  </div>`;
}

/** One bar per kind of loss; the mark shows what is usual for the same level. */
function LeakChart({ leaks }) {
  const rows = [...leaks].sort((a, b) => b.lost - a.lost);
  const most = Math.max(...rows.flatMap((l) => [l.lost, l.typical])) * 1.02;
  const at = (v) => `${(100 * v) / most}%`;
  return html`
    <div class="leaks">
      <div class="leak-legend small" aria-hidden="true"><span><i class="fill"></i>You</span><span><i class="usual"></i>Usual for your level</span></div>
      ${rows.map((l) => html`
        <div class="leak" key=${l.id} title=${`${LEAK_NAMES[l.id][0]}: you lose ${l.lost.toFixed(1)} points a game, usual for your level is ${l.typical.toFixed(1)}`}>
          <div class="what"><b>${LEAK_NAMES[l.id][0]}</b><span class="small muted">${LEAK_NAMES[l.id][1]}</span></div>
          <div class="track"><span class="fill" style=${{ width: at(l.lost) }}></span><span class="usual" style=${{ left: at(l.typical) }}></span></div>
          <div class="value num"><b>${Math.round(l.lost)}</b><span class="small muted">usual ${Math.round(l.typical)}</span></div>
        </div>`)}
    </div>`;
}

const EXAMPLES = 3;

/** The biggest slips, or those of one kind, from different games where possible. */
function examplesOf(leak) {
  const all = coach.games.peek().filter((g) => g.study).flatMap((g) => momentsOf(coach.factsOf(g))).filter((m) => !leak || m.leak === leak).sort((a, b) => b.weight - a.weight);
  const seen = new Set();
  const first = all.filter((m) => !seen.has(m.game.id) && seen.add(m.game.id));
  return [...first, ...all.filter((m) => !first.includes(m))].slice(0, EXAMPLES);
}

function Weak({ report }) {
  const spots = weakSpots(report).slice(0, 3);
  const habits = Object.values(report.shares).filter((s) => ['again', 'ahead', 'haste'].includes(s.id) && s.k >= 3 && s.z >= 2).sort((a, b) => b.z - a.z);
  return html`
    <section class="panel">
      <div class="section" style="border: 0; padding-bottom: 4px"><h2>What you miss</h2><p class="small muted">What would help you most comes first.</p></div>
      ${spots.map((leak) => html`<${WeakSpot} key=${leak.id} leak=${leak} report=${report} />`)}
      ${report.blind.slice(0, 2).map((b) => html`<div class="section finding" key=${b.id}><${Icon} name="eye" /><p>${blindText(b)}</p></div>`)}
      ${habits.map((h) => html`<div class="section finding" key=${h.id}><${Icon} name="info" /><p><b>${habitText(h).title}.</b> ${habitText(h).line}</p></div>`)}
      ${!spots.length && !report.blind.length && !habits.length && html`<div class="section"><p class="muted">Nothing is weaker than usual for your level. Play a few more games and look again.</p></div>`}
    </section>`;
}

function WeakSpot({ leak, report }) {
  const { title, lines } = weakText(leak, report);
  const examples = useMemo(() => examplesOf(leak.id), [leak.id, report]);
  const left = useMemo(() => coach.moments({ leak: leak.id }).length, [leak.id, report]);
  return html`
    <div class="section spot">
      <div class="stack close">
        <h3>${title}</h3>
        ${lines.map((line) => html`<p key=${line}>${line}</p>`)}
        ${left > 0 && html`<${Button} icon="target" onClick=${() => { puzzles.practiseOwn({ leak: leak.id }); go('puzzles'); }}>Try ${left === 1 ? 'this position' : `these ${left} positions`} again</${Button}>`}
      </div>
      ${examples.length > 0 && html`<div class="examples">${examples.map((m) => html`<${Example} key=${m.id} moment=${m} />`)}</div>`}
    </div>`;
}

/** A position from a game with one arrow: the move that was overlooked, or found. */
function Example({ moment, good }) {
  const slip = useMemo(() => describe(moment), [moment.id]);
  const { game, decision } = moment;
  // A move that was taken back is not in the game any more.
  const shown = slip.lastUci === decision.played && !game.undone?.[decision.ply] ? decision.ply + 1 : decision.ply;
  return html`
    <button type="button" class="example" onClick=${() => coach.open(game, shown)} title="Open this game on the analysis board">
      <${MiniBoard} fen=${slip.fen} lastUci=${slip.lastUci} orientation=${game.you} shapes=${[arrow(slip.uci, good ? 'green' : 'best')]} />
      <span><b>${slip.number}</b> ${slip.short}</span>
    </button>`;
}

const CLEAR = 1.3;

/** What is clearly better than usual for the level, the clearest first. */
function strengths({ leaks, shares }) {
  const often = ['chances', 'mates', 'threats'].map((id) => ({ id, by: shares[id].z }));
  const seldom = ['again', 'ahead', 'haste'].map((id) => ({ id, by: -shares[id].z }));
  return [...leaks.map((l) => ({ id: l.id, by: -l.z })), ...[...often, ...seldom].filter((s) => shares[s.id].n >= 5)]
    .filter((s) => s.by > CLEAR).sort((a, b) => b.by - a.by).map((s) => s.id).slice(0, 3);
}

function Strong({ report }) {
  const good = strengths(report);
  return html`
    <section class="panel">
      <div class="section" style="border: 0; padding-bottom: 4px"><h2>What you do well</h2></div>
      ${good.map((id) => { const t = strongText(id, report); return html`<div class="section finding good" key=${id}><${Icon} name="check" /><p><b>${t.title}.</b> ${t.line}</p></div>`; })}
      ${!good.length && html`<div class="section"><p class="muted">Nothing stands out from other players of your level yet. That is normal with few games.</p></div>`}
      <${Finds} report=${report} />
    </section>`;
}

function Finds({ report }) {
  const found = report.found.slice(0, EXAMPLES).map(({ d, game }) => ({ id: `${game.id}:${d.ply}`, game, decision: d }));
  if (!found.length) return null;
  return html`
    <div class="section spot"><div class="stack close"><h3>Your best finds</h3><p>Strong moves you saw in your games.</p></div>
      <div class="examples">${found.map((m) => html`<${Example} key=${m.id} moment=${m} good />`)}</div></div>`;
}

function Openings({ list }) {
  if (!list.length) return null;
  const practise = (o) => {
    openings.openFamily(library.peek().byFamily.get(o.name));
    openings.setSide(o.side);
    go('openings');
  };
  return html`
    <section class="panel">
      <div class="section" style="border: 0"><h2>Your openings</h2><p class="small muted">Chances show how likely you were to win when the opening was over. 50% is an equal game.</p></div>
      <table class="table">
        <thead><tr><th>Opening</th><th>Colour</th><th class="r">Games</th><th class="r">Won</th><th class="r">Chances</th></tr></thead>
        <tbody>${list.slice(0, 8).map((o) => html`<tr key=${o.name + o.side}><td>${library.value?.byFamily.has(o.name) ? html`<button type="button" class="link" onClick=${() => practise(o)}>${o.name}</button>` : o.name}</td><td>${o.side === 'white' ? 'White' : 'Black'}</td><td class="r">${o.games}</td><td class="r">${Math.round((100 * o.score) / o.games)}%</td><td class="r">${Math.round(o.after)}%</td></tr>`)}</tbody>
      </table>
    </section>`;
}

// ------------------------------------------------------------------ plan

const TASKS = {
  own: (t) => ['Positions from your games', `Find a better move in ${t.goal} of them.`],
  theme: (t) => [`Puzzles: ${themeName(t.theme).toLowerCase()}`, `${t.goal} puzzles, because of ${LEAK_NAMES[t.leak][0].toLowerCase()}.`],
  lines: (t) => [t.family, `Test ${plural(t.goal, 'line')} as ${t.side === 'white' ? 'White' : 'Black'}.`],
  play: (t) => [`Slow games: level ${t.level}, ${levelName(t.level).toLowerCase()}`, `${plural(t.goal, 'game')} with 15 minutes for each side.`],
};

function Plan({ report }) {
  const { tasks, since } = plan.value;
  const enough = report?.games >= MIN_GAMES;
  useEffect(() => void (enough && keepPlanFresh(report)), [report, coach.work.value, library.value, tasks]);
  if (!tasks.length || (report && !enough)) return html`<${Soon} />`;
  const done = tasks.filter((t) => progressOf(t) >= t.goal).length;
  const old = Date.now() - since > PLAN_DAYS * 86400000;
  const all = done === tasks.length;
  return html`
    <section class="panel plan">
      <div class="section stack" style="border: 0; padding-bottom: 4px">
        <div class="row between"><h2>Your plan</h2><span class="small muted num">${done} of ${tasks.length} done</span></div>
        ${all && html`<${Notice} kind="good" icon="check" title="Plan finished">Well done. The next one uses your newest games.</${Notice}>`}
      </div>
      ${tasks.map((t) => {
        const n = progressOf(t);
        const [title, text] = TASKS[t.type](t);
        return html`<div class="task" key=${`${t.type}${t.theme ?? t.family ?? ''}`}>
          <${Tile} progress=${n / t.goal} title=${`${n} of ${t.goal}`} />
          <div class="grow"><b>${title}</b><span class="small muted">${text}</span></div>
          ${n >= t.goal ? html`<span class="small muted">Done</span>` : html`<${Button} onClick=${() => startTask(t)}>${n ? `${n} of ${t.goal}` : 'Start'}</${Button}>`}
        </div>`;
      })}
      ${ruleOf() && html`<div class="section rule"><${Icon} name="hint" /><p><b>Rule for every game.</b> ${ruleOf()}</p></div>`}
      ${enough && (all || old) && html`<div class="section"><${Button} kind=${all ? 'primary block' : 'block'} onClick=${() => makePlan(report)}>Make a new plan</${Button}></div>`}
    </section>`;
}

// ----------------------------------------------------------------- games

function Games({ games }) {
  const [all, setAll] = useState(false);
  const [sure, setSure] = useState(false);
  const shown = all ? games : games.slice(0, 5);
  return html`
    <section class="panel games">
      <div class="section" style="border: 0; padding-bottom: 6px"><h2>Your games</h2></div>
      ${shown.map((g) => {
        const slips = g.study ? momentsOf(coach.factsOf(g)).length : undefined;
        return html`<div key=${g.id} class="lib-item game">
          <b class=${g.result === 1 ? 'up' : g.result === 0 ? 'down' : ''}>${g.result === 1 ? 'Won' : g.result === 0 ? 'Lost' : '½'}</b>
          <button type="button" onClick=${() => coach.open(g)} title="Open on the analysis board"><span class="t truncate">${g.opening ?? 'Game'}</span>
            <span class="s truncate">${[against(g), dayOf(g)].filter(Boolean).join(', ')}${slips === undefined ? '. Waiting' : slips ? `. ${plural(slips, 'slip')}` : '. No big slips'}</span></button>
          <${Button} kind="quiet danger" icon="trash" label="Leave this game out" onClick=${() => coach.remove(g.id)} />
        </div>`;
      })}
      ${games.length > 5 && html`<div class="section row between" style="border: 0"><button type="button" class="link" onClick=${() => { setAll(!all); setSure(false); }}>${all ? 'Show fewer' : `Show all ${games.length}`}</button>
        ${all && html`<${Button} kind="quiet danger" onClick=${() => (sure ? startOver() : setSure(true))}>${sure ? `Remove all ${games.length}? Click again` : 'Remove all'}</${Button}>`}</div>`}
    </section>`;
}

function ImportGames({ onClose }) {
  const file = useRef();
  const [text, setText] = useState();
  const [names, setNames] = useState();
  const [state, setState] = useState({});
  const run = async (pgn, name) => {
    setState({ busy: true });
    try {
      const result = await coach.importPgn(pgn, name);
      setNames(result.names);
      setState(result.names ? {} : { result });
    } catch (err) {
      setState({ error: err.message });
    }
  };
  const read = async (e) => {
    const chosen = e.target.files[0];
    e.target.value = '';
    if (!chosen) return;
    const pgn = await chosen.text();
    setText(pgn);
    setNames(undefined);
    run(pgn);
  };
  const { result } = state;
  return html`
    <${Modal} title="Add games you played online" onClose=${onClose} footer=${result ? html`<${Button} kind="primary" onClick=${onClose}>Done</${Button}>` : undefined}>
      <div class="stack">
        <p>Lichess, Chess.com and other sites let you download your own games as a PGN file. Choose that file here. It stays on this computer.</p>
        <div><${Button} kind=${result || names ? '' : 'primary'} disabled=${state.busy} onClick=${() => file.current.click()}>${state.busy ? 'Reading the file…' : 'Choose a PGN file'}</${Button}>
          <input ref=${file} type="file" accept=".pgn,.txt,text/plain" hidden onChange=${read} /></div>
        ${names && html`<div class="field"><span class="label">Which player are you?</span><div class="tags">${names.map(([name, n]) => html`<button type="button" class="tag" key=${name} disabled=${state.busy} onClick=${() => run(text, name)}>${name} <span class="muted num">${n}</span></button>`)}</div></div>`}
        ${state.error && html`<${Notice} kind="bad" icon="close" title="That did not work">${state.error}</${Notice}>`}
        ${result && html`<${Notice} kind=${result.added ? 'good' : ''} icon=${result.added ? 'check' : 'info'} title=${result.added ? `${plural(result.added, 'game')} added` : 'No new games'}>
          ${result.added ? 'The coach is studying them now. ' : ''}${result.known ? `${plural(result.known, 'game was', 'games were')} already here. ` : ''}${result.fast ? `${plural(result.fast, 'game')} faster than 5 minutes left out, because fast games say little about what you see. ` : ''}${result.other ? `${plural(result.other, 'game')} left out because they were very short, unfinished or another kind of chess. ` : ''}${result.older ? 'The coach only uses your newest 300 games.' : ''}</${Notice}>`}
      </div>
    </${Modal}>`;
}
