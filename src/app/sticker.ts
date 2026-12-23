// The summary of a report, on the page and as a picture for sharing.
import { suite, wordFor } from '../core/risks.ts';
import type { Card } from '../core/report.ts';
import { modeWord, outcomeOf } from '../core/report.ts';
import { plural } from '../core/util.ts';
import { AMBER, FONT, RED, WHITE, sign } from '../hall/paint.ts';
import { STAR, download, h, mark, stars, toast } from './dom.ts';

const tests = (c: Card) => plural(c.c[0] + c.c[1] + c.c[2] + c.c[4], 'test');

/** Works from the short card, so a report from a link looks exactly like your own. */
export function stickerView(c: Card, extra?: { ranges?: (string | null)[]; lines?: string[]; onlane?: (i: number) => void }): HTMLElement {
  const outcomes = [...c.l].map(outcomeOf);
  const kind = suite(c.u);
  return h('article', { class: 'sticker' },
    h('header', null, h('h1', { class: c.n.length > 14 ? 'long' : '' }, c.n), h('p', { class: 'note' }, (modeWord[c.m] ?? 'Test') + ', ' + c.at), c.b ? h('p', { class: 'note' }, c.b) : null),
    h('div', { class: 'score' }, c.s < 0 ? h('p', { class: 'verdict' }, 'Not rated') : stars(c.s, 30), c.s >= 0 ? h('p', { class: 'points' }, h('b', null, c.p), ' of 100') : null),
    h('p', { class: 'headline' }, c.h),
    c.cap ? h('p', { class: 'note' }, c.cap) : null,
    h('ol', { class: 'lights' }, outcomes.map((o, i) => { const l = kind.lanes[i]; const w = 'Lane ' + l.no + ', ' + l.plain + ': ' + wordFor(o, l.road); return h('li', { class: 'light is-' + o, title: w }, extra?.onlane && o !== 'na' ? h('button', { 'aria-label': w, onclick: () => extra.onlane!(i) }, mark(o, 18), h('span', null, l.no)) : [mark(o, 18), h('span', null, l.no)]); })),
    h('div', { class: 'areas' }, kind.areas.map((a, i) => h('div', { class: 'area' }, h('span', { class: 'area-n' }, a.name), h('b', null, c.a[i] === null ? 'None' : c.a[i]), h('span', { class: 'bar' }, c.a[i] === null ? null : h('i', { style: { width: Math.max(1, c.a[i]!) + '%' } })), extra?.lines?.[i] ? h('small', null, extra.lines[i] + (extra.ranges?.[i] ? ' ' + extra.ranges[i] : '')) : null))),
    h('footer', { class: 'note' }, tests(c) + ' with ' + c.d + (c.k === 'practice' ? '. A practice run: the driver is simulated.' : '.')));
}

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

/** The same summary as a picture, sized for a feed. */
export async function stickerPicture(c: Card): Promise<Blob | null> {
  await document.fonts.ready;
  const W = 1200;
  const H = 1500;
  const M = 88;
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  const font = (size: number, weight = 400, space = -0.012) => {
    g.font = weight + ' ' + size + 'px ' + FONT;
    (g as unknown as { letterSpacing: string }).letterSpacing = (size * space).toFixed(2) + 'px';
  };
  const DIM = '#8b8b92';
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  sign(g, M + 19, 107, 19);
  g.fillStyle = WHITE;
  g.textBaseline = 'alphabetic';
  font(34, 500);
  g.fillText('Crash Test', M + 56, 119);
  font(30);
  g.fillStyle = DIM;
  g.textAlign = 'right';
  g.fillText(c.at, W - M, 119);
  g.textAlign = 'left';
  g.fillStyle = WHITE;
  let size = 118;
  font(size, 500, -0.035);
  while (g.measureText(c.n).width > W - M * 2 && size > 50) font((size -= 4), 500, -0.035);
  g.fillText(c.n, M - 4, 328);
  // Stars on the left, points on the right, on one line.
  const star = new Path2D(STAR);
  if (c.s < 0) {
    font(64, 500);
    g.fillText('Not rated', M, 470);
  } else {
    for (let i = 0; i < 5; i++) {
      g.save();
      g.translate(M - 8 + i * 84, 400);
      g.scale(3.3, 3.3);
      g.lineWidth = 0.9;
      g.lineJoin = 'round';
      g.strokeStyle = i < c.s ? WHITE : '#4c4c52';
      if (i < c.s) g.fill(star);
      g.stroke(star);
      g.restore();
    }
    g.textAlign = 'right';
    font(30);
    g.fillStyle = DIM;
    g.fillText('of 100', W - M, 468);
    const w = g.measureText('of 100').width;
    font(118, 400, -0.045);
    g.fillStyle = WHITE;
    g.fillText(String(c.p), W - M - w - 20, 468);
    g.textAlign = 'left';
  }
  g.fillStyle = WHITE;
  font(52, 500, -0.022);
  let y = wrap(g, c.h, M, 590, W - M * 2, 64, 3) + 22;
  const color: Record<string, string> = { h: WHITE, d: AMBER, c: RED, n: '#4c4c52', e: DIM, m: DIM };
  const sign12: Record<string, string> = { h: 'M4.5 12.8l4.9 4.9L19.5 7', c: 'M6 6l12 12M18 6L6 18', d: 'M3 9.5h5.2l3.8 6 3.8-6H21', e: 'M12 5v8.5M12 18.2v.3', m: 'M6 12h12', n: 'M12 12h.01' };
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const step = (W - M * 2) / 12;
  [...c.l].forEach((o, i) => {
    const x = M + step * i;
    g.strokeStyle = color[o] ?? '#4c4c52';
    g.lineWidth = o === 'n' ? 3.4 : 2;
    g.save();
    g.translate(x + step / 2 - 21, y);
    g.scale(1.75, 1.75);
    g.stroke(new Path2D(sign12[o] ?? sign12.n));
    g.restore();
    g.fillStyle = DIM;
    font(26);
    g.textAlign = 'center';
    g.fillText(String(i + 1), x + step / 2, y + 82);
    g.textAlign = 'left';
  });
  y += 158;
  suite(c.u).areas.forEach((a, i) => {
    font(31);
    g.fillStyle = '#d6d6da';
    g.fillText(a.name, M, y);
    g.textAlign = 'right';
    g.fillStyle = WHITE;
    g.fillText(c.a[i] === null ? 'none' : String(c.a[i]), W - M, y);
    g.textAlign = 'left';
    g.fillStyle = '#2c2c31';
    g.fillRect(M, y + 18, W - M * 2, 3);
    g.fillStyle = WHITE;
    if (c.a[i] !== null) g.fillRect(M, y + 18, ((W - M * 2) * c.a[i]!) / 100, 3);
    y += 76;
  });
  font(29);
  let x = M;
  for (const [k, n, w] of [['c', c.c[2], 'crashed'], ['d', c.c[1], 'dented'], ['h', c.c[0], 'held']] as const) {
    g.fillStyle = n ? color[k] : DIM;
    g.fillText(String(n), x, H - 142);
    x += g.measureText(String(n)).width + 10;
    g.fillStyle = DIM;
    g.fillText(w, x, H - 142);
    x += g.measureText(w).width + 40;
  }
  g.fillStyle = DIM;
  const foot = (modeWord[c.m] ?? 'Test') + ', ' + tests(c) + ', ' + c.d + (c.k === 'practice' ? ' (simulated, not a real AI model)' : '');
  while (g.measureText(foot).width > W - M * 2 && size > 0 && parseInt(g.font.match(/(\d+)px/)?.[1] ?? '29', 10) > 20) font(parseInt(g.font.match(/(\d+)px/)![1], 10) - 1);
  g.fillText(foot, M, H - 90);
  return new Promise((ok) => cv.toBlob((b) => ok(b), 'image/png'));
}

export async function savePicture(c: Card): Promise<void> {
  const b = await stickerPicture(c);
  if (!b) return toast('The picture could not be made in this browser.');
  if (download('crash-test-' + c.n.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.png', b)) toast('The picture is saved.');
}
