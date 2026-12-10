import {
  AdditiveBlending, BoxGeometry, Color, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry, Mesh,
  MeshBasicMaterial, MeshToonMaterial, PlaneGeometry, PointLight, ShaderMaterial, SphereGeometry, Sprite, Texture,
  TorusGeometry, UniformsLib, UniformsUtils, Vector3, Vector4,
} from 'three';
import { GOALS, WORLD } from '../core/config';
import type { Ctx } from '../core/context';
import { canWeakenSeal } from '../core/gameLogic';
import { clamp, mulberry32 } from '../core/utils';
import type { Ice } from '../world/ice';
import { bake, keepProgram, makeGlow, shadowed, toon } from '../render/materials';

const CHAIN_COLORS = ['#ffe9b8', '#ffd98a', '#ffc878'];
/** light lines running to the orb: star shards pale gold, windmills lamp orange */
const LEY_COLORS = { star: '#fff0c0', mill: '#ffb468' };
/** everything that has to be done before the seal weakens */
const TOTAL = GOALS.stars + GOALS.windmills;
const ANCHOR_R = 4.3;
const ORB_Y = 2.45;

interface Chain { mesh: Group; mat: MeshToonMaterial; links: Vector3[]; charged: boolean; released: boolean; anchor: [number, number]; chargeT: number }
interface Ley { mesh: Mesh; mat: ShaderMaterial; grow: number; dur: number }
interface Wisp { kind: 'star' | 'mill'; sx: number; sz: number; t: number; dur: number }

const WAVES = 3;
/** seconds between light blades while the orb is sealed (min, max) */
const WAVE_GAP = [3.5, 4.5];
// light blades skim the ice: too low to duck under — jump over them
const BAND_LO = 0.0;
const BAND_HI = 0.42;
const JUMP_CLEAR = 0.28;
const _v = new Vector3();
const _c = new Color();
const ORB_ICE_LIGHT_COL = new Color('#ffdca0');
const ORB_UNSEAL_LIGHT_COL = new Color('#fff1d6');

interface Wave { r: number; active: boolean; resolved: boolean; mesh: Mesh; mat: ShaderMaterial; fade: number }

/** A line of light on the ice (additive: deliberately not tone-mapped, see CLAUDE.md). `length` in metres. */
function leyMaterial(kind: 'star' | 'mill', length: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: UniformsUtils.merge([UniformsLib.fog, {
      uGrow: { value: 0 }, uTime: { value: 0 }, uLen: { value: length }, uColor: { value: new Color(LEY_COLORS[kind]) },
    }]),
    fog: true,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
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
      uniform float uGrow, uTime, uLen;
      uniform vec3 uColor;
      varying vec2 vUv;
      #include <fog_pars_fragment>
      void main() {
        float along = vUv.x;
        if (along > uGrow) discard;
        float e = 1.0 - abs(vUv.y * 2.0 - 1.0);
        float core = pow(e, 6.0) * 1.3 + pow(e, 1.5) * 0.35;
        float flow = 0.55 + 0.45 * sin(along * uLen * 0.9 - uTime * 7.0);
        float head = exp(-pow((uGrow - along) * uLen * 0.6, 2.0)) * 2.0 * step(uGrow, 0.999);
        vec3 c = uColor * core * (flow + head);
        c *= 1.0 - radialFog() * 0.85;
        gl_FragColor = vec4(c, 1.0);
      }
    `,
  });
}

function bandMaterial(color: string): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uColor: { value: new Color(color) }, uA: { value: 1 }, uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    forceSinglePass: true, // additive: one pass sums to the same light as two
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uA, uTime;
      varying vec2 vUv;
      void main() {
        // a blade of light: razor-bright top edge, fading toward the ice
        float edge = exp(-pow((1.0 - vUv.y) * 9.0, 2.0));
        float body = pow(vUv.y, 2.2) * 0.55;
        float s = 0.7 + 0.3 * sin(vUv.x * 160.0 + uTime * 9.0);
        vec3 c = mix(uColor, vec3(1.0), edge * 0.7);
        gl_FragColor = vec4(c * (edge * 1.5 + body) * s * uA, 1.0);
      }
    `,
  });
}

export class Orb {
  readonly group = new Group();
  sealed = true;
  private orb: Mesh;
  private shell: Mesh;
  private swirls: Mesh[] = [];
  private chains: Chain[] = [];
  private wisps: Wisp[] = [];
  private leys: Ley[] = [];
  /** how many lights (stars + windmills) have reached the orb */
  private arrived = 0;
  /** all chains shattered: the seal is weak, the guide ring shows */
  weak = false;
  private weakT = -1;
  private guide: Mesh;
  private guideMat: ShaderMaterial;
  private repelT = 0;
  private wellGlow: MeshBasicMaterial;
  private glow: Sprite;
  private waves: Wave[] = [];
  private floor: Mesh;
  private floorMat: ShaderMaterial;
  private pillar: Mesh;
  private pillarMat: ShaderMaterial;
  private circle: Mesh;
  private circleMat: MeshBasicMaterial;
  private spawnT = 1.5;
  private unsealT = -1;
  private circleR = 10;
  readonly light: PointLight;

  constructor(ctx: Ctx, magicTex: Texture) {
    const { x, z } = WORLD.orb;
    this.group.position.set(x, 0, z);
    // stone well pedestal (prop sheet): two tiers of fitted blocks
    const rnd = mulberry32(31);
    const ped = new Group();
    const stoneA = toon('#85807a', { paint: 0.9 });
    const stoneB = toon('#a39a8e', { paint: 0.9 });
    const frost = toon('#e3eef3', { paint: 0.6 });
    for (const [r, y, n, h] of [[2.15, 0.22, 16, 0.44], [1.55, 0.62, 12, 0.4]] as const) {
      for (let i = 0; i < n; i++) {
        const a0 = (i / n) * Math.PI * 2;
        const blk = new Mesh(new BoxGeometry(((Math.PI * 2 * r) / n) * 0.94, h, 0.62), rnd() < 0.5 ? stoneA : stoneB);
        blk.position.set(Math.cos(a0) * r, y, Math.sin(a0) * r);
        blk.rotation.y = -a0 + Math.PI / 2;
        ped.add(blk);
      }
    }
    const inner = new Mesh(new CylinderGeometry(1.75, 1.9, 0.5, 16), stoneA);
    inner.position.y = 0.25;
    ped.add(inner);
    const crust = new Mesh(new CylinderGeometry(2.45, 2.5, 0.08, 18), frost);
    crust.position.y = 0.02;
    ped.add(crust);
    for (let i = 0; i < 8; i++) {
      const a0 = (i / 8) * Math.PI * 2 + 0.2;
      const ic = new Mesh(new BoxGeometry(0.18, 0.5 + (i % 3) * 0.25, 0.18), toon('#cfe5ee', { emissive: '#5a8090', emissiveIntensity: 0.3 }));
      ic.position.set(Math.cos(a0) * 2.2, 0.55, Math.sin(a0) * 2.2);
      ic.rotation.set(Math.cos(a0) * 0.35, 0, -Math.sin(a0) * 0.35);
      ped.add(ic);
    }
    this.group.add(shadowed(bake(ped)));
    this.wellGlow = new MeshBasicMaterial({ color: '#bfe8ff', transparent: true, opacity: 0.5, blending: AdditiveBlending, depthWrite: false });
    const well = new Mesh(new CylinderGeometry(1.25, 1.25, 0.02, 24), this.wellGlow);
    well.position.y = 0.84;
    this.group.add(well);

    // rune anchor stones + the three chains of light
    for (let c = 0; c < 3; c++) {
      const a0 = (c / 3) * Math.PI * 2 + Math.PI / 2;
      const ax = Math.cos(a0) * ANCHOR_R, az = Math.sin(a0) * ANCHOR_R;
      const stoneG = new Group();
      const st = new Mesh(new BoxGeometry(0.55, 1.3, 0.4), stoneB);
      st.position.set(ax, 0.65, az);
      st.rotation.y = -a0;
      stoneG.add(st);
      const runeM = toon(CHAIN_COLORS[c], { emissive: CHAIN_COLORS[c], emissiveIntensity: 1.2 });
      const rune = new Mesh(new BoxGeometry(0.18, 0.42, 0.05), runeM);
      rune.position.set(ax * 0.955, 0.75, az * 0.955);
      rune.rotation.y = -a0 + Math.PI / 2;
      stoneG.add(rune);
      const cap = new Mesh(new IcosahedronGeometry(0.34, 0), frost);
      cap.scale.set(1, 0.35, 0.8);
      cap.position.set(ax, 1.32, az);
      stoneG.add(cap);
      this.group.add(shadowed(bake(stoneG)));
      ctx.colliders.push({ x: x + ax, z: z + az, r: 0.45 });
      // links along a sagging curve from the orb down to the stone
      const linkMat = toon(CHAIN_COLORS[c], { emissive: CHAIN_COLORS[c], emissiveIntensity: 0.9 }).clone();
      const chainG = new Group();
      const links: Vector3[] = [];
      const p0 = new Vector3(Math.cos(a0) * 0.7, ORB_Y, Math.sin(a0) * 0.7);
      const p2 = new Vector3(ax * 0.92, 1.25, az * 0.92);
      const p1 = new Vector3((p0.x + p2.x) / 2, 1.35, (p0.z + p2.z) / 2);
      const N = 15;
      const prev = new Vector3();
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const q = new Vector3()
          .copy(p0).multiplyScalar((1 - t) * (1 - t))
          .addScaledVector(p1, 2 * t * (1 - t))
          .addScaledVector(p2, t * t);
        if (i > 0) {
          const mid = q.clone().add(prev).multiplyScalar(0.5);
          const link = new Mesh(new TorusGeometry(0.1, 0.028, 5, 10), linkMat);
          link.position.copy(mid);
          link.lookAt(q.x, q.y, q.z);
          link.rotateY(Math.PI / 2);
          if (i % 2) link.rotateX(Math.PI / 2);
          link.scale.set(1, 1.5, 1);
          chainG.add(link);
          links.push(mid.clone().add(new Vector3(x, 0, z)));
        }
        prev.copy(q);
      }
      const chainMesh = bake(chainG);
      this.group.add(chainMesh);
      this.chains.push({ mesh: chainMesh, mat: linkMat, links, charged: false, released: false, anchor: [x + ax, z + az], chargeT: 0 });
    }

    this.orb = new Mesh(new SphereGeometry(0.62, 24, 16), new MeshBasicMaterial({ color: '#fff6dc' }));
    this.orb.position.y = ORB_Y;
    this.group.add(this.orb);
    // a glassy sphere around the white-gold core (prop sheet)
    const shellMat = toon('#f6ecd2', { emissive: '#c9a96a', emissiveIntensity: 0.35 }).clone();
    shellMat.transparent = true;
    shellMat.opacity = 0.42;
    shellMat.depthWrite = false;
    this.shell = new Mesh(new SphereGeometry(0.98, 20, 14), shellMat);
    this.shell.position.y = ORB_Y;
    this.group.add(this.shell);
    // rings of light orbiting the orb (always; brighter once freed)
    for (let i = 0; i < 3; i++) {
      const sw = new Mesh(new TorusGeometry(1.25 + i * 0.28, 0.022, 4, 64), new MeshBasicMaterial({ color: i === 1 ? '#fff6dc' : '#ffd98a', transparent: true, opacity: 0.5, blending: AdditiveBlending, depthWrite: false }));
      sw.position.y = ORB_Y;
      sw.rotation.set(1.2 + i * 0.5, i * 0.9, 0);
      this.swirls.push(sw);
      this.group.add(sw);
    }
    this.glow = makeGlow('#ffe6b0', 5, 0.7);
    this.glow.position.y = ORB_Y;
    this.group.add(this.glow);
    ctx.scene.add(this.group);
    ctx.mirror.add(this.group);
    ctx.colliders.push({ x, z, r: 2.45 });

    this.light = new PointLight('#ffdca8', 6, 30, 1.6);
    this.light.position.set(x, 3, z);
    ctx.scene.add(this.light);

    // light-wave bands (vertical, at chest height)
    const bandGeo = new CylinderGeometry(1, 1, BAND_HI - BAND_LO, 96, 1, true);
    for (let i = 0; i < WAVES; i++) {
      const mat = bandMaterial('#ffe6b0');
      const m = new Mesh(bandGeo, mat);
      m.position.set(x, (BAND_LO + BAND_HI) / 2, z);
      m.visible = false;
      m.renderOrder = 13;
      ctx.scene.add(m);
      this.waves.push({ r: 0, active: false, resolved: false, mesh: m, mat, fade: 0 });
    }
    // floor indicator for all waves (single plane)
    this.floorMat = new ShaderMaterial({
      uniforms: { uR: { value: new Vector4() }, uA: { value: new Vector4() }, uMax: { value: WORLD.waveMax }, uZone: { value: 1 }, uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec2 vP;
        void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        uniform vec4 uR, uA; uniform float uMax, uZone, uTime;
        varying vec2 vP;
        void main() {
          float d = length(vP);
          float g = 0.0;
          for (int i = 0; i < 4; i++) {
            float w = abs(d - uR[i]);
            g += uA[i] * (exp(-w * w * 9.0) * 0.8 + exp(-w * w * 0.6) * 0.12);
          }
          float ang = atan(vP.y, vP.x);
          // the edge of the blades' reach: one fine dotted line, nothing blocky
          float dots = smoothstep(0.25, 0.5, abs(fract(ang * 120.0 / 6.2831 + uTime * 0.03) - 0.5));
          float zone = uZone * 0.22 * exp(-pow(d - uMax, 2.0) * 40.0) * dots * (0.75 + 0.25 * sin(uTime * 1.5));
          vec3 col = vec3(1.0, 0.86, 0.6) * g + vec3(1.0, 0.8, 0.55) * zone;
          if (g + zone < 0.004) discard;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.floor = new Mesh(new PlaneGeometry(WORLD.waveMax * 2 + 6, WORLD.waveMax * 2 + 6), this.floorMat);
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.set(x, 0.03, z);
    this.floor.renderOrder = 12;
    ctx.scene.add(this.floor);

    // pillar of light (after unsealing)
    this.pillarMat = new ShaderMaterial({
      uniforms: { uA: { value: 0 }, uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      forceSinglePass: true, // additive: one pass sums to the same light as two
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        uniform float uA, uTime;
        varying vec2 vUv;
        void main() {
          float v = pow(1.0 - vUv.y, 1.6);
          float s = 0.7 + 0.3 * sin(vUv.x * 37.7 + uTime * 3.0 - vUv.y * 20.0);
          gl_FragColor = vec4(vec3(1.0, 0.95, 0.82) * v * s * uA, 1.0);
        }
      `,
    });
    const pg = new CylinderGeometry(1.0, 1.8, 70, 24, 1, true);
    pg.translate(0, 35, 0);
    this.pillar = new Mesh(pg, this.pillarMat);
    this.pillar.position.set(x, 0, z);
    this.pillar.scale.set(0.35, 1, 0.35); // thin beacon while sealed
    this.pillar.renderOrder = 17;
    ctx.scene.add(this.pillar);

    // guide ring (the sketch of the ritual circle) — appears when the seal weakens
    this.guideMat = new ShaderMaterial({
      uniforms: { uA: { value: 0 }, uTime: { value: 0 }, uR: { value: WORLD.guideR } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec2 vP;
        void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        uniform float uA, uTime, uR;
        varying vec2 vP;
        void main() {
          float d = length(vP);
          float ang = atan(vP.y, vP.x) / 6.2831853;
          float main = exp(-pow(d - uR, 2.0) * 6.0);
          float dash = step(0.45, fract(ang * 48.0 + uTime * 0.25));
          float inner = exp(-pow(d - uR + 1.1, 2.0) * 30.0) * dash * 0.6;
          float outer = exp(-pow(d - uR - 1.1, 2.0) * 30.0) * (1.0 - dash) * 0.45;
          // chevrons showing the way round (counter-clockwise)
          float chev = exp(-pow(d - uR, 2.0) * 1.6) * smoothstep(0.82, 1.0, fract(ang * 12.0 - uTime * 0.35)) * 0.7;
          float sweep = 0.6 + 0.4 * pow(0.5 + 0.5 * sin(ang * 6.2831853 - uTime * 2.2), 6.0);
          float g = (main * sweep + inner + outer + chev) * uA;
          if (g < 0.003) discard;
          gl_FragColor = vec4(vec3(1.0, 0.88, 0.58) * g, 1.0);
        }
      `,
    });
    const gR = WORLD.guideR + 3;
    this.guide = new Mesh(new PlaneGeometry(gR * 2, gR * 2), this.guideMat);
    this.guide.rotation.x = -Math.PI / 2;
    this.guide.position.set(x, 0.035, z);
    this.guide.renderOrder = 12;
    this.guide.visible = false;
    ctx.scene.add(this.guide);

    // ritual circle on the ice
    this.circleMat = new MeshBasicMaterial({
      map: magicTex, color: '#ffe2a0', transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false,
    });
    this.circle = new Mesh(new PlaneGeometry(2, 2), this.circleMat);
    this.circle.rotation.x = -Math.PI / 2;
    this.circle.position.set(x, 0.04, z);
    this.circle.visible = false;
    this.circle.renderOrder = 12;
    ctx.scene.add(this.circle);

    // each line of light gets a material of its own when its gimmick is solved: keep their shader program built
    keepProgram(ctx.scene, new PlaneGeometry(1, 1), leyMaterial('star', 1));
    ctx.events.on('clear', (e) => {
      if (!this.sealed) return;
      const d = Math.hypot(e.x - x, e.z - z);
      const dur = clamp(d / 22, 1.2, 2.6);
      this.wisps.push({ kind: e.kind, sx: e.x, sz: e.z, t: 0, dur });
      this.layLine(ctx, e.kind, e.x, e.z, dur);
    });

    ctx.events.on('unseal', (e) => {
      if (!this.sealed) return;
      this.sealed = false;
      this.unsealT = 0;
      this.circleR = clamp(e.radius + 1.5, 7, 28);
      this.circle.visible = true;
      ctx.audio.magic();
      ctx.flash(0.35);
      ctx.hud.trick('魔法陣', 'コンパルソリーフィギュアが封印に届いた…');
      ctx.progress.record.ritual = e.loop.map((q) => ({ x: q.x, z: q.z }));
    });
  }

  addShadows(ice: Ice): void {
    ice.addShadow(WORLD.orb.x, WORLD.orb.z, 3.2, 0.5);
  }

  /** The seal has weakened (all chains shattered): a closed circle now breaks it. */
  get ready(): boolean {
    return this.sealed && this.weak;
  }
  /** A line of light running over the ice from a solved gimmick to its chain stone. */
  private layLine(ctx: Ctx, kind: 'star' | 'mill', sx: number, sz: number, dur: number): void {
    // it ends at the foot of the pedestal, on the side it came from
    const { x: ox, z: oz } = WORLD.orb;
    const d0 = Math.hypot(sx - ox, sz - oz) || 1;
    const ax = ox + ((sx - ox) / d0) * 2.7, az = oz + ((sz - oz) / d0) * 2.7;
    const idx = this.leys.length;
    const dx = ax - sx, dz = az - sz;
    const L = Math.hypot(dx, dz);
    const geo = new PlaneGeometry(L, 0.7, Math.max(8, Math.round(L * 1.5)), 1);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i) / L + 0.5;
      // a gentle meander that settles straight at both ends
      pos.setY(i, pos.getY(i) + Math.sin(u * Math.PI * 3 + idx) * Math.sin(u * Math.PI) * 1.2);
    }
    geo.rotateX(-Math.PI / 2);
    const mat = leyMaterial(kind, L);
    const mesh = new Mesh(geo, mat);
    mesh.position.set((sx + ax) / 2, 0.03, (sz + az) / 2);
    mesh.rotation.y = -Math.atan2(dz, dx);
    mesh.renderOrder = 11;
    ctx.scene.add(mesh);
    this.leys.push({ mesh, mat, grow: 0, dur });
  }

  /** Enough lights have arrived for this chain: it glows and cracks, but holds until all are in. */
  private chargeChain(i: number, ctx: Ctx): void {
    const c = this.chains[i];
    if (c.charged) return;
    c.charged = true;
    c.chargeT = 0;
    c.mat.emissiveIntensity = 2.4;
    const col = new Color(CHAIN_COLORS[i]);
    for (const l of c.links) {
      ctx.sparkles.emit(l.x, l.y, l.z, (Math.random() - 0.5) * 2, 0.5 + Math.random() * 1.5, (Math.random() - 0.5) * 2, 0.9, 0.12, col.r, col.g, col.b, 1, 0, 0.6);
    }
    ctx.audio.chainBreak(i);
    ctx.shake(0.2);
    ctx.flash(0.1);
  }

  /** All five stars and all four windmills: the chains shatter and the guide ring appears. */
  private weaken(ctx: Ctx): void {
    this.weak = true;
    ctx.progress.sealWeak = true;
    this.weakT = 0;
    this.chains.forEach((c, i) => {
      c.released = true;
      c.mesh.visible = false;
      const col = new Color(CHAIN_COLORS[i]);
      for (const l of c.links) {
        for (let k = 0; k < 2; k++) {
          ctx.sparkles.emit(l.x, l.y, l.z, (Math.random() - 0.5) * 6, 1 + Math.random() * 4, (Math.random() - 0.5) * 6, 1.4, 0.15, col.r, col.g, col.b, 1, 3, 1.2);
        }
      }
    });
    (this.shell.material as MeshToonMaterial).opacity = 0.16;
    this.guide.visible = true;
    ctx.audio.chainBreak(0);
    ctx.audio.chainBreak(2);
    ctx.audio.ready();
    ctx.hitstop(0.9);
    ctx.flash(0.4);
    ctx.hud.trick('封印が弱まった!', '星のオーブを囲んで円を描こう');
    ctx.hud.toast('光の鎖が砕けた — 氷に浮かんだ円に沿って、星のオーブを一周しよう');
    _v.set(WORLD.orb.x, ORB_Y, WORLD.orb.z);
    ctx.sparkles.burst(_v, 70, 6, 4, 1.6, 0.18, 1, 0.9, 0.6, 1);
  }

  /** Circling the orb before the seal weakens: a soft push back out. */
  repel(ctx: Ctx): void {
    const { x, z } = WORLD.orb;
    const p = ctx.player;
    const d = Math.hypot(p.x - x, p.z - z) || 1;
    const nx = (p.x - x) / d, nz = (p.z - z) / d;
    p.vx += nx * 6.5;
    p.vz += nz * 6.5;
    p.wobbleT = 0.4;
    this.repelT = 1;
    ctx.audio.bump();
    ctx.audio.wavePass();
    ctx.shake(0.3);
    _v.set(p.x, 0.8, p.z);
    ctx.sparkles.burst(_v, 22, 3, 2, 0.6, 0.12, 0.7, 0.9, 1, 0.5);
  }

  applyLights(ice: Ice): void {
    const { x, z } = WORLD.orb;
    const k = this.sealed ? 0 : clamp((this.unsealT - 1.8) / 2, 0, 1);
    ice.setLight(1, x, z, 0.55 + k * 0.9, 7 + k * 12, ORB_ICE_LIGHT_COL);
  }

  update(dt: number, ctx: Ctx, onRelease: () => void): void {
    const t = ctx.time;
    const { x, z } = WORLD.orb;
    const p = ctx.player;
    const pd = Math.hypot(p.x - x, p.z - z);

    // wisps of light flying from solved gimmicks to their chain
    for (let i = this.wisps.length - 1; i >= 0; i--) {
      const w = this.wisps[i];
      w.t += dt;
      const k = Math.min(1, w.t / w.dur);
      const e = k * k * (3 - 2 * k);
      const wx = w.sx + (x - w.sx) * e, wz = w.sz + (z - w.sz) * e;
      const wy = 1.5 + Math.sin(k * Math.PI) * 6 + k * (ORB_Y - 1.5);
      const col = _c.set(LEY_COLORS[w.kind]);
      for (let n = 0; n < 3; n++) {
        ctx.sparkles.emit(wx + (Math.random() - 0.5) * 0.4, wy + (Math.random() - 0.5) * 0.4, wz + (Math.random() - 0.5) * 0.4,
          (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.6, 0.7, 0.16, col.r, col.g, col.b, 1, 0, 0);
      }
      if (k >= 1) {
        this.wisps.splice(i, 1);
        this.arrived++;
        // the three chains crack one after another as the lights come in
        for (let ci = 0; ci < this.chains.length; ci++) {
          if (this.arrived >= Math.ceil((TOTAL * (ci + 1)) / this.chains.length)) this.chargeChain(ci, ctx);
        }
        if (this.arrived < TOTAL) {
          ctx.audio.chime(783.99, 0.06, 1.2);
          ctx.shake(0.12);
        }
      }
    }
    // lines of light on the ice
    for (let i = 0; i < this.leys.length; i++) {
      const l = this.leys[i];
      l.grow = Math.min(1, l.grow + dt / l.dur);
      l.mat.uniforms.uGrow.value = l.grow;
      l.mat.uniforms.uTime.value = t;
    }
    // charged chains shimmer and tremble
    for (let i = 0; i < this.chains.length; i++) {
      const c = this.chains[i];
      if (!c.charged || c.released) continue;
      c.chargeT += dt;
      c.mat.emissiveIntensity = 1.5 + Math.sin(t * 9 + c.anchor[0]) * 0.5 + Math.max(0, 1 - c.chargeT) * 2;
      c.mesh.position.x = Math.sin(t * 37 + c.anchor[1]) * 0.015;
    }

    // the seal weakens once every star shard and every windmill has sent its light
    const pr = ctx.progress;
    let mills = 0;
    for (let i = 0; i < pr.windmills.length; i++) if (pr.windmills[i]) mills++;
    if (canWeakenSeal({
      sealed: this.sealed, weak: this.weak, stars: pr.stars, litWindmills: mills, arrived: this.arrived, pendingWisps: this.wisps.length,
    })) {
      this.weaken(ctx);
    }
    const ready = this.ready;
    if (this.weakT >= 0 && this.guide.visible) {
      this.weakT += dt;
      const gA = this.sealed ? Math.min(1, this.weakT / 1.5) * (0.75 + 0.25 * Math.sin(t * 2.4)) : Math.max(0, (this.guideMat.uniforms.uA.value as number) - dt);
      this.guideMat.uniforms.uA.value = gA;
      this.guideMat.uniforms.uTime.value = t;
      if (!this.sealed && gA <= 0) this.guide.visible = false;
      if (this.sealed && Math.random() < dt * 14) {
        const a = Math.random() * Math.PI * 2, r = WORLD.guideR;
        ctx.sparkles.emit(x + Math.cos(a) * r, 0.1, z + Math.sin(a) * r, 0, 0.6 + Math.random(), 0, 1.2, 0.09, 1, 0.88, 0.6, 1, -0.2, 0.2);
      }
    }
    this.repelT = Math.max(0, this.repelT - dt * 2);

    // seal animation
    const beat = ready ? Math.pow(0.5 + 0.5 * Math.sin(t * 4.2), 3) : 0;
    this.orb.position.y = ORB_Y + Math.sin(t * 1.4) * 0.06;
    if (this.sealed) {
      this.glow.material.opacity = 0.45 + Math.sin(t * 2.1) * 0.15 + beat * 0.5;
      this.glow.scale.setScalar(5 + beat * 3);
      this.wellGlow.opacity = 0.35 + 0.15 * Math.sin(t * 1.7) + beat * 0.4;
      this.shell.rotation.y += dt * 0.2;
      for (let i = 0; i < this.swirls.length; i++) {
        const sw = this.swirls[i];
        sw.position.y = this.orb.position.y;
        sw.rotation.x += dt * (0.35 + i * 0.18);
        sw.rotation.y += dt * (0.25 - i * 0.12);
        (sw.material as MeshBasicMaterial).opacity = (this.weak ? 0.75 : 0.42) + beat * 0.3 + this.repelT * 0.5;
      }
      if (Math.random() < dt * 8) {
        const a = Math.random() * Math.PI * 2, r = 1.1 + Math.random() * 0.8;
        ctx.sparkles.emit(x + Math.cos(a) * r, this.orb.position.y + (Math.random() - 0.5) * 1.2, z + Math.sin(a) * r, -Math.sin(a) * 0.8, 0.3, Math.cos(a) * 0.8, 1.2, 0.07, 1, 0.92, 0.7, 1, 0, 0.1);
      }
    } else this.glow.material.opacity = 1;
    if (this.sealed) {
      this.pillarMat.uniforms.uA.value = 0.2 + Math.sin(t * 1.3) * 0.05 + beat * 0.35;
      this.pillarMat.uniforms.uTime.value = t;
    }

    // waves
    // the sealed orb never stops lashing out: one blade every 3.5–4.5 s until the seal breaks
    if (this.sealed) {
      this.spawnT -= dt;
      if (this.spawnT <= 0) {
        for (let i = 0; i < this.waves.length; i++) {
          const w = this.waves[i];
          if (!w.active) {
            w.active = true;
            w.r = 2.4;
            w.resolved = false;
            w.fade = 0;
            w.mesh.visible = true;
            break;
          }
        }
        this.spawnT = WAVE_GAP[0] + Math.random() * (WAVE_GAP[1] - WAVE_GAP[0]);
      }
    }
    // will-o'-wisps on the ice drifting toward the sealed light
    if (this.sealed && pd > WORLD.waveMax + 1 && Math.random() < dt * 5) {
      const dx = (x - p.x) / pd, dz = (z - p.z) / pd;
      const sx = p.x + dx * (2 + Math.random() * 6) + (Math.random() - 0.5) * 8;
      const sz = p.z + dz * (2 + Math.random() * 6) + (Math.random() - 0.5) * 8;
      ctx.sparkles.emit(sx, 0.15 + Math.random() * 0.4, sz, dx * 3.5, 0.15, dz * 3.5, 2.2, 0.1, 0.75, 0.92, 1, 0.8, 0, 0.1);
    }
    if (this.sealed && pd < WORLD.waveMax + 4) {
      if (ready) ctx.hud.hint('封印が弱まった — 光の円に沿って星のオーブを一周 (光の刃は Space で跳び越えろ)');
      else ctx.hud.hint(`封印された星のオーブ — 星のかけら ${pr.stars}/${GOALS.stars}・風車 ${mills}/${GOALS.windmills}・光の刃は Space で跳び越えろ`);
    }
    if (this.floor.visible) {
      this.floorMat.uniforms.uTime.value = t;
      const rr = this.floorMat.uniforms.uR.value as Vector4;
      const aa = this.floorMat.uniforms.uA.value as Vector4;
      const zone = (this.floorMat.uniforms.uZone.value as number) + ((this.sealed ? 1 : 0) - (this.floorMat.uniforms.uZone.value as number)) * dt;
      this.floorMat.uniforms.uZone.value = zone;
      let anyWave = false;
      for (let i = 0; i < this.waves.length; i++) {
        const w = this.waves[i];
        if (!w.active) {
          aa.setComponent(i, 0);
          continue;
        }
        anyWave = true;
        w.r += 6.5 * dt;
        w.fade = Math.min(1, w.fade + dt * 3) * (this.sealed ? 1 : Math.max(0, 1 - dt * 6));
        const life = clamp((WORLD.waveMax - w.r) / 3, 0, 1);
        const a = w.fade * life;
        w.mesh.scale.set(w.r, 1, w.r);
        w.mat.uniforms.uA.value = a * 0.9;
        w.mat.uniforms.uTime.value = t;
        rr.setComponent(i, w.r);
        aa.setComponent(i, a);
        if (w.r > WORLD.waveMax || (a <= 0.001 && w.r > 5)) {
          w.active = false;
          w.mesh.visible = false;
        }
        // collision with the player: the instant the circle closes, fading blades are harmless
        if (this.sealed && !w.resolved && a > 0.3 && Math.abs(pd - w.r) < 0.55) {
          const airborne = p.state === 'air' && p.y > JUMP_CLEAR;
          w.resolved = true;
          if (!airborne && p.invuln <= 0) {
            p.knock((p.x - x) / (pd || 1), (p.z - z) / (pd || 1), 3.6, ctx, 'wave', true);
            ctx.hud.toast('光の刃に足をすくわれた!  迫ってきたら Space のジャンプで跳び越えよう');
          } else if (airborne) {
            ctx.progress.wavesDodged++;
            p.charge = Math.min(1, p.charge + 0.15);
            ctx.addResonance(0.5);
            ctx.hud.trick('光の刃を跳び越えた!', '回避ボーナス', 0.5);
            ctx.hud.toast('光の刃を跳び越えた!  回避ボーナス  共鳴 +0.50・エッジチャージ +15%');
            ctx.audio.wavePass();
            ctx.audio.chime(1567.98, 0.06, 0.8);
            _v.set(p.x, 0.4, p.z);
            ctx.sparkles.burst(_v, 18, 3, 1.5, 0.6, 0.1, 0.7, 0.92, 1, 0.5);
          }
        }
      }
      if (!this.sealed && !anyWave && zone < 0.005) this.floor.visible = false;
    }

    // unseal choreography
    if (this.unsealT >= 0) {
      const prev = this.unsealT;
      this.unsealT += dt;
      const u = this.unsealT;
      const grow = clamp(u / 1.3, 0, 1);
      const e = 1 - Math.pow(1 - grow, 3);
      this.circle.scale.setScalar(this.circleR * e);
      this.circle.rotation.z = u * 0.12;
      const pulse = 0.85 + Math.sin(u * 5) * 0.15;
      this.circleMat.opacity = u < 7 ? e * pulse : Math.max(0.35, 1 - (u - 7) * 0.3) * pulse;
      if (prev < 1.4 && u >= 1.4) {
        this.shell.visible = false;
        this.light.color.copy(ORB_UNSEAL_LIGHT_COL);
        _v.set(x, ORB_Y, z);
        ctx.sparkles.burst(_v, 60, 7, 4, 1.4, 0.18, 1, 0.75, 0.4, 3);
        ctx.shavings.burst(_v, 40, 6, 4, 1.2, 0.14, 0.8, 0.9, 1, 9);
        ctx.audio.shatter();
        ctx.shake(0.6);
      }
      if (prev < 2.0 && u >= 2.0) {
        ctx.flash(1);
        ctx.hitstop(1);
        ctx.progress.unsealed = true;
        ctx.progress.record.unsealTime = ctx.time;
        ctx.hud.trick('封印が解けた', '霧の壁が吹き飛ぶ — 凍てつく空が目を覚ます');
        ctx.events.emit('awaken', undefined);
        onRelease();
      }
      if (u >= 1.4) {
        const k = clamp((u - 1.4) / 1.5, 0, 1);
        this.orb.position.y = ORB_Y + k * 1.8 + Math.sin(t * 1.4) * 0.08;
        for (let i = 0; i < this.swirls.length; i++) {
          const sw = this.swirls[i];
          sw.position.y = this.orb.position.y;
          sw.rotation.x += dt * (0.6 + i * 0.3);
          sw.rotation.y += dt * (0.4 - i * 0.2);
          (sw.material as MeshBasicMaterial).opacity = k * 0.8;
        }
        this.wellGlow.opacity = 0.5 + k * 0.5;
        this.orb.scale.setScalar(1 + k * 0.35);
        this.glow.position.y = this.orb.position.y;
        this.glow.scale.setScalar(5 + k * 9 + Math.sin(t * 3) * 0.6);
        this.light.intensity = 4 + k * 70;
        this.light.distance = 30 + k * 30;
        const pk = clamp((u - 2) * 1.5, 0, 1);
        const sc = 0.35 + pk * 0.65;
        this.pillar.scale.set(sc, 1, sc);
        this.pillarMat.uniforms.uA.value = u < 2 ? 0.22 : Math.max(0.22, pk * (u < 6 ? 1 : Math.max(0.45, 1 - (u - 6) * 0.2)));
        if (Math.random() < dt * 30) {
          const a = Math.random() * Math.PI * 2, r = 1 + Math.random() * 2;
          ctx.sparkles.emit(x + Math.cos(a) * r, 0.5 + Math.random() * 3, z + Math.sin(a) * r, -Math.sin(a) * 2, 1.5 + Math.random() * 2, Math.cos(a) * 2, 2.2, 0.12, 1, 0.9, 0.7, 1, -0.4, 0.3);
        }
      }
      this.pillarMat.uniforms.uTime.value = t;
    }
  }
}
