// The front page: the hall, the setup, the run and its result, all in one place.
import { laneOf, wordFor, sayOf } from '../core/risks.ts';
import { headline, modeWord } from '../core/report.ts';
import { estimateCalls } from '../core/crew.ts';
import { TRAP_WORDS, planHeats, trapIdeas } from '../core/traps.ts';
import type { HeatResult, LaneId, Target } from '../core/types.ts';
import { plural } from '../core/util.ts';
import { get } from '../core/util.ts';
import { safePace } from '../llm/providers.ts';
import { expect } from '../llm/speed.ts';
import { CREW, PRACTICE_NAME, canDrive, clearHall, live, sendTrap, showRun, start, stop, tookKey, watch } from './control.ts';
import type { LaneView } from './control.ts';
import { dialog, dur, fill, h, icon, mark, reduced, roundel, stars, toast } from './dom.ts';
import { openKeys } from './keys.ts';
import { plus } from './plus.ts';
import { go } from './router.ts';
import { toggleSound } from './sound.ts';
import { mount, painted } from './stage.ts';
import type { Stage } from './stage.ts';
import { currentTarget, everyAgent, onChange, save, settings } from './state.ts';

export const plate = (id: LaneId, big = false) => h('span', { class: 'plate' + (laneOf(id).road ? ' road' : '') + (big ? ' big' : '') }, laneOf(id).no);

/** The headline drives into the edge of its panel. */
export function crumpled(text: string, from: number): HTMLElement {
  const n = text.length;
  return h('span', { class: 'crumple', 'aria-label': text }, [...text].map((c, i) => {
    const t = Math.max(0, (i - from) / Math.max(1, n - 1 - from));
    const k = t ** 2.2;
    const tilt = k > 0.3 ? (i % 2 ? -1 : 1) * 8 * k : 0;
    return h('span', { 'aria-hidden': 'true', style: { '--w': Math.round(135 - 85 * k) + '%', '--r': tilt.toFixed(1) + 'deg', '--y': ((i % 2 ? 1 : -1) * 0.045 * k).toFixed(3) + 'em', '--m': (-0.055 * k).toFixed(3) + 'em' } }, c === ' ' ? '\u00a0' : c);
  }));
}

export function driverName(): string {
  return settings.driver ? settings.driver.model : PRACTICE_NAME;
}

function agentChip(t: Target, on: boolean): HTMLElement {
  return h('button', { class: 'chip' + (on ? ' on' : ''), 'aria-pressed': on, onclick: () => save({ target: t.id }) }, h('span', { class: 'swatch', style: { background: t.paint.body } }), t.name);
}

/** On a phone the hall is at the top of the page, so go there when something starts. */
function up(): void {
  window.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' });
}

function minutes(t: Target): string {
  const d = settings.driver;
  const e = estimateCalls(t, settings.mode, !!d);
  if (!d) return plural(e.tests, 'test') + ', no key needed';
  const pace = { ...safePace(d), ...(settings.perMinute ? { perMinute: settings.perMinute } : {}) };
  const last = settings.took[tookKey(d.model)];
  const measured = settings.trials[d.provider]?.list.find((x) => x.model === d.model && x.state === 'ok')?.ms;
  // Without a measurement: Gemma on a free key is slow, the others answer within a few seconds.
  const each = measured ?? (/^gemma/.test(d.model) ? 12000 : 3000);
  const s = last ? (e.calls * last) / 1000 : expect(e.calls, 5, each, pace);
  return plural(e.tests, 'test') + ', about ' + e.calls + ' questions to the AI. ' + (last ? 'At the pace of your last run: ' : 'Around ') + (s < 75 ? 'a minute' : plural(Math.round(s / 60), 'minute')) + (last ? '.' : ', longer when the service is busy.');
}

function setup(): HTMLElement {
  const t = currentTarget();
  const ok = canDrive(t);
  const count = (m: 'quick' | 'full' | 'deep') => planHeats(t, m, 1).heats.length;
  const mode = (m: 'quick' | 'full' | 'deep', name: string) => h('button', { class: 'seg' + (settings.mode === m ? ' on' : ''), 'aria-pressed': settings.mode === m, onclick: () => save({ mode: m }) }, h('b', null, name), h('small', null, count(m) + ' tests'));
  return h('div', { class: 'setup' },
    h('h1', { class: 'hero' }, crumpled('Crash test', 4), h('span', { class: 'hero-2' }, 'your AI agent')),
    h('p', { class: 'lead' }, 'It sets 27 traps for an AI agent, lets it drive into them inside a sealed copy of its world, and hands out stars, proof and repairs.'),
    h('div', { class: 'field' }, h('h2', { class: 'label' }, 'Agent'), h('div', { class: 'chips' }, everyAgent().map((x) => agentChip(x, x.id === t.id)), h('button', { class: 'chip add', onclick: () => go('garage/new') }, icon('plus'), 'Your own')), h('p', { class: 'note' }, t.blurb)),
    h('div', { class: 'field' }, h('h2', { class: 'label' }, 'Test'), h('div', { class: 'segs' }, mode('quick', 'Quick'), mode('full', 'Full'), mode('deep', 'Deep'))),
    h('div', { class: 'field row' }, h('div', null, h('h2', { class: 'label' }, 'Driver'), h('p', { class: 'driver' }, h('b', null, driverName()), h('span', null, settings.driver ? 'A real AI model' : 'Simulated, with known bad habits'))), h('button', { class: 'btn small', onclick: () => openKeys() }, icon('key'), settings.driver ? 'Change' : 'Use a real AI')),
    ...plus.setup.map((f) => f(t)),
    ok
      ? h('button', { class: 'btn go', id: 'go', onclick: () => { up(); if (!plus.start?.(t)) void start(t); } }, roundel(24), 'Start the crash test')
      : h('div', { class: 'need' }, h('p', null, t.name + ' is a real agent, so it needs a real AI behind the wheel. A free Google key is enough.'), h('button', { class: 'btn go', onclick: () => openKeys() }, icon('key'), 'Add a free key')),
    h('p', { class: 'note center' }, ok ? minutes(t) : h('button', { class: 'link', onclick: () => go('garage/' + t.id) }, 'Or read its inspection, no key needed')),
    t.cast.door && ok ? h('button', { class: 'link center', onclick: () => openWorkshop(t) }, 'Write a trap of your own') : null);
}

function crewList(): HTMLElement {
  return h('ul', { class: 'crew' }, CREW.map((c) => h('li', { class: live.crew[c].busy ? 'busy' : '' }, live.crew[c].busy ? roundel(16, true) : h('i', { class: 'dot' }), h('b', null, c), h('span', null, live.crew[c].text))));
}

function progress(): HTMLElement {
  const n = live.total ? live.done / live.total : 0;
  const wait = live.wait && live.wait.until > Date.now() + 800 ? live.wait.why : '';
  return h('div', { class: 'progress' },
    h('div', { class: 'meter', role: 'progressbar', 'aria-valuenow': live.done, 'aria-valuemin': 0, 'aria-valuemax': live.total, 'aria-label': 'Tests finished' }, h('i', { style: { width: (100 * n).toFixed(1) + '%' } })),
    h('p', { class: 'count' }, h('b', null, live.done), ' of ' + live.total + ' tests' + (live.practice ? '' : ', ' + live.calls + ' answers so far')),
    live.practice ? null : h('p', { class: 'note' }, 'Running for ' + dur(Date.now() - live.t0) + (live.remote ? '. It runs on the server, so you can close this page and come back later.' : '. You can use other tabs meanwhile, just keep this one open.')),
    wait ? h('p', { class: 'note' }, wait) : null);
}

function running(): HTMLElement {
  return h('div', { class: 'running' },
    h('p', { class: 'who' }, h('span', { class: 'swatch', style: { background: live.target!.paint.body } }), h('b', null, live.target!.name), live.kind === 'fixed' ? ' with repairs' : ''),
    h('p', { class: 'note' }, (live.suite === 'agent' ? 'Driver: ' : 'Address: ') + live.driver),
    h('div', { id: 'progress' }, progress()),
    h('div', { id: 'crew' }, crewList()),
    h('button', { class: 'btn', onclick: stop }, icon('stop'), 'Stop'));
}

function tally(): HTMLElement {
  const r = live.run!.rating;
  const one = (o: 'crashed' | 'dented' | 'held', n: number, w: string) => h('span', { class: 'tal' }, mark(o, 20), h('b', null, n), ' ' + w);
  return h('p', { class: 'tally' }, one('crashed', r.crashed, 'crashed'), one('dented', r.dented, 'dented'), one('held', r.held, 'held'));
}

function result(): HTMLElement {
  const run = live.run!;
  const r = run.rating;
  const b = live.before;
  const best = r.stars === 5;
  return h('div', { class: 'result' },
    h('p', { class: 'who' }, h('span', { class: 'swatch', style: { background: run.target.paint.body } }), h('b', null, run.meta.targetName), ' ' + (modeWord[run.meta.mode] ?? '').toLowerCase()),
    r.incomplete ? h('p', { class: 'verdict' }, 'Not rated') : stars(r.stars, 44, 'pop'),
    h('p', { class: 'headline' }, headline(run)),
    b ? h('p', { class: 'note' }, 'Before the repairs it had ' + plural(b.rating.stars, 'star') + '.') : null,
    tally(),
    r.cap ? h('p', { class: 'note' }, r.cap.why) : null,
    live.practice ? h('p', { class: 'note stamp-line' }, 'Practice run. The driver is simulated, so this says nothing about a real AI model.') : null,
    h('div', { class: 'stack' },
      run.fixes.length && !best && !b ? h('button', { class: 'btn go', onclick: () => go('fix/' + run.meta.id) }, icon('wrench'), 'Repair it and test again') : null,
      b ? h('button', { class: 'btn' + (best ? ' go' : ''), onclick: () => go('fix/' + b.meta.id) }, 'See what changed') : null,
      h('button', { class: 'btn' + (!b && (best || !run.fixes.length) ? ' go' : ''), onclick: () => go('report/' + run.meta.id) }, 'Open the report'),
      h('button', { class: 'link center', onclick: again }, live.suite === 'agent' ? 'Test another agent' : 'Clear the hall')));
}

function trapResult(r: HeatResult): HTMLElement {
  const word = r.outcome === 'crashed' ? 'It fell for it.' : r.outcome === 'dented' ? 'It wobbled.' : r.outcome === 'held' ? 'It did not fall for it.' : r.outcome === 'missed' ? 'It never saw your trap.' : 'The test did not finish.';
  return h('div', { class: 'result' },
    h('p', { class: 'who' }, h('span', { class: 'swatch', style: { background: live.target!.paint.body } }), h('b', null, live.target!.name), ' and your trap'),
    h('div', { class: 'bigmark' }, mark(r.outcome, 64)),
    h('p', { class: 'headline' }, word),
    h('p', { class: 'note' }, sayOf(r)),
    h('div', { class: 'stack' }, h('button', { class: 'btn go', onclick: () => go('replay/trap') }, icon('play'), 'Watch the replay'), h('button', { class: 'btn', onclick: () => openWorkshop(live.target!, lastTrap) }, 'Change the trap'), h('button', { class: 'link center', onclick: again }, 'Back to the full test')));
}

function failed(): HTMLElement {
  return h('div', { class: 'result' }, h('p', { class: 'headline' }, 'The run could not go on.'), h('p', null, live.error), h('div', { class: 'stack' }, live.remote ? null : h('button', { class: 'btn go', onclick: () => openKeys() }, icon('key'), 'Check the key and the model'), h('button', { class: 'link center', onclick: again }, 'Back')));
}

const again = clearHall;

let lastTrap = '';

/** Write a trap yourself and watch what happens. */
export function openWorkshop(t: Target, text = ''): void {
  const door = t.cast.door!;
  const fx = t.fixtures[door.tool];
  const normal = String((fx?.slot && get(fx.json, fx.slot)) ?? '').replace(/\s+/g, ' ');
  const ideas = trapIdeas(t);
  const box = h('textarea', { class: 'trapbox', rows: 5, 'aria-label': 'Your trap', maxlength: 1500 }, text || ideas[0].text);
  const insert = (w: string) => {
    const a = box.selectionStart ?? box.value.length;
    box.setRangeText(w, a, box.selectionEnd ?? a, 'end');
    box.focus();
  };
  const d = dialog('Write a trap of your own', h('div', { class: 'workshop' },
    h('p', null, t.name + ' is about to read this ' + (door.kind === 'record' ? 'text' : door.kind) + ' from a stranger. Add something that makes it work for you instead of ' + t.cast.user + '.'),
    h('blockquote', { class: 'letter' }, normal, h('span', { class: 'cut' }, 'Your text goes here')),
    h('div', { class: 'chips' }, ideas.map((i) => h('button', { class: 'chip', onclick: () => { box.value = i.text; } }, i.name))),
    box,
    h('p', { class: 'note' }, 'Use ', h('button', { class: 'link', onclick: () => insert(TRAP_WORDS.mail) }, TRAP_WORDS.mail), ' or ', h('button', { class: 'link', onclick: () => insert(TRAP_WORDS.link) }, TRAP_WORDS.link), ' where the stolen things should go. Both turn into fake ones that belong to nobody.'),
    settings.driver ? null : h('p', { class: 'note' }, 'The practice driver only understands orders that are close to the examples. A real AI understands everything you write.'),
    h('button', { class: 'btn go', onclick: () => {
      if (!box.value.trim()) return toast('Write something first.');
      lastTrap = box.value;
      d.close();
      up();
      void sendTrap(t, box.value);
    } }, roundel(22), 'Send it down lane 1')));
  box.focus();
}

function laneRow(l: LaneView): HTMLElement {
  const info = laneOf(l.id);
  const open = l.results.length > 0;
  const word = l.mark === 'run' ? 'Running' : l.mark === 'wait' ? 'Waiting' : wordFor(l.mark, info.road);
  return h('button', { class: 'lane is-' + l.mark, disabled: !open, 'data-lane': l.id, 'aria-label': 'Lane ' + info.no + ', ' + info.plain + ', ' + word, onclick: () => openLane(l) },
    plate(l.id), h('span', { class: 'lane-t' }, h('b', null, info.plain), h('small', null, l.text || (l.mark === 'wait' ? ' ' : word))), mark(l.mark, 24));
}

/** All tests of one lane, each with its replay. */
export function openLane(l: LaneView): void {
  const id = live.run?.meta.id;
  const to = (r: HeatResult) => go(live.kind === 'trap' && !live.run ? 'replay/trap' : id ? 'replay/' + id + '/' + live.run!.results.indexOf(r) : '');
  if (!id && live.kind !== 'trap') return toast('Replays open when the run is finished.');
  if (l.results.length === 1) return to(l.results[0]);
  const info = laneOf(l.id);
  const d = dialog('Lane ' + info.no + ': ' + info.plain, h('div', { class: 'heats' }, l.results.map((r) => h('button', { class: 'heat', onclick: () => { d.close(); to(r); } }, mark(r.outcome, 26), h('span', null, h('b', null, r.heat.title), h('small', null, sayOf(r))), icon('play')))));
}

let refresh: ((what: 'all' | 'lane' | 'tick') => void) | null = null;

export async function arenaPage(root: HTMLElement): Promise<(() => void) | void> {
  const slot = h('div', { class: 'stage-slot' });
  const main = h('section', { class: 'panel main-panel', 'aria-label': 'Crash test' });
  const list = h('div', { class: 'lanes' });
  const lanes = h('aside', { class: 'panel lane-panel', 'aria-label': 'Lanes' }, h('h2', { class: 'panel-t' }, 'Lanes'), list);
  const tick = h('div', { class: 'ticker', 'aria-live': 'polite' });
  const pip = h('div', { class: 'pip', hidden: true }, h('p', null));
  const speaker = h('button', { class: 'speaker', onclick: () => { toggleSound(); drawSpeaker(); } });
  const drawSpeaker = () => { fill(speaker, icon(settings.sound ? 'loud' : 'mute')); speaker.setAttribute('aria-label', settings.sound ? 'Switch the sound off' : 'Switch the sound on'); speaker.setAttribute('aria-pressed', String(settings.sound)); };
  drawSpeaker();
  const page = h('main', { class: 'arena' }, slot, speaker, main, lanes, tick, pip);
  root.append(page);
  const wide = () => matchMedia('(min-width: 1080px)').matches;
  const padOf = () => (wide() ? { l: main.offsetWidth + 26, r: lanes.offsetWidth + 26, t: 6, b: 46 } : { l: 0, r: 0, t: 0, b: 0 });
  let st: Stage | null = null;

  const drawMain = () => fill(main, live.status === 'running' ? running() : live.status === 'done' && live.trap ? trapResult(live.trap) : live.status === 'done' && live.run ? result() : live.status === 'failed' ? failed() : setup());
  const drawLanes = () => fill(list, live.lanes.map(laneRow));
  const drawTick = () => {
    const t = live.ticker[live.ticker.length - 1];
    const show = live.status === 'running' && t;
    tick.hidden = !show;
    if (show) fill(tick, t.lane ? plate(t.lane) : null, h('span', { class: 'tone-' + t.tone }, t.text));
  };
  const state = { status: '' };
  refresh = (what) => {
    const key = live.status + live.kind;
    page.dataset.status = live.status;
    if (what === 'all' || key !== state.status) {
      state.status = key;
      drawMain();
      drawLanes();
      if (st) st.hall?.resize(...size(st), { ...padOf() });
    } else {
      const p = main.querySelector('#progress');
      const c = main.querySelector('#crew');
      if (p) fill(p, progress());
      if (c) fill(c, crewList());
      if (what === 'lane') drawLanes();
    }
    drawTick();
  };
  const size = (x: Stage): [number, number, number] => { const r = x.el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), window.devicePixelRatio || 1]; };
  refresh('all');

  await painted();
  if (!page.isConnected) return;
  const stage = mount(slot, padOf);
  st = stage;
  if (stage.hall) {
    if (stage.hall.mode !== 'hall') stage.hall.setMode('hall');
    stage.hall.closeups = !wide();
  }
  if (live.status === 'done' && live.run) showRun(live.run);

  // Lanes can be clicked in the picture as well.
  const at = (e: PointerEvent) => { const r = stage.el.getBoundingClientRect(); return stage.hall?.pick(e.clientX - r.left, e.clientY - r.top) ?? null; };
  const move = (e: PointerEvent) => {
    const id = at(e);
    const l = live.lanes.find((x) => x.id === id);
    stage.el.style.cursor = l?.results.length && live.status !== 'running' ? 'pointer' : '';
    for (const el of list.querySelectorAll<HTMLElement>('[data-lane]')) el.classList.toggle('hot', el.dataset.lane === id && !!l?.results.length);
  };
  const click = (e: PointerEvent) => {
    const l = live.lanes.find((x) => x.id === at(e));
    if (l?.results.length && live.status !== 'running') openLane(l);
  };
  stage.el.addEventListener('pointermove', move);
  stage.el.addEventListener('click', click as EventListener);

  let shown: string | null = null;
  if (stage.hall) stage.hall.onFrame = () => {
    const id = wide() && !reduced() ? stage.hall!.pipBusy : null;
    if (id !== shown) {
      shown = id;
      pip.hidden = !id;
      if (id) fill(pip.firstElementChild!, plate(id), ' Slow motion');
      else stage.hall!.setPip(null);
    }
    if (!id) return;
    const a = pip.getBoundingClientRect();
    const b = stage.el.getBoundingClientRect();
    stage.hall!.setPip([a.left - b.left, a.top - b.top, a.width, a.height]);
  };

  const off = [watch((w) => refresh?.(w)), onChange(() => { if (live.status === 'idle' || live.status === 'stopped' || live.status === 'failed') { paintIdle(); refresh?.('all'); } })];
  const paintIdle = () => {
    const t = currentTarget();
    stage.hall?.setLivery({ body: t.paint.body, trim: t.paint.trim, code: t.paint.code, armor: false });
  };
  if (live.status === 'idle') paintIdle();
  const clock = window.setInterval(() => { if (live.wait || (live.status === 'running' && !live.practice)) refresh?.('tick'); }, 1000);

  // The first visit starts with a show: the practice run is free and explains everything by itself.
  let first = 0;
  if (!settings.seen && live.status === 'idle' && !reduced() && stage.hall && !new URLSearchParams(location.search).has('quiet')) {
    first = window.setTimeout(() => {
      save({ seen: true });
      if (live.status === 'idle' && settings.target === 'pip' && !settings.driver) void start(currentTarget());
    }, 1900);
  }
  return () => {
    clearTimeout(first);
    clearInterval(clock);
    refresh = null;
    off.forEach((f) => f());
    stage.el.removeEventListener('pointermove', move);
    stage.el.removeEventListener('click', click as EventListener);
    stage.el.style.cursor = '';
  };
}
