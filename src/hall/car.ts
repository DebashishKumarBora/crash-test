// The test car: one lofted shell that can crumple, a glass house with a crash dummy in it, and a face with two round lamps.
// Every pose is a pure function of time, so a crash can be played forwards, backwards or frame by frame.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Outcome } from '../core/types.ts';
import { rng } from '../core/util.ts';
import { BODY } from './paint.ts';

export const L = 1.8;
const W = 0.86;
const Y0 = 0.24;
export const FACE = 8.4; // where the barrier starts, in metres along the lane
export const CRUSH = 1.05; // how much shorter a car gets in a full crash

const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n));
const smooth = (t: number) => { const x = clamp(t); return x * x * (3 - 2 * x); };
const spow = (v: number, e: number) => Math.sign(v) * Math.abs(v) ** e;

function belt(x: number): number {
  if (x > 0.85) return 0.95 - 0.13 * smooth((x - 0.85) / 0.95);
  if (x < -1.35) return 0.95 + 0.03 * smooth((-1.35 - x) / 0.4);
  return 0.95;
}

function stations(): number[] {
  const ends = [1, 0.998, 0.992, 0.978, 0.955, 0.915];
  const mid: number[] = [];
  for (let i = -13; i <= 13; i++) mid.push(i * 0.066);
  return [...ends.map((x) => -x), ...mid, ...ends.slice().reverse()];
}

/** The painted shell without the cabin. */
export function shellGeometry(): THREE.BufferGeometry {
  const xs = stations();
  const S = BODY.side;
  const T = BODY.top;
  const vs: number[] = [];
  for (const t of [0, 0.12, 0.26, 0.42, 0.58, 0.74, 0.88, 0.96]) vs.push(t * S);
  for (let i = 0; i <= 14; i++) vs.push(S + (i / 14) * T);
  for (const t of [0.96, 0.88, 0.74, 0.58, 0.42, 0.26, 0.12, 0]) vs.push(1 - t * S);
  const pos: number[] = [];
  const uv: number[] = [];
  for (const f of xs) {
    const k = (1 - Math.abs(f) ** 7) ** (1 / 7);
    const hk = (1 - Math.abs(f) ** 9) ** (1 / 9);
    const w = W * k;
    const x = f * L;
    const h = belt(x) - Y0;
    for (const v of vs) {
      const left = v < S;
      const right = v > 1 - S;
      let y: number;
      let z: number;
      if (left || right) {
        const t = (left ? v : 1 - v) / S;
        y = Y0 + h * t;
        const bulge = 0.95 + 0.05 * Math.sin(Math.PI * clamp(t * 1.3)) - (t > 0.84 ? 0.05 * ((t - 0.84) / 0.16) ** 2 : 0);
        z = (left ? -1 : 1) * w * bulge;
      } else {
        const u = ((v - S) / T) * 2 - 1;
        z = u * w * 0.9;
        const edge = Math.max(0, (Math.abs(u) - 0.8) / 0.2);
        y = Y0 + h * (1.0 + 0.035 * (1 - u * u)) - 0.03 * edge * edge;
      }
      pos.push(x, 0.52 + (y - 0.52) * hk, z);
      uv.push((x + L) / (2 * L), 1 - v);
    }
  }
  const n = vs.length;
  const idx: number[] = [];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < n - 1; j++) {
      const a = i * n + j;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function ring(t: number, phi: number): [number, number, number] {
  const e = 0.34;
  const cx = -0.42 - 0.13 * t;
  const lx = 1.3 - 0.47 * t;
  const wz = 0.8 - 0.13 * t;
  return [cx + lx * spow(Math.cos(phi), e), 0.92 + 0.55 * t, wz * spow(Math.sin(phi), e)];
}

/** Angles that are evenly spaced along the edge of the cabin, starting at the left front corner. */
function evenAngles(n: number): number[] {
  const M = 2000;
  const len = [0];
  let p = ring(0.5, -Math.PI / 4);
  for (let i = 1; i <= M; i++) {
    const q = ring(0.5, -Math.PI / 4 + (i / M) * Math.PI * 2);
    len.push(len[i - 1] + Math.hypot(q[0] - p[0], q[2] - p[2]));
    p = q;
  }
  const out: number[] = [];
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const want = (i / n) * len[M];
    while (k < M && len[k] < want) k++;
    out.push(-Math.PI / 4 + (k / M) * Math.PI * 2);
  }
  return out;
}

/** Where the four corners of the cabin sit along its edge, from 0 to 1. The window picture uses the same numbers. */
export function cabinCorners(): [number, number, number, number] {
  const a = evenAngles(1000);
  const at = (deg: number) => a.findIndex((x) => x >= (deg * Math.PI) / 180) / 1000;
  return [0, at(45), at(135), at(225)];
}

/** Pillars and windows. */
export function cabinGeometry(): THREE.BufferGeometry {
  const N = 96;
  const ts = [0, 0.2, 0.4, 0.6, 0.8, 1];
  const pos: number[] = [];
  const uv: number[] = [];
  const angles = evenAngles(N);
  for (const t of ts) for (let i = 0; i <= N; i++) {
    const u = i / N;
    pos.push(...ring(t, angles[i]));
    uv.push(u, t);
  }
  const idx: number[] = [];
  for (let r = 0; r < ts.length - 1; r++) for (let i = 0; i < N; i++) {
    const a = r * (N + 1) + i;
    const c = a + N + 1;
    idx.push(a, c, a + 1, a + 1, c, c + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** The roof panel. Its texture is one cell of the roof picture, so the lane number is picked by index. */
export function roofGeometry(cell: number): THREE.BufferGeometry {
  const N = 48;
  const rs = [1.02, 0.97, 0.8, 0.55, 0.28, 0];
  const pos: number[] = [];
  const uv: number[] = [];
  const cu = (cell % 4) / 4;
  const cv = Math.floor(cell / 4) / 4;
  for (const r of rs) for (let i = 0; i <= N; i++) {
    const [x, y, z] = ring(1, (i / N) * Math.PI * 2);
    const px = -0.55 + (x + 0.55) * r;
    const pz = z * r;
    pos.push(px, y + (r > 1 ? -0.015 : 0.05 * (1 - r * r) + 0.012), pz);
    // The number reads from the side people look from.
    uv.push(cu + (((px + 0.55) / 1.7 + 0.5) * 1) / 4, 1 - (cv + ((pz / 1.38 + 0.5) * 1) / 4));
  }
  const idx: number[] = [];
  for (let r = 0; r < rs.length - 1; r++) for (let i = 0; i < N; i++) {
    const a = r * (N + 1) + i;
    const c = a + N + 1;
    idx.push(a, c, a + 1, a + 1, c, c + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Bends a shell. 0 is new, 1 is a wreck. Only points in front of the windscreen move much. */
export function crumple(base: Float32Array, out: Float32Array, c: number, seed: number, cabin: boolean): void {
  const D = CRUSH * c;
  const a = 0.38;
  const Z = L - a;
  const s1 = (seed % 97) * 0.13;
  const s2 = (seed % 53) * 0.21;
  for (let i = 0; i < base.length; i += 3) {
    const x = base[i];
    const y = base[i + 1];
    const z = base[i + 2];
    if (c <= 0 || (x < a && !cabin)) {
      out[i] = x;
      out[i + 1] = y;
      out[i + 2] = z;
      continue;
    }
    if (cabin) {
      // The front pillars lean back a little and the roof ripples.
      const k = clamp((x + 0.6) / 1.4) * c;
      out[i] = x - 0.1 * k * clamp((y - 0.9) / 0.5);
      out[i + 1] = y + 0.035 * k * Math.sin(x * 7 + s1);
      out[i + 2] = z * (1 + 0.02 * k * Math.sin(x * 9 + s2));
      continue;
    }
    const t = (x - a) / Z;
    // The nose gives way first, so folds bunch up at the front.
    const g = 1 - (1 - t) ** (1 + 0.9 * c);
    const high = clamp((y - 0.5) / 0.45);
    const fold = Math.sin(t * Math.PI * 4.2 + s1) * 0.5 + Math.sin(t * Math.PI * 7.4 + z * 3.1 + s2) * 0.32;
    out[i] = a + (Z - D) * g + 0.055 * c * t * Math.sin(z * 8 + y * 11 + s1);
    out[i + 1] = y + c * (0.4 * Math.sin(Math.PI * clamp(t * 1.06)) * high + 0.1 * fold * t * high - 0.05 * t * (1 - high));
    out[i + 2] = z * (1 + c * (0.13 * Math.sin(Math.PI * t) + 0.09 * fold * t)) + 0.05 * c * t * Math.sin(y * 13 + s2);
  }
}

function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}

export interface CarParts {
  shell: THREE.BufferGeometry;
  cabin: THREE.BufferGeometry;
  dark: THREE.BufferGeometry;
  back: THREE.BufferGeometry;
  lamps: THREE.BufferGeometry;
  tails: THREE.BufferGeometry;
  cage: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  torso: THREE.BufferGeometry;
  bag: THREE.BufferGeometry;
  wheel: THREE.BufferGeometry;
}

export function carParts(): CarParts {
  const lamp = (z: number) => new THREE.CylinderGeometry(0.125, 0.125, 0.05, 28).rotateZ(Math.PI / 2).translate(1.82, 0.66, z);
  /** A block with soft corners, for bumpers and the black face. */
  const panel = (w: number, h: number, d: number, x: number, y: number) => {
    const r = Math.min(h, d) * 0.42;
    const s = new THREE.Shape();
    s.moveTo(-d / 2 + r, -h / 2);
    s.lineTo(d / 2 - r, -h / 2);
    s.absarc(d / 2 - r, -h / 2 + r, r, -Math.PI / 2, 0, false);
    s.lineTo(d / 2, h / 2 - r);
    s.absarc(d / 2 - r, h / 2 - r, r, 0, Math.PI / 2, false);
    s.lineTo(-d / 2 + r, h / 2);
    s.absarc(-d / 2 + r, h / 2 - r, r, Math.PI / 2, Math.PI, false);
    s.lineTo(-d / 2, -h / 2 + r);
    s.absarc(-d / 2 + r, -h / 2 + r, r, Math.PI, Math.PI * 1.5, false);
    return new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 2, curveSegments: 6 }).translate(0, 0, -w / 2).rotateY(Math.PI / 2).translate(x, y, 0);
  };
  const pipe = (w: number, x: number, y: number) => new THREE.CapsuleGeometry(0.045, w, 4, 10).rotateX(Math.PI / 2).translate(x, y, 0);
  const post = (z: number, x: number, h: number, y: number) => new THREE.CapsuleGeometry(0.04, h, 4, 8).translate(x, y, z);
  const wheel = new THREE.CylinderGeometry(0.34, 0.34, 0.23, 28, 1).rotateX(Math.PI / 2);
  return {
    shell: shellGeometry(),
    cabin: cabinGeometry(),
    dark: mergeGeometries([panel(0.07, 0.25, 1.42, 1.785, 0.66), panel(0.14, 0.17, 1.62, 1.76, 0.36)])!,
    back: mergeGeometries([panel(0.07, 0.2, 1.42, -1.785, 0.72), panel(0.14, 0.17, 1.62, -1.76, 0.36)])!,
    lamps: mergeGeometries([lamp(-0.52), lamp(0.52)])!,
    tails: mergeGeometries([box(0.04, 0.1, 0.36, -1.83, 0.72, -0.46), box(0.04, 0.1, 0.36, -1.83, 0.72, 0.46)])!,
    cage: mergeGeometries([pipe(1.5, 1.98, 0.42), pipe(1.3, 1.98, 0.62), post(-0.5, 1.98, 0.42, 0.52), post(0.5, 1.98, 0.42, 0.52)].map((g) => g.toNonIndexed()))!,
    head: new THREE.SphereGeometry(0.155, 28, 20),
    torso: new THREE.CapsuleGeometry(0.15, 0.2, 6, 16),
    bag: new THREE.SphereGeometry(0.33, 24, 16),
    wheel,
  };
}

export const WHEELS: [number, number][] = [[1.16, 0.76], [1.16, -0.76], [-1.16, 0.76], [-1.16, -0.76]];

// ---------- poses ----------

export interface Pose {
  /** Middle of the car along the lane. */
  x: number;
  z: number;
  y: number;
  crush: number;
  pitch: number;
  yaw: number;
  /** How far the dummy has swung forward, 0 to 1. */
  lean: number;
  bag: number;
  brake: boolean;
  /** Seconds since the impact, or below zero before it. */
  hit: number;
  /** How far the brake marks have been drawn, 0 to 1. */
  skid: number;
  smoke: number;
}

export const START = -15.4;
export const TOUCH = FACE - L; // the nose meets the barrier here
/** Time from the verdict to the moment that decides it, in seconds. */
export const RUNUP = { crashed: 0.85, dented: 1.0, held: 1.15 } as const;

const ease = (t: number, p: number) => clamp(t) ** p;
const out3 = (t: number) => 1 - (1 - clamp(t)) ** 3;

/** The car after the verdict. "from" is where it was when the verdict came. */
export function endPose(outcome: Outcome, road: boolean, tau: number, from: number, seed: number): Pose {
  const r = rng(seed);
  const side = r() < 0.5 ? -1 : 1;
  const p: Pose = { x: from, z: 0, y: 0, crush: 0, pitch: 0, yaw: 0, lean: 0, bag: 0, brake: false, hit: -1, skid: 0, smoke: 0 };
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
    p.lean = t < 0.13 ? out3(t / 0.13) : 1 - 0.62 * out3((t - 0.13) / 0.6);
    p.bag = t < 0.09 ? out3(t / 0.09) : 1 - 0.45 * clamp((t - 0.25) / 1.6);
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
    p.lean = 0.45 * Math.sin(Math.PI * clamp(t / 0.55));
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
  p.lean = 0.22 * Math.sin(Math.PI * clamp(tau / T));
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

export const SHARDS = 24;

export function shardsFor(seed: number, body: string): Shard[] {
  const r = rng(seed ^ 0x5bd1);
  const colors = [body, body, '#ffffff', '#141414', '#dfe4e7', '#9fb4bd'];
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
