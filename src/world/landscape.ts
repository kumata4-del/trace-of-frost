import {
  BufferGeometry, Color, ConeGeometry, CylinderGeometry, Float32BufferAttribute, IcosahedronGeometry,
  Matrix4, Mesh, MeshLambertMaterial, Quaternion, Vector3,
} from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { OUTER, PHYS, WORLD } from '../core/config';
import { fbm, mulberry32, smoothstep, TAU } from '../core/utils';
import { painterly, PAL, shadowed, snowRock } from '../render/materials';

/** rim: an obstacle on the outer edge of the lake — removed for good when the seal breaks */
export interface Collider { x: number; z: number; r: number; rim?: boolean }

const _m = new Matrix4();
const _q = new Quaternion();

/** Prepare a primitive: transform, flat colour, non-indexed, pos+normal+color only. */
function part(geo: BufferGeometry, color: Color | string, pos: Vector3, rot: Vector3 = new Vector3(), scale: Vector3 = new Vector3(1, 1, 1), flat = false): BufferGeometry {
  let g: BufferGeometry;
  if (geo.index) {
    g = geo.toNonIndexed();
    geo.dispose();
  } else {
    g = geo;
  }
  g.deleteAttribute('uv');
  if (flat) g.deleteAttribute('normal');
  _q.setFromAxisAngle(new Vector3(1, 0, 0), rot.x);
  const qy = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), rot.y);
  const qz = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), rot.z);
  _q.premultiply(qz).premultiply(qy);
  _m.compose(pos, _q, scale);
  g.applyMatrix4(_m);
  const c = new Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new Float32BufferAttribute(arr, 3));
  if (!g.attributes.normal) g.computeVertexNormals();
  return g;
}

function jitter(c: string, rnd: () => number, amt = 0.08): Color {
  const col = new Color(c);
  const hsl = { h: 0, s: 0, l: 0 };
  col.getHSL(hsl);
  col.setHSL(hsl.h + (rnd() - 0.5) * amt * 0.3, hsl.s * (1 + (rnd() - 0.5) * amt), hsl.l * (1 + (rnd() - 0.5) * amt * 2));
  return col;
}

function spruce(out: BufferGeometry[], x: number, y: number, z: number, h: number, rnd: () => number): void {
  out.push(part(new CylinderGeometry(0.07 * h * 0.3, 0.1 * h * 0.3, h * 0.25, 5), PAL.woodDark, new Vector3(x, y + h * 0.12, z)));
  const tiers = 4;
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    const r = h * 0.28 * (1 - t * 0.72);
    const ch = h * 0.36;
    const cy = y + h * 0.2 + t * h * 0.62 + ch / 2;
    const lean = (rnd() - 0.5) * 0.08;
    out.push(part(new ConeGeometry(r, ch, 10), jitter(i % 2 ? PAL.pine : PAL.pine2, rnd, 0.05), new Vector3(x, cy, z), new Vector3(lean, rnd() * TAU, lean)));
    // snow caps
    out.push(part(new ConeGeometry(r * 0.72, ch * 0.42, 10), PAL.snow, new Vector3(x, cy + ch * 0.22, z), new Vector3(lean, rnd() * TAU, lean)));
  }
}

/** A tapered limb from a to b (cylinder aligned to the segment). */
function limb(out: BufferGeometry[], a: Vector3, b: Vector3, r0: number, r1: number, color: Color | string): void {
  const d = new Vector3().subVectors(b, a);
  const len = d.length();
  const g = new CylinderGeometry(r1, r0, len, 6);
  g.translate(0, len / 2, 0);
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.normalize());
  const m = new Matrix4().compose(a, q, new Vector3(1, 1, 1));
  out.push(part(g, color, new Vector3()).applyMatrix4(m));
}

/**
 * Gnarled, wind-bent pine on a rocky knoll (prop sheet): an S-curved trunk,
 * a few sweeping branches ending in flat foliage pads heaped with snow.
 */
function gnarledPine(out: BufferGeometry[], x: number, y: number, z: number, h: number, rnd: () => number): void {
  const dir = rnd() * TAU;
  const tx = Math.cos(dir), tz = Math.sin(dir);
  const bark = jitter('#5a3c2a', rnd, 0.15);
  const pts: Vector3[] = [new Vector3(x, y - 0.2, z)];
  const segs = 5;
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const bend = Math.sin(t * Math.PI * 1.3) * h * 0.22 - t * h * 0.05;
    pts.push(new Vector3(x + tx * bend + (rnd() - 0.5) * 0.15 * h, y + t * h * 0.82, z + tz * bend + (rnd() - 0.5) * 0.15 * h));
  }
  for (let i = 0; i < segs; i++) limb(out, pts[i], pts[i + 1], h * 0.075 * (1 - i / segs * 0.7), h * 0.075 * (1 - (i + 1) / segs * 0.7), bark);
  // exposed roots gripping the rock
  for (let i = 0; i < 3; i++) {
    const a = rnd() * TAU;
    limb(out, new Vector3(x, y + 0.05, z), new Vector3(x + Math.cos(a) * h * 0.18, y - 0.15, z + Math.sin(a) * h * 0.18), h * 0.04, h * 0.015, bark);
  }
  const pad = (p: Vector3, sc: number) => {
    out.push(part(new IcosahedronGeometry(1, 2), jitter('#35603f', rnd, 0.06), p, new Vector3(0, rnd() * TAU, 0), new Vector3(sc * 1.35, sc * 0.42, sc * 1.05)));
    out.push(part(new IcosahedronGeometry(1, 2), PAL.snow, new Vector3(p.x, p.y + sc * 0.24, p.z), new Vector3(0, rnd() * TAU, 0), new Vector3(sc * 1.15, sc * 0.26, sc * 0.9)));
  };
  // sweeping branches from the upper trunk
  const nb = 3 + Math.floor(rnd() * 2);
  for (let i = 0; i < nb; i++) {
    const base = pts[2 + Math.min(segs - 2, i)];
    const a = dir + (i % 2 ? 1 : -1) * (0.9 + rnd() * 0.9) + (rnd() - 0.5) * 0.5;
    const L = h * (0.32 + rnd() * 0.18) * (1 - i * 0.12);
    const tip = new Vector3(base.x + Math.cos(a) * L, base.y + L * (0.05 + rnd() * 0.25), base.z + Math.sin(a) * L);
    limb(out, base, tip, h * 0.035, h * 0.015, bark);
    pad(tip, h * (0.17 - i * 0.015));
  }
  pad(pts[segs].clone().add(new Vector3(0, h * 0.05, 0)), h * 0.19);
}

/** Wind-swept, leaning pine of the far north. */
function jackPine(out: BufferGeometry[], x: number, y: number, z: number, h: number, rnd: () => number): void {
  const lean = 0.18 + rnd() * 0.22;
  const dir = -0.6 + (rnd() - 0.5) * 0.6; // prevailing wind direction
  const tx = Math.cos(dir), tz = Math.sin(dir);
  out.push(part(new CylinderGeometry(0.05 * h * 0.3, 0.12 * h * 0.3, h, 5), '#3b2a22', new Vector3(x + tx * h * lean * 0.5, y + h / 2, z + tz * h * lean * 0.5), new Vector3(tz * lean, 0, -tx * lean)));
  const slabs = 3 + Math.floor(rnd() * 2);
  for (let i = 0; i < slabs; i++) {
    const t = 0.45 + (i / slabs) * 0.55;
    const off = (0.2 + rnd() * 0.8) * h * 0.25;
    const px = x + tx * (h * lean * t + off), pz = z + tz * (h * lean * t + off);
    const py = y + h * t;
    const sc = h * (0.22 - i * 0.025);
    out.push(part(new IcosahedronGeometry(1, 2), jitter('#35523a', rnd, 0.06), new Vector3(px, py, pz), new Vector3(0, rnd() * TAU, 0), new Vector3(sc * 1.3, sc * 0.32, sc)));
    out.push(part(new IcosahedronGeometry(1, 2), PAL.snow, new Vector3(px, py + sc * 0.18, pz), new Vector3(0, rnd() * TAU, 0), new Vector3(sc * 1.0, sc * 0.14, sc * 0.75)));
  }
}

const GRANITE = ['#6f6b6d', '#787068', '#68696f'];

/**
 * A smooth, rounded boulder: a welded icosphere pushed around by low-frequency
 * noise, flattened underneath. Smooth normals + one rock colour — the snow on
 * its upper surfaces comes from the snowRock() shader, not from the polygons.
 */
function roundRock(
  out: BufferGeometry[], x: number, y: number, z: number, sx: number, sy: number, sz: number,
  rotY: number, seed: number, detail: number, color: Color | string, rough = 0.42,
): void {
  const ico = new IcosahedronGeometry(1, detail);
  ico.deleteAttribute('uv');
  ico.deleteAttribute('normal');
  const geo = mergeVertices(ico, 1e-4);
  ico.dispose();
  const pos = geo.attributes.position;
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const n = fbm(v.x * 1.25 + seed, v.z * 1.25 + v.y * 0.9 - seed, 3);
    const rad = 1 - rough * 0.5 + n * rough;
    pos.setXYZ(i, v.x * rad, v.y < 0 ? v.y * 0.1 : v.y * rad, v.z * rad);
  }
  _m.compose(new Vector3(x, y, z), _q.setFromAxisAngle(new Vector3(0, 1, 0), rotY), new Vector3(sx, sy, sz));
  geo.applyMatrix4(_m);
  geo.computeVertexNormals();
  const c = new Color(color);
  const cols = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    // very gentle, continuous variation — never per-face
    const k = 0.92 + 0.16 * fbm(pos.getX(i) * 0.4 + seed, pos.getZ(i) * 0.4, 2);
    cols[i * 3] = c.r * k;
    cols[i * 3 + 1] = c.g * k;
    cols[i * 3 + 2] = c.b * k;
  }
  geo.setAttribute('color', new Float32BufferAttribute(cols, 3));
  const nonIndexed = geo.toNonIndexed();
  geo.dispose();
  out.push(nonIndexed);
}

/** An island: one broad dome with a few smaller rounded shoulders melting into it. */
function rockCluster(out: BufferGeometry[], cx: number, cz: number, r: number, h: number, seed: number): void {
  const rnd = mulberry32(seed * 13 + 1);
  const color = GRANITE[seed % GRANITE.length];
  const n = 4 + Math.round(r * 0.8);
  for (let i = 0; i < n; i++) {
    const a = rnd() * TAU, d = i === 0 ? 0 : Math.sqrt(rnd()) * r * 0.62;
    const lr = i === 0 ? r * 0.74 : r * (0.28 + rnd() * 0.32);
    const lh = h * (i === 0 ? 0.85 : 0.35 + rnd() * 0.6);
    const sx = lr * (0.85 + rnd() * 0.4), sz = lr * (0.85 + rnd() * 0.4);
    roundRock(out, cx + Math.cos(a) * d, 0, cz + Math.sin(a) * d, sx, lh, sz, rnd() * TAU, seed + i * 3.7, i === 0 ? 4 : lr > 1.6 ? 3 : 2, color);
  }
}

/** Where the foot of a bank stands: the skater's centre stops PHYS.radius short of it. */
const INNER_EDGE = WORLD.lakeRadius - 1 + PHYS.radius;
const WALL_EDGE = OUTER.wallR + PHYS.radius;

/**
 * The old shore: the snow bank that rings the sealed lake. It lies ON the ice
 * of the wider lake and melts away when the seal breaks (RimClear).
 */
function innerHeight(x: number, z: number): number {
  const sd = Math.hypot(x, z) - INNER_EDGE;
  if (sd < 0) return -0.05;
  return 0.04 + smoothstep(0.4, 9, sd) * (0.8 + fbm(x * 0.05, z * 0.05, 4) * 3.5);
}

/**
 * The outer wall: a steep bank of snow and ice that rises exactly where the
 * expanded area ends, then rolls away into the hills.
 */
function wallHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const sd = r - WALL_EDGE;
  if (sd < 0) return -0.05;
  const cliff = smoothstep(0, 2.4, sd) * (2.6 + fbm(x * 0.09 + 7, z * 0.09, 3) * 2.4);
  return 0.04 + cliff + smoothstep(2, 16, sd) * fbm(x * 0.05, z * 0.05, 4) * 3.2 + Math.max(0, r - 116) * 0.06;
}

/** Polar grid between two radii; smooth normals; triangles lying entirely on ice are dropped. */
function bankMesh(r0: number, r1: number, far: number, height: (x: number, z: number) => number, seg: number): BufferGeometry {
  const radii: number[] = [];
  for (let r = r0; r < r1; r += 0.9) radii.push(r);
  for (let r = r1; r <= far; r += 3.5) radii.push(r);
  const SEG = seg;
  const P: number[] = [];
  const C: number[] = [];
  const idx: number[] = [];
  const rock = new Color('#70757f');
  for (let ri = 0; ri < radii.length; ri++) {
    for (let si = 0; si < SEG; si++) {
      const a = (si / SEG) * TAU, r = radii[ri];
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      P.push(x, height(x, z), z);
      C.push(rock.r, rock.g, rock.b);
    }
  }
  const at = (ri: number, si: number) => ri * SEG + (si % SEG);
  const tri = (a: number, b: number, c: number) => {
    if (P[a * 3 + 1] < 0 && P[b * 3 + 1] < 0 && P[c * 3 + 1] < 0) return;
    idx.push(a, b, c);
  };
  for (let ri = 0; ri < radii.length - 1; ri++) {
    for (let si = 0; si < SEG; si++) {
      const a = at(ri, si), b = at(ri, si + 1), c = at(ri + 1, si), d = at(ri + 1, si + 1);
      // counter-clockwise seen from above, so the normals point up (snow, light)
      tri(a, b, c);
      tri(b, d, c);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(P, 3));
  g.setAttribute('color', new Float32BufferAttribute(C, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const out = g.toNonIndexed();
  g.dispose();
  return out;
}

/** Distant blue mountains (hidden in the fog until the world awakens): smooth massifs, snow from the shader. */
function mountains(out: BufferGeometry[], rnd: () => number): void {
  const n = 16;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd() * 0.25;
    const r = 210 + rnd() * 70;
    const h = 45 + rnd() * 55;
    const w = 55 + rnd() * 40;
    roundRock(out, Math.cos(a) * r, -2, Math.sin(a) * r, w, h, w * 0.7, rnd() * TAU, i * 5.3, 3, i % 2 ? '#4d5578' : '#585d84', 0.6);
  }
}

/**
 * The ice palisade: a close rank of spires standing on the foot of the outer
 * wall, so the edge of the open lake reads at a glance. No spire reaches
 * inside WALL_EDGE — what you see is exactly where you stop.
 */
function icePalisade(out: BufferGeometry[], rnd: () => number): void {
  const n = 280;
  for (let i = 0; i < n; i++) {
    const a = ((i + rnd() * 0.7) / n) * TAU;
    const base = 0.32 + rnd() * 0.38;
    // a leaning cone swings its rim inward by up to ~0.15 m: keep that clear of the stop line too
    const r = WALL_EDGE + base + 0.25 + rnd() * rnd() * 2.2;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = 1.5 + rnd() * 2.4 + (i % 7 === 0 ? 1.6 : 0);
    const y = wallHeight(x, z) - 0.4;
    out.push(part(new ConeGeometry(base, h, 5), jitter('#cfe8f2', rnd, 0.1), new Vector3(x, y + h / 2, z), new Vector3((rnd() - 0.5) * 0.3, rnd() * 3, (rnd() - 0.5) * 0.3), new Vector3(1, 1, 1), true));
  }
}

/** One obstacle on the rim of the lake, kept as its own meshes so it can dissolve when the seal breaks. */
export interface RimPiece { x: number; z: number; objs: Mesh[]; spots: { x: number; z: number; r: number; h: number }[] }

export class Landscape {
  /** the islands in the lake: rounded rock + snow (snowRock shader) */
  readonly terrain: Mesh;
  /** island trees and reeds */
  readonly flora: Mesh;
  /** the outer wall bank and the distant mountains (never mirrored, never casts) */
  readonly shore: Mesh;
  /** the forest behind the outer wall */
  readonly shoreFlora: Mesh;
  /** the rank of ice spires along the foot of the outer wall */
  readonly wall: Mesh;
  /** the old shore around the sealed lake — snow bank and its trees; melts when the seal breaks */
  readonly innerShore: Mesh;
  readonly innerFlora: Mesh;
  /** rim islets (rock + trees each) and the boulders along the shore, in sectors: gone after the unsealing */
  readonly rimIslets: RimPiece[] = [];
  readonly rimBoulders: RimPiece[] = [];
  readonly colliders: Collider[] = [];

  constructor() {
    const mainRocks: BufferGeometry[] = [];
    const mainParts: BufferGeometry[] = [];
    const farRocks: BufferGeometry[] = [];
    const farParts: BufferGeometry[] = [];
    const rnd = mulberry32(2024);
    const rimGeo: { isl: (typeof WORLD.islands)[number]; rocks: BufferGeometry[]; parts: BufferGeometry[] }[] = [];

    for (const isl of WORLD.islands) {
      // rim islets get their own geometry lists (and a collider tagged for removal)
      const own = isl.rim ? { isl, rocks: [] as BufferGeometry[], parts: [] as BufferGeometry[] } : null;
      if (own) rimGeo.push(own);
      const rocks = own ? own.rocks : mainRocks;
      const parts = own ? own.parts : mainParts;
      rockCluster(rocks, isl.x, isl.z, isl.r, isl.h, isl.seed);
      this.colliders.push({ x: isl.x, z: isl.z, r: isl.r * 0.92, rim: !!isl.rim });
      const br = mulberry32(isl.seed * 7);
      const col = GRANITE[isl.seed % GRANITE.length];
      // rounded pebbles frozen into the ice around the foot of the island
      for (let i = 0; i < Math.round(isl.r * 1.4); i++) {
        const a = br() * TAU, d = isl.r * (0.75 + br() * 0.3);
        const s = 0.35 + br() * 0.9;
        roundRock(rocks, isl.x + Math.cos(a) * d, 0, isl.z + Math.sin(a) * d, s, s * 0.7, s * 0.85, br() * TAU, isl.seed + i * 1.9, 2, col, 0.3);
      }
      const ir = mulberry32(isl.seed);
      for (let i = 0; i < isl.trees; i++) {
        const a = ir() * TAU, d = Math.sqrt(ir()) * isl.r * 0.55;
        const tx = isl.x + Math.cos(a) * d, tz = isl.z + Math.sin(a) * d;
        const ty = isl.h * Math.sqrt(Math.max(0, 1 - (d / isl.r) ** 2)) * 0.7;
        const h = (isl.grove ? 6.5 : 4.2) * (0.7 + ir() * 0.6);
        if (!isl.grove && i === 0) gnarledPine(parts, isl.x, isl.h * 0.7, isl.z, h * 1.1, ir); // the island's crowning pine
        else if (isl.grove || ir() < 0.55) spruce(parts, tx, ty, tz, h, ir);
        else gnarledPine(parts, tx, ty, tz, h * 0.95, ir);
      }
      // reeds poking through the ice around each island
      for (let i = 0; i < 18; i++) {
        const a = ir() * TAU, d = isl.r * (0.95 + ir() * 0.35);
        const bx = isl.x + Math.cos(a) * d, bz = isl.z + Math.sin(a) * d;
        for (let k = 0; k < 4; k++) {
          const hh = 0.4 + ir() * 0.6;
          parts.push(part(new ConeGeometry(0.025, hh, 3), '#b08a4a', new Vector3(bx + (ir() - 0.5) * 0.4, hh / 2, bz + (ir() - 0.5) * 0.4), new Vector3((ir() - 0.5) * 0.4, 0, (ir() - 0.5) * 0.4)));
        }
      }
    }

    // the outer wall: a steep snow bank where the open lake ends, the hills and mountains behind it
    farRocks.push(bankMesh(OUTER.wallR - 1.5, 124, 180, wallHeight, 360));
    mountains(farRocks, rnd);
    const wallParts: BufferGeometry[] = [];
    icePalisade(wallParts, rnd);
    // the old shore: a snow bank on the ice between the sealed lake and the wall
    const innerRocks: BufferGeometry[] = [bankMesh(WORLD.lakeRadius - 1.5, OUTER.wallR + 3, OUTER.wallR + 3, innerHeight, 320)];
    const innerParts: BufferGeometry[] = [];

    const forest = (out: BufferGeometry[], n: number, r0: number, r1: number, height: (x: number, z: number) => number) => {
      for (let i = 0; i < n; i++) {
        const a = rnd() * TAU, r = r0 + rnd() * (r1 - r0);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        const y = height(x, z) - 0.1;
        const h = 4 + rnd() * 5;
        const k = rnd();
        if (k < 0.78) spruce(out, x, y, z, h, rnd);
        else if (k < 0.9) gnarledPine(out, x, y, z, h * 0.75, rnd);
        else jackPine(out, x, y, z, h * 0.8, rnd);
      }
    };
    // trees on the old shore (they go with it) and the forest behind the wall (it stays)
    forest(innerParts, 120, WORLD.lakeRadius + 6, OUTER.wallR - 3, innerHeight);
    forest(farParts, 170, OUTER.wallR + 5, OUTER.wallR + 44, wallHeight);
    // shore boulders: smooth, half sunk in the snow bank — grouped by sector so the rim can clear in a sweep
    const SECTORS = 8;
    const boulders: BufferGeometry[][] = Array.from({ length: SECTORS }, () => []);
    const boulderSpots: RimPiece['spots'][] = Array.from({ length: SECTORS }, () => []);
    for (let i = 0; i < 40; i++) {
      const a = rnd() * TAU, r = WORLD.lakeRadius + 1 + rnd() * 5;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const s = 0.6 + rnd() * 1.4;
      const sec = Math.floor((a / TAU) * SECTORS) % SECTORS;
      const by = innerHeight(x, z) - 0.05;
      roundRock(boulders[sec], x, by, z, s, s * 0.8, s * 0.9, rnd() * TAU, 300 + i * 2.3, 2, GRANITE[i % GRANITE.length], 0.3);
      boulderSpots[sec].push({ x, z, r: s * 0.8, h: by + s * 0.8 });
    }

    const merge = (list: BufferGeometry[]): BufferGeometry => {
      for (const p of list) {
        for (const k of Object.keys(p.attributes)) if (!['position', 'normal', 'color'].includes(k)) p.deleteAttribute(k);
      }
      const merged = mergeGeometries(list, false)!;
      for (const p of list) p.dispose();
      merged.computeBoundingSphere();
      return merged;
    };
    const rockMat = snowRock();
    const floraMat = painterly(new MeshLambertMaterial({ vertexColors: true }), 0.6, 0.3);
    this.terrain = shadowed(new Mesh(merge(mainRocks), rockMat));
    this.flora = shadowed(new Mesh(merge(mainParts), floraMat));
    // each rim piece is re-centred on its own origin, so it can shrink in place
    const piece = (list: BufferGeometry[], mat: MeshLambertMaterial, x: number, z: number, cast: boolean): Mesh => {
      const geo = merge(list);
      geo.translate(-x, 0, -z);
      geo.computeBoundingSphere();
      const m = shadowed(new Mesh(geo, mat), cast, true);
      m.position.set(x, 0, z);
      return m;
    };
    for (const { isl, rocks, parts } of rimGeo) {
      const objs = [piece(rocks, rockMat, isl.x, isl.z, true)];
      if (parts.length) objs.push(piece(parts, floraMat, isl.x, isl.z, true));
      this.rimIslets.push({ x: isl.x, z: isl.z, objs, spots: [{ x: isl.x, z: isl.z, r: isl.r, h: isl.h + (isl.trees ? 2.5 : 0.4) }] });
    }
    boulders.forEach((list, i) => {
      if (!list.length) return;
      const a = ((i + 0.5) / SECTORS) * TAU, r = WORLD.lakeRadius + 3.5;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      this.rimBoulders.push({ x, z, objs: [piece(list, rockMat, x, z, false)], spots: boulderSpots[i] });
    });
    this.shore = shadowed(new Mesh(merge(farRocks), rockMat), false, true);
    this.shoreFlora = shadowed(new Mesh(merge(farParts), floraMat), false, true);
    // pale glacier ice with a little light of its own, so the wall still reads at dusk
    const wallMat = new MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: new Color('#4f97ad'), emissiveIntensity: 0.3 });
    this.wall = shadowed(new Mesh(merge(wallParts), wallMat), false, true);
    this.innerShore = shadowed(new Mesh(merge(innerRocks), rockMat), false, true);
    this.innerFlora = shadowed(new Mesh(merge(innerParts), floraMat), false, true);
  }
}
