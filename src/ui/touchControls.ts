import type { TouchSource } from '../core/input';
import { clampStick, stickToActions, TOUCH_LABEL } from '../core/touchMath';

type Btn = keyof typeof TOUCH_LABEL;
const BUTTONS: Btn[] = ['jump', 'spin', 'edge', 'flip', 'bauer'];
/** How far outside a button's rim a thumb still counts as on it (px). */
const SLOP = 16;

/**
 * On-screen controls for phones and tablets: a floating virtual stick under
 * the left thumb (left/right = steer, up = push, down = brake → backward) and
 * a cluster of buttons under the right thumb. A thumb may slide from one
 * button to the next without lifting — hold エッジ, slide onto ジャンプ.
 * Shown only while the active device is `touch` (`#app.touch`).
 */
export class TouchControls implements TouchSource {
  steer = 0;
  push = 0;
  brake = 0;
  edge = false;
  jump = false;
  spin = false;
  bauer = false;

  private zone: HTMLElement;
  private base: HTMLElement;
  private knob: HTMLElement;
  private pad: HTMLElement;
  private btnEls = {} as Record<Btn, HTMLElement>;
  private stickId = -1;
  private ox = 0;
  private oy = 0;
  private radius = 52;
  /** pointerId → the button that pointer is resting on */
  private held = new Map<number, Btn | null>();
  private pressed = new Set<Btn>();

  constructor(root: HTMLElement) {
    const tc = document.createElement('div');
    tc.className = 'tc';
    tc.innerHTML = `
      <div class="tc-zone"><div class="tc-base"><i class="up"></i><i class="dn"></i><div class="tc-knob"></div></div></div>
      <div class="tc-pad">${BUTTONS.map((k) => `<div class="tc-b ${k}" data-k="${k}"><span>${TOUCH_LABEL[k]}</span></div>`).join('')}</div>`;
    root.appendChild(tc);
    this.zone = tc.querySelector('.tc-zone')!;
    this.base = tc.querySelector('.tc-base')!;
    this.knob = tc.querySelector('.tc-knob')!;
    this.pad = tc.querySelector('.tc-pad')!;
    for (const k of BUTTONS) this.btnEls[k] = this.pad.querySelector(`.${k}`)!;

    const z = this.zone;
    z.addEventListener('pointerdown', (e) => this.stickDown(e));
    z.addEventListener('pointermove', (e) => this.stickMove(e));
    z.addEventListener('pointerup', (e) => this.stickUp(e));
    z.addEventListener('pointercancel', (e) => this.stickUp(e));
    z.addEventListener('lostpointercapture', (e) => this.stickUp(e));

    const p = this.pad;
    p.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try { p.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
      this.touch(e);
    });
    p.addEventListener('pointermove', (e) => {
      if (this.held.has(e.pointerId)) this.touch(e);
    });
    const lift = (e: PointerEvent) => {
      if (this.held.delete(e.pointerId)) this.refresh();
    };
    p.addEventListener('pointerup', lift);
    p.addEventListener('pointercancel', lift);
    p.addEventListener('lostpointercapture', lift);
    // iOS Safari: no pinch-zoom of the page while playing
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    // a call, a notification, a tab switch: never leave a button stuck down
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.release();
    });
  }

  /** One-shot presses since the last call (cleared by reading). */
  consume(): { jump: boolean; spin: boolean; flip: boolean; any: boolean } {
    const s = this.pressed;
    const out = { jump: s.has('jump'), spin: s.has('spin'), flip: s.has('flip'), any: s.size > 0 };
    s.clear();
    return out;
  }

  /** Light the jump button while a five- or six-rotation take-off is on offer (0 = neither). */
  setBigJump(rot: number): void {
    const c = this.btnEls.jump.classList;
    c.toggle('quint', rot === 5);
    c.toggle('sext', rot >= 6);
  }

  release(): void {
    this.held.clear();
    this.refresh();
    this.stickId = -1;
    this.setStick(0, 0);
    this.base.classList.remove('on');
    this.base.style.transform = '';
  }

  // ---- stick

  private stickDown(e: PointerEvent): void {
    if (this.stickId !== -1) return;
    e.preventDefault();
    this.stickId = e.pointerId;
    try { this.zone.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    const zr = this.zone.getBoundingClientRect();
    const br = this.base.getBoundingClientRect();
    this.radius = br.width * 0.5 - 10;
    const half = br.width * 0.5;
    // the stick appears under the thumb, kept fully on screen
    this.ox = Math.min(Math.max(e.clientX, zr.left + half), zr.right - half * 0.4);
    this.oy = Math.min(Math.max(e.clientY, zr.top + half * 0.4), zr.bottom - half);
    const cx = br.left + half, cy = br.top + half;
    this.base.style.transform = `translate(${this.ox - cx}px, ${this.oy - cy}px)`;
    this.base.classList.add('on');
    this.setStick(e.clientX - this.ox, e.clientY - this.oy);
  }

  private stickMove(e: PointerEvent): void {
    if (e.pointerId !== this.stickId) return;
    this.setStick(e.clientX - this.ox, e.clientY - this.oy);
  }

  private stickUp(e: PointerEvent): void {
    if (e.pointerId !== this.stickId) return;
    this.stickId = -1;
    this.setStick(0, 0);
    this.base.classList.remove('on');
    this.base.style.transform = '';
  }

  private setStick(dx: number, dy: number): void {
    const a = stickToActions(dx, dy, this.radius);
    this.steer = a.steer;
    this.push = a.push;
    this.brake = a.brake;
    const [kx, ky] = clampStick(dx, dy, this.radius);
    this.knob.style.transform = `translate(${kx}px, ${ky}px)`;
    this.base.classList.toggle('fwd', a.push > 0);
    this.base.classList.toggle('back', a.brake > 0);
  }

  // ---- buttons

  private hit(x: number, y: number): Btn | null {
    let best: Btn | null = null, bestD = Infinity;
    for (const k of BUTTONS) {
      const r = this.btnEls[k].getBoundingClientRect();
      const rad = r.width * 0.5;
      const d = Math.hypot(x - (r.left + rad), y - (r.top + rad)) - rad;
      if (d < SLOP && d < bestD) {
        best = k;
        bestD = d;
      }
    }
    return best;
  }

  private touch(e: PointerEvent): void {
    const k = this.hit(e.clientX, e.clientY);
    const was = this.held.get(e.pointerId);
    if (was === k && this.held.has(e.pointerId)) return;
    this.held.set(e.pointerId, k);
    if (k) {
      let already = false;
      for (const [id, v] of this.held) if (id !== e.pointerId && v === k) already = true;
      if (!already) {
        this.pressed.add(k);
        if ('vibrate' in navigator) navigator.vibrate(8);
      }
    }
    this.refresh();
  }

  private refresh(): void {
    const down = new Set<Btn>();
    for (const v of this.held.values()) if (v) down.add(v);
    this.jump = down.has('jump');
    this.spin = down.has('spin');
    this.edge = down.has('edge');
    this.bauer = down.has('bauer');
    for (const k of BUTTONS) this.btnEls[k].classList.toggle('on', down.has(k));
  }
}
