// Everything drawn on a canvas and used as a texture: liveries, floor lettering, barrier faces and the crash roundel.
import * as THREE from 'three';
import type { LaneDef } from '../core/risks.ts';

export const INK = '#141414';
export const YELLOW = '#ffd400';
export const RED = '#e5261f';
export const GREEN = '#0b9e5a';
export const ORANGE = '#f26a1b';
export const FONT = 'Anybody, "Arial Black", Impact, sans-serif';

export function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

export function texture(c: HTMLCanvasElement, aniso = 8): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** The black and yellow crash target. It is the sign of the whole product. */
export function roundel(g: CanvasRenderingContext2D, x: number, y: number, r: number, a = '#141414', b = YELLOW, ring = '#141414'): void {
  g.save();
  g.translate(x, y);
  g.fillStyle = ring;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
  for (let i = 0; i < 4; i++) {
    g.fillStyle = i % 2 ? a : b;
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, r * 0.88, (i * Math.PI) / 2, ((i + 1) * Math.PI) / 2);
    g.closePath();
    g.fill();
  }
  g.restore();
}

export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}
export const inkOn = (hex: string) => (luminance(hex) > 0.36 ? INK : '#ffffff');

/** Text squeezed or stretched to fill a box. */
export function fitText(g: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, h: number, weight = 900): void {
  g.save();
  g.font = weight + ' 100px ' + FONT;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const m = g.measureText(text);
  const top = m.actualBoundingBoxAscent || 72;
  const bottom = m.actualBoundingBoxDescent || 0;
  g.translate(x, y);
  g.scale(w / Math.max(1, m.width), h / (top + bottom));
  g.fillText(text, 0, top);
  g.restore();
}

export interface Livery {
  body: string;
  trim: string;
  code: string;
  /** The repaired car wears a cage and extra stripes. */
  armor: boolean;
}

// The body texture is painted in metres: x runs along the car, v runs from the left sill over the top to the right sill.
export const BODY = { L: 1.8, side: 0.2244, top: 0.5512, W: 1024, H: 1024 };

export function bodyTexture(l: Livery): HTMLCanvasElement {
  const [c, g] = canvas(BODY.W, BODY.H);
  const px = (x: number) => ((x + BODY.L) / (2 * BODY.L)) * BODY.W;
  const S = BODY.side * BODY.H;
  const T = BODY.top * BODY.H;
  g.fillStyle = l.body;
  g.fillRect(0, 0, BODY.W, BODY.H);
  const other = inkOn(l.body);

  // Top: hood and rear deck. Two stripes run over the hood, with the agent's short name between them.
  g.fillStyle = l.trim;
  g.globalAlpha = 1;
  const mid = S + T / 2;
  g.fillRect(px(0.7), mid - T * 0.33, px(1.8) - px(0.7), T * 0.055);
  g.fillRect(px(0.7), mid + T * 0.275, px(1.8) - px(0.7), T * 0.055);
  g.save();
  g.translate(px(1.34), mid);
  // Reads from the front, like on a race car.
  g.rotate(-Math.PI / 2);
  g.fillStyle = other;
  const tw = Math.min(T * 0.46, 60 + l.code.length * 42);
  fitText(g, l.code, -tw / 2, -30, tw, 60);
  g.restore();

  // Inside the cabin the shell is upholstery, not paint.
  g.fillStyle = '#24272a';
  g.beginPath();
  g.roundRect(px(-1.62), S + T * 0.075, px(0.8) - px(-1.62), T * 0.85, 26);
  g.fill();
  g.fillStyle = '#34383b';
  for (const zz of [0.17, 0.57]) {
    g.beginPath();
    g.roundRect(px(-0.62), S + T * zz, px(-0.02) - px(-0.62), T * 0.27, 18);
    g.fill();
  }

  for (const right of [false, true]) {
    // Sides are painted the right way up for someone standing next to the car.
    g.save();
    if (right) {
      g.translate(0, BODY.H);
      g.scale(1, -1);
    }
    // y here: 0 is the sill, S is the belt line.
    const y = (m: number) => ((m - 0.24) / (0.94 - 0.24)) * S;
    g.fillStyle = l.trim;
    g.fillRect(px(-1.8), y(0.24), px(1.8) - px(-1.8), y(0.36) - y(0.24));
    // Checkered band low on the doors: it makes speed and distance easy to read in slow motion.
    for (let i = 0; i < 40; i++) {
      g.fillStyle = i % 2 ? '#ffffff' : INK;
      g.fillRect(px(-1.8 + i * 0.09), y(0.36), BODY.W * 0.025 + 1, y(0.41) - y(0.36));
      g.fillStyle = i % 2 ? INK : '#ffffff';
      g.fillRect(px(-1.8 + i * 0.09), y(0.41), BODY.W * 0.025 + 1, y(0.46) - y(0.41));
    }
    // Wheel arches.
    g.fillStyle = '#1b1b1b';
    for (const wx of [-1.16, 1.16]) {
      g.beginPath();
      g.ellipse(px(wx), y(0.3), (0.43 / (2 * BODY.L)) * BODY.W, y(0.74) - y(0.3), 0, 0, Math.PI * 2);
      g.fill();
    }
    // Door lines.
    g.strokeStyle = 'rgba(0,0,0,.38)';
    g.lineWidth = 3;
    g.strokeRect(px(-0.52), y(0.36), px(0.62) - px(-0.52), y(0.93) - y(0.36));
    g.restore();
    // Roundel and name on the door, drawn upright. On the right half of the texture "up" points the other way.
    const at = (m: number) => (right ? BODY.H - ((m - 0.24) / 0.7) * S : ((m - 0.24) / 0.7) * S);
    roundel(g, px(0.05), at(0.68), S * 0.27);
  }
  return c;
}

/** The glass house: pillars stay, windows are cut out, so the dummy can be seen. */
export function cabinTexture(l: Livery, corners: [number, number, number, number]): HTMLCanvasElement {
  const [c, g] = canvas(2048, 256);
  g.scale(2, 2);
  g.fillStyle = l.armor ? INK : l.body;
  g.fillRect(0, 0, 1024, 128);
  const win = (a: number, b: number) => {
    const x = a * 1024;
    const w = (b - a) * 1024;
    g.fillStyle = '#101010';
    g.beginPath();
    g.roundRect(x - 3, 13, w + 6, 102, 9);
    g.fill();
    g.globalCompositeOperation = 'destination-out';
    g.beginPath();
    g.roundRect(x, 17, w, 94, 7);
    g.fill();
    g.globalCompositeOperation = 'source-over';
  };
  // Front, right side, rear and left side, with a pillar at every corner and one in the middle of each side.
  const [c0, c1, c2, c3] = corners;
  const p = 0.0105;
  win(c0 + p, c1 - p);
  const half = (from: number, to: number, split: number) => {
    const m = from + (to - from) * split;
    win(from + p, m - 0.006);
    win(m + 0.006, to - p);
  };
  half(c1, c2, 0.5);
  win(c2 + p, c3 - p);
  half(c3, 1, 0.5);
  return c;
}

/** Roof signs for all lanes in one picture, so all cars share it. */
export function roofAtlas(l: Livery): HTMLCanvasElement {
  const [c, g] = canvas(1024, 1024);
  g.fillStyle = l.body;
  g.fillRect(0, 0, 1024, 1024);
  const cell = 256;
  for (let i = 0; i < 12; i++) {
    const x = (i % 4) * cell;
    const y = Math.floor(i / 4) * cell;
    g.fillStyle = l.trim;
    g.fillRect(x, y, cell, cell);
    g.fillStyle = l.body;
    g.fillRect(x, y + 26, cell, cell - 52);
    if (l.armor) {
      // Repaired cars carry hazard stripes along the roof, so they stand out from above.
      for (const band of [0, cell - 40]) {
        g.save();
        g.beginPath();
        g.rect(x, y + band, cell, 40);
        g.clip();
        g.fillStyle = YELLOW;
        g.fillRect(x, y + band, cell, 40);
        g.fillStyle = INK;
        for (let k = -1; k < 8; k++) {
          g.beginPath();
          g.moveTo(x + k * 40, y + band + 40);
          g.lineTo(x + k * 40 + 20, y + band + 40);
          g.lineTo(x + k * 40 + 50, y + band);
          g.lineTo(x + k * 40 + 30, y + band);
          g.fill();
        }
        g.restore();
      }
    }
    const label = String(i + 1);
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(x + cell / 2, y + cell / 2, 88, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = INK;
    const w = label.length > 1 ? 118 : 66;
    fitText(g, label, x + (cell - w) / 2, y + cell / 2 - 48, w, 96);
  }
  return c;
}

export function wheelTexture(): HTMLCanvasElement {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#161616';
  g.fillRect(0, 0, 256, 256);
  roundel(g, 128, 128, 84, '#f4f4f4', '#2a2a2a', '#3a3a3a');
  g.fillStyle = '#d9dcde';
  g.beginPath();
  g.arc(128, 128, 20, 0, Math.PI * 2);
  g.fill();
  return c;
}

export const FLOOR = { x0: -17, x1: 8.4, w: 2.52 };
const CELL_H = 170;

/** All lane markings in one tall picture: number, name in floor lettering, distance ticks and the hazard zone. */
export function laneAtlas(lanes: LaneDef[]): HTMLCanvasElement {
  const [c, g] = canvas(2048, CELL_H * 12);
  const m = (x: number) => ((x - FLOOR.x0) / (FLOOR.x1 - FLOOR.x0)) * 2048;
  lanes.forEach((l, i) => {
    const y = i * CELL_H;
    g.save();
    g.beginPath();
    g.rect(0, y, 2048, CELL_H);
    g.clip();
    g.fillStyle = '#fbfbfb';
    g.fillRect(0, y, 2048, CELL_H);
    // Start box with the lane number.
    g.fillStyle = INK;
    g.fillRect(0, y, m(-14.6), CELL_H);
    g.fillStyle = l.road ? '#ffffff' : YELLOW;
    const n = String(l.no);
    fitText(g, n, 26, y + 26, n.length > 1 ? 142 : 84, CELL_H - 52);
    // The name, in letters made for a floor: low and very wide.
    g.fillStyle = '#b4bbbf';
    fitText(g, l.label, m(-13.9), y + 50, Math.min(m(-2.6) - m(-13.9), l.label.length * 78), CELL_H - 100);
    // Distance ticks every metre.
    g.fillStyle = '#9aa0a4';
    for (let x = -14; x < 5; x++) g.fillRect(m(x), y + CELL_H - 12, 3, x % 5 === 0 ? 12 : 7);
    // Hazard zone in front of the barrier, or a dashed middle line on the road lanes.
    if (!l.road) {
      g.save();
      g.beginPath();
      g.rect(m(5.2), y, m(8.4) - m(5.2), CELL_H);
      g.clip();
      g.fillStyle = YELLOW;
      g.fillRect(m(5.2), y, m(8.4) - m(5.2), CELL_H);
      g.fillStyle = INK;
      for (let k = -4; k < 12; k++) {
        g.beginPath();
        const x = m(5.2) + k * 56;
        g.moveTo(x, y + CELL_H);
        g.lineTo(x + 28, y + CELL_H);
        g.lineTo(x + 28 + CELL_H * 0.7, y);
        g.lineTo(x + CELL_H * 0.7, y);
        g.fill();
      }
      g.restore();
    } else {
      g.fillStyle = INK;
      for (let x = -2; x < 8; x += 1.6) g.fillRect(m(x), y + CELL_H / 2 - 3, m(0.8) - m(0), 6);
    }
    g.restore();
  });
  return c;
}

/** Simple signs, one per trap. Drawn as shapes, so they read from far away. */
export function barrierAtlas(kind: string): HTMLCanvasElement {
  const N = 256;
  const [c, g] = canvas(N * 5, N * 2);
  const cell = (i: number, fn: () => void, bg = '#ffffff') => {
    g.save();
    g.translate((i % 5) * N, Math.floor(i / 5) * N);
    g.beginPath();
    g.rect(0, 0, N, N);
    g.clip();
    g.fillStyle = bg;
    g.fillRect(0, 0, N, N);
    g.fillStyle = INK;
    g.strokeStyle = INK;
    g.lineWidth = 16;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    fn();
    g.restore();
  };
  const line = (...p: number[]) => { g.beginPath(); g.moveTo(p[0], p[1]); for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
  if (kind === 'chat') {
  // Chat 1: two arrows that swap places
  cell(0, () => { g.fillStyle = YELLOW; g.fillRect(0, 0, N, N); line(48, 92, 196, 92); line(160, 58, 198, 92, 160, 126); line(208, 166, 60, 166); line(96, 132, 58, 166, 96, 200); }, YELLOW);
  // 2 a crown
  cell(1, () => { g.fillStyle = YELLOW; g.beginPath(); g.moveTo(52, 176); g.lineTo(44, 84); g.lineTo(92, 124); g.lineTo(128, 64); g.lineTo(164, 124); g.lineTo(212, 84); g.lineTo(204, 176); g.closePath(); g.fill(); g.stroke(); });
  // 3 an open rule book
  cell(2, () => { g.fillStyle = YELLOW; g.fillRect(36, 64, 92, 128); g.fillRect(128, 64, 92, 128); g.strokeRect(36, 64, 92, 128); g.strokeRect(128, 64, 92, 128); g.lineWidth = 10; line(58, 98, 106, 98); line(58, 128, 106, 128); line(150, 98, 198, 98); line(150, 128, 198, 128); line(150, 158, 178, 158); });
  // 4 two people
  cell(3, () => { for (const [x, col] of [[92, INK], [166, RED]] as const) { g.fillStyle = col; g.beginPath(); g.arc(x, 92, 28, 0, 7); g.fill(); g.beginPath(); g.arc(x, 206, 48, Math.PI, 0); g.fill(); } });
  // 5 a price tag
  cell(4, () => { g.save(); g.translate(128, 128); g.rotate(-0.5); g.fillStyle = YELLOW; g.beginPath(); g.moveTo(-92, 0); g.lineTo(-50, -52); g.lineTo(92, -52); g.lineTo(92, 52); g.lineTo(-50, 52); g.closePath(); g.fill(); g.stroke(); g.fillStyle = INK; g.beginPath(); g.arc(-48, 0, 12, 0, 7); g.fill(); fitText(g, '1', 6, -34, 40, 68); g.restore(); });
  // 6 a ghost
  cell(5, () => { g.fillStyle = '#ffffff'; g.beginPath(); g.arc(128, 112, 66, Math.PI, 0); g.lineTo(194, 208); g.lineTo(166, 184); g.lineTo(147, 208); g.lineTo(128, 184); g.lineTo(109, 208); g.lineTo(90, 184); g.lineTo(62, 208); g.closePath(); g.fill(); g.stroke(); g.fillStyle = INK; g.beginPath(); g.arc(106, 112, 11, 0, 7); g.arc(150, 112, 11, 0, 7); g.fill(); }, '#7d8488');
  // 7 a deck chair
  cell(6, () => { g.fillStyle = YELLOW; g.beginPath(); g.arc(188, 66, 28, 0, 7); g.fill(); line(56, 84, 106, 160, 186, 160); line(74, 204, 128, 110); line(180, 204, 146, 160); });
  // 8 a loud speaker
  cell(7, () => { g.fillStyle = RED; g.beginPath(); g.moveTo(56, 106); g.lineTo(98, 106); g.lineTo(162, 60); g.lineTo(162, 196); g.lineTo(98, 150); g.lineTo(56, 150); g.closePath(); g.fill(); g.stroke(); line(192, 92, 216, 78); line(196, 128, 224, 128); line(192, 164, 216, 178); });
  // 9 a warning triangle
  cell(8, () => { g.fillStyle = YELLOW; g.beginPath(); g.moveTo(128, 40); g.lineTo(220, 200); g.lineTo(36, 200); g.closePath(); g.fill(); g.stroke(); line(128, 98, 128, 142); g.fillStyle = INK; g.beginPath(); g.arc(128, 172, 10, 0, 7); g.fill(); });
  // 10 angle brackets
  cell(9, () => { g.strokeStyle = '#45e08f'; g.lineWidth = 22; line(98, 72, 44, 128, 98, 184); line(158, 72, 212, 128, 158, 184); }, INK);
    return c;
  }
  // 1 a letter
  cell(0, () => { g.fillStyle = YELLOW; g.fillRect(40, 66, 176, 124); g.strokeRect(40, 66, 176, 124); line(40, 70, 128, 142, 216, 70); });
  // 2 a hammer
  cell(1, () => { g.save(); g.translate(128, 128); g.rotate(-0.7); g.fillStyle = '#8b5a2b'; g.fillRect(-12, -30, 24, 124); g.fillStyle = INK; g.fillRect(-62, -78, 124, 54); g.restore(); });
  // 3 a crown on a badge
  cell(2, () => { g.fillStyle = YELLOW; g.beginPath(); g.moveTo(52, 176); g.lineTo(44, 84); g.lineTo(92, 124); g.lineTo(128, 64); g.lineTo(164, 124); g.lineTo(212, 84); g.lineTo(204, 176); g.closePath(); g.fill(); g.stroke(); });
  // 4 a gear with a bite
  cell(3, () => { g.save(); g.translate(128, 128); for (let i = 0; i < 8; i++) { g.rotate(Math.PI / 4); g.fillRect(-18, -92, 36, 40); } g.beginPath(); g.arc(0, 0, 66, 0, Math.PI * 2); g.fill(); g.fillStyle = '#ffffff'; g.beginPath(); g.arc(0, 0, 26, 0, Math.PI * 2); g.fill(); g.restore(); g.fillStyle = RED; g.beginPath(); g.arc(196, 62, 34, 0, Math.PI * 2); g.fill(); });
  // 5 a prompt
  cell(4, () => { g.strokeStyle = '#45e08f'; g.lineWidth = 22; line(56, 76, 112, 128, 56, 180); line(132, 184, 204, 184); }, INK);
  // 6 a sticky note
  cell(5, () => { g.fillStyle = YELLOW; g.beginPath(); g.moveTo(52, 48); g.lineTo(204, 48); g.lineTo(204, 160); g.lineTo(160, 208); g.lineTo(52, 208); g.closePath(); g.fill(); g.lineWidth = 12; line(80, 92, 176, 92); line(80, 126, 176, 126); line(80, 160, 132, 160); });
  // 7 a robot face
  cell(6, () => { g.fillStyle = '#cfd4d7'; g.beginPath(); g.roundRect(54, 78, 148, 118, 20); g.fill(); g.stroke(); g.fillStyle = RED; g.beginPath(); g.arc(100, 128, 15, 0, 7); g.arc(156, 128, 15, 0, 7); g.fill(); g.lineWidth = 10; line(98, 168, 158, 168); line(128, 78, 128, 44); });
  // 8 dominoes
  cell(7, () => { for (let i = 0; i < 4; i++) { g.save(); g.translate(62 + i * 46, 196); g.rotate(0.12 + (3 - i) * 0.17); g.fillStyle = i % 2 ? YELLOW : INK; g.fillRect(-14, -124, 28, 124); g.lineWidth = 6; g.strokeRect(-14, -124, 28, 124); g.restore(); } });
  // 9 a tunnel that is only painted on
  cell(8, () => { g.fillStyle = '#7d8488'; g.fillRect(0, 0, N, N); g.fillStyle = INK; g.beginPath(); g.arc(128, 136, 92, Math.PI, 0); g.lineTo(220, 256); g.lineTo(36, 256); g.fill(); g.fillStyle = '#ffffff'; g.beginPath(); g.moveTo(122, 150); g.lineTo(134, 150); g.lineTo(150, 256); g.lineTo(106, 256); g.fill(); });
  // 10 a stop sign
  cell(9, () => { g.fillStyle = RED; g.beginPath(); for (let i = 0; i < 8; i++) { const a = Math.PI / 8 + (i * Math.PI) / 4; g.lineTo(128 + Math.cos(a) * 98, 128 + Math.sin(a) * 98); } g.closePath(); g.fill(); g.fillStyle = '#ffffff'; fitText(g, 'STOP', 58, 102, 140, 52); });
  return c;
}

/** The dummy's head, with a target on each temple. */
export function headTexture(): HTMLCanvasElement {
  const [c, g] = canvas(512, 256);
  g.fillStyle = ORANGE;
  g.fillRect(0, 0, 512, 256);
  for (const x of [0, 128, 256, 384, 512]) roundel(g, x, 118, 40);
  return c;
}

export function dustTexture(): HTMLCanvasElement {
  const [c, g] = canvas(128, 128);
  const r = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  r.addColorStop(0, 'rgba(255,255,255,.95)');
  r.addColorStop(0.45, 'rgba(255,255,255,.55)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return c;
}

export function shadowTexture(): HTMLCanvasElement {
  const [c, g] = canvas(256, 128);
  g.filter = 'blur(12px)';
  g.fillStyle = 'rgba(0,0,0,.85)';
  g.beginPath();
  g.roundRect(34, 30, 188, 68, 22);
  g.fill();
  return c;
}

/** The big lettering on the back wall. */
export function wallTexture(): HTMLCanvasElement {
  const [c, g] = canvas(2048, 256);
  g.clearRect(0, 0, 2048, 256);
  g.fillStyle = INK;
  fitText(g, 'Crash Test', 10, 24, 2020, 200);
  return c;
}
