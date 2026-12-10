import './style.css';
import {
  ACESFilmicToneMapping, CircleGeometry, Color, DirectionalLight, Fog, HemisphereLight, Mesh, PCFShadowMap,
  PerspectiveCamera, PointLight, Scene, ShadowMaterial, SRGBColorSpace, Timer, Vector3, type Vector4, WebGLRenderer,
} from 'three';
import { installRadialFog, setFogParams } from './render/fog';

installRadialFog(); // must run before any material compiles

import { AudioEngine } from './core/audio';
import { type FlowKind, flowMult, linkFlow, newFlow, skyProgress, tickFlow } from './core/afterglow';
import { AFTER, RESONANCE, WORLD } from './core/config';
import { type Best, loadBest, mergeBest, saveBest } from './core/records';
import type { Ctx, Progress } from './core/context';
import { Events } from './core/events';
import { type Device, Input, isTouchDevice } from './core/input';
import { sanitizeDt } from './core/physics';
import { clamp, damp, dampAngle, lerp, smoothstep } from './core/utils';
import { Arches } from './gimmicks/arches';
import { Missions } from './gimmicks/missions';
import { RimClear } from './gimmicks/rimClear';
import { AuroraLanes } from './gimmicks/auroraLanes';
import { WindStreaks } from './gimmicks/windStreaks';
import { Awakening } from './gimmicks/awakening';
import { Birds } from './gimmicks/birds';
import { Compulsory } from './gimmicks/compulsory';
import { Constellations } from './gimmicks/constellations';
import { Shockwaves } from './gimmicks/effects';
import { ShootingStars } from './gimmicks/shootingStars';
import { WhaleSong } from './gimmicks/whaleSong';
import { FogClumps } from './gimmicks/fogClumps';
import { Orb } from './gimmicks/orb';
import { Penguins } from './gimmicks/penguins';
import { Ramps } from './gimmicks/ramps';
import { ShardManager } from './gimmicks/shards';
import { ThinIce } from './gimmicks/thinIce';
import { Windmills } from './gimmicks/windmills';
import { Player } from './player/player';
import { PAL, setMirrorVividness, shadowed } from './render/materials';
import { MirrorSystem } from './render/mirror';
import {
  makeCloudTexture, makeGrainDataURL, makeIceDetailTexture, makeMagicCircleTexture, makeThinIceTexture,
} from './render/textures';
import { Hud, type HudState } from './ui/hud';
import { Notebook } from './ui/notebook';
import { TouchControls } from './ui/touchControls';
import { areaSDF } from './world/area';
import { Boundary } from './world/boundary';
import { CloudWall } from './world/clouds';
import { Ice } from './world/ice';
import { Lakebed } from './world/lakebed';
import { Landscape } from './world/landscape';
import { ParticleSystem, Snow } from './world/particles';
import { Aurora, Sky } from './world/sky';
import { Whale } from './world/whale';

/** The key light: a low, warm sun raking across the lake from one side. */
const SUN_DIR = new Vector3(-0.5, 0.45, 0.6).normalize();
const SUN_RIGHT = new Vector3().crossVectors(new Vector3(0, 1, 0), SUN_DIR).normalize();
const SUN_UP = new Vector3().crossVectors(SUN_DIR, SUN_RIGHT).normalize();
const SHADOW_MAP = 2048;
const CAM_FOV = 40;
const _v = new Vector3();
const LANTERN_LIGHT_COL = new Color('#ffa34d');
const WHALE_LIGHT_COL = new Color('#7ff0d8');

// Blue hour: every shadow falls back to the deep dusk blue, the key light is warm.
const BASE = {
  hemiSky: new Color('#86a6d6'),
  hemiGround: PAL.dusk.clone(),
  sun: new Color('#ffb47e'),
  cloudLit: new Color('#a9bcd8'),
  cloudShade: new Color('#3a5273'),
  unsealFog: new Color('#93a8c8'),
};
// After the climax: aurora night. The warm key stays (afterglow, dimmer and rosier) and
// the fill turns aurora green — warm against cool is what gives the scene its depth.
const TW = {
  fog: new Color('#22305a'),
  hemiSky: new Color('#62c9b4'),
  hemiGround: new Color('#1c1a44'),
  sun: new Color('#ffa98c'),
  iceSky: new Color('#3a5796'),
  ice: new Color('#4aa5a6'),
  cloudLit: new Color('#b9d8e0'),
  cloudShade: new Color('#4a4f86'),
};

class Game {
  private renderer: WebGLRenderer;
  private camera: PerspectiveCamera;
  private scene = new Scene();
  private fog: Fog;
  private lakebed: Lakebed;
  private ice: Ice;
  private input = new Input();
  private audio = new AudioEngine();
  private events = new Events();
  private hud: Hud;
  private notebook: Notebook;
  private ctx: Ctx;
  private player = new Player();
  private shavings = new ParticleSystem(700, false, 14);
  private sparkles = new ParticleSystem(2400, true, 15);
  private snow = new Snow();
  private cloudWall: CloudWall;
  private sky = new Sky();
  private aurora = new Aurora();
  private whale = new Whale();
  private penguins: Penguins;
  private windmills: Windmills;
  private fogClumps: FogClumps;
  private thinIce: ThinIce;
  private arches: Arches;
  private rimClear: RimClear;
  private boundary = new Boundary();
  private ramps: Ramps;
  private orb: Orb;
  private compulsory: Compulsory;
  private birds: Birds;
  private shock: Shockwaves;
  private constellations: Constellations;
  private lanes: AuroraLanes;
  private wind: WindStreaks;
  private shootingStars: ShootingStars;
  private whaleSong: WhaleSong;
  private awakening: Awakening;
  private hemi: HemisphereLight;
  private sun: DirectionalLight;
  private lantern: PointLight;
  private timer = new Timer();
  private time = 0;
  private camYaw: number = WORLD.start.heading;
  private camTarget = new Vector3(WORLD.start.x, 0.6, WORLD.start.z - 3.2);
  private shakeAmt = 0;
  private camPitch = 0.8;
  /** the speed the camera's distance follows: eased, so a boost or a landing never pops the view */
  private camSpeed = 0;
  private flashV = 0;
  private lastFlashV = 0;
  private flashEl: HTMLElement;
  private hudState!: HudState;
  private touch!: TouchControls;
  private shownDevice: Device | null = null;
  private portrait = false;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onResize: () => void;
  private unsealK = 0;
  private started = false;
  private debug = new URLSearchParams(location.search).has('debug');
  private fpsAcc = 0;
  private fpsFrames = 0;
  private fogCol = new Color();
  private timeScale = 1;
  private slowT = 0;
  private slowScale = 1;
  private freezeT = 0;
  private trailGlow = 0;
  private clarity = 0;
  private pathT = 0;
  private playT = 0;
  /** debug photo camera: { dist, pitch, yaw? } overrides the follow camera */
  camOverride: { dist: number; pitch: number; yaw?: number } | null = null;

  constructor() {
    const canvas = document.getElementById('gl') as HTMLCanvasElement;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    // phones have very dense screens and small GPUs: render a little under native there
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouchDevice() ? 1.5 : 1.75));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping; // project rule: always filmic
    this.renderer.toneMappingExposure = 1.3;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap; // soft (PCF) shadows
    this.renderer.autoClear = false;
    this.renderer.localClippingEnabled = true; // mirror proxies are clipped at the ice plane
    this.renderer.info.autoReset = false;

    this.camera = new PerspectiveCamera(CAM_FOV, 1, 0.3, 900);
    this.fog = new Fog(PAL.fog.clone(), WORLD.fogNear, WORLD.fogFar);
    setFogParams(this.fog, WORLD.fogNear, WORLD.fogFar, WORLD.lakeRadius, 0.97);
    this.scene.fog = this.fog;
    this.lakebed = new Lakebed(this.fog);
    this.lakebed.scene.add(this.sky.mesh, this.whale.group); // sky is the backdrop of the first pass

    // lights
    this.hemi = new HemisphereLight(BASE.hemiSky.clone(), BASE.hemiGround.clone(), 1.5);
    this.sun = new DirectionalLight(BASE.sun.clone(), 3.2);
    this.sun.position.copy(SUN_DIR).multiplyScalar(90);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 220;
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.06;
    this.sun.shadow.radius = 3;
    this.lantern = new PointLight('#ffaa55', 5, 10, 1.4);
    this.scene.add(this.hemi, this.sun, this.sun.target, this.lantern);

    // overlays
    (document.querySelector('.grain') as HTMLElement).style.backgroundImage = `url(${makeGrainDataURL()})`;
    this.flashEl = document.getElementById('flash')!;
    this.hud = new Hud(document.getElementById('hud')!);
    this.touch = new TouchControls(document.getElementById('hud')!);
    this.input.touch = this.touch;

    // layers
    const mirror = new MirrorSystem();
    this.scene.add(mirror.root);
    this.scene.add(this.aurora.group, this.aurora.mirror);
    this.ice = new Ice(makeIceDetailTexture());
    this.scene.add(this.ice.mesh);
    // the key light's soft shadows fall on the ice through a shadow-only sheet
    const sheet = new Mesh(new CircleGeometry(WORLD.iceRadius, 64), new ShadowMaterial({ color: '#081424', opacity: 0.5, depthWrite: false }));
    sheet.rotation.x = -Math.PI / 2;
    sheet.position.y = 0.012;
    sheet.receiveShadow = true;
    sheet.renderOrder = 10.5;
    this.scene.add(sheet);
    const land = new Landscape();
    this.scene.add(land.terrain, land.flora, land.shore, land.shoreFlora, land.wall, land.innerShore, land.innerFlora);
    this.scene.add(this.boundary.root);
    // only what stands in or beside the lake is mirrored: the far banks and mountains
    // would show up in the ice as jagged ghosts of the fog wall
    mirror.add(land.terrain, false);
    mirror.add(land.flora, false);
    // the forest behind the wall and the wall's spires are 30 m inside the fog while the lake is sealed:
    // they (and their reflections) are only drawn once the area opens
    const outer = [land.shoreFlora, land.wall, mirror.add(land.shoreFlora, false), mirror.add(land.wall, false)];
    for (const o of outer) o.visible = false;
    this.events.on('expand', () => {
      for (const o of outer) o.visible = true;
    });
    // the old shore's trees are mirrored live: they melt away with the bank when the seal breaks
    mirror.add(land.innerFlora);
    // rim obstacles stay separate (and dynamically mirrored): they dissolve when the seal breaks
    for (const pc of land.rimIslets) for (const o of pc.objs) {
      this.scene.add(o);
      mirror.add(o);
    }
    for (const pc of land.rimBoulders) this.scene.add(...pc.objs);
    const cloudTex = makeCloudTexture();
    this.cloudWall = new CloudWall(cloudTex);
    this.scene.add(this.cloudWall.mesh);
    this.scene.add(this.shavings.points, this.sparkles.points, this.snow.points);

    this.scene.add(shadowed(this.player.model.root));
    mirror.add(this.player.model.root);

    const progress: Progress = {
      windmills: WORLD.windmills.map(() => false),
      fogCleared: WORLD.fogClumps.map(() => false),
      thinIce: WORLD.thinIce.map(() => false),
      arches: WORLD.archAngles.map(() => false),
      stars: 0,
      sealWeak: false,
      resonance: 0,
      level: 0,
      penguinsDodged: 0,
      wavesDodged: 0,
      loops: 0,
      bestJump: 0,
      mission: 0,
      unsealed: false,
      awakened: false,
      after: {
        constellations: AFTER.constellations.map(() => false), starsCaught: 0, whaleSongs: 0, laneBest: 0, laneLaps: 0, showerUntil: 0,
        skyStep: 0, flowBest: 1, consTimes: AFTER.constellations.map(() => 0),
      },
      record: {
        bestName: '', bestScore: 0, jumps: 0, goes: 0, quints: 0, sexts: 0, dodges: 0, unsealTime: 0, awakenScore: 0, path: [], ritual: [],
      },
    };

    const shards = new ShardManager();
    this.ctx = {
      scene: this.scene,
      camera: this.camera,
      mirror,
      audio: this.audio,
      hud: this.hud,
      events: this.events,
      ice: this.ice,
      shavings: this.shavings,
      sparkles: this.sparkles,
      colliders: land.colliders,
      player: this.player,
      shards,
      progress,
      time: 0,
      expanded: false,
      shake: (a) => (this.shakeAmt = Math.max(this.shakeAmt, a)),
      flash: (s) => (this.flashV = Math.max(this.flashV, s)),
      addResonance: (pts, kind) => this.addResonance(pts, kind),
      link: (kind) => void this.linkFlow(kind),
      slowmo: (scale, seconds) => {
        this.slowScale = scale;
        this.slowT = seconds;
      },
      hitstop: (k) => {
        this.freezeT = Math.max(this.freezeT, 0.05 + 0.09 * k);
        this.shakeAmt = Math.max(this.shakeAmt, 0.22 + 0.4 * k);
      },
    };

    this.penguins = new Penguins(this.ctx);
    this.windmills = new Windmills(this.ctx);
    this.fogClumps = new FogClumps(this.ctx, cloudTex);
    this.thinIce = new ThinIce(this.ctx, makeThinIceTexture());
    this.rimClear = new RimClear(this.ctx);
    for (const pc of land.rimIslets) this.rimClear.add(pc.x, pc.z, pc.objs, pc.spots);
    for (const pc of land.rimBoulders) this.rimClear.add(pc.x, pc.z, pc.objs, pc.spots, true);
    // the old shore itself: the whole snow bank and its trees, with light rising all along the old waterline
    const bankSpots = Array.from({ length: 72 }, (_, i) => {
      const a = (i / 72) * Math.PI * 2, r = WORLD.lakeRadius + 2 + (i % 3) * 4;
      return { x: Math.cos(a) * r, z: Math.sin(a) * r, r: 3, h: 2.5, rate: 0.26 };
    });
    this.rimClear.add(WORLD.lakeRadius, 0, [land.innerShore, land.innerFlora], bankSpots, true, false);
    this.arches = new Arches(this.ctx, this.rimClear);
    new Missions(this.ctx);
    this.ramps = new Ramps(this.ctx);
    this.orb = new Orb(this.ctx, makeMagicCircleTexture());
    this.compulsory = new Compulsory(this.ctx, this.orb);
    this.birds = new Birds(this.ctx);
    this.shock = new Shockwaves(this.scene);
    this.awakening = new Awakening(this.ctx, this.cloudWall, this.aurora, this.whale);
    this.lanes = new AuroraLanes(this.ctx);
    this.wind = new WindStreaks(this.ctx);
    this.constellations = new Constellations(this.ctx);
    this.shootingStars = new ShootingStars(this.ctx);
    this.whaleSong = new WhaleSong(this.ctx, this.whale);

    this.events.on('land', (e) => {
      const awake = this.ctx.progress.awakened;
      if (e.rotations >= 2) this.shock.spawn(e.x, e.z, 3 + e.rotations * 1.6 + (e.rotations >= 5 ? 8 : 0), e.rotations, awake);
      if (e.rotations >= 5) {
        const six = e.rotations >= 6;
        this.ctx.hitstop(1);
        this.shock.spawn(e.x, e.z, six ? 30 : 22, e.rotations, awake);
        _v.set(e.x, 0.3, e.z);
        this.sparkles.burst(_v, six ? 120 : 90, six ? 11 : 9, 5, 1.6, 0.2, 0.6, 1, 0.8, 1);
        if (six) this.sparkles.burst(_v, 70, 7, 8, 2, 0.18, 0.78, 0.6, 1, 1);
      }
    });

    this.notebook = new Notebook(document.getElementById('app')!, () => ({
      progress: this.ctx.progress, px: this.player.x, pz: this.player.z, heading: this.player.heading, expanded: this.ctx.expanded, device: this.input.device,
      best: this.best,
    }));
    this.hudState = { bigJump: 0, device: this.input.device, progress, flowMult: 1, flowK: 0, charge: { value: 0, held: false, kept: false, x: 0, y: 0, scale: 1 } };
    // keep the personal bests if the page is closed or put away mid-run
    window.addEventListener('pagehide', () => this.syncBest());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.syncBest();
    });
    this.hud.onBook = () => this.toggleBook();
    this.hud.onMute = () => this.toggleMute();
    this.input.onFirstGesture = () => this.start();
    this.onKeyDown = (e) => {
      if (e.code === 'F3') {
        e.preventDefault();
        this.debug = !this.debug;
        this.hud.setFps(this.debug ? '…' : null);
      }
      if (e.code === 'KeyH') this.hud.guideVisible = !this.hud.guideVisible;
    };
    this.onResize = () => this.resize();
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('resize', this.onResize);
    this.resize();
    this.timer.connect(document);
    setTimeout(() => document.getElementById('intro')?.classList.add('gone'), 10000);
    this.applyDevice();
    this.hud.toast('W で漕ぎ出そう — M で凍湖のノートを開く');
    if (this.debug) (window as unknown as { __game: Game }).__game = this;
    this.warmUp();
  }

  /**
   * Build every shader program behind the title, then start the loop. A material first drawn mid-run
   * (a hidden effect, a bank coming into view, the first landing ring) would otherwise stall that
   * frame: once to compile, and once more for the round trip to the GPU that fetches its uniforms.
   */
  private warmUp(): void {
    const r = this.renderer;
    let running = false;
    const begin = (): void => {
      if (running) return;
      running = true;
      // the first use of a program asks the GPU for its uniforms and attributes: ask now, not mid-frame
      for (const p of r.info.programs ?? []) {
        p.getUniforms();
        p.getAttributes();
      }
      r.setAnimationLoop(() => this.frame());
    };
    Promise.all([r.compileAsync(this.lakebed.scene, this.camera), r.compileAsync(this.scene, this.camera)]).then(begin, begin);
    setTimeout(begin, 6000); // never wait for ever on a driver that does not report back
  }

  private start(): void {
    this.audio.start();
    if (this.started) return;
    this.started = true;
    document.getElementById('intro')?.classList.add('gone');
  }

  /** Keyboard, gamepad or touch: show the matching controls and wording. */
  private applyDevice(): void {
    const d = this.input.device;
    if (d === this.shownDevice) return;
    this.shownDevice = d;
    this.hud.device = d;
    document.getElementById('app')!.classList.toggle('touch', d === 'touch');
    if (d !== 'touch') this.touch.release();
    const tip = document.querySelector('#intro .i4');
    if (tip) tip.textContent = d === 'touch' ? '画面にタッチすると、はじまります（音が鳴ります）' : 'クリック / 何かキーを押すと音が鳴ります';
  }

  private toggleMute(): void {
    this.audio.setMuted(!this.audio.muted);
    this.hud.setMuted(this.audio.muted);
  }

  private toggleBook(): void {
    this.syncBest(); // the notebook shows the records as they stand right now
    this.notebook.toggle();
    if (this.notebook.open) this.hud.guideVisible = false;
  }

  private addResonance(pts: number, kind?: FlowKind): void {
    const p = this.ctx.progress;
    let gain = pts;
    if (kind && p.awakened) {
      const mult = this.linkFlow(kind);
      if (mult > 1) {
        gain = pts * mult;
        this.hud.flowBonus(mult, gain - pts);
      }
    }
    p.resonance += gain;
    this.hud.pulseScore();
    // the sky keeps waking with what is earned on the open lake (announced a beat later: see step())
    if (p.awakened) {
      const reached = skyProgress(p.resonance - p.record.awakenScore).step;
      while (p.after.skyStep < reached) {
        p.after.skyStep++;
        if (!this.skyQueue.length) this.skyHold = 1.3;
        this.skyQueue.push(p.after.skyStep);
      }
    }
    const lvl = p.resonance >= RESONANCE.goal ? 3 : p.resonance >= RESONANCE.vivid ? 2 : p.resonance >= RESONANCE.melody ? 1 : 0;
    while (p.level < lvl) {
      p.level++;
      this.audio.resonanceUp(p.level);
      if (p.level === 1) {
        this.audio.setMelody(true);
        this.hud.toast('共鳴 10 — 透明な旋律が重なり、ブレードの軌跡が淡く光りはじめた');
      } else if (p.level === 2) {
        setMirrorVividness(1);
        this.hud.toast('共鳴 20 — 氷の映り込みが鮮やかに。エッジチャージが速くなり、4回転が狙いやすい');
      } else if (p.level === 3) {
        this.hud.toast('共鳴 30 — 氷全体が歌いはじめた');
      }
    }
  }

  /**
   * A trick of `kind` on the woken lake: carry the flow on (a different kind in time
   * raises the multiplier). Returns the multiplier now in force.
   */
  private linkFlow(kind: FlowKind): number {
    const ctx = this.ctx, pr = ctx.progress, p = this.player;
    if (!pr.awakened) return 1;
    const ev = linkFlow(this.flow, kind);
    const mult = flowMult(this.flow.chain);
    if (ev !== 'rise') return mult;
    pr.after.flowBest = Math.max(pr.after.flowBest, mult);
    this.hud.flowPop();
    this.audio.chime(783.99 * Math.pow(1.0595, this.flow.chain * 1.5), 0.06, 1.3);
    _v.set(p.x, 0.5 + p.y, p.z);
    this.sparkles.burst(_v, 10 + this.flow.chain * 3, 3, 4, 0.9, 0.14, 0.5, 1, 0.85, 1.5);
    if (mult >= AFTER.flow.max) {
      // milestone: the flow at its height — hit-stop + shake + particles + sound + a word on the HUD
      ctx.hitstop(0.4);
      this.sparkles.burst(_v, 50, 6, 7, 1.4, 0.17, 1, 0.86, 0.5, 1.5);
      [1046.5, 1318.5, 1567.98].forEach((f, i) => this.audio.chime(f, 0.07, 2, 0.05 + i * 0.07));
      this.hud.toast(`流れ ×${mult.toFixed(2)} — 最高潮!  別の技をつなぎつづければ保てる`);
    } else if (!this.flowTaught) {
      this.flowTaught = true;
      this.hud.toast(`流れ ×${mult.toFixed(2)} — 別の技につなぐたびに共鳴の倍率が上がる (${AFTER.flow.window}秒以内)`);
    }
    return mult;
  }

  /** The sky wakes one step further (see AFTER.sky): what is seen and heard changes from here on. */
  private skyUp(step: number): void {
    const ctx = this.ctx, p = this.player;
    const def = AFTER.sky[step - 1];
    this.skyShown = step;
    this.skyPulse = 1;
    this.audio.setSkyStep(step);
    this.hud.trick(`空の目覚め ${step} / ${AFTER.sky.length}`, `${def.name} — ${def.what}`);
    // milestone: hit-stop + shake + particles + sound
    ctx.hitstop(0.6 + step * 0.1);
    ctx.flash(0.16 + step * 0.05);
    this.audio.skyUp(step);
    // light rising off the ice all around her, aurora and star gold
    const n = 18 + step * 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, r = 3 + (i % 3) * 2.5;
      _v.set(p.x + Math.cos(a) * r, 0.2, p.z + Math.sin(a) * r);
      if (i % 2) this.sparkles.burst(_v, 5, 1.2, 9, 2, 0.17, 0.5, 1, 0.85, 0.6);
      else this.sparkles.burst(_v, 5, 1.2, 8, 2.2, 0.16, 1, 0.86, 0.5, 0.6);
    }
  }

  /** This visit so far, in the shape of the stored record. */
  private runBest(): Best {
    const pr = this.ctx.progress, a = pr.after;
    return {
      resonance: Math.round(pr.resonance * 100) / 100,
      sky: a.skyStep,
      flow: a.flowBest > 1 ? a.flowBest : 0,
      jumpScore: Math.round(pr.record.bestScore * 100) / 100,
      jumpName: pr.record.bestName,
      lane: a.laneBest,
      stars: a.starsCaught,
      unseal: pr.unsealed ? Math.round(pr.record.unsealTime * 10) / 10 : 0,
      cons: a.consTimes.map((t) => Math.round(t * 10) / 10),
    };
  }

  /** Fold this visit into the stored personal bests; a record from an earlier visit that falls is announced once. */
  private syncBest(): void {
    const { best, improved } = mergeBest(this.best, this.runBest());
    if (!improved.length) return;
    Object.assign(this.best, best); // the notebook holds on to this object
    saveBest(this.best);
    const was = this.bestBefore;
    for (const k of improved) {
      if (this.bestTold.has(k)) continue;
      let text = '';
      if (k === 'resonance' && was.resonance > 0) text = `共鳴 ${was.resonance.toFixed(2)} を超えた`;
      else if (k === 'flow' && was.flow > 0) text = `流れ ×${best.flow.toFixed(2)}`;
      else if (k === 'jumpScore' && was.jumpScore > 0) text = `ベストジャンプ ${best.jumpName}  ${best.jumpScore.toFixed(2)}`;
      else if (k === 'lane' && was.lane > 0) text = `オーロラの道 ${best.lane} m`;
      else if (k === 'stars' && was.stars > 0) text = `流れ星 ${best.stars} 個`;
      else if (k === 'unseal' && was.unseal > 0) text = `凍てつく空が目を覚ますまで ${Math.floor(best.unseal / 60)}分${String(Math.floor(best.unseal % 60)).padStart(2, '0')}秒`;
      else if (k.startsWith('cons')) {
        const i = Number(k.slice(4));
        if (was.cons[i] > 0) text = `${AFTER.constellations[i].name} ${best.cons[i].toFixed(1)} 秒`;
      }
      if (!text) continue;
      this.bestTold.add(k);
      this.bestQueue.push(`自己ベスト更新 — ${text}`);
    }
  }

  private resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.portrait = h > w * 1.15;
    // a phone held upright: widen the lens so the view to the sides stays as wide as on a square screen
    this.camera.fov = w >= h ? CAM_FOV : Math.min(66, (2 * Math.atan(Math.tan((CAM_FOV * Math.PI) / 360) * (h / w)) * 180) / Math.PI);
    this.camera.updateProjectionMatrix();
    const scale = (h * this.renderer.getPixelRatio()) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    this.shavings.setScale(scale);
    this.sparkles.setScale(scale);
  }

  private frame(): void {
    this.timer.update();
    const rawDt = this.timer.getDelta();
    const dt = sanitizeDt(rawDt);
    this.input.update();
    this.applyDevice();
    const a = this.input.a;
    if (a.anyPressed && !this.started) this.start();
    if (a.mapPressed) this.toggleBook();
    if (a.mutePressed) this.toggleMute();
    this.notebook.update(dt);

    // hit-stop (milestones) takes priority over slow motion (quint landing)
    if (this.freezeT > 0) {
      this.freezeT -= dt;
      this.timeScale = this.freezeT > 0 ? 0.03 : this.slowT > 0 ? this.slowScale : 1;
    } else if (this.slowT > 0) {
      this.slowT -= dt;
      this.timeScale = this.slowScale;
    } else this.timeScale = damp(this.timeScale, 1, 5, dt);

    if (!this.notebook.open) this.step(dt * this.timeScale, dt);

    this.render();
    if (this.debug) {
      this.fpsAcc += rawDt;
      this.fpsFrames++;
      if (this.fpsAcc > 0.5) {
        const info = this.renderer.info;
        this.hud.setFps(`${Math.round(this.fpsFrames / this.fpsAcc)} fps · ${info.render.calls} calls · ${Math.round(info.render.triangles / 1000)}k tris`);
        this.fpsAcc = 0;
        this.fpsFrames = 0;
      }
    }
  }

  private step(dt: number, realDt: number): void {
    const ctx = this.ctx;
    this.time += dt;
    ctx.time = this.time;
    const p = this.player;

    p.update(dt, this.input.a, ctx);
    this.ramps.update(ctx);
    this.penguins.update(dt, ctx);
    this.windmills.update(dt, ctx);
    this.fogClumps.update(dt, ctx);
    this.thinIce.update(dt, ctx);
    this.arches.update(ctx);
    this.orb.update(dt, ctx, () => this.birds.release(ctx));
    this.compulsory.update(dt);
    this.birds.update(dt, ctx);
    ctx.shards.update(dt, ctx);
    this.shock.update(dt);
    this.awakening.update(dt);
    this.rimClear.update(dt, ctx);
    this.lanes.update(dt, ctx);
    this.wind.update(dt, ctx);
    this.constellations.update(dt, ctx);
    this.shootingStars.update(dt, ctx);
    this.whaleSong.update(dt, ctx);

    // flow: the time to link the next trick runs down (game time: a hit-stop does not eat it)
    if (tickFlow(this.flow, dt)) {
      this.hud.flowPop(true);
      this.audio.chime(392, 0.04, 1.2);
    }
    this.hudState.flowMult = flowMult(this.flow.chain);
    this.hudState.flowK = this.flow.t / AFTER.flow.window;
    // a new step of the sky is announced a beat after the trick that earned it, so both can be read
    if (this.skyQueue.length) {
      this.skyHold -= dt;
      if (this.skyHold <= 0) {
        this.skyUp(this.skyQueue.shift()!);
        this.skyHold = 2.8;
      }
    }
    // personal bests: saved as they fall, announced one at a time
    this.bestT -= realDt;
    if (this.bestT <= 0) {
      this.bestT = 2;
      this.syncBest();
    }
    this.bestSayT -= realDt;
    if (this.bestQueue.length && this.bestSayT <= 0) {
      this.bestSayT = 4.4;
      this.hud.toast(this.bestQueue.shift()!);
      this.audio.chime(1318.5, 0.06, 1.8);
      this.audio.chime(1760, 0.05, 2, 0.1);
    }
    // the wall's light comes up as the old shore melts
    this.boundary.update(this.time, smoothstep(1.0, 3.4, this.rimClear.time));
    this.whale.update(dt, this.time, p.x, p.z, p.vx, p.vz);
    this.shavings.update(dt);
    this.sparkles.update(dt);
    this.lakebed.update(this.time);

    this.atmosphere(dt);

    // contact shadows on the ice (every grounded thing gets one)
    const ice = this.ice;
    ice.beginShadows();
    ice.addShadow(p.x, p.z, 0.8 + p.y * 0.2, 0.75 / (1 + p.y * 0.7));
    this.penguins.addShadows(ice);
    this.windmills.addShadows(ice);
    this.arches.addShadows(ice);
    this.orb.addShadows(ice);
    this.ramps.addShadows(ice, p.x, p.z);
    ice.update(dt, this.time, p.x, p.z);

    this.updateCamera(realDt);
    this.snow.update(this.time, this.camTarget.x, this.camTarget.z, this.shavings.material.uniforms.uScale.value);
    ctx.mirror.update();
    this.audio.update(p.speed, p.slip, p.grounded, p.state === 'spin' ? p.spinRate : 0, p.visualYaw, p.brake);
    // edge-charge arc: beside her body on screen, sized with her (the camera has just been placed)
    const ch = this.hudState.charge;
    ch.value = p.jumpCharge(ctx.time);
    ch.held = p.drift;
    ch.kept = !p.drift && ch.value > p.charge + 1e-6;
    if (ch.held || ch.value >= 0.02) {
      this.camera.updateMatrixWorld();
      const w = window.innerWidth, h = window.innerHeight;
      _v.set(p.x, p.y + 1.75, p.z).project(this.camera);
      const top = (0.5 - _v.y * 0.5) * h;
      _v.set(p.x, p.y, p.z).project(this.camera);
      const foot = (0.5 - _v.y * 0.5) * h;
      _v.set(p.x, p.y + 1.1, p.z).project(this.camera);
      ch.x = (_v.x * 0.5 + 0.5) * w;
      ch.y = (0.5 - _v.y * 0.5) * h;
      // sized with her, but never so small that the ticks cannot be read (a phone gets a smaller floor)
      ch.scale = clamp(Math.abs(foot - top) / 110, clamp(Math.min(w, h) / 620, 0.68, 1), 1.5);
    }
    this.hudState.bigJump = p.sextReady(ctx) ? 6 : p.quintReady(ctx) ? 5 : 0;
    this.touch.setBigJump(this.hudState.bigJump);
    this.hudState.device = this.input.device;
    this.hud.update(realDt, this.hudState);

    // skating path record (for the notebook)
    this.pathT += dt;
    const path = ctx.progress.record.path;
    if (this.pathT > 0.35 && path.length < 12000) {
      this.pathT = 0;
      const n = path.length;
      if (n < 2 || Math.hypot(p.x - path[n - 2], p.z - path[n - 1]) > 1) path.push(+p.x.toFixed(1), +p.z.toFixed(1));
    }
    if (p.speed > 1) this.playT += realDt;
    if (this.playT > 45 && this.hud.guideVisible && !this.guideHidden) {
      this.guideHidden = true;
      this.hud.guideVisible = false;
    }

    if (this.flashV > 0 || this.lastFlashV > 0) {
      this.flashV = Math.max(0, this.flashV - realDt * 0.9);
      if (this.flashV !== this.lastFlashV) {
        this.lastFlashV = this.flashV;
        this.flashEl.style.opacity = String(this.flashV);
      }
    }
  }
  private guideHidden = false;
  // ---- the score on the woken lake: flow, the waking sky, personal bests
  private flow = newFlow();
  private flowTaught = false;
  /** sky steps reached but not yet announced, and the pause before the next announcement */
  private skyQueue: number[] = [];
  private skyHold = 0;
  /** the step the sky is drawn at (follows the announcements), its eased value and the surge */
  private skyShown = 0;
  private skyK = 0;
  private skyPulse = 0;
  private best: Best = loadBest();
  /** the records as they stood when this visit began — only beating one of these is news */
  private bestBefore: Best = { ...this.best, cons: this.best.cons.slice() };
  private bestTold = new Set<string>();
  private bestQueue: string[] = [];
  private bestT = 2;
  private bestSayT = 0;

  /** Blue-hour → aurora-night palette, fog tint, the heroine's lantern and the light pools on the ice. */
  private atmosphere(dt: number): void {
    const ctx = this.ctx;
    const p = this.player;
    if (ctx.progress.unsealed) this.unsealK = Math.min(1, this.unsealK + dt * 0.3);
    const aw = this.awakening.awakeK;

    this.hemi.color.copy(BASE.hemiSky).lerp(TW.hemiSky, aw);
    this.hemi.groundColor.copy(BASE.hemiGround).lerp(TW.hemiGround, aw);
    // how far the sky has woken (0..4, eased) and the surge at the moment a step is reached
    this.skyK = damp(this.skyK, this.skyShown, 0.7, dt);
    this.skyPulse = damp(this.skyPulse, 0, 1.1, dt);
    const sk = this.skyK;
    this.aurora.setRich(sk, this.skyPulse);
    this.hemi.intensity = lerp(1.5, 1.2, aw) + this.unsealK * 0.1 + (sk * 0.035 + this.skyPulse * 0.25) * aw;
    this.sun.color.copy(BASE.sun).lerp(TW.sun, aw);
    this.sun.intensity = lerp(3.2, 2.2, aw);
    this.fogCol.copy(PAL.fog).lerp(BASE.unsealFog, this.unsealK * 0.5 * (1 - aw)).lerp(TW.fog, aw);
    this.fog.color.copy(this.fogCol);
    const fp = this.awakening.fogParams();
    setFogParams(this.fog, fp.near, fp.far, fp.wallR, fp.wallK);
    this.sky.material.uniforms.uFog.value.copy(this.fogCol);
    this.sky.material.uniforms.uAwake.value = aw;
    this.sky.material.uniforms.uTime.value = this.time;
    this.sky.material.uniforms.uRiver.value = clamp(sk - 1, 0, 1);
    this.sky.material.uniforms.uFull.value = clamp(sk - 3, 0, 1);
    this.sky.mesh.position.copy(this.camera.position);

    const iu = this.ice.material.uniforms;
    (iu.uSkyColor.value as Color).copy(PAL.sky).lerp(TW.iceSky, aw);
    (iu.uIceColor.value as Color).copy(PAL.ice).lerp(TW.ice, aw * 0.5);
    (iu.uSunColor.value as Color).copy(this.sun.color);
    iu.uAurora.value = smoothstep(1.5, 6.5, this.awakening.t) * (this.awakening.active ? 1 : 0);
    iu.uAwake.value = aw;
    (iu.uSky.value as Vector4).set(clamp(sk, 0, 1), clamp(sk - 1, 0, 1), clamp(sk - 2, 0, 1), clamp(sk - 3, 0, 1));
    iu.uSkyPulse.value = this.skyPulse;
    this.trailGlow = damp(this.trailGlow, ctx.progress.awakened ? 1 + 0.35 * clamp(sk - 2, 0, 1) : ctx.progress.level >= 1 ? 0.4 : 0, 1.5, dt);
    iu.uTrailGlow.value = this.trailGlow;
    this.clarity = damp(this.clarity, ctx.progress.level >= 2 ? 1 : 0, 1.2, dt);
    iu.uClarity.value = this.clarity;

    const cu = this.cloudWall.material.uniforms;
    (cu.uLit.value as Color).copy(BASE.cloudLit).lerp(TW.cloudLit, aw);
    (cu.uShade.value as Color).copy(BASE.cloudShade).lerp(TW.cloudShade, aw);
    this.fogClumps.set.material.uniforms.uDark.value = aw * 0.25;

    // the heroine's lantern: a small warm pool that travels with her through the blue
    p.model.root.updateMatrixWorld(true);
    p.model.lanternGlow.getWorldPosition(_v);
    this.lantern.position.copy(_v);
    const flick = 1 + Math.sin(this.time * 11) * 0.05 + Math.sin(this.time * 27) * 0.04;
    this.lantern.intensity = 5 * flick;
    p.model.lanternGlow.material.opacity = 0.55 * flick;
    this.ice.setLight(0, _v.x, _v.z, 0.42 * flick, 3.6, LANTERN_LIGHT_COL);
    this.orb.applyLights(this.ice);
    this.windmills.applyLights(this.ice, this.time);
    this.ice.setLight(6, this.whale.lightX, this.whale.lightZ, this.whale.glow * 0.75, 10, WHALE_LIGHT_COL);
    this.constellations.applyLights(this.ice, this.time);
    this.shootingStars.applyLights(this.ice);
    this.whaleSong.applyLights(this.ice);
  }

  private updateCamera(dt: number): void {
    const p = this.player;
    if (p.speed > 2.5 && (p.state === 'skate' || p.state === 'stumble')) {
      const velYaw = Math.atan2(p.vx, p.vz);
      this.camYaw = dampAngle(this.camYaw, velYaw, 0.9 * clamp(p.speed / 8, 0.3, 1), dt);
    }
    const zoom = this.awakening.zoom;
    const lead = 0.34; // look a little ahead along the direction of travel
    // keep the skater in the lower-middle of the frame; on an upright phone the lower third
    // belongs to the thumbs and the messages, so she rides nearer the centre there
    const ahead = 3.2 * (1 - zoom) * (this.portrait ? 0.2 : 1);
    const ax = Math.sin(this.camYaw) * ahead, az = Math.cos(this.camYaw) * ahead;
    this.camTarget.x = damp(this.camTarget.x, p.x + p.vx * lead + ax, 6, dt);
    this.camTarget.z = damp(this.camTarget.z, p.z + p.vz * lead + az, 6, dt);
    this.camTarget.y = damp(this.camTarget.y, 0.6 + p.y * 0.35 + zoom * 6, 6, dt);
    this.camSpeed = damp(this.camSpeed, Math.min(p.speed, 18), 3.5, dt);
    let dist = 20 + this.camSpeed * 0.32 + zoom * 34;
    const ov = this.camOverride;
    if (ov) {
      dist = ov.dist;
      if (ov.yaw !== undefined) this.camYaw = ov.yaw;
      this.camTarget.set(p.x, 0.8, p.z);
    }
    const fx = Math.sin(this.camYaw), fz = Math.cos(this.camYaw);
    // near the shore, tilt towards top-down so the camera never sits among the shore trees
    const bx = this.camTarget.x - fx * dist * 0.67, bz = this.camTarget.z - fz * dist * 0.67;
    const sd = areaSDF(bx, bz, this.ctx.expanded);
    let wantPitch = lerp(0.8, 1.32, clamp((sd + 5) / 10, 0, 1));
    wantPitch = lerp(wantPitch, 0.42, zoom); // reveal: look out at the aurora & mountains
    this.camPitch = ov ? ov.pitch : damp(this.camPitch, wantPitch, 3, dt);
    const pitch = this.camPitch;
    const c = this.camera;
    c.position.set(
      this.camTarget.x - fx * dist * Math.cos(pitch),
      this.camTarget.y + dist * Math.sin(pitch),
      this.camTarget.z - fz * dist * Math.cos(pitch),
    );
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 1.6);
    const s = this.shakeAmt * this.shakeAmt;
    c.position.x += (Math.random() - 0.5) * s;
    c.position.y += (Math.random() - 0.5) * s;
    c.position.z += (Math.random() - 0.5) * s;
    c.lookAt(this.camTarget);

    // the shadow frustum follows the view, snapped to whole texels so edges never crawl
    const half = 38 + zoom * 70;
    const sc = this.sun.shadow.camera;
    if (sc.right !== half) {
      sc.left = sc.bottom = -half;
      sc.right = sc.top = half;
      sc.updateProjectionMatrix();
    }
    const texel = (half * 2) / SHADOW_MAP;
    _v.set(this.camTarget.x, 0, this.camTarget.z);
    const a = Math.round(_v.dot(SUN_RIGHT) / texel) * texel, b = Math.round(_v.dot(SUN_UP) / texel) * texel, d = _v.dot(SUN_DIR);
    this.sun.target.position.set(0, 0, 0).addScaledVector(SUN_RIGHT, a).addScaledVector(SUN_UP, b).addScaledVector(SUN_DIR, d);
    this.sun.position.copy(this.sun.target.position).addScaledVector(SUN_DIR, 110);
  }

  private render(): void {
    const r = this.renderer;
    r.info.reset();
    r.setClearColor(this.fog.color, 1);
    r.clear();
    r.render(this.lakebed.scene, this.camera); // layer 1: lake bed (+ ice whale)
    r.clearDepth();
    r.render(this.scene, this.camera); // layers 2-6: sky, reflections, ice, world
  }

  /** Cleanly tear down listeners, animation loop, audio and GPU resources. */
  dispose(): void {
    this.renderer.setAnimationLoop(null);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('resize', this.onResize);
    this.input.dispose();
    this.audio.dispose();
    this.ice.dispose();
    const disposedGeo = new Set<unknown>();
    const disposedMat = new Set<unknown>();
    const cleanup = (root: Scene) => {
      root.traverse((o) => {
        const mesh = o as { geometry?: { dispose(): void }; material?: { dispose(): void } | { dispose(): void }[] };
        if (mesh.geometry && !disposedGeo.has(mesh.geometry)) {
          disposedGeo.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        if (mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if (!disposedMat.has(m)) {
              disposedMat.add(m);
              m.dispose();
            }
          }
        }
      });
    };
    cleanup(this.lakebed.scene);
    cleanup(this.scene);
    this.renderer.dispose();
  }
}

new Game();
