import {
  AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, Mesh, ShaderMaterial, Vector3,
} from 'three';
import { GOALS, WORLD } from '../core/config';
import type { Ctx } from '../core/context';
import { type P2, pointInPolygon, segIntersect } from '../core/utils';

interface Ribbon { mesh: Mesh; mat: ShaderMaterial; t: number; life: number }

const SPACING = 0.7;
const MAX_PTS = 280;
const _v = new Vector3();

/**
 * Compulsory figures: keeps the recent skating path and detects the moment
 * it closes on itself (segment intersection). A closed loop around the
 * sealed orb triggers the ritual circle.
 */
export class Compulsory {
  private pts: P2[] = [];
  private ribbons: Ribbon[] = [];
  private orbSealed: () => boolean;
  private orbReady: () => boolean;
  private orbMissing: () => string;
  private orbRepel: () => void;

  constructor(private ctx: Ctx, orb: { sealed: boolean; ready: boolean; repel(ctx: Ctx): void }) {
    this.orbSealed = () => orb.sealed;
    this.orbReady = () => orb.ready;
    this.orbRepel = () => orb.repel(ctx);
    this.orbMissing = () => {
      const pr = ctx.progress;
      const mills = pr.windmills.filter(Boolean).length;
      return `星のかけら ${pr.stars}/${GOALS.stars}・風車 ${mills}/${GOALS.windmills}`;
    };
    // a real fall breaks the figure; the orb's light blades only shove and slow her
    ctx.events.on('hit', (e) => {
      if (e.reason !== 'wave') this.pts.length = 0;
    });
  }

  update(dt: number): void {
    const ctx = this.ctx;
    const p = ctx.player;
    // ribbons
    for (let i = this.ribbons.length - 1; i >= 0; i--) {
      const r = this.ribbons[i];
      r.t += dt;
      const k = r.t / r.life;
      r.mat.uniforms.uTime.value = ctx.time;
      r.mat.uniforms.uA.value = Math.min(1, r.t * 4) * (k < 0.6 ? 1 : Math.max(0, 1 - (k - 0.6) / 0.4));
      if (r.t >= r.life) {
        ctx.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        r.mat.dispose();
        this.ribbons.splice(i, 1);
      }
    }

    if (p.state === 'spin') return;
    const last = this.pts[this.pts.length - 1];
    if (!last) {
      this.pts.push({ x: p.x, z: p.z });
      return;
    }
    if (Math.hypot(p.x - last.x, p.z - last.z) < SPACING) return;
    const cur = { x: p.x, z: p.z };
    // test the new segment against older ones (skip the adjacent few)
    const n = this.pts.length;
    for (let i = n - 4; i >= 0; i--) {
      const a = this.pts[i], b = this.pts[i + 1];
      const t = segIntersect(last.x, last.z, cur.x, cur.z, a.x, a.z, b.x, b.z);
      if (t >= 0) {
        const ix = last.x + (cur.x - last.x) * t, iz = last.z + (cur.z - last.z) * t;
        const loop: P2[] = [{ x: ix, z: iz }, ...this.pts.slice(i + 1), { x: ix, z: iz }];
        this.evaluate(loop);
        this.pts = [{ x: ix, z: iz }];
        break;
      }
    }
    this.pts.push(cur);
    if (this.pts.length > MAX_PTS) this.pts.splice(0, this.pts.length - MAX_PTS);
  }

  private evaluate(loop: P2[]): void {
    const ctx = this.ctx;
    let area = 0, per = 0, cx = 0, cz = 0;
    for (let i = 0; i < loop.length - 1; i++) {
      const a = loop[i], b = loop[i + 1];
      area += a.x * b.z - b.x * a.z;
      per += Math.hypot(b.x - a.x, b.z - a.z);
      cx += a.x;
      cz += a.z;
    }
    area = Math.abs(area) / 2;
    cx /= loop.length - 1;
    cz /= loop.length - 1;
    if (area < 6 || per < 8) return;
    let rad = 0;
    for (const q of loop) rad += Math.hypot(q.x - cx, q.z - cz);
    rad /= loop.length;
    const circ = Math.min(1, (4 * Math.PI * area) / (per * per));
    const pct = Math.round(circ * 100);
    ctx.events.emit('loop', { pts: loop, area, circularity: circ, cx, cz, radius: rad });
    ctx.progress.loops++;

    const { x: ox, z: oz } = WORLD.orb;
    const enclosesOrb = pointInPolygon(ox, oz, loop);
    if (enclosesOrb && this.orbSealed()) {
      if (!this.orbReady()) {
        // the seal still holds: the circle is pushed back
        this.ribbon(loop, '#8fb7c9', 2.2, 0.3);
        this.orbRepel();
        ctx.hud.toast(`封印に弾かれた — まだ固い (${this.orbMissing()})`);
        return;
      }
      if (circ >= 0.55 && rad >= 4) {
        this.ribbon(loop, '#ffd98a', 9, 0.5);
        ctx.events.emit('unseal', { x: ox, z: oz, radius: rad, loop });
        return;
      }
      this.ribbon(loop, '#8fb7c9', 2, 0.25);
      ctx.hud.toast(`図形が歪んでいる… もっと真円に近く (精度 ${pct}%)`);
      return;
    }
    if (circ >= 0.5 && area >= 15) {
      this.ribbon(loop, '#a8e6ff', 2.8, 0.32);
      ctx.hud.trick('コンパルソリー', `円 — 精度 ${pct}%`);
      ctx.audio.loopChime(circ);
      ctx.player.charge = Math.min(1, ctx.player.charge + 0.3 * circ);
      _v.set(ctx.player.x, 0.3, ctx.player.z);
      ctx.sparkles.burst(_v, 14, 2, 1.5, 0.6, 0.1, 0.7, 0.92, 1, 1);
    } else {
      this.ribbon(loop, '#7e9aa8', 1.5, 0.22);
    }
  }

  private ribbon(loop: P2[], color: string, life: number, width: number): void {
    const n = loop.length;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let s = 0;
    let total = 0;
    for (let i = 0; i < n - 1; i++) total += Math.hypot(loop[i + 1].x - loop[i].x, loop[i + 1].z - loop[i].z);
    for (let i = 0; i < n; i++) {
      const a = loop[(i - 1 + n) % n], b = loop[(i + 1) % n];
      let tx = b.x - a.x, tz = b.z - a.z;
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      const nx = -tz, nz = tx;
      if (i > 0) s += Math.hypot(loop[i].x - loop[i - 1].x, loop[i].z - loop[i - 1].z);
      pos.push(loop[i].x + nx * width, 0.04, loop[i].z + nz * width, loop[i].x - nx * width, 0.04, loop[i].z - nz * width);
      uv.push(s / total, 0, s / total, 1);
      if (i < n - 1) {
        const k = i * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const mat = new ShaderMaterial({
      uniforms: { uColor: { value: new Color(color) }, uA: { value: 0 }, uTime: { value: 0 }, uK: { value: Math.max(3, Math.round(total / 2.5)) } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uA, uTime, uK;
        varying vec2 vUv;
        void main() {
          float e = 1.0 - abs(vUv.y * 2.0 - 1.0);
          float flow = 0.55 + 0.45 * sin(vUv.x * 6.2831 * uK - uTime * 5.0);
          gl_FragColor = vec4(uColor * pow(e, 1.2) * flow * uA * 1.4, 1.0);
        }
      `,
    });
    const mesh = new Mesh(geo, mat);
    mesh.renderOrder = 12;
    mesh.frustumCulled = false;
    this.ctx.scene.add(mesh);
    this.ribbons.push({ mesh, mat, t: 0, life });
  }
}
