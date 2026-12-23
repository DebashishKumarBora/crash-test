// The floor: polished black concrete. It mirrors cars and lights, and it carries the fine lines of the twelve lanes.
// The mirror is a second, smaller picture of the hall seen from below. Weak machines go without it.
import * as THREE from 'three';

const VERTEX = `
uniform mat4 uTexture;
varying vec3 vWorld;
varying vec4 vMirror;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vMirror = uTexture * w;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAGMENT = `
uniform sampler2D uMirror;
uniform float uShine;
uniform float uLines;
uniform float uTicks;
uniform float uGap;
uniform float uHalf;
uniform vec2 uEnds;
uniform vec3 uBase;
uniform vec4 uPool;
varying vec3 vWorld;
varying vec4 vMirror;

float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
/* A line of a real width that never flickers when it gets thinner than a pixel. */
float stroke(float d, float wide, float px) { return clamp((wide - d) / px + 0.5, 0.0, 1.0) * min(1.0, wide * 2.0 / px); }

void main() {
  vec3 eye = normalize(cameraPosition - vWorld);
  float rough = 0.6 * noise(vWorld.xz * 0.9) + 0.4 * noise(vWorld.xz * 5.0);
  float graze = pow(1.0 - clamp(eye.y, 0.0, 1.0), 3.0);

  // Light from above falls into the middle of the hall and fades to black at its edges.
  float far = length((vWorld.xz - uPool.xy) * vec2(1.0, 0.82)) / uPool.z;
  vec3 color = uBase * uPool.w * exp(-far * far) * (0.8 + 0.4 * rough);

  if (uShine > 0.0 && vMirror.w > 0.0) {
    vec2 uv = vMirror.xy / vMirror.w;
    vec3 m = vec3(0.0);
    float sum = 0.0;
    // The picture in the floor is smeared a little, more upwards than sideways, with fine grain instead of steps.
    float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float reach = 0.0036 + 0.005 * rough;
    for (int i = 0; i < 16; i++) {
      float k = (float(i) + turn) / 16.0;
      float w = 1.0 - 0.75 * k;
      float a = 6.2831 * fract(float(i) * 0.618 + turn * 0.0625);
      vec2 off = vec2(cos(a) * 0.75, sin(a) * 1.9 + 1.1) * reach * k;
      m += texture2D(uMirror, uv + off, 1.3 + 1.2 * k).rgb * w;
      sum += w;
    }
    color += m / sum * uShine * mix(0.16, 0.7, graze) * (0.82 + 0.3 * rough);
  }

  if (uLines > 0.0) {
    float px = max(fwidth(vWorld.z), fwidth(vWorld.x));
    float inX = smoothstep(uEnds.x - 1.6, uEnds.x + 0.4, vWorld.x) * (1.0 - smoothstep(uEnds.y - 0.02, uEnds.y, vWorld.x));
    float inZ = step(abs(vWorld.z), uHalf + 0.03);
    float z = (vWorld.z + uHalf) / uGap;
    float border = abs(z - floor(z + 0.5)) * uGap;
    float line = stroke(border, 0.012, px);
    float metre = abs(fract(vWorld.x + 0.5) - 0.5);
    float five = step(abs(fract(vWorld.x / 5.0 + 0.5) - 0.5) * 5.0, 0.3);
    line = max(line, uTicks * stroke(metre, 0.009, px) * step(border, mix(0.09, 0.2, five)));
    color += vec3(line * inX * inZ * uLines);
  }
  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Floor {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  private target: THREE.WebGLRenderTarget | null = null;
  private eye = new THREE.PerspectiveCamera();
  /** How strong the mirror is in this scene. 0 switches the second picture off. */
  shine = 0.9;

  constructor(gap: number, half: number, ends: [number, number], private mirror: boolean) {
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERTEX, fragmentShader: FRAGMENT,
      uniforms: {
        uTexture: { value: new THREE.Matrix4() }, uMirror: { value: null }, uShine: { value: 0 }, uLines: { value: 0.2 }, uTicks: { value: 1 }, uGap: { value: gap }, uHalf: { value: half }, uEnds: { value: new THREE.Vector2(...ends) },
        uBase: { value: new THREE.Color('#1b1c1f') }, uPool: { value: new THREE.Vector4(-3, 0, 24, 1) },
      },
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), this.mat);
    this.mesh.renderOrder = -10;
  }

  set(o: { lines?: number; ticks?: number; pool?: [number, number, number, number] }): void {
    const u = this.mat.uniforms;
    if (o.lines !== undefined) u.uLines.value = o.lines;
    if (o.ticks !== undefined) u.uTicks.value = o.ticks;
    if (o.pool) (u.uPool.value as THREE.Vector4).set(...o.pool);
  }

  get on(): boolean {
    return this.mirror && this.shine > 0;
  }

  /** Weak machines drop the mirror for good. */
  off(): void {
    this.mirror = false;
    this.target?.dispose();
    this.target = null;
    this.mat.uniforms.uShine.value = 0;
  }

  /** Draws the hall as the floor sees it. "hide" are things that have no place in a mirror, such as light on the floor. */
  reflect(r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.PerspectiveCamera, w: number, h: number, hide: THREE.Object3D[]): void {
    const u = this.mat.uniforms;
    if (!this.on) {
      u.uShine.value = 0;
      return;
    }
    const W = Math.max(64, Math.min(1280, Math.round(w * 0.75)));
    const H = Math.max(64, Math.round((W * h) / Math.max(1, w)));
    if (!this.target) this.target = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 0, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    if (this.target.width !== W || this.target.height !== H) this.target.setSize(W, H);
    const e = this.eye;
    // The same view, turned upside down below the floor.
    const flip = new THREE.Matrix4().makeScale(1, -1, 1);
    e.matrixAutoUpdate = false;
    e.matrixWorldAutoUpdate = false;
    e.matrixWorld.multiplyMatrices(flip, cam.matrixWorld).multiply(new THREE.Matrix4().makeScale(1, -1, 1));
    e.matrixWorldInverse.copy(e.matrixWorld).invert();
    // Turning the picture over keeps the front of every surface in front.
    e.projectionMatrix.copy(cam.projectionMatrix);
    e.projectionMatrix.elements[9] *= -1;
    e.projectionMatrixInverse.copy(e.projectionMatrix).invert();
    const m = u.uTexture.value as THREE.Matrix4;
    m.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(e.projectionMatrix).multiply(e.matrixWorldInverse);
    const was = hide.map((x) => x.visible);
    this.mesh.visible = false;
    hide.forEach((x) => { x.visible = false; });
    const tone = r.toneMapping;
    r.toneMapping = THREE.NoToneMapping;
    r.setRenderTarget(this.target);
    r.setViewport(0, 0, W, H);
    r.clear();
    r.render(scene, e);
    r.setRenderTarget(null);
    r.toneMapping = tone;
    hide.forEach((x, i) => { x.visible = was[i]; });
    this.mesh.visible = true;
    u.uMirror.value = this.target.texture;
    u.uShine.value = this.shine;
  }
}
