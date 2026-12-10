import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { OUTER, PHYS, WORLD } from '../config';
import { evaluateLoop, findSelfIntersection, judgeMission, removeRimCollidersInPlace } from '../gameLogic';
import {
  applySkatingFriction, type CircleCollider, computeTakeoff, judgeLandingRotations, landScrubFactor,
  resolveCollidersAndBoundary, sanitizeDt, stepAirMotion, stepSkateFacingRecovery, type SkateFacingState,
} from '../physics';
import { damp, dampAngle, segIntersect, smoothstep, TAU, wrapAngle } from '../utils';
import { areaRadius } from '../../world/area';

const extremeNumber = fc.oneof(
  fc.constant(0),
  fc.constant(-0),
  fc.constant(-1),
  fc.constant(-1e6),
  fc.constant(1e-12),
  fc.constant(1 / 60),
  fc.constant(1 / 20),
  fc.constant(10),
  fc.constant(1e6),
  fc.constant(1e30),
  fc.constant(Number.POSITIVE_INFINITY),
  fc.constant(Number.NEGATIVE_INFINITY),
  fc.constant(Number.NaN),
  fc.double({ min: -100, max: 100 }),
);

describe('Implicit Invariants: Formal Verification & Counterexample Guards', () => {
  // -------------------------------------------------------------------------
  // Invariant 1: Extreme / zero / negative / NaN dt never produces NaN or divergence
  // -------------------------------------------------------------------------
  it('never produces NaN or out-of-range values for extreme, zero, negative, or non-finite dt', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1000, max: 1000, noNaN: true }), // a
        fc.double({ min: -1000, max: 1000, noNaN: true }), // b
        extremeNumber, // lambda
        extremeNumber, // dt
        (a, b, lambda, dt) => {
          const sdt = sanitizeDt(dt);
          expect(Number.isFinite(sdt)).toBe(true);
          expect(sdt).toBeGreaterThanOrEqual(0);
          expect(sdt).toBeLessThanOrEqual(1 / 20);

          const d = damp(a, b, lambda, dt);
          expect(Number.isFinite(d)).toBe(true);
          const lo = Math.min(a, b) - 1e-9;
          const hi = Math.max(a, b) + 1e-9;
          expect(d).toBeGreaterThanOrEqual(lo);
          expect(d).toBeLessThanOrEqual(hi);
          if (dt === 0) expect(d).toBe(a);

          const da = dampAngle(a, b, lambda, dt);
          expect(Number.isFinite(da)).toBe(true);
          if (dt === 0) expect(da).toBe(a);

          const ss = smoothstep(a, b, lambda);
          expect(Number.isFinite(ss)).toBe(true);
          expect(ss).toBeGreaterThanOrEqual(0);
          expect(ss).toBeLessThanOrEqual(1);

          // Equal bounds (a === b) must not produce 0/0 NaN
          const ssEq = smoothstep(a, a, b);
          expect(Number.isFinite(ssEq)).toBe(true);

          const wa = wrapAngle(dt);
          expect(Number.isFinite(wa)).toBe(true);
          expect(wa).toBeGreaterThanOrEqual(-Math.PI);
          expect(wa).toBeLessThan(Math.PI + 1e-12);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('keeps skating friction and air motion finite even under extreme dt (0, huge, negative, NaN)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -30, max: 30, noNaN: true }),
        fc.double({ min: -30, max: 30, noNaN: true }),
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        extremeNumber,
        (vx, vz, heading, dt) => {
          const fr = applySkatingFriction(vx, vz, heading, 0, PHYS.kPar, PHYS.kPerp, PHYS.carve, dt);
          expect(Number.isFinite(fr.vx)).toBe(true);
          expect(Number.isFinite(fr.vz)).toBe(true);
          expect(Number.isFinite(fr.speed)).toBe(true);
          expect(fr.speed).toBeLessThanOrEqual(PHYS.maxSpeed + 1e-12);

          const air = stepAirMotion(1.0, 8.0, 0.2, 0.8, 3, 'T', dt);
          expect(Number.isFinite(air.y)).toBe(true);
          expect(Number.isFinite(air.vy)).toBe(true);
          expect(Number.isFinite(air.jumpAngle)).toBe(true);
          expect(Number.isFinite(air.airRot)).toBe(true);

          const state: SkateFacingState = {
            vx, vz, heading, backward: true, faceOff: Math.PI, turnT: -1, turnFrom: 0,
            brake: 0, brakeFace: heading, speed: Math.hypot(vx, vz), vf: 0,
          };
          stepSkateFacingRecovery(state, 1, 0, 0.5, dt);
          expect(Number.isFinite(state.vx)).toBe(true);
          expect(Number.isFinite(state.vz)).toBe(true);
          expect(Number.isFinite(state.heading)).toBe(true);
        },
      ),
      { numRuns: 400 },
    );
  });

  // -------------------------------------------------------------------------
  // Invariant 2: Energy conservation (unpowered glide) & hard speed ceiling
  // -------------------------------------------------------------------------
  it('strictly conserves/dissipates kinetic energy on unpowered glide (no carving perpetual motion)', () => {
    // Explicit regression for the discovered counterexample (Ina Bauer low kPar + lateral carving):
    // Before the energy cap, vf=10, vr=2, kPar=0.16, kPerp=4.0, carve=0.55, dt=0.016 increased |v|^2 from 104 to 104.373!
    const ce = applySkatingFriction(10, 2, Math.PI / 2, 0, PHYS.kParBauer, PHYS.kPerpBauer, PHYS.carve, 0.016);
    expect(ce.speed).toBeLessThanOrEqual(Math.hypot(10, 2) + 1e-12);

    fc.assert(
      fc.property(
        fc.double({ min: -25, max: 25, noNaN: true }), // vx
        fc.double({ min: -25, max: 25, noNaN: true }), // vz
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }), // heading
        fc.double({ min: 0, max: 12, noNaN: true }), // kPar
        fc.double({ min: 0, max: 15, noNaN: true }), // kPerp
        fc.double({ min: 0, max: 1, noNaN: true }), // carve
        fc.double({ min: 0, max: 2, noNaN: true }), // dt
        (vx, vz, heading, kPar, kPerp, carve, dt) => {
          const initialSpeed = Math.hypot(vx, vz);
          const res = applySkatingFriction(vx, vz, heading, 0, kPar, kPerp, carve, dt, PHYS.maxSpeed);
          expect(res.speed).toBeLessThanOrEqual(Math.min(initialSpeed, PHYS.maxSpeed) + 1e-11);
        },
      ),
      { numRuns: 600 },
    );
  });

  it('enforces PHYS.maxSpeed ceiling under arbitrary powered pushes and boosts', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -50, max: 50, noNaN: true }),
        fc.double({ min: -50, max: 50, noNaN: true }),
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        fc.double({ min: -50, max: 200, noNaN: true }), // addVf (huge boost)
        fc.double({ min: 0, max: 0.5, noNaN: true }),
        (vx, vz, heading, addVf, dt) => {
          const res = applySkatingFriction(vx, vz, heading, addVf, PHYS.kPar, PHYS.kPerp, PHYS.carve, dt, PHYS.maxSpeed);
          expect(res.speed).toBeLessThanOrEqual(PHYS.maxSpeed + 1e-12);
          expect(Number.isFinite(res.vx)).toBe(true);
          expect(Number.isFinite(res.vz)).toBe(true);
        },
      ),
      { numRuns: 400 },
    );
  });

  // -------------------------------------------------------------------------
  // Invariant 3: Mid-air unsealing / expansion keeps landing & boundary valid
  // -------------------------------------------------------------------------
  it('lands cleanly with consistent rotation count and new boundary when unsealing happens mid-jump', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 18, noNaN: true }), // speed
        fc.double({ min: 0, max: 1, noNaN: true }), // charge
        fc.boolean(), // backward
        fc.double({ min: 0, max: TAU, noNaN: true }), // flight direction
        fc.double({ min: 0.1, max: 0.9, noNaN: true }), // fraction of flight when unsealing fires
        fc.double({ min: 1 / 120, max: 1 / 20, noNaN: true }), // dt
        (speed, charge, backward, dir, unsealFrac, dt) => {
          // Take off BEFORE awakening (sealed lake, r = 60 heading outward across old boundary r = 65)
          let expanded = false;
          let awakened = false;
          const colliders: CircleCollider[] = WORLD.islands.map((isl) => ({
            x: isl.x, z: isl.z, r: isl.r * 0.92, rim: !!isl.rim,
          }));

          const launch = computeTakeoff(speed, charge, backward, false, 2, awakened, 0, 0, 0, 0.001);
          expect(launch.rot).toBeLessThanOrEqual(4); // pre-awakening takeoff cannot launch a quint

          let x = Math.cos(dir) * (WORLD.lakeRadius - 3);
          let z = Math.sin(dir) * (WORLD.lakeRadius - 3);
          let vx = Math.cos(dir) * Math.max(speed, 6);
          let vz = Math.sin(dir) * Math.max(speed, 6);
          let y = 0.001;
          let vy = launch.vy;
          let jumpT = 0;
          let jumpAngle = 0;
          let landed = false;

          let steps = 0;
          while (!landed && steps < 1000) {
            // Unsealing + awakening triggers mid-air
            if (!expanded && jumpT >= launch.dur * unsealFrac) {
              expanded = true;
              awakened = true;
              removeRimCollidersInPlace(colliders);
            }
            const air = stepAirMotion(y, vy, jumpT, launch.dur, launch.turns, launch.type, dt);
            y = air.y;
            vy = air.vy;
            jumpT = air.jumpT;
            jumpAngle = air.jumpAngle;
            landed = air.landed;

            x += vx * dt;
            z += vz * dt;
            const col = resolveCollidersAndBoundary(x, z, vx, vz, colliders, expanded);
            x = col.x;
            z = col.z;
            vx = col.vx;
            vz = col.vz;
            steps++;
          }

          expect(landed).toBe(true);
          expect(Number.isFinite(x)).toBe(true);
          expect(Number.isFinite(z)).toBe(true);
          expect(Math.hypot(x, z)).toBeLessThanOrEqual(areaRadius(true) + 1e-6);
          expect(Math.hypot(x, z)).toBeLessThanOrEqual(OUTER.wallR + 1e-6);

          const judged = judgeLandingRotations(jumpAngle, launch.type);
          expect(judged).toBe(launch.rot);
          // Even though awakened became true mid-air, a pre-awakening jump cannot falsely clear
          // mission #5 (quint) or #6 (sextuple)
          const m5 = judgeMission(4, awakened, launch.type, judged);
          expect(m5.status).not.toBe('cleared');
          const m6 = judgeMission(5, awakened, launch.type, judged);
          expect(m6.status).not.toBe('cleared');
        },
      ),
      { numRuns: 300 },
    );
  });

  // -------------------------------------------------------------------------
  // Invariant 4: Closed-loop self-intersection picks earliest t (simple loop) & never NaNs
  // -------------------------------------------------------------------------
  it('picks the earliest intersection (smallest t) when a segment crosses multiple older edges (no inner self-intersection)', () => {
    // Explicit counterexample test: a path where the closing segment crosses an older edge at t=0.2
    // and a newer edge at t=0.8. The old code broke at the newer edge (t=0.8), leaving a self-intersecting loop!
    const pts = [
      { x: 0, z: 0 },   // 0
      { x: 0, z: 10 },  // 1  <- edge 0-1 is x=0, z in [0,10] (crossed at t=0.2 when going x=-2 -> x=8 at z=5)
      { x: 6, z: 10 },  // 2
      { x: 6, z: 0 },   // 3  <- edge 2-3 is x=6, z in [0,10] (crossed at t=0.8)
      { x: 3, z: -3 },  // 4
      { x: -2, z: 5 },  // 5  (last)
    ];
    const cur = { x: 8, z: 5 };
    const hit = findSelfIntersection(pts, cur);
    expect(hit).not.toBeNull();
    expect(hit!.index).toBe(0);
    expect(hit!.t).toBeCloseTo(0.2, 6);
    expect(hit!.ix).toBeCloseTo(0, 6);
    expect(hit!.iz).toBeCloseTo(5, 6);

    // Property test: for any simple spiral/polyline extended by a segment, the returned loop
    // has no internal intersection between its closing edge and any non-adjacent loop edge
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            x: fc.double({ min: -50, max: 50, noNaN: true }),
            z: fc.double({ min: -50, max: 50, noNaN: true }),
          }),
          { minLength: 5, maxLength: 30 },
        ),
        fc.record({
          x: fc.double({ min: -50, max: 50, noNaN: true }),
          z: fc.double({ min: -50, max: 50, noNaN: true }),
        }),
        (pts, cur) => {
          const res = findSelfIntersection(pts, cur);
          if (!res) return;
          // Intersection parameter must lie in [0, 1] and be minimal among all crossed older segments
          expect(res.t).toBeGreaterThanOrEqual(0);
          expect(res.t).toBeLessThanOrEqual(1);
          const last = pts[pts.length - 1];
          for (let i = pts.length - 4; i >= 0; i--) {
            const t = segIntersect(last.x, last.z, cur.x, cur.z, pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z);
            if (t >= 0) {
              expect(res.t).toBeLessThanOrEqual(t + 1e-8);
            }
          }
          // Loop must be closed (first === last) and evaluateLoop must never produce NaN
          expect(res.loop[0].x).toBe(res.loop[res.loop.length - 1].x);
          expect(res.loop[0].z).toBe(res.loop[res.loop.length - 1].z);
          const ev = evaluateLoop(res.loop, 0, 0);
          if (ev) {
            expect(Number.isFinite(ev.area)).toBe(true);
            expect(Number.isFinite(ev.perimeter)).toBe(true);
            expect(Number.isFinite(ev.radius)).toBe(true);
            expect(Number.isFinite(ev.circularity)).toBe(true);
            expect(ev.area).toBeGreaterThanOrEqual(6);
            expect(ev.perimeter).toBeGreaterThanOrEqual(8);
            expect(ev.circularity).toBeGreaterThanOrEqual(0);
            expect(ev.circularity).toBeLessThanOrEqual(1);
          }
        },
      ),
      { numRuns: 400 },
    );
  });

  // -------------------------------------------------------------------------
  // Invariant 5: Collider exact center overlap & boundary containment
  // -------------------------------------------------------------------------
  it('resolves exact collider center overlap without NaN and always contains position within boundary', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -40, max: 40, noNaN: true }),
        fc.double({ min: -40, max: 40, noNaN: true }),
        fc.double({ min: 0.5, max: 10, noNaN: true }),
        fc.double({ min: -20, max: 20, noNaN: true }),
        fc.double({ min: -20, max: 20, noNaN: true }),
        fc.boolean(),
        (cx, cz, cr, vx, vz, expanded) => {
          const colliders: CircleCollider[] = [{ x: cx, z: cz, r: cr }];
          // Start at exact center of the collider (d === 0)
          const res = resolveCollidersAndBoundary(cx, cz, vx, vz, colliders, expanded);
          expect(Number.isFinite(res.x)).toBe(true);
          expect(Number.isFinite(res.z)).toBe(true);
          expect(Number.isFinite(res.vx)).toBe(true);
          expect(Number.isFinite(res.vz)).toBe(true);
          // Pushed out to at least collider radius + player radius
          expect(Math.hypot(res.x - cx, res.z - cz)).toBeGreaterThanOrEqual(cr + PHYS.radius - 1e-6);
          // Still strictly inside lake boundary
          expect(Math.hypot(res.x, res.z)).toBeLessThanOrEqual(areaRadius(expanded) + 1e-6);
          // Speed never increases on collision
          expect(Math.hypot(res.vx, res.vz)).toBeLessThanOrEqual(Math.hypot(vx, vz) + 1e-10);
        },
      ),
      { numRuns: 300 },
    );
  });

  // -------------------------------------------------------------------------
  // Invariant 6: World geometry — no non-rim collider remains in the expanded outer ring,
  // and degenerate segments/loops never produce NaN
  // -------------------------------------------------------------------------
  it('guarantees zero non-rim colliders encroach on the old boundary or expanded zone, and degenerate geometry is NaN-free', () => {
    const oldR = areaRadius(false);
    // All permanent islands and windmills must sit strictly inside the old lake with margin
    for (const isl of WORLD.islands) {
      if (isl.rim) continue;
      expect(Math.hypot(isl.x, isl.z) + isl.r).toBeLessThan(oldR - 2);
    }
    for (const wm of WORLD.windmills) {
      expect(Math.hypot(wm.x, wm.z) + 1.9).toBeLessThan(oldR - 2);
    }
    // Outer jump ramps must sit strictly inside OUTER.wallR
    expect(OUTER.ringR).toBeLessThan(OUTER.wallR);

    // Degenerate segments (zero-length, collinear, overlapping) must never return NaN
    expect(segIntersect(0, 0, 0, 0, 0, 0, 1, 1)).toBe(-1);
    expect(segIntersect(0, 0, 5, 0, 1, 0, 6, 0)).toBe(-1);
    expect(evaluateLoop([{ x: 0, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 0 }], 0, 0)).toBeNull();
    expect(evaluateLoop([{ x: 0, z: 0 }, { x: 1, z: 0 }], 0, 0)).toBeNull();

    // Regular N-gon centered on orb must measure radius accurately (no duplicate closing-vertex bias)
    fc.assert(
      fc.property(
        fc.double({ min: 4.5, max: 30, noNaN: true }),
        fc.integer({ min: 20, max: 72 }),
        (r, n) => {
          const loop = Array.from({ length: n + 1 }, (_, i) => {
            const a = (i / n) * TAU;
            return { x: Math.cos(a) * r, z: Math.sin(a) * r };
          });
          const ev = evaluateLoop(loop, 0, 0);
          expect(ev).not.toBeNull();
          expect(ev!.enclosesOrb).toBe(true);
          expect(Math.abs(ev!.radius - r)).toBeLessThan(1e-6);
          expect(ev!.circularity).toBeGreaterThan(0.95);
          expect(ev!.circularity).toBeLessThanOrEqual(1);
        },
      ),
      { numRuns: 100 },
    );
  });

  // -------------------------------------------------------------------------
  // Invariant 7: Forward -> S (backward transition) -> W (forward recovery) round-trip
  // -------------------------------------------------------------------------
  it('supports clean forward -> brake-to-backward -> push-to-forward round-trip for arbitrary headings and speeds', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 14, noNaN: true }),
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        (initSpeed, heading) => {
          const s: SkateFacingState = {
            vx: Math.sin(heading) * initSpeed,
            vz: Math.cos(heading) * initSpeed,
            heading,
            backward: false,
            faceOff: 0,
            turnT: -1,
            turnFrom: 0,
            brake: 0,
            brakeFace: heading,
            speed: initSpeed,
            vf: initSpeed,
          };
          const dt = 1 / 60;
          // Phase 1: hold S until hockey stop completes and switches to backward skating
          for (let i = 0; i < 240 && !s.backward; i++) {
            stepSkateFacingRecovery(s, 0, 1, 0, dt);
          }
          expect(s.backward).toBe(true);
          // Accelerate backward a bit
          for (let i = 0; i < 60; i++) stepSkateFacingRecovery(s, 0, 1, 0, dt);
          expect(s.backward).toBe(true);
          expect(s.speed).toBeGreaterThan(1);

          // Phase 2: hold W -> must recover to forward skating and gain forward speed
          for (let i = 0; i < 120; i++) stepSkateFacingRecovery(s, 1, 0, 0, dt);
          expect(s.backward).toBe(false);
          expect(s.faceOff).toBe(0);
          expect(s.vf).toBeGreaterThan(1);
        },
      ),
      { numRuns: 200 },
    );
  });

  // -------------------------------------------------------------------------
  // Invariant: a landing without GOE costs the same speed at any frame rate, and never in one step
  // -------------------------------------------------------------------------
  it('spreads the landing scrub over the wobble: same total at any frame rate, no single-step jolt', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 1 / 240, max: 1 / 20, noNaN: true }), { minLength: 1, maxLength: 12 }),
        (steps) => {
          // the player's own loop: take the factor for this step, then count the wobble down
          let left = PHYS.landScrubTime, v = 1, worst = 1;
          for (let i = 0; left > 0 && i < 1000; i++) {
            const dt = steps[i % steps.length];
            const f = landScrubFactor(left, dt);
            expect(f).toBeGreaterThan(0);
            expect(f).toBeLessThanOrEqual(1);
            // extra drag only: a step never takes more than the whole penalty, and a display-rate
            // step takes a small part of it
            if (dt <= 1 / 60) worst = Math.min(worst, f);
            v *= f;
            left -= dt;
          }
          expect(v).toBeCloseTo(1 - PHYS.landScrub, 9);
          expect(worst).toBeGreaterThan(1 - PHYS.landScrub * 0.2);
        },
      ),
      { numRuns: 300 },
    );
    // nothing left of the wobble, or a step that is not a step: no change
    for (const left of [0, -1, Number.NaN]) expect(landScrubFactor(left, 1 / 60)).toBe(1);
    for (const dt of [0, -1, Number.NaN]) expect(landScrubFactor(0.3, dt)).toBe(1);
    // the drag is a bell: none at either end of the wobble, most in the middle
    const T = PHYS.landScrubTime, d = 1 / 120;
    const first = landScrubFactor(T, d), mid = landScrubFactor(T / 2 + d / 2, d), last = landScrubFactor(d, d);
    expect(first).toBeGreaterThan(mid);
    expect(last).toBeGreaterThan(mid);
    expect(first).toBeGreaterThan(0.9995);
    expect(last).toBeGreaterThan(0.9995);
  });
});
