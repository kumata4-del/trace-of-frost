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
        uniform float uAwake, uTime;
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
          float st = step(0.985, h21(cell)) * smoothstep(0.12, 0.4, y);
          st *= 0.6 + 0.4 * sin(uTime * 2.0 + h21(cell + 3.1) * 40.0);
          dusk += vec3(st) * 0.9;
          vec3 col = mix(uFog, dusk, uAwake);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.mesh = new Mesh(new SphereGeometry(500, 32, 16), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }
}

/**
 * Aurora curtains: folded ribbons with a vertical ray texture, additive.
 * A mirrored copy below the ice lets the aurora shimmer in the reflections.
 */
export class Aurora {
  readonly group = new Group();
  readonly mirror = new Group();
  private mats: ShaderMaterial[] = [];

  constructor() {
    const rnd = mulberry32(808);
    this.mirror.scale.y = -1;
    const curtains = 5;
    for (let i = 0; i < curtains; i++) {
      const len = 160 + rnd() * 90;
      const geo = new PlaneGeometry(len, 1, 160, 1);
      // bend into an arc around the lake
      const R = 120 + rnd() * 60;
      const a0 = (i / curtains) * TAU + rnd() * 0.5;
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
          uBase: { value: 30 + rnd() * 14 },
          uHeight: { value: 42 + rnd() * 30 },
        },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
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
          uniform float uTime, uA, uSeed;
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
            col += vec3(1.0, 0.85, 0.45) * smoothstep(0.6, 1.0, rays) * 0.25 * (1.0 - y);
            float a = (0.25 + 0.75 * rays) * fade * ends * uA;
            gl_FragColor = vec4(col * a, 1.0);
          }
        `,
      });
      this.mats.push(mat);
      const m = new Mesh(geo, mat);
      m.frustumCulled = false;
      m.renderOrder = 18;
      this.group.add(m);
      const mm = new Mesh(geo, mat.clone());
      this.mats.push(mm.material as ShaderMaterial);
      mm.frustumCulled = false;
      mm.renderOrder = 4;
      this.mirror.add(mm);
    }
    this.group.visible = false;
    this.mirror.visible = false;
  }

  update(time: number, k: number): void {
    const on = k > 0.001;
    this.group.visible = on;
    this.mirror.visible = on;
    if (!on) return;
    for (let i = 0; i < this.mats.length; i++) {
      const m = this.mats[i];
      m.uniforms.uTime.value = time;
      m.uniforms.uA.value = k * (i % 2 ? 0.55 : 1.0); // odd entries are the mirrored copies
    }
  }
}
