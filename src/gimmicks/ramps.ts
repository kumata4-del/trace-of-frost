import { BoxGeometry, Color, Group, Mesh, MeshToonMaterial } from 'three';
import { OUTER } from '../core/config';
import type { Ctx } from '../core/context';
import { bake, makeGlow, PAL, shadowed, toon } from '../render/materials';
import { getToonGradient } from '../render/textures';
import type { Ice } from '../world/ice';

const L = 5.5;
const W = 3.6;
const H = 1.05;

interface Ramp { sx: number; sz: number; dx: number; dz: number; prevU: number }

/** Ice kickers in the hidden ring corridor (face the tailwind, which runs clockwise seen from above). */
export class Ramps {
  private list: Ramp[] = [];

  constructor(ctx: Ctx) {
    const iceM = new MeshToonMaterial({ color: '#bfe3f0', gradientMap: getToonGradient(), transparent: true, opacity: 0.9, emissive: new Color('#4c7c90'), emissiveIntensity: 0.4 });
    const snow = toon(PAL.snow);
    const lip = toon('#ffe7b0', { emissive: '#ffb84d', emissiveIntensity: 1.2 });
    for (const a of OUTER.ramps) {
      const dx = -Math.sin(a), dz = Math.cos(a);
      const cx = Math.cos(a) * OUTER.ringR, cz = Math.sin(a) * OUTER.ringR;
      const sx = cx - dx * L * 0.5, sz = cz - dz * L * 0.5;
      const g = new Group();
      const wedge = new BoxGeometry(W, H, L, 1, 1, 1);
      wedge.translate(0, H / 2, L / 2);
      const pos = wedge.attributes.position;
      for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0.01) pos.setY(i, Math.max(0.02, (H * pos.getZ(i)) / L));
      wedge.computeVertexNormals();
      g.add(new Mesh(wedge, iceM));
      for (const s of [1, -1]) {
        const side = new Mesh(new BoxGeometry(0.35, 0.3, L), snow);
        side.position.set((W / 2 + 0.1) * s, 0.15, L / 2);
        g.add(side);
      }
      const edge = new Mesh(new BoxGeometry(W, 0.06, 0.12), lip);
      edge.position.set(0, H + 0.02, L - 0.06);
      g.add(edge);
      const baked = bake(g);
      baked.position.set(sx, 0, sz);
      baked.rotation.y = Math.atan2(dx, dz);
      const glow = makeGlow('#ffc070', 3, 0.5);
      glow.position.set(0, H + 0.3, L);
      baked.add(glow);
      ctx.scene.add(shadowed(baked));
      ctx.mirror.add(baked, false);
      this.list.push({ sx, sz, dx, dz, prevU: -1 });
    }
  }

  addShadows(ice: Ice, px: number, pz: number): void {
    for (const r of this.list) {
      if (Math.hypot(px - r.sx, pz - r.sz) < 40) ice.addShadow(r.sx + r.dx * L * 0.6, r.sz + r.dz * L * 0.6, 2.4, 0.3);
    }
  }

  update(ctx: Ctx): void {
    if (!ctx.expanded) return;
    const p = ctx.player;
    for (const r of this.list) {
      const rx = p.x - r.sx, rz = p.z - r.sz;
      const u = rx * r.dx + rz * r.dz;
      const v = rx * -r.dz + rz * r.dx;
      const inside = u >= 0 && u <= L && Math.abs(v) < W / 2;
      const grounded = p.state === 'skate' || p.state === 'stumble';
      if (grounded && inside) {
        p.y = (H * u) / L;
        p.model.root.position.y = p.y;
      }
      if (grounded && r.prevU >= 0 && r.prevU < L && u >= L && Math.abs(v) < W / 2) {
        const vd = p.vx * r.dx + p.vz * r.dz;
        if (vd > 1) {
          p.state = 'skate';
          p.takeoff(ctx, Math.max(0, vd * 0.32), H);
          ctx.audio.rampWhoosh();
        }
      }
      r.prevU = Math.abs(v) < W / 2 + 1 ? u : -1;
    }
  }
}
