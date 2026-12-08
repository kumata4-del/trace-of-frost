import type { JumpType } from './config';

export interface GameEvents {
  land: { rotations: number; goe: boolean; type: JumpType; score: number; x: number; z: number };
  takeoff: { rotations: number; type: JumpType };
  boost: { tier: number; amount: number };
  hit: { x: number; z: number; reason: string };
  loop: {
    pts: { x: number; z: number }[];
    area: number;
    circularity: number;
    cx: number;
    cz: number;
    radius: number;
  };
  unseal: { x: number; z: number; radius: number; loop: { x: number; z: number }[] };
  awaken: void;
  /** the climax opens the outer corridors: every rim obstacle dissolves */
  expand: void;
  mission: { index: number };
  /** a seal condition was met at (x, z): a star shard collected or a windmill lit */
  clear: { kind: 'star' | 'mill'; x: number; z: number };
  resonance: { total: number; level: number };
  progress: void;
}

type Handler<T> = (d: T) => void;

export class Events {
  private map = new Map<keyof GameEvents, Handler<unknown>[]>();
  on<K extends keyof GameEvents>(name: K, h: Handler<GameEvents[K]>): void {
    const list = this.map.get(name) ?? [];
    list.push(h as Handler<unknown>);
    this.map.set(name, list);
  }
  emit<K extends keyof GameEvents>(name: K, data: GameEvents[K]): void {
    const list = this.map.get(name);
    if (list) for (const h of list) h(data);
  }
}
