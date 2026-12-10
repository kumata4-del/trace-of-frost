import {
  AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, Mesh, ShaderMaterial, Vector3,
} from 'three';
import { GOALS, WORLD } from '../core/config';
import type { Ctx } from '../core/context';
import { evaluateLoop, evaluateSealRitual, findSelfIntersection } from '../core/gameLogic';
import type { P2 } from '../core/utils';
import { keepProgram } from '../render/materials';

interface Ribbon { mesh: Mesh; mat: ShaderMaterial; t: number; life: number }

const SPACING = 0.7;
const MAX_PTS = 280;
const _v = new Vector3();

/** Additive light on the ice: deliberately not tone-mapped (see CLAUDE.md, lighting rules). */
function ribbonMaterial(color: string, waves: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color(color) }, uA: { value: 0 }, uTime: { value: 0 }, uK: { value: waves } },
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
}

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
    // ribbons come and go, each with a material of its own: keep their shader program built
    const keep = new BufferGeometry();
    keep.setAttribute('position', new Float32BufferAttribute(new Float32Array(9), 3));
    keep.setAttribute('uv', new Float32BufferAttribute(new Float32Array(6), 2));
    keep.setIndex([0, 1, 2]);
    keepProgram(ctx.scene, keep, ribbonMaterial('#000000', 3));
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
    const hit = findSelfIntersection(this.pts, cur);
    if (hit) {
      this.evaluate(hit.loop);
      this.pts = [{ x: hit.ix, z: hit.iz }];
    }
    this.pts.push(cur);
    if (this.pts.length > MAX_PTS) this.pts.splice(0, this.pts.length - MAX_PTS);
  }

  private evaluate(loop: P2[]): void {
    const ctx = this.ctx;
    const { x: ox, z: oz } = WORLD.orb;
    const ev = evaluateLoop(loop, ox, oz);
    if (!ev) return;
    const { area, circularity: circ, radius: rad } = ev;
    const pct = Math.round(circ * 100);
    ctx.progress.loops++;

    const ritual = evaluateSealRitual(this.orbSealed(), this.orbReady(), ev);
    if (ritual === 'repel') {
      // the seal still holds: the circle is pushed back
      this.ribbon(loop, '#8fb7c9', 2.2, 0.3);
      this.orbRepel();
      ctx.hud.toast(`封印に弾かれた — まだ固い (${this.orbMissing()})`);
      return;
    }
    if (ritual === 'unseal') {
      this.ribbon(loop, '#ffd98a', 9, 0.5);
      ctx.events.emit('unseal', { x: ox, z: oz, radius: rad, loop });
      return;
    }
    if (ritual === 'distorted') {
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
    const invTotal = total > 1e-6 ? 1 / total : 1;
    for (let i = 0; i < n; i++) {
      const a = loop[(i - 1 + n) % n], b = loop[(i + 1) % n];
      let tx = b.x - a.x, tz = b.z - a.z;
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      const nx = -tz, nz = tx;
      if (i > 0) s += Math.hypot(loop[i].x - loop[i - 1].x, loop[i].z - loop[i - 1].z);
      pos.push(loop[i].x + nx * width, 0.04, loop[i].z + nz * width, loop[i].x - nx * width, 0.04, loop[i].z - nz * width);
      uv.push(s * invTotal, 0, s * invTotal, 1);
      if (i < n - 1) {
        const k = i * 2;
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const mat = ribbonMaterial(color, Math.max(3, Math.round(total / 2.5)));
    const mesh = new Mesh(geo, mat);
    mesh.renderOrder = 12;
    mesh.frustumCulled = false;
    this.ctx.scene.add(mesh);
    this.ribbons.push({ mesh, mat, t: 0, life });
  }
}
