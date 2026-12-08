import { Texture, Vector3 } from 'three';
import { WORLD } from '../core/config';
import type { Ctx } from '../core/context';
import { clamp, mulberry32, TAU } from '../core/utils';
import { CloudSet } from '../world/clouds';

interface Puff {
  /** polar home position around the clump centre (the bank slowly rotates) */
  pa: number; pr: number; hy: number;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  scale: number; op: number; base: number; rot: number; spin: number;
}
interface Clump {
  x: number; z: number; puffs: Puff[];
  /** 0..1 spin-wind pressure built up; reaching 1 blows the bank apart */
  blow: number;
  swirl: number;
  cleared: boolean;
  clearT: number;
}

const PER = 30;
/** minimum spin wind strength that can move a fog bank */
const WIND_MIN = 0.3;
const _v = new Vector3();

/**
 * Two dense, slowly turning clouds of white fog. Spin (hold E) close to one:
 * once the spin is fast enough, the vortex builds pressure and the cloud is
 * flung outward and vanishes, revealing a star shard.
 */
export class FogClumps {
  readonly set: CloudSet;
  private clumps: Clump[] = [];
  private allGone = false;

  constructor(ctx: Ctx, tex: Texture) {
    const n = WORLD.fogClumps.length * PER;
    this.set = new CloudSet(tex, n, { fogMix: 0.18, lit: '#f4f7fd', shade: '#8fa5c8', renderOrder: 19 });
    const rnd = mulberry32(404);
    for (const c of WORLD.fogClumps) {
      const puffs: Puff[] = [];
      for (let i = 0; i < PER; i++) {
        const pa = rnd() * TAU, pr = Math.sqrt(rnd()) * 4.2;
        const hy = 0.5 + rnd() * 3.4;
        const base = 0.85 + rnd() * 0.15;
        const x = c.x + Math.cos(pa) * pr, z = c.z + Math.sin(pa) * pr;
        puffs.push({ pa, pr, hy, x, y: hy, z, vx: 0, vy: 0, vz: 0, scale: 3.6 + rnd() * 3.2, op: base, base, rot: rnd() * TAU, spin: (rnd() - 0.5) * 0.5 });
      }
      this.clumps.push({ x: c.x, z: c.z, puffs, blow: 0, swirl: rnd() * TAU, cleared: false, clearT: 0 });
    }
    ctx.scene.add(this.set.mesh);
  }

  update(dt: number, ctx: Ctx): void {
    if (this.allGone) return;
    const p = ctx.player;
    const wind = p.wind;
    let idx = 0;
    let anyVisible = false;
    for (let ci = 0; ci < this.clumps.length; ci++) {
      const c = this.clumps[ci];
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      const reach = wind.radius + 5;
      const spinning = p.state === 'spin' && d < reach;
      const strong = spinning && wind.strength >= WIND_MIN;
      if (!c.cleared) {
        // pressure builds only while the vortex is strong enough, and leaks away otherwise
        if (strong) c.blow = Math.min(1, c.blow + dt * (0.45 + wind.strength * 0.9) * clamp(1.4 - d / reach, 0.35, 1));
        else c.blow = Math.max(0, c.blow - dt * 0.35);
        // the bank turns slowly by itself, and faster as the vortex drags it
        c.swirl += dt * (0.12 + c.blow * 2.2);
        if (c.blow >= 1) this.clear(c, ci, ctx);
      } else c.clearT += dt;

      const decay = Math.exp(-(c.cleared ? 0.5 : 2.4) * dt);
      for (let pi = 0; pi < c.puffs.length; pi++) {
        const f = c.puffs[pi];
        if (c.cleared) {
          f.op = Math.max(0, f.op - dt * 0.9);
          f.vy += dt * 0.6;
        } else {
          // home position on the rotating bank, swollen outward by the pressure
          const a = f.pa + c.swirl;
          const r = f.pr * (1 + c.blow * 0.9);
          const hx = c.x + Math.cos(a) * r, hz = c.z + Math.sin(a) * r;
          f.vx += (hx - f.x) * 3 * dt;
          f.vz += (hz - f.z) * 3 * dt;
          f.vy += (f.hy + c.blow * 1.2 - f.y) * 2 * dt;
          f.op = f.base * (1 - c.blow * 0.35);
        }
        if (f.op > 0.002) anyVisible = true;
        f.vx *= decay;
        f.vy *= decay;
        f.vz *= decay;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.z += f.vz * dt;
        f.rot += (f.spin + (c.cleared ? 0 : c.blow * 2.5)) * dt;
        const breathe = 1 + Math.sin(ctx.time * 0.5 + f.rot) * 0.05;
        this.set.set(idx++, f.x, f.y, f.z, f.scale * breathe * (c.cleared ? 1 + c.clearT * 0.6 : 1), f.op, f.rot);
      }

      if (!c.cleared) {
        if (spinning && !strong) ctx.hud.hint('もっと速く回れ — スピン (E) を長押しして風を強めろ');
        else if (d < 11 && !spinning) ctx.hud.hint('濃い霧の雲 — すぐそばで E 長押しのスピン、風で吹き飛ばすと星のかけらが出る');
        if (spinning) ctx.hud.meter('霧', c.blow);
        if (strong && Math.random() < dt * 30) {
          // snow dragged into the vortex
          const a = Math.random() * TAU, r = 1 + Math.random() * 3;
          ctx.shavings.emit(p.x + Math.cos(a) * r, 0.3 + Math.random() * 1.5, p.z + Math.sin(a) * r, -Math.sin(a) * 6, 0.8, Math.cos(a) * 6, 0.8, 0.09, 0.92, 0.96, 1, 0.9, 3, 1);
        }
      }
    }
    this.set.commit();
    if (!anyVisible) {
      this.allGone = true;
      this.set.mesh.visible = false;
    }
  }

  private clear(c: Clump, ci: number, ctx: Ctx): void {
    c.cleared = true;
    c.clearT = 0;
    for (const f of c.puffs) {
      // flung outward from the clump centre
      const dx = f.x - c.x, dz = f.z - c.z;
      const l = Math.hypot(dx, dz) || 1;
      const s = 14 + Math.random() * 10;
      f.vx = (dx / l) * s - (dz / l) * 5;
      f.vz = (dz / l) * s + (dx / l) * 5;
      f.vy = 2 + Math.random() * 3;
    }
    ctx.progress.fogCleared[ci] = true;
    ctx.audio.fogClear();
    ctx.audio.chime(880, 0.08, 1.4);
    ctx.hitstop(0.45);
    ctx.addResonance(0.6);
    ctx.hud.trick('霧の雲を吹き飛ばした!', '中から星のかけらが現れた', 0.6);
    ctx.shards.spawn(ctx, c.x, c.z, false);
    for (let k = 0; k < 40; k++) {
      const a = Math.random() * TAU, s = 6 + Math.random() * 8;
      ctx.shavings.emit(c.x + Math.cos(a) * 1.5, 0.5 + Math.random() * 2, c.z + Math.sin(a) * 1.5, Math.cos(a) * s, 1 + Math.random() * 2, Math.sin(a) * s, 1.2, 0.12, 0.92, 0.96, 1, 1, 2, 0.6);
    }
    _v.set(c.x, 1, c.z);
    ctx.sparkles.burst(_v, 24, 3, 1.5, 1, 0.12, 0.8, 0.95, 1, 0);
  }
}
