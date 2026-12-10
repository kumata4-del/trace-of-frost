import {
  BoxGeometry, Color, ConeGeometry, CylinderGeometry, Group, Mesh, MeshToonMaterial, Object3D, Sprite, Vector3,
} from 'three';
import { GOALS, WORLD } from '../core/config';
import type { Ctx } from '../core/context';
import { clamp, mulberry32 } from '../core/utils';
import type { Ice } from '../world/ice';
import { bake, makeGlow, PAL, shadowed, toon } from '../render/materials';
import { getToonGradient } from '../render/textures';

interface Windmill {
  root: Group;
  hub: Group;
  coats: Object3D[];
  icicles: Group;
  windows: MeshToonMaterial;
  glow: Sprite;
  x: number;
  z: number;
  wind: number;
  angle: number;
  lit: boolean;
  litT: number;
}

const _v = new Vector3();
const MILL_LIGHT_COL = new Color('#ff9e48');

function box(w: number, h: number, d: number, m: MeshToonMaterial, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): Mesh {
  const b = new Mesh(new BoxGeometry(w, h, d), m);
  b.position.set(x, y, z);
  b.rotation.set(rx, ry, rz);
  return b;
}

/** Frozen timber-framed windmill house (prop sheet). Spin next to it to thaw the sails. */
export class Windmills {
  readonly list: Windmill[] = [];

  constructor(ctx: Ctx) {
    const stone = toon('#8d8780', { paint: 0.9 });
    const stone2 = toon('#a69c90', { paint: 0.9 });
    const plaster = toon('#d9c8a4', { paint: 0.7 });
    const wood = toon('#7a5638', { paint: 0.9 });
    const woodDark = toon('#553926', { paint: 0.8 });
    const snow = toon(PAL.snow, { paint: 0.6 });
    const iceMat = toon('#d7ecf5', { emissive: '#7fa6b8', emissiveIntensity: 0.25 });
    const sailIce = toon('#cfe9f4', { emissive: '#6f9fb4', emissiveIntensity: 0.3 }).clone();
    sailIce.transparent = true;
    sailIce.opacity = 0.62;
    const sail = toon('#cdbb98', { paint: 0.6 });

    WORLD.windmills.forEach((pos, wi) => {
      const rnd = mulberry32(100 + wi);
      const windows = new MeshToonMaterial({ color: '#5a4636', gradientMap: getToonGradient(), emissive: new Color('#ff9a3a'), emissiveIntensity: 0.45 });
      const house = new Group();
      // foundation & steps
      house.add(box(2.7, 0.7, 2.3, stone, 0, 0.35, 0));
      for (let i = 0; i < 10; i++) {
        house.add(box(0.5 + rnd() * 0.3, 0.26, 0.08, rnd() < 0.5 ? stone2 : stone, -1.1 + (i % 5) * 0.55, 0.2 + Math.floor(i / 5) * 0.3, 1.16));
      }
      house.add(box(0.9, 0.14, 0.4, stone2, 0, 0.07, 1.4));
      house.add(box(0.9, 0.14, 0.3, stone2, 0, 0.21, 1.3));
      // timber-framed walls
      house.add(box(2.3, 1.8, 1.95, plaster, 0, 1.6, 0));
      for (const x of [-1.13, 0, 1.13]) for (const z of [-0.96, 0.96]) house.add(box(0.12, 1.85, 0.08, woodDark, x, 1.6, z));
      for (const y of [0.74, 1.6, 2.48]) for (const z of [-0.98, 0.98]) house.add(box(2.36, 0.1, 0.06, woodDark, 0, y, z));
      for (const s of [1, -1]) {
        house.add(box(0.08, 1.85, 0.08, woodDark, 1.16 * s, 1.6, 0));
        house.add(box(0.06, 1.2, 0.06, woodDark, 0.56 * s, 1.18, 0.99, 0, 0, s * 0.5));
      }
      // gable prism + roof planes with snow
      const gable = new Mesh(new CylinderGeometry(1.33, 1.33, 1.95, 3), plaster);
      gable.rotation.set(Math.PI / 2, 0, Math.PI / 2);
      gable.position.set(0, 3.0, 0);
      gable.scale.set(1, 1, 0.66);
      house.add(gable);
      for (const s of [1, -1]) {
        house.add(box(1.75, 0.12, 2.5, woodDark, 0.72 * s, 3.08, 0, 0, 0, -s * 0.66));
        house.add(box(1.7, 0.22, 2.45, snow, 0.75 * s, 3.2, 0, 0, 0, -s * 0.66));
      }
      house.add(box(0.3, 0.25, 2.5, snow, 0, 3.72, 0));
      // door & windows
      house.add(box(0.62, 1.0, 0.06, woodDark, 0, 1.0, 1.0));
      house.add(box(0.06, 0.06, 0.08, toon('#2a2a2a'), 0.2, 1.0, 1.04));
      for (const x of [-0.72, 0.72]) {
        house.add(box(0.44, 0.44, 0.05, windows, x, 1.95, 0.99));
        house.add(box(0.5, 0.06, 0.08, woodDark, x, 1.72, 1.0));
      }
      house.add(box(0.34, 0.4, 0.05, windows, 0, 2.95, 0.99));
      // lean-to shed
      house.add(box(0.9, 1.1, 1.5, wood, 1.6, 0.55, -0.1));
      house.add(box(1.1, 0.08, 1.7, woodDark, 1.62, 1.15, -0.1, 0, 0, -0.4));
      house.add(box(1.05, 0.14, 1.65, snow, 1.64, 1.24, -0.1, 0, 0, -0.4));
      // icicles on the eaves (thaw away when lit)
      const icicleSet = new Group();
      for (let i = 0; i < 16; i++) {
        const s = i % 2 ? 1 : -1;
        const z = -1.1 + Math.floor(i / 2) * 0.31;
        const ic = new Mesh(new ConeGeometry(0.06, 0.3 + rnd() * 0.35, 4), iceMat);
        ic.rotation.x = Math.PI;
        ic.position.set(1.42 * s, 2.45, z);
        icicleSet.add(ic);
      }
      for (let i = 0; i < 6; i++) {
        const ic = new Mesh(new ConeGeometry(0.05, 0.25 + rnd() * 0.3, 4), iceMat);
        ic.rotation.x = Math.PI;
        ic.position.set(1.4 + (i % 3) * 0.12, 0.98, -0.8 + i * 0.25);
        icicleSet.add(ic);
      }
      const icicles = bake(icicleSet); // one mesh: they all thaw together
      icicles.userData.keep = true;
      house.add(icicles);
      // sails on the front gable
      const hub = new Group();
      hub.userData.keep = true;
      hub.position.set(0, 2.95, 1.25);
      const sails = new Group();
      const axle = new Mesh(new CylinderGeometry(0.14, 0.14, 0.4, 6), woodDark);
      axle.rotation.x = Math.PI / 2;
      sails.add(axle);
      const coats: Object3D[] = [];
      const wrap = new Group(); // the frozen crust of all four sails: it melts as one
      for (let i = 0; i < 4; i++) {
        const arm = new Group();
        arm.rotation.z = (i * Math.PI) / 2 + Math.PI / 4;
        arm.add(box(0.1, 2.5, 0.06, woodDark, 0, 1.25, 0));
        // open lattice sail frame (prop sheet)
        arm.add(box(0.04, 1.9, 0.05, wood, 0.5, 1.45, 0.01));
        for (let k = 0; k < 7; k++) arm.add(box(0.54, 0.035, 0.045, wood, 0.25, 0.55 + k * 0.3, 0.01));
        arm.add(box(0.025, 1.9, 0.04, wood, 0.25, 1.45, 0.012));
        arm.add(box(0.2, 1.5, 0.012, sail, 0.37, 1.6, -0.012));
        sails.add(arm);
        // frozen crust + icicles hanging straight down off the lattice (melt when lit)
        const crust = new Group();
        crust.rotation.z = arm.rotation.z;
        crust.add(box(0.6, 2.0, 0.08, sailIce, 0.25, 1.45, 0.04));
        for (let k = 0; k < 6; k++) {
          const ic = new Mesh(new ConeGeometry(0.035, 0.18 + rnd() * 0.22, 4), iceMat);
          ic.position.set(0.05 + rnd() * 0.45, 0.5 + rnd() * 1.9, 0.05);
          ic.rotation.z = Math.PI - arm.rotation.z;
          crust.add(ic);
        }
        wrap.add(crust);
      }
      const coat = bake(wrap);
      hub.add(coat);
      coats.push(coat);
      const sailsBaked = bake(sails);
      for (const c of [...sailsBaked.children]) hub.add(c);
      house.add(hub);
      const root = bake(house);
      root.position.set(pos.x, 0, pos.z);
      root.rotation.y = Math.atan2(-pos.x, -pos.z); // face the lake centre
      const glow = makeGlow('#ffc070', 5, 0);
      glow.position.set(0, 2.1, 1.3);
      root.add(glow);
      shadowed(root);
      ctx.scene.add(root);
      ctx.mirror.add(root);
      ctx.colliders.push({ x: pos.x, z: pos.z, r: 1.9 });
      this.list.push({ root, hub, coats, icicles, windows, glow, x: pos.x, z: pos.z, wind: 0, angle: 0, lit: false, litT: 0 });
    });
  }

  get litCount(): number {
    return this.list.filter((w) => w.lit).length;
  }

  addShadows(ice: Ice): void {
    for (const w of this.list) ice.addShadow(w.x, w.z, 3.0, 0.5);
  }

  applyLights(ice: Ice, time: number): void {
    for (let i = 0; i < this.list.length; i++) {
      const w = this.list[i];
      const flick = 1 + Math.sin(time * 9 + i) * 0.05 + Math.sin(time * 23 + i * 3) * 0.04;
      ice.setLight(2 + i, w.x, w.z, (w.lit ? 0.25 + Math.min(1, w.litT) * 0.75 : 0.12) * flick, w.lit ? 10 : 5, MILL_LIGHT_COL);
    }
  }

  update(dt: number, ctx: Ctx): void {
    const p = ctx.player;
    const wind = p.wind;
    for (let i = 0; i < this.list.length; i++) {
      const w = this.list[i];
      const d = Math.hypot(p.x - w.x, p.z - w.z);
      if (!w.lit) {
        if (wind.strength > 0 && d < wind.radius + 3) {
          w.wind += wind.strength * clamp(1.3 - d / (wind.radius + 3), 0.25, 1) * 0.85 * dt;
          if (Math.random() < dt * 25 * wind.strength) {
            const a = w.angle + Math.random() * 6.28;
            _v.set(w.x + Math.cos(a) * 1.5, 3 + Math.sin(a) * 1.5, w.z);
            ctx.shavings.emit(_v.x, _v.y, _v.z, (Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3, 1, 0.1, 0.85, 0.93, 1, 1, 6, 0.5);
          }
        } else w.wind = Math.max(0, w.wind - 0.12 * dt);
        if (d < 9 && p.state !== 'spin') ctx.hud.hint('凍った風車 — すぐそばで E 長押しの高速スピン、風で羽を回せ');
        if (d < 11 && p.state === 'spin') ctx.hud.meter('風', w.wind);
        if (w.wind >= 1) this.light(w, i, ctx);
      } else {
        w.litT += dt;
      }
      const omega = w.lit ? 1.6 : w.wind * 6;
      w.angle += omega * dt;
      w.hub.rotation.z = w.angle;
      const k = w.lit ? Math.min(1, w.litT) : 0;
      const flick = 0.9 + Math.sin(ctx.time * 7 + i) * 0.06 + Math.sin(ctx.time * 19 + i) * 0.04;
      w.glow.material.opacity = k * 0.8 * flick;
      w.windows.emissiveIntensity = (0.45 + k * 1.5) * flick;
    }
  }

  private light(w: Windmill, i: number, ctx: Ctx): void {
    w.lit = true;
    w.litT = 0;
    for (const c of w.coats) c.visible = false;
    w.icicles.visible = false;
    w.windows.color.set('#ffd08a');
    ctx.progress.windmills[i] = true;
    ctx.audio.windmillLit();
    const n = this.litCount;
    ctx.hitstop(0.45);
    ctx.hud.trick('風車に灯がともった', n >= GOALS.windmills ? `${n} / ${GOALS.windmills} — すべての風車が回りはじめた` : `${n} / ${GOALS.windmills} — 光が星のオーブへ走る`);
    for (let k = 0; k < 40; k++) {
      const a = Math.random() * 6.28;
      ctx.shavings.emit(w.x + Math.cos(a) * 1.5, 3 + Math.random() * 2, w.z + Math.sin(a) * 1.5, Math.cos(a) * 4, 2 + Math.random() * 3, Math.sin(a) * 4, 1.4, 0.16, 0.85, 0.94, 1, 1, 9, 0.6);
    }
    _v.set(w.x, 2.5, w.z);
    ctx.sparkles.burst(_v, 30, 3, 2, 1.2, 0.18, 1, 0.75, 0.4, 0.5);
    ctx.events.emit('clear', { kind: 'mill', x: w.x, z: w.z });
  }
}
