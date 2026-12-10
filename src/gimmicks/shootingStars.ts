import { AdditiveBlending, Mesh, PlaneGeometry, ShaderMaterial, type Sprite, Vector3 } from 'three';
import { judgeCatch, pickStarTarget } from '../core/afterglow';
import { AFTER, OUTER } from '../core/config';
import type { Ctx } from '../core/context';
import { lerp } from '../core/utils';
import { makeGlow } from '../render/materials';
import type { Ice } from '../world/ice';

const _v = new Vector3();
const STAR_LIGHT = '#ffd98a';
/** ice light slot reserved for the landing spot */
const LIGHT_SLOT = 8;
const SS = AFTER.shootingStar;
/** the ring starts this wide (m) and closes onto the catch radius as the star lands */
const RING_START = 10;
/** never aim at a jump ramp */
const RAMP_SPOTS = OUTER.ramps.map((a) => ({ x: Math.cos(a) * OUTER.ringR, z: Math.sin(a) * OUTER.ringR, r: 4 }));

/**
 * Shooting stars (after the awakening). Every so often one falls towards a
 * spot ahead of the skater: a ring on the ice closes in as it comes down, and
 * being inside the ring *in the air* at the moment it lands catches it.
 * A catch fills the edge charge. While a meteor shower lasts they fall far more often.
 */
export class ShootingStars {
  private ring: Mesh;
  private mat: ShaderMaterial;
  private head: Sprite;
  private wait: number = SS.first;
  /** seconds since the current star appeared; < 0 = none falling */
  private t = -1;
  private tx = 0;
  private tz = 0;
  private sx = 0;
  private sy = 0;
  private sz = 0;
  private ticks = 0;
  private fade = 0;
  private blocked: { x: number; z: number; r: number }[] = [];

  constructor(ctx: Ctx) {
    const geo = new PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2);
    this.mat = new ShaderMaterial({
      uniforms: { uR: { value: RING_START }, uK: { value: 0 }, uA: { value: 0 }, uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec2 vP;
        void main() {
          vP = position.xz * ${(RING_START + 1.5).toFixed(1)};
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec2 vP;
        uniform float uR, uK, uA, uTime;
        float hair(float d, float w, float aa) { return 1.0 - smoothstep(w, w + aa, abs(d)); }
        void main() {
          float r = length(vP), th = atan(vP.y, vP.x);
          float aa = fwidth(r) * 1.2 + 0.02;
          float c = ${SS.catchR.toFixed(1)};
          // where to stand: a steady ring with a soft floor of light
          float target = hair(r - c, 0.03, aa) * 0.8 + (1.0 - smoothstep(0.0, c, r)) * (0.07 + 0.16 * uK);
          // the closing ring: reaches the steady one exactly when the star lands
          float closing = hair(r - uR, 0.045, aa) + exp(-abs(r - uR) * 3.0) * 0.3;
          closing *= 0.75 + 0.25 * sin(th * 12.0 + uTime * 3.0);
          // eight short ticks pointing inward
          float seg = abs(fract(th * 8.0 / 6.2831853 + 0.5) - 0.5) * 6.2831853 / 8.0 * r;
          float ticks = hair(seg, 0.012, aa) * smoothstep(c + 0.3, c + 0.5, r) * (1.0 - smoothstep(c + 1.0, c + 1.3, r)) * 0.6;
          vec3 gold = vec3(1.0, 0.82, 0.48);
          vec3 col = gold * (target + ticks) + mix(gold, vec3(1.0), 0.5) * closing;
          gl_FragColor = vec4(col, uA);
        }`,
    });
    this.ring = new Mesh(geo, this.mat);
    this.ring.scale.setScalar(RING_START + 1.5);
    this.ring.renderOrder = 11.8;
    this.ring.visible = false;
    this.head = makeGlow('#fff2c8', 6, 1);
    this.head.visible = false;
    ctx.scene.add(this.ring, this.head);
  }

  /** Light pool where the star is about to land (called from the atmosphere pass). */
  applyLights(ice: Ice): void {
    const k = this.t < 0 ? 0 : Math.min(1, this.t / SS.fall);
    ice.setLight(LIGHT_SLOT, this.tx, this.tz, this.fade * (0.25 + k * 0.9), 5 + k * 3, STAR_LIGHT);
  }

  update(dt: number, ctx: Ctx): void {
    const pr = ctx.progress;
    if (!pr.awakened) return;
    const p = ctx.player;
    if (this.t < 0) {
      this.fade = Math.max(0, this.fade - dt * 2.5);
      this.mat.uniforms.uA.value = this.fade;
      if (this.fade <= 0) this.ring.visible = false;
      this.wait -= dt;
      if (this.wait <= 0) this.launch(ctx);
      return;
    }

    this.t += dt;
    const k = Math.min(1, this.t / SS.fall);
    this.fade = Math.min(1, this.fade + dt * 2.5);
    const u = this.mat.uniforms;
    u.uR.value = lerp(RING_START, SS.catchR, k);
    u.uK.value = k;
    u.uA.value = this.fade;
    u.uTime.value = ctx.time;

    // the star comes down a long slant, faster and faster
    const e = k * k;
    const hx = lerp(this.sx, this.tx, e), hy = lerp(this.sy, 0.4, e), hz = lerp(this.sz, this.tz, e);
    this.head.position.set(hx, hy, hz);
    this.head.scale.setScalar(4 + k * 5);
    const n = Math.random() < dt * 90 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      ctx.sparkles.emit(hx, hy, hz, (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 1.4,
        0.5 + Math.random() * 0.5, 0.2, 1, 0.86, 0.5, 1, 1.5, 1);
    }
    // three ticks count the last second and a half down
    const left = SS.fall - this.t;
    if (this.ticks < 3 && left < 1.5 - this.ticks * 0.5) {
      this.ticks++;
      ctx.audio.chime(880 * Math.pow(1.122, this.ticks * 2), 0.07, 0.5);
    }
    const d = Math.hypot(p.x - this.tx, p.z - this.tz);
    if (d < 40) ctx.hud.hint('流れ星が落ちてくる — 光の輪の中で、輪が閉じる瞬間に Space で跳んでつかまえろ');
    if (this.t >= SS.fall) this.land(ctx, d);
  }

  private launch(ctx: Ctx): void {
    const p = ctx.player;
    this.blocked.length = 0;
    this.blocked.push(...ctx.colliders, ...RAMP_SPOTS);
    const tgt = pickStarTarget(p.x, p.z, p.vx, p.vz, Math.random, this.blocked);
    this.tx = tgt.x;
    this.tz = tgt.z;
    const a = Math.random() * Math.PI * 2;
    this.sx = tgt.x + Math.cos(a) * 46;
    this.sz = tgt.z + Math.sin(a) * 46;
    this.sy = 70;
    this.t = 0;
    this.ticks = 0;
    this.ring.position.set(tgt.x, 0.045, tgt.z);
    this.ring.visible = true;
    this.head.visible = true;
    ctx.audio.chime(1760, 0.05, 2.5);
    ctx.audio.chime(2637, 0.03, 3, 0.12);
  }

  private land(ctx: Ctx, d: number): void {
    const p = ctx.player, pr = ctx.progress;
    this.t = -1;
    this.head.visible = false;
    const shower = ctx.time < pr.after.showerUntil;
    const range = shower ? SS.shower : SS.every;
    // the further the sky has woken, the more often they fall
    const often = shower ? 1 : AFTER.skyStarWait[pr.after.skyStep] ?? 1;
    this.wait = (range[0] + Math.random() * (range[1] - range[0])) * often;
    _v.set(this.tx, 0.3, this.tz);
    const res = judgeCatch(d, p.y);
    if (res === 'catch') {
      const pts = 2.5 + p.airRot * 0.5;
      pr.after.starsCaught++;
      p.charge = 1;
      ctx.addResonance(pts, 'star');
      ctx.hud.trick('流れ星をつかまえた!', `空中キャッチ — エッジチャージ満タン  共鳴 +${pts.toFixed(2)}`, pts);
      // milestone: hit-stop + shake + particles + sound
      ctx.hitstop(0.5);
      ctx.flash(0.22);
      ctx.sparkles.burst(_v, 70, 8, 6, 1.5, 0.19, 1, 0.86, 0.5, 2);
      ctx.sparkles.burst(_v, 24, 3, 9, 2, 0.14, 1, 0.97, 0.8, 0.8);
      [1046.5, 1318.5, 1567.98, 2093].forEach((f, i) => ctx.audio.chime(f, 0.09, 2, i * 0.06));
      ctx.audio.thump(0.3, 140);
    } else {
      ctx.sparkles.burst(_v, 26, 5, 3, 0.9, 0.15, 1, 0.86, 0.5, 4);
      ctx.shavings.burst(_v, 14, 4, 2.5, 0.7, 0.11, 0.95, 0.97, 1);
      ctx.audio.chime(523.25, 0.06, 1.4);
      ctx.audio.thump(0.2, 120);
      if (res === 'graze') {
        ctx.addResonance(0.8);
        ctx.hud.trick('流れ星が足もとに落ちた', '輪の中にいた — 跳んでいればつかまえられた', 0.8);
        ctx.shake(0.25);
      }
    }
  }
}
