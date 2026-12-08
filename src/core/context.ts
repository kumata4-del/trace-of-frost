import type { PerspectiveCamera, Scene } from 'three';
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
  /** 0 = bright, 1 = fully dark (computed each frame). */
  darkness: number;
  /** the outer corridors are open (set during the climax). */
  expanded: boolean;
  shake(amount: number): void;
  flash(strength: number): void;
  /** add resonance points (jump scores, dodges). */
  addResonance(points: number): void;
  /** brief slow motion (time scale, real seconds). */
  slowmo(scale: number, seconds: number): void;
  /** milestone punctuation: a split-second freeze plus a light camera shake. strength 0..1 */
  hitstop(strength: number): void;
}
