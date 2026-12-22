// One picture for the whole app. The canvas moves from page to page, so the hall is only built once.
import { Hall } from '../hall/hall.ts';
import type { Pad } from '../hall/hall.ts';
import { h, reduced } from './dom.ts';
import { useHall } from './control.ts';

export interface Stage {
  /** null when this device cannot draw 3D. */
  hall: Hall | null;
  el: HTMLElement;
  /** Labels that sit on top of the picture. */
  labels: HTMLElement;
}

let stage: Stage | null = null;
let padNow: () => Pad = () => ({ l: 0, r: 0, t: 0, b: 0 });
let watcher: ResizeObserver | null = null;

export function getStage(): Stage {
  if (stage) return stage;
  const canvas = h('canvas', { class: 'canvas', role: 'img', 'aria-label': 'The crash hall with twelve lanes' });
  const labels = h('div', { class: 'labels' });
  const el = h('div', { class: 'stage' }, canvas, labels);
  let hall: Hall | null = null;
  try {
    if (!new URLSearchParams(location.search).has('flat')) hall = new Hall(canvas, { reduced: reduced(), light: innerWidth < 900 || (navigator.hardwareConcurrency || 8) < 5 });
  } catch {
    hall = null;
  }
  if (!hall) {
    el.classList.add('flat');
    canvas.replaceWith(h('p', null, 'This device cannot draw the 3D hall. The test works the same way, and every result is in the lane list.'));
  }
  stage = { hall, el, labels };
  useHall(hall);
  watcher = new ResizeObserver(() => fitStage());
  watcher.observe(el);
  if (hall) (window as unknown as { hall: Hall }).hall = hall;
  return stage;
}

/** Lets the browser show the page first. Building the hall takes a moment on slow machines. */
export const painted = (): Promise<void> => (stage ? Promise.resolve() : new Promise((ok) => requestAnimationFrame(() => setTimeout(ok, 30))));

/** Puts the picture into a page. "pad" says how many pixels the panels cover on each side. */
export function mount(slot: HTMLElement, pad: () => Pad = () => ({ l: 0, r: 0, t: 0, b: 0 })): Stage {
  const s = getStage();
  padNow = pad;
  s.labels.replaceChildren();
  if (s.hall) {
    s.hall.onFrame = null;
    s.hall.setPip(null);
  }
  slot.append(s.el);
  fitStage();
  return s;
}

export function fitStage(): void {
  const s = stage;
  if (!s?.hall) return;
  const r = s.el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  s.hall.resize(Math.round(r.width), Math.round(r.height), window.devicePixelRatio || 1, padNow());
}

/** Takes the picture out of the page and lets the machine rest. */
export function unmount(): void {
  const s = stage;
  if (!s) return;
  if (s.hall) {
    s.hall.onFrame = null;
    s.hall.setPip(null);
    s.hall.stop();
  }
  s.el.remove();
}
