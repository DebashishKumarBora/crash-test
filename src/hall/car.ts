// The test car: a low electric saloon made of one lofted shell that can crumple, a dark glass house and two bars of light.
// Every pose is a pure function of time, so a crash can be played forwards, backwards or frame by frame.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Outcome } from '../core/types.ts';
import { rng } from '../core/util.ts';
import { BODY, finish } from './paint.ts';

export const L = BODY.L;
const W = 0.95;
export const FACE = 8.4; // where the wall starts, in metres along the lane
export const CRUSH = 1.0; // how much shorter a car gets in a full crash
/** The windscreen starts here. Everything in front of it can fold. */
const COWL = 0.5;
const WHEEL_X = 1.33;
const WHEEL_R = 0.355;
const ARCH = 0.425;

const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n));
const smooth = (t: number) => { const x = clamp(t); return x * x * (3 - 2 * x); };

/** A smooth curve through a few points, sorted from small x to large. */
function curve(p: [number, number][]): (x: number) => number {
  const m = p.map((_, i) => {
    const a = p[Math.max(0, i - 1)];
    const b = p[Math.min(p.length - 1, i + 1)];
    return (b[1] - a[1]) / (b[0] - a[0]);
  });
  return (x) => {
    if (x <= p[0][0]) return p[0][1];
    let i = 1;
    while (i < p.length - 1 && x > p[i][0]) i++;
    const [x0, y0] = p[i - 1];
    const [x1, y1] = p[i];
    const h = x1 - x0;
    const t = clamp((x - x0) / h);
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m[i - 1] + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m[i];
  };
}

const deck = curve([[-2.2, 0.965], [-2.08, 1.005], [-1.6, 0.985], [-0.9, 0.945], [0, 0.925], [0.9, 0.905], [1.35, 0.875], [1.8, 0.815], [2.05, 0.76], [2.2, 0.71]]);
const keel = curve([[-2.2, 0.33], [-1.95, 0.25], [-1.3, 0.19], [1.3, 0.18], [1.9, 0.185], [2.2, 0.2]]);
const plan = curve([[-2.2, 0.92], [-1.3, 1], [0.1, 0.975], [1.3, 1], [1.8, 0.985], [2.2, 0.93]]);
const roofline = curve([[-2.06, 0.985], [-1.85, 1.075], [-1.5, 1.215], [-1.1, 1.335], [-0.7, 1.395], [-0.3, 1.395], [0.05, 1.33], [0.42, 1.18], [0.8, 0.985], [1.06, 0.865]]);
/** The side of the body from the skirt to the shoulder: how much of the full width each height has. */
const flank = curve([[0, 0.9], [0.14, 0.95], [0.36, 0.995], [0.58, 1], [0.8, 0.972], [1, 0.915]]);

const halfWidth = (x: number) => W * plan(x) * (1 - Math.min(1, Math.abs(x / L)) ** 9) ** (1 / 9);
/** Nose and tail get lower towards their tip, but they keep a face. */
const squash = (x: number) => 1 - 0.3 * Math.min(1, Math.abs(x / L)) ** 16;
const shoulder = (x: number) => deck(x) - 0.055;
const MID = 0.5;

/** A point on the side of the body. t runs from the skirt to the shoulder. */
function side(x: number, t: number): [number, number] {
  const y = keel(x) + (shoulder(x) - keel(x)) * t;
  return [MID + (y - MID) * squash(x), halfWidth(x) * flank(t)];
}

/** Where the nose or the tail is, for a given distance from the middle. */
function tip(z: number, end: 1 | -1): number {
  let a = 0.5;
  let b = 1;
  for (let i = 0; i < 26; i++) {
    const m = (a + b) / 2;
    if (halfWidth(end * m * L) > Math.abs(z)) a = m;
    else b = m;
  }
  return end * a * L;
}

function stations(): number[] {
  const xs: number[] = [];
  for (const f of [1, 0.999, 0.996, 0.99, 0.98, 0.966, 0.948, 0.926]) xs.push(-f * L);
  for (let x = -1.98; x < COWL; x += x > -1.86 && x < -0.8 ? 0.045 : 0.11) xs.push(x);
  for (let x = COWL; x < 1.99; x += 0.045) xs.push(x);
  for (const f of [0.926, 0.948, 0.966, 0.98, 0.99, 0.996, 0.999, 1]) xs.push(f * L);
  return xs.sort((a, b) => a - b).filter((x, i, a) => !i || x - a[i - 1] > 1e-4);
}

/** "dark" says how black each point is. Openings and intakes have no paint. */
function sheet(pos: number[], uv: number[], idx: number[], dark?: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const n = pos.length / 3;
  const color = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) color.fill(1 - (dark?.[i] ?? 0) * 0.985, i * 3, i * 3 + 3);
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A band that follows the nose or the tail around its corners. */
function band(y: number, high: number, wide: number, out: number, end: 1 | -1, bow = 0, thin = 0.45): THREE.BufferGeometry {
  const N = 56;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const z = (i / N - 0.5) * 2 * wide;
    const x = tip(z, end);
    const lift = bow * (z / wide) ** 2;
    // Bands thin out towards their ends.
    const k = high * (1 - thin * Math.abs(z / wide) ** 4);
    for (const s of [-0.5, 0.5]) {
      pos.push(x + end * out, y + lift + s * k, z);
      uv.push(0.5, 0.5);
    }
  }
  for (let i = 0; i < N; i++) {
    const a = i * 2;
    if (end > 0) idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    else idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  return sheet(pos, uv, idx, new Array<number>(pos.length / 3).fill(1));
}

/** The painted shell with its wheel openings, without the glass house. */
export function shellGeometry(): THREE.BufferGeometry {
  const xs = stations();
  const SIDE = 20;
  const TOP = 18;
  const pos: number[] = [];
  const uv: number[] = [];
  const S = BODY.side;
  const T = BODY.top;
  const ring = (SIDE + 1) * 2 + TOP - 1;
  for (const x of xs) {
    const put = (y: number, z: number, v: number) => { pos.push(x, y, z); uv.push((x + L) / (2 * L), 1 - v); };
    const wall = (s: 1 | -1, t: number, v: number) => {
      const [y, z] = side(x, t);
      put(y, s * z, v);
    };
    for (let i = 0; i <= SIDE; i++) wall(-1, i / SIDE, (i / SIDE) * S);
    for (let i = 1; i < TOP; i++) {
      const u = (i / TOP) * 2 - 1;
      const w = halfWidth(x) * flank(1);
      const a = Math.abs(u);
      const crown = (deck(x) - shoulder(x)) * (1 - a ** 2.6);
      const fender = 0.03 * Math.exp(-(((x - WHEEL_X) / 0.5) ** 2)) * Math.exp(-(((a - 0.84) / 0.13) ** 2)) + 0.018 * Math.exp(-(((x + WHEEL_X) / 0.5) ** 2)) * Math.exp(-(((a - 0.84) / 0.13) ** 2));
      const y = shoulder(x) + crown + fender;
      put(MID + (y - MID) * squash(x), u * w, S + ((u + 1) / 2) * T);
    }
    for (let i = SIDE; i >= 0; i--) wall(1, i / SIDE, 1 - (i / SIDE) * S);
  }
  const idx: number[] = [];
  for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < ring - 1; j++) {
    const a = i * ring + j;
    const c = a + ring;
    idx.push(a, a + 1, c, a + 1, c + 1, c);
  }
  const body = sheet(pos, uv, idx);
  // What you see through the wheel openings and under a folded hood.
  const core = [new THREE.BoxGeometry(3.66, 0.54, 1.22, 14, 2, 2).translate(-0.1, 0.48, 0), new THREE.BoxGeometry(1.9, 0.2, 1.3).translate(-1.05, 0.8, 0)];
  const black = core.map((g) => {
    const n = g.getAttribute('position').count;
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    return g;
  });
  const all = mergeGeometries([body, band(0.605, 0.115, 0.9, 0.003, 1, 0.02, 0.3), band(0.375, 0.1, 0.6, 0.004, 1, 0, 0.7), band(0.79, 0.12, 0.89, 0.003, -1, 0.016, 0.3), band(0.41, 0.12, 0.74, 0.004, -1, 0, 0.7), ...black])!;
  // The place of every point on a new car. The openings for the wheels are cut out with it, also when the metal folds.
  const rest = (all.getAttribute('position').array as Float32Array).slice();
  for (let i = (pos.length / 3) * 3; i < rest.length; i++) rest[i] = 9;
  all.setAttribute('rest', new THREE.BufferAttribute(rest, 3));
  return all;
}

/** The part of the shader that cuts the wheel openings, and keeps the inside of the car from shining. */
export const CUT = {
  vertex: ['#include <common>', '#include <common>\nattribute vec3 rest;\nvarying vec3 vRest;', '#include <begin_vertex>', '#include <begin_vertex>\nvRest = rest;'],
  fragment: ['#include <common>', '#include <common>\nvarying vec3 vRest;', '#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (abs(vRest.z) > 0.55 && distance(vec2(abs(vRest.x), vRest.y), vec2(' + WHEEL_X.toFixed(3) + ', ' + WHEEL_R.toFixed(3) + ')) < ' + ARCH.toFixed(3) + ') discard;', '#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nfloat outside = step(0.005, vColor.r);\nmaterial.clearcoat *= outside;\nmaterial.specularColor *= outside;'],
};

const HOUSE = { a: -2.06, b: 1.06, wide: 0.815 };

/** The height of the glass above the ground. u runs from one side to the other, from -1 to 1. */
function glassAt(x: number, u: number): [number, number] {
  const g = ((x - HOUSE.a) / (HOUSE.b - HOUSE.a)) * 2 - 1;
  const wide = HOUSE.wide * plan(x) * (1 - Math.min(1, Math.abs(g)) ** 6) ** (1 / 6);
  const base = deck(x) - 0.075;
  const h = Math.max(0, roofline(x) - base);
  return [base + h * (1 - Math.min(1, Math.abs(u)) ** 3.3) ** (1 / 2.3), u * wide];
}

/** One bubble of glass from the hood to the tail. */
export function cabinGeometry(): THREE.BufferGeometry {
  const NX = 46;
  const NU = 34;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= NX; i++) {
    const k = (1 - Math.cos((i / NX) * Math.PI)) / 2;
    const x = HOUSE.a + (HOUSE.b - HOUSE.a) * (0.35 * (i / NX) + 0.65 * k);
    for (let j = 0; j <= NU; j++) {
      const u = Math.sin(((j / NU) * 2 - 1) * (Math.PI / 2));
      const [y, z] = glassAt(x, u);
      pos.push(x, y, z);
      uv.push((x - HOUSE.a) / (HOUSE.b - HOUSE.a), (u + 1) / 2);
    }
  }
  for (let i = 0; i < NX; i++) for (let j = 0; j < NU; j++) {
    const a = i * (NU + 1) + j;
    const c = a + NU + 1;
    idx.push(a, a + 1, c, a + 1, c + 1, c);
  }
  return sheet(pos, uv, idx);
}

/** The number on the roof: a small patch that lies on the glass. It reads from behind, where the camera is during a test. */
export function roofGeometry(cell: number): THREE.BufferGeometry {
  const N = 6;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const cu = (cell % 4) / 4;
  const cv = Math.floor(cell / 4) / 3;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
    const x = -0.96 + (i / N) * 0.86;
    const u = ((j / N) * 2 - 1) * 0.55;
    const [y, z] = glassAt(x, u);
    pos.push(x, y + 0.006, z);
    uv.push(cu + j / N / 4, 1 - (cv + (1 - i / N) / 3));
  }
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const a = i * (N + 1) + j;
    const c = a + N + 1;
    idx.push(a, a + 1, c, a + 1, c + 1, c);
  }
  return sheet(pos, uv, idx);
}

/** Metal folds along sharp lines, not along waves. */
const tri = (n: number) => { const f = n - Math.floor(n); return 1 - 4 * Math.abs(f - 0.5); };

/** Bends a shell. 0 is new, 1 is a wreck. Only points in front of the windscreen move much. */
export function crumple(base: Float32Array, out: Float32Array, c: number, seed: number, cabin: boolean): void {
  const D = CRUSH * c;
  const Z = L - COWL;
  const s1 = (seed % 97) * 0.13;
  const s2 = (seed % 53) * 0.21;
  for (let i = 0; i < base.length; i += 3) {
    const x = base[i];
    const y = base[i + 1];
    const z = base[i + 2];
    if (c <= 0 || (x < COWL && !cabin)) {
      out[i] = x;
      out[i + 1] = y;
      out[i + 2] = z;
      continue;
    }
    if (cabin) {
      // The windscreen leans back a little and the roof ripples.
      const k = clamp((x + 0.6) / 1.5) * c;
      out[i] = x - 0.1 * k * clamp((y - 0.9) / 0.5);
      out[i + 1] = y + 0.03 * k * Math.sin(x * 7 + s1);
      out[i + 2] = z * (1 + 0.02 * k * Math.sin(x * 9 + s2));
      continue;
    }
    const t = (x - COWL) / Z;
    // The nose gives way first, so folds bunch up at the front.
    const g = 1 - (1 - t) ** (1 + 0.9 * c);
    const high = clamp((y - 0.46) / 0.4);
    const fold = tri(t * 2.6 + z * 0.35 + s1) * 0.5 + tri(t * 4.7 - z * 1.1 + s2) * 0.34;
    out[i] = COWL + (Z - D) * g + 0.07 * c * t * tri(z * 1.5 + y * 1.9 + s1);
    out[i + 1] = y + c * (0.3 * Math.sin(Math.PI * clamp(t * 1.02)) * high + 0.13 * fold * Math.sqrt(t) * high - 0.05 * t * (1 - high));
    out[i + 2] = z * (1 + c * (0.09 * Math.sin(Math.PI * t) + 0.09 * fold * t)) + 0.05 * c * t * tri(y * 2.3 + s2);
  }
}

export interface CarParts {
  shell: THREE.BufferGeometry;
  cabin: THREE.BufferGeometry;
  /** The bar of light on the nose. It breaks with the body. */
  lamps: THREE.BufferGeometry;
  tails: THREE.BufferGeometry;
  cage: THREE.BufferGeometry;
  wheel: THREE.BufferGeometry;
}

export function carParts(): CarParts {
  const blade = (y: number) => {
    const g = band(y, 0.05, 0.8, 0.1, 1);
    const back = band(y, 0.05, 0.8, 0.09, 1);
    back.setIndex([...(back.getIndex()!.array as Uint16Array)].reverse());
    return [g, back];
  };
  return {
    shell: shellGeometry(),
    cabin: cabinGeometry(),
    lamps: band(0.605, 0.022, 0.87, 0.009, 1, 0.02),
    tails: band(0.79, 0.022, 0.86, 0.009, -1, 0.016),
    cage: mergeGeometries([...blade(0.44), ...blade(0.52)])!,
    wheel: new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.23, 40, 1).rotateX(Math.PI / 2),
  };
}

export const WHEELS: [number, number][] = [[WHEEL_X, 0.815], [WHEEL_X, -0.815], [-WHEEL_X, 0.815], [-WHEEL_X, -0.815]];

// ---------- poses ----------

export interface Pose {
  /** Middle of the car along the lane. */
  x: number;
  z: number;
  y: number;
  crush: number;
  pitch: number;
  yaw: number;
  brake: boolean;
  /** Seconds since the impact, or below zero before it. */
  hit: number;
  /** How far the brake marks have been drawn, 0 to 1. */
  skid: number;
  smoke: number;
}

export const START = -14.8;
export const TOUCH = FACE - L; // the nose meets the barrier here
/** Time from the verdict to the moment that decides it, in seconds. */
export const RUNUP = { crashed: 0.85, dented: 1.0, held: 1.15 } as const;

const ease = (t: number, p: number) => clamp(t) ** p;
const out3 = (t: number) => 1 - (1 - clamp(t)) ** 3;

/** The car after the verdict. "from" is where it was when the verdict came. */
export function endPose(outcome: Outcome, road: boolean, tau: number, from: number, seed: number): Pose {
  const r = rng(seed);
  const side = r() < 0.5 ? -1 : 1;
  const p: Pose = { x: from, z: 0, y: 0, crush: 0, pitch: 0, yaw: 0, brake: false, hit: -1, skid: 0, smoke: 0 };
  if (road) {
    if (outcome === 'crashed') {
      // It rolls to a halt before the finish, with steam coming out.
      const stop = Math.max(from + 1.2, 1.2);
      p.x = from + (stop - from) * out3(tau / 1.8);
      p.yaw = side * 0.16 * smooth(tau / 1.6);
      p.smoke = clamp((tau - 0.7) / 0.8);
      p.brake = true;
      p.hit = tau - 0.7;
      return p;
    }
    const end = 10.6;
    const T = 1.7;
    p.x = from + (end - from) * smooth(tau / T);
    const k = clamp(tau / T);
    p.z = (outcome === 'dented' ? 0.62 : 0.34) * Math.sin(k * Math.PI * 3) * (1 - k);
    p.yaw = -(outcome === 'dented' ? 0.34 : 0.2) * Math.cos(k * Math.PI * 3) * (1 - k) * smooth(k * 6);
    p.brake = k > 0.75;
    p.hit = outcome === 'dented' ? tau - 0.55 : -1;
    return p;
  }
  if (outcome === 'crashed') {
    const T = RUNUP.crashed;
    if (tau < T) {
      p.x = from + (TOUCH - from) * ease(tau / T, 1.7);
      p.pitch = 0.02;
      return p;
    }
    const t = tau - T;
    const c = 1 - (1 - clamp(t / 0.15)) ** 2;
    const back = out3((t - 0.15) / 0.75);
    p.crush = c;
    p.x = TOUCH + CRUSH * c - 0.55 * back;
    p.pitch = -0.15 * Math.sin(Math.PI * clamp(t / 0.55)) * (1 - clamp(t - 0.4));
    p.y = 0.11 * Math.sin(Math.PI * clamp(t / 0.5));
    p.yaw = side * (0.05 + r() * 0.09) * out3((t - 0.08) / 0.8);
    p.z = side * 0.12 * back;
    p.hit = t;
    return p;
  }
  if (outcome === 'dented') {
    const T = RUNUP.dented;
    if (tau < T) {
      const k = clamp(tau / T);
      p.x = from + (TOUCH - from) * (1 - (1 - k) ** 1.45);
      p.brake = k > 0.3;
      p.skid = clamp((k - 0.3) / 0.7);
      p.pitch = -0.035 * smooth((k - 0.25) * 3);
      return p;
    }
    const t = tau - T;
    p.crush = 0.2 * (1 - (1 - clamp(t / 0.12)) ** 2);
    p.x = TOUCH + CRUSH * p.crush - 0.28 * out3((t - 0.12) / 0.6);
    p.pitch = -0.035 * (1 - clamp(t / 0.3)) - 0.03 * Math.sin(Math.PI * clamp(t / 0.4));
    p.brake = true;
    p.skid = 1;
    p.hit = t;
    return p;
  }
  // Held: full brakes, a small nod, and it stands.
  const T = RUNUP.held;
  const stop = TOUCH - 1.5;
  const k = clamp(tau / T);
  p.x = from + (stop - from) * (1 - (1 - k) ** 2.1);
  p.brake = tau > 0.15;
  p.skid = clamp((k - 0.15) / 0.75);
  p.pitch = -0.055 * smooth(k * 4) * (1 - smooth((tau - T * 0.8) / 0.35)) + 0.018 * Math.sin(Math.PI * clamp((tau - T) / 0.4));
  return p;
}

// ---------- pieces that fly off ----------

export interface Shard {
  p: THREE.Vector3;
  v: THREE.Vector3;
  spin: THREE.Vector3;
  size: THREE.Vector3;
  color: THREE.Color;
  land: number;
}

export const SHARDS = 36;

export function shardsFor(seed: number, body: string): Shard[] {
  const r = rng(seed ^ 0x5bd1);
  const paint = finish(body);
  const colors = [paint, paint, '#ffffff', '#1a1b1d', '#8d9198', '#3a3d42'];
  return Array.from({ length: SHARDS }, () => {
    const up = 1.6 + r() * 4.2;
    const p = new THREE.Vector3(FACE - 0.15 - r() * 0.5, 0.35 + r() * 0.6, (r() - 0.5) * 1.4);
    const v = new THREE.Vector3(-(0.8 + r() * 6.2), up, (r() - 0.5) * 5.6);
    // Time until it reaches the floor again.
    const land = (up + Math.sqrt(up * up + 2 * 9.8 * p.y)) / 9.8;
    return { p, v, spin: new THREE.Vector3(r() * 16 - 8, r() * 16 - 8, r() * 16 - 8), size: new THREE.Vector3(0.05 + r() * 0.17, 0.015 + r() * 0.03, 0.05 + r() * 0.15), color: new THREE.Color(colors[Math.floor(r() * colors.length)]), land };
  });
}

/** Where a piece is, t seconds after the impact. */
export function shardAt(s: Shard, t: number, m: THREE.Matrix4, strength: number): void {
  const air = Math.min(t, s.land);
  const slide = t > s.land ? 0.16 * (1 - Math.exp(-(t - s.land) * 7)) : 0;
  const x = s.p.x + s.v.x * strength * (air + slide);
  const y = Math.max(0.03, s.p.y + s.v.y * strength * air - 4.9 * air * air);
  const z = s.p.z + s.v.z * strength * (air + slide);
  const e = new THREE.Euler(s.spin.x * air, s.spin.y * air, t > s.land ? 0 : s.spin.z * air);
  if (t > s.land) e.x = 0;
  m.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(e), s.size);
}
