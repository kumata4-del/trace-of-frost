import { AdditiveBlending, Mesh, PlaneGeometry, ShaderMaterial } from 'three';
import { OUTER, WORLD } from '../core/config';
import type { Ctx } from '../core/context';
import { clamp, lerp, smoothstep } from '../core/utils';
import type { CloudWall } from '../world/clouds';
import type { Aurora } from '../world/sky';
import type { Whale } from '../world/whale';

const SHOCK_T = 4.5;
/** Radius of the unsealing shockwave t seconds after the seal breaks. */
export function shockRadius(t: number): number {
  const rk = clamp(t / SHOCK_T, 0, 1);
  return 3 + (1 - Math.pow(1 - rk, 2)) * 150;
}
/** When the shockwave reaches a point r metres from the orb. */
export function shockTime(r: number): number {
  return SHOCK_T * (1 - Math.sqrt(clamp(1 - (r - 3) / 150, 0, 1)));
}

/**
 * Climax director, started when the seal breaks:
 *   0.0s  giant light shockwave rings out from the orb, camera pulls back;
 *         the area opens at once: the boundary becomes OUTER.wallR and every
 *         rim collider is gone (`expand`) — the old shore melts as the wave passes
 *   0.6s  the white fog wall and its cloud ring are blown outward
 *   1.5s+ aurora curtains fade in, lake colours shift to aurora green/blue/gold
 *   3.0s  the ancient ice whale wakes beneath the ice
 *   4.5s  aurora arpeggio BGM
 *   6.0s  awakened mode: tailwind, aurora trails, quint and sextuple unlocked
 */
export class Awakening {
  t = -1;
  private ring: Mesh;
  private ringMat: ShaderMaterial;
  private fired = new Set<string>();
  private readonly _fog = { near: WORLD.fogNear, far: WORLD.fogFar, wallR: WORLD.lakeRadius, wallK: 0.97 };

  constructor(private ctx: Ctx, private clouds: CloudWall, private aurora: Aurora, private whale: Whale) {
    this.ringMat = new ShaderMaterial({
      uniforms: { uR: { value: 0 }, uA: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vP;
        void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        uniform float uR, uA;
        varying vec2 vP;
        void main() {
          float d = length(vP);
          float w = d - uR;
          float g = exp(-w * w * 0.08) * 0.9 + exp(-w * w * 0.004) * 0.25 * step(w, 0.0);
          float ang = atan(vP.y, vP.x);
          g *= 0.8 + 0.2 * sin(ang * 40.0 - d * 0.4);
          vec3 col = mix(vec3(1.0, 0.92, 0.7), vec3(0.55, 1.0, 0.8), smoothstep(10.0, 90.0, uR));
          if (g * uA < 0.003) discard;
          gl_FragColor = vec4(col * g * uA, 1.0);
        }
      `,
    });
    this.ring = new Mesh(new PlaneGeometry(320, 320), this.ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.set(WORLD.orb.x, 0.06, WORLD.orb.z);
    this.ring.renderOrder = 16;
    this.ring.visible = false;
    ctx.scene.add(this.ring);
    ctx.events.on('awaken', () => this.start());
  }

  get active(): boolean {
    return this.t >= 0;
  }
  /** 0..1 — world palette shift */
  get awakeK(): number {
    return this.t < 0 ? 0 : smoothstep(1, 7, this.t);
  }
  /** 0..1 — fog wall blown out */
  get wallK(): number {
    return this.t < 0 ? 0 : smoothstep(0.6, 4.2, this.t);
  }
  /** 0..1 — camera pull-back for the reveal */
  get zoom(): number {
    if (this.t < 0) return 0;
    return smoothstep(0, 1.6, this.t) * (1 - smoothstep(8.5, 11.5, this.t));
  }

  private start(): void {
    if (this.t >= 0) return;
    this.t = 0;
    this.ring.visible = true;
    this.ctx.audio.awakenSwell();
    this.ctx.shake(0.7);
    // the lake opens in the same instant the seal breaks — never a frame with the old boundary
    this.ctx.expanded = true;
    this.ctx.events.emit('expand', undefined);
  }

  private once(key: string, at: number, fn: () => void): void {
    if (this.t >= at && !this.fired.has(key)) {
      this.fired.add(key);
      fn();
    }
  }

  update(dt: number): void {
    const ctx = this.ctx;
    if (this.t < 0) return;
    this.t += dt;
    const t = this.t;

    // shockwave ring sweeping across the lake and beyond
    const rk = clamp(t / SHOCK_T, 0, 1);
    this.ringMat.uniforms.uR.value = shockRadius(t);
    this.ringMat.uniforms.uA.value = (1 - rk) * 1.6;
    if (rk >= 1) this.ring.visible = false;

    this.clouds.layout(this.wallK, ctx.time);
    this.aurora.update(ctx.time, smoothstep(1.5, 6.5, t));

    this.once('whale', 3.0, () => {
      this.whale.awaken(ctx.player.x, ctx.player.z);
      ctx.audio.whaleSong();
    });
    this.once('bgm', 4.5, () => ctx.audio.startAuroraBgm());
    this.once('awake', 6.0, () => {
      ctx.progress.awakened = true;
      ctx.progress.record.awakenScore = ctx.progress.resonance;
      ctx.hud.trick('覚醒', '光の追い風が吹く — 5回転・6回転 解禁');
    });
    this.once('whaleNote', 8.4, () => ctx.hud.toast('氷下の精霊鯨が目を覚ました — 湖底を巨きな影が渡っていく'));
    this.once('tip', 12.5, () => ctx.hud.toast('氷を流れる光の筋が追い風 — 同じ向き（時計回り）に滑ると乗れる。後ろ向き × チャージ MAX でクイント'));
    this.once('after', 17.5, () => ctx.hud.toast('目覚めた凍湖に、星座の星・オーロラの道・流れ星が現れた — くわしくはノートに'));
  }

  /** Fog parameters for the current moment (reuses internal object). */
  fogParams(): { near: number; far: number; wallR: number; wallK: number } {
    const k = this.wallK;
    this._fog.near = lerp(WORLD.fogNear, 36, k);
    this._fog.far = lerp(WORLD.fogFar, 115, k);
    this._fog.wallR = lerp(WORLD.lakeRadius, OUTER.fogWallAfter, k);
    this._fog.wallK = lerp(0.97, 0.6, k);
    return this._fog;
  }
}
