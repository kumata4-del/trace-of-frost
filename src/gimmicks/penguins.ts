import {
  BoxGeometry, ConeGeometry, Group, Mesh, MeshToonMaterial, SphereGeometry, TorusGeometry, Vector3,
} from 'three';
import { WORLD } from '../core/config';
import type { Ctx } from '../core/context';
import { clamp, damp, dampAngle, mulberry32, TAU, wrapAngle } from '../core/utils';
import { areaRadius } from '../world/area';
import type { Ice } from '../world/ice';
import { bake, shadowed, toon } from '../render/materials';
import { getToonGradient, makeStripeTexture } from '../render/textures';

type PState = 'idle' | 'alert' | 'charge' | 'recover';

interface Penguin {
  root: Group;
  body: Group;
  flippers: Group[];
  feet: Mesh[];
  scarf: Group[];
  x: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  state: PState;
  t: number;
  tx: number;
  tz: number;
  pause: number;
  cooldown: number;
  dir: number;
  minD: number;
  resolved: boolean;
  spread: number;
  walkPhase: number;
}

const _v = new Vector3();
let stripeMat: MeshToonMaterial | null = null;

function buildPenguin(): Pick<Penguin, 'root' | 'body' | 'flippers' | 'feet' | 'scarf'> {
  const black = toon('#2c3242', { paint: 0.35 });
  const white = toon('#f6f2e9', { paint: 0.35 });
  const orange = toon('#ee8a26');
  const eyeWhite = toon('#ffffff');
  const pupilM = toon('#15161c');
  stripeMat ??= new MeshToonMaterial({ map: makeStripeTexture(), gradientMap: getToonGradient() });
  const root = new Group();
  const body = new Group();
  root.add(body);
  const shell = new Group();
  // chubby egg-shaped body: dark back, big white belly wrapping round the sides
  const torso = new Mesh(new SphereGeometry(0.5, 16, 12), black);
  torso.scale.set(0.8, 1.0, 0.76);
  torso.position.y = 0.52;
  shell.add(torso);
  const belly = new Mesh(new SphereGeometry(0.5, 16, 12), white);
  belly.scale.set(0.74, 0.88, 0.66);
  belly.position.set(0, 0.47, 0.13);
  shell.add(belly);
  const head = new Mesh(new SphereGeometry(0.27, 14, 10), black);
  head.position.set(0, 1.03, 0.03);
  shell.add(head);
  // white face mask + cheeks
  const face = new Mesh(new SphereGeometry(0.22, 12, 9), white);
  face.scale.set(0.95, 0.72, 0.6);
  face.position.set(0, 0.95, 0.2);
  shell.add(face);
  for (const s of [1, -1]) {
    const eye = new Mesh(new SphereGeometry(0.055, 8, 6), eyeWhite);
    eye.scale.set(1, 1.15, 0.6);
    eye.position.set(0.09 * s, 1.07, 0.22);
    shell.add(eye);
    const pupil = new Mesh(new SphereGeometry(0.033, 8, 6), pupilM);
    pupil.position.set(0.085 * s, 1.065, 0.255);
    shell.add(pupil);
    const glint = new Mesh(new SphereGeometry(0.01, 4, 3), eyeWhite);
    glint.position.set(0.078 * s + 0.01, 1.08, 0.285);
    shell.add(glint);
    // determined brows
    const brow = new Mesh(new BoxGeometry(0.1, 0.026, 0.03), black);
    brow.position.set(0.09 * s, 1.15, 0.245);
    brow.rotation.z = -s * 0.42;
    shell.add(brow);
    const blush = new Mesh(new SphereGeometry(0.035, 6, 4), toon('#f2a29c'));
    blush.scale.set(1, 0.6, 0.4);
    blush.position.set(0.14 * s, 0.98, 0.2);
    shell.add(blush);
  }
  // open, squawking beak
  const beakTop = new Mesh(new ConeGeometry(0.065, 0.2, 6), orange);
  beakTop.rotation.x = Math.PI / 2 - 0.15;
  beakTop.position.set(0, 1.01, 0.33);
  shell.add(beakTop);
  const beakLow = new Mesh(new ConeGeometry(0.05, 0.15, 6), toon('#d9691c'));
  beakLow.rotation.x = Math.PI / 2 + 0.35;
  beakLow.position.set(0, 0.96, 0.31);
  shell.add(beakLow);
  const tail = new Mesh(new ConeGeometry(0.11, 0.22, 5), black);
  tail.rotation.x = -2.1;
  tail.position.set(0, 0.16, -0.34);
  shell.add(tail);
  // striped scarf wrapped twice
  const wrap = new Mesh(new TorusGeometry(0.27, 0.085, 8, 20), stripeMat);
  wrap.rotation.x = Math.PI / 2;
  wrap.position.y = 0.84;
  shell.add(wrap);
  const knot = new Mesh(new SphereGeometry(0.085, 8, 6), stripeMat);
  knot.position.set(0.16, 0.82, -0.24);
  shell.add(knot);
  for (const c of [...bake(shell).children]) body.add(c);

  // flippers: dark on top, white underside, held wide while charging
  const flippers: Group[] = [];
  for (const s of [1, -1]) {
    const f = new Group();
    f.position.set(0.36 * s, 0.78, 0);
    const outer = new SphereGeometry(1, 10, 8);
    outer.translate(0, -1, 0);
    const fl = new Group();
    const m = new Mesh(outer, black);
    m.scale.set(0.06, 0.3, 0.15);
    fl.add(m);
    const under = new Mesh(outer, white);
    under.scale.set(0.045, 0.27, 0.12);
    under.position.set(-0.018 * s, -0.01, 0.005);
    fl.add(under);
    for (const c of [...bake(fl).children]) f.add(c);
    outer.dispose();
    body.add(f);
    flippers.push(f);
  }
  const feet: Mesh[] = [];
  for (const s of [1, -1]) {
    const ft = new Mesh(new SphereGeometry(0.11, 8, 5), orange);
    ft.scale.set(1.0, 0.35, 1.55);
    ft.position.set(0.14 * s, 0.035, 0.13);
    root.add(ft);
    feet.push(ft);
  }
  // scarf tail streaming behind (three segments, fringed)
  const scarf: Group[] = [];
  let parent: Group = body;
  for (let i = 0; i < 3; i++) {
    const seg = new Group();
    if (i === 0) seg.position.set(0.17, 0.8, -0.28);
    else seg.position.y = -0.17;
    const g = new BoxGeometry(0.13, 0.18, 0.02);
    g.translate(0, -0.085, 0);
    const piece = new Group();
    piece.add(new Mesh(g, stripeMat));
    if (i === 2) {
      for (let k = 0; k < 5; k++) {
        const fr = new Mesh(new BoxGeometry(0.012, 0.06, 0.01), toon('#6a4a36'));
        fr.position.set(-0.05 + k * 0.025, -0.2, 0);
        piece.add(fr);
      }
    }
    for (const c of [...bake(piece).children]) seg.add(c);
    parent.add(seg);
    parent = seg;
    scarf.push(seg);
  }
  return { root, body, flippers, feet, scarf };
}

/**
 * A colony of scarf-wearing penguins. When the skater comes close they
 * flap, squawk and charge with flippers spread wide. Dodging one at the
 * last moment with an edge turn (Shift) feeds the orb's resonance.
 */
export class Penguins {
  private list: Penguin[] = [];
  private rnd = mulberry32(88);

  constructor(ctx: Ctx, count = 5) {
    const H = WORLD.penguinHome;
    for (let i = 0; i < count; i++) {
      const parts = buildPenguin();
      const a = (i / count) * TAU, r = 3 + this.rnd() * 5;
      const g: Penguin = {
        ...parts,
        x: H.x + Math.cos(a) * r, z: H.z + Math.sin(a) * r, yaw: this.rnd() * TAU, vx: 0, vz: 0,
        state: 'idle', t: 0, tx: H.x, tz: H.z, pause: this.rnd() * 2, cooldown: 2 + i, dir: 0, minD: 99,
        resolved: false, spread: 0, walkPhase: this.rnd() * 10,
      };
      g.root.scale.setScalar(0.95);
      ctx.scene.add(shadowed(g.root));
      ctx.mirror.add(g.root);
      this.list.push(g);
    }
  }

  addShadows(ice: Ice): void {
    for (const g of this.list) ice.addShadow(g.x, g.z, 0.75, 0.45);
  }

  update(dt: number, ctx: Ctx): void {
    const p = ctx.player;
    const H = WORLD.penguinHome;
    let charging = 0;
    for (const g of this.list) if (g.state === 'charge' || g.state === 'alert') charging++;

    for (const g of this.list) {
      g.t += dt;
      g.cooldown -= dt;
      const dxp = p.x - g.x, dzp = p.z - g.z;
      const dp = Math.hypot(dxp, dzp);
      let targetSpeed = 0;
      let targetYaw = g.yaw;
      let spread = 0;

      switch (g.state) {
        case 'idle': {
          if (dp < 13 && g.cooldown <= 0 && charging < 2 && p.state !== 'stumble') {
            g.state = 'alert';
            g.t = 0;
            charging++;
            ctx.audio.squawk();
            break;
          }
          g.pause -= dt;
          const dtx = g.tx - g.x, dtz = g.tz - g.z;
          if (g.pause <= 0) {
            if (Math.hypot(dtx, dtz) < 0.5) {
              g.pause = 1 + this.rnd() * 3;
              const a = this.rnd() * TAU, r = this.rnd() * 9;
              g.tx = H.x + Math.cos(a) * r;
              g.tz = H.z + Math.sin(a) * r;
            } else {
              targetYaw = Math.atan2(dtx, dtz);
              targetSpeed = 0.9;
            }
          } else spread = Math.sin(g.t * 2) > 0.7 ? 0.4 : 0; // little flaps
          break;
        }
        case 'alert': {
          targetYaw = Math.atan2(dxp, dzp);
          spread = 0.7 + Math.sin(g.t * 24) * 0.2;
          if (g.t > 0.7) {
            g.state = 'charge';
            g.t = 0;
            g.minD = 99;
            g.resolved = false;
            const px = p.x + p.vx * 0.35, pz = p.z + p.vz * 0.35;
            g.dir = Math.atan2(px - g.x, pz - g.z);
            g.yaw = g.dir;
            ctx.audio.squawk(true);
          }
          break;
        }
        case 'charge': {
          const want = Math.atan2(dxp, dzp);
          g.dir += clamp(wrapAngle(want - g.dir), -0.9 * dt, 0.9 * dt);
          targetYaw = g.dir;
          targetSpeed = 10;
          spread = 1;
          g.minD = Math.min(g.minD, dp);
          if (!g.resolved) {
            const lowEnough = p.y < 0.8;
            if (dp < 1.05 && lowEnough && p.invuln <= 0) {
              g.resolved = true;
              p.knock(Math.sin(g.dir), Math.cos(g.dir), 7.5, ctx, 'penguin');
              ctx.hud.toast('迷いペンギンの体当たり!  Shift+左右 のエッジターンで寸前にかわそう');
              g.state = 'recover';
              g.t = 0;
              ctx.audio.squawk();
            } else {
              const ahead = dxp * Math.sin(g.dir) + dzp * Math.cos(g.dir);
              if (ahead < -0.4 && g.minD < 2.8) {
                g.resolved = true;
                const recentEdge = ctx.time - p.lastEdgeTurn < 0.7;
                if (p.y > 0.6 || p.state === 'air') {
                  ctx.hud.trick('ジャンプ回避', '迷いペンギンを飛び越えた  +0.50', 0.5);
                  ctx.addResonance(0.5, 'dodge');
                  p.charge = Math.min(1, p.charge + 0.3);
                } else if (recentEdge) {
                  ctx.progress.penguinsDodged++;
                  ctx.progress.record.dodges++;
                  const pts = 1.5 + (g.minD < 1.6 ? 0.5 : 0);
                  p.kick(5.5);
                  p.charge = Math.min(1, p.charge + 0.5);
                  ctx.hud.trick('ニアミス・エッジ!', `迷いペンギンを寸前回避 — 共鳴 +${pts.toFixed(2)}`, pts);
                  ctx.addResonance(pts, 'dodge');
                  ctx.audio.boost(2);
                  _v.set(p.x, 0.3, p.z);
                  ctx.sparkles.burst(_v, 24, 4, 2, 0.6, 0.14, 1, 0.8, 0.4, 1);
                } else {
                  ctx.hud.toast('かわした!  エッジターン (Shift+左右) 中にかわすと共鳴ボーナス');
                }
              }
            }
          }
          if (g.t > 1.5) {
            g.state = 'recover';
            g.t = 0;
          }
          break;
        }
        case 'recover': {
          spread = Math.max(0, 0.8 - g.t) * (0.5 + 0.5 * Math.sin(g.t * 20));
          targetSpeed = 0;
          if (g.t > 2.2) {
            g.state = 'idle';
            g.cooldown = 3.5 + this.rnd() * 2;
            g.tx = H.x + (this.rnd() - 0.5) * 8;
            g.tz = H.z + (this.rnd() - 0.5) * 8;
          }
          break;
        }
      }

      // locomotion
      g.yaw = dampAngle(g.yaw, targetYaw, g.state === 'charge' ? 14 : 5, dt);
      const sp = Math.hypot(g.vx, g.vz);
      const nsp = damp(sp, targetSpeed, g.state === 'charge' ? 3.5 : 2.5, dt);
      const moveYaw = g.state === 'charge' ? g.dir : g.yaw;
      g.vx = Math.sin(moveYaw) * nsp;
      g.vz = Math.cos(moveYaw) * nsp;
      g.x += g.vx * dt;
      g.z += g.vz * dt;
      for (const o of this.list) {
        if (o === g) continue;
        const dx = g.x - o.x, dz = g.z - o.z;
        const d = Math.hypot(dx, dz);
        if (d < 1.2 && d > 1e-4) {
          g.x += (dx / d) * (1.2 - d) * 0.5;
          g.z += (dz / d) * (1.2 - d) * 0.5;
        }
      }
      const r = Math.hypot(g.x, g.z);
      const lim = areaRadius(ctx.expanded) - 1;
      if (r > lim) {
        g.x *= lim / r;
        g.z *= lim / r;
      }
      for (const c of ctx.colliders) {
        const dx = g.x - c.x, dz = g.z - c.z;
        const d = Math.hypot(dx, dz);
        if (d < c.r + 0.5 && d > 1e-4) {
          g.x = c.x + (dx / d) * (c.r + 0.5);
          g.z = c.z + (dz / d) * (c.r + 0.5);
        }
      }

      // animation: waddle, flippers, scarf
      g.spread = damp(g.spread, spread, 10, dt);
      g.walkPhase += dt * (3 + nsp * 2.6);
      const moving = Math.min(1, nsp);
      g.root.position.set(g.x, 0, g.z);
      g.root.rotation.y = g.yaw;
      g.body.rotation.z = Math.sin(g.walkPhase) * 0.16 * moving;
      g.body.rotation.x = g.state === 'charge' ? 0.32 : 0.04 * moving;
      g.body.position.y = Math.abs(Math.sin(g.walkPhase)) * 0.06 * moving;
      for (let i = 0; i < g.feet.length; i++) {
        const f = g.feet[i];
        const ph = g.walkPhase + (i ? Math.PI : 0);
        f.position.y = 0.03 + Math.max(0, Math.sin(ph)) * 0.08 * moving;
        f.position.z = 0.12 + Math.cos(ph) * 0.1 * moving;
      }
      const flap = g.spread > 0.3 ? Math.sin(g.t * 22) * 0.35 * g.spread : 0;
      for (let i = 0; i < g.flippers.length; i++) {
        const f = g.flippers[i];
        const s = i === 0 ? 1 : -1;
        f.rotation.z = s * (0.15 + g.spread * 1.25 + flap);
        f.rotation.x = -0.2 * g.spread;
      }
      const wind = clamp(nsp / 9, 0, 1);
      for (let i = 0; i < g.scarf.length; i++) {
        g.scarf[i].rotation.x = (i === 0 ? 0.2 + wind * 1.1 : 0.1) + Math.sin(ctx.time * 14 + i + g.walkPhase * 0.2) * (0.1 + 0.25 * wind);
      }
    }
  }
}
