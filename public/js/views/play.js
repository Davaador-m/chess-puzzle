import { html, useEffect, useState } from '../lib.js';
import { LEVELS, levelOf } from '../core/bots.js';
import { material } from '../core/chess.js';
import { momentsOf } from '../core/coach.js';
import { lineText, loadLibrary, openingOf, searchOpenings } from '../core/openings.js';
import { GameTree } from '../core/tree.js';
import { analysis } from '../state/analysis.js';
import { coach } from '../state/coach.js';
import { CLOCKS, play } from '../state/play.js';
import { puzzles } from '../state/puzzles.js';
import { go } from '../state/router.js';
import { arrow } from '../ui/board.js';
import { useLiveEval } from '../ui/engine.js';
import { ScoreSheet } from '../ui/moves.js';
import { Button, Icon, Modal, Notice, Segmented, StarShape, Switch } from '../ui/parts.js';
import { BoardColumn, Navigator } from '../ui/stage.js';

export function PlayView() {
  const node = play.node.value;
  const game = play.game.value;
  const orientation = play.orientation.value;
  const showEval = Boolean(game) && play.setup.value.showEval;
  const live = useLiveEval(node, showEval, 1);
  const hint = play.hint.value;
  const far = orientation === 'white' ? 'black' : 'white';
  const nav = { first: () => play.first(), prev: () => play.prev(), next: () => play.next(), last: () => play.goLast(), flip: () => play.flip() };
  play.tree.value.version.value;
  return html`
    <div class="stage">
      <${BoardColumn}
        pos=${node.pos} lastUci=${node.uci} orientation=${orientation}
        movable=${play.movable()} premove=${game?.opponent === 'computer' && !game.result}
        onMove=${(uci) => play.move(uci)}
        shapes=${hint?.uci ? [arrow(hint.uci, 'hint')] : []}
        bar=${showEval ? { score: live.score ?? node.score } : undefined}
        top=${html`<${PlayerStrip} color=${far} node=${node} />`}
        bottom=${html`<${PlayerStrip} color=${orientation} node=${node} />`}
      />
      ${play.setupOpen.value ? html`<${SetupPanel} />` : html`<${GamePanel} nav=${nav} node=${node} />`}
    </div>`;
}

export function PlayerStrip({ color, node }) {
  const { taken, balance } = material(node.pos);
  const lead = color === 'white' ? balance : -balance;
  const left = play.timeLeft(color);
  const running = play.clocks.value?.running === color;
  const game = play.game.value;
  const thinking = play.thinking.value && game && color !== game.you;
  return html`
    <div class="player">
      <span class=${`dot ${color}`} title=${color === 'white' ? 'White' : 'Black'}></span>
      <span class="name truncate">${play.nameOf(color)}</span>
      ${thinking && html`<span class="thinking" role="status" aria-label="Thinking"><i></i><i></i><i></i></span>`}
      <span class="taken grow">
        ${taken[color].map((role, i, all) => html`<span key=${i} class=${`pc ${role} ${color === 'white' ? 'black' : 'white'} ${all[i + 1] !== role ? 'last' : ''}`}></span>`)}
        ${lead > 0 && html`<span class="lead num">+${lead}</span>`}
      </span>
    </div>
    ${left !== undefined && html`<span class=${`clock ${running ? 'running' : ''} ${running && left < 20000 ? 'low' : ''}`} role="timer">${clockText(left)}</span>`}`;
}

function clockText(ms) {
  const s = Math.ceil(ms / 1000);
  if (ms < 10000) return `0:0${(ms / 1000).toFixed(1)}`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- new game

function SetupPanel() {
  const s = play.setup.value;
  const start = play.start.value;
  const bot = levelOf(s.level);
  const [picking, setPicking] = useState(false);
  return html`
    <aside class="panel side">
      <div class="scroll">
        <div class="section stack" style="border: 0; gap: 18px">
          <h1>New game</h1>
          ${play.active && html`<${Notice} kind="tip" icon="clock" title="Your game is still open"><button type="button" class="link" onClick=${() => (play.setupOpen.value = false)}>Go back to it</button></${Notice}>`}
          <${Segmented} label="Opponent" value=${s.opponent} onChange=${(opponent) => play.setOption({ opponent })} options=${[['computer', 'Against the computer'], ['human', 'Two players']]} />
          ${s.opponent === 'computer' && html`
            <div class="field">
              <span class="label">Strength</span>
              <div class="levels" role="radiogroup" aria-label="Strength">
                ${LEVELS.map((l) => html`<button key=${l.level} type="button" role="radio" aria-checked=${l.level === s.level} aria-label=${`Level ${l.level}, ${l.name}`} class=${l.level <= s.level ? 'on' : ''} onClick=${() => play.setOption({ level: l.level })}><${StarShape} /><span>${l.level}</span></button>`)}
              </div>
              <p><b>${bot.name}</b> <span class="muted">${bot.level === 10 ? 'stronger than any human' : `rated roughly ${bot.elo}`}</span></p>
            </div>
            <fieldset class="field"><legend>You play</legend>
              <${Segmented} label="Your colour" value=${s.color} onChange=${(color) => play.setOption({ color })} options=${[['white', 'White'], ['random', 'Random'], ['black', 'Black']]} />
            </fieldset>`}
          ${s.opponent === 'human' && html`<${Switch} checked=${s.rotate} onChange=${(rotate) => play.setOption({ rotate })}>Turn the board after every move</${Switch}>`}
          <div class="field"><label class="label" for="clock">Clock</label>
            <select id="clock" class="select" value=${s.clock} onChange=${(e) => play.setOption({ clock: e.target.value })}>
              ${CLOCKS.map(([v, t]) => html`<option key=${v} value=${v}>${t}</option>`)}
            </select></div>
          <div class="field"><span class="label">Starting position</span>
            <div class="row">
              <span class="grow">${start ? html`<b>${start.label}</b>` : 'Normal start'}</span>
              ${start && html`<${Button} kind="quiet" icon="close" label="Use the normal start" onClick=${() => play.clearStart()} />`}
              <${Button} onClick=${() => setPicking(true)}>Choose an opening</${Button}>
            </div></div>
          <${Button} kind="primary big block" onClick=${() => play.newGame()}>Start game</${Button}>
        </div>
        <${PastGames} />
      </div>
      ${picking && html`<${OpeningPicker} onClose=${() => setPicking(false)} onPick=${(o) => {
        const tree = new GameTree();
        play.startFrom(tree.addSanLine(tree.root, o.sans), o.name);
        setPicking(false);
      }} />`}
    </aside>`;
}

export function OpeningPicker({ onPick, onClose }) {
  const [query, setQuery] = useState('');
  useEffect(() => void loadLibrary(), []);
  const found = searchOpenings(query, 40);
  return html`
    <${Modal} title="Choose an opening" onClose=${onClose}>
      <div class="stack">
        <div class="search"><${Icon} name="search" /><input class="input" autofocus placeholder="Name, code or moves: najdorf, C50, e4 c5" value=${query} onInput=${(e) => setQuery(e.target.value)} aria-label="Search openings" /></div>
        <div style="height: 46dvh; margin-inline: -20px" class="scroll">
          ${found.map((o) => html`<button type="button" class="lib-item" style="grid-template-columns: 1fr auto; padding-inline: 20px" key=${o.id} onClick=${() => onPick(o)}><span><span class="t">${o.name}</span><br /><span class="s">${lineText(o.sans)}</span></span><span class="g">${o.eco}</span></button>`)}
          ${!found.length && html`<p class="empty">${query ? 'No opening matches that.' : 'Type to search 3,865 openings and variations.'}</p>`}
        </div>
      </div>
    </${Modal}>`;
}

function PastGames() {
  const games = play.history.value;
  const [all, setAll] = useState(false);
  if (!games.length) return null;
  const outcome = (g) => (!g.winner ? ['½', 'Draw'] : g.you === 'both' ? [g.winner === 'white' ? '1–0' : '0–1', `${g.winner} won`] : g.winner === g.you ? ['Won', 'You won'] : ['Lost', 'You lost']);
  return html`
    <div class="section" style="padding-bottom: 4px"><h2>Past games</h2></div>
    ${(all ? games : games.slice(0, 6)).map((g) => html`
      <div key=${g.id} class="lib-item" style="grid-template-columns: 44px minmax(0, 1fr) auto; cursor: pointer" onClick=${() => openGame(g)}>
        <b class=${g.you !== 'both' && g.winner ? (g.winner === g.you ? 'up' : 'down') : ''} title=${outcome(g)[1]}>${outcome(g)[0]}</b>
        <button type="button" style="all: unset; cursor: pointer; min-width: 0" title="Open on the analysis board"><span class="t truncate" style="display: block">${g.opening ?? 'Game from a set position'}</span>
          <span class="s">${g.you === 'both' ? 'Two players' : `Level ${g.level}, you had ${g.you}`} · ${Math.ceil(g.plies / 2)} moves · ${new Date(g.date).toLocaleDateString()}</span></button>
        <${Button} kind="quiet danger" icon="trash" label="Delete this game" onClick=${(e) => { e.stopPropagation(); play.removeFromHistory(g.id); }} />
      </div>`)}
    ${games.length > 6 && html`<div class="section" style="border: 0"><button type="button" class="link" onClick=${() => setAll(!all)}>${all ? 'Show fewer' : `Show all ${games.length}`}</button></div>`}`;
}

function openGame(g, review = false) {
  const tree = GameTree.fromPgn(g.pgn);
  analysis.load(tree, { orientation: g.you === 'black' ? 'black' : 'white', review });
  go('analysis');
}

/** What the coach has found in the game that has just ended. */
function CoachLine({ id }) {
  const game = coach.games.value.find((g) => g.id === id);
  coach.practice.value;
  if (!game) return null;
  if (!game.study) return html`<p class="small muted">${coach.work.value?.failed ? 'The coach could not study this game.' : 'The coach is studying this game…'}</p>`;
  const slips = momentsOf(coach.factsOf(game)).length;
  const left = coach.moments({ game: id }).length;
  return html`<p class="small">${!slips ? 'The coach found no big slips. Well played.' : html`The coach found ${slips === 1 ? 'one position' : `${slips} positions`} where you had something better. ${left > 0 && html`<button type="button" class="link" onClick=${() => { puzzles.practiseOwn({ game: id }); go('puzzles'); }}>${slips === 1 ? 'Find the move' : 'Find the moves'}</button>`}`}</p>`;
}

// ------------------------------------------------------------- during a game

function GamePanel({ nav, node }) {
  const game = play.game.value;
  const tree = play.tree.value;
  const opening = openingOf(node);
  const result = play.resultLine();
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!sure) return undefined;
    const t = setTimeout(() => setSure(false), 4000);
    return () => clearTimeout(t);
  }, [sure]);
  const over = Boolean(result);
  return html`
    <aside class="panel side">
      <header>
        <h1>${opening?.name ?? (tree.isStandardStart ? 'Starting position' : 'Set position')}</h1>
        <span class="muted small">${opening ? opening.eco : 'The opening name appears here as you play.'}</span>
      </header>
      ${over && html`
        <div class="section stack">
          <${Notice} kind=${result.kind} icon=${result.kind === 'bad' ? 'flag' : 'check'} title=${result.title}>${result.text}</${Notice}>
          <div class="row wrap">
            <${Button} kind="primary" icon="target" onClick=${() => { analysis.load(GameTree.fromPgn(tree.toPgn()), { orientation: play.orientation.peek(), review: true }); go('analysis'); }}>Review game</${Button}>
            <${Button} icon="again" onClick=${() => play.rematch()}>Rematch</${Button}>
            <${Button} icon="plus" onClick=${() => play.openSetup()}>New game</${Button}>
          </div>
          <${CoachLine} id=${String(game.id)} />
        </div>`}
      <div class="section tight"><${Navigator} on=${nav} atStart=${!node.parent} atEnd=${!node.children.length} /></div>
      <${ScoreSheet} tree=${tree} current=${node} onSelect=${(n) => play.select(n)} result=${over ? tree.headers.Result?.replace('1/2-1/2', '½–½').replace('-', '–') : undefined} empty=${game.you === 'black' && !tree.mainline().length ? 'The computer moves first.' : 'Make the first move on the board.'} />
      ${!over && html`
        <div class="section actions">
            <${Button} icon="undo" disabled=${!play.canTakeBack()} onClick=${() => play.takeBack()}>Take back</${Button}>
            <${Button} icon="hint" disabled=${!play.movable() || play.hint.value?.waiting || node.pos.turn !== play.movable()} onClick=${() => play.askHint()}>Hint</${Button}>
            <${Button} icon="draw" onClick=${() => play.offerDraw()}>${game.you === 'both' ? 'Agree a draw' : 'Offer a draw'}</${Button}>
            <${Button} icon="flag" kind="danger" onClick=${() => (sure ? play.resign() : setSure(true))}>${sure ? 'Really resign?' : 'Resign'}</${Button}>
        </div>`}
      <div class="section tight row between">
        <${Switch} checked=${play.setup.value.showEval} onChange=${(showEval) => play.setOption({ showEval })}>Show evaluation</${Switch}>
        ${!over && html`<${Button} kind="quiet" icon="plus" onClick=${() => play.openSetup()}>New game</${Button}>`}
      </div>
    </aside>`;
}
