import { ExtrudeGeometry, Group, Mesh, Shape, Vector3 } from 'three';
import { GOALS } from '../core/config';
import type { Ctx } from '../core/context';
import { makeGlow, toon } from '../render/materials';

interface Star {
  group: Group;
  /** where it appeared (the light line to the orb starts here) */
  ox: number;
  oz: number;
  x: number;
  z: number;
  y: number;
  t: number;
  /** it has noticed the skater and is flying to her */
  chasing: boolean;
  chaseT: number;
  collected: boolean;
  collectT: number;
}

const _v = new Vector3();
const HOVER_Y = 1.25;
/** within this range a risen star drifts to the skater by itself */
const MAGNET_R = 15;

function starGeometry(): ExtrudeGeometry {
  const s = new Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    const r = i % 2 ? 0.2 : 0.46;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.closePath();
  const g = new ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.05, bevelSegments: 2 });
  g.translate(0, 0, -0.05);
  return g;
}

/**
 * Star shards: one hides in each fog cloud, one sleeps under each patch of
 * cracked ice. Once free they hover, and fly to the skater when she is near.
 * All five (GOALS.stars) are one half of what weakens the seal.
 */
export class ShardManager {
  private list: Star[] = [];
  private geo = starGeometry();
  private mat = toon('#fff4c8', { emissive: '#ffcf70', emissiveIntensity: 1.7 });

  spawn(ctx: Ctx, x: number, z: number, fromBelow: boolean): void {
    const group = new Group();
    group.add(new Mesh(this.geo, this.mat));
    group.add(makeGlow('#ffdf9a', 3.0, 0.95));
    const y = fromBelow ? -1.3 : HOVER_Y + 0.6;
    group.position.set(x, y, z);
    ctx.scene.add(group);
    this.list.push({ group, ox: x, oz: z, x, z, y, t: 0, chasing: false, chaseT: 0, collected: false, collectT: 0 });
  }

  /** Warm light pools of the free stars (written into the ice shader's light slots by the caller). */
  free(): { x: number; z: number; k: number }[] {
    return this.list.filter((s) => !s.collected && s.y > -0.4).map((s) => ({ x: s.x, z: s.z, k: Math.min(1, s.t) }));
  }

  update(dt: number, ctx: Ctx): void {
    const p = ctx.player;
    for (const s of this.list) {
      if (!s.group.parent) continue;
      s.t += dt;
      if (s.collected) {
        s.collectT += dt;
        const k = Math.min(1, s.collectT / 0.35);
        s.group.position.lerp(_v.set(p.x, p.y + 1.2, p.z), k);
        s.group.scale.setScalar(1 - k * 0.9);
        if (k >= 1) ctx.scene.remove(s.group);
        continue;
      }
      s.y += (HOVER_Y - s.y) * (1 - Math.exp(-2.6 * dt));
      const d = Math.hypot(p.x - s.x, p.z - s.z);
      // once risen, a nearby star notices the skater and flies to her — it keeps
      // chasing even if she glides on, and ends up faster than she can skate
      if (s.t > 0.9 && d < MAGNET_R) s.chasing = true;
      if (s.chasing && d > 0.01) {
        s.chaseT += dt;
        const sp = Math.min(d / dt, 7 + s.chaseT * 12);
        s.x += ((p.x - s.x) / d) * sp * dt;
        s.z += ((p.z - s.z) / d) * sp * dt;
      }
      s.group.position.set(s.x, s.y + Math.sin(s.t * 2) * 0.14, s.z);
      s.group.rotation.y += dt * 2.2;
      s.group.rotation.z = Math.sin(s.t * 1.3) * 0.25;
      if (Math.random() < dt * 9) {
        ctx.sparkles.emit(s.x + (Math.random() - 0.5) * 0.7, s.y + (Math.random() - 0.5) * 0.5, s.z + (Math.random() - 0.5) * 0.7, 0, 0.5, 0, 0.9, 0.09, 1, 0.88, 0.55, 1, -0.3, 0.5);
      }
      if (d < 1.4 && s.t > 0.9) {
        s.collected = true;
        const n = ++ctx.progress.stars;
        ctx.audio.collect();
        ctx.audio.chime(1318.5, 0.07, 1.4, 0.08);
        ctx.hitstop(0.25);
        ctx.hud.trick('星のかけら', n >= GOALS.stars ? `${n} / ${GOALS.stars} — すべて集まった` : `${n} / ${GOALS.stars} — 光が星のオーブへ走る`, 1);
        ctx.addResonance(1);
        _v.set(s.x, s.y, s.z);
        ctx.sparkles.burst(_v, 34, 3.5, 2.5, 0.9, 0.13, 1, 0.86, 0.5, 0);
        ctx.events.emit('clear', { kind: 'star', x: s.ox, z: s.oz });
        ctx.events.emit('progress', undefined);
      }
    }
  }
}
