import type { PerspectiveCamera, Scene } from 'three';
import type { FlowKind } from './afterglow';
import type { AudioEngine } from './audio';
import type { Events } from './events';
import type { MirrorSystem } from '../render/mirror';
import type { Ice } from '../world/ice';
import type { ParticleSystem } from '../world/particles';
import type { Collider } from '../world/landscape';
import type { Player } from '../player/player';
import type { Hud } from '../ui/hud';
import type { ShardManager } from '../gimmicks/shards';

export interface RunRecord {
  bestName: string;
  bestScore: number;
  jumps: number;
  goes: number;
  quints: number;
  sexts: number;
  dodges: number;
  unsealTime: number;
  awakenScore: number;
  /** sampled skating path, flat [x0,z0,x1,z1,…] */
  path: number[];
  ritual: { x: number; z: number }[];
}

export interface Progress {
  windmills: boolean[];
  fogCleared: boolean[];
  thinIce: boolean[];
  arches: boolean[];
  /** star shards collected (2 from the fog clouds + 3 from under the thin ice) */
  stars: number;
  /** every star and windmill is done: the chains broke, the guide ring shows */
  sealWeak: boolean;
  resonance: number;
  level: number; // 0..3 (10 / 20 / 30 pt)
  penguinsDodged: number;
  wavesDodged: number;
  loops: number;
  bestJump: number;
  /** jump missions cleared so far (0..MISSIONS.length); the next one is MISSIONS[mission] */
  mission: number;
  unsealed: boolean;
  awakened: boolean;
  /** what has been done on the woken lake (see AFTER in config.ts) */
  after: {
    constellations: boolean[];
    starsCaught: number;
    whaleSongs: number;
    /** longest unbroken run along an aurora lane (m) */
    laneBest: number;
    laneLaps: number;
    /** ctx.time until which the meteor shower lasts */
    showerUntil: number;
    /** how far the sky has woken, 0..AFTER.sky.length */
    skyStep: number;
    /** highest flow multiplier reached (1 = never raised) */
    flowBest: number;
    /** fastest drawing of each constellation this visit (s, 0 = not drawn) */
    consTimes: number[];
  };
  record: RunRecord;
}

export interface Ctx {
  scene: Scene;
  camera: PerspectiveCamera;
  mirror: MirrorSystem;
  audio: AudioEngine;
  hud: Hud;
  events: Events;
  ice: Ice;
  shavings: ParticleSystem;
  sparkles: ParticleSystem;
  colliders: Collider[];
  player: Player;
  shards: ShardManager;
  progress: Progress;
  time: number;
  /** the outer lake is open (set during the climax). */
  expanded: boolean;
  shake(amount: number): void;
  flash(strength: number): void;
  /**
   * Add resonance points (jump scores, dodges). On the woken lake a `kind` makes the
   * trick part of the flow: it links to the previous one and is paid at the flow multiplier.
   */
  addResonance(points: number, kind?: FlowKind): void;
  /** A step of a longer trick (a constellation star, 100 m of lane): links the flow without points. */
  link(kind: FlowKind): void;
  /** brief slow motion (time scale, real seconds). */
  slowmo(scale: number, seconds: number): void;
  /** milestone punctuation: a split-second freeze plus a light camera shake. strength 0..1 */
  hitstop(strength: number): void;
}
