import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DynamicDrawUsage, NormalBlending, Points,
  ShaderMaterial, UniformsLib, UniformsUtils, Vector3,
} from 'three';
import { mulberry32 } from '../core/utils';

/**
 * Pooled CPU particle system (ice shavings, sparkles, debris).
 * One draw call per system.
 */
export class ParticleSystem {
  readonly points: Points;
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private baseSize: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private baseAlpha: Float32Array;
  private head = 0;
  private active = false;
  private geo: BufferGeometry;
  readonly material: ShaderMaterial;

  constructor(private max: number, additive: boolean, renderOrder: number) {
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max).fill(1);
    this.baseSize = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.baseAlpha = new Float32Array(max);
    this.geo = new BufferGeometry();
    const pa = new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage);
    const ca = new BufferAttribute(this.col, 4).setUsage(DynamicDrawUsage);
    const sa = new BufferAttribute(this.size, 1).setUsage(DynamicDrawUsage);
    this.geo.setAttribute('position', pa);
    this.geo.setAttribute('aColor', ca);
    this.geo.setAttribute('aSize', sa);
    this.material = new ShaderMaterial({
      uniforms: UniformsUtils.merge([UniformsLib.fog, { uScale: { value: 800 } }]),
      fog: true,
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aColor;
        attribute float aSize;
        uniform float uScale;
        varying vec4 vColor;
        #include <fog_pars_vertex>
        void main() {
          vColor = aColor;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(-mvPosition.z, 0.1);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec4 vColor;
        #include <fog_pars_fragment>
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          float a = smoothstep(0.5, 0.15, d) * vColor.a;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor.rgb, a);
          #include <fog_fragment>
        }
      `,
    });
    this.points = new Points(this.geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = renderOrder;
  }

  emit(
    x: number, y: number, z: number, vx: number, vy: number, vz: number,
    life: number, size: number, r: number, g: number, b: number, a = 1, gravity = 9.8, drag = 1.5,
  ): void {
    const i = this.head;
    this.head = (this.head + 1) % this.max;
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.baseSize[i] = size;
    this.col[i * 4] = r;
    this.col[i * 4 + 1] = g;
    this.col[i * 4 + 2] = b;
    this.baseAlpha[i] = a;
    this.grav[i] = gravity;
    this.drag[i] = drag;
    this.active = true;
  }

  burst(at: Vector3, n: number, speed: number, up: number, life: number, size: number, r: number, g: number, b: number, gravity = 9.8): void {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      this.emit(at.x, at.y, at.z, Math.cos(a) * s, up * (0.4 + Math.random() * 0.8), Math.sin(a) * s,
        life * (0.6 + Math.random() * 0.6), size * (0.6 + Math.random() * 0.7), r, g, b, 1, gravity, 1.2);
    }
  }

  setScale(s: number): void {
    this.material.uniforms.uScale.value = s;
  }

  update(dt: number): void {
    if (!this.active) return;
    const { pos, vel, life, col, size } = this;
    let stillAlive = false;
    let changed = false;
    for (let i = 0; i < this.max; i++) {
      if (life[i] <= 0) {
        if (size[i] !== 0) {
          size[i] = 0;
          col[i * 4 + 3] = 0;
          changed = true;
        }
        continue;
      }
      changed = true;
      life[i] -= dt;
      if (life[i] <= 0) {
        size[i] = 0;
        col[i * 4 + 3] = 0;
        continue;
      }
      stillAlive = true;
      const k = Math.exp(-this.drag[i] * dt);
      vel[i * 3] *= k;
      vel[i * 3 + 2] *= k;
      vel[i * 3 + 1] = vel[i * 3 + 1] * k - this.grav[i] * dt;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      if (pos[i * 3 + 1] < 0.02 && this.grav[i] > 0) {
        pos[i * 3 + 1] = 0.02;
        vel[i * 3 + 1] *= -0.15;
        vel[i * 3] *= 0.5;
        vel[i * 3 + 2] *= 0.5;
      }
      const t = life[i] / this.maxLife[i];
      col[i * 4 + 3] = this.baseAlpha[i] * Math.min(1, t * 2.5);
      size[i] = this.baseSize[i] * (0.4 + 0.6 * t);
    }
    this.active = stillAlive;
    if (changed) {
      (this.geo.attributes.position as BufferAttribute).needsUpdate = true;
      (this.geo.attributes.aColor as BufferAttribute).needsUpdate = true;
      (this.geo.attributes.aSize as BufferAttribute).needsUpdate = true;
    }
  }
}

/** Gently falling snow wrapped around the camera target (GPU animated). */
export class Snow {
  readonly points: Points;
  readonly material: ShaderMaterial;
  constructor(count = 2200) {
    const rnd = mulberry32(12);
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = rnd();
      pos[i * 3 + 1] = rnd();
      pos[i * 3 + 2] = rnd();
      seed[i] = rnd();
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new BufferAttribute(seed, 1));
    this.material = new ShaderMaterial({
      uniforms: UniformsUtils.merge([UniformsLib.fog, {
        uTime: { value: 0 },
        uCenter: { value: new Vector3() },
        uBox: { value: new Vector3(56, 22, 56) },
        uScale: { value: 800 },
        uAlpha: { value: 0.9 },
      }]),
      fog: true,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aSeed;
        uniform float uTime, uScale;
        uniform vec3 uCenter, uBox;
        varying float vA;
        #include <fog_pars_vertex>
        void main() {
          vec3 p = position * uBox;
          float fall = 0.8 + aSeed * 0.9;
          p.y -= uTime * fall;
          p.x += uTime * 0.7 + sin(uTime * 0.6 + aSeed * 40.0) * 0.8;
          p.z += cos(uTime * 0.45 + aSeed * 23.0) * 0.6;
          vec3 base = uCenter - uBox * vec3(0.5, 0.0, 0.5);
          p = mod(p - base, uBox) + base;
          vec4 mvPosition = viewMatrix * vec4(p, 1.0);
          gl_PointSize = (0.06 + aSeed * 0.1) * uScale / max(-mvPosition.z, 0.1);
          gl_Position = projectionMatrix * mvPosition;
          vA = smoothstep(0.0, 1.5, p.y);
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uAlpha;
        varying float vA;
        #include <fog_pars_fragment>
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.1, d) * uAlpha * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vec3(1.0), a);
          #include <fog_fragment>
        }
      `,
    });
    this.points = new Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 16;
  }

  update(time: number, cx: number, cz: number, scale: number): void {
    const u = this.material.uniforms;
    u.uTime.value = time;
    (u.uCenter.value as Vector3).set(cx, 0, cz);
    u.uScale.value = scale;
  }
}
