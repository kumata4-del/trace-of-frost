import type { Object3D, Sprite } from 'three';
import { Vector3 } from 'three';
import type { Ctx } from '../core/context';
import { WORLD } from '../core/config';
import { removeRimCollidersInPlace } from '../core/gameLogic';
import { clamp } from '../core/utils';
import { shockTime } from './awakening';
import { makeGlow, PAL } from '../render/materials';

/** A place where the dissolving light rises: centre, radius on the ground, height. */
export interface RimSpot { x: number; z: number; r: number; h: number; /** particle rate multiplier (default 1) */ rate?: number }

/**
 * One obstacle on the rim of the lake. Its objects sit on their own origin
 * (x, z), so they can melt down in place.
 * flat: only squash vertically (used for the boulder sectors, which span a long arc).
 */
export interface RimItem { x: number; z: number; objs: Object3D[]; spots: RimSpot[]; flat?: boolean; glow: boolean; k: number; delay: number; done: boolean; glows: Sprite[] }

const DUR = 1.15;
const _v = new Vector3();

/**
 * Everything that belongs to the old, sealed lake's edge — rim islets, the
 * ice arches, the shore boulders and the whole snow bank with its trees —
 * dissolves into motes of light when the seal breaks (`expand`). Colliders
 * tagged `rim` are removed for good at that same instant (the area boundary
 * itself switches in area.ts), so nothing is left to catch a skate on. The
 * shapes melt as the unsealing shockwave sweeps over them.
 */
export class RimClear {
  private items: RimItem[] = [];
  private t = -1;
  private finished = false;
  private pulseAt = 0;
  private noticeAt = 0;
  private pulsed = false;
  private noticed = false;

  constructor(ctx: Ctx) {
    ctx.events.on('expand', () => this.start(ctx));
  }

  /**
   * Register an obstacle; returns the live item (k: 1 = intact … 0 = gone).
   * flat: squash only vertically. glow: add swells of light where it melts.
   */
  add(x: number, z: number, objs: Object3D[], spots: RimSpot[], flat = false, glow = true): RimItem {
    const it: RimItem = { x, z, objs, spots, flat, glow, k: 1, delay: 0, done: false, glows: [] };
    this.items.push(it);
    return it;
  }

  /** The obstacles are dissolving or already gone. */
  get started(): boolean {
    return this.t >= 0;
  }
  /** Seconds since the area opened (-1 while sealed). */
  get time(): number {
    return this.t;
  }

  private start(ctx: Ctx): void {
    if (this.t >= 0) return;
    this.t = 0;
    // colliders go first: from this frame on nothing on the rim can be hit
    removeRimCollidersInPlace(ctx.colliders);
    // each shape melts as the unsealing shockwave sweeps over it
    this.pulseAt = Infinity;
    for (const it of this.items) {
      it.delay = Math.max(0, shockTime(Math.hypot(it.x - WORLD.orb.x, it.z - WORLD.orb.z)) - 0.12);
      this.pulseAt = Math.min(this.pulseAt, it.delay);
      if (!it.glow) continue;
      // a swell of aurora light where each shape melts (the boulders share one per few rocks)
      it.spots.forEach((s, i) => {
        if (it.flat && i % 2) return;
        const g = makeGlow(i % 2 ? PAL.warm : PAL.aurora, 1, 0);
        g.position.set(s.x, Math.max(0.5, s.h * 0.45), s.z);
        g.userData.size = 2.2 + s.r * 2.4;
        ctx.scene.add(g);
        it.glows.push(g);
      });
    }
    if (!isFinite(this.pulseAt)) this.pulseAt = 0;
    this.noticeAt = shockTime(WORLD.lakeRadius) + 0.75;
  }

  update(dt: number, ctx: Ctx): void {
    if (this.t < 0) return;
    this.t += dt; // keeps running: the wall's light is timed off it
    if (this.finished) return;
    // milestone: hit-stop + shake + particles + sound, as the first shapes start to melt
    if (!this.pulsed && this.t >= this.pulseAt) {
      this.pulsed = true;
      ctx.hitstop(0.55);
      ctx.flash(0.18);
      ctx.audio.ready();
      [1318.5, 1567.98, 2093, 2637].forEach((f, i) => ctx.audio.chime(f, 0.05, 2.2, 0.15 + i * 0.16));
    }
    if (!this.noticed && this.t >= this.noticeAt) {
      this.noticed = true;
      ctx.hud.trick('凍湖が広がった', 'さえぎるものは何もない — 光る氷の壁まで滑ろう');
      ctx.hud.toast('旧い岸も岩もアーチも光に還った — オーロラ色に光る氷の壁が、新しいリブラ湖の端');
    }
    let all = true;
    for (const it of this.items) {
      if (it.done) continue;
      all = false;
      const u = clamp((this.t - it.delay) / DUR, 0, 1);
      if (u <= 0) continue;
      const e = u * u * (3 - 2 * u);
      it.k = 1 - e;
      const sy = Math.max(0.001, 1 - e), sxz = it.flat ? 1 : Math.max(0.001, 1 - 0.55 * e * e);
      for (const o of it.objs) o.scale.set(sxz, sy, sxz);
      const swell = Math.sin(Math.PI * Math.min(1, u * 1.15));
      for (const g of it.glows) {
        g.material.opacity = swell * 0.85;
        g.scale.setScalar((g.userData.size as number) * (0.5 + 0.8 * u));
      }
      // motes of light rising out of the melting shape: warm gold and aurora green
      for (const s of it.spots) {
        const rate = (16 + s.r * 12) * (1 - u * 0.4) * (s.rate ?? 1);
        let n = rate * dt;
        while (n > 0) {
          if (n >= 1 || Math.random() < n) {
            const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * s.r;
            const warm = Math.random() < 0.45;
            ctx.sparkles.emit(
              s.x + Math.cos(a) * d, 0.1 + Math.random() * s.h * sy, s.z + Math.sin(a) * d,
              (Math.random() - 0.5) * 1.2, 1.2 + Math.random() * 3.2, (Math.random() - 0.5) * 1.2,
              1.0 + Math.random() * 1.0, 0.16 + Math.random() * 0.2,
              warm ? 1 : 0.5, warm ? 0.86 : 1, warm ? 0.55 : 0.8, 1, -1.2, 0.9,
            );
          }
          n -= 1;
        }
      }
      if (u >= 1) {
        it.done = true;
        it.k = 0;
        for (const o of it.objs) {
          o.visible = false;
          ctx.mirror.detach(o);
        }
        for (const g of it.glows) {
          ctx.scene.remove(g);
          g.material.dispose();
        }
        it.glows.length = 0;
        for (const s of it.spots) {
          _v.set(s.x, 0.3, s.z);
          ctx.sparkles.burst(_v, Math.round((5 + s.r * 4) * (s.rate ?? 1)), 2 + s.r * 0.5, 3.5, 1.3, 0.22, 0.6, 1, 0.85, 1);
        }
      }
    }
    if (all && this.noticed) this.finished = true;
  }
}
