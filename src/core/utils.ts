export const TAU = Math.PI * 2;

export const clamp = (v: number, a: number, b: number): number => (Number.isNaN(v) ? a : v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number): number => {
  if (Number.isNaN(x) || Number.isNaN(a) || Number.isNaN(b)) return 0;
  if (a === b) return x < a ? 0 : 1;
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent exponential approach. Safe for dt <= 0, huge dt, Infinity, or NaN. */
export const damp = (a: number, b: number, lambda: number, dt: number): number => {
  if (Number.isNaN(dt) || dt <= 0 || Number.isNaN(lambda) || lambda <= 0) return a;
  const k = 1 - Math.exp(-lambda * dt);
  return lerp(a, b, k);
};

export function wrapAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}
export const dampAngle = (a: number, b: number, lambda: number, dt: number): number => {
  if (Number.isNaN(dt) || dt <= 0 || Number.isNaN(lambda) || lambda <= 0) return a;
  return a + wrapAngle(b - a) * (1 - Math.exp(-lambda * dt));
};

export function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Segment AB vs CD. Returns parameter t on AB in [0,1], or -1. */
export function segIntersect(
  ax: number, az: number, bx: number, bz: number,
  cx: number, cz: number, dx: number, dz: number,
): number {
  const rX = bx - ax, rZ = bz - az, sX = dx - cx, sZ = dz - cz;
  const den = rX * sZ - rZ * sX;
  if (Math.abs(den) < 1e-9) return -1;
  const qx = cx - ax, qz = cz - az;
  const t = (qx * sZ - qz * sX) / den;
  const u = (qx * rZ - qz * rX) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : -1;
}

export interface P2 { x: number; z: number }

export function pointInPolygon(x: number, z: number, pts: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

export function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
export function vnoise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}
export function fbm(x: number, y: number, oct = 4): number {
  let v = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) {
    v += vnoise(x * f, y * f) * a;
    n += a;
    a *= 0.5;
    f *= 2.03;
  }
  return v / n;
}
