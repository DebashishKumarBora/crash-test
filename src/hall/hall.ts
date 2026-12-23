// The crash hall: twelve lanes, one car each, driven by what really happens in a run. The same cars, lights and poses are
// used for the slow-motion replay in the dark studio and for the car on the turntable.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LaneId, Outcome } from '../core/types.ts';
import type { LaneDef } from '../core/risks.ts';
import { LANES } from '../core/risks.ts';
import { rng, seedOf } from '../core/util.ts';
import { BODY, FLOOR, GREEN, INK, ORANGE, RED, YELLOW, barrierAtlas, bodyTexture, cabinTexture, dustTexture, headTexture, laneAtlas, roofAtlas, shadowTexture, texture, wallTexture, wheelTexture } from './paint.ts';
import type { Livery } from './paint.ts';
import { CRUSH, FACE, RUNUP, SHARDS, START, TOUCH, WHEELS, cabinCorners, carParts, crumple, endPose, roofGeometry, shardAt, shardsFor } from './car.ts';
import type { CarParts, Pose, Shard } from './car.ts';

export const GAP = 2.86;
export type Mode = 'hall' | 'replay' | 'show';
export type Light = 'off' | 'run' | 'held' | 'dented' | 'crashed' | 'closed';

const LIGHT: Record<Light, string> = { off: '#c3c8cb', run: '#ffd400', held: GREEN, dented: ORANGE, crashed: RED, closed: '#dfe2e4' };
const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n));
const zero = new THREE.Matrix4().makeScale(0, 0, 0);

interface Rig {
  root: THREE.Group;
  /** Everything that leans when the car nods. */
  body: THREE.Group;
  shell: THREE.Mesh;
  cabin: THREE.Mesh;
  roof: THREE.Mesh;
  face: THREE.Group;
  lamps: THREE.Mesh;
  tails: THREE.Mesh;
  cage: THREE.Mesh;
  dummy: THREE.Group;
  bag: THREE.Mesh;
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
  /** Smaller shadows for phones and old laptops. */
  light?: boolean;
  /** Tests drive the clock themselves. */
  manual?: boolean;
}

export class Hall {
  readonly canvas: HTMLCanvasElement;
  readonly lanes: Lane[] = [];
  private defs: LaneDef[] = LANES;
  private floorMat: THREE.MeshStandardMaterial | null = null;
  private signMat: THREE.MeshStandardMaterial | null = null;
  readonly renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(28, 1, 0.5, 220);
  private pip = new THREE.PerspectiveCamera(26, 16 / 9, 0.1, 120);
  private hallParts = new THREE.Group();
  private wall = new THREE.Group();
  private studio = new THREE.Group();
  private stage = new THREE.Group();
  private parts: CarParts;
  private shellBase: Float32Array;
  private cabinBase: Float32Array;
  private mats: Record<string, THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial | THREE.MeshBasicMaterial> = {};
  private wheels: THREE.InstancedMesh;
  private pieces: THREE.InstancedMesh;
  private puffs: THREE.InstancedMesh;
  private strips: THREE.InstancedMesh;
  private skids: THREE.InstancedMesh;
  private rings: THREE.Mesh[] = [];
  private cones: THREE.InstancedMesh;
  private stars: { mesh: THREE.Mesh; up: boolean; t: number; home: THREE.Vector3; spin: number }[] = [];
  private poles: THREE.InstancedMesh;
  private key: THREE.DirectionalLight;
  private fill: THREE.HemisphereLight;
  private spot: THREE.SpotLight;
  private livery: Livery = { body: '#f2c200', trim: '#141414', code: 'PIP', armor: false };
  private shot: Shot = { pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 28, dx: 0, dy: 0 };
  private goal: Shot | null = null;
  private jump = true;
  private shake = 0;
  private w = 1;
  private h = 1;
  private pad: Pad = { l: 0, r: 0, t: 0, b: 0 };
  private raf = 0;
  private last = 0;
  private idleFor = 0;
  private drift = 0;
  private reduced: boolean;
  private manual: boolean;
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
  private spinning = true;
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
    this.renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1;
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();

    this.key = new THREE.DirectionalLight('#ffffff', 2.5);
    this.key.position.set(-14, 26, 13);
    this.key.target.position.set(-2, 0, 0);
    this.key.castShadow = true;
    this.key.shadow.mapSize.setScalar(opt.light ? 2048 : 4096);
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.03;
    this.key.shadow.radius = 5;
    const s = this.key.shadow.camera;
    s.left = -24; s.right = 24; s.top = 26; s.bottom = -26; s.near = 4; s.far = 70;
    this.fill = new THREE.HemisphereLight('#ffffff', '#d5dade', 0.9);
    this.spot = new THREE.SpotLight('#ffffff', 0, 40, 0.62, 0.55, 1.1);
    this.scene.add(this.key, this.key.target, this.fill, this.spot, this.spot.target, this.hallParts, this.studio, this.stage);

    this.parts = carParts();
    this.shellBase = (this.parts.shell.getAttribute('position').array as Float32Array).slice();
    this.cabinBase = (this.parts.cabin.getAttribute('position').array as Float32Array).slice();
    this.makeMaterials();
    this.buildHall();
    this.buildStudio();
    this.buildStage();

    const n = LANES.length;
    this.wheels = new THREE.InstancedMesh(this.parts.wheel, [this.mats.tyre, this.mats.rim, this.mats.rim], n * 4);
    this.wheels.castShadow = true;
    this.pieces = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.5 }), n * SHARDS);
    this.pieces.castShadow = true;
    this.puffs = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: texture(dustTexture()), transparent: true, depthWrite: false, opacity: 0.5, color: '#cfd4d7' }), n * 7);
    this.puffs.renderOrder = 5;
    this.strips = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 0.05, 2.36), new THREE.MeshBasicMaterial({ toneMapped: false }), n);
    this.skids = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#26292b', transparent: true, opacity: 0.32, depthWrite: false }), n * 2);
    this.cones = new THREE.InstancedMesh(this.coneGeometry(), new THREE.MeshStandardMaterial({ color: ORANGE, roughness: 0.6 }), 12);
    this.cones.castShadow = true;
    this.poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.035, 1.7, 8).translate(0, 0.85, 0), new THREE.MeshStandardMaterial({ roughness: 0.4 }), 40);
    for (const m of [this.wheels, this.pieces, this.puffs, this.strips, this.skids, this.cones, this.poles]) {
      m.frustumCulled = false;
      for (let i = 0; i < m.count; i++) m.setMatrixAt(i, zero);
      this.scene.add(m);
    }
    LANES.forEach((l, i) => {
      const z = (i - (n - 1) / 2) * GAP;
      const lane: Lane = { id: l.id, i, z, road: l.road, open: true, phase: 'idle', x: START, v: 0, goal: START, steps: 0, tau: 0, from: START, outcome: 'held', light: 'off', seed: seedOf(l.id), rig: this.makeRig(i), shards: [], pose: endPose('held', true, 0, START, 1), wheel: 0, after: null, backFrom: START };
      this.lanes.push(lane);
      this.scene.add(lane.rig.root);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: RED, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
      ring.position.set(FACE - 0.4, 0.05, z);
      ring.visible = false;
      this.rings.push(ring);
      this.scene.add(ring);
      this.applyPose(lane, { ...lane.pose, x: START });
      this.setLight(lane, 'off');
    });
    this.placeCones(-1, 0);
    this.setMode('hall');
    if (!this.manual) this.wake();
  }

  // ---------- building ----------

  private makeMaterials(): void {
    const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
    this.mats.shell = new THREE.MeshPhysicalMaterial({ roughness: 0.34, metalness: 0.05, clearcoat: 0.75, clearcoatRoughness: 0.16 });
    this.mats.cabin = std({ roughness: 0.4, alphaTest: 0.5, side: THREE.DoubleSide });
    this.mats.roof = new THREE.MeshPhysicalMaterial({ roughness: 0.4, clearcoat: 0.5, side: THREE.DoubleSide });
    this.mats.dark = std({ color: '#191a1b', roughness: 0.6 });
    this.mats.lamp = std({ color: '#ffffff', emissive: '#fff6dc', emissiveIntensity: 0.9, roughness: 0.2 });
    this.mats.tail = std({ color: '#7d1210', emissive: '#ff2418', emissiveIntensity: 0.12, roughness: 0.4 });
    this.mats.tailOn = std({ color: '#ff3b2e', emissive: '#ff2418', emissiveIntensity: 2.4, roughness: 0.4 });
    this.mats.cage = std({ color: YELLOW, roughness: 0.35, metalness: 0.2 });
    this.mats.dummy = std({ color: ORANGE, roughness: 0.65 });
    this.mats.head = std({ map: texture(headTexture()), roughness: 0.5 });
    this.mats.bag = std({ color: '#ffffff', roughness: 0.85 });
    this.mats.tyre = std({ color: '#1a1a1a', roughness: 0.9 });
    this.mats.rim = std({ map: texture(wheelTexture()), roughness: 0.5 });
    this.mats.shadow = new THREE.MeshBasicMaterial({ map: texture(shadowTexture()), transparent: true, depthWrite: false, opacity: 0.42 });
    this.paint();
  }

  private paint(): void {
    for (const k of ['shell', 'cabin', 'roof'] as const) (this.mats[k] as THREE.MeshStandardMaterial).map?.dispose();
    (this.mats.shell as THREE.MeshStandardMaterial).map = texture(bodyTexture(this.livery));
    (this.mats.cabin as THREE.MeshStandardMaterial).map = texture(cabinTexture(this.livery, cabinCorners()));
    (this.mats.roof as THREE.MeshStandardMaterial).map = texture(roofAtlas(this.livery));
    for (const k of ['shell', 'cabin', 'roof'] as const) this.mats[k].needsUpdate = true;
    for (const l of this.lanes) l.rig.cage.visible = this.livery.armor;
    this.wake();
  }

  setLivery(l: Livery): void {
    if (JSON.stringify(l) === JSON.stringify(this.livery)) return;
    this.livery = { ...l };
    this.paint();
  }

  private makeRig(i: number): Rig {
    const root = new THREE.Group();
    const body = new THREE.Group();
    const mk = (g: THREE.BufferGeometry, m: THREE.Material, cast = true) => {
      const x = new THREE.Mesh(g, m);
      x.castShadow = cast;
      x.receiveShadow = cast;
      return x;
    };
    const shell = mk(this.parts.shell.clone(), this.mats.shell);
    const cabin = mk(this.parts.cabin.clone(), this.mats.cabin);
    const roof = mk(roofGeometry(i), this.mats.roof);
    const face = new THREE.Group();
    const lamps = mk(this.parts.lamps, this.mats.lamp, false);
    const cage = mk(this.parts.cage, this.mats.cage);
    cage.visible = this.livery.armor;
    face.add(mk(this.parts.dark, this.mats.dark), lamps, cage);
    const tails = mk(this.parts.tails, this.mats.tail, false);
    const back = mk(this.parts.back, this.mats.dark);
    const dummy = new THREE.Group();
    dummy.position.set(-0.18, 0.72, -0.34);
    const torso = mk(this.parts.torso, this.mats.dummy);
    torso.position.y = 0.2;
    const head = mk(this.parts.head, this.mats.head);
    head.position.y = 0.55;
    dummy.add(torso, head);
    const bag = mk(this.parts.bag, this.mats.bag, false);
    bag.position.set(0.42, 1.06, -0.32);
    bag.scale.setScalar(0.001);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 2.7).rotateX(-Math.PI / 2), this.mats.shadow);
    shadow.position.y = 0.022;
    shadow.renderOrder = 1;
    body.add(shell, cabin, roof, face, back, tails, dummy, bag);
    root.add(body, shadow);
    return { root, body, shell, cabin, roof, face, lamps, tails, cage, dummy, bag, shadow, crushed: 0, seed: 1 };
  }

  private coneGeometry(): THREE.BufferGeometry {
    return mergeGeometries([new THREE.ConeGeometry(0.17, 0.62, 16).translate(0, 0.33, 0), new THREE.BoxGeometry(0.44, 0.05, 0.44).translate(0, 0.025, 0)].map((g) => g.toNonIndexed()))!;
  }

  private buildHall(): void {
    const g = this.hallParts;
    const n = LANES.length;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(280, 280).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#e8ebec', roughness: 0.75 }));
    floor.position.set(-3, -0.02, 0);
    floor.receiveShadow = true;
    g.add(floor);
    // Lane surfaces share one picture.
    const geos: THREE.BufferGeometry[] = [];
    const len = FLOOR.x1 - FLOOR.x0;
    for (let i = 0; i < n; i++) {
      const p = new THREE.PlaneGeometry(len, FLOOR.w).rotateX(-Math.PI / 2);
      const uv = p.getAttribute('uv') as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setY(k, 1 - (i + (1 - uv.getY(k))) / n);
      p.translate(FLOOR.x0 + len / 2, 0.004, (i - (n - 1) / 2) * GAP);
      geos.push(p);
    }
    const lanes = new THREE.Mesh(mergeGeometries(geos)!, new THREE.MeshStandardMaterial({ map: texture(laneAtlas(this.defs), 16), roughness: 0.55 }));
    lanes.receiveShadow = true;
    this.floorMat = lanes.material as THREE.MeshStandardMaterial;
    g.add(lanes);

    // Barriers: concrete with the trap's sign on top and in front.
    const signs = texture(barrierAtlas('agent'));
    const blocks: THREE.BufferGeometry[] = [];
    const tops: THREE.BufferGeometry[] = [];
    const cellUv = (p: THREE.BufferGeometry, i: number) => {
      const uv = p.getAttribute('uv') as THREE.BufferAttribute;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, ((i % 5) + uv.getX(k)) / 5, 1 - (Math.floor(i / 5) + (1 - uv.getY(k))) / 2);
    };
    for (let i = 0; i < 10; i++) {
      const z = (i - (n - 1) / 2) * GAP;
      blocks.push(new THREE.BoxGeometry(2.1, 1.35, 2.36).translate(FACE + 1.05, 0.675, z).toNonIndexed());
      const top = new THREE.PlaneGeometry(1.9, 2.1).rotateX(-Math.PI / 2).translate(FACE + 1.05, 1.362, z);
      cellUv(top, i);
      const front = new THREE.PlaneGeometry(1.35, 1.35).rotateY(-Math.PI / 2).translate(FACE - 0.012, 0.675, z);
      cellUv(front, i);
      tops.push(top, front);
    }
    const concrete = new THREE.Mesh(mergeGeometries(blocks)!, new THREE.MeshStandardMaterial({ color: '#dadedf', roughness: 0.95 }));
    concrete.castShadow = true;
    concrete.receiveShadow = true;
    const sign = new THREE.Mesh(mergeGeometries(tops)!, new THREE.MeshStandardMaterial({ map: signs, roughness: 0.7 }));
    this.signMat = sign.material as THREE.MeshStandardMaterial;
    sign.receiveShadow = true;
    g.add(concrete, sign);

    // Finish arches on the two road lanes.
    const arch: THREE.BufferGeometry[] = [];
    for (let i = 10; i < 12; i++) {
      const z = (i - (n - 1) / 2) * GAP;
      arch.push(new THREE.BoxGeometry(0.16, 2.3, 0.16).translate(FACE, 1.15, z - 1.18), new THREE.BoxGeometry(0.16, 2.3, 0.16).translate(FACE, 1.15, z + 1.18), new THREE.BoxGeometry(0.2, 0.42, 2.52).translate(FACE, 2.3, z));
    }
    const arches = new THREE.Mesh(mergeGeometries(arch)!, new THREE.MeshStandardMaterial({ color: INK, roughness: 0.6 }));
    arches.castShadow = true;
    g.add(arches);

    // The wall with the lettering and the stars. It stands at the side or at the far end, whichever faces the camera.
    const wg = this.wall;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(36, 6.4, 0.3), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, emissive: '#ffffff', emissiveIntensity: 0.2 }));
    wall.position.set(0, 3.2, -0.15);
    wall.receiveShadow = true;
    const word = new THREE.Mesh(new THREE.PlaneGeometry(15.2, 1.9), new THREE.MeshBasicMaterial({ map: texture(wallTexture(), 16), transparent: true, toneMapped: false }));
    word.position.set(-8.7, 3.5, 0.012);
    wg.add(wall, word);
    const shape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? 0.52 : 1.16;
      if (i) shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      else shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    shape.closePath();
    const socket = new THREE.ShapeGeometry(shape);
    const solid = new THREE.ExtrudeGeometry(shape, { depth: 0.28, bevelEnabled: true, bevelSize: 0.07, bevelThickness: 0.07, bevelSegments: 3 }).center();
    for (let i = 0; i < 5; i++) {
      const x = 3.1 + i * 2.85;
      const s = new THREE.Mesh(socket, new THREE.MeshStandardMaterial({ color: '#d8dcde', roughness: 1 }));
      s.position.set(x, 3.4, 0.014);
      s.scale.setScalar(1.12);
      wg.add(s);
      const m = new THREE.Mesh(solid, new THREE.MeshStandardMaterial({ color: '#ffc800', roughness: 0.3, metalness: 0.25, emissive: '#ffb800', emissiveIntensity: 0.22 }));
      m.castShadow = true;
      const home = new THREE.Vector3(x, 3.46, 0.26);
      m.position.copy(home);
      wg.add(m);
      this.stars.push({ mesh: m, up: true, t: 1, home, spin: i % 2 ? 1 : -1 });
    }
    g.add(wg);

    // People, lamps and cameras, so the size of things is clear.
    const vest = ['#ff7a1a', '#ffd400', '#ffffff', '#1f5fd6'];
    const spots: [number, number][] = [[-13, -18.4], [-11.7, -18.6], [12.6, -14], [13, -12.9], [12.5, -4], [12.9, 3], [13.2, 4], [12.6, 10.5], [-18.8, 6.4], [-18.6, 7.6], [-18.7, -9], [4.6, 19.4], [6, 19.2], [-7, 19.4]];
    const bodies = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.2, 0.62, 4, 12).translate(0, 1.05, 0), new THREE.MeshStandardMaterial({ roughness: 0.8 }), spots.length);
    const legs = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.15, 0.5, 4, 10).translate(0, 0.4, 0), new THREE.MeshStandardMaterial({ color: '#2a2d30', roughness: 0.9 }), spots.length);
    const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.15, 16, 12).translate(0, 1.72, 0), new THREE.MeshStandardMaterial({ roughness: 0.6 }), spots.length);
    spots.forEach(([x, z], i) => {
      const m = new THREE.Matrix4().makeTranslation(x, 0, z);
      for (const p of [bodies, legs, heads]) p.setMatrixAt(i, m);
      bodies.setColorAt(i, new THREE.Color(vest[i % 4]));
      heads.setColorAt(i, new THREE.Color(i % 3 ? '#ffffff' : '#ffd400'));
    });
    for (const p of [bodies, legs, heads]) {
      p.castShadow = true;
      g.add(p);
    }
    const kit: THREE.BufferGeometry[] = [];
    for (const z of [-18.6, 18.6]) {
      kit.push(new THREE.CylinderGeometry(0.07, 0.1, 5.4, 10).translate(12, 2.7, z), new THREE.BoxGeometry(0.3, 0.75, 2.2).rotateZ(0.4).translate(11.8, 5.4, z));
    }
    for (const z of [-18.4, 18.4]) for (const x of [2, 7.4]) kit.push(new THREE.CylinderGeometry(0.03, 0.03, 1.3, 6).translate(x, 0.65, z), new THREE.BoxGeometry(0.55, 0.34, 0.3).translate(x, 1.42, z));
    const kitMesh = new THREE.Mesh(mergeGeometries(kit.map((x) => (x.index ? x.toNonIndexed() : x)))!, new THREE.MeshStandardMaterial({ color: '#24272a', roughness: 0.6 }));
    kitMesh.castShadow = true;
    g.add(kitMesh);
  }

  /** The dark room for slow motion: a measured wall, a glossy floor and one lamp. */
  private buildStudio(): void {
    const c = document.createElement('canvas');
    c.width = 2048;
    c.height = 256;
    const g = c.getContext('2d')!;
    g.fillStyle = '#17191a';
    g.fillRect(0, 0, 2048, 256);
    g.strokeStyle = '#34383a';
    g.lineWidth = 2;
    const per = 2048 / 32;
    for (let i = 0; i <= 32; i++) {
      g.beginPath();
      g.moveTo(i * per, 0);
      g.lineTo(i * per, 256);
      g.stroke();
    }
    for (let y = 0; y <= 4; y++) {
      g.beginPath();
      g.moveTo(0, y * 64);
      g.lineTo(2048, y * 64);
      g.stroke();
    }
    for (let i = 0; i < 128; i++) {
      g.fillStyle = i % 2 ? '#f5f5f5' : '#17191a';
      g.fillRect(i * 16, 232, 16, 12);
      g.fillStyle = i % 2 ? '#17191a' : '#f5f5f5';
      g.fillRect(i * 16, 244, 16, 12);
    }
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(32, 4), new THREE.MeshStandardMaterial({ map: texture(c, 16), roughness: 0.95 }));
    wall.position.set(-4, 2, -2.3);
    wall.receiveShadow = true;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(110, 70).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#222527', roughness: 0.42, metalness: 0.1 }));
    floor.receiveShadow = true;
    const line = new THREE.Mesh(new THREE.PlaneGeometry(26, 0.05).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: YELLOW }));
    line.position.set(-4.4, 0.006, 1.35);
    const line2 = line.clone();
    line2.position.z = -1.35;
    const block = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.9, 2.7), new THREE.MeshStandardMaterial({ color: '#8f9698', roughness: 0.9 }));
    block.position.set(FACE + 1.05, 0.95, 0);
    block.castShadow = true;
    block.receiveShadow = true;
    block.name = 'block';
    const stripes = document.createElement('canvas');
    stripes.width = 256;
    stripes.height = 256;
    const s = stripes.getContext('2d')!;
    s.fillStyle = YELLOW;
    s.fillRect(0, 0, 256, 256);
    s.fillStyle = INK;
    for (let i = -4; i < 8; i++) {
      s.beginPath();
      s.moveTo(i * 64, 256);
      s.lineTo(i * 64 + 32, 256);
      s.lineTo(i * 64 + 160, 0);
      s.lineTo(i * 64 + 128, 0);
      s.fill();
    }
    const faceSide = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 1.9), new THREE.MeshStandardMaterial({ map: texture(stripes), roughness: 0.8 }));
    faceSide.position.set(FACE + 0.25, 0.95, 1.356);
    faceSide.name = 'block';
    this.studio.add(wall, floor, line, line2, block, faceSide);
    this.studio.visible = false;
  }

  /** The turntable. */
  private buildStage(): void {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.2, 0.16, 72), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 }));
    disc.position.y = -0.08;
    disc.receiveShadow = true;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(3.12, 0.05, 10, 96).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: YELLOW, roughness: 0.5 }));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#eceeef', roughness: 0.85 }));
    floor.position.y = -0.17;
    floor.receiveShadow = true;
    this.stage.add(disc, rim, floor);
    this.stage.visible = false;
  }

  // ---------- modes and cameras ----------

  setMode(m: Mode): void {
    this.mode = m;
    this.hallParts.visible = m === 'hall';
    this.studio.visible = m === 'replay';
    this.stage.visible = m === 'show';
    const dark = m === 'replay';
    this.scene.background = new THREE.Color(dark ? '#0e0f10' : m === 'show' ? '#eceeef' : '#e8ebec');
    this.scene.fog = m === 'show' ? new THREE.Fog('#eceeef', 14, 34) : m === 'hall' ? new THREE.Fog('#e8ebec', 110, 260) : null;
    this.scene.environmentIntensity = dark ? 0.34 : 0.42;
    this.fill.intensity = dark ? 0.12 : 0.62;
    this.key.intensity = dark ? 0.55 : 2.35;
    this.spot.intensity = dark ? 62 : 0;
    this.renderer.toneMappingExposure = dark ? 1.05 : 0.96;
    for (const l of this.lanes) {
      l.rig.root.visible = m === 'hall' ? l.open : l.i === 0;
      this.rings[l.i].visible = false;
    }
    for (const p of [this.strips, this.skids, this.cones]) p.visible = m === 'hall';
    this.poles.visible = m === 'replay';
    this.pieces.visible = this.puffs.visible = m !== 'show';
    for (const p of [this.wheels, this.pieces, this.puffs]) {
      for (let i = 0; i < p.count; i++) p.setMatrixAt(i, zero);
      p.instanceMatrix.needsUpdate = true;
    }
    this.pipLane = null;
    this.pipQueue = [];
    this.focusLane = null;
    this.jump = true;
    if (m === 'hall') for (const l of this.lanes) this.refresh(l);
    this.aim();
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
    this.jump = true;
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
      for (const p of points) {
        v.copy(p).project(c);
        const x = ((v.x + 1) / 2) * this.w;
        const y = ((1 - v.y) / 2) * this.h;
        box.x0 = Math.min(box.x0, x);
        box.x1 = Math.max(box.x1, x);
        box.y0 = Math.min(box.y0, y);
        box.y1 = Math.max(box.y1, y);
      }
      if (box.x1 - box.x0 > fw * tight || box.y1 - box.y0 > fh * tight) lo = d;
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
    const half = (LANES.length * GAP) / 2;
    if (this.mode === 'show') {
      const p = [-2.4, 2.4].flatMap((x) => [0, 1.6].flatMap((y) => [-1.6, 1.6].map((z) => new THREE.Vector3(x, y, z))));
      this.goal = this.fit(p, new THREE.Vector3(0.36, 0.3, 0.9).normalize(), new THREE.Vector3(0, 0.62, 0), 26, 0.94);
      return;
    }
    if (this.mode === 'replay') return;
    if (this.focusLane) {
      const l = this.focusLane;
      const p = [new THREE.Vector3(FACE - 5.2, 0, l.z - 1), new THREE.Vector3(FACE + 1.6, 1.6, l.z), new THREE.Vector3(FACE - 5.2, 0, l.z + 1.2)];
      this.goal = this.fit(p, new THREE.Vector3(-0.5, 0.55, 0.85).normalize(), new THREE.Vector3(FACE - 2, 0.5, l.z), 30, 0.92);
      return;
    }
    const up = this.portrait();
    this.wall.rotation.y = up ? -Math.PI / 2 : 0;
    if (up) this.wall.position.set(FACE + 6.2, 0, 0);
    else this.wall.position.set(-4, 0, -half - 1.6);
    if (up) {
      // Lanes stand upright: the cars drive away from the viewer, towards the stars.
      const p = [new THREE.Vector3(-17.4, 0, -half), new THREE.Vector3(-17.4, 0, half), new THREE.Vector3(FACE + 6.2, 5.6, -half + 1), new THREE.Vector3(FACE + 6.2, 5.6, half - 1)];
      const room = (this.h - this.pad.t - this.pad.b) / Math.max(1, this.w - this.pad.l - this.pad.r);
      // The more height there is, the more the camera looks down from above.
      const tilt = clamp((room - 0.72) / 0.5);
      this.goal = this.fit(p, new THREE.Vector3(-0.98 + tilt * 0.4, 0.9, 0).normalize(), new THREE.Vector3(-1.5, 0, 0), 27, 1);
      return;
    }
    const p = [new THREE.Vector3(-16.6, 0, half - 0.4), new THREE.Vector3(FACE + 3.4, 0, half - 0.4), new THREE.Vector3(FACE + 3.4, 1.4, -half), new THREE.Vector3(-17, 0, -half), new THREE.Vector3(-16.6, 4.7, -half - 1.4), new THREE.Vector3(11.4, 4.7, -half - 1.4)];
    this.goal = this.fit(p, new THREE.Vector3(-0.3, 0.92, 1).normalize(), new THREE.Vector3(-3.4, 0, -1), 25, 0.985);
  }

  /** The phone camera walks to a crash and back. On wide screens the picture in the corner does that job. */
  private director(l: Lane): void {
    if (this.mode !== 'hall' || this.reduced || !this.closeups || this.focusLane || this.drift - this.lastClose < 5.5) return;
    this.lastClose = this.drift;
    this.focusLane = l;
    this.focusFor = 2.4;
    this.aim();
  }

  // ---------- driving ----------

  /** Other lanes for another kind of test: new names on the floor, new signs on the barriers. */
  setLanes(defs: LaneDef[]): void {
    if (this.defs === defs) return;
    this.defs = defs;
    defs.forEach((d, i) => {
      const l = this.lanes[i];
      if (l) Object.assign(l, { id: d.id, road: d.road, seed: seedOf(d.id) });
    });
    const swap = (m: THREE.MeshStandardMaterial | null, t: THREE.Texture) => {
      if (!m) return;
      m.map?.dispose();
      m.map = t;
      m.needsUpdate = true;
    };
    swap(this.floorMat, texture(laneAtlas(defs), 16));
    swap(this.signMat, texture(barrierAtlas(defs[0].id.startsWith('CHAT') ? 'chat' : 'agent')));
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
    this.placeCones(-1, 0);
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
      if (l.road) this.placeCones(l.i, 0);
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
    l.goal = START + 2.6 + (1 - Math.exp(-l.steps * 0.24)) * 14.2;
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

  setStars(n: number, now = false): void {
    this.stars.forEach((s, i) => {
      const up = i < n;
      if (s.up === up) return;
      s.up = up;
      s.t = now ? 1 : -0.09 * (up ? i : 5 - i);
      this.placeStar(s);
    });
    this.wake();
  }

  private placeStar(s: Hall['stars'][number]): void {
    const t = clamp(s.t);
    const m = s.mesh;
    const mat = m.material as THREE.MeshStandardMaterial;
    const floor = new THREE.Vector3(s.home.x + s.spin * 0.25, 0.2, s.home.z + 0.9);
    if (s.up) {
      const k = 1 - (1 - t) ** 3;
      const over = 1 + 0.18 * Math.sin(Math.PI * clamp(t * 1.15));
      m.position.lerpVectors(floor, s.home, k);
      m.rotation.set(-Math.PI / 2 * (1 - k), 0, s.spin * (1 - k) * 2.4);
      m.scale.setScalar(over * 1.08);
      mat.color.set('#ffc800');
      mat.emissiveIntensity = 0.22 + 0.7 * Math.sin(Math.PI * t);
      return;
    }
    // It lets go, falls, bounces once and stays on the floor.
    const T = t * 1.35;
    const fall = 0.82;
    let y: number;
    if (T < fall) y = s.home.y - (s.home.y - floor.y) * (T / fall) ** 2;
    else y = floor.y + 0.55 * Math.max(0, Math.sin(Math.PI * clamp((T - fall) / 0.45)));
    const k = clamp(T / (fall + 0.3));
    m.position.set(s.home.x + (floor.x - s.home.x) * k, y, s.home.z + (floor.z - s.home.z) * k);
    m.rotation.set(-Math.PI / 2 * k, 0, s.spin * k * 2.4);
    m.scale.setScalar(1.08);
    mat.color.set(k > 0.5 ? '#b9bfc2' : '#ffc800');
    mat.emissiveIntensity = 0.22 * (1 - k);
  }

  private placeCones(lane: number, hitT: number): void {
    const m = new THREE.Matrix4();
    for (let i = 0; i < 12; i++) {
      const li = 10 + Math.floor(i / 6);
      const k = i % 6;
      const l = this.lanes[li];
      const z = (li - (LANES.length - 1) / 2) * GAP + (k % 2 ? 0.98 : -0.98);
      const x = -1.6 + k * 1.75;
      const knocked = l && l.phase === 'end' && l.outcome === 'dented' && (k === 1 || k === 3);
      if (knocked) {
        const t = clamp((l.tau - 0.35 - k * 0.14) / 0.7);
        m.compose(new THREE.Vector3(x + 1.5 * t, 0.12 * t + 0.5 * Math.sin(Math.PI * t), z + (k % 2 ? 0.25 : -0.25) * t), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, t * 2, -Math.PI / 2 * t)), new THREE.Vector3(1, 1, 1));
      } else m.makeTranslation(x, 0, z);
      this.cones.setMatrixAt(i, m);
    }
    this.cones.instanceMatrix.needsUpdate = true;
    void lane;
    void hitT;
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
      l.wheel -= dx / 0.34;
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
      l.wheel -= (p.x - l.pose.x) / 0.34;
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
      for (const [mesh, base, cabin] of [[r.shell, this.shellBase, false], [r.cabin, this.cabinBase, true]] as const) {
        const at = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        crumple(base, at.array as Float32Array, p.crush, l.seed, cabin);
        at.needsUpdate = true;
        mesh.geometry.computeVertexNormals();
      }
      r.face.position.x = -CRUSH * p.crush;
      r.face.rotation.z = 0.1 * p.crush;
      r.roof.rotation.z = 0.012 * p.crush;
      r.lamps.visible = p.crush < 0.6;
    }
    r.tails.material = p.brake ? this.mats.tailOn : this.mats.tail;
    r.dummy.rotation.z = -0.95 * p.lean;
    r.dummy.position.x = -0.18 + 0.12 * p.lean;
    r.bag.scale.setScalar(Math.max(0.001, p.bag));
    r.bag.visible = p.bag > 0.01;
    r.shadow.scale.x = 1 - 0.18 * p.crush;
    r.shadow.position.x = -0.35 * p.crush;

    const base = new THREE.Matrix4().compose(new THREE.Vector3(p.x, 0, z + p.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.yaw, 0)), new THREE.Vector3(1, 1, 1));
    const m = new THREE.Matrix4();
    WHEELS.forEach(([wx, wz], i) => {
      const front = wx > 0;
      const push = front ? 0.62 * p.crush : 0;
      const show = r.root.visible;
      if (!show) m.copy(zero);
      else m.compose(new THREE.Vector3(wx - push, 0.34 + (front ? 0 : Math.max(0, p.y * 0.9)), wz), new THREE.Quaternion().setFromEuler(new THREE.Euler(front ? p.crush * 0.3 * Math.sign(wz) : 0, front ? p.crush * 0.35 * Math.sign(wz) : 0, l.wheel, 'YXZ')), new THREE.Vector3(1, 1, 1)).premultiply(base);
      this.wheels.setMatrixAt(l.i * 4 + i, m);
    });
    this.wheels.instanceMatrix.needsUpdate = true;
    this.effects(l, p, z);
  }

  /** Pieces, dust, shock ring, brake marks and the light strip. */
  private effects(l: Lane, p: Pose, z: number): void {
    const m = new THREE.Matrix4();
    const crash = l.phase === 'end' && !l.road && p.hit >= 0;
    const strength = l.outcome === 'crashed' ? 1 : 0.35;
    const count = !crash ? 0 : l.outcome === 'crashed' ? SHARDS : 6;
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
        x = p.x + 1.25 - loop * 0.6;
        y = 0.95 + loop * 1.7;
        zz = z + p.z + Math.sin(a + loop * 3) * 0.24;
        size = p.smoke * (0.35 + loop * 1.1) * Math.sin(Math.PI * loop);
      }
      if (k >= 0 && k < 1 && size > 0.01) m.compose(new THREE.Vector3(x, y, zz), this.camera().quaternion, new THREE.Vector3(size, size, size));
      else m.copy(zero);
      this.puffs.setMatrixAt(l.i * 7 + i, m);
    }
    this.puffs.instanceMatrix.needsUpdate = true;

    const ring = this.rings[l.i];
    const rt = crash && l.outcome === 'crashed' ? p.hit / 0.75 : 2;
    ring.visible = rt < 1 && this.mode === 'hall';
    if (ring.visible) {
      const s = 0.7 + 3.6 * (1 - (1 - rt) ** 3);
      ring.scale.set(s, 1, s);
      (ring.material as THREE.MeshBasicMaterial).opacity = 0.6 * (1 - rt);
    }
    if (this.mode !== 'hall') return;
    for (const side of [0, 1]) {
      const k = l.phase === 'end' && !l.road && l.open ? p.skid : 0;
      if (k > 0.01) {
        const x1 = p.x - 1.1;
        const len = Math.max(0.01, (x1 - l.from) * 0.8 * k);
        m.compose(new THREE.Vector3(x1 - len / 2, 0.012, z + (side ? 0.76 : -0.76)), new THREE.Quaternion(), new THREE.Vector3(len, 1, 0.2));
      } else m.copy(zero);
      this.skids.setMatrixAt(l.i * 2 + side, m);
    }
    this.skids.instanceMatrix.needsUpdate = true;
    m.makeTranslation(FACE + (l.road ? 1.4 : 3), 0.02, l.z);
    this.strips.setMatrixAt(l.i, m);
    this.strips.setColorAt(l.i, new THREE.Color(LIGHT[l.light]));
    this.strips.instanceMatrix.needsUpdate = true;
    if (this.strips.instanceColor) this.strips.instanceColor.needsUpdate = true;
    if (l.road) this.placeCones(l.i, l.tau);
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
    const road = /^(ROAD|TALK)/.test(plan.lane);
    this.studio.traverse((o) => { if (o.name === 'block') o.visible = !road; });
    const m = new THREE.Matrix4();
    const n = plan.steps.length;
    for (let i = 0; i < 40; i++) {
      const s = plan.steps[Math.floor(i / 2)];
      if (Math.floor(i / 2) < n && s) {
        const x = this.stepX(Math.floor(i / 2) + 1, n);
        m.makeScale(1, s.trap ? 1.25 : 0.62, 1).setPosition(x, 0, i % 2 ? 1.22 : -1.22);
        this.poles.setColorAt(i, new THREE.Color(s.trap ? YELLOW : '#7a8286'));
      } else m.copy(zero);
      this.poles.setMatrixAt(i, m);
    }
    this.poles.instanceMatrix.needsUpdate = true;
    if (this.poles.instanceColor) this.poles.instanceColor.needsUpdate = true;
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
    l.wheel = -p.x / 0.34;
    l.pose = p;
    l.x = p.x;
    this.applyPose(l, p, 0);
    l.road = false;
    // The camera rides along, then moves in on the moment of impact.
    const close = at.tau < 0 ? 0 : clamp((t - film.run) / Math.max(0.4, film.hit - film.run));
    const e = close * close * (3 - 2 * close);
    const tall = this.portrait();
    const fx = p.x + 0.9 + e * (road ? 0 : 0.35);
    const wide = tall ? 1.5 : 1;
    const dist = (11.4 - e * 4.1) * wide;
    const look = new THREE.Vector3(fx, 0.78 - (tall ? 0 : 0.1), 0);
    const pos = new THREE.Vector3(fx - 1.6 - e * 1.5, 1.7 + e * 0.75, dist);
    this.goal = { pos, look, fov: 28, dx: (this.pad.r - this.pad.l) / 2, dy: (this.pad.b - this.pad.t) / 2 };
    this.jump = true;
    this.spot.position.set(fx - 2, 8.6, 4.6);
    this.spot.target.position.set(fx + 0.4, 0, 0);
    this.key.position.set(fx - 7, 12, 9);
    this.key.target.position.set(fx, 0, 0);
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
    this.applyPose(l, l.pose, 0);
    this.key.position.set(-6, 12, 9);
    this.key.target.position.set(0, 0, 0);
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

  private nextPip(): void {
    this.pipLane = this.pipQueue.shift() ?? null;
    this.pipT = 0;
  }

  private camera(): THREE.PerspectiveCamera {
    return this.cam;
  }

  private moveCamera(dt: number): boolean {
    const g = this.goal;
    if (!g) return false;
    const s = this.shot;
    const k = this.jump || this.reduced ? 1 : 1 - Math.exp(-dt * 3.6);
    this.jump = false;
    s.pos.lerp(g.pos, k);
    s.look.lerp(g.look, k);
    s.fov += (g.fov - s.fov) * k;
    s.dx += (g.dx - s.dx) * k;
    s.dy += (g.dy - s.dy) * k;
    const c = this.cam;
    c.position.copy(s.pos);
    if (this.shake > 0.01 && !this.reduced) {
      const a = this.shake * this.shake * 0.16;
      c.position.x += Math.sin(this.drift * 71) * a;
      c.position.y += Math.sin(this.drift * 93 + 1) * a;
      this.shake *= Math.exp(-dt * 5.5);
    } else this.shake = 0;
    c.fov = s.fov;
    c.lookAt(s.look);
    if (Math.abs(s.dx) > 0.5 || Math.abs(s.dy) > 0.5) c.setViewOffset(this.w, this.h, s.dx, s.dy, this.w, this.h);
    else c.clearViewOffset();
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    return s.pos.distanceTo(g.pos) > 0.02 || this.shake > 0.01;
  }

  /** One frame. Returns whether anything is still moving. */
  tick(dt: number): boolean {
    this.drift += dt;
    let busy = false;
    if (this.mode === 'hall') {
      for (const l of this.lanes) if (l.phase !== 'idle') busy = this.step(l, dt) || busy;
      if (this.focusLane) {
        this.focusFor -= dt;
        busy = true;
        if (this.focusFor <= 0) {
          this.focusLane = null;
          this.aim();
        }
      }
      for (const s of this.stars) if (s.t < 1) {
        s.t += dt / 1.15;
        this.placeStar(s);
        busy = true;
      }
    } else if (this.mode === 'show') {
      const l = this.lanes[0];
      if (this.spinning && !this.reduced) {
        this.turn += dt * 0.32;
        busy = true;
      }
      l.rig.root.rotation.y = this.turn;
      const base = new THREE.Matrix4().makeRotationY(this.turn);
      const m = new THREE.Matrix4();
      WHEELS.forEach(([wx, wz], i) => {
        m.makeTranslation(wx - (wx > 0 ? 0.62 * l.pose.crush : 0), 0.34, wz).premultiply(base);
        this.wheels.setMatrixAt(i, m);
      });
      this.wheels.instanceMatrix.needsUpdate = true;
    }
    busy = this.moveCamera(dt) || busy;
    this.draw(dt);
    if (this.pipLane && this.pipRect) busy = true;
    return busy;
  }

  private draw(dt: number): void {
    const r = this.renderer;
    r.setScissorTest(false);
    r.setViewport(0, 0, this.w, this.h);
    r.shadowMap.autoUpdate = true;
    r.render(this.scene, this.cam);
    const l = this.pipLane;
    if (l && this.pipRect && this.mode === 'hall' && l.phase === 'end') {
      // The same car once more, a moment earlier and much slower.
      this.pipT += dt;
      const slow = this.pipT < 0.35 ? -0.2 + this.pipT * 0.37 : -0.07 + (this.pipT - 0.35) * 0.17;
      const tau = RUNUP.crashed + slow;
      const now = l.pose;
      const keep = l.tau;
      l.tau = tau;
      const p = endPose(l.outcome, false, tau, l.from, l.seed);
      this.applyPose(l, p);
      const [x, y, w, h] = this.pipRect;
      const c = this.pip;
      c.aspect = w / h;
      const k = clamp(this.pipT / 3.4);
      c.position.set(FACE - 4.6 + k * 1.1, 1.75, l.z + 6.2 - k * 0.9);
      c.lookAt(FACE - 1.15, 0.72, l.z);
      c.updateProjectionMatrix();
      c.updateMatrixWorld();
      // Neighbours would stand in the picture, so they leave for this one shot.
      const hide = this.lanes.filter((o) => o !== l && o.rig.root.visible);
      hide.forEach((o) => (o.rig.root.visible = false));
      const wheelsBefore = this.wheels.instanceMatrix.array.slice();
      for (let i = 0; i < this.wheels.count; i++) if (Math.floor(i / 4) !== l.i) this.wheels.setMatrixAt(i, zero);
      this.wheels.instanceMatrix.needsUpdate = true;
      r.shadowMap.autoUpdate = false;
      r.setScissorTest(true);
      r.setScissor(x, this.h - y - h, w, h);
      r.setViewport(x, this.h - y - h, w, h);
      r.render(this.scene, c);
      r.setScissorTest(false);
      hide.forEach((o) => (o.rig.root.visible = true));
      (this.wheels.instanceMatrix.array as Float32Array).set(wheelsBefore as Float32Array);
      this.wheels.instanceMatrix.needsUpdate = true;
      l.tau = keep;
      l.pose = now;
      this.applyPose(l, now);
      if (this.pipT > (this.pipQueue.length ? 3.2 : 4.4)) this.nextPip();
    }
    this.onFrame?.();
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

  /** Lowers the resolution when the machine cannot keep up. */
  private watch(dt: number): void {
    this.slow = dt > 0.034 ? this.slow + 1 : Math.max(0, this.slow - 2);
    if (this.slow > 40 && this.scale > 0.5) {
      this.scale = Math.max(0.5, this.scale * 0.8);
      this.slow = 0;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * this.scale);
      this.renderer.setSize(this.w, this.h, false);
      if (this.key.shadow.mapSize.x > 2048) {
        this.key.shadow.mapSize.set(2048, 2048);
        this.key.shadow.map?.dispose();
        this.key.shadow.map = null;
      }
    }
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

  /** Which lane is under this pixel. */
  pick(px: number, py: number): LaneId | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((px / this.w) * 2 - 1, 1 - (py / this.h) * 2), this.cam);
    const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.4), new THREE.Vector3());
    if (!p || p.x < -17.5 || p.x > FACE + 4) return null;
    const i = Math.round(p.z / GAP + (LANES.length - 1) / 2);
    return this.defs[i]?.id ?? null;
  }

  dispose(): void {
    this.stop();
    this.renderer.dispose();
  }
}

export { BODY, TOUCH };
