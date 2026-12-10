import { AdditiveBlending, Mesh, PlaneGeometry, Scene, ShaderMaterial } from 'three';

const VERT = /* glsl */ `
uniform float uSize;
varying vec2 vP;
void main() {
  vP = position.xz * uSize; // metres from the landing point
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// Additive light effect: deliberately not tone-mapped (see CLAUDE.md, lighting rules).
const FRAG = /* glsl */ `
precision highp float;
varying vec2 vP;
uniform float uRf;   // radius of the wave front (m)
uniform float uK;    // age 0..1
uniform float uSpin; // slow turn of the frost pattern (rad)
uniform float uSeed;
uniform float uRich; // 0..1 — more rotations, more ornament
uniform float uAur;  // 0 = sealed lake (ice white + lantern gold), 1 = awakened (aurora)
const float TAU = 6.2831853;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hair(float dist, float w, float aa) { return 1.0 - smoothstep(w, w + aa, abs(dist)); }

void main() {
  float r = length(vP);
  float th = atan(vP.y, vP.x);
  float aa = fwidth(r) * 1.2 + 0.015;
  float d = r - uRf;

  // crisp leading edge with a soft wake trailing behind it
  float edge = hair(d, 0.028 + 0.018 * uRich, aa);
  float wake = d < 0.0 ? exp(d / (0.25 + uRf * 0.09)) * 0.36 : exp(-d / 0.09) * 0.45;

  // inner echo: a dashed hairline turning the other way
  float re = uRf * 0.78;
  float echo = hair(r - re, 0.01, aa) * smoothstep(-0.25, 0.25, sin((th - uSpin * 1.6) * 24.0));

  // six-fold frost: long rays through the ring, shorter ones between them
  float n = 6.0;
  float ph = (th + uSpin) * n / TAU;
  float arc = TAU / n * r; // metres per sector at this radius
  float a1 = abs(fract(ph + 0.5) - 0.5) * arc;
  float a2 = abs(fract(ph) - 0.5) * arc;
  float tip = uRf * 1.1 + 0.25;
  float ray1 = hair(a1, 0.008, aa) * smoothstep(re, mix(re, uRf, 0.5), r) * (1.0 - smoothstep(uRf, tip, r));
  float ray2 = hair(a2, 0.006, aa) * smoothstep(uRf * 0.9, uRf, r) * (1.0 - smoothstep(uRf, uRf * 1.04 + 0.12, r));

  // four-point glints where the long rays cross the ring
  float glint = 0.012 / (abs(d) * a1 * 22.0 + 0.012) * exp(-(d * d + a1 * a1) / (0.16 + 0.12 * uRich));

  // ice glitter lit as the front passes over it, dying away behind
  vec2 c = vP / 0.34 + uSeed;
  vec2 id = floor(c);
  float h = hash(id);
  vec2 o = fract(c) - 0.5 - (vec2(hash(id + 3.1), hash(id + 7.7)) - 0.5) * 0.6;
  float lit = smoothstep(0.05, -0.15, d) * exp(d / (1.1 + uRf * 0.2));
  float speck = (1.0 - smoothstep(0.05, 0.15, length(o))) * step(0.66 - 0.12 * uRich, h)
    * lit * (0.55 + 0.45 * sin(uK * 34.0 + h * 40.0));

  vec3 ice = vec3(0.78, 0.93, 1.0);
  vec3 gold = vec3(1.0, 0.70, 0.30);
  vec3 aurora = mix(vec3(0.32, 1.0, 0.70), vec3(0.70, 0.50, 1.0), 0.5 + 0.5 * sin(th * 2.0 + uSeed + uK * 2.5));
  vec3 lineCol = mix(ice, mix(aurora, vec3(1.0), 0.22), uAur);
  vec3 accent = mix(gold, mix(aurora, vec3(1.0), 0.55), uAur);

  vec3 col = lineCol * (edge + wake + echo * 0.55 + ray1 * 0.75 + ray2 * 0.5 * (0.4 + 0.6 * uRich))
    + accent * (glint * 1.7 + speck * 1.9);
  gl_FragColor = vec4(col, pow(1.0 - uK, 1.4));
}`;

interface Ring { mesh: Mesh; mat: ShaderMaterial; t: number; life: number; max: number; dir: number; active: boolean }

/**
 * The bloom a 2+ rotation landing leaves on the ice: a hairline ring racing
 * outward with a dashed echo inside it, six frost rays with glints where they
 * cross the ring, and ice glitter lit in its wake. Ice white and lantern gold
 * while the lake is sealed, aurora colours once it has woken.
 */
export class Shockwaves {
  private pool: Ring[] = [];
  constructor(scene: Scene) {
    const geo = new PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const mat = new ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: {
          uSize: { value: 1 }, uRf: { value: 0 }, uK: { value: 0 }, uSpin: { value: 0 },
          uSeed: { value: 0 }, uRich: { value: 0 }, uAur: { value: 0 },
        },
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 12;
      scene.add(mesh);
      this.pool.push({ mesh, mat, t: 0, life: 1, max: 6, dir: 1, active: false });
    }
  }

  /** `max` = how far the ring travels (m); `rotations` and `awakened` pick its ornament and colours. */
  spawn(x: number, z: number, max: number, rotations = 2, awakened = false): void {
    const r = this.pool.find((p) => !p.active) ?? this.pool[0];
    r.active = true;
    r.t = 0;
    r.max = max;
    r.life = 0.85 + Math.min(max, 30) * 0.012;
    r.dir = Math.random() < 0.5 ? -1 : 1;
    const u = r.mat.uniforms;
    const size = (0.5 + max) * 1.12 + 0.6; // room for the ray tips past the ring
    u.uSize.value = size;
    u.uSeed.value = Math.random() * 50;
    u.uRich.value = Math.min(1, Math.max(0, (rotations - 2) / 4));
    u.uAur.value = awakened ? 1 : 0;
    u.uK.value = 0;
    r.mesh.scale.setScalar(size);
    r.mesh.position.set(x, 0.05, z);
    r.mesh.visible = true;
  }

  update(dt: number): void {
    for (const r of this.pool) {
      if (!r.active) continue;
      r.t += dt;
      const k = Math.min(r.t / r.life, 1);
      const e = 1 - Math.pow(1 - k, 3);
      const u = r.mat.uniforms;
      u.uRf.value = 0.5 + e * r.max;
      u.uK.value = k;
      u.uSpin.value = r.dir * e * 0.45;
      if (k >= 1) {
        r.active = false;
        r.mesh.visible = false;
      }
    }
  }
}
