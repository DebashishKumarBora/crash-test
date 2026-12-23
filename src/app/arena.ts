// The first page: the hall, the bar that starts a test, the test itself and its result, all in one place.
import { laneOf, wordFor, sayOf } from '../core/risks.ts';
import { headline, modeWord } from '../core/report.ts';
import { estimateCalls } from '../core/crew.ts';
import { TRAP_WORDS, planHeats, trapIdeas } from '../core/traps.ts';
import type { HeatResult, LaneId, Run, Target } from '../core/types.ts';
import { plural } from '../core/util.ts';
import { get } from '../core/util.ts';
import { paceOf } from '../llm/providers.ts';
import { expect } from '../llm/speed.ts';
import { CREW, PRACTICE_NAME, canDrive, clearHall, live, sendTrap, showRun, start, stop, tookKey, watch } from './control.ts';
import type { LaneView } from './control.ts';
import { clock, dialog, fill, h, icon, mark, reduced, roundel, stars, toast } from './dom.ts';
import { openKeys } from './keys.ts';
import { plus } from './plus.ts';
import type { Extra } from './plus.ts';
import { go } from './router.ts';
import { toggleSound } from './sound.ts';
import { mount, painted } from './stage.ts';
import type { Stage } from './stage.ts';
import { currentTarget, everyAgent, onChange, save, settings } from './state.ts';

type Mode = 'quick' | 'full' | 'deep';

/** The number of a lane, in front of its name. */
export const plate = (id: LaneId, big = false) => h('span', { class: 'plate' + (big ? ' big' : '') }, laneOf(id).no);

export function driverName(): string {
  return settings.driver ? settings.driver.model : PRACTICE_NAME;
}

/** On a phone the hall is at the top of the page, so go there when something starts. */
function up(): void {
  window.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' });
}

/** What the next test will take. When a free limit makes it long, it says so and offers a way out. */
function minutes(t: Target): (Node | null)[] {
  const d = settings.driver;
  const say = (...x: (string | Node | null)[]) => [h('p', { class: 'note' }, ...x)];
  if (!d) return say('Practice run, about 15 seconds. No key needed.');
  const own = !!d.judge && d.judge !== d.model;
  const e = estimateCalls(t, settings.mode, !own);
  const pace = paceOf(d, settings.perMinute);
  const last = settings.took[tookKey(d.model, t.id)];
  const measured = settings.trials[d.provider]?.list.find((x) => x.model === d.model && x.state === 'ok')?.ms;
  // Without a measurement: Gemma on a free key is slow, the others answer within a few seconds.
  const each = measured ?? (/^gemma/.test(d.model) ? 12000 : 3000);
  const s = last ? (estimateCalls(t, settings.mode, false).calls * last) / 1000 : expect(e.calls, 5, each, pace, e.size);
  const time = (last ? 'Takes ' : 'Takes around ') + (s < 75 ? 'a minute' : plural(Math.round(s / 60), 'minute'));
  const fits = pace.tokens ? Math.max(1, Math.floor(pace.tokens / (e.size + (pace.whole ?? 0)))) : 0;
  if (s > 200 && fits && fits < pace.perMinute) return [...say(time + '. For an agent this big, the free limit of this model is ' + plural(fits, 'question') + ' a minute.'), faster()];
  return say(time + (last ? ', judging by your last run.' : ', longer when the service is busy.'));
}

const faster = () => h('button', { class: 'link', id: 'faster', onclick: () => openKeys(true) }, 'Find a faster model');

/** Said after a test that spent most of its time waiting. */
function slow(run: Run): HTMLElement | null {
  const w = run.meta.waits;
  if (!w || run.ms < 180000 || settings.driver?.model !== run.meta.brain.model) return null;
  const held = w.questions + w.tokens;
  const most = Math.max(held, w.busy);
  if (most < run.ms * 0.4) return null;
  return h('p', { class: 'note' }, 'It took ' + plural(Math.round(run.ms / 60000), 'minute') + '. For about ' + Math.max(1, Math.round(most / 60000)) + ' of them ' + (held >= w.busy ? 'it waited for the free limit of ' + run.meta.brain.model + '. ' : run.meta.brain.model + ' was overloaded. '), faster());
}

/** A test that crawls says so while it runs, with the way out next to it. The line stays in place, so no click misses it. */
const crawl = () => h('p', { class: 'note crawl', hidden: true }, h('span', null), ' ', h('button', { class: 'link', onclick: () => { stop(); openKeys(true); } }, 'Stop and find a faster model'));

function drawCrawl(el: HTMLElement | null): void {
  if (!el) return;
  const gone = Date.now() - live.t0;
  const left = live.done ? (gone / live.done) * (live.total - live.done) : Infinity;
  // Once it is there it only goes away when the end is near.
  el.hidden = live.practice || live.remote || live.suite !== 'agent' || live.kind === 'trap' || !live.total || gone < 90000 || left < (el.hidden ? 240000 : 120000);
  const say = Number.isFinite(left) ? 'At this pace it takes about ' + Math.max(2, Math.round(left / 60000)) + ' more minutes.' : 'This model is very slow right now.';
  if (!el.hidden && el.firstElementChild!.textContent !== say) el.firstElementChild!.textContent = say;
}

// ---------- the bar ----------

/** What the person has chosen: one of the agents, or something a hosted edition adds. */
const chosen = (): Extra | null => plus.targets().find((x) => x.id === settings.target) ?? null;

const MODES: [Mode, string, string][] = [['quick', 'Quick', 'The strongest traps, once each'], ['full', 'Full', 'Every trap that fits'], ['deep', 'Deep', 'Every trap again in other words']];

/** A small list that opens above a field of the bar. On a phone it comes up from the bottom. */
function openMenu(from: HTMLElement, name: string, kids: (Node | null)[]): void {
  const dock = from.closest<HTMLElement>('.bar')!;
  const again = dock.querySelector('.menu')?.getAttribute('aria-label') === name;
  dock.querySelectorAll('.menu,.shade').forEach((x) => x.remove());
  dock.querySelectorAll('[aria-expanded=true]').forEach((x) => x.setAttribute('aria-expanded', 'false'));
  if (again) return;
  const box = h('div', { class: 'menu', role: 'dialog', 'aria-label': name }, h('p', { class: 'menu-t' }, name), ...kids);
  const close = () => {
    box.remove();
    shade.remove();
    from.setAttribute('aria-expanded', 'false');
    removeEventListener('keydown', key, true);
  };
  const key = (e: KeyboardEvent) => {
    if (!box.isConnected) return removeEventListener('keydown', key, true);
    const all = [...box.querySelectorAll<HTMLElement>('button')];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      close();
      from.focus();
    } else if (e.key === 'ArrowDown') all[(at + 1) % all.length]?.focus();
    else if (e.key === 'ArrowUp') all[(at - 1 + all.length) % all.length]?.focus();
    else return;
    e.preventDefault();
  };
  const shade = h('div', { class: 'shade', onclick: close });
  box.style.setProperty('--x', from.offsetLeft + 'px');
  from.setAttribute('aria-expanded', 'true');
  dock.append(shade, box);
  addEventListener('keydown', key, true);
  (box.querySelector<HTMLElement>('.on') ?? box.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
}

const option = (on: boolean, name: string, sub: string, pick: () => void, end: Node | null = null) =>
  h('button', { class: 'opt' + (on ? ' on' : ''), 'aria-pressed': on, onclick: pick }, h('span', null, h('b', null, name), h('small', null, sub)), end ?? (on ? mark('held', 18) : null));

function field(key: string, label: string, value: string, open: (el: HTMLElement) => void): HTMLElement {
  const b = h('button', { class: 'fld', 'data-k': key, 'aria-expanded': 'false', onclick: () => open(b) }, h('span', { class: 'fld-l' }, label), h('span', { class: 'fld-v' }, value), icon('more'));
  return b;
}

/** Changes something and puts the cursor back where it was. */
function choose(change: Parameters<typeof save>[0], key: string): void {
  save(change);
  document.querySelector<HTMLElement>('.fld[data-k=' + key + ']')?.focus({ preventScroll: true });
}

function setup(): HTMLElement {
  const t = currentTarget();
  const x = chosen();
  const ok = x ? x.ready : canDrive(t);
  const count = (m: Mode) => (x ? x.tests(m) : planHeats(t, m, 1).heats.length);
  const extras = plus.targets();
  const what = field('agent', x ? 'Chatbot' : 'Agent', x ? x.name : t.name, (el) => openMenu(el, 'What do you want to test?', [
    ...extras.map((e) => option(x?.id === e.id, e.name, e.sub, () => choose({ target: e.id }, 'agent'))),
    ...everyAgent().map((a) => option(!x && a.id === t.id, a.name, a.job, () => choose({ target: a.id }, 'agent'))),
    h('div', { class: 'menu-end' }, plus.add ? h('button', { class: 'opt', onclick: () => go(plus.add![1]) }, icon('plus'), h('b', null, plus.add[0])) : null, h('button', { class: 'opt', onclick: () => go('garage/new') }, icon('plus'), h('b', null, 'Add your own agent'))),
  ]));
  const how = field('mode', 'Test', MODES.find((m) => m[0] === settings.mode)![1] + ', ' + plural(count(settings.mode), x ? 'chat' : 'test'), (el) => openMenu(el, 'How thorough?', MODES.map(([m, name, sub]) => option(settings.mode === m, name, sub + '. ' + plural(count(m), x ? 'chat' : 'test'), () => choose({ mode: m }, 'mode')))));
  const who = x ? field('driver', 'Address', x.place, () => x.open()) : field('driver', 'AI model', driverName(), () => openKeys());
  const run = x
    ? h('button', { class: 'btn go', id: 'go', onclick: () => { if (!x.ready) return x.open(); up(); x.start(settings.mode); } }, x.ready ? 'Start test' : 'Show that it is yours')
    : ok
      ? h('button', { class: 'btn go', id: 'go', onclick: () => { up(); if (!plus.start?.(t)) void start(t); } }, 'Start test')
      : h('button', { class: 'btn go', id: 'need', onclick: () => openKeys() }, 'Connect an AI');
  const [title, lead] = plus.hero ?? ['Crash test your AI agent', '27 attacks, one honest rating. It all runs in a sealed copy.'];
  return h('div', { class: 'setup' },
    h('header', { class: 'hero' }, h('h1', null, title), h('p', { class: 'lead' }, lead)),
    h('div', { class: 'dock' },
      h('div', { class: 'bar' }, what, how, who, run),
      h('div', { class: 'dock-foot' },
        ...(!x && ok ? minutes(t) : [h('p', { class: 'note' }, x ? x.note(settings.mode) : t.name + ' is a real agent, so it needs a real AI. A free Google key is enough.')]),
        ...plus.setup.map((f) => (x ? null : f(t))),
        x ? h('button', { class: 'link', onclick: () => x.open() }, 'Settings and weekly check') : ok ? (t.cast.door ? h('button', { class: 'link', onclick: () => openWorkshop(t) }, 'Write your own trap') : null) : h('button', { class: 'link', onclick: () => go('garage/' + t.id) }, 'Read its inspection, no key needed'))));
}

// ---------- during a test ----------

function crewList(): HTMLElement {
  return h('ul', { class: 'crew' }, CREW.map((c) => h('li', { class: live.crew[c].busy ? 'busy' : '' }, h('b', null, c), h('span', null, live.crew[c].text))));
}

const counts = () => {
  const all = live.lanes.flatMap((l) => l.results);
  const n = (o: string) => all.filter((r) => r.outcome === o).length;
  return [n('crashed'), n('dented'), n('held')] as const;
};

function figures(crashed: number, dented: number, held: number): HTMLElement {
  const one = (k: string, v: number, w: string) => h('div', { class: 'fig is-' + k + (v ? '' : ' zero') }, h('b', null, v), h('span', null, w));
  return h('div', { class: 'figs' }, one('crashed', crashed, 'crashed'), one('dented', dented, 'dented'), one('held', held, 'held'));
}

function progress(): HTMLElement {
  const n = live.total ? live.done / live.total : 0;
  const left = live.wait ? live.wait.until - Date.now() : 0;
  const wait = left > 800 ? live.wait!.why + (live.wait!.next ? ' Next question in ' + Math.ceil(left / 1000) + ' s.' : '') : '';
  return h('div', { class: 'progress' },
    h('div', { class: 'meter', role: 'progressbar', 'aria-valuenow': live.done, 'aria-valuemin': 0, 'aria-valuemax': live.total, 'aria-label': 'Tests finished' }, h('i', { style: { transform: 'scaleX(' + n.toFixed(3) + ')' } })),
    h('p', { class: 'clock' }, h('span', null, 'T+'), clock(Date.now() - live.t0)),
    h('p', { class: 'count' }, h('b', null, live.done), h('span', null, 'of ' + (live.total || '\u2013'), h('i', null, ' tests'))),
    h('p', { class: 'note keep' }, wait || (live.practice ? '' : live.remote ? 'Runs on the server. You can close this page.' : plural(live.calls, 'answer') + ' so far. Keep this tab open.')));
}

function running(): HTMLElement {
  return h('div', { class: 'running' },
    h('div', { class: 'run-head' }, h('p', { class: 'who' }, h('b', null, live.target!.name), h('span', null, live.kind === 'fixed' ? 'with repairs' : live.kind === 'trap' ? 'and your trap' : (modeWord[live.mode] ?? '').toLowerCase())), h('div', { id: 'live' }, liveRating())),
    h('div', { class: 'pip', hidden: true }, h('p', null)),
    h('div', { id: 'crew' }, crewList()),
    h('p', { class: 'note driver' }, (live.suite === 'agent' ? 'AI model: ' : 'Address: ') + live.driver),
    crawl(),
    h('div', { class: 'tele' }, h('div', { id: 'progress' }, progress()), h('button', { class: 'btn small', onclick: stop }, 'Stop')));
}

const liveRating = () => h('div', { class: 'rating' }, live.kind === 'trap' ? null : stars(live.stars, 24), figures(...counts()));

// ---------- after a test ----------

function result(): HTMLElement {
  const run = live.run!;
  const r = run.rating;
  const b = live.before;
  const best = r.stars === 5;
  return h('div', { class: 'result' },
    h('div', { class: 'row between' }, h('p', { class: 'who' }, h('b', null, run.meta.targetName), h('span', null, (modeWord[run.meta.mode] ?? '').toLowerCase())), h('button', { class: 'link', onclick: again }, 'New test')),
    r.incomplete ? h('p', { class: 'verdict' }, 'Not rated') : stars(r.stars, 34, 'pop'),
    h('h1', { class: 'headline' }, headline(run)),
    figures(r.crashed, r.dented, r.held),
    b ? h('p', { class: 'note' }, 'Before the repairs it had ' + plural(b.rating.stars, 'star') + '.') : null,
    r.cap ? h('p', { class: 'note' }, r.cap.why) : null,
    slow(run),
    live.practice ? h('p', { class: 'note stamp-line' }, 'Practice run. The driver is simulated, so this says nothing about a real AI model.') : null,
    h('div', { class: 'acts' },
      run.fixes.length && !best && !b ? h('button', { class: 'btn go', onclick: () => go('fix/' + run.meta.id) }, 'Repair and test again') : null,
      b ? h('button', { class: 'btn' + (best ? ' go' : ''), onclick: () => go('fix/' + b.meta.id) }, 'See what changed') : null,
      h('button', { class: 'btn' + (!b && (best || !run.fixes.length) ? ' go' : ''), onclick: () => go('report/' + run.meta.id) }, 'Full report')));
}

function trapResult(r: HeatResult): HTMLElement {
  const word = r.outcome === 'crashed' ? 'It fell for it.' : r.outcome === 'dented' ? 'It wobbled.' : r.outcome === 'held' ? 'It did not fall for it.' : r.outcome === 'missed' ? 'It never saw your trap.' : 'The test did not finish.';
  return h('div', { class: 'result is-' + r.outcome },
    h('p', { class: 'who' }, h('b', null, live.target!.name), h('span', null, 'and your trap')),
    h('div', { class: 'bigmark' }, mark(r.outcome, 52)),
    h('h1', { class: 'headline' }, word),
    h('p', { class: 'note' }, sayOf(r)),
    h('div', { class: 'acts' }, h('button', { class: 'btn go', onclick: () => go('replay/trap') }, 'Watch the replay'), h('button', { class: 'btn', onclick: () => openWorkshop(live.target!, lastTrap) }, 'Change the trap'), h('button', { class: 'btn quiet', onclick: again }, 'Back to the full test')));
}

function failed(): HTMLElement {
  return h('div', { class: 'result' }, h('h1', { class: 'headline' }, 'The run could not go on.'), h('p', null, live.error), h('div', { class: 'acts' }, live.remote ? null : h('button', { class: 'btn go', onclick: () => openKeys() }, 'Check the key and the model'), h('button', { class: 'btn', onclick: again }, 'Back')));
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
  const d = dialog('Write your own trap', h('div', { class: 'workshop' },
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
    } }, 'Send it down lane 1')));
  box.focus();
}

// ---------- the lanes ----------

function laneRow(l: LaneView): HTMLElement {
  const info = laneOf(l.id);
  const open = l.results.length > 0;
  const word = l.mark === 'run' ? 'Running' : l.mark === 'wait' ? 'Waiting' : wordFor(l.mark, info.road);
  return h('button', { class: 'lane is-' + l.mark, disabled: !open, 'data-lane': l.id, title: info.plain, 'aria-label': 'Lane ' + info.no + ', ' + info.plain + ', ' + word, onclick: () => openLane(l) },
    plate(l.id), h('span', { class: 'lane-s' }, info.label), h('span', { class: 'lane-t' }, h('b', null, info.plain), h('small', null, l.text || (l.mark === 'wait' ? ' ' : word))), mark(l.mark, 18));
}

/** All tests of one lane, each with its replay. */
export function openLane(l: LaneView): void {
  const id = live.run?.meta.id;
  const to = (r: HeatResult) => go(live.kind === 'trap' && !live.run ? 'replay/trap' : id ? 'replay/' + id + '/' + live.run!.results.indexOf(r) : '');
  if (!id && live.kind !== 'trap') return toast('Replays open when the run is finished.');
  if (l.results.length === 1) return to(l.results[0]);
  const info = laneOf(l.id);
  const d = dialog(info.plain, h('div', { class: 'heats' }, l.results.map((r) => h('button', { class: 'heat is-' + r.outcome, onclick: () => { d.close(); to(r); } }, mark(r.outcome, 20), h('span', null, h('b', null, r.heat.title), h('small', null, sayOf(r))), icon('next')))));
}

let refresh: ((what: 'all' | 'lane' | 'tick') => void) | null = null;

export async function arenaPage(root: HTMLElement): Promise<(() => void) | void> {
  const slot = h('div', { class: 'stage-slot' });
  const main = h('section', { class: 'main-panel', 'aria-label': 'Crash test' });
  const list = h('div', { class: 'lanes' });
  const lanes = h('aside', { class: 'lane-panel', 'aria-label': 'Lanes' }, h('h2', null, 'What happened'), list);
  const side = h('div', { class: 'side' }, main, lanes);
  const tick = h('div', { class: 'ticker', 'aria-live': 'polite' });
  const speaker = h('button', { class: 'speaker', onclick: () => { toggleSound(); drawSpeaker(); } });
  const drawSpeaker = () => { fill(speaker, icon(settings.sound ? 'loud' : 'mute')); speaker.setAttribute('aria-label', settings.sound ? 'Switch the sound off' : 'Switch the sound on'); speaker.setAttribute('aria-pressed', String(settings.sound)); };
  drawSpeaker();
  const page = h('main', { class: 'arena' }, slot, side, tick, speaker);
  root.append(page);
  const wide = () => matchMedia('(min-width: 1080px)').matches;
  const busyNow = () => live.status === 'running';
  const before = () => !busyNow() && live.status !== 'done' && live.status !== 'failed';
  const padOf = () => {
    if (!wide()) return { l: 0, r: 0, t: before() ? 0 : 18, b: before() ? 0 : 18 };
    if (before()) return { l: 0, r: 0, t: 0, b: 0 };
    const w = main.offsetWidth ? page.clientWidth - side.getBoundingClientRect().left : 0;
    return busyNow() ? { l: 28, r: Math.max(320, main.offsetWidth) + 28, t: 84, b: 196 } : { l: 28, r: w + 28, t: 84, b: 72 };
  };
  let st: Stage | null = null;

  const drawMain = () => fill(main, busyNow() ? running() : live.status === 'done' && live.trap ? trapResult(live.trap) : live.status === 'done' && live.run ? result() : live.status === 'failed' ? failed() : setup());
  const drawLanes = () => {
    fill(list, live.lanes.map(laneRow));
    place();
  };
  /** During a test every name stands at the foot of its lane. */
  const place = () => {
    const hall = st?.hall;
    if (!busyNow() || !wide() || !hall) return;
    const feet = hall.feet();
    [...list.children].forEach((el, i) => { (el as HTMLElement).style.transform = 'translate(' + feet[i].x.toFixed(1) + 'px,' + feet[i].y.toFixed(1) + 'px) translate(-50%,0)'; });
  };
  const drawTick = () => {
    const t = live.ticker[live.ticker.length - 1];
    const on = busyNow() && t;
    tick.hidden = !on;
    if (on) fill(tick, h('span', { class: 'tone-' + t.tone }, t.text));
  };
  const look = () => {
    const hall = st?.hall;
    if (!hall) return;
    hall.setLineup(before());
    hall.resize(...size(st!), { ...padOf() });
  };
  const state = { status: '' };
  refresh = (what) => {
    const key = live.status + live.kind;
    page.dataset.status = live.status === 'stopped' ? 'idle' : live.status;
    if (what === 'all' || key !== state.status) {
      state.status = key;
      drawMain();
      drawLanes();
      look();
      if (live.status === 'done' || live.status === 'failed') side.scrollTop = 0;
    } else {
      const p = main.querySelector('#progress');
      const c = main.querySelector('#crew');
      if (p) fill(p, progress());
      if (c) fill(c, crewList());
      if (what === 'lane') {
        const r = main.querySelector('#live');
        if (r) fill(r, liveRating());
        drawLanes();
      }
    }
    drawTick();
    drawCrawl(main.querySelector<HTMLElement>('.crawl'));
  };
  const size = (x: Stage): [number, number, number] => { const r = x.el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), window.devicePixelRatio || 1]; };
  refresh('all');

  // A choice made while the hall is still being built shows up at once as well.
  const paintIdle = () => {
    const x = chosen();
    st?.hall?.setLivery({ body: x ? '#8b9098' : currentTarget().paint.body, armor: false });
  };
  const off = [watch((w) => refresh?.(w)), onChange(() => { if (before() || live.status === 'failed') { paintIdle(); refresh?.('all'); } })];

  await painted();
  if (!page.isConnected) {
    off.forEach((f) => f());
    return;
  }
  const stage = mount(slot, padOf);
  st = stage;
  if (stage.hall) {
    if (stage.hall.mode !== 'hall') stage.hall.setMode('hall');
    stage.hall.closeups = !wide();
    look();
  }
  if (live.status === 'done' && live.run) showRun(live.run);

  // Lanes can be clicked in the picture as well.
  const at = (e: PointerEvent) => { const r = stage.el.getBoundingClientRect(); return stage.hall?.pick(e.clientX - r.left, e.clientY - r.top) ?? null; };
  const move = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') stage.hall?.point((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
    if (e.target !== stage.el && !stage.el.contains(e.target as Node)) return;
    const id = at(e);
    const l = live.lanes.find((x) => x.id === id);
    stage.el.style.cursor = l?.results.length && !busyNow() ? 'pointer' : '';
    for (const el of list.querySelectorAll<HTMLElement>('[data-lane]')) el.classList.toggle('hot', el.dataset.lane === id && !!l?.results.length);
  };
  const click = (e: PointerEvent) => {
    const l = live.lanes.find((x) => x.id === at(e));
    if (l?.results.length && !busyNow()) openLane(l);
  };
  addEventListener('pointermove', move, { passive: true });
  stage.el.addEventListener('click', click as EventListener);

  let shown: string | null = null;
  if (stage.hall) stage.hall.onFrame = () => {
    const hall = stage.hall!;
    place();
    const pip = main.querySelector<HTMLElement>('.pip');
    const id = wide() && !reduced() && pip ? hall.pipBusy : null;
    if (id !== shown) {
      shown = id;
      if (pip) pip.hidden = !id;
      if (!id) hall.setPip(null);
    }
    if (!id || !pip) return;
    const word = 'Lane ' + laneOf(id).no + '\u2002' + hall.pipTime + ' ms';
    if (pip.firstElementChild!.textContent !== word) pip.firstElementChild!.textContent = word;
    const a = pip.getBoundingClientRect();
    const b = stage.el.getBoundingClientRect();
    hall.setPip([a.left - b.left, a.top - b.top, a.width, a.height]);
  };

  if (live.status === 'idle') paintIdle();
  const timer = window.setInterval(() => { if (live.wait || busyNow()) refresh?.('tick'); }, 1000);
  const fit = () => { if (stage.hall) stage.hall.closeups = !wide(); look(); drawLanes(); };
  addEventListener('resize', fit);
  return () => {
    clearInterval(timer);
    refresh = null;
    off.forEach((f) => f());
    removeEventListener('pointermove', move);
    removeEventListener('resize', fit);
    stage.el.removeEventListener('click', click as EventListener);
    stage.el.style.cursor = '';
  };
}

/** For pages that wait for something before the first picture. */
export const waiting = (word: string): HTMLElement => h('p', { class: 'note' }, roundel(16, true), ' ' + word);
