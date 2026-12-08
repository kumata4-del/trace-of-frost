import {
  BufferGeometry, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, InstancedBufferAttribute, InstancedMesh,
  Matrix4, MeshLambertMaterial, Quaternion, Vector3, Euler,
} from 'three';
import { WORLD } from '../core/config';
import type { Ctx } from '../core/context';
import { mulberry32, TAU } from '../core/utils';

type BState = 'rest' | 'hop' | 'flee' | 'gone';
interface Bird {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number; pitch: number;
  state: BState; t: number; delay: number;
  hx: number; hz: number; tx: number; tz: number; hopDur: number;
  flap: number;
}

const _m = new Matrix4();
const _q = new Quaternion();
const _e = new Euler(0, 0, 0, 'YXZ');
const _p = new Vector3();
const _s = new Vector3(1, 1, 1);

function birdGeometry(): BufferGeometry {
  // body diamond + two wings; aWing = 0 at the root, 1 at the tip
  const P: number[] = [];
  const W: number[] = [];
  const tri = (a: number[], b: number[], c: number[], wa: number, wb: number, wc: number) => {
    P.push(...a, ...b, ...c);
    W.push(wa, wb, wc);
  };
  const nose = [0, 0.02, 0.2], tail = [0, 0.03, -0.24], l = [0.06, 0, 0], r = [-0.06, 0, 0], top = [0, 0.07, 0], bot = [0, -0.04, 0];
  tri(nose, l, top, 0, 0, 0);
  tri(nose, top, r, 0, 0, 0);
  tri(tail, top, l, 0, 0, 0);
  tri(tail, r, top, 0, 0, 0);
  tri(nose, bot, l, 0, 0, 0);
  tri(nose, r, bot, 0, 0, 0);
  tri(tail, l, bot, 0, 0, 0);
  tri(tail, bot, r, 0, 0, 0);
  const head = [0, 0.09, 0.14];
  tri(nose, [0.03, 0.03, 0.1], head, 0, 0, 0);
  tri(nose, head, [-0.03, 0.03, 0.1], 0, 0, 0);
  for (const s of [1, -1]) {
    tri([0.04 * s, 0.02, 0.08], [0.04 * s, 0.02, -0.08], [0.24 * s, 0.03, 0.02], 0, 0, 0.55);
    tri([0.24 * s, 0.03, 0.02], [0.04 * s, 0.02, -0.08], [0.42 * s, 0.03, -0.1], 0.55, 0, 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(P, 3));
  g.setAttribute('aWing', new Float32BufferAttribute(W, 1));
  g.computeVertexNormals();
  return g;
}

/** A flock resting around the sealed orb; takes off when the seal breaks. */
export class Birds {
  private mesh: InstancedMesh;
  private list: Bird[] = [];
  private flapAttr: InstancedBufferAttribute;
  private time = { value: 0 };
  private flutterCd = 0;
  private allGone = false;

  constructor(ctx: Ctx, count = 44) {
    const geo = birdGeometry();
    const phase = new Float32Array(count);
    const rnd = mulberry32(321);
    for (let i = 0; i < count; i++) phase[i] = rnd() * TAU;
    geo.setAttribute('aPhase', new InstancedBufferAttribute(phase, 1));
    this.flapAttr = new InstancedBufferAttribute(new Float32Array(count), 1);
    this.flapAttr.setUsage(DynamicDrawUsage);
    geo.setAttribute('aFlap', this.flapAttr);
    const mat = new MeshLambertMaterial({ color: '#2b2a33', side: DoubleSide });
    const tu = this.time;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = tu;
      sh.vertexShader = 'uniform float uTime;\nattribute float aWing;\nattribute float aPhase;\nattribute float aFlap;\n' +
        sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          float fl = sin(uTime * 15.0 + aPhase) * aFlap;
          transformed.y += fl * aWing * 0.28 + aWing * aFlap * 0.04;
          transformed.x *= mix(1.0, mix(0.22, 1.0, aFlap), aWing);
          transformed.z += aWing * (1.0 - aFlap) * -0.08;`);
    };
    this.mesh = new InstancedMesh(geo, mat, count);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    ctx.scene.add(this.mesh);

    const clusters = 6;
    for (let i = 0; i < count; i++) {
      const c = i % clusters;
      const ca = (c / clusters) * TAU + 0.4;
      const cr = 8 + (c % 3) * 3.5;
      const x = WORLD.orb.x + Math.cos(ca) * cr + (rnd() - 0.5) * 3;
      const z = WORLD.orb.z + Math.sin(ca) * cr + (rnd() - 0.5) * 3;
      this.list.push({
        x, y: 0, z, vx: 0, vy: 0, vz: 0, yaw: rnd() * TAU, pitch: 0, state: 'rest', t: rnd() * 5, delay: 0,
        hx: x, hz: z, tx: x, tz: z, hopDur: 1, flap: 0,
      });
    }
  }

  release(ctx: Ctx): void {
    for (const b of this.list) {
      if (b.state === 'gone') continue;
      b.state = 'flee';
      b.t = 0;
      b.delay = Math.hypot(b.x - WORLD.orb.x, b.z - WORLD.orb.z) * 0.035 + Math.random() * 0.5;
    }
    for (let i = 0; i < 6; i++) setTimeout(() => ctx.audio.flutter(), i * 140);
  }

  update(dt: number, ctx: Ctx): void {
    if (this.allGone) return;
    this.time.value = ctx.time;
    this.flutterCd -= dt;
    const p = ctx.player;
    const ox = WORLD.orb.x, oz = WORLD.orb.z;
    let anyActive = false;
    for (let i = 0; i < this.list.length; i++) {
      const b = this.list[i];
      b.t += dt;
      switch (b.state) {
        case 'rest': {
          b.flap = Math.max(0, b.flap - dt * 4);
          b.y = 0.04 + Math.max(0, Math.sin(b.t * 6)) * (Math.sin(b.t * 0.9 + i) > 0.92 ? 0.08 : 0);
          b.pitch = Math.sin(b.t * 0.7 + i) > 0.8 ? 0.5 : 0; // pecking
          const d = Math.hypot(p.x - b.x, p.z - b.z);
          if (d < 3.4) {
            const ax = (b.x - p.x) / (d || 1), az = (b.z - p.z) / (d || 1);
            b.hx = b.x;
            b.hz = b.z;
            const dist = 4 + Math.random() * 4;
            b.tx = b.x + ax * dist + (Math.random() - 0.5) * 3;
            b.tz = b.z + az * dist + (Math.random() - 0.5) * 3;
            const r = Math.hypot(b.tx - ox, b.tz - oz);
            if (r < 3.5) {
              b.tx = ox + ((b.tx - ox) / (r || 1)) * 4;
              b.tz = oz + ((b.tz - oz) / (r || 1)) * 4;
            }
            b.state = 'hop';
            b.t = 0;
            b.hopDur = 0.9 + Math.random() * 0.4;
            b.yaw = Math.atan2(b.tx - b.x, b.tz - b.z);
            if (this.flutterCd <= 0) {
              ctx.audio.flutter();
              this.flutterCd = 0.6;
            }
          }
          break;
        }
        case 'hop': {
          const k = Math.min(1, b.t / b.hopDur);
          b.x = b.hx + (b.tx - b.hx) * k;
          b.z = b.hz + (b.tz - b.hz) * k;
          b.y = 0.04 + Math.sin(k * Math.PI) * 1.6;
          b.flap = 1;
          b.pitch = 0;
          b.yaw = Math.atan2(b.tx - b.hx, b.tz - b.hz);
          if (k >= 1) {
            b.state = 'rest';
            b.t = Math.random() * 3;
          }
          break;
        }
        case 'flee': {
          if (b.t < b.delay) {
            b.flap = 0.3;
            break;
          }
          b.flap = 1;
          const rx = b.x - ox, rz = b.z - oz;
          const r = Math.hypot(rx, rz) || 1;
          const ft = b.t - b.delay;
          // spiral up around the pillar, then scatter into the fog
          const tang = ft < 3.5 ? 7 : 2;
          const out = ft < 3.5 ? (r < 6 ? 3 : -1.5) : 6;
          b.vx += ((-rz / r) * tang + (rx / r) * out - b.vx) * Math.min(1, dt * 2);
          b.vz += ((rx / r) * tang + (rz / r) * out - b.vz) * Math.min(1, dt * 2);
          b.vy += ((ft < 0.4 ? 7 : 3.2) - b.vy) * Math.min(1, dt * 2.5);
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.z += b.vz * dt;
          b.yaw = Math.atan2(b.vx, b.vz);
          b.pitch = -Math.atan2(b.vy, Math.hypot(b.vx, b.vz)) * 0.6;
          if (b.y > 48) b.state = 'gone';
          break;
        }
        case 'gone':
          break;
      }
      if (b.state !== 'gone') anyActive = true;
      const sc = b.state === 'gone' ? 0 : 1.6;
      _e.set(b.pitch, b.yaw, 0);
      _q.setFromEuler(_e);
      _p.set(b.x, b.y, b.z);
      _s.setScalar(sc);
      _m.compose(_p, _q, _s);
      this.mesh.setMatrixAt(i, _m);
      this.flapAttr.setX(i, b.flap);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.flapAttr.needsUpdate = true;
    if (!anyActive) {
      this.allGone = true;
      this.mesh.visible = false;
    }
  }
}
