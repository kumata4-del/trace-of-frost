import { AFTER } from './config';

// ---------------------------------------------------------------------------
// Personal bests, kept between visits (localStorage). Pure rules first, the
// storage wrapper at the bottom. A value of 0 always means "no record yet".
// ---------------------------------------------------------------------------

export interface Best {
  /** highest resonance reached in one visit */
  resonance: number;
  /** deepest sky step reached, 0..AFTER.sky.length */
  sky: number;
  /** highest flow multiplier */
  flow: number;
  jumpScore: number;
  jumpName: string;
  /** longest unbroken run along an aurora lane (m) */
  lane: number;
  /** most shooting stars caught in one visit */
  stars: number;
  /** fastest time to wake the frozen sky (s) */
  unseal: number;
  /** fastest drawing of each constellation (s), in AFTER.constellations order */
  cons: number[];
}

export const BEST_KEY = 'trace-of-frost.best.v1';

export function emptyBest(): Best {
  return { resonance: 0, sky: 0, flow: 0, jumpScore: 0, jumpName: '', lane: 0, stars: 0, unseal: 0, cons: AFTER.constellations.map(() => 0) };
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** Read a stored record; anything missing or malformed counts as "no record yet". */
export function parseBest(raw: string | null | undefined): Best {
  const b = emptyBest();
  if (!raw) return b;
  let o: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return b;
    o = parsed as Record<string, unknown>;
  } catch {
    return b;
  }
  b.resonance = num(o.resonance);
  b.sky = Math.min(AFTER.sky.length, Math.floor(num(o.sky)));
  b.flow = Math.min(AFTER.flow.max, num(o.flow));
  b.jumpScore = num(o.jumpScore);
  b.jumpName = b.jumpScore > 0 && typeof o.jumpName === 'string' ? o.jumpName.slice(0, 24) : '';
  b.lane = num(o.lane);
  b.stars = Math.floor(num(o.stars));
  b.unseal = num(o.unseal);
  if (Array.isArray(o.cons)) b.cons = b.cons.map((_, i) => num((o.cons as unknown[])[i]));
  return b;
}

/** Which records `run` (this visit so far, same shape) beats. Returns the merged record and the keys that improved. */
export function mergeBest(best: Best, run: Best): { best: Best; improved: string[] } {
  const out: Best = { ...best, cons: best.cons.slice() };
  const improved: string[] = [];
  const more = (k: 'resonance' | 'sky' | 'flow' | 'lane' | 'stars') => {
    if (run[k] > out[k]) {
      out[k] = run[k];
      improved.push(k);
    }
  };
  more('resonance');
  more('sky');
  more('flow');
  more('lane');
  more('stars');
  if (run.jumpScore > out.jumpScore) {
    out.jumpScore = run.jumpScore;
    out.jumpName = run.jumpName;
    improved.push('jumpScore');
  }
  // times: lower is better, 0 = not done
  if (run.unseal > 0 && (out.unseal === 0 || run.unseal < out.unseal)) {
    out.unseal = run.unseal;
    improved.push('unseal');
  }
  for (let i = 0; i < out.cons.length; i++) {
    const t = run.cons[i] ?? 0;
    if (t > 0 && (out.cons[i] === 0 || t < out.cons[i])) {
      out.cons[i] = t;
      improved.push(`cons${i}`);
    }
  }
  return { best: out, improved };
}

/** The name the notebook gives the skater, from how far the record goes. */
export function bestTitle(b: Best): string {
  if (b.sky >= 4) return '満天の舞い手';
  if (b.sky >= 3) return '氷下の精霊鯨の友';
  if (b.sky >= 2) return '星の河の渡り手';
  if (b.sky >= 1) return 'オーロラの描き手';
  if (b.unseal > 0) return '凍てつく空を呼び覚ました者';
  if (b.resonance >= 10) return '氷を歌わせる者';
  return '霧の旅人';
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function store(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // storage blocked (private mode, sandboxed frame)
  }
}

export function loadBest(s: Store | null = store()): Best {
  try {
    return parseBest(s?.getItem(BEST_KEY));
  } catch {
    return emptyBest();
  }
}

export function saveBest(b: Best, s: Store | null = store()): void {
  try {
    s?.setItem(BEST_KEY, JSON.stringify(b));
  } catch {
    // full or blocked: the record simply stays for this visit only
  }
}
