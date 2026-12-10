import { AdditiveBlending, BufferAttribute, BufferGeometry, DynamicDrawUsage, Mesh, ShaderMaterial } from 'three';
import { OUTER } from '../core/config';
import type { Ctx } from '../core/context';
import { TAU } from '../core/utils';

/** streaks alive around the skater at any time */
const COUNT = 34;
/** cross-sections along each streak: they bend with the circle they travel on */
const SECT = 5;
/** they live inside this many metres of a point just ahead of the skater (about what the camera shows) */
const WINDOW = 30;
/** none this close to the orb: the wind is a tight swirl there, and the pedestal stands in it */
const INNER = 16;
const Y = 0.036;
/** how bright they are on their own, and how much brighter around her while the wind carries her */
const GLOW = 0.38, CARRY = 0.26;

interface Streak {
  live: boolean;
  /** radius from the orb, and angle of the head (atan2(z, x)) */
  r: number;
  th: number;
  t: number;
  life: number;
  len: number;
  half: number;
  speed: number;
  tint: number;
  /** 0..1 fading out early (it ran into an island, a windmill, a ramp) */
  out: number;
}

function smooth(a: number, b: number, x: number): number {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
}

/**
 * The awakened lake's wind, made visible: thin streaks of aurora light sliding over the
 * ice the way the wind blows — round the orb along the tangent (-z, x), clockwise seen
 * from above (the same tangent as the skater's tailwind and the aurora lanes). They are
 * faint everywhere, so the direction can be read anywhere on the lake, and a little
 * brighter around the skater while the wind is carrying her. Each has a bright head
 * and a fading tail, so even a still frame shows which way it blows.
 *
 * Light on the ice only: no colliders, nothing standing.
 */
export class WindStreaks {
  private mesh: Mesh;
  private pos: Float32Array;
  private fx: Float32Array;
  private posAttr: BufferAttribute;
  private fxAttr: BufferAttribute;
  private list: Streak[] = [];
  private k = 0;

  constructor(ctx: Ctx) {
    const verts = COUNT * SECT * 2;
    this.pos = new Float32Array(verts * 3);
    this.fx = new Float32Array(verts * 2);
    const uv = new Float32Array(verts * 2);
    const idx: number[] = [];
    for (let i = 0; i < COUNT; i++) {
      for (let j = 0; j < SECT; j++) {
        const v = (i * SECT + j) * 2;
        uv[v * 2] = uv[v * 2 + 2] = j / (SECT - 1); // 0 at the head, 1 at the end of the tail
        uv[v * 2 + 1] = -1;
        uv[v * 2 + 3] = 1;
        if (j < SECT - 1) idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
      this.list.push({ live: false, r: 1, th: 0, t: Math.random() * 2, life: 0, len: 1, half: 0.1, speed: 0, tint: 0, out: 0 });
    }
    const geo = new BufferGeometry();
    this.posAttr = new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage);
    this.fxAttr = new BufferAttribute(this.fx, 2).setUsage(DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('uv', new BufferAttribute(uv, 2));
    geo.setAttribute('aFx', this.fxAttr);
    geo.setIndex(idx);
    const mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec2 aFx;
        varying vec2 vUv, vFx;
        void main() {
          vUv = uv; vFx = aFx;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      // Additive light on the ice: deliberately not tone-mapped (see CLAUDE.md, lighting rules).
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec2 vUv, vFx;
        void main() {
          float v2 = vUv.y * vUv.y;
          // a fine bright thread inside a soft, wider glow
          float line = exp(-v2 * 34.0) * 0.9 + exp(-v2 * 4.5) * 0.3;
          // bright at the head, thinning out along the tail
          float along = smoothstep(0.0, 0.07, vUv.x) * pow(1.0 - vUv.x, 1.6);
          vec3 col = mix(vec3(0.34, 1.0, 0.76), vec3(0.52, 0.80, 1.0), vFx.y);
          gl_FragColor = vec4(col * line * along, vFx.x);
        }`,
    });
    this.mesh = new Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 11.1;
    this.mesh.visible = false;
    ctx.scene.add(this.mesh);
  }

  update(dt: number, ctx: Ctx): void {
    const p = ctx.player;
    if (!ctx.progress.awakened) return;
    this.mesh.visible = true;
    this.k = Math.min(1, this.k + dt * 0.25);
    // the window sits where the camera is looking: a little beyond her, and ahead when she moves
    const cam = ctx.camera.position;
    const fx0 = p.x - cam.x, fz0 = p.z - cam.z, fl = Math.hypot(fx0, fz0) || 1;
    const cx = p.x + (fx0 / fl) * 9 + p.vx * 0.35, cz = p.z + (fz0 / fl) * 9 + p.vz * 0.35;
    const carried = p.tailwind;
    const pos = this.pos, fx = this.fx;
    for (let i = 0; i < COUNT; i++) {
      const s = this.list[i];
      s.t += dt;
      if (!s.live || s.t >= s.life || s.out >= 1) this.spawn(s, cx, cz, p.vx, p.vz, ctx);
      let a = 0;
      if (s.live) {
        // toward increasing atan2(z, x): the way the wind blows
        s.th += (s.speed / s.r) * dt;
        const hx = Math.cos(s.th) * s.r, hz = Math.sin(s.th) * s.r;
        if (s.out > 0 || this.blocked(hx, hz, 2.5, ctx)) s.out += dt * 4;
        const env = Math.sin(Math.PI * Math.min(1, s.t / s.life));
        const edge = 1 - smooth(WINDOW - 10, WINDOW, Math.hypot(hx - cx, hz - cz));
        const near = 1 - smooth(5, 24, Math.hypot(hx - p.x, hz - p.z));
        a = env * edge * Math.max(0, 1 - s.out) * this.k * (GLOW + CARRY * carried * near);
      }
      const base = i * SECT * 2;
      for (let j = 0; j < SECT; j++) {
        const th = s.th - ((j / (SECT - 1)) * s.len) / s.r;
        const c = Math.cos(th), sn = Math.sin(th);
        const v = base + j * 2;
        pos[v * 3] = c * (s.r - s.half);
        pos[v * 3 + 1] = Y;
        pos[v * 3 + 2] = sn * (s.r - s.half);
        pos[v * 3 + 3] = c * (s.r + s.half);
        pos[v * 3 + 4] = Y;
        pos[v * 3 + 5] = sn * (s.r + s.half);
        fx[v * 2] = fx[v * 2 + 2] = a;
        fx[v * 2 + 1] = fx[v * 2 + 3] = s.tint;
      }
    }
    this.posAttr.needsUpdate = true;
    this.fxAttr.needsUpdate = true;
  }

  /** Something stands here (an island, a windmill, a ramp, the pedestal). */
  private blocked(x: number, z: number, margin: number, ctx: Ctx): boolean {
    for (const c of ctx.colliders) {
      const dx = x - c.x, dz = z - c.z, r = c.r + margin;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  /**
   * Start a streak on the open ice (or leave it for the next frame). The point picked is where it
   * will be at its brightest, half-way through its life, inside the window as it will be by then:
   * it starts upwind of that point, so the streaks in view are spread evenly instead of piling up
   * downwind.
   */
  private spawn(s: Streak, cx: number, cz: number, vx: number, vz: number, ctx: Ctx): void {
    s.live = false;
    for (let tries = 0; tries < 3; tries++) {
      const life = 1.8 + Math.random() * 1.0;
      const a = Math.random() * TAU, d = Math.sqrt(Math.random()) * (WINDOW - 6);
      const x = cx + vx * life * 0.5 + Math.cos(a) * d, z = cz + vz * life * 0.5 + Math.sin(a) * d, r = Math.hypot(x, z);
      if (r < INNER || r > OUTER.wallR - 1) continue;
      // about as fast as the wind carries her: on the wind they keep pace, off it they sweep past
      const speed = 15 + Math.random() * 4;
      const th = Math.atan2(z, x) - (speed * life * 0.5) / r;
      if (this.blocked(Math.cos(th) * r, Math.sin(th) * r, 4, ctx)) continue;
      s.live = true;
      s.r = r;
      s.th = th;
      s.t = 0;
      s.out = 0;
      s.life = life;
      s.len = 3.5 + Math.random() * 4;
      s.half = 0.16 + Math.random() * 0.1;
      s.speed = speed;
      s.tint = Math.random();
      return;
    }
  }
}
