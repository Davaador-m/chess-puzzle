import { html, useCallback, useEffect, useMemo, useState } from '../lib.js';
import { library, lineText, openingOf, searchOpenings, shortName, tailText } from '../core/openings.js';
import { countPuzzles, loadPuzzleIndex, puzzleIndex } from '../core/puzzles.js';
import { scoreValue } from '../core/score.js';
import { settings } from '../core/store.js';
import { MAX_LEVEL, canTest, mastery, masteryOf, movesFor, progressOf } from '../core/trainer.js';
import { analysis } from '../state/analysis.js';
import { openings } from '../state/openings.js';
import { play } from '../state/play.js';
import { puzzles } from '../state/puzzles.js';
import { go } from '../state/router.js';
import { BookCredit, BookTable, useBook } from '../ui/book.js';
import { arrow, badge, ring } from '../ui/board.js';
import { EnginePanel, useLiveEval } from '../ui/engine.js';
import { ScoreSheet } from '../ui/moves.js';
import { Button, Icon, Notice, ScoreChip, Segmented, Tile, WdlBar, count, short, starPoints } from '../ui/parts.js';
import { BoardColumn, Navigator } from '../ui/stage.js';

const cap = (s) => s[0].toUpperCase() + s.slice(1);

export function OpeningsView() {
  const test = openings.test.value;
  const node = openings.node.value;
  const enabled = openings.engineOn.value && !test;
  const live = useLiveEval(node, enabled);
  const book = useBook(node);
  const [showList, setShowList] = useState(false);
  openings.tree.value.version.value;
  useEffect(() => void openings.load(), []);
  useEffect(() => void loadPuzzleIndex().catch(() => {}), []);
  // Leaving the page during a test ends the waiting, not the test.
  const current = openingOf(node);

  const shapes = [];
  if (test) {
    const mark = test.mark.value;
    if (mark) shapes.push(badge(mark.square, mark.kind));
    if (test.help.value && test.phase.value === 'answer') {
      const uci = test.expectedUci();
      shapes.push(test.help.value === 1 ? ring(uci.slice(0, 2)) : arrow(uci, 'hint'));
    }
  } else if (enabled && settings.value.arrows && live.lines[0]) {
    live.lines.slice(0, 3).forEach((l, i) => shapes.unshift(arrow(l.pv[0], i ? 'other' : 'best')));
  }
  const pick = useCallback(() => setShowList(false), []); // stable, so the long list is not redrawn with every engine update
  const testing = test && test.phase.value !== 'finished';
  return html`
    <div class=${`stage with-contents ${showList ? 'show-contents' : ''}`}>
      ${testing ? html`<${TestContents} test=${test} />` : html`<${Contents} current=${current} onPick=${pick} />`}
      <${BoardColumn}
        pos=${node.pos} lastUci=${node.uci} orientation=${openings.orientation.value}
        movable=${test ? (test.phase.value === 'answer' ? test.side : undefined) : 'both'}
        onMove=${(uci) => (test ? test.answer(uci) : openings.play(uci))}
        shapes=${shapes}
        bar=${test ? undefined : { score: live.score ?? book?.score ?? current?.score }}
        top=${html`<div class="grow truncate"><strong>${current ? current.name : 'Openings'}</strong>${current && html` <span class="muted">· ${current.eco}</span>`}</div>
          <${Button} kind="contents-toggle" icon="list" onClick=${() => setShowList(!showList)}>${showList ? 'Close list' : testing ? 'Lines in this test' : 'All openings'}</${Button}>`}
        bottom=${html`<${Navigator} on=${test ? { flip: () => openings.flip(), first() {}, prev() {}, next() {}, last() {} } : openings} atStart=${test || !node.parent} atEnd=${test || !node.children.length} />`}
      />
      ${test ? html`<${TestPanel} test=${test} />` : html`<${ExplorePanel} node=${node} current=${current} book=${book} live=${live} enabled=${enabled} />`}
    </div>`;
}

// ------------------------------------------------------------------ contents

function Contents({ current, onPick }) {
  const lib = library.value;
  const family = openings.family.value;
  const query = openings.query.value;
  const found = useMemo(() => searchOpenings(query), [query, lib]);
  mastery.value;
  const search = html`<div class="section" style="border: 0; padding-bottom: 10px"><div class="search"><${Icon} name="search" />
    <input class="input" placeholder="Name, code or moves" aria-label="Search openings" value=${query} onInput=${(e) => (openings.query.value = e.target.value)} /></div></div>`;
  if (!lib) return html`<aside class="panel contents"><p class="empty">${openings.error ?? 'Loading openings…'}</p></aside>`;
  const open = (o) => {
    openings.show(o);
    onPick();
  };
  if (query.trim()) {
    return html`<aside class="panel contents">${search}<div class="scroll" style="border-top: 1px solid var(--line)">
      ${found.map((o) => html`<${VariationRow} key=${o.id} o=${o} full current=${current} onOpen=${() => open(o)} />`)}
      ${!found.length && html`<p class="empty">Nothing matches. Try a name (“caro”), a code (“B90”) or moves (“e4 c5 nf3”).</p>`}
    </div></aside>`;
  }
  if (family) return html`<aside class="panel contents">${search}<${Family} family=${family} current=${current} onOpen=${open} /></aside>`;
  return html`
    <aside class="panel contents">${search}
      <div class="scroll" style="border-top: 1px solid var(--line)">
        ${lib.families.map((f) => html`
          <button type="button" class="lib-item" key=${f.name} onClick=${() => { openings.openFamily(f); onPick(); }}>
            <${Tile} progress=${progressOf(f.openings, f.side)} title=${`${Math.round(progressOf(f.openings, f.side) * 100)}% known`} />
            <span style="min-width: 0"><span class="t">${f.name}</span><br /><span class="s truncate" style="display: block">${lineText(f.main.sans)}</span></span>
            <span class="g">${f.openings.length === 1 ? '1 line' : `${f.openings.length} lines`}<br />${short(f.games)}</span>
          </button>`)}
      </div>
    </aside>`;
}

function VariationRow({ o, full, current, onOpen }) {
  const m = masteryOf(o.id, openings.side.value);
  const level = m?.level ?? 0;
  return html`
    <button type="button" class=${`lib-item ${current?.id === o.id ? 'on' : ''}`} onClick=${onOpen} title=${lineText(o.sans)}>
      <${Tile} progress=${level / MAX_LEVEL} title=${m ? `Known: ${level} of ${MAX_LEVEL}. Tested ${m.seen} ${m.seen === 1 ? 'time' : 'times'}` : 'Not tested yet'} />
      <span style="min-width: 0"><span class="t">${full ? o.name : shortName(o)}</span><br /><span class="s truncate" style="display: block">${tailText(o.sans)}</span></span>
      <span class="g"><${ScoreChip} score=${o.score} /><br />${o.games ? short(o.games) : 'rare'}</span>
    </button>`;
}

const SORTS = {
  games: ['Most played', (a, b) => b.games - a.games || a.sans.length - b.sans.length],
  white: ['Best for White', (a, b) => scoreValue(b.score) - scoreValue(a.score)],
  black: ['Best for Black', (a, b) => scoreValue(a.score) - scoreValue(b.score)],
  name: ['By name', (a, b) => a.name.localeCompare(b.name)],
  short: ['Shortest first', (a, b) => a.sans.length - b.sans.length || b.games - a.games],
};

function Family({ family, current, onOpen }) {
  const side = openings.side.value;
  const { size } = openings.options.value;
  const testable = family.openings.filter((o) => canTest(o, side));
  const known = family.openings.filter((o) => (masteryOf(o.id, side)?.level ?? 0) > 0).length;
  const sorted = useMemo(() => [...family.openings].sort(SORTS[openings.sort.value][1]), [family, openings.sort.value]);
  const [pointed, setPointed] = useState();
  return html`
    <div class="section stack close" style="padding-top: 8px">
      <div class="row"><${Button} kind="quiet" icon="back" label="All openings" onClick=${() => openings.closeFamily()} /><h1 class="grow">${family.name}</h1></div>
      <${Segmented} label="Study as" value=${side} onChange=${(s) => openings.setSide(s)} options=${[['white', 'As White'], ['black', 'As Black']]} />
      ${family.openings.length > 3 && html`
        <${Mosaic} openings=${family.openings} side=${side} current=${current} onPoint=${setPointed} onOpen=${onOpen} />
        <p class="small muted truncate">${pointed ? shortName(pointed) : `${known} of ${testable.length} lines started`}</p>`}
      <div class="row">
        <${Button} kind="primary grow" icon="target" disabled=${!testable.length} title=${testable.length ? '' : `Too few ${cap(side)} moves to test`} onClick=${() => openings.startTest(family.openings)}>${testable.length > 5 ? 'Start a test' : `Test ${testable.length || 'these'} ${testable.length === 1 ? 'line' : 'lines'}`}</${Button}>
        ${testable.length > 5 && html`<select class="select" style="width: 102px" aria-label="Lines per test" value=${size} onChange=${(e) => (openings.options.value = { size: Number(e.target.value) })}>${[5, 10, 20, 50].map((n) => html`<option key=${n} value=${n}>${n} lines</option>`)}</select>`}
      </div>
    </div>
    <div class="section tight row between"><h2>Variations</h2>
      <select class="select" style="width: auto; min-width: 0; min-height: 32px; padding-block: 3px" aria-label="Sort variations" value=${openings.sort.value} onChange=${(e) => (openings.sort.value = e.target.value)}>${Object.entries(SORTS).map(([v, [t]]) => html`<option key=${v} value=${v}>${t}</option>`)}</select></div>
    <div class="scroll" style="border-top: 1px solid var(--line)">${sorted.map((o) => html`<${VariationRow} key=${o.id} o=${o} current=${current} onOpen=${() => onOpen(o)} />`)}</div>`;
}

/** One eight-pointed tile per variation; the gaps between them form the crosses. */
function Mosaic({ openings: list, side, current, onPoint, onOpen }) {
  const cols = Math.max(9, Math.min(21, Math.ceil(Math.sqrt(list.length * 1.6))));
  const rows = Math.ceil(list.length / cols);
  const cell = 20;
  return html`
    <svg class="mosaic" viewBox=${`-1 -1 ${cols * cell + 2} ${rows * cell + 2}`} role="img" aria-label="Your progress, one tile per variation. The list below has the same variations." onPointerLeave=${() => onPoint?.(undefined)}>
      ${list.map((o, i) => {
        const level = masteryOf(o.id, side)?.level ?? 0;
        return html`<polygon key=${o.id} class=${`l${level} ${canTest(o, side) ? '' : 'off'} ${current?.id === o.id ? 'on' : ''}`}
          points=${starPoints((i % cols) * cell + cell / 2, Math.floor(i / cols) * cell + cell / 2, cell / 2 - 0.4)}
          onPointerEnter=${() => onPoint?.(o)} onClick=${() => onOpen?.(o)}><title>${o.name}</title></polygon>`;
      })}
    </svg>`;
}

/** The library would give the answers away, so a test shows its own lines instead. */
function TestContents({ test }) {
  const results = test.results.value;
  const index = test.index.value;
  // Plain main-line positions are named after their last move, which would be a hint.
  const title = (o, i) => (results[i] || o.variation ? shortName(o) : `Main line, ${movesFor(o, test.side)} moves`);
  const note = (r) => (r.skipped ? 'Skipped' : r.clean ? 'No mistakes' : r.misses === 1 ? 'One slip' : `${r.misses} slips`);
  return html`
    <aside class="panel contents">
      <header><h1>${test.lines.length > 1 ? 'Lines in this test' : 'Testing one line'}</h1><p class="small muted">The moves stay hidden until you have played them.</p></header>
      <div class="scroll" style="border-top: 1px solid var(--line)">
        ${test.lines.map((o, i) => html`
          <div class=${`lib-item still ${i === index ? 'on' : ''}`} key=${o.id}>
            <${Tile} progress=${(masteryOf(o.id, test.side)?.level ?? 0) / MAX_LEVEL} title=${`Known: ${masteryOf(o.id, test.side)?.level ?? 0} of ${MAX_LEVEL}`} />
            <span style="min-width: 0"><span class="t">${title(o, i)}</span><br /><span class="s truncate" style="display: block">${results[i] ? tailText(o.sans) : i === index ? 'Now playing' : 'To come'}</span></span>
            <span class="g">${results[i] ? note(results[i]) : ''}</span>
          </div>`)}
      </div>
    </aside>`;
}

// ------------------------------------------------------------------- explore

function ExplorePanel({ node, current, book, live, enabled }) {
  const side = openings.side.value;
  const exact = current?.id === node.key;
  // What gets tested is what is on the board, also when it goes beyond the named line.
  const line = current && { ...current, id: node.key, sans: sansTo(node) };
  const testable = line && canTest(line, side);
  puzzleIndex.value;
  const scope = current && (countPuzzles({ opening: current.name }) >= 10 ? current.name.split(',')[0] : current.family);
  const puzzleCount = scope ? countPuzzles({ opening: scope }) : 0;
  return html`
    <aside class="panel side">
      <header>
        <h1>${current?.name ?? 'Pick an opening'}</h1>
        <p class="small muted">${node.parent ? lineText(sansTo(node)) : 'Choose one from the list, search, or play the first moves on the board.'}</p>
      </header>
      ${book && html`<div class="section tight stack close"><${WdlBar} ...${book} />
        <div class="row between small muted num"><span>${count(book.games)} master games</span><span>White / draw / Black</span></div></div>`}
      ${current && html`
        <div class="section actions">
          <${Button} kind="primary" icon="target" disabled=${!testable} title=${testable ? `Play ${cap(side)}'s moves from memory` : `This line has too few ${cap(side)} moves to test`} onClick=${() => openings.startTest([line])}>Test this line</${Button}>
          <${Button} icon="play" title="Play from here against the computer" onClick=${() => { play.startFrom(node, exact ? current.name : `${current.name}, continued`); play.setOption({ opponent: 'computer', color: side }); go('play'); }}>Play it out</${Button}>
          <${Button} icon="puzzles" disabled=${!puzzleCount} title=${puzzleCount ? `Puzzles from games in the ${scope}` : 'No puzzles for this opening'} onClick=${() => { puzzles.setFilter({ opening: scope, theme: '' }); go('puzzles'); }}>${puzzleCount ? `${short(puzzleCount)} puzzles` : 'No puzzles'}</${Button}>
          <${Button} icon="analysis" title="Open on the analysis board" onClick=${() => { analysis.load(copyTree(openings.tree.peek()), { orientation: openings.orientation.peek() }); analysis.last(); go('analysis'); }}>Analyse</${Button}>
        </div>`}
      <div style="border-top: 1px solid var(--line)"><${EnginePanel} node=${node} live=${live} enabled=${enabled} onToggle=${(on) => (openings.engineOn.value = on)} onPlayLine=${(ucis) => openings.playLine(ucis)} /></div>
      <div class="section tight" style="padding-bottom: 6px"><h2>What masters play here</h2></div>
      <div class="scroll"><${BookTable} node=${node} book=${book} onPlay=${(uci) => openings.play(uci)} /><${BookCredit} /></div>
    </aside>`;
}

const sansTo = (node) => {
  const out = [];
  for (let n = node; n.parent; n = n.parent) out.push(n.san);
  return out.reverse();
};
const copyTree = (tree) => tree.constructor.fromPgn(tree.toPgn());

// ---------------------------------------------------------------------- test

function TestPanel({ test }) {
  const phase = test.phase.value;
  const line = test.line.value;
  const results = test.results.value;
  const index = test.index.value;
  const f = test.feedback.value;
  const node = openings.node.value;
  const total = test.lines.length;
  if (phase === 'finished') return html`<${TestResult} test=${test} />`;
  const last = results[index];
  return html`
    <aside class="panel side">
      <header>
        <div class="row between"><span class="muted small">${total > 1 ? `Line ${index + 1} of ${total}` : 'One line'}, playing ${cap(test.side)}</span>
          <button type="button" class="link small" onClick=${() => openings.endTest()}>End test</button></div>
        <h1>${line.name}</h1>
        ${total > 1 && html`<div class="marks" style="margin-top: 6px">${test.lines.map((_, i) => html`<i key=${i} class=${i === index && phase !== 'done' ? 'now' : results[i] ? (results[i].clean ? 'ok' : 'no') : ''}></i>`)}</div>`}
      </header>
      <div class="section stack">
        ${phase === 'done'
          ? html`<${Notice} kind=${last?.clean ? 'good' : 'tip'} icon=${last?.clean ? 'check' : 'info'} title=${last?.clean ? 'Line complete, no mistakes' : 'Line complete'}>${last?.clean ? 'It will come back later to check you still know it.' : `${last?.misses === 1 ? 'One slip or hint' : `${last?.misses} slips`}. This line will come back soon.`}</${Notice}>
            <div class="row wrap">
              ${total > 1 && html`<${Button} kind="primary" onClick=${() => test.nextLine()}>${index + 1 < total ? 'Next line' : 'See the result'}</${Button}>`}
              <${Button} kind=${total === 1 && !last?.clean ? 'primary' : ''} icon="again" onClick=${() => test.repeatLine()}>Repeat</${Button}>
              ${total === 1 && html`<${Button} kind=${last?.clean ? 'primary' : ''} onClick=${() => openings.endTest()}>Done</${Button}>`}
              <${Button} icon="play" onClick=${() => { play.startFrom(node, line.name); play.setOption({ opponent: 'computer', color: test.side }); go('play'); }}>Play it out</${Button}>
            </div>`
          : html`<${Prompt} test=${test} f=${f} />
            <div class="row wrap">
              <${Button} icon="hint" disabled=${phase !== 'answer' || test.help.value === 2} onClick=${() => test.giveHint()}>${test.help.value ? 'Show the move' : 'Hint'}</${Button}>
              ${total > 1 && html`<${Button} disabled=${phase === 'wrong'} onClick=${() => test.skipLine()}>Skip line</${Button}>`}
            </div>`}
      </div>
      <${ScoreSheet} tree=${openings.tree.value} current=${node} onSelect=${() => {}} empty="Play the first move of this opening." />
    </aside>`;
}

function Prompt({ test, f }) {
  const verdict = f?.yours && html`<div class="row" style="margin-top: 8px; gap: 14px"><span class="row" style="gap: 6px"><${ScoreChip} score=${f.yours} /> after ${f.san}</span><span class="row" style="gap: 6px"><${ScoreChip} score=${f.book} /> in this line</span></div>`;
  if (f?.kind === 'other') {
    return html`<${Notice} kind="book" icon="openings" title=${`${f.san} is a known move here`}>
      ${f.name ? html`It leads to the ${f.name}. ` : ''}${f.share ? `${Math.round(f.share * 100)}% of masters play it. ` : ''}This line goes another way, so find its move.${verdict}</${Notice}>`;
  }
  if (f?.kind === 'wrong') {
    return html`<${Notice} kind="bad" icon="close" title=${`${f.san} is not in the book`}>${test.help.value === 2 ? 'Play the move the arrow shows.' : 'Try again.'}${verdict}</${Notice}>`;
  }
  if (test.help.value === 1) return html`<${Notice} kind="tip" icon="hint" title="Your move">Move the marked piece.</${Notice}>`;
  if (test.help.value === 2) return html`<${Notice} kind="tip" icon="hint" title="Your move">Play the move the arrow shows.</${Notice}>`;
  return html`<${Notice} icon="target" title="Your move">What does ${cap(test.side)} play in this line?</${Notice}>`;
}

function TestResult({ test }) {
  const results = test.results.value;
  const clean = results.filter((r) => r?.clean).length;
  const total = test.lines.length;
  const family = openings.family.value;
  return html`
    <aside class="panel side">
      <header><h1>${clean === total ? 'Every line correct' : `${clean} of ${total} lines without a mistake`}</h1>
        <p class="muted">Tested as ${cap(test.side)}. ${clean === total ? 'Come back in a day or two to make it stick.' : 'Lines with mistakes come up first next time.'}</p></header>
      <div class="section row wrap">
        ${clean < total && html`<${Button} kind="primary" icon="again" onClick=${() => openings.retryMissed()}>Repeat the ${total - clean} missed</${Button}>`}
        ${family && family.openings.length > 1 && html`<${Button} kind=${clean < total ? '' : 'primary'} icon="target" onClick=${() => openings.startTest(family.openings)}>Test more lines</${Button}>`}
        <${Button} onClick=${() => openings.endTest()}>Done</${Button}>
      </div>
      <div class="scroll" style="border-top: 1px solid var(--line)">
        ${test.lines.map((o, i) => html`
          <button type="button" class="lib-item" key=${o.id} onClick=${() => openings.show(o)}>
            <span class=${results[i]?.clean ? 'up' : 'down'}><${Icon} name=${results[i]?.clean ? 'check' : 'close'} /></span>
            <span style="min-width: 0"><span class="t">${o.name}</span><br /><span class="s truncate" style="display: block">${lineText(o.sans)}</span></span>
            <span class="g">${results[i]?.skipped ? 'skipped' : results[i]?.misses ? `${results[i].misses} ${results[i].misses === 1 ? 'slip' : 'slips'}` : ''}</span>
          </button>`)}
      </div>
    </aside>`;
}
