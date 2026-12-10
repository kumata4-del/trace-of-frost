import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { GOALS, JUMPS, type JumpType, MISSIONS, OUTER, PHYS, WORLD } from '../config';
import {
  applySealRitual, canWeakenSeal, createSealState, evaluateLoop, judgeMission, removeRimCollidersInPlace,
} from '../gameLogic';
import {
  type CircleCollider, computeTakeoff, countRotations, judgeLandingRotations,
  resolveCollidersAndBoundary, stepAirMotion, stepSkateFacingRecovery, type SkateFacingState,
} from '../physics';
import { areaRadius, areaSDF } from '../../world/area';
import { TAU } from '../utils';

/** Helper: build a regular N-gon closed loop centered at (cx, cz) with radius R. */
function makeCircleLoop(cx: number, cz: number, r: number, n = 48): { x: number; z: number }[] {
  const pts: { x: number; z: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * TAU;
    pts.push({ x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r });
  }
  return pts;
}

describe('Regression Property-Based Tests for Previously Fixed Bugs', () => {
  // -------------------------------------------------------------------------
  // Bug 1: Backward skating lock — holding Up/W must ALWAYS recover to forward
  // -------------------------------------------------------------------------
  it('always recovers from backward skating to forward skating when holding push (no backward lock)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -25, max: 25, noNaN: true }), // vx
        fc.double({ min: -25, max: 25, noNaN: true }), // vz
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }), // heading
        fc.double({ min: 0, max: 1, noNaN: true }), // initial brake
        fc.oneof(fc.constant(-1), fc.double({ min: 0, max: 0.99, noNaN: true })), // turnT
        fc.double({ min: 0, max: 1, noNaN: true }), // simultaneous brakeInput
        fc.double({ min: -1, max: 1, noNaN: true }), // steer
        fc.double({ min: 1 / 120, max: 1 / 20, noNaN: true }), // dt
        (vx, vz, heading, brake, turnT, brakeInput, steer, dt) => {
          const speed = Math.hypot(vx, vz);
          const fx = Math.sin(heading);
          const fz = Math.cos(heading);
          const s: SkateFacingState = {
            vx,
            vz,
            heading,
            backward: true,
            faceOff: Math.PI,
            turnT,
            turnFrom: turnT >= 0 ? 0 : 0, // if mid-turn from forward->backward, finishes to backward then recovers
            brake,
            brakeFace: heading,
            speed,
            vf: vx * fx + vz * fz,
          };

          // Hold push = 1 for up to 2.0 seconds
          let elapsed = 0;
          let recoveredAt = -1;
          while (elapsed < 2.0) {
            stepSkateFacingRecovery(s, 1, brakeInput, steer, dt);
            elapsed += dt;
            if (!s.backward && s.turnT < 0 && s.faceOff === 0 && recoveredAt < 0) {
              recoveredAt = elapsed;
            }
          }

          // Must recover to forward skating well within 2s and never flip back to backward while holding push
          expect(recoveredAt).toBeGreaterThanOrEqual(0);
          expect(recoveredAt).toBeLessThanOrEqual(1.2);
          expect(s.backward).toBe(false);
          expect(s.faceOff).toBe(0);
          expect(s.vf).toBeGreaterThan(0);
        },
      ),
      { numRuns: 400 },
    );
  });

  // -------------------------------------------------------------------------
  // Bug 2: Air rotation angle, judged rotations (3/4/5 quint/6 sextuple), and sequential mission match
  // -------------------------------------------------------------------------
  it('keeps air rotation angle, judged rotation count, takeoff target, and sequential mission judgement strictly consistent', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 22, noNaN: true }), // speed
        fc.double({ min: 0, max: 1, noNaN: true }), // charge
        fc.boolean(), // backward
        fc.boolean(), // drift
        fc.integer({ min: 0, max: 3 }), // resonance level
        fc.boolean(), // awakened
        fc.double({ min: 0, max: 2, noNaN: true }), // goeBoostT
        fc.double({ min: 0, max: 1, noNaN: true }), // tailwind
        fc.double({ min: 0, max: 5, noNaN: true }), // extraVy (ramp)
        fc.double({ min: 0.001, max: 1.5, noNaN: true }), // startY
        fc.array(fc.double({ min: 0.004, max: 1 / 20, noNaN: true }), { minLength: 5, maxLength: 40 }), // variable dt sequence
        (speed, charge, backward, drift, level, awakened, goeBoostT, tailwind, extraVy, startY, dtSeq) => {
          const launch = computeTakeoff(speed, charge, backward, drift, level, awakened, goeBoostT, tailwind, extraVy, startY);

          // Invariants at takeoff
          expect(launch.dur).toBeGreaterThan(0);
          expect(launch.rot).toBeGreaterThanOrEqual(1);
          expect(launch.rot).toBeLessThanOrEqual(JUMPS[launch.type].max);
          if (launch.type === 'A') expect(launch.rot).toBeLessThanOrEqual(4);
          if (!awakened) expect(launch.rot).toBeLessThanOrEqual(4);
          if (launch.quint) {
            expect(awakened).toBe(true);
            expect(backward).toBe(true);
            expect(launch.rot).toBe(5);
            expect(launch.sext).toBe(false);
          }
          // six rotations: only with the GOE boost and the tailwind together, never by airtime alone
          expect(launch.rot === 6).toBe(launch.sext);
          if (launch.sext) {
            expect(awakened).toBe(true);
            expect(backward).toBe(true);
            expect(charge).toBeGreaterThanOrEqual(0.95);
            expect(goeBoostT).toBeGreaterThan(0);
            expect(tailwind).toBeGreaterThan(0.5);
          }

          // Simulate full flight with variable frame rates until touchdown
          let y = startY;
          let vy = launch.vy;
          let jumpT = 0;
          let jumpAngle = 0;
          let lastAirRot = 0;
          let landed = false;
          let stepIdx = 0;
          while (!landed && stepIdx < 2000) {
            const dt = dtSeq[stepIdx % dtSeq.length];
            const res = stepAirMotion(y, vy, jumpT, launch.dur, launch.turns, launch.type, dt);
            // Air rotation count must be monotonically non-decreasing during flight
            expect(res.airRot).toBeGreaterThanOrEqual(lastAirRot);
            y = res.y;
            vy = res.vy;
            jumpT = res.jumpT;
            jumpAngle = res.jumpAngle;
            lastAirRot = res.airRot;
            landed = res.landed;
            stepIdx++;
          }

          expect(landed).toBe(true);
          const counted = countRotations(jumpAngle, launch.type);
          const judged = judgeLandingRotations(jumpAngle, launch.type);

          // Actual turned rotations, live air counter, takeoff plan, and landing judgement all agree
          expect(counted).toBe(launch.rot);
          expect(judged).toBe(launch.rot);
          expect(lastAirRot).toBe(launch.rot);
          expect(Number.isFinite(JUMPS[launch.type].base[judged])).toBe(true);

          // Check consistency against every sequential mission
          for (let mi = 0; mi < MISSIONS.length; mi++) {
            const m = MISSIONS[mi];
            const mj = judgeMission(mi, awakened, launch.type, judged);
            const expectedForward = launch.type === 'A';
            const shouldClear = expectedForward === m.forward && judged >= m.rot && (!m.awakened || awakened);
            if (shouldClear) {
              expect(mj.status).toBe('cleared');
              expect(mj.nextMission).toBe(mi + 1);
            } else {
              expect(mj.status).not.toBe('cleared');
              expect(mj.nextMission).toBe(mi);
            }
          }
        },
      ),
      { numRuns: 400 },
    );
  });

  // -------------------------------------------------------------------------
  // Bug 3: Seal requires 5 stars + 4 windmills; never breaks before, breaks exactly once after
  // -------------------------------------------------------------------------
  it('never breaks the seal before 5 stars + 4 windmills are met, and unseals exactly once afterwards', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 7 }), // stars
        fc.integer({ min: 0, max: 6 }), // litWindmills
        fc.integer({ min: 0, max: 12 }), // arrived wisps
        fc.integer({ min: 0, max: 4 }), // pending wisps
        fc.double({ min: 5, max: 25, noNaN: true }), // circle radius
        fc.integer({ min: 1, max: 5 }), // repeat attempts
        (stars, litWindmills, arrived, pendingWisps, radius, attempts) => {
          const s = createSealState();
          s.stars = stars;
          s.litWindmills = litWindmills;
          s.arrived = arrived;
          s.pendingWisps = pendingWisps;

          const loop = makeCircleLoop(WORLD.orb.x, WORLD.orb.z, radius, 48);
          const ev = evaluateLoop(loop, WORLD.orb.x, WORLD.orb.z)!;
          expect(ev).not.toBeNull();
          expect(ev.enclosesOrb).toBe(true);
          expect(ev.circularity).toBeGreaterThanOrEqual(0.55);

          const conditionsMet =
            stars >= GOALS.stars &&
            litWindmills >= GOALS.windmills &&
            arrived >= GOALS.stars + GOALS.windmills &&
            pendingWisps === 0;

          expect(canWeakenSeal(s)).toBe(conditionsMet);

          for (let k = 0; k < attempts; k++) {
            const outcome = applySealRitual(s, ev);
            if (!conditionsMet) {
              expect(outcome).toBe('repel');
              expect(s.sealed).toBe(true);
              expect(s.unsealCount).toBe(0);
            } else if (k === 0) {
              expect(outcome).toBe('unseal');
              expect(s.sealed).toBe(false);
              expect(s.unsealCount).toBe(1);
            } else {
              // Subsequent circles must never unseal a second time
              expect(outcome).toBe('ignore');
              expect(s.sealed).toBe(false);
              expect(s.unsealCount).toBe(1);
            }
          }
        },
      ),
      { numRuns: 400 },
    );
  });

  // -------------------------------------------------------------------------
  // Bug 4: After unsealing, old outer boundary & rim colliders are completely gone
  // -------------------------------------------------------------------------
  it('completely disables old rim colliders and old boundary after expansion, enforcing only OUTER.wallR', () => {
    // Build the exact collider list used in production (islands + orb + arches)
    const buildColliders = (): CircleCollider[] => {
      const list: CircleCollider[] = [];
      for (const isl of WORLD.islands) list.push({ x: isl.x, z: isl.z, r: isl.r * 0.92, rim: !!isl.rim });
      list.push({ x: WORLD.orb.x, z: WORLD.orb.z, r: 2.45 });
      for (const ang of WORLD.archAngles) {
        const x = Math.cos(ang) * WORLD.archRadius;
        const z = Math.sin(ang) * WORLD.archRadius;
        const rx = Math.cos(ang);
        const rz = Math.sin(ang);
        list.push({ x: x + rx * 1.95, z: z + rz * 1.95, r: 0.6, rim: true });
        list.push({ x: x - rx * 1.95, z: z - rz * 1.95, r: 0.6, rim: true });
      }
      return list;
    };

    const colliders = buildColliders();
    expect(colliders.some((c) => c.rim)).toBe(true);
    removeRimCollidersInPlace(colliders);
    expect(colliders.some((c) => c.rim)).toBe(false);

    const oldBoundaryR = areaRadius(false);
    const newBoundaryR = areaRadius(true);
    expect(oldBoundaryR).toBe(WORLD.lakeRadius - 1);
    expect(newBoundaryR).toBe(OUTER.wallR);

    fc.assert(
      fc.property(
        fc.double({ min: 0, max: TAU, noNaN: true }), // angle
        fc.double({ min: oldBoundaryR - 0.5, max: newBoundaryR - 0.01, noNaN: true }), // radius across old boundary & open zone
        fc.double({ min: -20, max: 20, noNaN: true }), // vx
        fc.double({ min: -20, max: 20, noNaN: true }), // vz
        (ang, r, vx, vz) => {
          const x = Math.cos(ang) * r;
          const z = Math.sin(ang) * r;
          // No remaining collider lies in r >= oldBoundaryR - 0.5 (inner islands are at r <= 42)
          expect(areaSDF(x, z, true)).toBeLessThan(0);
          const res = resolveCollidersAndBoundary(x, z, vx, vz, colliders, true);
          // Zero pushback & zero velocity change across the old boundary!
          expect(res.x).toBeCloseTo(x, 10);
          expect(res.z).toBeCloseTo(z, 10);
          expect(res.vx).toBeCloseTo(vx, 10);
          expect(res.vz).toBeCloseTo(vz, 10);
          expect(res.wallHitVn).toBe(0);
        },
      ),
      { numRuns: 400 },
    );

    // Beyond the new outer wall, skater is always clamped to OUTER.wallR
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: TAU, noNaN: true }),
        fc.double({ min: newBoundaryR + 0.01, max: newBoundaryR + 60, noNaN: true }),
        fc.double({ min: -25, max: 25, noNaN: true }),
        fc.double({ min: -25, max: 25, noNaN: true }),
        (ang, r, vx, vz) => {
          const x = Math.cos(ang) * r;
          const z = Math.sin(ang) * r;
          const res = resolveCollidersAndBoundary(x, z, vx, vz, colliders, true);
          expect(Math.hypot(res.x, res.z)).toBeLessThanOrEqual(OUTER.wallR + 1e-6);
          expect(Math.hypot(res.vx, res.vz)).toBeLessThanOrEqual(Math.hypot(vx, vz) + 1e-10);
        },
      ),
      { numRuns: 400 },
    );
  });

  // Explicit check that every jump type/rotation in the catalog has a finite base value
  it('guarantees JUMPS base table is defined for every valid rotation count', () => {
    const types: JumpType[] = ['A', 'T', 'Lz'];
    for (const t of types) {
      for (let n = 1; n <= JUMPS[t].max; n++) {
        expect(Number.isFinite(JUMPS[t].base[n])).toBe(true);
        expect(JUMPS[t].base[n]).toBeGreaterThan(0);
      }
      // Over-rotated angles clamp safely to max
      expect(judgeLandingRotations(100 * TAU, t)).toBe(JUMPS[t].max);
      expect(judgeLandingRotations(-5, t)).toBe(1);
      expect(judgeLandingRotations(Number.NaN, t)).toBe(1);
    }
    expect(PHYS.maxSpeed).toBeGreaterThan(20);
  });
});
