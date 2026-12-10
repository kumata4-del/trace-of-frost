import { AdditiveBlending, CylinderGeometry, DoubleSide, Mesh, PlaneGeometry, ShaderMaterial, Vector3 } from 'three';
import { rideGauge } from '../core/afterglow';
import { AFTER, OUTER } from '../core/config';
import type { Ctx } from '../core/context';
import { damp } from '../core/utils';
import type { Ice } from '../world/ice';
import type { Whale } from '../world/whale';

const _v = new Vector3();
const BREATH_LIGHT = '#7ff7d8';
/** ice light slot reserved for the whale's breath */
const LIGHT_SLOT = 9;
const W = AFTER.whale;
/** how far the edge of the breath keeps from the centre of a jump ramp (m) */
const RAMP_CLEAR = 6;

/**
 * Skating with the spirit whale (after the awakening). It paces at the skater's
 * side; hold a fast, steady line and it slides in beneath her (a sharp turn or
 * a slow glide leaves it behind). While she stays above it a gauge fills. When it is
 * full the whale sings and breathes a column of light up through the ice just
 * ahead: a jump taken inside it is lifted higher and counts as GOE-boosted,
 * which is another way into the five- and six-rotation take-offs.
 */
export class WhaleSong {
  private ring: Mesh;
  private mat: ShaderMaterial;
  private column: Mesh;
  private gauge = 0;
  private cool = 6;
  /** seconds the breath has been open; < 0 = none */
  private bt = -1;
  private bx = 0;
  private bz = 0;
  private glow = 0;
  private wasAir = false;
  /** she is holding her pace: the whale swims right beneath her until she slows or pulls away */
  private together = false;

  constructor(ctx: Ctx, private whale: Whale) {
    const geo = new PlaneGeometry(2, 2);
    geo.rotateX(-Math.PI / 2);
    this.mat = new ShaderMaterial({
      uniforms: { uA: { value: 0 }, uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec2 vP;
        void main() {
          vP = position.xz * ${(W.breathR + 1.5).toFixed(1)};
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec2 vP;
        uniform float uA, uTime;
        void main() {
          float r = length(vP), th = atan(vP.y, vP.x);
          float R = ${W.breathR.toFixed(1)};
          float aa = fwidth(r) * 1.2 + 0.02;
          float rim = 1.0 - smoothstep(0.04, 0.04 + aa, abs(r - R));
          // rings of song rising outward from the middle
          float waves = (0.5 + 0.5 * sin(r * 4.2 - uTime * 5.0)) * (1.0 - smoothstep(0.0, R, r)) * 0.32;
          float core = exp(-r * r * 0.22) * 0.45;
          float petals = (0.5 + 0.5 * sin(th * 6.0 + uTime * 0.8)) * exp(-pow(r - R * 0.6, 2.0) * 1.2) * 0.22;
          vec3 col = mix(vec3(0.38, 1.0, 0.80), vec3(0.56, 0.72, 1.0), smoothstep(0.0, R, r));
          gl_FragColor = vec4(col * (rim * 1.5 + waves * 1.8 + core * 1.5 + petals * 1.6), uA);
        }`,
    });
    this.ring = new Mesh(geo, this.mat);
    this.ring.scale.setScalar(W.breathR + 1.5);
    this.ring.renderOrder = 11.7;
    this.ring.visible = false;
    // the breath itself: a soft column of light standing on the ice
    const cg = new CylinderGeometry(W.breathR, W.breathR * 0.82, 11, 40, 1, true);
    cg.translate(0, 5.5, 0);
    this.column = new Mesh(cg, new ShaderMaterial({
      uniforms: this.mat.uniforms,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      forceSinglePass: true, // additive: one pass sums to the same light as two
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying vec2 vUv;
        uniform float uA, uTime;
        void main() {
          float up = 1.0 - vUv.y;
          float streaks = 0.6 + 0.4 * sin(vUv.x * 150.0 + sin(vUv.y * 5.0 - uTime * 2.0) * 3.0);
          float rise = 0.75 + 0.25 * sin(vUv.y * 16.0 - uTime * 6.0);
          vec3 col = mix(vec3(0.38, 1.0, 0.80), vec3(0.56, 0.72, 1.0), vUv.y);
          gl_FragColor = vec4(col * up * up * streaks * rise * 0.34, uA);
        }`,
    }));
    this.column.renderOrder = 15;
    this.column.visible = false;
    ctx.scene.add(this.ring, this.column);
  }

  /** Light pool of the breath (called from the atmosphere pass). */
  applyLights(ice: Ice): void {
    ice.setLight(LIGHT_SLOT, this.bx, this.bz, this.glow * 0.9, W.breathR * 1.6, BREATH_LIGHT);
  }

  update(dt: number, ctx: Ctx): void {
    const pr = ctx.progress;
    const p = ctx.player, whale = this.whale;
    if (!pr.awakened) return;
    const d = Math.hypot(p.x - whale.x, p.z - whale.z);
    const open = this.bt >= 0;
    // once the whole sky is awake it rests only half as long between songs
    const rest = pr.after.skyStep >= AFTER.sky.length ? AFTER.skyWhaleRest : 1;
    this.cool = Math.max(0, this.cool - dt / rest);
    const willing = !open && this.cool <= 0;

    // the whale paces at her side; a fast, steady line brings it in right beneath her
    if (!willing || d > W.leave || p.speed < W.pace - 2) this.together = false;
    else if (p.speed >= W.pace) this.together = true;
    whale.invite = damp(whale.invite, this.together ? 1 : 0, 2.5, dt);
    if (willing) {
      this.gauge = rideGauge(this.gauge, d, p.speed, dt);
      if (this.gauge >= 1) this.sing(ctx);
      else if (this.gauge > 0.02) ctx.hud.meter('精霊鯨と並んで滑る', this.gauge);
      else if (d < W.leave && p.speed > 3) ctx.hud.hint('氷下の精霊鯨 — 速さを保ってなめらかに滑りつづけると、真下に寄ってきて歌う');
    }

    p.lift = 0;
    if (this.bt >= 0) {
      this.bt += dt;
      const inside = Math.hypot(p.x - this.bx, p.z - this.bz) < W.breathR;
      const air = p.state === 'air';
      if (inside && !air) {
        p.lift = W.lift;
        p.goeBoostT = Math.max(p.goeBoostT, 0.4);
        ctx.hud.hint('精霊鯨の息吹 — 光の中にいるうちに Space で高く跳べ');
      }
      // rising motes
      if (Math.random() < dt * 40) {
        const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * W.breathR;
        ctx.sparkles.emit(this.bx + Math.cos(a) * r, 0.1, this.bz + Math.sin(a) * r, 0, 2.5 + Math.random() * 3, 0,
          0.9 + Math.random() * 0.6, 0.16, 0.5, 1, 0.85, 1, -1.5, 0.6);
      }
      if (air && !this.wasAir && inside) this.lifted(ctx);
      else if (this.bt > W.breathLife) this.close();
    }
    this.wasAir = p.state === 'air';
    this.glow = damp(this.glow, this.bt >= 0 ? 1 : 0, 5, dt);
    this.mat.uniforms.uA.value = this.glow * (this.bt >= 0 ? Math.min(1, (W.breathLife - this.bt) * 1.5) : 1);
    this.mat.uniforms.uTime.value = ctx.time;
    if (this.glow < 0.01 && this.bt < 0) this.ring.visible = this.column.visible = false;
  }

  /** The gauge is full: the whale sings and opens its breath just ahead of the skater. */
  private sing(ctx: Ctx): void {
    const p = ctx.player, pr = ctx.progress;
    this.gauge = 0;
    const sp = p.speed || 1;
    // about a second ahead, kept on the open ice
    let x = p.x + (p.vx / sp) * Math.min(p.speed * 1.1, 16), z = p.z + (p.vz / sp) * Math.min(p.speed * 1.1, 16);
    // ...and clear of the jump ramps, which stand on their own ring near the wall
    const nearRamp = OUTER.ramps.some((a) =>
      Math.hypot(x - Math.cos(a) * OUTER.ringR, z - Math.sin(a) * OUTER.ringR) < W.breathR + RAMP_CLEAR);
    const r = Math.hypot(x, z);
    const lim = nearRamp ? OUTER.ringR - W.breathR - RAMP_CLEAR : OUTER.wallR - W.breathR - 2;
    if (r > lim) {
      x *= lim / r;
      z *= lim / r;
    }
    this.bx = x;
    this.bz = z;
    this.bt = 0;
    this.ring.position.set(x, 0.045, z);
    this.column.position.set(x, 0, z);
    this.ring.visible = this.column.visible = true;
    pr.after.whaleSongs++;
    ctx.addResonance(2, 'whale');
    ctx.hud.trick('精霊鯨が歌った', '光の息吹が氷を抜ける — その中で跳べ', 2);
    // milestone: hit-stop + shake + particles + sound
    ctx.hitstop(0.5);
    ctx.audio.whaleSong();
    _v.set(x, 0.2, z);
    ctx.sparkles.burst(_v, 60, 6, 9, 1.8, 0.18, 0.5, 1, 0.85, 1);
  }

  /** A jump taken inside the breath: it is spent. */
  private lifted(ctx: Ctx): void {
    _v.set(this.bx, 0.3, this.bz);
    ctx.sparkles.burst(_v, 50, 7, 10, 1.6, 0.18, 0.5, 1, 0.85, 0.5);
    ctx.audio.chime(1174.66, 0.08, 2);
    ctx.audio.chime(1760, 0.06, 2.4, 0.07);
    ctx.shake(0.3);
    this.close();
  }

  private close(): void {
    this.bt = -1;
    this.cool = W.cooldown;
    this.whale.invite = 0;
  }
}
