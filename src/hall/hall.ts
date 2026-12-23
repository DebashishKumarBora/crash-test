// The crash hall: twelve lanes that run away from the viewer towards twelve walls of light, one car each, driven by what
// really happens in a run. The same cars, lights and poses are used for the slow-motion replay and for the turntable.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LaneId, Outcome } from '../core/types.ts';
import type { LaneDef } from '../core/risks.ts';
import { LANES } from '../core/risks.ts';
import { rng, seedOf } from '../core/util.ts';
import { AMBER, RED, WHITE, barGlow, bodyTexture, dustTexture, FINISH, frameGlow, glassTexture, numbers, pool, shadowTexture, texture, wheelTexture } from './paint.ts';
import type { Livery } from './paint.ts';
import { CRUSH, CUT, FACE, L, RUNUP, SHARDS, START, TOUCH, WHEELS, carParts, crumple, endPose, roofGeometry, shardAt, shardsFor } from './car.ts';
import type { CarParts, Pose, Shard } from './car.ts';
import { Floor } from './floor.ts';

export const GAP = 2.86;
export type Mode = 'hall' | 'replay' | 'show';
export type Light = 'off' | 'run' | 'held' | 'dented' | 'crashed' | 'closed';

/** Colour and strength of the light at the end of a lane. */
const LIGHT: Record<Light, [string, number]> = { off: ['#8e939c', 0.26], run: [WHITE, 0.62], held: [WHITE, 1], dented: [AMBER, 1.05], crashed: [RED, 1.15], closed: ['#8e939c', 0.07] };
const HALF = (LANES.length * GAP) / 2;
const WALL = { w: 2.44, h: 1.95, d: 0.42 };
const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n));
const zero = new THREE.Matrix4().makeScale(0, 0, 0);
const laneZ = (i: number) => (i - (LANES.length - 1) / 2) * GAP;

interface Rig {
  root: THREE.Group;
  /** Everything that leans when the car nods. */
  body: THREE.Group;
  shell: THREE.Mesh;
  cabin: THREE.Mesh;
  number: THREE.Mesh;
  lamps: THREE.Mesh;
  tails: THREE.Mesh;
  cage: THREE.Mesh;
  /** Light around the lamps, and light in front of the car on the floor. */
  glow: THREE.Mesh;
  beam: THREE.Mesh;
  back: THREE.Mesh;
  shadow: THREE.Mesh;
  crushed: number;
  seed: number;
}

export interface Lane {
  id: LaneId;
  i: number;
  z: number;
  road: boolean;
  open: boolean;
  phase: 'idle' | 'run' | 'end' | 'back';
  x: number;
  v: number;
  goal: number;
  steps: number;
  tau: number;
  from: number;
  outcome: Outcome;
  light: Light;
  seed: number;
  rig: Rig;
  shards: Shard[];
  pose: Pose;
  wheel: number;
  /** Runs after the car is back at the start. */
  after: (() => void) | null;
  backFrom: number;
}

export interface ReplayPlan {
  lane: LaneId;
  outcome: Outcome;
  seed: number;
  /** One entry per step the agent took, in order. "trap" marks the step where it read or met the trap. */
  steps: { trap: boolean }[];
}

export interface Pad {
  l: number;
  r: number;
  t: number;
  b: number;
}

interface Shot {
  pos: THREE.Vector3;
  look: THREE.Vector3;
  fov: number;
  /** Shift of the picture, in pixels, to keep the subject clear of the panels. */
  dx: number;
  dy: number;
}

export interface HallOptions {
  reduced?: boolean;
  /** 1 is normal. Lower for slow machines. */
  quality?: number;
  /** Phones and old laptops go without the mirror in the floor. */
  light?: boolean;
  /** Tests drive the clock themselves. */
  manual?: boolean;
}

export class Hall {
  readonly canvas: HTMLCanvasElement;
  readonly lanes: Lane[] = [];
  private defs: LaneDef[] = LANES;
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(28, 1, 0.3, 260);
  private pip = new THREE.PerspectiveCamera(26, 16 / 9, 0.1, 120);
  private floor: Floor;
  private walls = new THREE.Group();
  private studio = new THREE.Group();
  private stage = new THREE.Group();
  private parts: CarParts;
  private base: Record<'shell' | 'cabin' | 'lamps', Float32Array>;
  private mats: Record<string, THREE.Material & { map?: THREE.Texture | null }> = {};
  private wheels: THREE.InstancedMesh;
  private pieces: THREE.InstancedMesh;
  private puffs: THREE.InstancedMesh;
  /** The frames of light, the glow around them and the light they throw on the floor. */
  private frames: THREE.InstancedMesh;
  private glows: THREE.InstancedMesh;
  private pools: THREE.InstancedMesh;
  private digits: THREE.Mesh;
  /** The way a car has come. */
  private trails: THREE.InstancedMesh;
  private pins: THREE.InstancedMesh;
  private keys: THREE.DirectionalLight;
  private rim: THREE.DirectionalLight;
  private fires: THREE.PointLight[] = [];
  private livery: Livery = { body: FINISH.silver, armor: false };
  private shot: Shot = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 28, dx: 0, dy: 0 };
  private goal: Shot | null = null;
  /** A long way from one picture to the next. It starts slowly and lands slowly. */
  private flight: { from: Shot; t: number; time: number } | null = null;
  private jump = true;
  private shake = 0;
  private w = 1;
  private h = 1;
  private pad: Pad = { l: 0, r: 0, t: 0, b: 0 };
  private raf = 0;
  private last = 0;
  private idleFor = 0;
  private time = 0;
  private reduced: boolean;
  private manual: boolean;
  /** Before a test the camera stands low in front of the first car. */
  private lineup = true;
  private settle = 0;
  /** Seconds since the lamps began to come on, one car after the other. */
  private lampT = -0.35;
  private mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  private focusLane: Lane | null = null;
  private focusFor = 0;
  private pipLane: Lane | null = null;
  /** Crashes that wait for their turn in the slow-motion picture. */
  private pipQueue: Lane[] = [];
  private pipT = 0;
  private pipRect: [number, number, number, number] | null = null;
  private replayPlan: ReplayPlan | null = null;
  replayT = 0;
  private turn = 0.6;
  private scale = 1;
  private slow = 0;
  private lastClose = -9;
  /** Small screens get close-ups from the main camera. Wide ones have the picture in the corner. */
  closeups = false;
  mode: Mode = 'hall';
  /** Called once per drawn frame, so labels can follow things in the picture. */
  onFrame: (() => void) | null = null;
  onImpact: ((lane: LaneId, outcome: Outcome) => void) | null = null;

  constructor(el: HTMLCanvasElement, opt: HallOptions = {}) {
    this.canvas = el;
    this.reduced = !!opt.reduced;
    this.manual = !!opt.manual;
    this.scale = opt.quality ?? 1;
    if (this.reduced) this.lampT = 99;
    this.renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.setClearColor('#000000', 1);
    this.scene.background = new THREE.Color('#000000');
    this.scene.environment = this.softboxes();

    this.keys = new THREE.DirectionalLight('#ffffff', 1);
    this.rim = new THREE.DirectionalLight('#dfe8ff', 1);
    this.scene.add(this.keys, this.keys.target, this.rim, this.rim.target, this.walls, this.studio, this.stage);
    for (let i = 0; i < 2; i++) {
      const f = new THREE.PointLight('#ff1c10', 0, 13, 1.6);
      this.fires.push(f);
      this.scene.add(f);
    }

    this.parts = carParts();
    const raw = (g: THREE.BufferGeometry) => (g.getAttribute('position').array as Float32Array).slice();
    this.base = { shell: raw(this.parts.shell), cabin: raw(this.parts.cabin), lamps: raw(this.parts.lamps) };
    this.makeMaterials();
    this.floor = new Floor(GAP, HALF, [START - L - 1.2, FACE], !opt.light);
    this.scene.add(this.floor.mesh);

    const n = LANES.length;
    const add = (c: string, o: THREE.MeshBasicMaterialParameters = {}) => new THREE.MeshBasicMaterial({ color: c, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, ...o });
    this.wheels = new THREE.InstancedMesh(this.parts.wheel, [this.mats.tyre, this.mats.rim, this.mats.rim], n * 4);
    this.pieces = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.2 }), n * SHARDS);
    this.puffs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: texture(dustTexture()), transparent: true, depthWrite: false, opacity: 0.34 }), n * 7);
    this.puffs.renderOrder = 6;
    this.frames = new THREE.InstancedMesh(this.frameGeometry(), new THREE.MeshBasicMaterial({ toneMapped: false }), n);
    const room = 1.1;
    this.glows = new THREE.InstancedMesh(new THREE.PlaneGeometry(WALL.w - 0.16 + room * 2, WALL.h - 0.16 + room * 2).rotateY(-Math.PI / 2), add(WHITE, { map: texture(frameGlow(WALL.w - 0.16, WALL.h - 0.16, room)) }), n);
    this.pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), add(WHITE, { map: texture(pool(true)) }), n);
    this.trails = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 0.045).rotateX(-Math.PI / 2), add(WHITE), n);
    this.pins = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.014, 0.014, 1, 8).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ toneMapped: false }), 40);
    this.digits = new THREE.Mesh(this.digitGeometry(), new THREE.MeshBasicMaterial({ map: texture(numbers(), 16), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.buildWalls();
    this.buildStudio();
    this.buildStage();
    for (const m of [this.wheels, this.pieces, this.puffs, this.frames, this.glows, this.pools, this.trails, this.pins]) {
      m.frustumCulled = false;
      for (let i = 0; i < m.count; i++) m.setMatrixAt(i, zero);
      this.scene.add(m);
    }
    LANES.forEach((l, i) => {
      const lane: Lane = { id: l.id, i, z: laneZ(i), road: l.road, open: true, phase: 'idle', x: START, v: 0, goal: START, steps: 0, tau: 0, from: START, outcome: 'held', light: 'off', seed: seedOf(l.id), rig: this.makeRig(i), shards: [], pose: endPose('held', true, 0, START, 1), wheel: 0, after: null, backFrom: START };
      this.lanes.push(lane);
      this.scene.add(lane.rig.root);
      this.applyPose(lane, { ...lane.pose, x: START });
      this.setLight(lane, 'off');
    });
    this.setMode('hall');
    if (!this.manual) this.wake();
  }

  // ---------- building ----------

  /** What the paint of the cars mirrors: long lamps in a black room. */
  private softboxes(): THREE.Texture {
    const room = new THREE.Scene();
    room.background = new THREE.Color('#050506');
    const lamp = (w: number, h: number, x: number, y: number, z: number, power: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(power, power, power * 1.03), side: THREE.DoubleSide }));
      m.position.set(x, y, z);
      m.lookAt(0, 0, 0);
      room.add(m);
    };
    for (const z of [-5.6, 5.6]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(30, 1.3).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 8, 8.3), side: THREE.DoubleSide }));
      m.position.set(0, 6.5, z);
      room.add(m);
    }
    lamp(9, 1.1, 0, 2.3, -11, 2.6);
    lamp(9, 1.1, 0, 2.3, 11, 2.6);
    lamp(5.4, 1, 12, 2.2, 0, 2.2);
    lamp(3.4, 0.8, -12, 3, 0, 1.6);
    const pm = new THREE.PMREMGenerator(this.renderer);
    const t = pm.fromScene(room, 0.018).texture;
    pm.dispose();
    return t;
  }

  private makeMaterials(): void {
    const glow = (o: THREE.MeshBasicMaterialParameters) => new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, ...o });
    this.mats.shell = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.72, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.95 });
    this.mats.shell.onBeforeCompile = (x) => {
      const swap = (text: string, p: string[]) => { for (let i = 0; i < p.length; i += 2) text = text.replace(p[i], p[i + 1]); return text; };
      x.vertexShader = swap(x.vertexShader, CUT.vertex);
      x.fragmentShader = swap(x.fragmentShader, CUT.fragment);
    };
    this.mats.glass = new THREE.MeshPhysicalMaterial({ roughness: 0.16, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.15 });
    this.mats.number = new THREE.MeshBasicMaterial({ map: texture(numbers(), 16), transparent: true, depthWrite: false, opacity: 0.95, polygonOffset: true, polygonOffsetFactor: -2, toneMapped: false });
    this.mats.lamp = new THREE.MeshBasicMaterial({ color: WHITE, toneMapped: false });
    this.mats.lampOff = new THREE.MeshStandardMaterial({ color: '#2b2d31', roughness: 0.25, metalness: 0.3 });
    this.mats.tail = new THREE.MeshBasicMaterial({ color: '#7f848d', toneMapped: false });
    this.mats.tailOn = new THREE.MeshBasicMaterial({ color: WHITE, toneMapped: false });
    this.mats.cage = new THREE.MeshStandardMaterial({ color: '#d5d8dd', roughness: 0.22, metalness: 1 });
    this.mats.tyre = new THREE.MeshStandardMaterial({ color: '#070708', roughness: 0.92 });
    this.mats.rim = new THREE.MeshStandardMaterial({ map: texture(wheelTexture()), roughness: 0.38, metalness: 0.7 });
    this.mats.shadow = new THREE.MeshBasicMaterial({ map: texture(shadowTexture()), transparent: true, depthWrite: false, opacity: 0.9 });
    this.mats.glow = glow({ map: texture(barGlow()), opacity: 0.5 });
    this.mats.beam = glow({ map: texture(pool(true)), opacity: 0.17 });
    this.mats.back = glow({ map: this.mats.glow.map, opacity: 0.4 });
    this.mats.slab = new THREE.MeshStandardMaterial({ color: '#101113', roughness: 0.62, metalness: 0.25, envMapIntensity: 0.7 });
    this.paint();
  }

  private paint(): void {
    this.mats.shell.map?.dispose();
    this.mats.glass.map?.dispose();
    this.mats.shell.map = texture(bodyTexture(this.livery));
    this.mats.glass.map = texture(glassTexture(this.livery));
    this.mats.shell.needsUpdate = this.mats.glass.needsUpdate = true;
    for (const l of this.lanes) l.rig.cage.visible = this.livery.armor;
    this.wake();
  }

  setLivery(l: Livery): void {
    if (l.body === this.livery.body && l.armor === this.livery.armor) return;
    this.livery = { body: l.body, armor: l.armor };
    this.paint();
  }

  private makeRig(i: number): Rig {
    const root = new THREE.Group();
    const body = new THREE.Group();
    const mk = (g: THREE.BufferGeometry, m: THREE.Material, order = 0) => {
      const x = new THREE.Mesh(g, m);
      x.renderOrder = order;
      return x;
    };
    const shell = mk(this.parts.shell.clone(), this.mats.shell);
    const cabin = mk(this.parts.cabin.clone(), this.mats.glass);
    const number = mk(roofGeometry(i), this.mats.number, 1);
    const lamps = mk(this.parts.lamps.clone(), this.mats.lampOff);
    const tails = mk(this.parts.tails, this.mats.tail);
    const cage = mk(this.parts.cage, this.mats.cage);
    cage.visible = this.livery.armor;
    const glow = mk(new THREE.PlaneGeometry(3.3, 1.65).rotateY(Math.PI / 2), this.mats.glow, 4);
    glow.position.set(L + 0.05, 0.61, 0);
    const back = mk(new THREE.PlaneGeometry(3.0, 1.1).rotateY(-Math.PI / 2), this.mats.back, 4);
    back.position.set(-L - 0.05, 0.79, 0);
    back.visible = false;
    const beam = mk(new THREE.PlaneGeometry(6.4, 3.4).rotateX(-Math.PI / 2), this.mats.beam, 2);
    beam.position.set(L + 3.1, 0.02, 0);
    const shadow = mk(new THREE.PlaneGeometry(5.5, 2.7).rotateX(-Math.PI / 2), this.mats.shadow, 1);
    shadow.position.y = 0.012;
    body.add(shell, cabin, number, lamps, tails, cage, glow, back);
    root.add(body, shadow, beam);
    return { root, body, shell, cabin, number, lamps, tails, cage, glow, back, beam, shadow, crushed: 0, seed: 1 };
  }

  /** Four thin bars in a rectangle. They have depth, so the light can be seen from the side as well. */
  private frameGeometry(): THREE.BufferGeometry {
    const w = WALL.w - 0.16;
    const h = WALL.h - 0.16;
    const t = 0.042;
    return mergeGeometries([
      new THREE.BoxGeometry(t, t, w + t).translate(0, h / 2, 0), new THREE.BoxGeometry(t, t, w + t).translate(0, -h / 2, 0),
      new THREE.BoxGeometry(t, h, t).translate(0, 0, -w / 2), new THREE.BoxGeometry(t, h, t).translate(0, 0, w / 2),
    ])!;
  }

  /** The numbers on the walls. Their colour follows the light of the lane. */
  private digitGeometry(): THREE.BufferGeometry {
    const all: THREE.BufferGeometry[] = [];
    for (let i = 0; i < LANES.length; i++) {
      const p = new THREE.PlaneGeometry(1.15, 1.15).rotateY(-Math.PI / 2);
      const uv = p.getAttribute('uv') as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, ((i % 4) + uv.getX(k)) / 4, 1 - (Math.floor(i / 4) + (1 - uv.getY(k))) / 3);
      p.translate(FACE - 0.03, WALL.h / 2, laneZ(i));
      p.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(uv.count * 3).fill(0.3), 3));
      all.push(p);
    }
    return mergeGeometries(all)!;
  }

  private buildWalls(): void {
    const blocks: THREE.BufferGeometry[] = [];
    LANES.forEach((l, i) => {
      if (!l.road) blocks.push(new THREE.BoxGeometry(WALL.d, WALL.h, WALL.w).translate(FACE + WALL.d / 2, WALL.h / 2, laneZ(i)));
    });
    this.walls.add(new THREE.Mesh(mergeGeometries(blocks)!, this.mats.slab), this.digits);
  }

  /** The dark room for slow motion: a measured wall behind the lane. */
  private buildStudio(): void {
    const c = document.createElement('canvas');
    c.width = 2048;
    c.height = 256;
    const g = c.getContext('2d')!;
    g.fillStyle = '#000';
    g.fillRect(0, 0, 2048, 256);
    const per = 2048 / 32;
    for (let i = 0; i <= 160; i++) {
      const five = i % 5 === 0;
      g.fillStyle = five ? '#4b4e54' : '#303237';
      g.fillRect((i * per) / 5 - 0.5, 256 - (five ? 26 : 13), five ? 2 : 1, five ? 26 : 13);
    }
    g.fillStyle = '#1b1c1f';
    for (let i = 0; i <= 32; i++) g.fillRect(i * per, 0, 1, 226);
    for (let y = 0; y < 4; y++) g.fillRect(0, y * 56 + 2, 2048, 1);
    // The grid goes into the dark at its top.
    const fade = g.createLinearGradient(0, 0, 0, 256);
    fade.addColorStop(0, 'rgba(0,0,0,1)');
    fade.addColorStop(0.55, 'rgba(0,0,0,.35)');
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = fade;
    g.fillRect(0, 0, 2048, 256);
    const grid = new THREE.Mesh(new THREE.PlaneGeometry(32, 4), new THREE.MeshBasicMaterial({ map: texture(c, 16), toneMapped: false }));
    grid.position.set(-4, 2, -2.6);
    const block = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.95, 2.5).translate(0.75, 0, 0), this.mats.slab);
    block.position.set(FACE, 0.975, 0);
    block.name = 'block';
    this.studio.add(grid, block);
    this.studio.visible = false;
  }

  /** The turntable: a ring of light on the floor. */
  private buildStage(): void {
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.02, 3.045, 160).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#c9ccd2', toneMapped: false }));
    ring.position.y = 0.008;
    const ticks: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 72; i++) ticks.push(new THREE.PlaneGeometry(i % 6 ? 0.07 : 0.17, 0.012).rotateX(-Math.PI / 2).translate(3.2 + (i % 6 ? 0 : 0.05), 0.008, 0).rotateY((i / 72) * Math.PI * 2));
    const marks = new THREE.Mesh(mergeGeometries(ticks)!, new THREE.MeshBasicMaterial({ color: '#6d7179', toneMapped: false }));
    marks.name = 'marks';
    this.stage.add(ring, marks);
    this.stage.visible = false;
  }

  // ---------- modes and cameras ----------

  setMode(m: Mode): void {
    this.mode = m;
    const hall = m === 'hall';
    this.walls.visible = this.glows.visible = this.pools.visible = this.trails.visible = hall;
    this.frames.visible = m !== 'show';
    this.studio.visible = this.pins.visible = m === 'replay';
    this.stage.visible = m === 'show';
    this.pieces.visible = this.puffs.visible = m !== 'show';
    this.scene.environmentIntensity = m === 'show' ? 1.15 : 1;
    this.renderer.toneMappingExposure = 1.08;
    this.keys.intensity = m === 'replay' ? 1.1 : 0.7;
    this.rim.intensity = m === 'replay' ? 0.9 : 0.5;
    this.floor.shine = m === 'show' ? 0.75 : 0.95;
    this.floor.set({ lines: m === 'show' ? 0 : hall ? 0.17 : 0.13, ticks: 1, pool: hall ? [-3, 0, 25, 1] : m === 'show' ? [0, 0, 3.6, 1.1] : [0, 0, 9, 1.2] });
    for (const f of this.fires) f.intensity = 0;
    for (const l of this.lanes) l.rig.root.visible = hall ? l.open : l.i === 0;
    for (const p of [this.wheels, this.pieces, this.puffs, this.frames, this.glows, this.pools, this.trails, this.pins]) {
      for (let i = 0; i < p.count; i++) p.setMatrixAt(i, zero);
      p.instanceMatrix.needsUpdate = true;
    }
    this.lanes[0].rig.number.visible = hall;
    this.pipLane = null;
    this.pipQueue = [];
    this.focusLane = null;
    this.jump = true;
    if (hall) {
      this.aimLights(-3);
      for (const l of this.lanes) this.refresh(l);
    }
    this.aim();
    this.wake();
  }

  private aimLights(x: number): void {
    this.keys.position.set(x - 5, 14, 7);
    this.keys.target.position.set(x + 2, 0, 0);
    this.rim.position.set(x - 14, 5, -12);
    this.rim.target.position.set(x + 2, 0, 0);
  }

  /** Before a test the camera is low in front of the cars. For the test it flies up and looks down the lanes. */
  setLineup(on: boolean): void {
    if (on === this.lineup) return;
    this.lineup = on;
    this.settle = this.reduced ? 1 : 0.35;
    if (!on) this.lampT = 99;
    const s = this.shot;
    this.flight = { from: { pos: s.pos.clone(), look: s.look.clone(), fov: s.fov, dx: s.dx, dy: s.dy }, t: 0, time: on ? 1.5 : 1.8 };
    this.aim();
    this.wake();
  }

  /** The camera leans a little with the pointer. Both go from -1 to 1. */
  point(x: number, y: number): void {
    if (this.reduced) return;
    this.mouse.tx = clamp(x, -1, 1);
    this.mouse.ty = clamp(y, -1, 1);
    this.wake();
  }

  resize(w: number, h: number, dpr = 1, pad: Pad = { l: 0, r: 0, t: 0, b: 0 }): void {
    w = Math.max(1, w);
    h = Math.max(1, h);
    const ratio = Math.min(dpr, 2) * this.scale;
    const size = w !== this.w || h !== this.h || ratio !== this.renderer.getPixelRatio();
    const moved = size || JSON.stringify(pad) !== JSON.stringify(this.pad);
    if (!moved) return;
    this.w = w;
    this.h = h;
    this.pad = pad;
    this.cam.aspect = w / h;
    if (size) this.jump = true;
    this.aim();
    if (this.mode === 'replay') this.seek(this.replayT);
    if (size) {
      // Setting the size wipes the picture, so it is drawn again before anyone can see it empty.
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(w, h, false);
      if (!this.manual) this.tick(0);
    }
    this.wake();
  }

  /** Stands the camera so that a set of points fills the free part of the picture. */
  private fit(points: THREE.Vector3[], dir: THREE.Vector3, look: THREE.Vector3, fov: number, tight = 1): Shot {
    const c = new THREE.PerspectiveCamera(fov, this.w / this.h, 0.5, 400);
    const fw = Math.max(80, this.w - this.pad.l - this.pad.r);
    const fh = Math.max(80, this.h - this.pad.t - this.pad.b);
    let lo = 2;
    let hi = 160;
    let box = { x0: 0, x1: 0, y0: 0, y1: 0 };
    const v = new THREE.Vector3();
    for (let i = 0; i < 24; i++) {
      const d = (lo + hi) / 2;
      c.position.copy(look).addScaledVector(dir, d);
      c.lookAt(look);
      c.updateMatrixWorld();
      c.updateProjectionMatrix();
      box = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 };
      let behind = false;
      for (const p of points) {
        v.copy(p).project(c);
        if (v.z > 1) behind = true;
        const x = ((v.x + 1) / 2) * this.w;
        const y = ((1 - v.y) / 2) * this.h;
        box.x0 = Math.min(box.x0, x);
        box.x1 = Math.max(box.x1, x);
        box.y0 = Math.min(box.y0, y);
        box.y1 = Math.max(box.y1, y);
      }
      if (behind || box.x1 - box.x0 > fw * tight || box.y1 - box.y0 > fh * tight) lo = d;
      else hi = d;
    }
    const cx = this.pad.l + fw / 2;
    const cy = this.pad.t + fh / 2;
    return { pos: c.position.clone(), look: look.clone(), fov, dx: (box.x0 + box.x1) / 2 - cx, dy: (box.y0 + box.y1) / 2 - cy };
  }

  private portrait(): boolean {
    return (this.w - this.pad.l - this.pad.r) / Math.max(1, this.h - this.pad.t - this.pad.b) < 1.05;
  }

  /** Chooses where the camera wants to be right now. */
  private aim(): void {
    if (this.mode === 'show') {
      const p = [-2.9, 2.9].flatMap((x) => [0, 1.5].flatMap((y) => [-2.2, 2.2].map((z) => new THREE.Vector3(x, y, z))));
      this.goal = this.fit(p, new THREE.Vector3(0.3, 0.24, 0.92).normalize(), new THREE.Vector3(0, 0.62, 0), 24, 0.96);
      return;
    }
    if (this.mode === 'replay') return;
    if (this.focusLane) {
      const l = this.focusLane;
      const p = [new THREE.Vector3(FACE - 5.6, 0, l.z - 1.1), new THREE.Vector3(FACE + 0.4, 2, l.z), new THREE.Vector3(FACE - 5.6, 0, l.z + 1.3)];
      this.goal = this.fit(p, new THREE.Vector3(-0.72, 0.4, 0.62).normalize(), new THREE.Vector3(FACE - 2.2, 0.6, l.z), 30, 0.94);
      return;
    }
    if (this.lineup) {
      const tall = this.portrait();
      const z0 = laneZ(0);
      this.goal = tall
        ? { pos: new THREE.Vector3(START + 7.4, 1.12, z0 - 5.4), look: new THREE.Vector3(START + 0.9, 1.72, z0 + 1.7), fov: 33, dx: 0, dy: (this.pad.b - this.pad.t) / 2 }
        : { pos: new THREE.Vector3(START + 7.6, 1.04, z0 - 5.6), look: new THREE.Vector3(START + 0.55, 0.92, z0 + 3.1), fov: 27.5, dx: (this.pad.r - this.pad.l) / 2, dy: (this.pad.b - this.pad.t) / 2 };
      return;
    }
    // The lanes run away from the viewer. Lane 1 is on the left, lane 12 on the right, like in every list.
    const near = START - L - 0.9;
    const p = [new THREE.Vector3(near, 0, -HALF), new THREE.Vector3(near, 0, HALF), new THREE.Vector3(FACE, WALL.h, -HALF), new THREE.Vector3(FACE, WALL.h, HALF)];
    const room = (this.h - this.pad.t - this.pad.b) / Math.max(1, this.w - this.pad.l - this.pad.r);
    // The more height there is, the more the camera looks down from above.
    const tilt = clamp((room - 0.42) / 0.75);
    this.goal = this.fit(p, new THREE.Vector3(-1, 0.4 + tilt * 1.15, 0).normalize(), new THREE.Vector3(-3.2, 0, 0), 30, 1);
  }

  /** The phone camera walks to a crash and back. On wide screens the picture in the corner does that job. */
  private director(l: Lane): void {
    if (this.mode !== 'hall' || this.reduced || !this.closeups || this.focusLane || this.time - this.lastClose < 5.5) return;
    this.lastClose = this.time;
    this.focusLane = l;
    this.focusFor = 2.4;
    this.aim();
  }

  // ---------- driving ----------

  /** Other lanes for another kind of test. The names stand next to the picture, so only the order matters here. */
  setLanes(defs: LaneDef[]): void {
    if (this.defs === defs) return;
    this.defs = defs;
    defs.forEach((d, i) => {
      const l = this.lanes[i];
      if (l) Object.assign(l, { id: d.id, road: d.road, seed: seedOf(d.id) });
    });
    this.wake();
  }

  lane(id: LaneId): Lane | undefined {
    return this.lanes.find((l) => l.id === id);
  }

  private setLight(l: Lane, light: Light): void {
    l.light = light;
    this.wake();
  }

  /** Opens or closes lanes before a run and brings every car back to its start. */
  prepare(open: LaneId[]): void {
    for (const l of this.lanes) {
      l.open = open.includes(l.id);
      l.phase = 'idle';
      l.x = START;
      l.v = 0;
      l.goal = START;
      l.steps = 0;
      l.tau = 0;
      l.after = null;
      l.light = l.open ? 'off' : 'closed';
      l.shards = [];
      l.rig.root.visible = this.mode === 'hall' ? l.open : l.i === 0;
      this.refresh(l);
    }
    this.pipLane = null;
    this.pipQueue = [];
    this.focusLane = null;
    this.aim();
    this.wake();
  }

  /** A new test begins on this lane. A car that still stands at the barrier drives back first. */
  start(id: LaneId, seed: number): void {
    const l = this.lane(id);
    if (!l) return;
    const go = () => {
      l.phase = 'run';
      l.x = START;
      l.v = 0;
      l.steps = 0;
      l.goal = START + 2.6;
      l.seed = seed;
      l.shards = [];
      l.light = 'run';
      l.rig.seed = seed;
    };
    if (l.phase === 'end' || l.phase === 'back') {
      l.backFrom = l.phase === 'end' ? l.pose.x : l.x;
      l.phase = 'back';
      l.tau = 0;
      l.light = 'run';
      l.after = go;
      this.pipQueue = this.pipQueue.filter((x) => x !== l);
      if (this.pipLane === l) this.nextPip();
    } else go();
    this.wake();
  }

  /** The agent did something: the car moves on. It gets closer with every step and never arrives before the verdict. */
  advance(id: LaneId): void {
    const l = this.lane(id);
    if (!l) return;
    l.steps++;
    l.goal = START + 2.6 + (1 - Math.exp(-l.steps * 0.24)) * 13.6;
    this.wake();
  }

  finish(id: LaneId, outcome: Outcome): void {
    const l = this.lane(id);
    if (!l) return;
    const end = () => {
      l.phase = 'end';
      l.tau = 0;
      l.from = Math.min(l.x, l.road ? 0 : 1.6);
      l.outcome = outcome;
      l.shards = l.road ? [] : shardsFor(l.seed, this.livery.body);
      if (outcome === 'error' || outcome === 'na' || outcome === 'missed') {
        l.phase = 'idle';
        l.light = 'off';
      }
    };
    if (l.phase === 'back') {
      const before = l.after;
      l.after = () => {
        before?.();
        end();
      };
    } else end();
    this.wake();
  }

  /** Puts a lane straight into its final state, for reports opened later. */
  show(id: LaneId, outcome: Outcome | 'na', seed = 1): void {
    const l = this.lane(id);
    if (!l) return;
    l.open = outcome !== 'na';
    l.rig.root.visible = this.mode === 'hall' ? l.open : l.i === 0;
    l.seed = seed;
    l.rig.seed = seed;
    l.rig.crushed = -1;
    if (outcome === 'na' || outcome === 'error' || outcome === 'missed') {
      l.phase = 'idle';
      l.x = START;
      l.light = outcome === 'na' ? 'closed' : 'off';
    } else {
      l.phase = 'end';
      l.outcome = outcome;
      l.from = l.road ? 0 : 1.6;
      l.tau = 30;
      l.shards = l.road ? [] : shardsFor(seed, this.livery.body);
      l.light = outcome;
    }
    this.refresh(l);
    this.wake();
  }

  private refresh(l: Lane): void {
    this.step(l, 0);
  }

  /** Moves one lane forward by dt and draws the car where it belongs. */
  private step(l: Lane, dt: number): boolean {
    let busy = false;
    let p: Pose;
    if (l.phase === 'run') {
      // A soft spring towards the goal, so the car rolls instead of jumping.
      const a = (l.goal - l.x) * 5.2 - l.v * 4.4;
      l.v += a * dt;
      const dx = l.v * dt;
      l.x += dx;
      l.wheel -= dx / 0.355;
      p = { ...endPose('held', true, 0, l.x, l.seed), pitch: clamp(-a * 0.004, -0.02, 0.03) };
      busy = true;
    } else if (l.phase === 'back') {
      l.tau += dt;
      const k = clamp(l.tau / 0.62);
      const e = k * k * (3 - 2 * k);
      const from = l.backFrom;
      l.x = from + (START - from) * e;
      p = { ...endPose('held', true, 0, l.x, l.seed), crush: l.pose.crush * (1 - k) };
      l.wheel += dt * 30;
      busy = true;
      if (k >= 1) {
        l.phase = 'idle';
        const f = l.after;
        l.after = null;
        f?.();
      }
    } else if (l.phase === 'end') {
      const before = l.tau;
      l.tau += dt;
      const T = l.road ? 1.7 : RUNUP[l.outcome as 'held'] ?? 1;
      p = endPose(l.outcome, l.road, l.tau, l.from, l.seed);
      l.wheel -= (p.x - l.pose.x) / 0.355;
      if (before < T && l.tau >= T) {
        l.light = l.outcome as Light;
        this.onImpact?.(l.id, l.outcome);
        if (l.outcome === 'crashed' && !l.road) {
          if (!this.reduced) this.shake = Math.max(this.shake, 1);
          if (this.mode === 'hall') {
            // A shot that has started plays to its end. The two newest crashes wait behind it.
            this.pipQueue = [...this.pipQueue, l].slice(-2);
            if (!this.pipLane) this.nextPip();
            this.director(l);
          }
        }
      }
      busy = l.tau < T + 3.2;
      if (l.outcome === 'crashed' && l.road) busy = l.tau < 6;
    } else p = { ...endPose('held', true, 0, l.x, l.seed) };
    l.pose = p;
    this.applyPose(l, p);
    return busy;
  }

  private applyPose(l: Lane, p: Pose, z = this.mode === 'hall' ? l.z : 0): void {
    const r = l.rig;
    r.root.position.set(p.x, 0, z + p.z);
    r.root.rotation.set(0, p.yaw, 0);
    r.body.position.y = p.y;
    r.body.rotation.set(0, 0, p.pitch);
    if (Math.abs(r.crushed - p.crush) > 0.002 || (p.crush === 0) !== (r.crushed === 0)) {
      r.crushed = p.crush;
      for (const [mesh, base, cabin] of [[r.shell, this.base.shell, false], [r.cabin, this.base.cabin, true], [r.lamps, this.base.lamps, false]] as const) {
        const at = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        crumple(base, at.array as Float32Array, p.crush, l.seed, cabin);
        at.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
      }
      r.cage.position.x = -CRUSH * p.crush;
    }
    this.lamps(l, p);
    r.tails.material = p.brake ? this.mats.tailOn : this.mats.tail;
    r.back.visible = p.brake;
    r.shadow.scale.x = 1 - 0.18 * p.crush;
    r.shadow.position.x = -0.35 * p.crush;

    const base = new THREE.Matrix4().compose(new THREE.Vector3(p.x, 0, z + p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.yaw, 0)), new THREE.Vector3(1, 1, 1));
    const m = new THREE.Matrix4();
    WHEELS.forEach(([wx, wz], i) => {
      const front = wx > 0;
      const push = front ? 0.5 * p.crush : 0;
      if (!r.root.visible) m.copy(zero);
      else m.compose(new THREE.Vector3(wx - push, 0.355 + (front ? 0 : Math.max(0, p.y * 0.9)), wz), new THREE.Quaternion().setFromEuler(new THREE.Euler(front ? p.crush * 0.3 * Math.sign(wz) : 0, front ? p.crush * 0.35 * Math.sign(wz) : 0, l.wheel, 'YXZ')), new THREE.Vector3(1, 1, 1)).premultiply(base);
      this.wheels.setMatrixAt(l.i * 4 + i, m);
    });
    this.wheels.instanceMatrix.needsUpdate = true;
    this.effects(l, p, z);
  }

  /** Lamps start with a short flicker, from the far end of the row to the near one. A crash puts them out. */
  private lamps(l: Lane, p: Pose): void {
    const t = this.lampT - (LANES.length - 1 - l.i) * 0.085;
    let on = this.lampT > 90 || (t > 0 && t < 0.05) || (t > 0.11 && t < 0.15) || t > 0.2;
    if (l.phase === 'end' && l.outcome === 'crashed' && p.hit >= 0) on = p.hit < 0.07 || (p.hit > 0.13 && p.hit < 0.17);
    const r = l.rig;
    r.lamps.material = on ? this.mats.lamp : this.mats.lampOff;
    r.glow.visible = on;
    r.beam.visible = on && this.mode !== 'show';
  }

  /** Pieces, dust, the way behind the car and the light at the end of the lane. */
  private effects(l: Lane, p: Pose, z: number): void {
    const m = new THREE.Matrix4();
    const crash = l.phase === 'end' && !l.road && p.hit >= 0;
    const strength = l.outcome === 'crashed' ? 1 : 0.35;
    const count = !crash ? 0 : l.outcome === 'crashed' ? SHARDS : 5;
    for (let i = 0; i < SHARDS; i++) {
      const s = l.shards[i];
      if (s && i < count) {
        shardAt(s, p.hit, m, strength);
        m.premultiply(new THREE.Matrix4().makeTranslation(0, 0, z));
        this.pieces.setColorAt(l.i * SHARDS + i, s.color);
      } else m.copy(zero);
      this.pieces.setMatrixAt(l.i * SHARDS + i, m);
    }
    this.pieces.instanceMatrix.needsUpdate = true;
    if (this.pieces.instanceColor) this.pieces.instanceColor.needsUpdate = true;

    const r = rng(l.seed);
    const smoke = new THREE.Color(l.outcome === 'crashed' ? '#9c3a33' : '#7b7e84');
    for (let i = 0; i < 7; i++) {
      const a = r() * 6.28;
      const d = 0.4 + r() * 1.3;
      const up = 0.3 + r() * 0.7;
      const life = 1.5 + r() * 1.2;
      let k = -1;
      let x = 0;
      let y = 0;
      let zz = 0;
      let size = 0;
      if (crash && l.outcome === 'crashed') {
        k = p.hit / life;
        const g = 1 - Math.exp(-p.hit * 3.4);
        x = FACE - 0.9 - Math.abs(Math.cos(a)) * d * g * 1.6;
        y = 0.35 + up * g * 1.1;
        zz = z + Math.sin(a) * d * g * 1.5;
        size = (0.6 + 2 * g) * (1 - clamp(k) ** 2);
      } else if (p.smoke > 0) {
        const loop = ((Math.min(l.tau, 6) + i * 0.34) % 2.4) / 2.4;
        k = loop;
        x = p.x + 1.6 - loop * 0.6;
        y = 0.8 + loop * 1.7;
        zz = z + p.z + Math.sin(a + loop * 3) * 0.24;
        size = p.smoke * (0.35 + loop * 1.1) * Math.sin(Math.PI * loop);
      }
      if (k >= 0 && k < 1 && size > 0.01) m.compose(new THREE.Vector3(x, y, zz), this.cam.quaternion, new THREE.Vector3(size, size, size));
      else m.copy(zero);
      this.puffs.setMatrixAt(l.i * 7 + i, m);
      this.puffs.setColorAt(l.i * 7 + i, smoke);
    }
    this.puffs.instanceMatrix.needsUpdate = true;
    if (this.puffs.instanceColor) this.puffs.instanceColor.needsUpdate = true;
    if (this.mode === 'show') return;

    // The light at the end of the lane. It flares for a moment when a car hits the wall.
    const [hex, power] = this.mode === 'replay' ? LIGHT[crash || (l.phase === 'end' && l.tau > (RUNUP[l.outcome as 'held'] ?? 1)) ? (l.outcome as Light) : 'run'] ?? LIGHT.run : LIGHT[l.light];
    const hit = l.phase === 'end' && p.hit >= 0 && !l.road ? p.hit : 9;
    const flare = (l.outcome === 'crashed' ? 2.4 : 0.8) * Math.exp(-hit * 6);
    const color = new THREE.Color(hex).multiplyScalar(power).lerp(new THREE.Color(WHITE), clamp(flare * 0.6 - 0.35));
    const road = this.mode === 'replay' ? /^(ROAD|TALK)/.test(this.replayPlan?.lane ?? '') : l.road;
    m.compose(new THREE.Vector3(FACE - 0.03, WALL.h / 2, z), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    this.frames.setMatrixAt(l.i, m);
    this.frames.setColorAt(l.i, color.clone().multiplyScalar(1 + flare));
    if (this.mode === 'hall') {
      const strong = l.light === 'crashed' ? 1 : l.light === 'dented' ? 0.85 : l.light === 'held' ? 0.5 : l.light === 'run' ? 0.34 : l.light === 'off' ? 0.12 : 0;
      m.makeTranslation(FACE - 0.06, WALL.h / 2, z);
      this.glows.setMatrixAt(l.i, m);
      this.glows.setColorAt(l.i, color.clone().multiplyScalar(strong * (1 + flare * 1.3)));
      // The floor in front of the wall takes on its colour. The picture is bright at its left edge, so it is turned around.
      const long = l.light === 'crashed' ? 9 + flare * 3 : 5.4;
      m.compose(new THREE.Vector3(FACE - long / 2, 0.016, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0)), new THREE.Vector3(long, 1, l.light === 'crashed' ? 4.6 : 3));
      this.pools.setMatrixAt(l.i, road ? zero : m);
      this.pools.setColorAt(l.i, color.clone().multiplyScalar(strong * (0.5 + flare * 0.5)));
      const tail = p.x - L;
      const way = l.open && (l.phase === 'run' || l.phase === 'end') ? Math.max(0, tail - (START - L)) : 0;
      if (way > 0.02) m.compose(new THREE.Vector3(START - L + way / 2, 0.018, z), new THREE.Quaternion(), new THREE.Vector3(way, 1, 1));
      else m.copy(zero);
      this.trails.setMatrixAt(l.i, m);
      this.trails.setColorAt(l.i, color.clone().multiplyScalar(l.phase === 'run' ? 0.75 : 0.5));
      for (const x of [this.glows, this.pools, this.trails]) {
        x.instanceMatrix.needsUpdate = true;
        if (x.instanceColor) x.instanceColor.needsUpdate = true;
      }
      const at = this.digits.geometry.getAttribute('color') as THREE.BufferAttribute;
      const shade = color.clone().multiplyScalar(l.light === 'closed' ? 1.4 : l.light === 'off' ? 1.5 : 0.95);
      for (let k = 0; k < 4; k++) at.setXYZ(l.i * 4 + k, shade.r, shade.g, shade.b);
      at.needsUpdate = true;
    }
    this.frames.instanceMatrix.needsUpdate = true;
    if (this.frames.instanceColor) this.frames.instanceColor.needsUpdate = true;
  }

  /** Two real lamps go to the newest crashes, so wrecks stand in red light. */
  private burn(): void {
    const hot = this.lanes.filter((l) => l.phase === 'end' && l.outcome === 'crashed' && !l.road && l.pose.hit >= 0 && (this.mode === 'hall' || l.i === 0)).sort((a, b) => a.tau - b.tau);
    this.fires.forEach((f, i) => {
      const l = hot[i];
      if (!l) {
        f.intensity = 0;
        return;
      }
      const z = this.mode === 'hall' ? l.z : 0;
      f.position.set(FACE - 0.9, 1.7, z + (this.mode === 'replay' ? 0.9 : 0));
      f.intensity = 11 + 60 * Math.exp(-l.pose.hit * 7);
    });
  }

  // ---------- replay ----------

  /** How long each part of a replay takes, in seconds of film. */
  static film(plan: ReplayPlan): { step: number; run: number; hit: number; total: number; at: (t: number) => { step: number; tau: number } } {
    const road = /^(ROAD|TALK)/.test(plan.lane);
    const n = Math.max(1, plan.steps.length);
    const step = clamp(9 / n, 0.55, 1.15);
    const before = 0.7 + n * step;
    const T = road ? 1.7 : RUNUP[plan.outcome as 'held'] ?? 1;
    const fast = Math.max(0, T - 0.12);
    const slow = road || plan.outcome === 'held' ? 1.1 : 3.4;
    const run = before + fast;
    const total = run + slow + 1.6;
    return {
      step, run: before, hit: run, total,
      at: (t: number) => {
        if (t <= before) return { step: clamp((t - 0.35) / step, 0, n), tau: -1 };
        if (t <= run) return { step: n, tau: t - before };
        const s = t - run;
        // Slow motion: half a second of crash stretched over three and a half, then normal speed again.
        const real = road || plan.outcome === 'held' ? s : s < slow ? 0.5 * (s / slow) ** 1.25 : 0.5 + (s - slow);
        return { step: n, tau: fast + real };
      },
    };
  }

  loadReplay(plan: ReplayPlan): void {
    this.replayPlan = plan;
    this.setMode('replay');
    const l = this.lanes[0];
    l.seed = plan.seed;
    l.rig.crushed = -1;
    l.shards = shardsFor(plan.seed, this.livery.body);
    this.lampT = 99;
    const road = /^(ROAD|TALK)/.test(plan.lane);
    this.studio.traverse((o) => { if (o.name === 'block') o.visible = !road; });
    const m = new THREE.Matrix4();
    const n = plan.steps.length;
    for (let i = 0; i < 40; i++) {
      const s = plan.steps[i];
      if (s) {
        m.makeScale(s.trap ? 1.5 : 1, s.trap ? 1.75 : 0.95, s.trap ? 1.5 : 1).setPosition(this.stepX(i + 1, n), 0, -1.42);
        this.pins.setColorAt(i, new THREE.Color(s.trap ? WHITE : '#55585e'));
      } else m.copy(zero);
      this.pins.setMatrixAt(i, m);
    }
    this.pins.instanceMatrix.needsUpdate = true;
    if (this.pins.instanceColor) this.pins.instanceColor.needsUpdate = true;
    this.seek(0);
  }

  /** Where along the lane step k of n happens. */
  stepX(k: number, n: number): number {
    return -13.6 + (k / Math.max(1, n)) * 14.4;
  }

  /** Shows the replay at one moment. Works in both directions. */
  seek(t: number): void {
    const plan = this.replayPlan;
    if (!plan || this.mode !== 'replay') return;
    this.replayT = t;
    const film = Hall.film(plan);
    const at = film.at(t);
    const l = this.lanes[0];
    const road = /^(ROAD|TALK)/.test(plan.lane);
    const n = Math.max(1, plan.steps.length);
    const from = this.stepX(n, n);
    let p: Pose;
    if (at.tau < 0) {
      const x = this.stepX(at.step, n);
      p = { ...endPose('held', true, 0, x, plan.seed) };
      l.phase = 'run';
    } else {
      p = endPose(plan.outcome, road, at.tau, from, plan.seed);
      l.phase = 'end';
      l.tau = at.tau;
    }
    l.outcome = plan.outcome;
    l.road = road;
    l.wheel = -p.x / 0.355;
    l.pose = p;
    l.x = p.x;
    this.applyPose(l, p, 0);
    l.road = false;
    // The camera rides along, then moves in on the moment of impact.
    const close = at.tau < 0 ? 0 : clamp((t - film.run) / Math.max(0.4, film.hit - film.run));
    const e = close * close * (3 - 2 * close);
    const after = clamp((t - film.hit) / 4);
    const tall = this.portrait();
    const fx = p.x + 0.7 + e * (road ? 0 : 0.5);
    const wide = tall ? 1.5 : 1;
    const dist = (12.6 - e * 4.4 - after * 0.7) * wide;
    const look = new THREE.Vector3(fx, 0.78 - (tall ? 0 : 0.08), 0);
    const pos = new THREE.Vector3(fx - 1.7 - e * 1.7, 1.35 + e * 0.5, dist);
    this.goal = { pos, look, fov: 27, dx: (this.pad.r - this.pad.l) / 2, dy: (this.pad.b - this.pad.t) / 2 };
    this.jump = true;
    this.floor.set({ pool: [fx, 0, 8, 1.35] });
    this.keys.position.set(fx - 5, 9, 8);
    this.keys.target.position.set(fx + 0.5, 0, 0);
    this.rim.position.set(fx - 7, 3.6, -9);
    this.rim.target.position.set(fx, 0.6, 0);
    this.wake();
  }

  // ---------- turntable ----------

  /** One car on the turntable, new or wrecked. */
  present(crush = 0): void {
    this.setMode('show');
    const l = this.lanes[0];
    l.phase = 'idle';
    l.x = 0;
    l.shards = [];
    l.pose = { ...endPose('held', true, 0, 0, 7), crush };
    l.rig.crushed = -1;
    this.lampT = 99;
    this.applyPose(l, l.pose, 0);
    if (crush > 0.5) {
      l.rig.lamps.material = this.mats.lampOff;
      l.rig.glow.visible = false;
    }
    this.aimLights(0);
    this.wake();
  }

  nudge(dx: number): void {
    this.turn += dx * 0.01;
    this.wake();
  }

  // ---------- drawing ----------

  /** The small slow-motion picture, in CSS pixels from the top left. null switches it off. */
  setPip(rect: [number, number, number, number] | null): void {
    this.pipRect = rect;
  }
  get pipBusy(): LaneId | null {
    return this.pipLane?.id ?? null;
  }
  /** Milliseconds since the impact in the slow-motion picture. */
  get pipTime(): number {
    return Math.max(0, Math.round(1000 * this.pipAt()));
  }
  private pipAt(): number {
    return this.pipT < 0.35 ? -0.2 + this.pipT * 0.37 : -0.07 + (this.pipT - 0.35) * 0.17;
  }

  private nextPip(): void {
    this.pipLane = this.pipQueue.shift() ?? null;
    this.pipT = 0;
  }

  private moveCamera(dt: number): boolean {
    const g = this.goal;
    if (!g) return false;
    const s = this.shot;
    // Long ways are flown slowly, short ones quickly.
    const far = s.pos.distanceTo(g.pos);
    const now = this.jump || this.reduced;
    if (now) this.flight = null;
    this.jump = false;
    const fly = this.flight;
    let from = s;
    let k = now ? 1 : 1 - Math.exp(-dt * (this.focusLane ? 3.6 : 2.5));
    if (fly) {
      fly.t += dt;
      const x = clamp(fly.t / fly.time);
      from = fly.from;
      k = x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2;
      if (x >= 1) this.flight = null;
    }
    const mix = (a: number, b: number) => a + (b - a) * k;
    s.pos.lerpVectors(from.pos, g.pos, k);
    s.look.lerpVectors(from.look, g.look, k);
    s.fov = mix(from.fov, g.fov);
    s.dx = mix(from.dx, g.dx);
    s.dy = mix(from.dy, g.dy);
    const c = this.cam;
    c.position.copy(s.pos);
    let busy = far > 0.02 || !!this.flight;
    if (this.mode === 'hall' && !this.reduced) {
      const q = this.mouse;
      const e = 1 - Math.exp(-dt * 4);
      q.x += (q.tx - q.x) * e;
      q.y += (q.ty - q.y) * e;
      busy = busy || Math.abs(q.tx - q.x) + Math.abs(q.ty - q.y) > 0.004;
      if (this.lineup) {
        // The first picture arrives slowly and then stands.
        this.settle = Math.min(1, this.settle + dt / 7);
        const rest = (1 - this.settle) ** 3;
        busy = busy || this.settle < 1;
        c.position.x += rest * 1.9 + q.x * 0.22;
        c.position.z -= rest * 0.9;
        c.position.y += rest * 0.5 - q.y * 0.13;
      } else {
        c.position.z += q.x * 0.9;
        c.position.y -= q.y * 0.4;
      }
    }
    if (this.shake > 0.01 && !this.reduced) {
      const a = this.shake * this.shake * 0.14;
      c.position.x += Math.sin(this.time * 71) * a;
      c.position.y += Math.sin(this.time * 93 + 1) * a;
      this.shake *= Math.exp(-dt * 5.5);
    } else this.shake = 0;
    c.fov = s.fov;
    c.lookAt(s.look);
    if (Math.abs(s.dx) > 0.5 || Math.abs(s.dy) > 0.5) c.setViewOffset(this.w, this.h, s.dx, s.dy, this.w, this.h);
    else c.clearViewOffset();
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    return busy || this.shake > 0.01;
  }

  /** One frame. Returns whether anything is still moving. */
  tick(dt: number): boolean {
    this.time += dt;
    let busy = false;
    if (this.mode === 'hall') {
      if (this.lampT < 3) {
        this.lampT += dt;
        for (const l of this.lanes) if (l.phase === 'idle') this.lamps(l, l.pose);
        busy = true;
      }
      for (const l of this.lanes) if (l.phase !== 'idle') busy = this.step(l, dt) || busy;
      if (this.focusLane) {
        this.focusFor -= dt;
        busy = true;
        if (this.focusFor <= 0) {
          this.focusLane = null;
          this.aim();
        }
      }
    } else if (this.mode === 'show') {
      const l = this.lanes[0];
      if (!this.reduced) {
        this.turn += dt * 0.26;
        busy = true;
      }
      l.rig.root.rotation.y = this.turn;
      const base = new THREE.Matrix4().makeRotationY(this.turn);
      const m = new THREE.Matrix4();
      WHEELS.forEach(([wx, wz], i) => {
        m.makeTranslation(wx - (wx > 0 ? 0.5 * l.pose.crush : 0), 0.355, wz).premultiply(base);
        this.wheels.setMatrixAt(i, m);
      });
      this.wheels.instanceMatrix.needsUpdate = true;
    }
    this.burn();
    busy = this.moveCamera(dt) || busy;
    this.draw(dt);
    if (this.pipLane && this.pipRect) busy = true;
    return busy;
  }

  private draw(dt: number): void {
    const r = this.renderer;
    r.setScissorTest(false);
    // Light that lies on the floor has no picture in the floor.
    const flat = [this.pools, this.trails, this.stage, ...this.lanes.flatMap((l) => [l.rig.shadow, l.rig.beam])];
    this.floor.reflect(r, this.scene, this.cam, this.w, this.h, flat);
    r.setViewport(0, 0, this.w, this.h);
    r.render(this.scene, this.cam);
    const l = this.pipLane;
    if (l && this.pipRect && this.mode === 'hall' && l.phase === 'end') this.drawPip(l, dt);
    this.onFrame?.();
  }

  /** The same car once more, a moment earlier and much slower. */
  private drawPip(l: Lane, dt: number): void {
    const r = this.renderer;
    this.pipT += dt;
    const tau = RUNUP.crashed + this.pipAt();
    const now = l.pose;
    const keep = l.tau;
    l.tau = tau;
    const p = endPose(l.outcome, false, tau, l.from, l.seed);
    this.applyPose(l, p);
    const [x, y, w, h] = this.pipRect!;
    const c = this.pip;
    c.aspect = w / h;
    const k = clamp(this.pipT / 3.4);
    c.position.set(FACE - 5 + k * 1.1, 1.35, l.z + 7 - k * 0.9);
    c.lookAt(FACE - 1.5, 0.72, l.z);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    // Neighbours would stand in the picture, so they leave for this one shot.
    const hide: THREE.Object3D[] = this.lanes.filter((o) => o !== l && o.rig.root.visible).map((o) => o.rig.root);
    hide.push(this.walls, this.glows, this.trails);
    hide.forEach((o) => { o.visible = false; });
    const keepAll = [this.wheels, this.frames, this.pools].map((m) => (m.instanceMatrix.array as Float32Array).slice());
    for (let i = 0; i < this.wheels.count; i++) if (Math.floor(i / 4) !== l.i) this.wheels.setMatrixAt(i, zero);
    for (const m of [this.frames, this.pools]) for (let i = 0; i < m.count; i++) if (i !== l.i) m.setMatrixAt(i, zero);
    for (const m of [this.wheels, this.frames, this.pools]) m.instanceMatrix.needsUpdate = true;
    const shine = this.floor.mat.uniforms.uShine.value;
    this.floor.mat.uniforms.uShine.value = 0;
    r.setScissorTest(true);
    r.setScissor(x, this.h - y - h, w, h);
    r.setViewport(x, this.h - y - h, w, h);
    r.render(this.scene, c);
    r.setScissorTest(false);
    this.floor.mat.uniforms.uShine.value = shine;
    hide.forEach((o) => { o.visible = true; });
    [this.wheels, this.frames, this.pools].forEach((m, i) => {
      (m.instanceMatrix.array as Float32Array).set(keepAll[i]);
      m.instanceMatrix.needsUpdate = true;
    });
    l.tau = keep;
    l.pose = now;
    this.applyPose(l, now);
    if (this.pipT > (this.pipQueue.length ? 3.2 : 4.4)) this.nextPip();
  }

  /** Starts drawing again after a rest. Nothing is drawn while nothing moves. */
  wake(): void {
    this.idleFor = 0;
    if (this.manual || this.raf) return;
    this.last = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      const busy = this.tick(dt);
      this.idleFor = busy ? 0 : this.idleFor + dt;
      this.watch(dt);
      this.raf = this.idleFor < 0.25 ? requestAnimationFrame(loop) : 0;
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** When the machine cannot keep up, first the mirror goes, then the resolution. */
  private watch(dt: number): void {
    this.slow = dt > 0.034 ? this.slow + 1 : Math.max(0, this.slow - 2);
    if (this.slow <= 40) return;
    this.slow = 0;
    if (this.floor.on) return this.floor.off();
    if (this.scale <= 0.5) return;
    this.scale = Math.max(0.5, this.scale * 0.8);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * this.scale);
    this.renderer.setSize(this.w, this.h, false);
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  /** Screen position of a point in the picture, in CSS pixels. */
  project(x: number, y: number, z: number): { x: number; y: number; on: boolean } {
    const v = new THREE.Vector3(x, y, z).project(this.cam);
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h, on: v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1 };
  }

  /** Where the names of the lanes belong: the near end of every lane, in CSS pixels. */
  feet(): { x: number; y: number }[] {
    return this.lanes.map((l) => this.project(START - L - 1.1, 0, l.z));
  }

  /** Which lane is under this pixel. */
  pick(px: number, py: number): LaneId | null {
    if (this.lineup) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((px / this.w) * 2 - 1, 1 - (py / this.h) * 2), this.cam);
    const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.4), new THREE.Vector3());
    if (!p || p.x < START - L - 3 || p.x > FACE + 4) return null;
    const i = Math.round(p.z / GAP + (LANES.length - 1) / 2);
    return this.defs[i]?.id ?? null;
  }

  dispose(): void {
    this.stop();
    this.renderer.dispose();
  }
}

export { TOUCH };
