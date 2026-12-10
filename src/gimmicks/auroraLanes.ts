import { AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, Mesh, ShaderMaterial, Vector3 } from 'three';
import { laneLength, laneRadius, laneRide, laneScore } from '../core/afterglow';
import { AFTER, type LaneDef } from '../core/config';
import type { Ctx } from '../core/context';
import { damp, TAU } from '../core/utils';

const _v = new Vector3();
const SEG = 288;

interface Lane { def: LaneDef; mat: ShaderMaterial; length: number; on: number }

/**
 * Ribbons of aurora lying on the open ice (after the awakening). Skating along
 * one with the wind (clockwise seen from above) carries the skater faster, and the distance covered
 * without leaving it is banked as resonance when she steps off. A whole lap of
 * one ribbon in a single chain is a milestone of its own.
 */
export class AuroraLanes {
  private lanes: Lane[] = [];
  private meshes: Mesh[] = [];
  private k = 0;
  /** the lane of the running chain (-1 = none) */
  private cur = -1;
  private dist = 0;
  private off = 0;
  private lapped = false;
  private nextMark = 100;

  constructor(ctx: Ctx) {
    for (const def of AFTER.lanes) {
      const pos: number[] = [], across: number[] = [], along: number[] = [], idx: number[] = [];
      const w = def.half + 0.9; // the ribbon's soft edge reaches a little past the lane proper
      const length = laneLength(def);
      let s = 0, px = 0, pz = 0;
      for (let i = 0; i <= SEG; i++) {
        const t = (i / SEG) * TAU, r = laneRadius(def, t);
        const x = Math.cos(t) * r, z = Math.sin(t) * r;
        if (i > 0) s += Math.hypot(x - px, z - pz);
        px = x;
        pz = z;
        for (const side of [-1, 1]) {
          pos.push(Math.cos(t) * (r + side * w), 0.03, Math.sin(t) * (r + side * w));
          across.push(side * (w / def.half));
          along.push(s);
        }
        if (i < SEG) {
          const b = i * 2;
          idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
        }
      }
      const geo = new BufferGeometry();
      geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
      geo.setAttribute('aAcross', new BufferAttribute(new Float32Array(across), 1));
      geo.setAttribute('aAlong', new BufferAttribute(new Float32Array(along), 1));
      geo.setIndex(idx);
      const mat = new ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uK: { value: 0 }, uOn: { value: 0 }, uLen: { value: length }, uPeriod: { value: length / Math.round(length / 9) } },
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
        forceSinglePass: true, // additive: one pass sums to the same light as two
        vertexShader: /* glsl */ `
          attribute float aAcross, aAlong;
          varying float vAcross, vAlong;
          varying vec3 vW;
          void main() {
            vAcross = aAcross; vAlong = aAlong;
            vW = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        // Additive light on the ice: deliberately not tone-mapped (see CLAUDE.md, lighting rules).
        fragmentShader: /* glsl */ `
          precision highp float;
          uniform float uTime, uK, uOn, uLen, uPeriod;
          varying float vAcross, vAlong;
          varying vec3 vW;
          void main() {
            float a = abs(vAcross);
            // curtain folds that drift along the lane, the way the wind blows
            float u = vAlong / uLen * 6.2831853;
            float fold = 0.55 + 0.45 * sin(vAcross * 3.0 + sin(u * 9.0 - uTime * 0.6) * 1.6);
            // fine rays, like the hanging folds of the curtain seen from below
            float rays = 0.7 + 0.3 * sin(vAcross * 17.0 + sin(u * 31.0 + uTime * 0.4) * 2.2);
            float body = exp(-a * a * 1.9) * fold * rays;
            // the lane proper ends where the glow thins out: a soft seam, not a rail
            float edge = exp(-pow((a - 1.0) * 7.0, 2.0)) * 0.16;
            // a slow pulse of light running the way to skate it (with the wind: clockwise seen from above)
            float ch = fract((vAlong - uTime * 6.0) / uPeriod - a * a * 0.16);
            float chev = smoothstep(0.0, 0.05, ch) * (1.0 - smoothstep(0.05, 0.5, ch)) * exp(-a * a * 2.4);
            vec3 green = vec3(0.30, 1.0, 0.68), teal = vec3(0.35, 0.80, 1.0), violet = vec3(0.70, 0.50, 1.0);
            float m = 0.5 + 0.5 * sin(u * 3.0 + uTime * 0.25);
            vec3 col = mix(mix(green, teal, m), violet, smoothstep(0.35, 1.0, a) * 0.8);
            float g = body * (0.34 + 0.5 * uOn) + edge * (1.0 + uOn) + chev * (0.16 + 0.5 * uOn);
            float fade = 1.0 - smoothstep(150.0, 230.0, distance(vW, cameraPosition));
            gl_FragColor = vec4(col * g, uK * fade);
          }`,
      });
      const mesh = new Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 11.2;
      mesh.visible = false;
      ctx.scene.add(mesh);
      this.meshes.push(mesh);
      this.lanes.push({ def, mat, length, on: 0 });
    }
  }

  update(dt: number, ctx: Ctx): void {
    const pr = ctx.progress;
    const p = ctx.player;
    if (!pr.awakened) return;
    if (this.k === 0) for (const m of this.meshes) m.visible = true;
    this.k = Math.min(1, this.k + dt * 0.3);

    // which lane (if any) is she riding?
    let ride = 0, on = -1;
    for (let i = 0; i < this.lanes.length; i++) {
      const r = laneRide(this.lanes[i].def, p.x, p.z, p.vx, p.vz);
      if (r > ride) {
        ride = r;
        on = i;
      }
    }
    // in the air she keeps the chain but gets no push
    p.glide = p.grounded ? ride : 0;

    if (on >= 0 && (this.cur < 0 || this.cur === on)) {
      if (this.cur < 0) {
        this.cur = on;
        this.dist = 0;
        this.lapped = false;
        this.nextMark = 100;
      }
      this.off = 0;
      this.dist += p.speed * dt;
      if (this.dist >= this.nextMark) {
        this.nextMark += 100;
        ctx.link('lane');
        ctx.audio.chime(783.99 * Math.pow(1.0595, Math.min(12, this.dist / 100)), 0.06, 1.2);
        _v.set(p.x, 0.3, p.z);
        ctx.sparkles.burst(_v, 14, 3, 3, 0.8, 0.14, 0.45, 1, 0.8, 1.5);
      }
      const lane = this.lanes[on];
      if (!this.lapped && this.dist >= lane.length) {
        // milestone: a whole lap without leaving the ribbon
        this.lapped = true;
        pr.after.laneLaps++;
        ctx.addResonance(4, 'lane');
        ctx.hud.trick(`オーロラの道・${lane.def.name}を一周`, '途切れずにひとまわり', 4);
        ctx.hitstop(0.5);
        ctx.flash(0.16);
        _v.set(p.x, 0.4, p.z);
        ctx.sparkles.burst(_v, 60, 7, 5, 1.4, 0.18, 0.45, 1, 0.8, 1.5);
        ctx.sparkles.burst(_v, 30, 4, 7, 1.6, 0.14, 0.75, 0.6, 1, 1);
        [659.25, 783.99, 987.77, 1318.5].forEach((f, i) => ctx.audio.chime(f, 0.08, 2, i * 0.07));
      }
    } else if (this.cur >= 0) {
      this.off += dt;
      if (this.off > AFTER.laneGrace || on >= 0) this.bank(ctx);
    }
    if (this.cur >= 0 && this.dist > 8) {
      ctx.hud.meter(`オーロラの道  ${Math.floor(this.dist)} m`, (this.dist % 100) / 100);
    }

    for (let i = 0; i < this.lanes.length; i++) {
      const l = this.lanes[i];
      l.on = damp(l.on, this.cur === i && this.off === 0 ? 1 : 0, 5, dt);
      const u = l.mat.uniforms;
      u.uTime.value = ctx.time;
      u.uK.value = this.k;
      u.uOn.value = l.on;
    }
  }

  /** Step off the ribbon: the chain turns into resonance. */
  private bank(ctx: Ctx): void {
    const pr = ctx.progress;
    const pts = laneScore(this.dist);
    if (pts > 0) {
      const m = Math.floor(this.dist);
      pr.after.laneBest = Math.max(pr.after.laneBest, m);
      ctx.addResonance(pts, 'lane');
      ctx.hud.trick('オーロラの道', `${m} m つないだ`, pts);
      ctx.audio.chime(1046.5, 0.07, 1.6);
      ctx.audio.chime(1318.5, 0.06, 1.8, 0.08);
    }
    this.cur = -1;
    this.dist = 0;
    this.off = 0;
  }
}
