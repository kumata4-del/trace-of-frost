import { JUMPS, type JumpType, PHYS, ROT_AIRTIME } from './config';
import { clamp, damp, lerp, TAU, wrapAngle } from './utils';
import { areaNormal, areaRadius, areaSDF } from '../world/area';

export const MAX_DT = 1 / 20;

export interface CircleCollider {
  x: number;
  z: number;
  r: number;
  rim?: boolean;
}

export interface FrictionResult {
  vx: number;
  vz: number;
  vf: number;
  vr: number;
  speed: number;
  slip: number;
}

export interface TakeoffResult {
  type: JumpType;
  quint: boolean;
  /** armed for six rotations (then `quint` is false) */
  sext: boolean;
  vy: number;
  dur: number;
  rot: number;
  turns: number;
}

export interface AirStepResult {
  y: number;
  vy: number;
  jumpT: number;
  jumpAngle: number;
  airRot: number;
  landed: boolean;
}

export interface CollisionResult {
  x: number;
  z: number;
  vx: number;
  vz: number;
  colliderImpact: boolean;
  wallHitVn: number;
  wallNx: number;
  wallNz: number;
}

/**
 * Clamp frame delta to a finite, non-negative, bounded range.
 * Invariant: 0 <= sanitizeDt(dt) <= maxDt and Number.isFinite(result).
 */
export function sanitizeDt(dt: number, maxDt = MAX_DT): number {
  if (!Number.isFinite(dt) || dt <= 0) return 0;
  return dt > maxDt ? maxDt : dt;
}

/** Edge-charge thresholds: Lv.1 (edge boost, Lutz), Lv.2, Lv.3 = MAX (what quint and sextuple ask for). */
export const CHARGE_LEVELS = [0.3, 0.6, 0.95] as const;

/** Edge-charge level 0..3 for a charge of 0..1. */
export function chargeLevel(charge: number): number {
  if (!(charge >= CHARGE_LEVELS[0])) return 0;
  return charge >= CHARGE_LEVELS[2] ? 3 : charge >= CHARGE_LEVELS[1] ? 2 : 1;
}

/** Determine jump type from facing and edge state. Forward is always Axel ('A'). */
export function nextJumpType(backward: boolean, drift: boolean, charge: number): JumpType {
  if (!backward) return 'A';
  return drift || charge >= CHARGE_LEVELS[0] ? 'Lz' : 'T';
}

/** Whether a 5-rotation quint takeoff is currently armed. */
export function isQuintReady(
  awakened: boolean,
  backward: boolean,
  charge: number,
  goeBoostT: number,
  tailwind: number,
): boolean {
  return awakened && backward && charge >= CHARGE_LEVELS[2] && (goeBoostT > 0 || tailwind > 0.5);
}

/**
 * Whether a 6-rotation takeoff is currently armed: everything a quint asks for,
 * but with the GOE boost *and* the tailwind at the same time.
 */
export function isSextReady(
  awakened: boolean,
  backward: boolean,
  charge: number,
  goeBoostT: number,
  tailwind: number,
): boolean {
  return awakened && backward && charge >= CHARGE_LEVELS[2] && goeBoostT > 0 && tailwind > 0.5;
}

/**
 * Completed rotations counted from actual air rotation angle.
 * An Axel ('A') requires an extra half-turn (PI) before completing each integer rotation.
 * Invariant: returns a finite integer >= 0.
 */
export function countRotations(angle: number, type: JumpType): number {
  if (!Number.isFinite(angle) || angle <= 0) return 0;
  const extra = type === 'A' ? Math.PI : 0;
  return Math.max(0, Math.floor((angle - extra) / TAU + 1e-3));
}

/**
 * Judged rotation count on touchdown.
 * Invariant: 1 <= result <= JUMPS[type].max, guaranteeing JUMPS[type].base[result] is defined & finite.
 */
export function judgeLandingRotations(angle: number, type: JumpType): number {
  return clamp(countRotations(angle, type), 1, JUMPS[type].max);
}

/**
 * Compute jump launch parameters from current skating state.
 * Invariants:
 *  - dur > 0, vy > 0
 *  - 1 <= rot <= JUMPS[type].max
 *  - !awakened => rot <= 4; type === 'A' => rot <= 4
 *  - rot === 6 <=> sext (six rotations are never reached by airtime alone); quint => rot === 5
 *  - countRotations(turns * TAU, type) === rot
 */
export function computeTakeoff(
  speed: number,
  charge: number,
  backward: boolean,
  drift: boolean,
  level: number,
  awakened: boolean,
  goeBoostT: number,
  tailwind: number,
  extraVy: number,
  startY: number,
): TakeoffResult {
  const safeSpeed = Number.isFinite(speed) ? Math.max(0, speed) : 0;
  const safeCharge = Number.isFinite(charge) ? clamp(charge, 0, 1) : 0;
  const safeExtra = Number.isFinite(extraVy) ? extraVy : 0;
  const safeStartY = Number.isFinite(startY) ? Math.max(0, startY) : 0;

  const type = nextJumpType(backward, drift, safeCharge);
  const sext = isSextReady(awakened, backward, safeCharge, goeBoostT, tailwind) && type !== 'A';
  const quint = !sext && isQuintReady(awakened, backward, safeCharge, goeBoostT, tailwind) && type !== 'A';
  let vy = Math.max(0.5, 5.4 + 0.27 * safeSpeed + 3.6 * safeCharge + (level >= 2 ? 0.6 : 0) + safeExtra);
  if (quint) vy = Math.max(vy, 14.6);
  if (sext) vy = Math.max(vy, 16.9);

  const dur = (vy + Math.sqrt(vy * vy + 2 * PHYS.gravity * safeStartY)) / PHYS.gravity;
  let rot = 1;
  while (rot < 6 && dur >= ROT_AIRTIME[rot + 1]) rot++;
  const cap = type === 'A' ? JUMPS.A.max : sext ? 6 : awakened ? 5 : 4;
  rot = Math.min(rot, cap);
  const turns = rot + (type === 'A' ? 0.5 : 0);

  return { type, quint, sext, vy, dur, rot, turns };
}

/**
 * Advance ballistic jump motion and air rotation angle.
 * Uses trapezoidal (exact constant-acceleration) integration so touchdown time
 * matches the analytic airtime T independent of frame rate dt.
 * Invariant: when dt > 0 advances to touchdown from a valid computeTakeoff(),
 * jumpT >= jumpDur > 0.9 * jumpDur, so jumpAngle === jumpTurns * TAU and
 * judgeLandingRotations(jumpAngle, jumpType) === rot.
 */
export function stepAirMotion(
  y: number,
  vy: number,
  jumpT: number,
  jumpDur: number,
  jumpTurns: number,
  jumpType: JumpType,
  dt: number,
  out?: AirStepResult,
): AirStepResult {
  const res = out ?? { y: 0, vy: 0, jumpT: 0, jumpAngle: 0, airRot: 0, landed: false };
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const safeDur = Number.isFinite(jumpDur) && jumpDur > 1e-4 ? jumpDur : 1e-4;

  const nextVy = vy - PHYS.gravity * safeDt;
  const nextY = y + (vy + nextVy) * 0.5 * safeDt;
  const nextT = jumpT + safeDt;
  const k = clamp(nextT / (safeDur * 0.9), 0, 1);
  const jumpAngle = jumpTurns * TAU * (k * k * (3 - 2 * k) * 0.25 + k * 0.75);
  const airRot = countRotations(jumpAngle, jumpType);
  const landed = nextY <= 0 && nextVy <= 0;

  res.y = nextY;
  res.vy = nextVy;
  res.jumpT = nextT;
  res.jumpAngle = jumpAngle;
  res.airRot = airRot;
  res.landed = landed;
  return res;
}

/**
 * Anisotropic ice friction with energy-conserving carving and hard speed ceiling.
 * Invariants:
 *  - All outputs are finite for any finite inputs and any dt >= 0 (including dt = 0 or huge dt).
 *  - Energy conservation (unpowered glide): when addVf === 0, kPar >= 0, kPerp >= 0, 0 <= carve <= 1,
 *    the resulting speed never exceeds the initial speed: result.speed <= hypot(vx, vz) + 1e-12.
 *  - Speed bound: result.speed <= maxSpeed (when maxSpeed > 0).
 */
export function applySkatingFriction(
  vx: number,
  vz: number,
  heading: number,
  addVf: number,
  kPar: number,
  kPerp: number,
  carve: number,
  dt: number,
  maxSpeed = PHYS.maxSpeed,
  out?: FrictionResult,
): FrictionResult {
  const res = out ?? { vx: 0, vz: 0, vf: 0, vr: 0, speed: 0, slip: 0 };
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const safeKPar = Number.isFinite(kPar) && kPar > 0 ? kPar : 0;
  const safeKPerp = Number.isFinite(kPerp) && kPerp > 0 ? kPerp : 0;
  const safeCarve = Number.isFinite(carve) ? clamp(carve, 0, 1) : 0;
  const safeAdd = Number.isFinite(addVf) ? addVf : 0;

  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  const rx = -fz;
  const rz = fx;

  const vfIn = vx * fx + vz * fz + safeAdd;
  const vr0 = vx * rx + vz * rz;
  const preSpeedSq = vfIn * vfIn + vr0 * vr0;

  let vf = vfIn * Math.exp(-safeKPar * safeDt);
  let vr = vr0 * Math.exp(-safeKPerp * safeDt);
  const lost = Math.abs(vr0) - Math.abs(vr);
  if (lost > 0 && safeCarve > 0) {
    const sign = vf >= 0 ? 1 : -1;
    const rawVf = vf + sign * lost * safeCarve;
    // Energy cap: carving redirects lateral energy forward, never creating energy out of nowhere
    const maxVf = Math.sqrt(Math.max(0, preSpeedSq - vr * vr));
    const cap = Math.max(Math.abs(vf), maxVf);
    vf = Math.abs(rawVf) > cap ? sign * cap : rawVf;
  }

  let nvx = fx * vf + rx * vr;
  let nvz = fz * vf + rz * vr;
  let speed = Math.hypot(nvx, nvz);
  if (maxSpeed > 0 && speed > maxSpeed) {
    const scale = maxSpeed / speed;
    nvx *= scale;
    nvz *= scale;
    vf *= scale;
    vr *= scale;
    speed = maxSpeed;
  }

  res.vx = nvx;
  res.vz = nvz;
  res.vf = vf;
  res.vr = vr;
  res.speed = speed;
  res.slip = Math.abs(vr);
  return res;
}

/**
 * Resolve collisions against circular obstacles and the single lake boundary (area.ts).
 * Invariants:
 *  - After resolution, hypot(out.x, out.z) <= areaRadius(expanded) + 1e-6.
 *  - Boundary & obstacle bounces never increase speed: hypot(out.vx, out.vz) <= hypot(vx, vz) + 1e-12.
 *  - Exact center overlap with a collider (d === 0) still resolves safely along (1, 0).
 */
export function resolveCollidersAndBoundary(
  x: number,
  z: number,
  vx: number,
  vz: number,
  colliders: readonly CircleCollider[],
  expanded: boolean,
  out?: CollisionResult,
): CollisionResult {
  const res = out ?? {
    x: 0, z: 0, vx: 0, vz: 0, colliderImpact: false, wallHitVn: 0, wallNx: 0, wallNz: 0,
  };
  let px = x;
  let pz = z;
  let nvx = vx;
  let nvz = vz;
  let colliderImpact = false;
  let wallHitVn = 0;
  let wallNx = 0;
  let wallNz = 0;

  const R = PHYS.radius;
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const dx = px - c.x;
    const dz = pz - c.z;
    const d = Math.hypot(dx, dz);
    const min = c.r + R;
    if (d < min) {
      const nx = d > 1e-5 ? dx / d : 1;
      const nz = d > 1e-5 ? dz / d : 0;
      px = c.x + nx * min;
      pz = c.z + nz * min;
      const vn = nvx * nx + nvz * nz;
      if (vn < 0) {
        nvx -= nx * vn * 1.3;
        nvz -= nz * vn * 1.3;
        if (vn < -7) colliderImpact = true;
      }
    }
  }

  // Single source of truth for the skateable disc boundary: area.ts
  const sd = areaSDF(px, pz, expanded);
  if (sd > 0) {
    const [nx, nz] = areaNormal(px, pz);
    const lim = areaRadius(expanded);
    const r = Math.hypot(px, pz);
    if (r > 0) {
      px = (px / r) * lim;
      pz = (pz / r) * lim;
    }
    const vn = nvx * nx + nvz * nz;
    if (vn > 0) {
      // Soft rebound: 35% approach speed back, slight glide damping
      nvx -= nx * vn * 1.35;
      nvz -= nz * vn * 1.35;
      const slow = 1 - Math.min(0.22, vn * 0.022);
      nvx *= slow;
      nvz *= slow;
      wallHitVn = vn;
      wallNx = nx;
      wallNz = nz;
    }
  }

  res.x = px;
  res.z = pz;
  res.vx = nvx;
  res.vz = nvz;
  res.colliderImpact = colliderImpact;
  res.wallHitVn = wallHitVn;
  res.wallNx = wallNx;
  res.wallNz = wallNz;
  return res;
}

/**
 * A landing without GOE costs speed, but never in one step: the loss is spread over the wobble
 * as a bell of extra drag (none at either end), so neither the glide nor the camera that follows
 * it jolts. Returns the factor to scale the velocity by for a step of `dt` taken with `left`
 * seconds of the wobble remaining.
 * Invariant: however the wobble is cut into steps, the factors multiply to exactly 1 - PHYS.landScrub.
 */
export function landScrubFactor(left: number, dt: number): number {
  const T = PHYS.landScrubTime;
  if (!(left > 0) || !(dt > 0)) return 1;
  const t0 = clamp(T - left, 0, T), t1 = Math.min(T, t0 + dt);
  return Math.pow(1 - PHYS.landScrub, (Math.cos((Math.PI * t0) / T) - Math.cos((Math.PI * t1) / T)) / 2);
}

export type FacingAction = 'none' | 'faceSwapForward' | 'threeTurnForward' | 'faceSwapBackward';

/**
 * Pure decision for forward/backward skating transition on ground.
 * Guarantees that pressing push (W / Up, push > 0.05) while backward and not mid-turn
 * ALWAYS triggers either a low-speed faceSwapForward or high-speed threeTurnForward,
 * so backward-lock can never occur.
 */
export function decideFacingTransition(
  backward: boolean,
  speed: number,
  turnT: number,
  push: number,
  brakeInput: number,
): FacingAction {
  const fwdKey = push > 0.05;
  const backKey = brakeInput > 0.3 && !fwdKey;
  if (fwdKey && backward && turnT < 0) {
    return speed < 2.5 ? 'faceSwapForward' : 'threeTurnForward';
  }
  if (backKey && !backward && turnT < 0 && speed < 1.6) {
    return 'faceSwapBackward';
  }
  return 'none';
}

/** Pure forward/backward recovery kinematics state (mirrors Player's skating facing fields). */
export interface SkateFacingState {
  vx: number;
  vz: number;
  heading: number;
  backward: boolean;
  faceOff: number;
  turnT: number;
  turnFrom: number;
  brake: number;
  brakeFace: number;
  speed: number;
  vf: number;
}

/**
 * Pure step of ground skating facing & push dynamics (uses decideFacingTransition +
 * applySkatingFriction — the exact same functions invoked by Player.update).
 */
export function stepSkateFacingRecovery(
  s: SkateFacingState,
  push: number,
  brakeInput: number,
  steer: number,
  dt: number,
): void {
  const safeDt = sanitizeDt(dt);
  const fwdKey = push > 0.05;
  const backKey = brakeInput > 0.3 && !fwdKey;

  if (backKey && !s.backward && s.turnT < 0 && s.brake < 0.05) {
    s.brakeFace = s.speed > 0.5 ? Math.atan2(s.vx, s.vz) : s.heading;
  }
  const action = decideFacingTransition(s.backward, s.speed, s.turnT, push, brakeInput);
  if (action === 'faceSwapForward') {
    const face = s.heading + s.faceOff;
    s.backward = false;
    s.faceOff = 0;
    s.heading = wrapAngle(face);
    s.turnT = -1;
    s.brake = 0;
  } else if (action === 'threeTurnForward') {
    s.turnT = 0;
    s.turnFrom = Math.PI;
    s.backward = false;
    s.vx *= 0.97;
    s.vz *= 0.97;
  } else if (action === 'faceSwapBackward') {
    s.backward = true;
    s.faceOff = Math.PI;
    s.heading = wrapAngle(s.brakeFace + Math.PI);
    s.turnT = -1;
    s.brake = 0;
  }

  const wantsBrake = backKey && !s.backward;
  const brakeTarget = wantsBrake && s.speed > 0.6 ? 1 : 0;

  let kPar = PHYS.kPar;
  let kPerp = PHYS.kPerp;
  let carve = PHYS.carve;
  const spd01 = clamp(s.speed / 14, 0, 1);
  let turn = steer * lerp(PHYS.turnSlow, PHYS.turnFast, spd01);

  if (s.brake > 0.05) {
    const velAng = Math.atan2(s.vx, s.vz);
    const c1 = velAng + Math.PI / 2;
    const c2 = velAng - Math.PI / 2;
    const target = Math.abs(wrapAngle(c1 - s.heading)) < Math.abs(wrapAngle(c2 - s.heading)) ? c1 : c2;
    if (s.speed > 0.8) s.heading += wrapAngle(target - s.heading) * (1 - Math.exp(-16 * safeDt)) * s.brake;
    kPerp = lerp(kPerp, PHYS.kPerpBrake, s.brake);
    kPar = lerp(kPar, PHYS.kParBrake, s.brake);
    carve = lerp(carve, 0, s.brake);
    turn *= 1 - s.brake;
  }
  s.heading = wrapAngle(s.heading - turn * safeDt);

  let addVf = 0;
  const pushIn = fwdKey ? push : backKey && s.backward ? brakeInput : 0;
  if (pushIn > 0.05 && s.brake < 0.3) {
    if (s.vf < PHYS.maxPushSpeed) {
      addVf += PHYS.pushAccel * pushIn * safeDt * (s.vf < 0 ? 2.4 : s.vf < 3 ? 1.4 : 1) * (s.backward ? 0.92 : 1);
    }
  }

  s.brake = damp(s.brake, brakeTarget, 9, safeDt);
  const fr = applySkatingFriction(s.vx, s.vz, s.heading, addVf, kPar, kPerp, carve, safeDt);
  s.vx = fr.vx;
  s.vz = fr.vz;
  s.vf = fr.vf;
  s.speed = fr.speed;

  if (s.turnT >= 0) {
    s.turnT += safeDt / PHYS.threeTurnTime;
    const k = Math.min(1, s.turnT);
    const e = k * k * (3 - 2 * k);
    s.faceOff = s.turnFrom + Math.PI * e;
    if (s.turnT >= 1) {
      s.turnT = -1;
      s.faceOff = s.backward ? Math.PI : 0;
    }
  }
}
