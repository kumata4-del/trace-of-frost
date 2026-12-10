import { AFTER, type ConstellationDef, type LaneDef, OUTER } from './config';
import { TAU } from './utils';

// ---------------------------------------------------------------------------
// Pure rules for what the lake offers after the awakening (see AFTER in config.ts).
// The gimmicks in src/gimmicks/ only draw and call these.
// ---------------------------------------------------------------------------

export interface XZ { x: number; z: number }

/** World positions of a constellation's stars, in drawing order. */
export function constellationStars(def: ConstellationDef): XZ[] {
  const rx = Math.cos(def.angle), rz = Math.sin(def.angle); // outward
  const tx = -rz, tz = rx; // the wind's tangent (clockwise seen from above)
  const cx = rx * def.radius, cz = rz * def.radius;
  return def.pts.map(([u, v]) => ({ x: cx + tx * u + rx * v, z: cz + tz * u + rz * v }));
}

export interface ConstellationState {
  /** stars joined so far, 0..n */
  lit: number;
  /** +1 = drawn first star → last, -1 = from the far end */
  dir: 1 | -1;
  /** seconds since the last star was reached */
  wait: number;
  done: boolean;
}
export type ConstellationEvent = 'none' | 'start' | 'advance' | 'complete' | 'reset';

export function newConstellationState(): ConstellationState {
  return { lit: 0, dir: 1, wait: 0, done: false };
}

/** Index of the star the blades must reach next (-1 once complete). */
export function nextStarIndex(s: ConstellationState, n: number): number {
  if (s.done || s.lit >= n) return -1;
  return s.dir > 0 ? s.lit : n - 1 - s.lit;
}

/**
 * Advance one constellation. `reached` is the index of the star the skater is on (-1 = none).
 * A drawing may begin at either end; after that the stars must be joined in order,
 * each within `gap` seconds of the last, or the line fades and it starts over.
 * `closed` = the first and last star are the same spot (a loop): from there the
 * figure may be drawn either way round.
 * Invariants: 0 <= lit <= n; `done` never reverts; at most one star is added per call.
 */
export function stepConstellation(
  s: ConstellationState, n: number, reached: number, dt: number, gap = AFTER.starGap, closed = false,
): ConstellationEvent {
  if (s.done || n < 2) return 'none';
  if (s.lit === 0) {
    if (reached === 0 || reached === n - 1) {
      s.dir = reached === 0 ? 1 : -1;
      s.lit = 1;
      s.wait = 0;
      return 'start';
    }
    return 'none';
  }
  if (closed && s.lit === 1 && reached === (s.dir > 0 ? n - 2 : 1)) s.dir = s.dir > 0 ? -1 : 1; // the other way round
  if (reached === nextStarIndex(s, n)) {
    s.lit++;
    s.wait = 0;
    if (s.lit >= n) {
      s.done = true;
      return 'complete';
    }
    return 'advance';
  }
  s.wait += dt > 0 ? dt : 0;
  if (s.wait > gap) {
    s.lit = 0;
    s.wait = 0;
    return 'reset';
  }
  return 'none';
}

/** Resonance for a finished constellation: a base value plus a bonus for drawing it briskly. */
export function constellationScore(stars: number, seconds: number): number {
  const par = stars * 4.5;
  const brisk = Math.max(0, Math.min(1, (par * 1.6 - seconds) / par));
  return Math.round((3 + stars * 0.4 + brisk * 3) * 100) / 100;
}

// ---- aurora lanes

/** Distance from the orb to the middle of a lane at angle `theta`. */
export function laneRadius(lane: LaneDef, theta: number): number {
  return lane.r + lane.amp * Math.sin(theta * lane.waves + lane.phase);
}

/** Signed offset from the middle of a lane (m; positive = outside). */
export function laneOffset(lane: LaneDef, x: number, z: number): number {
  return Math.hypot(x, z) - laneRadius(lane, Math.atan2(z, x));
}

/** Length of one lap of a lane (m). */
export function laneLength(lane: LaneDef): number {
  let len = 0;
  const n = 256;
  let px = laneRadius(lane, 0), pz = 0;
  for (let i = 1; i <= n; i++) {
    const t = (i / n) * TAU, r = laneRadius(lane, t);
    const x = Math.cos(t) * r, z = Math.sin(t) * r;
    len += Math.hypot(x - px, z - pz);
    px = x;
    pz = z;
  }
  return len;
}

/**
 * How well a velocity rides a lane: 0 off it or against it, up to 1 in the middle going
 * with the awakened lake's wind (the tangent (-z, x): clockwise seen from above, the orb on her right).
 */
export function laneRide(lane: LaneDef, x: number, z: number, vx: number, vz: number): number {
  const off = Math.abs(laneOffset(lane, x, z));
  if (!(off < lane.half)) return 0;
  const r = Math.hypot(x, z) || 1, speed = Math.hypot(vx, vz);
  if (speed < 3) return 0;
  const along = (vx * (-z / r) + vz * (x / r)) / speed;
  if (along < 0.5) return 0;
  return Math.min(1, (lane.half - off) / (lane.half * 0.4));
}

/** Resonance for a banked chain of `metres` along a lane. */
export function laneScore(metres: number): number {
  if (!(metres >= AFTER.laneMin)) return 0;
  return Math.round((metres / 40) * 100) / 100;
}

// ---- shooting stars

export type CatchResult = 'catch' | 'graze' | 'miss';

/** Where the skater was when the star landed: in the ring and off the ice = caught. */
export function judgeCatch(dist: number, height: number, catchR = AFTER.shootingStar.catchR): CatchResult {
  if (!(dist <= catchR)) return 'miss';
  return height > 0.5 ? 'catch' : 'graze';
}

/**
 * A landing spot for a shooting star: ahead of the skater, on open ice.
 * `rnd` yields numbers in [0, 1). Always returns a point inside the open lake.
 */
export function pickStarTarget(
  px: number, pz: number, vx: number, vz: number, rnd: () => number,
  blocked: readonly { x: number; z: number; r: number }[],
): XZ {
  const speed = Math.hypot(vx, vz);
  const fx = speed > 0.5 ? vx / speed : 0, fz = speed > 0.5 ? vz / speed : 1;
  const limit = OUTER.wallR - 6;
  let bx = px, bz = pz;
  for (let k = 0; k < 12; k++) {
    const ahead = 13 + rnd() * 10 + Math.min(speed, 16) * 0.5, side = (rnd() - 0.5) * 16;
    let x = px + fx * ahead - fz * side, z = pz + fz * ahead + fx * side;
    const r = Math.hypot(x, z);
    if (r > limit) {
      x *= limit / r;
      z *= limit / r;
    }
    bx = x;
    bz = z;
    let ok = Math.hypot(x, z) > 17;
    for (const c of blocked) if (Math.hypot(x - c.x, z - c.z) < c.r + 4.5) ok = false;
    if (ok) break;
  }
  return { x: bx, z: bz };
}

// ---- the spirit whale

/** The ride gauge: fills while the skater holds her pace above the whale, drains otherwise. 0..1 */
export function rideGauge(g: number, dist: number, speed: number, dt: number): number {
  const w = AFTER.whale;
  const riding = dist < w.near && speed >= w.pace;
  const next = g + (riding ? dt / w.fill : -dt / (w.fill * 1.6));
  return Math.max(0, Math.min(1, next));
}

// ---- the sky keeps waking (resonance earned since the awakening)

export interface SkyProgress {
  /** steps reached, 0..AFTER.sky.length */
  step: number;
  /** 0..1 towards the next step (1 once the last is reached) */
  k: number;
  /** points still missing for the next step (0 once the last is reached) */
  toNext: number;
}

/** Where `earned` (resonance since the awakening) stands on the sky's steps. */
export function skyProgress(earned: number): SkyProgress {
  const steps = AFTER.sky;
  const e = Number.isFinite(earned) ? Math.max(0, earned) : 0;
  let step = 0;
  while (step < steps.length && e >= steps[step].at) step++;
  if (step >= steps.length) return { step, k: 1, toNext: 0 };
  const from = step ? steps[step - 1].at : 0, to = steps[step].at;
  return { step, k: (e - from) / (to - from), toNext: to - e };
}

// ---- flow: linking different kinds of tricks

export type FlowKind = 'jump' | 'lane' | 'constellation' | 'star' | 'whale' | 'dodge';
export interface FlowState {
  /** links made so far in this run of tricks (0 = multiplier ×1) */
  chain: number;
  last: FlowKind | null;
  /** seconds left to link the next, different trick */
  t: number;
}
/** start = a new run began, rise = multiplier went up, keep = at the top, time refreshed, same = same kind again */
export type FlowEvent = 'start' | 'rise' | 'keep' | 'same';

export const FLOW_MAX_CHAIN = Math.round((AFTER.flow.max - 1) / AFTER.flow.step);

export function newFlow(): FlowState {
  return { chain: 0, last: null, t: 0 };
}

export function flowMult(chain: number): number {
  return Math.min(AFTER.flow.max, 1 + Math.max(0, chain) * AFTER.flow.step);
}

/** A trick of `kind` was done: update the run and say what happened. */
export function linkFlow(s: FlowState, kind: FlowKind): FlowEvent {
  if (s.t <= 0 || s.last === null) {
    s.chain = 0;
    s.last = kind;
    s.t = AFTER.flow.window;
    return 'start';
  }
  if (kind === s.last) return 'same';
  s.last = kind;
  s.t = AFTER.flow.window;
  if (s.chain >= FLOW_MAX_CHAIN) return 'keep';
  s.chain++;
  return 'rise';
}

/** Let time pass. Returns true on the frame a raised multiplier runs out. */
export function tickFlow(s: FlowState, dt: number): boolean {
  if (s.t <= 0) return false;
  s.t -= dt;
  if (s.t > 0) return false;
  const lost = s.chain > 0;
  s.t = 0;
  s.chain = 0;
  s.last = null;
  return lost;
}
