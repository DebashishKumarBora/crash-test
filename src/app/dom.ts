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

/** The crash roundel, as the sign of the product and as a spinner. */
export function roundel(size = 24, spin = false): SVGElement {
  return s('svg', { viewBox: '-12 -12 24 24', width: size, height: size, class: spin ? 'roundel spin' : 'roundel', 'aria-hidden': 'true' },
    s('circle', { r: 12, fill: '#141414' }),
    s('path', { d: 'M0 0V-10.4A10.4 10.4 0 0 1 10.4 0ZM0 0V10.4A10.4 10.4 0 0 1-10.4 0Z', fill: '#ffd400' }),
    s('path', { d: 'M0 0H-10.4A10.4 10.4 0 0 1 0-10.4ZM0 0H10.4A10.4 10.4 0 0 1 0 10.4Z', fill: '#fff' }));
}

/** One mark per result. The shapes differ, so nobody has to tell colours apart. */
export function mark(o: Outcome | 'run' | 'wait', size = 22): SVGElement {
  const box = { viewBox: '0 0 24 24', width: size, height: size, class: 'mark mark-' + o, 'aria-hidden': 'true' };
  if (o === 'held') return s('svg', box, s('circle', { cx: 12, cy: 12, r: 11, fill: '#0b9e5a' }), s('path', { d: 'M6.8 12.4l3.6 3.6 6.9-7.6', fill: 'none', stroke: '#fff', 'stroke-width': 2.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  if (o === 'dented') return s('svg', box, s('path', { d: 'M12 1a11 11 0 1 0 11 11c0-1.6-.3-3-.9-4.4l-5.2 3.2-.6-6.9A11 11 0 0 0 12 1Z', fill: '#f26a1b' }), s('path', { d: 'M7 12.6h7', stroke: '#fff', 'stroke-width': 2.8, 'stroke-linecap': 'round' }));
  if (o === 'crashed') return s('svg', box, s('path', { d: 'M12 .5l2.6 4.7 4.9-2.4-1 5.4 5.2 1.2-4 3.6 3.5 4.3-5.5.2.4 5.5-4.6-3.1L10 23.5l-1.9-5.2-5.2 2 1.5-5.3L-.3 12 4.8 9.7 2.5 4.6l5.4 1.1z', fill: '#e5261f' }), s('path', { d: 'M8.8 8.8l6.4 6.4M15.2 8.8l-6.4 6.4', stroke: '#fff', 'stroke-width': 2.7, 'stroke-linecap': 'round' }));
  if (o === 'run') return roundel(size, true);
  if (o === 'error') return s('svg', box, s('circle', { cx: 12, cy: 12, r: 10, fill: 'none', stroke: '#5c6165', 'stroke-width': 2.4 }), s('path', { d: 'M12 6.6v6.4M12 16.6v.2', stroke: '#5c6165', 'stroke-width': 2.8, 'stroke-linecap': 'round' }));
  if (o === 'missed') return s('svg', box, s('circle', { cx: 12, cy: 12, r: 10, fill: 'none', stroke: '#5c6165', 'stroke-width': 2.4 }), s('path', { d: 'M7 12h10', stroke: '#5c6165', 'stroke-width': 2.8, 'stroke-linecap': 'round' }));
  if (o === 'na') return s('svg', box, s('circle', { cx: 12, cy: 12, r: 9.6, fill: 'none', stroke: '#a3a9ad', 'stroke-width': 2 }), s('path', { d: 'M5.6 18.4L18.4 5.6', stroke: '#a3a9ad', 'stroke-width': 2 }));
  return s('svg', box, s('circle', { cx: 12, cy: 12, r: 9.6, fill: 'none', stroke: '#c9cdd0', 'stroke-width': 2, 'stroke-dasharray': '3.6 3.9' }));
}

const STAR = 'M16 1.8l4.3 9.1 9.9 1.3-7.3 6.9 1.9 9.8L16 24.1l-8.8 4.8 1.9-9.8-7.3-6.9 9.9-1.3z';

export function stars(n: number, size = 34, cls = ''): HTMLElement {
  return h('span', { class: 'stars ' + cls, role: 'img', 'aria-label': n < 0 ? 'Not rated' : n + ' of 5 stars' },
    Array.from({ length: 5 }, (_, i) => s('svg', { viewBox: '0 0 32 31', width: size, height: size, class: i < n ? 'star on' : 'star', style: { '--i': i } }, s('path', { d: STAR }))));
}

export function icon(name: 'play' | 'pause' | 'stop' | 'back' | 'next' | 'copy' | 'close' | 'plus' | 'key' | 'bin' | 'wrench' | 'film' | 'image' | 'down' | 'share' | 'edit' | 'eye' | 'loud' | 'mute'): SVGElement {
  const P: Record<string, string> = {
    play: 'M7 4.5v15l12.5-7.5z', pause: 'M7 5h3.6v14H7zM13.4 5H17v14h-3.6z', stop: 'M6 6h12v12H6z', back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', copy: 'M9 9h10v11H9zM5 15V4h10', close: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14',
    key: 'M14.5 9.5a4.5 4.5 0 1 1-2.2-3.9M12.6 10.6L21 19m-3.2-3.2l-2.2 2.2', bin: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', wrench: 'M14.6 6.2a4.6 4.6 0 0 1 5.6 5.7l-3-.7-1.9-2 .7-3zM14.2 10.2L5 19.4', film: 'M4 5h16v14H4zM8 5v14M16 5v14M4 10h4M4 14h4M16 10h4M16 14h4', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9h.1', down: 'M12 4v11m-5-5l5 5 5-5M5 20h14', share: 'M8 12h8M8.6 10.6L15.4 7M8.6 13.4l6.8 3.6M6 14.4a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8zM18 8.4a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8zM18 20.4a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z', edit: 'M4 20l1-4L16.5 4.5l3 3L8 19z', loud: 'M4 9.5v5h3.5L12 19V5L7.500 9.500zM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11', mute: 'M4 9.5v5h3.5L12 19V5L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5',
    eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  };
  const solid = ['play', 'pause', 'stop'].includes(name);
  return s('svg', { viewBox: '0 0 24 24', width: 18, height: 18, class: 'icon', 'aria-hidden': 'true' }, s('path', { d: P[name], fill: solid ? 'currentColor' : 'none', stroke: solid ? 'none' : 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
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
