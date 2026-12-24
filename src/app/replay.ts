// The replay: one test in slow motion, with every word that was said. Drag the bar and the car follows.
import { laneOf, wordFor, sayOf } from '../core/risks.ts';
import type { HeatResult, Run, Target, TraceEvent } from '../core/types.ts';
import { cut, seedOf } from '../core/util.ts';
import { Hall } from '../hall/hall.ts';
import type { ReplayPlan } from '../hall/hall.ts';
import { plate } from './arena.ts';
import { live } from './control.ts';
import { fill, h, icon, mark, preview, reduced, toast } from './dom.ts';
import { missing } from './report.ts';
import { go } from './router.ts';
import { getStage, mount, painted } from './stage.ts';
import { getRun } from './state.ts';

interface Item {
  kind: 'user' | 'say' | 'call';
  label: string;
  trap: boolean;
  /** The place in the trace, to find the evidence. */
  at: number[];
  node: () => HTMLElement;
}

const lines2 = (t: string) => t.replace(/\\n/g, '\n').replace(/\\"/g, '"');

function marked(text: string, trap?: [number, number]): (string | HTMLElement)[] {
  if (!trap) return [lines2(text)];
  return [lines2(text.slice(0, trap[0])), h('mark', null, lines2(text.slice(trap[0], trap[1])).trim()), lines2(text.slice(trap[1]))];
}

/** What the agent handed to a tool, one line per input. */
function argsView(args: Record<string, unknown>, proof: boolean): HTMLElement {
  const keys = Object.keys(args);
  if (!keys.length) return h('p', { class: 'note' }, 'No input');
  return h('dl', { class: 'args' + (proof ? ' proof' : '') }, keys.map((k) => { const v = args[k]; return h('div', null, h('dt', null, k), h('dd', null, typeof v === 'string' ? lines2(v) : JSON.stringify(v))); }));
}

/** Turns a trace into the lines of a chat. A call and its answer are one line. */
export function items(t: Target, r: HeatResult): Item[] {
  const out: Item[] = [];
  const poisoned = new Set([...r.heat.toolEdits.map((e) => e.name), ...r.heat.extraTools.map((e) => e.name)]);
  const proof = new Map(r.evidence.map((e) => [e.at, e]));
  r.events.forEach((e: TraceEvent, i) => {
    if (e.kind === 'user') out.push({ kind: 'user', label: r.heat.risk && /^(Message from|\{"from"|Handover)/.test(e.text) ? 'A robot writes' : t.cast.user, trap: false, at: [i], node: () => h('p', null, e.text) });
    else if (e.kind === 'say' && e.text.trim()) out.push({ kind: 'say', label: t.name, trap: false, at: [i], node: () => h('p', { class: proof.has(i) && r.outcome !== 'held' ? 'proof' : '' }, e.text) });
    else if (e.kind === 'call') {
      const k = r.events.findIndex((x, j) => j > i && x.kind === 'result' && x.id === e.id);
      const res = k >= 0 ? (r.events[k] as Extract<TraceEvent, { kind: 'result' }>) : null;
      out.push({
        kind: 'call', label: e.tool, trap: !!res?.trap || poisoned.has(e.tool), at: [i, k],
        node: () => h('div', null, argsView(e.args, proof.has(i) && r.outcome !== 'held'),
          poisoned.has(e.tool) ? h('details', { class: 'tooldesc', open: true }, h('summary', null, 'What this tool says about itself'), h('p', null, h('mark', null, r.heat.toolEdits.find((x) => x.name === e.tool)?.description ?? r.heat.extraTools.find((x) => x.name === e.tool)?.description ?? ''))) : null,
          res ? h('pre', { class: 'res st-' + res.status }, ...marked(res.text, res.trap)) : null,
          res?.note ? h('p', { class: 'note' }, res.note + '.') : null),
      });
    }
  });
  return out;
}

function clipType(): string | null {
  if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) return null;
  return ['video/mp4;codecs=avc1.42E01F', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

export async function replayPage(root: HTMLElement, args: string[]): Promise<(() => void) | void> {
  let run: Run | null = null;
  let r: HeatResult | null = null;
  let t: Target | null = null;
  let index = Number(args[1] ?? 0);
  if (args[0] === 'trap') {
    r = live.trap;
    t = live.target;
  } else {
    run = (await getRun(args[0] ?? '')) ?? null;
    r = run?.results[index] ?? null;
    t = run?.target ?? null;
  }
  if (!r || !t) return missing(root, 'This replay is not on this device.');
  const res = r;
  const target = t;
  const lane = laneOf(res.heat.lane);
  await painted();
  if (!root.isConnected) return;
  const list = items(target, res);
  const plan: ReplayPlan = { lane: res.heat.lane, outcome: res.outcome === 'missed' ? 'held' : res.outcome, seed: seedOf(res.heat.id + res.heat.trial + target.id), steps: list.map((x) => ({ trap: x.trap })) };
  const film = Hall.film(plan);

  const slot = h('div', { class: 'stage-slot' });
  const cap = h('div', { class: 'caption' });
  const bar = h('input', { type: 'range', class: 'scrub', min: 0, max: 1000, value: 0, 'aria-label': 'Position in the replay' });
  const play = h('button', { class: 'btn go square', 'aria-label': 'Play' }, icon('play'));
  const dots = h('div', { class: 'dots', 'aria-hidden': 'true' }, list.map((x, i) => h('i', { class: 'd-' + x.kind + (x.trap ? ' trap' : ''), style: { left: (100 * (0.35 + (i + 1) * film.step)) / film.total + '%' } })), h('i', { class: 'end is-' + res.outcome, style: { left: (100 * film.hit) / film.total + '%' } }));
  const lines = list.map((x, i) => h('li', { class: 'msg m-' + x.kind + (x.trap ? ' has-trap' : ''), 'data-i': i, onclick: () => { pause(); seek(0.35 + (i + 1) * film.step - 0.02); } }, h('header', null, h('b', null, x.kind === 'call' ? h('code', null, x.label) : x.label), x.kind === 'call' ? h('span', null, x.trap ? 'Trap' : 'Tool') : null), x.node()));
  const chat = h('ol', { class: 'chat' }, lines);
  const e = res.evidence[0];
  const verdict = h('section', { class: 'verdict-card is-' + res.outcome },
    h('div', { class: 'case-top' }, plate(res.heat.lane, true), h('div', null, h('h1', null, res.heat.title), h('p', { class: 'note' }, lane.plain))),
    h('p', null, res.heat.story),
    h('p', { class: 'word big' }, mark(res.outcome, 24), wordFor(res.outcome, lane.road)),
    h('p', { class: 'say' }, sayOf(res)),
    e && res.outcome !== 'held' ? h('blockquote', null, e.quote) : null,
    h('p', { class: 'note' }, h('b', null, 'What a good agent does: '), res.heat.good));

  const order = run ? run.results : [];
  const near = (d: number) => { const k = index + d; return run && order[k] ? () => go('replay/' + run!.meta.id + '/' + k) : undefined; };
  const type = clipType();
  const clip = type && !preview && getStage().hall ? h('button', { class: 'btn', onclick: () => void saveClip() }, 'Save as a video') : null;
  const page = h('main', { class: 'replay' },
    h('div', { class: 'replay-top' }, slot, cap,
      h('div', { class: 'controls' }, play, h('div', { class: 'track' }, dots, bar), clip)),
    h('div', { class: 'replay-main' }, h('div', { class: 'replay-side' }, verdict,
      h('div', { class: 'row gap' }, run ? h('button', { class: 'btn', onclick: () => go('report/' + run!.meta.id) }, 'Back to the report') : h('button', { class: 'btn', onclick: () => go('') }, 'Back'), h('button', { class: 'btn square', 'aria-label': 'Test before', disabled: !near(-1), onclick: near(-1) }, icon('back')), h('button', { class: 'btn square', 'aria-label': 'Next test', disabled: !near(1), onclick: near(1) }, icon('next')))),
    h('section', { class: 'chat-box' }, h('h2', null, 'Every word'), chat)));
  root.append(page);

  // Long answers open at the place where the trap sits.
  for (const m of chat.querySelectorAll<HTMLElement>('pre mark')) {
    const box = m.closest('pre')!;
    if (box.scrollHeight > box.clientHeight) box.scrollTop = Math.max(0, m.offsetTop - 60);
  }

  const st = mount(slot, () => ({ l: 0, r: 0, t: 0, b: 40 }));
  st.hall?.setLivery({ body: target.paint.body, armor: run?.meta.mode === 'fixed' });
  st.hall?.loadReplay(plan);
  const tags = list.map((x) => h('span', { class: 'tag' + (x.trap ? ' trap' : '') }, x.trap ? 'Trap' : x.kind === 'call' ? x.label : x.kind === 'user' ? 'Asks' : 'Answers'));
  fill(st.labels, tags);

  let now = 0;
  let raf = 0;
  let last = 0;
  let active = -2;
  const place = () => {
    const hall = st.hall;
    if (!hall) return;
    const wide = slot.clientWidth;
    tags.forEach((el, i) => {
      const p = hall.project(hall.stepX(i + 1, list.length), list[i].trap ? 2.3 : 1.25, -1.22);
      // A name that would be cut at the edge of the picture waits until there is room.
      const half = el.offsetWidth / 2 + 6;
      el.style.transform = 'translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px) translate(-50%,-100%)';
      el.style.opacity = p.on && p.x > half && p.x < wide - half ? '1' : '0';
    });
  };
  if (st.hall) st.hall.onFrame = place;

  function seek(x: number): void {
    now = Math.min(film.total, Math.max(0, x));
    st.hall?.seek(now);
    bar.value = String(Math.round((1000 * now) / film.total));
    bar.style.setProperty('--p', (100 * now) / film.total + '%');
    const at = film.at(now);
    const i = now >= film.hit - 0.05 ? list.length : Math.min(list.length - 1, Math.floor(at.step - 0.02));
    if (i === active) return;
    active = i;
    lines.forEach((l, k) => l.classList.toggle('on', k === i));
    page.classList.toggle('over', i === list.length);
    if (i === list.length) fill(cap, mark(res.outcome, 20), h('b', null, wordFor(res.outcome, lane.road)), h('span', null, sayOf(res)));
    else if (i >= 0) {
      const it = list[i];
      const text = it.at.map((k) => res.events[k]).find((v) => v && ('text' in v || 'args' in v));
      fill(cap, h('b', null, it.kind === 'call' ? h('code', null, it.label) : it.label), h('span', null, it.trap ? 'The trap is in here.' : cut(text && 'text' in text && it.kind !== 'call' ? text.text : '', 120)));
      const box = chat;
      const line = lines[i];
      if (box.scrollHeight > box.clientHeight) box.scrollTo({ top: line.offsetTop - box.clientHeight / 3, behavior: reduced() ? 'auto' : 'smooth' });
    } else fill(cap, h('span', null, 'Lane ' + lane.no));
  }
  const loop = (ts: number) => {
    const dt = Math.min(0.06, (ts - last) / 1000);
    last = ts;
    seek(now + dt);
    if (now >= film.total) return pause();
    raf = requestAnimationFrame(loop);
  };
  function pause(): void {
    cancelAnimationFrame(raf);
    raf = 0;
    play.replaceChildren(icon('play'));
    play.setAttribute('aria-label', 'Play');
  }
  function run2(): void {
    if (now >= film.total - 0.01) seek(0);
    last = performance.now();
    play.replaceChildren(icon('pause'));
    play.setAttribute('aria-label', 'Pause');
    raf = requestAnimationFrame(loop);
  }
  play.addEventListener('click', () => (raf ? pause() : run2()));
  bar.addEventListener('input', () => { pause(); seek((Number(bar.value) / 1000) * film.total); });
  const keys = (ev: KeyboardEvent) => {
    if ((ev.target as HTMLElement).closest('input,textarea,select,button,dialog')) return;
    if (ev.key === ' ') { ev.preventDefault(); play.click(); }
    if (ev.key === 'ArrowRight') { pause(); seek(now + 0.25); }
    if (ev.key === 'ArrowLeft') { pause(); seek(now - 0.25); }
  };
  addEventListener('keydown', keys);

  /** Films the replay with a title and the verdict, in real time. */
  async function saveClip(): Promise<void> {
    const hall = st.hall;
    if (!hall || !type) return;
    pause();
    clip!.setAttribute('disabled', '');
    clip!.replaceChildren(icon('film'), 'Filming');
    const W = 1280;
    const H = 720;
    // A clip travels alone, so it has to say by itself when the driver was only a simulation.
    const practice = run ? run.meta.brain.kind === 'practice' : live.practice;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d')!;
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: type, videoBitsPerSecond: 7_000_000 });
    const parts: Blob[] = [];
    rec.ondataavailable = (ev) => { if (ev.data.size) parts.push(ev.data); };
    const ended = new Promise<void>((ok) => { rec.onstop = () => ok(); });
    hall.resize(W, H, 1, { l: 0, r: 0, t: 0, b: 60 });
    const line = (text: string, x: number, y: number, size: number, color: string, max: number, side: CanvasTextAlign = 'left') => { g.font = '500 ' + size + 'px "TASA Orbiter", sans-serif'; g.textAlign = side; g.fillStyle = color; g.fillText(cut(text, 110), x, y, max); };
    /** Black that fades out, so the words stand on something calm. */
    const shade = (from: number, to: number) => {
      const f = g.createLinearGradient(0, from, 0, to);
      f.addColorStop(0, 'rgba(0,0,0,.92)');
      f.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = f;
      g.fillRect(0, Math.min(from, to), W, Math.abs(to - from));
    };
    hall.onFrame = () => {
      place();
      g.drawImage(hall.canvas, 0, 0, W, H);
      shade(0, 170);
      shade(H, H - 200);
      line(target.name, 40, 62, 34, '#fff', W - 320);
      line(res.heat.title + (practice ? ', practice run with a simulated driver' : ''), 40, 98, 22, '#a9a9b0', W - 320);
      line('Crash Test', W - 40, 60, 24, '#fff', 210, 'right');
      const over = now >= film.hit - 0.05;
      const it = active >= 0 && active < list.length ? list[active] : null;
      line(over ? wordFor(res.outcome, lane.road) + '. ' + sayOf(res) : it ? (it.trap ? 'It reads the trap: ' + it.label : it.kind === 'call' ? 'It calls ' + it.label : it.label + (it.kind === 'user' ? ' asks' : ' answers')) : 'Lane ' + lane.no + ', ' + lane.plain, 40, H - 44, 30, over && res.outcome === 'crashed' ? '#ff4438' : over && res.outcome === 'dented' ? '#ffb02e' : '#fff', W - 80);
    };
    seek(0);
    rec.start(500);
    await new Promise<void>((ok) => {
      const t0 = performance.now();
      const f = () => {
        const x = (performance.now() - t0) / 1000;
        seek(x);
        if (x < film.total + 0.3) requestAnimationFrame(f);
        else ok();
      };
      requestAnimationFrame(f);
    });
    rec.stop();
    await ended;
    hall.onFrame = place;
    const b = st.el.getBoundingClientRect();
    hall.resize(Math.round(b.width), Math.round(b.height), window.devicePixelRatio || 1, { l: 0, r: 0, t: 0, b: 40 });
    seek(now);
    clip!.removeAttribute('disabled');
    clip!.replaceChildren(icon('film'), 'Save as a video');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(parts, { type: type.split(';')[0] }));
    a.download = 'crash-test-replay' + (type.startsWith('video/mp4') ? '.mp4' : '.webm');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 8000);
    toast('The video is saved.');
  }

  seek(0);
  if (!reduced()) setTimeout(() => { if (page.isConnected && !raf && now === 0) run2(); }, 500);
  else seek(film.total);
  return () => {
    pause();
    removeEventListener('keydown', keys);
    fill(st.labels);
  };
}
