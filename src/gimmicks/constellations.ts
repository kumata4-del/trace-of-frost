import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, PlaneGeometry, ShaderMaterial, Vector3,
} from 'three';
import {
  type ConstellationState, constellationScore, constellationStars, newConstellationState, nextStarIndex, stepConstellation, type XZ,
} from '../core/afterglow';
import { AFTER } from '../core/config';
import type { Ctx } from '../core/context';
import { damp } from '../core/utils';
import type { Ice } from '../world/ice';

const _v = new Vector3();
const STAR_LIGHT = '#ffd98a';
/** ice light slot reserved for the star to reach next */
const LIGHT_SLOT = 7;

interface Figure {
  name: string;
  stars: XZ[];
  /** first and last star share a spot: a loop, drawable either way round */
  closed: boolean;
  state: ConstellationState;
  /** index of this figure's first star / first segment in the shared buffers */
  star0: number;
  seg0: number;
  elapsed: number;
  /** lit amount per segment, animated towards 0 or 1 */
  prog: number[];
}

/**
 * Constellations on the open ice (after the awakening). Each is a handful of
 * stars resting on the ice; reach an end star, then join the rest in order with
 * the blades before the line fades. A finished figure stays lit on the lake.
 * Finishing all of them starts a meteor shower (see ShootingStars).
 */
export class Constellations {
  private figs: Figure[] = [];
  private starMesh: Mesh;
  private lineMesh: Mesh;
  private beacon: Mesh;
  private starState: BufferAttribute;
  private segProg: BufferAttribute;
  private k = 0;
  private beaconK = 0;
  private bx = 0;
  private bz = 0;
  private allDoneT = -1;

  constructor(ctx: Ctx) {
    const pos: number[] = [], corner: number[] = [], seed: number[] = [], idx: number[] = [];
    const lp: number[] = [], lt: number[] = [], ls: number[] = [], ll: number[] = [], lidx: number[] = [];
    let nStars = 0, nSegs = 0;
    for (const def of AFTER.constellations) {
      const stars = constellationStars(def);
      const end = stars[stars.length - 1];
      const closed = Math.hypot(stars[0].x - end.x, stars[0].z - end.z) < 0.5;
      const fig: Figure = { name: def.name, stars, closed, state: newConstellationState(), star0: nStars, seg0: nSegs, elapsed: 0, prog: [] };
      for (const s of stars) {
        const b = nStars * 4;
        for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          pos.push(s.x, 0.05, s.z);
          corner.push(cx, cy);
          seed.push((nStars * 0.618) % 1);
        }
        idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
        nStars++;
      }
      for (let j = 0; j < stars.length - 1; j++) {
        const a = stars[j], c = stars[j + 1];
        const len = Math.hypot(c.x - a.x, c.z - a.z) || 1;
        const nx = -(c.z - a.z) / len, nz = (c.x - a.x) / len;
        const b = nSegs * 4, w = 0.5;
        for (const [t, side] of [[0, -1], [1, -1], [1, 1], [0, 1]]) {
          const x = a.x + (c.x - a.x) * t + nx * w * side, z = a.z + (c.z - a.z) * t + nz * w * side;
          lp.push(x, 0.04, z);
          lt.push(t);
          ls.push(side);
          ll.push(len);
        }
        lidx.push(b, b + 2, b + 1, b, b + 3, b + 2);
        fig.prog.push(0);
        nSegs++;
      }
      this.figs.push(fig);
    }

    const sg = new BufferGeometry();
    sg.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    sg.setAttribute('aCorner', new BufferAttribute(new Float32Array(corner), 2));
    sg.setAttribute('aSeed', new BufferAttribute(new Float32Array(seed), 1));
    this.starState = new BufferAttribute(new Float32Array(nStars * 4), 1).setUsage(DynamicDrawUsage);
    sg.setAttribute('aState', this.starState);
    sg.setIndex(idx);
    this.starMesh = new Mesh(sg, new ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uK: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec2 aCorner;
        attribute float aSeed, aState;
        uniform float uTime, uK;
        varying vec2 vC;
        varying float vState, vTw;
        void main() {
          vC = aCorner;
          vState = aState;
          vTw = 0.5 + 0.5 * sin(uTime * (1.6 + aSeed * 1.4) + aSeed * 40.0);
          // 0 waiting · 1 the one to reach next · 2 joined
          float size = aState > 1.5 ? 1.5 : aState > 0.5 ? 1.9 + 0.35 * sin(uTime * 6.0) : 1.05;
          vec3 p = position + vec3(aCorner.x, 0.0, aCorner.y) * size * uK;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uK;
        varying vec2 vC;
        varying float vState, vTw;
        void main() {
          float r = length(vC);
          vec2 a = abs(vC);
          float core = exp(-r * r * 26.0);
          float halo = exp(-r * r * 4.5) * 0.35;
          float rays = 0.018 / (a.x * a.y * 30.0 + 0.018) * exp(-r * r * 3.2);
          float lit = step(1.5, vState), next = step(0.5, vState) * (1.0 - lit);
          vec3 col = mix(vec3(0.55, 0.84, 1.0), vec3(1.0, 0.70, 0.28), max(lit, next));
          float g = (core * (1.6 - 0.6 * max(lit, next)) + halo * (1.0 + next) + rays) * (0.42 + 0.3 * vTw + lit * 0.5 + next * 0.9);
          gl_FragColor = vec4(col * g, uK * smoothstep(1.0, 0.8, r));
        }`,
    }));
    this.starMesh.frustumCulled = false;
    this.starMesh.renderOrder = 11.6;
    this.starMesh.visible = false;

    const lg = new BufferGeometry();
    lg.setAttribute('position', new BufferAttribute(new Float32Array(lp), 3));
    lg.setAttribute('aT', new BufferAttribute(new Float32Array(lt), 1));
    lg.setAttribute('aSide', new BufferAttribute(new Float32Array(ls), 1));
    lg.setAttribute('aLen', new BufferAttribute(new Float32Array(ll), 1));
    this.segProg = new BufferAttribute(new Float32Array(nSegs * 4), 1).setUsage(DynamicDrawUsage);
    lg.setAttribute('aProg', this.segProg);
    lg.setIndex(lidx);
    this.lineMesh = new Mesh(lg, new ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uK: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      forceSinglePass: true, // additive: one pass sums to the same light as two
      vertexShader: /* glsl */ `
        attribute float aT, aSide, aLen, aProg;
        varying float vT, vSide, vLen, vProg;
        void main() {
          vT = aT; vSide = aSide; vLen = aLen; vProg = aProg;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      // aProg > 0: joined from the first star towards the second; < 0: the other way round
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uTime, uK;
        varying float vT, vSide, vLen, vProg;
        void main() {
          float across = abs(vSide);
          float t = vProg < 0.0 ? 1.0 - vT : vT;
          float p = abs(vProg);
          float drawn = (1.0 - smoothstep(p - 0.02, p + 0.02, t)) * step(0.001, p);
          float coreLine = exp(-across * across * 14.0);
          float glow = exp(-across * across * 2.2) * 0.3;
          float head = exp(-pow((t - p) * vLen, 2.0) * 0.9) * step(0.001, p) * (1.0 - step(0.999, p));
          // the figure still to be drawn: a faint dotted hint
          float dots = smoothstep(0.2, 0.8, sin(vT * vLen * 3.6 - uTime * 0.8)) * exp(-across * across * 16.0) * 0.5;
          vec3 gold = vec3(1.0, 0.82, 0.48);
          vec3 col = gold * (drawn * (coreLine + glow) * (0.85 + 0.15 * sin(uTime * 2.4 + vT * 9.0)) + head * 1.4)
            + vec3(0.62, 0.88, 1.0) * dots * (1.0 - drawn);
          gl_FragColor = vec4(col, uK);
        }`,
    }));
    this.lineMesh.frustumCulled = false;
    this.lineMesh.renderOrder = 11.5;
    this.lineMesh.visible = false;

    // a thin pillar of light over the star to reach next, so it can be found from across the lake
    const bg = new PlaneGeometry(1.5, 12);
    bg.translate(0, 6, 0);
    this.beacon = new Mesh(bg, new ShaderMaterial({
      uniforms: { uA: { value: 0 }, uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      forceSinglePass: true, // additive: one pass sums to the same light as two
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          // upright, turned to face the camera
          vec4 c = modelViewMatrix * vec4(0.0, position.y, 0.0, 1.0);
          c.x += position.x;
          gl_Position = projectionMatrix * c;
        }`,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform float uA, uTime;
        varying vec2 vUv;
        void main() {
          float x = abs(vUv.x - 0.5) * 2.0;
          float g = exp(-x * x * 9.0) * (1.0 - vUv.y) * (1.0 - vUv.y);
          g *= 0.75 + 0.25 * sin(uTime * 3.0 - vUv.y * 14.0);
          gl_FragColor = vec4(vec3(1.0, 0.84, 0.5) * g, uA);
        }`,
    }));
    this.beacon.frustumCulled = false;
    this.beacon.renderOrder = 15;
    this.beacon.visible = false;
    ctx.scene.add(this.lineMesh, this.starMesh, this.beacon);
  }

  /** Light pool under the star to reach next (called from the atmosphere pass). */
  applyLights(ice: Ice, time: number): void {
    ice.setLight(LIGHT_SLOT, this.bx, this.bz, this.beaconK * (0.5 + 0.18 * Math.sin(time * 6)), 4.5, STAR_LIGHT);
  }

  update(dt: number, ctx: Ctx): void {
    const pr = ctx.progress;
    if (!pr.awakened) return;
    if (this.k === 0) {
      this.starMesh.visible = this.lineMesh.visible = this.beacon.visible = true;
      this.refreshStars();
    }
    this.k = Math.min(1, this.k + dt * 0.35);
    const p = ctx.player;
    const grounded = p.y < 0.6;

    let active: Figure | null = null;
    let nearest: XZ | null = null, nearestD = 70;
    let dirty = false;
    for (let fi = 0; fi < this.figs.length; fi++) {
      const f = this.figs[fi];
      const n = f.stars.length;
      if (!f.state.done) {
        let reached = -1;
        if (grounded) {
          for (let i = 0; i < n; i++) {
            if (Math.hypot(p.x - f.stars[i].x, p.z - f.stars[i].z) < AFTER.starReach) reached = i;
          }
          // where two stars share a spot (a loop), the one being asked for wins
          const want = nextStarIndex(f.state, n);
          if (reached >= 0 && want >= 0 && Math.hypot(p.x - f.stars[want].x, p.z - f.stars[want].z) < AFTER.starReach) reached = want;
        }
        if (f.state.lit > 0) f.elapsed += dt;
        const ev = stepConstellation(f.state, n, reached, dt, AFTER.starGap, f.closed);
        if (ev !== 'none') {
          dirty = true;
          this.onEvent(ctx, f, fi, ev, reached);
        }
        if (f.state.lit > 0) active = f;
        else {
          for (const i of [0, n - 1]) {
            const d = Math.hypot(p.x - f.stars[i].x, p.z - f.stars[i].z);
            if (d < nearestD) {
              nearestD = d;
              nearest = f.stars[i];
            }
          }
        }
      }
      // segments animate towards their joined / unjoined state
      const st = f.state;
      for (let j = 0; j < f.prog.length; j++) {
        const order = st.dir > 0 ? j : f.prog.length - 1 - j; // the j-th segment is the order-th one drawn
        const want = st.done || order < st.lit - 1 ? 1 : 0;
        const cur = f.prog[j];
        if (cur !== want) {
          f.prog[j] = want > cur ? Math.min(1, cur + dt * 3.2) : Math.max(0, cur - dt * 2.2);
          const v = Math.max(f.prog[j], 0.0001 * want) * st.dir;
          const b = (f.seg0 + j) * 4;
          for (let q = 0; q < 4; q++) this.segProg.setX(b + q, v);
          this.segProg.needsUpdate = true;
        }
      }
    }
    if (dirty) this.refreshStars();

    // beacon + hints
    let target: XZ | null = null;
    if (active) {
      const n = active.stars.length;
      target = active.stars[nextStarIndex(active.state, n)] ?? null;
      ctx.hud.meter(`${active.name}  ${active.state.lit} / ${n}`, 1 - active.state.wait / AFTER.starGap);
    } else if (nearest) {
      target = nearest;
      if (nearestD < 24) ctx.hud.hint('星座の星 — 端の星から順に、線が消える前にブレードでつないで描け');
    }
    if (target) {
      this.bx = target.x;
      this.bz = target.z;
      this.beacon.position.set(target.x, 0, target.z);
    }
    this.beaconK = damp(this.beaconK, target ? 1 : 0, 4, dt);
    const bu = (this.beacon.material as ShaderMaterial).uniforms;
    bu.uA.value = this.beaconK * this.k * (active ? 0.9 : 0.45);
    bu.uTime.value = ctx.time;
    for (const m of [this.starMesh, this.lineMesh]) {
      const u = (m.material as ShaderMaterial).uniforms;
      u.uTime.value = ctx.time;
      u.uK.value = this.k;
    }

    // every figure drawn: the sky answers with a meteor shower
    if (this.allDoneT >= 0) {
      this.allDoneT += dt;
      if (this.allDoneT > 1.6) {
        this.allDoneT = -1;
        pr.after.showerUntil = ctx.time + 45;
        ctx.addResonance(5);
        ctx.hud.trick('満天の星座', 'すべての星座が灯った — 流星群がはじまる', 5);
        ctx.hitstop(0.8);
        ctx.flash(0.3);
        for (const f of this.figs) for (const s of f.stars) {
          _v.set(s.x, 0.3, s.z);
          ctx.sparkles.burst(_v, 10, 3, 7, 1.8, 0.16, 1, 0.86, 0.5, 1.5);
        }
        [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98].forEach((f, i) => ctx.audio.chime(f, 0.08, 3, i * 0.1));
      }
    }
  }

  private onEvent(ctx: Ctx, f: Figure, fi: number, ev: 'start' | 'advance' | 'complete' | 'reset', reached: number): void {
    const n = f.stars.length;
    if (ev === 'reset') {
      f.elapsed = 0;
      ctx.hud.toast(`${f.name}の線が消えた — 端の星からもう一度`);
      ctx.audio.chime(220, 0.05, 1.2);
      return;
    }
    const s = f.stars[reached];
    _v.set(s.x, 0.25, s.z);
    ctx.sparkles.burst(_v, 16, 3, 4, 0.9, 0.15, 1, 0.86, 0.5, 2);
    ctx.audio.chime(659.25 * Math.pow(1.122, f.state.lit), 0.08, 1.6);
    if (ev !== 'complete') ctx.link('constellation'); // every star joined carries the flow
    if (ev === 'start') {
      f.elapsed = 0;
      ctx.hud.trick(f.name, `星 1 / ${n} — 線が消える前に次の星へ`);
      return;
    }
    if (ev !== 'complete') return;
    const pts = constellationScore(n, f.elapsed);
    const after = ctx.progress.after;
    after.constellations[fi] = true;
    after.consTimes[fi] = after.consTimes[fi] > 0 ? Math.min(after.consTimes[fi], f.elapsed) : f.elapsed;
    ctx.addResonance(pts, 'constellation');
    ctx.hud.trick(`星座「${f.name}」`, `氷の上に灯った — 共鳴 +${pts.toFixed(2)}`, pts);
    // milestone: hit-stop + shake + particles + sound
    ctx.hitstop(0.55);
    ctx.flash(0.18);
    for (const q of f.stars) {
      _v.set(q.x, 0.3, q.z);
      ctx.sparkles.burst(_v, 22, 4, 6, 1.5, 0.17, 1, 0.86, 0.5, 1.5);
    }
    [783.99, 987.77, 1174.66, 1567.98, 1975.53].forEach((fr, i) => ctx.audio.chime(fr, 0.08, 2.2, i * 0.08));
    if (after.constellations.every(Boolean)) this.allDoneT = 0;
  }

  /** Per-star look: 0 waiting, 1 the one to reach next, 2 joined. */
  private refreshStars(): void {
    for (const f of this.figs) {
      const n = f.stars.length, st = f.state;
      const next = nextStarIndex(st, n);
      for (let i = 0; i < n; i++) {
        const order = st.dir > 0 ? i : n - 1 - i;
        let v = st.done || order < st.lit ? 2 : 0;
        if (!st.done && (i === next || (st.lit === 0 && (i === 0 || i === n - 1)))) v = 1;
        const b = (f.star0 + i) * 4;
        for (let q = 0; q < 4; q++) this.starState.setX(b + q, v);
      }
    }
    this.starState.needsUpdate = true;
  }
}
