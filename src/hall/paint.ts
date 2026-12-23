// Colours, and everything that is drawn on a canvas and used as a texture. Black and white, with one rule: colour only
// appears when something breaks.
import * as THREE from 'three';

export const WHITE = '#ffffff';
export const RED = '#ff4438';
// The glow adds itself to the frame, so the amber starts darker than it looks.
export const AMBER = '#ff8a14';
export const INK = '#0a0a0b';
export const FONT = '"TASA Orbiter", Inter, "Helvetica Neue", Arial, sans-serif';

/** Finishes for the cars. Quiet ones, so the light does the talking. */
export const FINISH = { pearl: '#c8cbd0', platinum: '#a9aeb6', silver: '#8b9098', graphite: '#555960', midnight: '#3a4a66', forest: '#38564c', wine: '#66303a', sand: '#a3977f' } as const;

/** Cars from older versions wore loud colours. They get the finish that comes closest. */
const OLD: Record<string, string> = { '#f2c200': FINISH.silver, '#1f5fd6': FINISH.midnight, '#e5261f': FINISH.graphite, '#0b9e5a': FINISH.platinum, '#2f6fdb': FINISH.midnight, '#7a4fd0': FINISH.wine, '#11a3b5': FINISH.forest, '#f26a1b': FINISH.sand };
export const finish = (hex: string): string => OLD[hex.toLowerCase()] ?? hex;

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

/** The sign of the product: the target that is stuck on a car to follow it on film, cut down to its two quarters. */
export function sign(g: CanvasRenderingContext2D, x: number, y: number, r: number, color = WHITE): void {
  g.fillStyle = color;
  for (const a of [-Math.PI / 2, Math.PI / 2]) {
    g.beginPath();
    g.moveTo(x, y);
    g.arc(x, y, r, a, a + Math.PI / 2);
    g.closePath();
    g.fill();
  }
}

export interface Livery {
  body: string;
  /** The repaired car wears a metal bar over its nose. */
  armor: boolean;
  /** Kept for older callers. */
  trim?: string;
  code?: string;
}

/** x runs along the car. v runs from the left sill over the top to the right sill. */
export const BODY = { L: 2.2, side: 0.23, top: 0.54, W: 1024, H: 512 };

export function bodyTexture(l: Livery): HTMLCanvasElement {
  const [c, g] = canvas(BODY.W, BODY.H);
  const px = (x: number) => ((x + BODY.L) / (2 * BODY.L)) * BODY.W;
  const S = BODY.side * BODY.H;
  g.fillStyle = finish(l.body);
  g.fillRect(0, 0, BODY.W, BODY.H);
  for (const right of [false, true]) {
    g.save();
    if (right) {
      g.translate(0, BODY.H);
      g.scale(1, -1);
    }
    // The skirt is dark, so the body seems to float.
    g.fillStyle = '#060607';
    g.fillRect(0, 0, BODY.W, S * 0.13);
    g.strokeStyle = 'rgba(0,0,0,.6)';
    g.lineWidth = 2;
    for (const x of [0.66, -0.36]) {
      g.beginPath();
      g.moveTo(px(x), S * 0.13);
      g.lineTo(px(x - 0.03), S * 0.98);
      g.stroke();
    }
    g.beginPath();
    g.moveTo(px(-1.2), S * 0.98);
    g.quadraticCurveTo(px(-0.98), S * 0.7, px(-0.9), S * 0.13);
    g.stroke();
    // Flush handles.
    g.fillStyle = 'rgba(0,0,0,.4)';
    g.fillRect(px(-0.3), S * 0.79, px(0.2) - px(0), 3);
    g.fillRect(px(-1.02), S * 0.79, px(0.2) - px(0), 3);
    g.restore();
  }
  // The line around the hood.
  g.strokeStyle = 'rgba(0,0,0,.45)';
  g.lineWidth = 2;
  const T = BODY.top * BODY.H;
  g.beginPath();
  g.moveTo(px(0.95), S + T * 0.1);
  g.lineTo(px(1.98), S + T * 0.14);
  g.lineTo(px(2.04), S + T * 0.5);
  g.lineTo(px(1.98), S + T * 0.86);
  g.lineTo(px(0.95), S + T * 0.9);
  g.stroke();
  return c;
}

/** The glass house. The frame of the windows has the colour of the body, the rest is dark glass. */
export function glassTexture(l: Livery): HTMLCanvasElement {
  const [c, g] = canvas(1024, 512);
  g.fillStyle = '#070809';
  g.fillRect(0, 0, 1024, 512);
  // x runs from the tail to the windscreen, y from the left edge over the roof to the right edge.
  g.strokeStyle = finish(l.body);
  g.lineWidth = 17;
  for (const s of [1, -1]) {
    const y = (u: number) => 256 + s * u * 256;
    g.beginPath();
    g.moveTo(10, y(0.99));
    g.bezierCurveTo(180, y(0.86), 330, y(0.8), 520, y(0.79));
    g.bezierCurveTo(700, y(0.785), 850, y(0.86), 1015, y(0.985));
    g.stroke();
    g.fillStyle = finish(l.body);
    // The panel behind the rear door.
    g.beginPath();
    g.moveTo(10, y(1));
    g.lineTo(250, y(1));
    g.quadraticCurveTo(300, y(0.9), 330, y(0.8));
    g.quadraticCurveTo(170, y(0.86), 10, y(0.98));
    g.fill();
  }
  return c;
}

/** The numbers 1 to 12, thin and white, four in a row. For roofs and for the walls at the end of each lane. */
export function numbers(): HTMLCanvasElement {
  const N = 256;
  const [c, g] = canvas(N * 4, N * 3);
  g.fillStyle = WHITE;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = '500 176px ' + FONT;
  for (let i = 0; i < 12; i++) {
    const m = g.measureText(String(i + 1));
    g.fillText(String(i + 1), (i % 4) * N + N / 2, Math.floor(i / 4) * N + N / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  }
  return c;
}

export function wheelTexture(): HTMLCanvasElement {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#0b0b0c';
  g.fillRect(0, 0, 256, 256);
  g.translate(128, 128);
  g.fillStyle = '#7b8088';
  g.beginPath();
  g.arc(0, 0, 96, 0, 7);
  g.fill();
  g.fillStyle = '#101112';
  for (let i = 0; i < 7; i++) {
    g.save();
    g.rotate((i * Math.PI * 2) / 7);
    g.beginPath();
    g.moveTo(-6, -30);
    g.quadraticCurveTo(-26, -60, -22, -88);
    g.quadraticCurveTo(4, -94, 24, -84);
    g.quadraticCurveTo(6, -56, 8, -30);
    g.closePath();
    g.fill();
    g.restore();
  }
  g.strokeStyle = '#c9cdd3';
  g.lineWidth = 3;
  g.beginPath();
  g.arc(0, 0, 95, 0, 7);
  g.stroke();
  g.fillStyle = '#17181a';
  g.beginPath();
  g.arc(0, 0, 20, 0, 7);
  g.fill();
  return c;
}

/** Light around a frame of light, blurred. */
export function frameGlow(w: number, h: number, room: number): HTMLCanvasElement {
  const k = 512 / (w + room * 2);
  const [c, g] = canvas(512, Math.round((h + room * 2) * k));
  g.strokeStyle = WHITE;
  for (const [blur, line, alpha] of [[34, 0.26, 0.55], [14, 0.13, 0.5], [5, 0.07, 0.6]] as const) {
    g.filter = 'blur(' + blur + 'px)';
    g.globalAlpha = alpha;
    g.lineWidth = line * k;
    g.strokeRect(room * k, room * k, w * k, h * k);
  }
  return c;
}

/** A soft spot of light. "long" stretches it, for the light in front of a car. */
export function pool(long = false): HTMLCanvasElement {
  const [c, g] = canvas(256, 256);
  if (long) {
    // Bright at the left edge, gone at the right one.
    for (let x = 0; x < 256; x++) {
      const a = Math.min(1, x / 10) * (1 - x / 256) ** 2.2;
      const s = 40 + x * 0.36;
      const r = g.createLinearGradient(0, 128 - s, 0, 128 + s);
      r.addColorStop(0, 'rgba(255,255,255,0)');
      r.addColorStop(0.5, 'rgba(255,255,255,' + a.toFixed(3) + ')');
      r.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = r;
      g.fillRect(x, 0, 1, 256);
    }
    return c;
  }
  const r = g.createRadialGradient(128, 128, 2, 128, 128, 126);
  for (let i = 0; i <= 10; i++) r.addColorStop(i / 10, 'rgba(255,255,255,' + ((1 - i / 10) ** 2.4).toFixed(3) + ')');
  g.fillStyle = r;
  g.fillRect(0, 0, 256, 256);
  return c;
}

/** The glow of the light bar on a car: thin, wide and soft. */
export function barGlow(): HTMLCanvasElement {
  const [c, g] = canvas(512, 256);
  g.fillStyle = WHITE;
  for (const [blur, a, w, h] of [[42, 0.5, 300, 26], [16, 0.55, 340, 12], [5, 0.7, 356, 5]] as const) {
    g.filter = 'blur(' + blur + 'px)';
    g.globalAlpha = a;
    g.fillRect(256 - w / 2, 128 - h / 2, w, h);
  }
  return c;
}

export function dustTexture(): HTMLCanvasElement {
  const [c, g] = canvas(128, 128);
  const r = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  r.addColorStop(0, 'rgba(255,255,255,.7)');
  r.addColorStop(0.45, 'rgba(255,255,255,.32)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return c;
}

export function shadowTexture(): HTMLCanvasElement {
  const [c, g] = canvas(256, 128);
  g.filter = 'blur(11px)';
  g.fillStyle = '#000';
  g.beginPath();
  g.roundRect(30, 30, 196, 68, 24);
  g.fill();
  return c;
}
