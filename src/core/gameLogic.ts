import { GOALS, type JumpType, MISSIONS } from './config';
import { clamp, type P2, pointInPolygon, segIntersect } from './utils';

// ---------------------------------------------------------------------------
// Jump mission judgement (sequential missions, see MISSIONS)
// ---------------------------------------------------------------------------

export type MissionJudgeStatus = 'none' | 'cleared' | 'locked' | 'wrong_facing' | 'under_rotated' | 'ignored';

export interface MissionJudgeResult {
  status: MissionJudgeStatus;
  missionIndex: number;
  nextMission: number;
  bonus: number;
  isLast: boolean;
  missingRot: number;
  requiredRot: number;
  requiredForward: boolean;
}

/**
 * Pure judgement for the sequential jump missions.
 * Invariants:
 *  - Advances at most 1 mission per landing (nextMission <= missionIndex + 1).
 *  - Forward take-off is strictly type === 'A'; backward is 'T' or 'Lz'.
 *  - Missions with `awakened: true` (quint, sextuple) can never clear while awakened === false.
 */
export function judgeMission(
  missionIndex: number,
  awakened: boolean,
  type: JumpType,
  rotations: number,
): MissionJudgeResult {
  const m = MISSIONS[missionIndex];
  if (!m) {
    return {
      status: 'none',
      missionIndex,
      nextMission: missionIndex,
      bonus: 0,
      isLast: false,
      missingRot: 0,
      requiredRot: 0,
      requiredForward: false,
    };
  }
  const forward = type === 'A';
  const facingOk = forward === m.forward;
  const locked = !!m.awakened && !awakened;
  if (locked) {
    return {
      status: 'locked',
      missionIndex,
      nextMission: missionIndex,
      bonus: 0,
      isLast: false,
      missingRot: Math.max(0, m.rot - rotations),
      requiredRot: m.rot,
      requiredForward: m.forward,
    };
  }
  if (!facingOk) {
    return {
      status: rotations >= m.rot ? 'wrong_facing' : 'ignored',
      missionIndex,
      nextMission: missionIndex,
      bonus: 0,
      isLast: false,
      missingRot: 0,
      requiredRot: m.rot,
      requiredForward: m.forward,
    };
  }
  if (rotations < m.rot) {
    return {
      status: rotations >= 2 ? 'under_rotated' : 'ignored',
      missionIndex,
      nextMission: missionIndex,
      bonus: 0,
      isLast: false,
      missingRot: m.rot - rotations,
      requiredRot: m.rot,
      requiredForward: m.forward,
    };
  }
  const nextMission = missionIndex + 1;
  const isLast = nextMission >= MISSIONS.length;
  return {
    status: 'cleared',
    missionIndex,
    nextMission,
    bonus: isLast ? 3 : 1,
    isLast,
    missingRot: 0,
    requiredRot: m.rot,
    requiredForward: m.forward,
  };
}

// ---------------------------------------------------------------------------
// Compulsory figure (closed-loop detection & evaluation)
// ---------------------------------------------------------------------------

export interface SelfIntersection {
  index: number;
  t: number;
  ix: number;
  iz: number;
  loop: P2[];
}

/**
 * Find the earliest intersection along the newly added segment (last -> cur)
 * against older segments of the path (skipping the 2 immediately adjacent segments).
 *
 * Choosing the smallest parameter `t` guarantees that the open sub-segment
 * `(last, intersection)` crosses no other edge of `pts`, so if `pts` is simple
 * the extracted closed loop is guaranteed to be free of self-intersections.
 */
export function findSelfIntersection(pts: readonly P2[], cur: P2): SelfIntersection | null {
  const n = pts.length;
  if (n < 4) return null;
  const last = pts[n - 1];
  let bestIdx = -1;
  let bestT = Infinity;
  for (let i = n - 4; i >= 0; i--) {
    const a = pts[i];
    const b = pts[i + 1];
    const t = segIntersect(last.x, last.z, cur.x, cur.z, a.x, a.z, b.x, b.z);
    if (t >= 0 && t < bestT - 1e-9) {
      bestT = t;
      bestIdx = i;
    }
  }
  if (bestIdx < 0) return null;
  const ix = last.x + (cur.x - last.x) * bestT;
  const iz = last.z + (cur.z - last.z) * bestT;
  const loop: P2[] = [{ x: ix, z: iz }, ...pts.slice(bestIdx + 1), { x: ix, z: iz }];
  return { index: bestIdx, t: bestT, ix, iz, loop };
}

export interface LoopEvaluation {
  area: number;
  perimeter: number;
  cx: number;
  cz: number;
  radius: number;
  circularity: number;
  enclosesOrb: boolean;
}

/**
 * Evaluate a closed skating loop (first and last vertex identical).
 * Returns null for degenerate or tiny loops (area < 6 or perimeter < 8).
 * Invariants: all fields finite, area >= 6, perimeter >= 8, 0 <= circularity <= 1, radius >= 0.
 */
export function evaluateLoop(loop: readonly P2[], orbX: number, orbZ: number): LoopEvaluation | null {
  const uniqueCount = loop.length - 1;
  if (uniqueCount < 3) return null;
  let signedArea = 0;
  let perimeter = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < uniqueCount; i++) {
    const a = loop[i];
    const b = loop[i + 1];
    signedArea += a.x * b.z - b.x * a.z;
    perimeter += Math.hypot(b.x - a.x, b.z - a.z);
    cx += a.x;
    cz += a.z;
  }
  const area = Math.abs(signedArea) * 0.5;
  if (!Number.isFinite(area) || !Number.isFinite(perimeter) || area < 6 || perimeter < 8) return null;
  cx /= uniqueCount;
  cz /= uniqueCount;
  let radius = 0;
  for (let i = 0; i < uniqueCount; i++) {
    radius += Math.hypot(loop[i].x - cx, loop[i].z - cz);
  }
  radius /= uniqueCount;
  const circularity = clamp((4 * Math.PI * area) / (perimeter * perimeter), 0, 1);
  const enclosesOrb = pointInPolygon(orbX, orbZ, loop as P2[]);
  return { area, perimeter, cx, cz, radius, circularity, enclosesOrb };
}

// ---------------------------------------------------------------------------
// Seal weakening, one-time unsealing, and outer-wall expansion
// ---------------------------------------------------------------------------

export interface SealState {
  stars: number;
  litWindmills: number;
  arrived: number;
  pendingWisps: number;
  weak: boolean;
  sealed: boolean;
  unsealCount: number;
  expanded: boolean;
}

export function createSealState(): SealState {
  return {
    stars: 0,
    litWindmills: 0,
    arrived: 0,
    pendingWisps: 0,
    weak: false,
    sealed: true,
    unsealCount: 0,
    expanded: false,
  };
}

/**
 * The seal weakens iff every star shard (5) and every windmill (4) is complete
 * and all light wisps have arrived at the orb.
 */
export function canWeakenSeal(s: Pick<SealState, 'sealed' | 'weak' | 'stars' | 'litWindmills' | 'arrived' | 'pendingWisps'>): boolean {
  const total = GOALS.stars + GOALS.windmills;
  return (
    s.sealed &&
    !s.weak &&
    s.stars >= GOALS.stars &&
    s.litWindmills >= GOALS.windmills &&
    s.arrived >= total &&
    s.pendingWisps === 0
  );
}

export type RitualOutcome = 'ignore' | 'repel' | 'distorted' | 'unseal';

/**
 * Pure ritual decision when a closed loop is evaluated around the orb.
 * Invariants:
 *  - While sealed && !weak (conditions unmet): circling the orb ALWAYS returns 'repel', never 'unseal'.
 *  - Once unsealed (!sealed): ALWAYS returns 'ignore', never unsealing a second time.
 */
export function evaluateSealRitual(
  sealed: boolean,
  weak: boolean,
  loopEval: Pick<LoopEvaluation, 'enclosesOrb' | 'circularity' | 'radius'>,
): RitualOutcome {
  if (!sealed || !loopEval.enclosesOrb) return 'ignore';
  if (!weak) return 'repel';
  if (loopEval.circularity >= 0.55 && loopEval.radius >= 4) return 'unseal';
  return 'distorted';
}

/** Apply one-time unseal transition on SealState. Returns true iff the seal actually broke. */
export function applySealRitual(s: SealState, loopEval: Pick<LoopEvaluation, 'enclosesOrb' | 'circularity' | 'radius'>): RitualOutcome {
  if (canWeakenSeal(s)) s.weak = true;
  const outcome = evaluateSealRitual(s.sealed, s.weak, loopEval);
  if (outcome === 'unseal') {
    s.sealed = false;
    s.unsealCount += 1;
  }
  return outcome;
}

/** Remove all rim-tagged colliders in place when the lake expands. */
export function removeRimCollidersInPlace<T extends { rim?: boolean }>(colliders: T[]): void {
  for (let i = colliders.length - 1; i >= 0; i--) {
    if (colliders[i].rim) colliders.splice(i, 1);
  }
}
