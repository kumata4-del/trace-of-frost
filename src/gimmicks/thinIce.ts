import {
  BoxGeometry, CircleGeometry, Group, Mesh, ShaderMaterial, Texture, UniformsLib, UniformsUtils, Vector3,
} from 'three';
import { WORLD } from '../core/config';
import type { Ctx } from '../core/context';
import { toon } from '../render/materials';

interface Patch {
  x: number;
  z: number;
  mat: ShaderMaterial;
  chunks: Group;
  broken: boolean;
  brokenT: number;
  crack: number;
}

const _v = new Vector3();

/** Three patches of cracked ice; the shockwave of a 2+ rotation landing shatters one and frees the star shard below. */
export class ThinIce {
  private patches: Patch[] = [];

  constructor(ctx: Ctx, tex: Texture) {
    const geo = new CircleGeometry(3.8, 48);
    geo.rotateX(-Math.PI / 2);
    const chunkGeo = new BoxGeometry(0.7, 0.12, 0.55);
    const chunkMat = toon('#cfe6f0', { emissive: '#5d8696', emissiveIntensity: 0.3 });
    WORLD.thinIce.forEach((pos) => {
      const mat = new ShaderMaterial({
        uniforms: UniformsUtils.merge([UniformsLib.fog, {
          uMap: { value: null }, uCrack: { value: 0.45 }, uBroken: { value: 0 }, uGlow: { value: 1 }, uTime: { value: 0 },
        }]),
        fog: true,
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          #include <fog_pars_vertex>
          void main() {
            vUv = uv;
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mvPosition;
            #include <fog_vertex>
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uMap;
          uniform float uCrack, uBroken, uGlow, uTime;
          varying vec2 vUv;
          #include <fog_pars_fragment>
          void main() {
            vec4 tx = texture2D(uMap, vUv);
            float d = length(vUv - 0.5) * 2.0;
            vec3 col = vec3(0.06, 0.18, 0.23);
            float a = tx.a * 0.6;
            float pulse = 0.65 + 0.35 * sin(uTime * 2.4);
            float g = exp(-d * d * 7.0) * uGlow * pulse;
            col += vec3(0.55, 0.88, 1.0) * g * 1.3;
            a += g * 0.5;
            float cr = tx.r * uCrack * (1.0 - uBroken * 0.7);
            col = mix(col, vec3(0.9, 0.97, 1.0), cr);
            a = max(a, cr * 0.95);
            float hole = uBroken * (1.0 - smoothstep(0.5, 0.78, d));
            col = mix(col, vec3(0.015, 0.06, 0.09), hole);
            a = mix(a, 0.94, hole);
            gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
            #include <colorspace_fragment>
            #include <fog_fragment>
          }
        `,
      });
      mat.uniforms.uMap.value = tex;
      const m = new Mesh(geo, mat);
      m.position.set(pos.x, 0.015, pos.z);
      m.renderOrder = 11;
      ctx.scene.add(m);
      const chunks = new Group();
      chunks.position.set(pos.x, 0, pos.z);
      for (let i = 0; i < 11; i++) {
        const c = new Mesh(chunkGeo, chunkMat);
        const a = (i / 11) * Math.PI * 2 + Math.random() * 0.4, r = 0.6 + Math.random() * 1.6;
        c.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
        c.rotation.set((Math.random() - 0.5) * 0.4, Math.random() * 3, (Math.random() - 0.5) * 0.4);
        c.scale.setScalar(0.6 + Math.random() * 0.8);
        chunks.add(c);
      }
      chunks.visible = false;
      ctx.scene.add(chunks);
      this.patches.push({ x: pos.x, z: pos.z, mat, chunks, broken: false, brokenT: 0, crack: 0.45 });
    });

    ctx.events.on('land', (e) => {
      this.patches.forEach((p, i) => {
        if (p.broken) return;
        const d = Math.hypot(e.x - p.x, e.z - p.z);
        if (d > 5.5) return;
        if (e.rotations >= 2) this.shatter(p, i, ctx);
        else {
          p.crack = Math.min(1, p.crack + 0.25);
          ctx.audio.crack();
          ctx.hud.toast('ひびが広がった… 2回転以上の着氷の衝撃なら割れそうだ');
        }
      });
    });
  }

  private shatter(p: Patch, i: number, ctx: Ctx): void {
    p.broken = true;
    p.brokenT = 0;
    p.chunks.visible = true;
    ctx.progress.thinIce[i] = true;
    ctx.audio.shatter();
    ctx.hitstop(0.7);
    ctx.hud.trick('ひび割れが砕けた!', '氷の下から星のかけらが浮かび上がる');
    for (let k = 0; k < 60; k++) {
      const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 6;
      ctx.shavings.emit(p.x + Math.cos(a) * 1.5, 0.1, p.z + Math.sin(a) * 1.5, Math.cos(a) * s, 2 + Math.random() * 5, Math.sin(a) * s, 1.2, 0.14 + Math.random() * 0.1, 0.85, 0.94, 1, 1, 12, 1);
    }
    _v.set(p.x, 0.3, p.z);
    ctx.sparkles.burst(_v, 40, 4, 4, 1.4, 0.16, 0.6, 0.9, 1, 1);
    ctx.shards.spawn(ctx, p.x, p.z, true);
  }

  update(dt: number, ctx: Ctx): void {
    const pl = ctx.player;
    for (let i = 0; i < this.patches.length; i++) {
      const p = this.patches[i];
      const u = p.mat.uniforms;
      u.uTime.value = ctx.time;
      u.uCrack.value += (p.crack - u.uCrack.value) * Math.min(1, dt * 4);
      if (p.broken) {
        p.brokenT += dt;
        // open water, then slowly refreeze
        const target = p.brokenT < 8 ? 1 : 0.3;
        u.uBroken.value += (target - u.uBroken.value) * Math.min(1, dt * (p.brokenT < 8 ? 6 : 0.4));
        u.uGlow.value = Math.max(0, u.uGlow.value - dt);
        if (p.chunks.visible) {
          const ch = p.chunks.children;
          for (let k = 0; k < ch.length; k++) {
            const c = ch[k];
            c.position.y = -0.02 + Math.sin(ctx.time * 1.8 + k) * 0.04 - Math.max(0, p.brokenT - 8) * 0.03;
            c.rotation.x = Math.sin(ctx.time * 1.3 + k * 2) * 0.12;
          }
          if (p.brokenT > 14) p.chunks.visible = false;
        }
      } else {
        const d = Math.hypot(pl.x - p.x, pl.z - p.z);
        if (d < 7) ctx.hud.hint('氷のひび割れ — この上に2回転以上のジャンプで着氷して割れ (Space)');
      }
    }
  }
}
