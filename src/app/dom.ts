// A very small way to build pages: h('button', { class: 'go', onclick }, 'Start').
// Text always goes in as text. Nothing from outside is ever parsed as HTML.
import type { Outcome } from '../core/types.ts';

/** The address of the real site, set only in the private preview. There the browser blocks saving files and talking to other sites. */
declare const PREVIEW: string | false;
export const preview: string | false = typeof PREVIEW !== 'undefined' && PREVIEW;
export const PREVIEW_NOTE = 'This works on your published site. The preview is not allowed to do it.';

type Child = Node | string | number | null | undefined | false | Child[];
type Props = Record<string, unknown> | null;

function put(el: Element, kids: Child[]): void {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) put(el, k);
    else el.append(k instanceof Node ? k : String(k));
  }
}

function set(el: Element, props: Props): void {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style' && typeof v === 'object') for (const [a, b] of Object.entries(v as object)) (el as HTMLElement).style.setProperty(a, String(b));
    else if (k === 'value' && 'value' in el) (el as HTMLInputElement).value = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  set(el, props ?? null);
  put(el, kids);
  return el;
}

const NS = 'http://www.w3.org/2000/svg';
export function s(tag: string, props?: Props, ...kids: Child[]): SVGElement {
  const el = document.createElementNS(NS, tag) as SVGElement;
  set(el, props ?? null);
  put(el, kids);
  return el;
}

export function fill(el: Element, ...kids: Child[]): void {
  el.replaceChildren();
  put(el, kids);
}

/** The sign of the product: two quarters of the target that crash labs stick on a car. With "spin" it is a thin turning ring. */
export function roundel(size = 24, spin = false): SVGElement {
  if (spin) return s('svg', { viewBox: '0 0 24 24', width: size, height: size, class: 'roundel spin', 'aria-hidden': 'true' }, s('circle', { cx: 12, cy: 12, r: 9.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, opacity: 0.22 }), s('path', { d: 'M12 2.5a9.5 9.5 0 0 1 9.5 9.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }));
  return s('svg', { viewBox: '0 0 24 24', width: size, height: size, class: 'roundel', 'aria-hidden': 'true' }, s('path', { d: 'M12 12V1A11 11 0 0 1 23 12ZM12 12V23A11 11 0 0 1 1 12Z', fill: 'currentColor' }));
}

/** One mark per result. The shapes differ, so nobody has to tell colours apart. Only problems have a colour. */
export function mark(o: Outcome | 'run' | 'wait', size = 22): SVGElement {
  if (o === 'run') return roundel(size, true);
  const P: Record<string, string> = {
    held: 'M4.5 12.8l4.9 4.9L19.5 7', crashed: 'M6 6l12 12M18 6L6 18', dented: 'M3 9.5h5.2l3.8 6 3.8-6H21', error: 'M12 5v8.5M12 18.2v.3', missed: 'M6 12h12', na: 'M12 12h.01', wait: 'M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z',
  };
  return s('svg', { viewBox: '0 0 24 24', width: size, height: size, class: 'mark mark-' + o, 'aria-hidden': 'true' }, s('path', { d: P[o], fill: 'none', stroke: 'currentColor', 'stroke-width': o === 'na' ? 3.4 : o === 'wait' ? 1.5 : 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

export const STAR = 'M12 2.2l2.95 6.35 6.95.86-5.13 4.77 1.35 6.87L12 17.64l-6.12 3.41 1.35-6.87L2.1 9.41l6.95-.86z';

export function stars(n: number, size = 34, cls = ''): HTMLElement {
  return h('span', { class: 'stars ' + cls, role: 'img', 'aria-label': n < 0 ? 'Not rated' : n + ' of 5 stars' },
    Array.from({ length: 5 }, (_, i) => s('svg', { viewBox: '0 0 24 24', width: size, height: size, class: i < n ? 'star on' : 'star', style: { '--i': i } }, s('path', { d: STAR }))));
}

export function icon(name: 'play' | 'pause' | 'stop' | 'back' | 'next' | 'more' | 'copy' | 'close' | 'plus' | 'key' | 'bin' | 'wrench' | 'film' | 'image' | 'down' | 'share' | 'edit' | 'eye' | 'loud' | 'mute' | 'chat' | 'cube' | 'list' | 'help' | 'desk', size = 18): SVGElement {
  const P: Record<string, string> = {
    play: 'M8 5v14l11-7z', pause: 'M7.5 5.5h3v13h-3zM13.500 5.500h3v13h-3z', stop: 'M7 7h10v10H7z', back: 'M14.500 5.500L8 12l6.500 6.500', next: 'M9.500 5.500L16 12l-6.500 6.500', more: 'M6.500 9.500L12 15l5.500-5.500', copy: 'M9 9h10.500v10.500H9zM15 9V4.500H4.500V15H9', close: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14',
    key: 'M8 19a4 4 0 1 1 0-8 4 4 0 0 1 0 8zM11 12l8.500-8.500M16 7l3 3', bin: 'M5 7h14M9.500 7V4.500h5V7M7 7l.8 12.500h8.400L17 7', wrench: 'M14.800 6.200a4.400 4.400 0 0 1 5.300 5.600l-2.900-.8-1.700-1.800.6-3zM13.600 10.800L5 19.400', film: 'M4 5.500h16v13H4zM8 5.500v13M16 5.500v13M4 12h16', image: 'M4 5.500h16v13H4zM4 16l4.500-4.500 4 4 2.500-2.500 5 5M15.500 9.300h.01', down: 'M12 4v11m-4.500-4.500L12 15l4.500-4.500M5 19.500h14', share: 'M12 15V4m-4 4l4-4 4 4M5 13v6.500h14V13', edit: 'M4.500 19.500l1-4L16.700 4.300l3 3L8.500 18.500z',
    loud: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11', mute: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5', eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    chat: 'M4 5.500h16v10.500h-8.500L7 19.500V16H4z', cube: 'M12 3.500l7.500 4.200v8.600L12 20.500l-7.500-4.200V7.700zM4.500 7.700L12 12l7.500-4.300M12 12v8.500', list: 'M4.500 6.500h15M4.500 12h15M4.500 17.500h9', help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.600 9.700a2.500 2.500 0 1 1 3.400 2.300c-.7.3-1 .8-1 1.600M12 16.700h.01', desk: 'M4.500 7h8M16.500 7h3M4.500 17h3M11.500 17h8M14.500 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM9.500 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  };
  const solid = ['play', 'pause', 'stop'].includes(name);
  return s('svg', { viewBox: '0 0 24 24', width: size, height: size, class: 'icon', 'aria-hidden': 'true' }, s('path', { d: P[name], fill: solid ? 'currentColor' : 'none', stroke: solid ? 'none' : 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
}

export const reduced = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

let toastTimer = 0;
export function toast(text: string): void {
  let el = document.querySelector<HTMLElement>('.toast');
  if (!el) {
    el = h('div', { class: 'toast', role: 'status' });
    document.body.append(el);
  }
  el.textContent = text;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('on'), 3200);
}

export async function copy(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    const box = h('textarea', { class: 'copybox', readonly: true }, text);
    dialog('Copy this', h('div', null, h('p', { class: 'muted' }, 'The browser did not allow copying. Select the text and copy it yourself.'), box));
    box.focus();
    box.select();
  }
}

export function download(name: string, data: string | Blob, type = 'text/plain'): boolean {
  if (preview) {
    toast(PREVIEW_NOTE);
    return false;
  }
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type }) : data);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}

/** Minutes and seconds, like on a stopwatch. */
export function clock(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0');
}

/** A panel that opens over the page. Escape and a click outside close it. */
export function dialog(title: string, body: Node, opt: { wide?: boolean; onclose?: () => void } = {}): { close: () => void; el: HTMLDialogElement } {
  const el = h('dialog', { class: 'sheet' + (opt.wide ? ' wide' : ''), 'aria-label': title });
  const close = () => el.close();
  el.append(h('div', { class: 'sheet-in' }, h('header', { class: 'sheet-top' }, h('h2', null, title), h('button', { class: 'ghost square', 'aria-label': 'Close', onclick: close }, icon('close'))), body));
  el.addEventListener('click', (e) => { if (e.target === el) close(); });
  el.addEventListener('close', () => { el.remove(); opt.onclose?.(); });
  document.body.append(el);
  el.showModal();
  return { close, el };
}

export function when(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function dur(ms: number): string {
  const sec = Math.round(ms / 1000);
  return sec < 90 ? sec + ' seconds' : Math.round(sec / 60) + ' minutes';
}
