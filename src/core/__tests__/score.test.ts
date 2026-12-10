import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  FLOW_MAX_CHAIN, type FlowKind, flowMult, linkFlow, newFlow, skyProgress, tickFlow,
} from '../afterglow';
import { AFTER } from '../config';
import { BEST_KEY, bestTitle, emptyBest, loadBest, mergeBest, parseBest, saveBest } from '../records';

const KINDS: FlowKind[] = ['jump', 'lane', 'constellation', 'star', 'whale', 'dodge'];
const kindArb = fc.constantFrom(...KINDS);

describe('the sky keeps waking', () => {
  it('the steps are in rising order and all named', () => {
    let prev = 0;
    for (const s of AFTER.sky) {
      expect(s.at).toBeGreaterThan(prev);
      expect(s.name.length).toBeGreaterThan(0);
      expect(s.what.length).toBeGreaterThan(0);
      prev = s.at;
    }
    expect(AFTER.skyStarWait.length).toBe(AFTER.sky.length + 1);
  });

  it('a step is reached exactly at its threshold', () => {
    expect(skyProgress(0)).toEqual({ step: 0, k: 0, toNext: AFTER.sky[0].at });
    AFTER.sky.forEach((s, i) => {
      expect(skyProgress(s.at - 0.01).step).toBe(i);
      expect(skyProgress(s.at).step).toBe(i + 1);
    });
    const top = skyProgress(1e6);
    expect(top).toEqual({ step: AFTER.sky.length, k: 1, toNext: 0 });
  });

  it('never goes backwards as points come in, and survives junk', () => {
    fc.assert(fc.property(fc.double({ min: 0, max: 500, noNaN: true }), fc.double({ min: 0, max: 50, noNaN: true }), (a, d) => {
      const x = skyProgress(a), y = skyProgress(a + d);
      expect(y.step).toBeGreaterThanOrEqual(x.step);
      expect(x.k).toBeGreaterThanOrEqual(0);
      expect(x.k).toBeLessThanOrEqual(1);
      expect(x.toNext).toBeGreaterThanOrEqual(0);
    }));
    for (const junk of [NaN, -5, Infinity, -Infinity]) expect(skyProgress(junk).step).toBe(0);
  });
});

describe('flow: linking different kinds of tricks', () => {
  it('a different trick in time raises the multiplier one step', () => {
    const s = newFlow();
    expect(linkFlow(s, 'jump')).toBe('start');
    expect(flowMult(s.chain)).toBe(1);
    expect(linkFlow(s, 'lane')).toBe('rise');
    expect(flowMult(s.chain)).toBe(1 + AFTER.flow.step);
    expect(linkFlow(s, 'jump')).toBe('rise');
    expect(flowMult(s.chain)).toBe(1 + 2 * AFTER.flow.step);
  });

  it('the same trick again neither raises it nor buys time', () => {
    const s = newFlow();
    linkFlow(s, 'jump');
    linkFlow(s, 'star');
    tickFlow(s, 5);
    const t = s.t, chain = s.chain;
    expect(linkFlow(s, 'star')).toBe('same');
    expect(s.t).toBe(t);
    expect(s.chain).toBe(chain);
  });

  it('runs out after the window and starts again from ×1', () => {
    const s = newFlow();
    linkFlow(s, 'jump');
    linkFlow(s, 'whale');
    expect(tickFlow(s, AFTER.flow.window - 0.1)).toBe(false);
    expect(tickFlow(s, 0.2)).toBe(true); // a raised multiplier was lost
    expect(flowMult(s.chain)).toBe(1);
    expect(tickFlow(s, 1)).toBe(false);
    expect(linkFlow(s, 'whale')).toBe('start'); // even the same kind: it is a new run
    // a run that never rose ends quietly
    expect(tickFlow(s, AFTER.flow.window + 1)).toBe(false);
  });

  it('tops out at the maximum and keeps going while tricks alternate', () => {
    const s = newFlow();
    linkFlow(s, 'jump');
    for (let i = 0; i < FLOW_MAX_CHAIN; i++) expect(linkFlow(s, i % 2 ? 'jump' : 'lane')).toBe('rise');
    expect(flowMult(s.chain)).toBe(AFTER.flow.max);
    tickFlow(s, 6);
    expect(linkFlow(s, s.last === 'jump' ? 'lane' : 'jump')).toBe('keep');
    expect(s.t).toBe(AFTER.flow.window);
    expect(flowMult(s.chain)).toBe(AFTER.flow.max);
  });

  it('whatever happens: the multiplier stays within 1..max and one kind alone never raises it', () => {
    const step = fc.record({ kind: kindArb, wait: fc.double({ min: 0, max: 20, noNaN: true }) });
    fc.assert(fc.property(fc.array(step, { maxLength: 60 }), (steps) => {
      const s = newFlow();
      for (const st of steps) {
        tickFlow(s, st.wait);
        linkFlow(s, st.kind);
        const m = flowMult(s.chain);
        expect(m).toBeGreaterThanOrEqual(1);
        expect(m).toBeLessThanOrEqual(AFTER.flow.max);
        expect(s.t).toBeLessThanOrEqual(AFTER.flow.window);
      }
    }));
    fc.assert(fc.property(kindArb, fc.array(fc.double({ min: 0, max: 20, noNaN: true }), { maxLength: 40 }), (kind, waits) => {
      const s = newFlow();
      for (const w of waits) {
        tickFlow(s, w);
        linkFlow(s, kind);
        expect(s.chain).toBe(0);
      }
    }));
  });
});

describe('personal bests', () => {
  const run = () => ({ ...emptyBest(), resonance: 80, sky: 2, flow: 1.75, jumpScore: 17.05, jumpName: '4Lz (GOE)', lane: 312, stars: 3, unseal: 400, cons: [20, 0, 31.5, 0] });

  it('the first visit sets every record it has', () => {
    const { best, improved } = mergeBest(emptyBest(), run());
    expect(best).toEqual(run());
    expect(improved.sort()).toEqual(['cons0', 'cons2', 'flow', 'jumpScore', 'lane', 'resonance', 'sky', 'stars', 'unseal'].sort());
  });

  it('scores keep the higher value, times the lower one, and nothing is lost', () => {
    const old = run();
    const now = { ...emptyBest(), resonance: 60, sky: 3, flow: 1.5, jumpScore: 20, jumpName: '5T', lane: 100, stars: 5, unseal: 350, cons: [25, 18, 0, 0] };
    const { best, improved } = mergeBest(old, now);
    expect(best).toEqual({ resonance: 80, sky: 3, flow: 1.75, jumpScore: 20, jumpName: '5T', lane: 312, stars: 5, unseal: 350, cons: [20, 18, 31.5, 0] });
    expect(improved.sort()).toEqual(['cons1', 'jumpScore', 'sky', 'stars', 'unseal'].sort());
    expect(old).toEqual(run()); // inputs untouched
    expect(mergeBest(best, now).improved).toEqual([]); // merging the same visit again changes nothing
  });

  it('reads whatever is in storage without throwing', () => {
    for (const raw of [null, undefined, '', 'not json', '42', 'null', '[]', '{"resonance":"lots","cons":"x","sky":99,"flow":-1}']) {
      const b = parseBest(raw);
      expect(b.cons.length).toBe(AFTER.constellations.length);
      expect(Number.isFinite(b.resonance)).toBe(true);
      expect(b.sky).toBeLessThanOrEqual(AFTER.sky.length);
      expect(b.flow).toBeGreaterThanOrEqual(0);
    }
    expect(parseBest(JSON.stringify(run()))).toEqual(run());
  });

  it('round-trips through a store, and a blocked store is not an error', () => {
    const mem = new Map<string, string>();
    const st = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    saveBest(run(), st);
    expect(mem.has(BEST_KEY)).toBe(true);
    expect(loadBest(st)).toEqual(run());
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(loadBest(blocked)).toEqual(emptyBest());
    expect(() => saveBest(run(), blocked)).not.toThrow();
    expect(loadBest(null)).toEqual(emptyBest());
  });

  it('the title follows the record upwards', () => {
    const b = emptyBest();
    const titles = [bestTitle(b)];
    b.resonance = 12; titles.push(bestTitle(b));
    b.unseal = 300; titles.push(bestTitle(b));
    for (let s = 1; s <= AFTER.sky.length; s++) { b.sky = s; titles.push(bestTitle(b)); }
    expect(new Set(titles).size).toBe(titles.length); // every stage has its own name
  });
});

describe('edge charge levels (what the arc beside the skater shows)', () => {
  it('three levels, the last one is what quint and sextuple call MAX', async () => {
    const { CHARGE_LEVELS, chargeLevel, isQuintReady, isSextReady } = await import('../physics');
    expect(CHARGE_LEVELS).toEqual([0.3, 0.6, 0.95]);
    expect([0, 0.29, 0.3, 0.59, 0.6, 0.94, 0.95, 1].map(chargeLevel)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    for (const junk of [NaN, -1, undefined as unknown as number]) expect(chargeLevel(junk)).toBe(0);
    fc.assert(fc.property(fc.double({ min: 0, max: 1, noNaN: true }), (c) => {
      // the big take-offs are on offer exactly from level 3
      expect(isQuintReady(true, true, c, 1, 1)).toBe(chargeLevel(c) === 3);
      expect(isSextReady(true, true, c, 1, 1)).toBe(chargeLevel(c) === 3);
    }));
  });
});
