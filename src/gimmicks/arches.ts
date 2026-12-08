import {
  Color, ConeGeometry, DodecahedronGeometry, Group, IcosahedronGeometry, Mesh, MeshToonMaterial, Vector3,
} from 'three';
import { WORLD } from '../core/config';
import type { Ctx } from '../core/context';
import { mulberry32, segIntersect } from '../core/utils';
import type { Ice } from '../world/ice';
import type { RimClear, RimItem } from './rimClear';
import { bake, PAL, shadowed, toon } from '../render/materials';
import { getToonGradient } from '../render/textures';

interface Arch { x: number; z: number; ax: number; az: number; bx: number; bz: number; nx: number; nz: number; rim: RimItem }

const HALF = 1.95;
const _v = new Vector3();

/**
 * Low, translucent ice arches (clearance ~1.1 m) — pass with the Ina Bauer.
 * An optional trick line: each first pass adds a little resonance.
 * They stand on the rim of the lake, so they dissolve with the other rim
 * obstacles when the seal breaks (RimClear).
 */
export class Arches {
  private list: Arch[] = [];
  private px = 0;
  private pz = 0;
  private allDone = false;

  constructor(ctx: Ctx, private rimClear: RimClear) {
    const grad = getToonGradient();
    const iceA = new MeshToonMaterial({ color: '#b4e2f3', gradientMap: grad, transparent: true, opacity: 0.88, emissive: new Color('#4f8aa3'), emissiveIntensity: 0.5 });
    const iceB = new MeshToonMaterial({ color: '#86c8e4', gradientMap: grad, transparent: true, opacity: 0.88, emissive: new Color('#3b7390'), emissiveIntensity: 0.5 });
    const iceC = new MeshToonMaterial({ color: '#d6f1fa', gradientMap: grad, transparent: true, opacity: 0.9, emissive: new Color('#6aa6bd'), emissiveIntensity: 0.45 });
    const snow = toon(PAL.snow, { paint: 0.7 });
    const rnd = mulberry32(12);
    const blockGeo = new DodecahedronGeometry(0.5, 0);
    const R = HALF; // centre line of the ice ring
    const H = 0.74; // squash: wider than tall, a low arch
    for (const ang of WORLD.archAngles) {
      const x = Math.cos(ang) * WORLD.archRadius, z = Math.sin(ang) * WORLD.archRadius;
      const g = new Group();
      // faceted ice blocks, two courses deep
      const n = 9;
      for (const dz of [-0.42, 0.42]) {
        for (let i = 0; i < n; i++) {
          const th = (i / (n - 1)) * Math.PI;
          const b = new Mesh(blockGeo, [iceA, iceB, iceC][Math.floor(rnd() * 3)]);
          b.position.set(Math.cos(th) * R, Math.sin(th) * R * H + 0.2, dz + (rnd() - 0.5) * 0.12);
          b.rotation.set(rnd() * 3, rnd() * 3, th);
          b.scale.set(0.95 + rnd() * 0.3, 0.7 + rnd() * 0.25, 0.85 + rnd() * 0.3);
          g.add(b);
        }
      }
      // big snow mound heaped on top, overhanging both faces
      for (let i = 0; i < 13; i++) {
        const th = 0.28 + (i / 12) * (Math.PI - 0.56);
        const sm = new Mesh(new IcosahedronGeometry(0.5, 1), snow);
        sm.position.set(Math.cos(th) * R * 1.03, Math.sin(th) * R * H + 0.6 + Math.sin(th) * 0.12, (rnd() - 0.5) * 0.15);
        sm.scale.set(0.9, 0.6, 1.6 + rnd() * 0.2);
        sm.rotation.z = th - Math.PI / 2;
        sm.rotation.y = rnd() * 0.4;
        g.add(sm);
      }
      for (const sd of [1, -1]) {
        const drift = new Mesh(new IcosahedronGeometry(0.9, 1), snow);
        drift.position.set(sd * R * 1.05, 0, 0);
        drift.scale.set(0.9, 0.32, 1.35);
        g.add(drift);
      }
      // icicles hanging under the span, on both faces
      for (let i = 0; i < 14; i++) {
        const th = 0.55 + (i % 7) / 6 * (Math.PI - 1.1);
        const ic = new Mesh(new ConeGeometry(0.05, 0.16 + rnd() * 0.2, 4), iceC);
        ic.rotation.x = Math.PI;
        const rr = R - 0.42;
        ic.position.set(Math.cos(th) * rr, Math.sin(th) * rr * H + 0.12, i < 7 ? 0.62 : -0.62);
        g.add(ic);
      }
      const baked = shadowed(bake(g));
      baked.position.set(x, 0, z);
      baked.rotation.y = -ang;
      ctx.scene.add(baked);
      ctx.mirror.add(baked);
      const rx = Math.cos(ang), rz = Math.sin(ang);
      ctx.colliders.push({ x: x + rx * HALF, z: z + rz * HALF, r: 0.6, rim: true });
      ctx.colliders.push({ x: x - rx * HALF, z: z - rz * HALF, r: 0.6, rim: true });
      const rim = rimClear.add(x, z, [baked], [
        { x: x + rx * HALF, z: z + rz * HALF, r: 0.9, h: 1.0 },
        { x: x - rx * HALF, z: z - rz * HALF, r: 0.9, h: 1.0 },
        { x, z, r: 1.3, h: 2.0 },
      ]);
      this.list.push({
        rim,
        x, z,
        ax: x + rx * (HALF - 0.6), az: z + rz * (HALF - 0.6),
        bx: x - rx * (HALF - 0.6), bz: z - rz * (HALF - 0.6),
        nx: -Math.sin(ang), nz: Math.cos(ang),
      });
    }

    this.px = ctx.player.x;
    this.pz = ctx.player.z;
  }

  addShadows(ice: Ice): void {
    for (const a of this.list) {
      if (a.rim.k <= 0.02) continue;
      ice.addShadow(a.ax, a.az, 1.5, 0.5 * a.rim.k);
      ice.addShadow(a.bx, a.bz, 1.5, 0.5 * a.rim.k);
    }
  }

  update(ctx: Ctx): void {
    const p = ctx.player;
    // once the rim dissolves there is nothing left to slip under or bump into
    if (this.rimClear.started) return;
    for (let i = 0; i < this.list.length; i++) {
      const a = this.list[i];
      const t = segIntersect(this.px, this.pz, p.x, p.z, a.ax, a.az, a.bx, a.bz);
      if (t >= 0 && p.state === 'air' && p.y > 2.3) {
        // sailed clean over the top: no credit, the arch is meant to be slipped under
        ctx.hud.toast('アーチを跳び越えた — くぐるのはイナバウアー (C 長押し) で');
      } else if (t >= 0) {
        if (p.low) {
          const first = !ctx.progress.arches[i];
          ctx.progress.arches[i] = true;
          p.kick(2.5);
          if (first) {
            let count = 0;
            for (let k = 0; k < ctx.progress.arches.length; k++) if (ctx.progress.arches[k]) count++;
            ctx.addResonance(0.8);
            ctx.hud.trick('イナバウアー!', `氷のアーチ ${count}/4 — くぐり抜けた`, 0.8);
          } else ctx.hud.trick('イナバウアー!', 'くぐり抜けた');
          ctx.audio.chime(1046.5, 0.08, 1.6);
          ctx.audio.chime(1318.5, 0.06, 1.6, 0.07);
          _v.set(p.x, 0.6, p.z);
          ctx.sparkles.burst(_v, 18, 3, 2, 0.7, 0.12, 0.7, 0.92, 1, 1);
          if (!this.allDone && ctx.progress.arches.every(Boolean)) {
            this.allDone = true;
            ctx.hud.toast('氷のアーチ回廊を制覇した!  エッジチャージ満タン');
            p.charge = 1;
          }
        } else {
          // bonk: back to the side we came from
          p.x = this.px;
          p.z = this.pz;
          const side = Math.sign((p.x - a.x) * a.nx + (p.z - a.z) * a.nz) || 1;
          const vn = p.vx * a.nx + p.vz * a.nz;
          p.vx -= a.nx * vn * 1.4;
          p.vz -= a.nz * vn * 1.4;
          p.knock(a.nx * side, a.nz * side, 3.5, ctx, 'arch');
          ctx.hud.toast('アーチに頭をぶつけた!  C 長押しで体を反らせて低くくぐれ');
        }
      }
      const d = Math.hypot(p.x - a.x, p.z - a.z);
      if (d < 7 && !p.low) ctx.hud.hint('低い氷のアーチ — C 長押しのイナバウアーでくぐれ (共鳴ボーナス)');
    }
    this.px = p.x;
    this.pz = p.z;
  }
}
