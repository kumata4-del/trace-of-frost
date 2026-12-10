import {
  AdditiveBlending, BackSide, Color, DoubleSide, Group, Mesh, PlaneGeometry, ShaderMaterial, SphereGeometry,
} from 'three';
import { mulberry32, TAU } from '../core/utils';

/**
 * Twilight sky dome. While the lake is sealed it simply matches the fog
 * colour (the white wall hides everything); after the climax it becomes a
 * dusk gradient with stars.
 */
export class Sky {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;

  constructor() {
    this.material = new ShaderMaterial({
      uniforms: {
        uFog: { value: new Color('#e3e9ec') },
        uAwake: { value: 0 },
        uTime: { value: 0 },
        uRiver: { value: 0 }, // 0..1 — the river of stars (second step of the waking sky)
        uFull: { value: 0 }, // 0..1 — every star out (last step)
      },
      side: BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uFog;
        uniform float uAwake, uTime, uRiver, uFull;
        varying vec3 vDir;
        float h21(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
        void main() {
          float y = vDir.y;
          vec3 horizon = vec3(0.93, 0.70, 0.55);
          vec3 mid = vec3(0.42, 0.40, 0.62);
          vec3 zen = vec3(0.07, 0.10, 0.22);
          vec3 dusk = mix(horizon, mid, smoothstep(-0.02, 0.18, y));
          dusk = mix(dusk, zen, smoothstep(0.18, 0.75, y));
          // stars
          vec2 sp = vec2(atan(vDir.z, vDir.x) * 120.0, y * 240.0);
          vec2 cell = floor(sp);
          // (a cell is twice as wide as it is tall: squeeze it so the star comes out round)
          float round1 = 1.0 - smoothstep(0.2, 0.5, length((fract(sp) - 0.5) * vec2(2.0, 1.0)));
          float st = step(0.985 - 0.008 * uRiver - 0.006 * uFull, h21(cell)) * smoothstep(0.12, 0.4, y) * mix(1.0, round1 * 1.4, max(uRiver, uFull));
          st *= 0.6 + 0.4 * sin(uTime * 2.0 + h21(cell + 3.1) * 40.0);
          dusk += vec3(st) * (0.9 + 0.7 * uFull);
          // the river of stars: a soft band of star dust arching over the lake
          float bd = dot(vDir, normalize(vec3(0.42, 0.50, -0.76)));
          float band = exp(-bd * bd * 16.0) * smoothstep(0.04, 0.3, y);
          vec2 dq = vec2(atan(vDir.z, vDir.x) * 300.0, y * 600.0);
          vec2 dc = floor(dq);
          float dust = step(0.90, h21(dc + 17.0)) * (0.5 + 0.5 * sin(uTime * 1.3 + h21(dc) * 30.0))
            * (1.0 - smoothstep(0.2, 0.5, length((fract(dq) - 0.5) * vec2(2.0, 1.0))));
          float haze = 0.6 + 0.4 * sin(vDir.x * 9.0 + vDir.z * 7.0) * sin(vDir.z * 13.0 - vDir.y * 5.0);
          dusk += (vec3(0.80, 0.90, 1.0) * dust * 0.6 + vec3(0.34, 0.40, 0.72) * haze * 0.30) * band * uRiver * (1.0 + 0.5 * uFull);
          vec3 col = mix(uFog, dusk, uAwake);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.mesh = new Mesh(new SphereGeometry(500, 32, 16), this.material);
    this.mesh.frustumCulled = false;
    // Drawn after the lake bed that shares its pass, not before it: the dome is behind everything,
    // so the depth test drops every pixel the lake floor already covers. Drawn first, its whole
    // screen of stars was shaded only to be painted over (the camera looks down at the ice).
    this.mesh.renderOrder = 10;
  }
}

/**
 * Aurora curtains: folded ribbons with a vertical ray texture, additive.
 * A mirrored copy below the ice lets the aurora shimmer in the reflections.
 *
 * Five curtains stand from the awakening on. As the sky keeps waking (AFTER.sky) more join:
 * the "veil" hangs low and close, so its rays reach far across the mirror of the ice (step 1),
 * and the violet "crown" rises over the lake (step 3). From the play camera the sky itself is
 * mostly out of frame — what the skater sees of all this is the reflection.
 */
type CurtainKind = 'base' | 'veil' | 'crown';
const CURTAINS: CurtainKind[] = ['base', 'base', 'base', 'base', 'base', 'veil', 'veil', 'veil', 'crown', 'crown', 'crown'];

export class Aurora {
  readonly group = new Group();
  readonly mirror = new Group();
  private mats: { mat: ShaderMaterial; mesh: Mesh; kind: CurtainKind; mirrored: boolean }[] = [];
  private rich = 0;
  private pulse = 0;

  constructor() {
    const rnd = mulberry32(808);
    this.mirror.scale.y = -1;
    const count = { base: 0, veil: 0, crown: 0 };
    for (const kind of CURTAINS) {
      const i = count[kind]++;
      const len = 160 + rnd() * 90;
      const geo = new PlaneGeometry(len, 1, 160, 1);
      // bend into an arc around the lake
      const R = kind === 'base' ? 120 + rnd() * 60 : kind === 'veil' ? 104 + rnd() * 14 : 132 + rnd() * 26;
      const a0 = kind === 'base' ? (i / 5) * TAU + rnd() * 0.5 : (i / 3) * TAU + (kind === 'veil' ? 0.9 : 2.0) + rnd() * 0.5;
      const pos = geo.attributes.position;
      for (let k = 0; k < pos.count; k++) {
        const u = pos.getX(k) / len; // -0.5..0.5
        const v = pos.getY(k) + 0.5; // 0..1
        const a = a0 + (u * len) / R;
        pos.setXYZ(k, Math.cos(a) * R, v, Math.sin(a) * R);
      }
      geo.computeBoundingSphere();
      const mat = new ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uA: { value: 0 },
          uSeed: { value: rnd() * 100 },
          uBase: { value: kind === 'base' ? 30 + rnd() * 14 : kind === 'veil' ? 16 + rnd() * 6 : 34 + rnd() * 10 },
          uHeight: { value: kind === 'base' ? 42 + rnd() * 30 : kind === 'veil' ? 50 + rnd() * 20 : 78 + rnd() * 30 },
          uViolet: { value: kind === 'crown' ? 1 : 0 },
        },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
        forceSinglePass: true, // additive: one pass sums to the same light as two
        fog: false,
        vertexShader: /* glsl */ `
          uniform float uTime, uSeed, uBase, uHeight;
          varying vec2 vUv;
          void main() {
            vUv = uv;
            vec3 p = position;
            float ang = atan(p.z, p.x);
            float r = length(p.xz);
            // slow folds travelling along the curtain
            float fold = sin(ang * 9.0 + uTime * 0.35 + uSeed) * 6.0 + sin(ang * 23.0 - uTime * 0.6 + uSeed * 2.0) * 2.5;
            r += fold * (0.4 + 0.6 * uv.y);
            p.x = cos(ang) * r;
            p.z = sin(ang) * r;
            p.y = uBase + uv.y * uHeight + sin(ang * 5.0 + uTime * 0.2 + uSeed) * 6.0;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uTime, uA, uSeed, uViolet;
          varying vec2 vUv;
          float h11(float x) { return fract(sin(x * 91.7) * 43758.5); }
          float n1(float x) { float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h11(i), h11(i + 1.0), f); }
          void main() {
            float x = vUv.x * 140.0;
            float rays = n1(x + uTime * 0.6 + uSeed) * 0.6 + n1(x * 3.1 - uTime * 1.3) * 0.4;
            rays = pow(rays, 1.6);
            float y = vUv.y;
            float bottom = smoothstep(0.0, 0.08, y) * (1.0 - smoothstep(0.08, 0.35, y) * 0.55);
            float fade = (1.0 - smoothstep(0.45, 1.0, y)) * bottom;
            float ends = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
            vec3 green = vec3(0.30, 1.0, 0.58);
            vec3 teal = vec3(0.25, 0.75, 1.0);
            vec3 violet = vec3(0.75, 0.35, 0.95);
            vec3 col = mix(green, teal, smoothstep(0.2, 0.6, y + 0.15 * sin(vUv.x * 12.0 + uTime * 0.3)));
            col = mix(col, violet, smoothstep(0.55, 0.95, y));
            // the crown: violet from the foot, rose towards the top
            col = mix(col, mix(vec3(0.62, 0.34, 1.0), vec3(1.0, 0.45, 0.75), y), uViolet);
            col += vec3(1.0, 0.85, 0.45) * smoothstep(0.6, 1.0, rays) * 0.25 * (1.0 - y);
            float a = (0.25 + 0.75 * rays) * fade * ends * uA;
            gl_FragColor = vec4(col * a, 1.0);
          }
        `,
      });
      const m = new Mesh(geo, mat);
      this.mats.push({ mat, mesh: m, kind, mirrored: false });
      m.frustumCulled = false;
      m.renderOrder = 18;
      this.group.add(m);
      const mm = new Mesh(geo, mat.clone());
      this.mats.push({ mat: mm.material as ShaderMaterial, mesh: mm, kind, mirrored: true });
      mm.frustumCulled = false;
      mm.renderOrder = 4;
      this.mirror.add(mm);
    }
    this.group.visible = false;
    this.mirror.visible = false;
  }

  /**
   * How far the sky has woken since the awakening: `step` 0..4 (eased, see AFTER.sky)
   * and `pulse` 0..1, the surge at the moment a step is reached.
   */
  setRich(step: number, pulse: number): void {
    this.rich = step;
    this.pulse = pulse;
  }

  update(time: number, k: number): void {
    const on = k > 0.001;
    this.group.visible = on;
    this.mirror.visible = on;
    if (!on) return;
    const s1 = Math.min(1, Math.max(0, this.rich)), s3 = Math.min(1, Math.max(0, this.rich - 2)), s4 = Math.min(1, Math.max(0, this.rich - 3));
    const breath = 1 + 0.18 * s4 * Math.sin(time * 0.9) + 0.5 * this.pulse;
    for (const { mat, mesh, kind, mirrored } of this.mats) {
      const u = mat.uniforms;
      u.uTime.value = time;
      // In the sky the curtains overlap to near white already, so the new ones stay gentle there;
      // in the mirror they are what the skater sees, and the whole reflection deepens step by step.
      let a: number;
      if (kind === 'base') a = mirrored ? 0.55 + 0.25 * s1 + 0.15 * s4 : 1;
      else if (kind === 'veil') a = s1 * (mirrored ? 1.0 : 0.45);
      else a = s3 * (mirrored ? 1.1 : 0.55);
      u.uA.value = k * a * breath;
      // a curtain that has not risen yet (the veil and the crown wait for their step of the sky)
      // adds no light: do not spend a sky-wide additive layer drawing it
      mesh.visible = u.uA.value > 0.0005;
    }
  }
}
