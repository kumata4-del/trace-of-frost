import type { Device } from './input';

/** Dead zone of the virtual stick, as a fraction of its radius. */
export const STICK_DEAD = 0.16;
/** Past this fraction of the radius an axis already reads as full deflection (so diagonals reach 1). */
const STICK_FULL = 0.78;

function axis(v: number): number {
  const a = Math.abs(v);
  if (!(a > STICK_DEAD)) return 0; // also swallows NaN
  return Math.sign(v) * Math.min(1, (a - STICK_DEAD) / (STICK_FULL - STICK_DEAD));
}

/**
 * Virtual stick offset (pixels from its centre, screen space: +x right, +y down)
 * → the same three axes the gamepad's left stick feeds: steer, push (up), brake (down).
 */
export function stickToActions(dx: number, dy: number, radius: number): { steer: number; push: number; brake: number } {
  if (!(radius > 0) || !isFinite(dx) || !isFinite(dy)) return { steer: 0, push: 0, brake: 0 };
  let x = dx / radius, y = dy / radius;
  const len = Math.hypot(x, y);
  if (len > 1) {
    x /= len;
    y /= len;
  }
  const ay = axis(y);
  return { steer: axis(x), push: Math.max(0, -ay), brake: Math.max(0, ay) };
}

/** Where the knob is drawn: the offset clamped to the stick's radius. */
export function clampStick(dx: number, dy: number, radius: number): [number, number] {
  const len = Math.hypot(dx, dy);
  if (!(len > radius) || !(radius > 0)) return isFinite(len) ? [dx, dy] : [0, 0];
  return [(dx / len) * radius, (dy / len) * radius];
}

/** On-screen button names, as they are written inside in-game text. */
export const TOUCH_LABEL = { jump: 'ジャンプ', spin: 'スピン', edge: 'エッジ', flip: 'ターン', bauer: 'バウアー' } as const;

type Rule = [RegExp, string];
const b = (s: string) => `「${s}」`;
const TOUCH_RULES: Rule[] = [
  [/W で漕ぎ出そう — M で/g, `左のスティックを上へ倒して漕ぎ出そう — ${b('ノート')}で`],
  [/Shift ?\+ ?左右/g, `${b(TOUCH_LABEL.edge)}＋スティック左右`],
  [/スピン \(E\) を長押し/g, `${b(TOUCH_LABEL.spin)}を長押し`],
  [/E 長押し/g, `${b(TOUCH_LABEL.spin)}長押し`],
  [/C 長押し/g, `${b(TOUCH_LABEL.bauer)}長押し`],
  [/S で後ろ滑り/g, 'スティックを下へ倒して後ろ滑り'],
  [/Space のジャンプ/g, `${b(TOUCH_LABEL.jump)}ボタン`],
  [/ ?\(Space\)/g, ` (${b(TOUCH_LABEL.jump)})`],
  [/ ?Space ?/g, b(TOUCH_LABEL.jump)],
];
const PAD_RULES: Rule[] = [
  [/W で漕ぎ出そう — M で/g, 'RT で漕ぎ出そう — Start で'],
  [/Shift ?\+ ?左右/g, 'LB/RB＋左右'],
  [/スピン \(E\) を長押し/g, 'スピン (X) を長押し'],
  [/E 長押し/g, 'X 長押し'],
  [/C 長押し/g, 'B 長押し'],
  [/S で後ろ滑り/g, 'LT で後ろ滑り'],
  [/Space のジャンプ/g, 'A ボタンのジャンプ'],
  [/\(Space\)/g, '(A)'],
  [/Space/g, 'A ボタン'],
];

const cache: Record<Device, Map<string, string>> = { kb: new Map(), pad: new Map(), touch: new Map() };

/**
 * In-game text is written with the keyboard's key names. Rewrites those names
 * for the device in use, so a hint never asks a phone player to "press Space".
 */
export function keyText(text: string, device: Device): string {
  if (device === 'kb') return text;
  const memo = cache[device];
  const hit = memo.get(text);
  if (hit !== undefined) return hit;
  let out = text;
  for (const [re, to] of device === 'touch' ? TOUCH_RULES : PAD_RULES) out = out.replace(re, to);
  if (memo.size > 400) memo.clear(); // hints embed counters; keep the memo bounded
  memo.set(text, out);
  return out;
}
