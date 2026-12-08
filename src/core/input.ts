import { clamp } from './utils';

export type Device = 'kb' | 'pad';

/** Unified action state from keyboard + Gamepad API. */
export interface Actions {
  steer: number; // -1 left .. +1 right
  push: number; // 0..1
  brake: number; // 0..1
  edge: boolean;
  jump: boolean;
  jumpPressed: boolean;
  spin: boolean;
  spinPressed: boolean;
  bauer: boolean;
  flipPressed: boolean; // three-turn: forward <-> backward
  mapPressed: boolean;
  mutePressed: boolean;
  anyPressed: boolean;
}

const GAME_KEYS = new Set([
  'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'KeyE', 'KeyC', 'KeyM', 'KeyF',
]);

export class Input {
  device: Device = 'kb';
  readonly a: Actions = {
    steer: 0, push: 0, brake: 0, edge: false, jump: false, jumpPressed: false, spin: false,
    spinPressed: false, bauer: false, flipPressed: false, mapPressed: false, mutePressed: false, anyPressed: false,
  };
  private keys = new Set<string>();
  private pressed = new Set<string>();
  private padPrev: boolean[] = [];
  onFirstGesture: (() => void) | null = null;

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (GAME_KEYS.has(e.code)) e.preventDefault();
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
      this.device = 'kb';
      this.onFirstGesture?.();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    window.addEventListener('pointerdown', (e) => {
      this.onFirstGesture?.();
      const t = e.target as HTMLElement | null;
      if (e.button === 2 && t?.id === 'gl') this.pressed.add('Mouse2');
    });
    window.addEventListener('contextmenu', (e) => {
      if ((e.target as HTMLElement | null)?.id === 'gl') e.preventDefault();
    });
  }

  private k(...codes: string[]): boolean {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }
  private p(...codes: string[]): boolean {
    for (const c of codes) if (this.pressed.has(c)) return true;
    return false;
  }

  update(): void {
    const a = this.a;
    let steer = (this.k('KeyD', 'ArrowRight') ? 1 : 0) - (this.k('KeyA', 'ArrowLeft') ? 1 : 0);
    let push = this.k('KeyW', 'ArrowUp') ? 1 : 0;
    let brake = this.k('KeyS', 'ArrowDown') ? 1 : 0;
    let edge = this.k('ShiftLeft', 'ShiftRight');
    let jump = this.k('Space');
    let jumpPressed = this.p('Space');
    let spin = this.k('KeyE');
    let spinPressed = this.p('KeyE');
    let bauer = this.k('KeyC');
    let flipPressed = this.p('KeyF', 'Mouse2');
    let mapPressed = this.p('KeyM');
    const mutePressed = this.p('KeyN');
    let anyPressed = this.pressed.size > 0;

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const b = (i: number) => !!pad.buttons[i]?.pressed;
      const bv = (i: number) => pad.buttons[i]?.value ?? 0;
      const edgeOf = (i: number) => b(i) && !this.padPrev[i];
      const dz = (v: number) => (Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82);
      const ax = dz(pad.axes[0] ?? 0);
      const ay = dz(pad.axes[1] ?? 0);
      const dpadX = (b(15) ? 1 : 0) - (b(14) ? 1 : 0);
      const used =
        Math.abs(ax) > 0 || Math.abs(ay) > 0 || pad.buttons.some((x) => x.pressed);
      if (used) this.device = 'pad';
      steer += ax + dpadX;
      push = Math.max(push, bv(7), -ay, b(12) ? 1 : 0);
      brake = Math.max(brake, bv(6), ay > 0.5 ? ay : 0, b(13) ? 1 : 0);
      edge = edge || b(4) || b(5);
      jump = jump || b(0);
      jumpPressed = jumpPressed || edgeOf(0);
      spin = spin || b(2);
      spinPressed = spinPressed || edgeOf(2);
      bauer = bauer || b(1);
      flipPressed = flipPressed || edgeOf(3);
      mapPressed = mapPressed || edgeOf(8) || edgeOf(9);
      if (pad.buttons.some((x, i) => x.pressed && !this.padPrev[i])) anyPressed = true;
      this.padPrev = pad.buttons.map((x) => x.pressed);
      break;
    }

    a.steer = clamp(steer, -1, 1);
    a.push = clamp(push, 0, 1);
    a.brake = clamp(brake, 0, 1);
    a.edge = edge;
    a.jump = jump;
    a.jumpPressed = jumpPressed;
    a.spin = spin;
    a.spinPressed = spinPressed;
    a.bauer = bauer;
    a.flipPressed = flipPressed;
    a.mapPressed = mapPressed;
    a.mutePressed = mutePressed;
    a.anyPressed = anyPressed;
    this.pressed.clear();
  }
}
