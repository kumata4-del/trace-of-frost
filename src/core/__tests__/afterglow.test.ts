import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  constellationScore, constellationStars, judgeCatch, laneLength, laneOffset, laneRadius, laneRide, laneScore,
  newConstellationState, nextStarIndex, pickStarTarget, rideGauge, stepConstellation,
} from '../afterglow';
import { AFTER, OUTER, WORLD } from '../config';
import { TAU } from '../utils';

describe('what the woken lake offers: placement', () => {
  const ramps = OUTER.ramps.map((a) => ({ x: Math.cos(a) * OUTER.ringR, z: Math.sin(a) * OUTER.ringR }));

  it('every constellation star lies on open ice, clear of the wall, the ramps and what still stands', () => {
    for (const def of AFTER.constellations) {
      const stars = constellationStars(def);
      expect(stars.length).toBe(def.pts.length);
      for (const s of stars) {
        const r = Math.hypot(s.x, s.z);
        expect(r).toBeLessThan(OUTER.wallR - 3);
        // outside the old lake: nothing that survives the unsealing stands there
        expect(r).toBeGreaterThan(WORLD.lakeRadius - 4);
        for (const rp of ramps) expect(Math.hypot(s.x - rp.x, s.z - rp.z)).toBeGreaterThan(6);
        for (const isl of WORLD.islands) if (!isl.rim) expect(Math.hypot(s.x - isl.x, s.z - isl.z)).toBeGreaterThan(isl.r + 3);
      }
      // consecutive stars are a real stretch of skating apart (a loop may end where it began)
      for (let i = 1; i < stars.length; i++) {
        expect(Math.hypot(stars[i].x - stars[i - 1].x, stars[i].z - stars[i - 1].z)).toBeGreaterThan(AFTER.starReach * 2);
      }
    }
  });

  it('the lanes stay on open ice and clear of the windmills and islands', () => {
    for (const lane of AFTER.lanes) {
      for (let i = 0; i < 360; i++) {
        const t = (i / 360) * TAU, r = laneRadius(lane, t);
        expect(r + lane.half).toBeLessThan(OUTER.wallR);
        const x = Math.cos(t) * r, z = Math.sin(t) * r;
        expect(Math.abs(laneOffset(lane, x, z))).toBeLessThan(1e-6);
        for (const m of WORLD.windmills) expect(Math.hypot(x - m.x, z - m.z)).toBeGreaterThan(lane.half + 3);
        for (const isl of WORLD.islands) if (!isl.rim) expect(Math.hypot(x - isl.x, z - isl.z)).toBeGreaterThan(isl.r + lane.half);
      }
      // measured along a 256-sided polygon, so a hair under the true length
      expect(laneLength(lane)).toBeGreaterThan(TAU * (lane.r - lane.amp) * 0.999);
    }
  });
});

describe('constellations', () => {
  it('joins the stars in order from either end and completes exactly once', () => {
    for (const from of [0, 1]) {
      const n = 6, s = newConstellationState();
      const order = from === 0 ? [0, 1, 2, 3, 4, 5] : [5, 4, 3, 2, 1, 0];
      const events = order.map((i) => stepConstellation(s, n, i, 0.1));
      expect(events).toEqual(['start', 'advance', 'advance', 'advance', 'advance', 'complete']);
      expect(s.done).toBe(true);
      expect(nextStarIndex(s, n)).toBe(-1);
      expect(stepConstellation(s, n, 0, 0.1)).toBe('none');
    }
  });

  it('a loop may be drawn either way round from its shared star', () => {
    for (const second of [1, 3]) {
      const n = 5, s = newConstellationState();
      expect(stepConstellation(s, n, 4, 0.1, 14, true)).toBe('start'); // star 0 and star 4 share a spot
      expect(stepConstellation(s, n, second, 0.1, 14, true)).toBe('advance');
      const rest = second === 1 ? [2, 3, 4] : [2, 1, 0];
      const ev = rest.map((i) => stepConstellation(s, n, i, 0.1, 14, true));
      expect(ev[ev.length - 1]).toBe('complete');
    }
  });

  it('never skips a star, never un-completes, and fades only after the gap', () => {
    fc.assert(fc.property(
      fc.integer({ min: 2, max: 8 }),
      fc.array(fc.tuple(fc.integer({ min: -1, max: 8 }), fc.double({ min: 0, max: 3, noNaN: true })), { maxLength: 80 }),
      (n, steps) => {
        const s = newConstellationState();
        let wasDone = false;
        for (const [reached, dt] of steps) {
          const before = s.lit, waited = s.wait;
          const ev = stepConstellation(s, n, reached < n ? reached : -1, dt, 14);
          expect(s.lit).toBeGreaterThanOrEqual(0);
          expect(s.lit).toBeLessThanOrEqual(n);
          if (ev === 'reset') expect(waited + dt).toBeGreaterThan(14);
          else expect(s.lit - before).toBeGreaterThanOrEqual(0);
          expect(s.lit - before).toBeLessThanOrEqual(1);
          if (wasDone) expect(s.done).toBe(true);
          wasDone = s.done;
          expect(s.done).toBe(s.lit === n);
        }
      },
    ));
  });

  it('scores a brisk drawing higher, and always something', () => {
    expect(constellationScore(6, 10)).toBeGreaterThan(constellationScore(6, 60));
    expect(constellationScore(5, 9999)).toBeGreaterThan(3);
  });
});

describe('aurora lanes', () => {
  it('carries only a skater on the ribbon going with the wind', () => {
    for (const lane of AFTER.lanes) {
      const r = laneRadius(lane, 0);
      expect(laneRide(lane, r, 0, 0, 10)).toBeGreaterThan(0.99); // at (r, 0) the wind blows toward +z (clockwise seen from above)
      expect(laneRide(lane, r, 0, 0, -10)).toBe(0);
      expect(laneRide(lane, r + lane.half + 0.1, 0, 0, 10)).toBe(0);
      expect(laneRide(lane, r, 0, 0, 1)).toBe(0); // too slow to be riding it
    }
  });

  it('the ride is always within 0..1 and the score never negative', () => {
    fc.assert(fc.property(
      fc.double({ min: -100, max: 100, noNaN: true }), fc.double({ min: -100, max: 100, noNaN: true }),
      fc.double({ min: -30, max: 30, noNaN: true }), fc.double({ min: -30, max: 30, noNaN: true }),
      fc.double({ min: 0, max: 5000, noNaN: true }),
      (x, z, vx, vz, m) => {
        for (const lane of AFTER.lanes) {
          const k = laneRide(lane, x, z, vx, vz);
          expect(k).toBeGreaterThanOrEqual(0);
          expect(k).toBeLessThanOrEqual(1);
        }
        expect(laneScore(m)).toBeGreaterThanOrEqual(0);
        if (m < AFTER.laneMin) expect(laneScore(m)).toBe(0);
      },
    ));
  });
});

describe('shooting stars and the whale', () => {
  it('a star is caught only inside the ring and off the ice', () => {
    expect(judgeCatch(1, 1.2)).toBe('catch');
    expect(judgeCatch(1, 0)).toBe('graze');
    expect(judgeCatch(AFTER.shootingStar.catchR + 0.1, 3)).toBe('miss');
    expect(judgeCatch(Number.NaN, 3)).toBe('miss');
  });

  it('always lands on the open lake', () => {
    fc.assert(fc.property(
      fc.double({ min: -95, max: 95, noNaN: true }), fc.double({ min: -95, max: 95, noNaN: true }),
      fc.double({ min: -28, max: 28, noNaN: true }), fc.double({ min: -28, max: 28, noNaN: true }),
      fc.array(fc.double({ min: 0, max: 0.999, noNaN: true }), { minLength: 1, maxLength: 30 }),
      (px, pz, vx, vz, rs) => {
        let i = 0;
        const t = pickStarTarget(px, pz, vx, vz, () => rs[i++ % rs.length], []);
        expect(Number.isFinite(t.x) && Number.isFinite(t.z)).toBe(true);
        expect(Math.hypot(t.x, t.z)).toBeLessThanOrEqual(OUTER.wallR - 6 + 1e-6);
      },
    ));
  });

  it('the ride gauge fills only at pace above the whale and stays within 0..1', () => {
    const w = AFTER.whale;
    let g = 0;
    for (let i = 0; i < 400; i++) g = rideGauge(g, w.near - 1, w.pace + 1, 0.01);
    expect(g).toBe(1);
    expect(rideGauge(0.5, w.near + 1, w.pace + 1, 0.1)).toBeLessThan(0.5);
    expect(rideGauge(0.5, w.near - 1, w.pace - 1, 0.1)).toBeLessThan(0.5);
    fc.assert(fc.property(
      fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 200, noNaN: true }),
      fc.double({ min: 0, max: 28, noNaN: true }), fc.double({ min: 0, max: 0.05, noNaN: true }),
      (g0, d, sp, dt) => {
        const v = rideGauge(g0, d, sp, dt);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      },
    ));
  });
});
