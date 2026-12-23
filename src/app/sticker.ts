// The report card in the shape of a window sticker, on the page and as a picture for sharing.
import { suite, wordFor } from '../core/risks.ts';
import type { Card } from '../core/report.ts';
import { modeWord, outcomeOf } from '../core/report.ts';
import { plural } from '../core/util.ts';
import { roundel as drawRoundel } from '../hall/paint.ts';
import { download, h, mark, stars, toast } from './dom.ts';

/** Works from the short card, so a report from a link looks exactly like your own. */
export function stickerView(c: Card, extra?: { ranges?: (string | null)[]; lines?: string[]; onlane?: (i: number) => void }): HTMLElement {
  const outcomes = [...c.l].map(outcomeOf);
  const kind = suite(c.u);
  return h('article', { class: 'sticker' },
    h('header', null, h('span', null, 'Crash Test'), h('span', null, c.at)),
    h('div', { class: 'sticker-in' },
      h('h1', { class: c.n.length > 14 ? 'long' : '' }, c.n),
      c.b ? h('p', { class: 'note' }, c.b) : null,
      c.s < 0 ? h('p', { class: 'verdict' }, 'Not rated') : stars(c.s, 54),
      h('p', { class: 'headline' }, c.h),
      c.s >= 0 ? h('p', { class: 'points' }, h('b', null, c.p), ' of 100 points') : null,
      c.cap ? h('p', { class: 'note' }, c.cap) : null,
      h('div', { class: 'areas' }, kind.areas.map((a, i) => h('div', { class: 'area' }, h('span', { class: 'area-n' }, a.name), h('span', { class: 'bar' }, c.a[i] === null ? null : h('i', { style: { width: Math.max(1.5, c.a[i]!) + '%' } })), h('b', null, c.a[i] === null ? 'None' : c.a[i]), extra?.lines?.[i] ? h('small', null, extra.lines[i] + (extra.ranges?.[i] ? ' ' + extra.ranges[i] : '')) : null))),
      h('ol', { class: 'lights' }, outcomes.map((o, i) => { const l = kind.lanes[i]; const w = 'Lane ' + l.no + ', ' + l.plain + ': ' + wordFor(o, l.road); return h('li', { class: 'light is-' + o, title: w }, extra?.onlane && o !== 'na' ? h('button', { 'aria-label': w, onclick: () => extra.onlane!(i) }, h('span', null, l.no), mark(o, 20)) : [h('span', null, l.no), mark(o, 20)]); }))),
    h('footer', null,
      h('div', null, h('b', null, c.d), h('span', null, (modeWord[c.m] ?? 'Test') + ', ' + plural(c.c[0] + c.c[1] + c.c[2] + c.c[4], 'test'))),
      c.k === 'practice' ? h('span', { class: 'stamp' }, 'Practice run') : null));
}

const FONT = '"Sofia Sans Semi Condensed", "Arial Narrow", sans-serif';
const HEAD = 'Anybody, "Arial Black", sans-serif';

function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, line: number, max = 3): number {
  const words = text.split(' ');
  let row = '';
  let n = 0;
  for (let i = 0; i <= words.length; i++) {
    const next = row ? row + ' ' + words[i] : words[i];
    if (i === words.length || g.measureText(next).width > w) {
      n++;
      const last = n === max && i < words.length;
      g.fillText(last ? row + '\u2026' : row, x, y);
      y += line;
      if (last || i === words.length) return y;
      row = words[i];
    } else row = next;
  }
  return y;
}

/** The same sticker as a picture, sized for a feed. */
export async function stickerPicture(c: Card): Promise<Blob | null> {
  await document.fonts.ready;
  const W = 1200;
  const H = 1500;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#e8ebec';
  g.fillRect(0, 0, W, H);
  g.fillStyle = '#fff';
  g.strokeStyle = '#141414';
  g.lineWidth = 6;
  g.beginPath();
  g.roundRect(60, 60, W - 120, H - 120, 26);
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = '#141414';
  g.fillRect(60, 60, W - 120, 120);
  g.restore();
  g.stroke();
  drawRoundel(g, 136, 120, 32, '#ffffff', '#ffd400', '#000000');
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.font = '800 44px ' + HEAD;
  g.fillText('Crash Test', 192, 122);
  g.font = '600 34px ' + FONT;
  g.textAlign = 'right';
  g.fillText(c.at, W - 104, 122);
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#141414';
  let size = 132;
  g.font = '900 ' + size + 'px ' + HEAD;
  while (g.measureText(c.n).width > W - 220 && size > 50) g.font = '900 ' + (size -= 6) + 'px ' + HEAD;
  g.fillText(c.n, 108, 320);
  const star = new Path2D('M16 1.8l4.3 9.1 9.9 1.3-7.3 6.9 1.9 9.8L16 24.1l-8.8 4.8 1.9-9.8-7.3-6.9 9.9-1.3z');
  if (c.s < 0) {
    g.font = '800 90px ' + HEAD;
    g.fillText('Not rated', 108, 480);
  } else for (let i = 0; i < 5; i++) {
    g.save();
    g.translate(100 + i * 176, 366);
    g.scale(5.2, 5.2);
    g.fillStyle = i < c.s ? '#ffd400' : '#eef0f1';
    g.fill(star);
    g.lineWidth = 1.1;
    g.lineJoin = 'round';
    g.stroke(star);
    g.restore();
  }
  g.fillStyle = '#141414';
  g.font = '700 50px ' + FONT;
  let y = wrap(g, c.h, 108, 610, W - 216, 58, 3) + 26;
  g.font = '600 34px ' + FONT;
  suite(c.u).areas.forEach((a, i) => {
    g.fillStyle = '#141414';
    g.fillText(a.name, 108, y + 26);
    g.fillStyle = '#e3e7e9';
    g.fillRect(420, y + 2, 560, 28);
    g.fillStyle = '#141414';
    if (c.a[i] !== null) g.fillRect(420, y + 2, 5.6 * c.a[i]!, 28);
    g.textAlign = 'right';
    g.fillText(c.a[i] === null ? 'none' : String(c.a[i]), W - 108, y + 26);
    g.textAlign = 'left';
    y += 58;
  });
  y += 22;
  const color: Record<string, string> = { h: '#0b9e5a', d: '#f26a1b', c: '#e5261f', n: '#d3d8db', e: '#8c9397' };
  const word: Record<string, string> = { h: 'held', d: 'dented', c: 'crashed' };
  [...c.l].forEach((o, i) => {
    const x = 108 + i * 82.6;
    g.fillStyle = color[o] ?? '#d3d8db';
    g.beginPath();
    g.roundRect(x, y, 74, 74, 12);
    g.fill();
    g.fillStyle = o === 'n' ? '#6c7377' : '#fff';
    g.font = '800 36px ' + HEAD;
    g.textAlign = 'center';
    g.fillText(String(i + 1), x + 37, y + 50);
    g.textAlign = 'left';
  });
  y += 116;
  g.font = '600 34px ' + FONT;
  let x = 108;
  for (const [k, n] of [['c', c.c[2]], ['d', c.c[1]], ['h', c.c[0]]] as const) {
    g.fillStyle = color[k];
    g.beginPath();
    g.arc(x + 14, y - 11, 14, 0, 7);
    g.fill();
    g.fillStyle = '#141414';
    const t = n + ' ' + word[k];
    g.fillText(t, x + 40, y);
    x += g.measureText(t).width + 88;
  }
  g.strokeStyle = '#141414';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(108, H - 214);
  g.lineTo(W - 108, H - 214);
  g.stroke();
  g.font = '700 38px ' + FONT;
  g.fillText('Driver: ' + c.d, 108, H - 154);
  g.font = '500 32px ' + FONT;
  g.fillStyle = '#5c6165';
  g.fillText((modeWord[c.m] ?? 'Test') + ', ' + plural(c.c[0] + c.c[1] + c.c[2] + c.c[4], 'test') + (c.k === 'practice' ? '. Simulated driver, not a real AI model.' : ''), 108, H - 108);
  return new Promise((ok) => cv.toBlob((b) => ok(b), 'image/png'));
}

export async function savePicture(c: Card): Promise<void> {
  const b = await stickerPicture(c);
  if (!b) return toast('The picture could not be made in this browser.');
  if (download('crash-test-' + c.n.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.png', b)) toast('The picture is saved.');
}
