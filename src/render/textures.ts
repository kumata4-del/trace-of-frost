import {
  CanvasTexture, DataTexture, LinearMipmapLinearFilter, NearestFilter, NoColorSpace, RedFormat,
  RepeatWrapping, SRGBColorSpace, Texture,
} from 'three';
import { fbm, mulberry32, TAU } from '../core/utils';

function canvas(w: number, h = w): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Draw callback 9 times with offsets so the result tiles seamlessly. */
function tiled(size: number, draw: (ox: number, oy: number) => void): void {
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) draw(i * size, j * size);
}

/**
 * Ice detail atlas (data texture, not colour):
 *  R = crack network, G = trapped air bubbles, B = wind-blown frost noise.
 */
export function makeIceDetailTexture(size = 512): Texture {
  const [c, g] = canvas(size);
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'lighter';
  const rnd = mulberry32(7);

  // frost (blue channel) — low frequency fbm computed at low res, made tileable
  // by blending 4 periodic copies, then upscaled.
  const fs = 128;
  const [fc, fg] = canvas(fs);
  const img = fg.createImageData(fs, fs);
  const period = 8;
  for (let y = 0; y < fs; y++) {
    for (let x = 0; x < fs; x++) {
      const u = (x / fs) * period, v = (y / fs) * period;
      const a = fbm(u, v, 4), b = fbm(u - period, v, 4), cc = fbm(u, v - period, 4), d = fbm(u - period, v - period, 4);
      const fx = x / fs, fy = y / fs;
      const n = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + cc * (1 - fx) * fy + d * fx * fy;
      const i = (y * fs + x) * 4;
      img.data[i + 2] = Math.min(255, Math.max(0, (n - 0.25) * 2.2 * 255));
      img.data[i + 3] = 255;
    }
  }
  fg.putImageData(img, 0, 0);
  g.imageSmoothingEnabled = true;
  g.drawImage(fc, 0, 0, size, size);

  // cracks (red channel) — branching random walks
  g.lineCap = 'round';
  const crack = (x: number, y: number, ang: number, len: number, w: number, depth: number) => {
    let px = x, py = y;
    const steps = Math.floor(len / 6);
    const pts: [number, number][] = [[px, py]];
    for (let i = 0; i < steps; i++) {
      // long, nearly straight fracture planes with slight kinks
      ang += (rnd() - 0.5) * (rnd() < 0.15 ? 0.6 : 0.12);
      px += Math.cos(ang) * 6;
      py += Math.sin(ang) * 6;
      pts.push([px, py]);
      if (depth < 2 && rnd() < 0.06) crack(px, py, ang + (rnd() < 0.5 ? 1 : -1) * (0.5 + rnd() * 0.9), len * 0.55, w * 0.7, depth + 1);
    }
    const alpha = 0.45 + 0.5 * (1 - depth / 3);
    tiled(size, (ox, oy) => {
      // soft halo (the fracture plane seen through the ice) + crisp core
      g.strokeStyle = `rgba(255,0,0,${alpha * 0.28})`;
      g.lineWidth = w * 3.2;
      g.beginPath();
      g.moveTo(pts[0][0] + ox, pts[0][1] + oy);
      for (const p of pts) g.lineTo(p[0] + ox, p[1] + oy);
      g.stroke();
      g.strokeStyle = `rgba(255,0,0,${alpha})`;
      g.lineWidth = w * 0.8;
      g.stroke();
    });
  };
  for (let i = 0; i < 10; i++) crack(rnd() * size, rnd() * size, rnd() * TAU, 160 + rnd() * 280, 1.3 + rnd() * 1.2, 0);

  // bubbles (green channel): small and sparse — the ice starts pristine
  for (let i = 0; i < 260; i++) {
    const x = rnd() * size, y = rnd() * size;
    const r = rnd() < 0.88 ? 0.5 + rnd() * 1.2 : 1.8 + rnd() * 1.6;
    const a = 0.3 + rnd() * 0.6;
    tiled(size, (ox, oy) => {
      g.fillStyle = `rgba(0,255,0,${a * 0.45})`;
      g.beginPath();
      g.ellipse(x + ox, y + oy, r, r * (0.7 + rnd() * 0.3), rnd() * TAU, 0, TAU);
      g.fill();
      g.strokeStyle = `rgba(0,255,0,${a})`;
      g.lineWidth = 0.6;
      g.stroke();
    });
  }
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = NoColorSpace;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return t;
}

/** Soft cumulus puff (alpha) for cloud billboards. */
export function makeCloudTexture(size = 256): Texture {
  const [c, g] = canvas(size);
  const rnd = mulberry32(3);
  for (let i = 0; i < 22; i++) {
    const a = rnd() * TAU, d = rnd() * size * 0.22;
    const x = size / 2 + Math.cos(a) * d, y = size / 2 + Math.sin(a) * d * 0.7;
    const r = size * (0.12 + rnd() * 0.16);
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(255,255,255,0.5)');
    grd.addColorStop(0.6, 'rgba(255,255,255,0.22)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = NoColorSpace;
  return t;
}

let glowTex: Texture | null = null;
export function getGlowTexture(): Texture {
  if (glowTex) return glowTex;
  const size = 128;
  const [c, g] = canvas(size);
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.18, 'rgba(255,255,255,0.65)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.18)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  glowTex = new CanvasTexture(c);
  glowTex.colorSpace = SRGBColorSpace;
  return glowTex;
}

/** Ritual circle drawn as thin strokes on transparent canvas. */
export function makeMagicCircleTexture(size = 1024): Texture {
  const [c, g] = canvas(size);
  const cx = size / 2, cy = size / 2, R = size * 0.48;
  const rnd = mulberry32(19);
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  g.shadowColor = 'rgba(255,255,255,0.9)';
  g.shadowBlur = 6;
  const ring = (r: number, w: number) => {
    g.lineWidth = w;
    g.beginPath();
    g.arc(cx, cy, r, 0, TAU);
    g.stroke();
  };
  ring(R, 6);
  ring(R * 0.955, 2);
  ring(R * 0.8, 3);
  ring(R * 0.42, 3);
  ring(R * 0.36, 1.5);
  // rune band
  g.lineWidth = 2.2;
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * TAU;
    g.save();
    g.translate(cx + Math.cos(a) * R * 0.877, cy + Math.sin(a) * R * 0.877);
    g.rotate(a + Math.PI / 2);
    g.beginPath();
    const s = R * 0.035;
    const n = 2 + Math.floor(rnd() * 3);
    let px = (rnd() - 0.5) * s, py = (rnd() - 0.5) * s;
    g.moveTo(px, py);
    for (let k = 0; k < n; k++) {
      px = (rnd() - 0.5) * s * 2;
      py = (rnd() - 0.5) * s * 2;
      g.lineTo(px, py);
    }
    if (rnd() < 0.4) {
      g.moveTo(s * 0.4, 0);
      g.arc(0, 0, s * 0.4, 0, TAU);
    }
    g.stroke();
    g.restore();
  }
  // heptagram
  g.lineWidth = 3;
  const star = (n: number, k: number, r: number, rot: number) => {
    g.beginPath();
    for (let i = 0; i <= n; i++) {
      const a = rot + ((i * k) / n) * TAU;
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  };
  star(7, 3, R * 0.8, -Math.PI / 2);
  star(7, 2, R * 0.8, -Math.PI / 2);
  // small circles at vertices
  for (let i = 0; i < 7; i++) {
    const a = -Math.PI / 2 + (i / 7) * TAU;
    g.lineWidth = 2.5;
    g.beginPath();
    g.arc(cx + Math.cos(a) * R * 0.8, cy + Math.sin(a) * R * 0.8, R * 0.06, 0, TAU);
    g.stroke();
  }
  // ticks
  for (let i = 0; i < 180; i++) {
    const a = (i / 180) * TAU;
    const l = i % 5 === 0 ? R * 0.05 : R * 0.02;
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * (R * 0.955), cy + Math.sin(a) * (R * 0.955));
    g.lineTo(cx + Math.cos(a) * (R * 0.955 - l), cy + Math.sin(a) * (R * 0.955 - l));
    g.stroke();
  }
  // inner snowflake
  g.lineWidth = 3;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU;
    const ex = cx + Math.cos(a) * R * 0.36, ey = cy + Math.sin(a) * R * 0.36;
    g.beginPath();
    g.moveTo(cx, cy);
    g.lineTo(ex, ey);
    for (const f of [0.45, 0.7]) {
      const bx = cx + Math.cos(a) * R * 0.36 * f, by = cy + Math.sin(a) * R * 0.36 * f;
      for (const s of [-1, 1]) {
        g.moveTo(bx, by);
        g.lineTo(bx + Math.cos(a + s * 0.7) * R * 0.08, by + Math.sin(a + s * 0.7) * R * 0.08);
      }
    }
    g.stroke();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Radial crack pattern for thin ice patches. */
export function makeThinIceTexture(size = 512): Texture {
  const [c, g] = canvas(size);
  const rnd = mulberry32(31);
  const cx = size / 2, cy = size / 2;
  // dark translucent disc (alpha = thinness)
  const grd = g.createRadialGradient(cx, cy, 0, cx, cy, size / 2);
  grd.addColorStop(0, 'rgba(0,0,0,0.85)');
  grd.addColorStop(0.7, 'rgba(0,0,0,0.6)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  // cracks in red channel overlay (stored as white strokes in a separate pass)
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  g.lineCap = 'round';
  for (let i = 0; i < 14; i++) {
    let a = (i / 14) * TAU + rnd() * 0.3;
    let x = cx + Math.cos(a) * 10, y = cy + Math.sin(a) * 10;
    g.lineWidth = 2.6;
    g.beginPath();
    g.moveTo(x, y);
    const L = size * (0.3 + rnd() * 0.18);
    for (let d = 0; d < L; d += 8) {
      a += (rnd() - 0.5) * 0.35;
      x += Math.cos(a) * 8;
      y += Math.sin(a) * 8;
      g.lineTo(x, y);
      g.lineWidth = Math.max(0.6, 2.6 * (1 - d / L));
    }
    g.stroke();
  }
  // concentric fracture rings
  for (let r = 40; r < size * 0.45; r += 34 + rnd() * 20) {
    g.lineWidth = 1.2;
    g.beginPath();
    for (let a = 0; a <= TAU + 0.01; a += 0.12) {
      const rr = r + (rnd() - 0.5) * 8;
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
      if (a === 0) g.moveTo(x, y);
      else if (rnd() < 0.75) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = NoColorSpace;
  return t;
}

export function makeToonGradient(): Texture {
  const data = new Uint8Array([70, 140, 205, 255]);
  const t = new DataTexture(data, 4, 1, RedFormat);
  t.minFilter = NearestFilter;
  t.magFilter = NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

export function makeLakebedTexture(size = 256): Texture {
  const [c, g] = canvas(size);
  const img = g.createImageData(size, size);
  const period = 6;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * period, v = (y / size) * period;
      const fx = x / size, fy = y / size;
      const s = (uu: number, vv: number) => fbm(uu, vv, 4);
      const n = s(u, v) * (1 - fx) * (1 - fy) + s(u - period, v) * fx * (1 - fy) + s(u, v - period) * (1 - fx) * fy + s(u - period, v - period) * fx * fy;
      const m = fbm(u * 3.1 + 7, v * 3.1, 2);
      const i = (y * size + x) * 4;
      img.data[i] = 18 + n * 34 + m * 22;
      img.data[i + 1] = 52 + n * 48 + m * 12;
      img.data[i + 2] = 68 + n * 40;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Paper/canvas grain for the painterly overlay (CSS background). */
export function makeGrainDataURL(size = 256): string {
  const [c, g] = canvas(size);
  const img = g.createImageData(size, size);
  const rnd = mulberry32(99);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      // fibrous canvas: noise + faint weave
      const weave = Math.sin(x * 1.7) * Math.sin(y * 1.9) * 12;
      const v = 128 + (rnd() - 0.5) * 90 + weave;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return c.toDataURL();
}

function finish(c: HTMLCanvasElement, wrap = true): Texture {
  const t = new CanvasTexture(c);
  if (wrap) t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Painterly base fill: many translucent strokes of jittered colour. */
function brushFill(g: CanvasRenderingContext2D, w: number, h: number, base: [number, number, number], jit: number, rnd: () => number, n = 420): void {
  g.fillStyle = `rgb(${base[0]},${base[1]},${base[2]})`;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    const k = (rnd() - 0.5) * jit;
    g.fillStyle = `rgba(${base[0] + k * 1.1},${base[1] + k * 0.8},${base[2] + k * 1.3},0.22)`;
    const x = rnd() * w, y = rnd() * h, l = 10 + rnd() * 40;
    g.save();
    g.translate(x, y);
    g.rotate((rnd() - 0.5) * 0.6);
    g.fillRect(-l / 2, -2.5, l, 5 + rnd() * 4);
    g.restore();
  }
}

/** Gold filigree scroll motif (one tile). */
function scroll(g: CanvasRenderingContext2D, x: number, y: number, s: number, flip: number): void {
  g.beginPath();
  g.moveTo(x - 20 * s * flip, y);
  g.bezierCurveTo(x - 8 * s * flip, y - 12 * s, x + 8 * s * flip, y - 12 * s, x + 10 * s * flip, y - 3 * s);
  g.bezierCurveTo(x + 11 * s * flip, y + 3 * s, x + 4 * s * flip, y + 5 * s, x + 2 * s * flip, y);
  g.stroke();
  g.beginPath();
  g.moveTo(x - 20 * s * flip, y);
  g.bezierCurveTo(x - 26 * s * flip, y + 6 * s, x - 34 * s * flip, y + 4 * s, x - 36 * s * flip, y - 2 * s);
  g.stroke();
}

/**
 * Plum-navy wool coat. Lathe UVs: u wraps around the body (u=0 is the front
 * centre), v runs up the profile (v=0 at the hem → bottom of the canvas).
 */
export function makeCoatTexture(skirt: boolean): Texture {
  const W = 512, H = 256;
  const [c, g] = canvas(W, H);
  const rnd = mulberry32(skirt ? 31 : 32);
  brushFill(g, W, H, [56, 45, 74], 22, rnd);
  // soft vertical folds
  for (let i = 0; i < 14; i++) {
    const x = (i / 14) * W + rnd() * 20;
    const grd = g.createLinearGradient(x - 18, 0, x + 18, 0);
    grd.addColorStop(0, 'rgba(20,12,50,0)');
    grd.addColorStop(0.5, `rgba(20,12,50,${skirt ? 0.22 : 0.1})`);
    grd.addColorStop(1, 'rgba(20,12,50,0)');
    g.fillStyle = grd;
    g.fillRect(x - 18, 0, 36, H);
  }
  g.strokeStyle = '#d4a853';
  g.lineCap = 'round';
  // front opening: dark seam + gold trim at u = 0 / 1
  for (const x of [3, W - 3]) {
    g.fillStyle = 'rgba(25,16,52,0.85)';
    g.fillRect(x - 3, 0, 6, H);
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x + (x < W / 2 ? 9 : -9), 0);
    g.lineTo(x + (x < W / 2 ? 9 : -9), H);
    g.stroke();
  }
  if (skirt) {
    // hem band with gold arabesque filigree (character sheet)
    g.lineWidth = 3.2;
    g.beginPath();
    g.moveTo(0, H - 7);
    g.lineTo(W, H - 7);
    g.stroke();
    g.lineWidth = 2.6;
    for (let i = 0; i < 6; i++) {
      const x = W / 12 + i * (W / 6);
      // mirrored pair of scrolls around a fleur
      scroll(g, x - 26, H - 34, 1.3, -1);
      scroll(g, x + 26, H - 34, 1.3, 1);
      g.beginPath();
      g.moveTo(x, H - 14);
      g.quadraticCurveTo(x - 9, H - 36, x, H - 58);
      g.quadraticCurveTo(x + 9, H - 36, x, H - 14);
      g.stroke();
      for (const sx of [-1, 1]) {
        g.beginPath();
        g.moveTo(x, H - 30);
        g.quadraticCurveTo(x + sx * 14, H - 44, x + sx * 6, H - 54);
        g.stroke();
      }
      g.fillStyle = '#d4a853';
      g.beginPath();
      g.arc(x, H - 62, 2.6, 0, TAU);
      g.fill();
    }
    // front corners: upward vine along the opening
    for (const [x, f] of [[18, 1], [W - 18, -1]] as const) {
      for (let k = 0; k < 3; k++) scroll(g, x, H - 70 - k * 38, 0.7, k % 2 ? f : -f);
    }
  } else {
    // lapel scrolls near the front + cuff/collar hints
    g.lineWidth = 2;
    for (const [x, f] of [[34, 1], [W - 34, -1]] as const) {
      scroll(g, x, 70, 0.8, f);
      scroll(g, x, 120, 0.7, -f);
    }
    // back yoke ornament (u = 0.5)
    scroll(g, W / 2 - 22, 60, 0.9, 1);
    scroll(g, W / 2 + 22, 60, 0.9, -1);
  }
  return finish(c);
}

/** Ivory cable-knit (beret). */
export function makeKnitTexture(): Texture {
  const S = 256;
  const [c, g] = canvas(S, S);
  const rnd = mulberry32(51);
  brushFill(g, S, S, [239, 236, 228], 14, rnd, 160);
  const cols = 8;
  for (let i = 0; i < cols; i++) {
    const x0 = (i + 0.5) * (S / cols);
    // purl gutter
    g.fillStyle = 'rgba(150,135,110,0.35)';
    g.fillRect(x0 + S / cols / 2 - 2, 0, 4, S);
    // braided cable: interlocking S-curves
    for (let y = -16; y < S + 16; y += 16) {
      const k = ((y / 16) | 0) % 2 ? 1 : -1;
      g.strokeStyle = 'rgba(160,145,118,0.75)';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(x0 - 7 * k, y);
      g.bezierCurveTo(x0 - 7 * k, y + 8, x0 + 7 * k, y + 8, x0 + 7 * k, y + 16);
      g.stroke();
      g.strokeStyle = 'rgba(255,252,244,0.85)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(x0 - 6 * k, y + 1);
      g.bezierCurveTo(x0 - 6 * k, y + 8, x0 + 6 * k, y + 8, x0 + 6 * k, y + 15);
      g.stroke();
    }
  }
  return finish(c);
}

/** Mustard knit scarf with ribbing. */
export function makeScarfTexture(): Texture {
  const W = 128, H = 256;
  const [c, g] = canvas(W, H);
  const rnd = mulberry32(61);
  brushFill(g, W, H, [230, 169, 66], 22, rnd, 120);
  // soft knit ribs
  for (let x = 0; x < W; x += 8) {
    g.fillStyle = 'rgba(160,100,25,0.22)';
    g.fillRect(x, 0, 2, H);
    g.fillStyle = 'rgba(255,225,150,0.18)';
    g.fillRect(x + 4, 0, 2, H);
  }
  return finish(c);
}

/** Brown × pale-blue striped wool (penguin scarves, prop sheet). */
export function makeStripeTexture(): Texture {
  const [c, g] = canvas(64, 64);
  for (let i = 0; i < 8; i++) {
    g.fillStyle = ['#8a6246', '#a9d4e6', '#6a4a36', '#e9e3d6'][i % 4];
    g.fillRect(0, i * 8, 64, 8);
  }
  return finish(c);
}

/**
 * Impasto brush strokes (tileable). R = paint luminance (~0.5 mean),
 * G = stroke valleys / edges (gets a cool tint).
 */
export function makeBrushTexture(size = 256): Texture {
  const [c, g] = canvas(size);
  const rnd = mulberry32(77);
  g.fillStyle = 'rgb(128,128,128)';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 950; i++) {
    const x = rnd() * size, y = rnd() * size;
    // strokes lean along a few dominant directions, like a palette knife
    const ang = [0.35, -0.5, 1.3][Math.floor(rnd() * 3)] + (rnd() - 0.5) * 0.5;
    const len = 10 + rnd() * 26, wid = 4 + rnd() * 7;
    const v = 70 + rnd() * 120;
    tiled(size, (ox, oy) => {
      g.save();
      g.translate(x + ox, y + oy);
      g.rotate(ang);
      // ridge shadow on one edge, highlight on the other
      g.fillStyle = `rgba(40,40,40,0.35)`;
      g.fillRect(-len / 2, wid / 2 - 1.5, len, 2.2);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.beginPath();
      g.ellipse(0, 0, len / 2, wid / 2, 0, 0, TAU);
      g.fill();
      g.fillStyle = `rgba(255,255,255,${0.12 + rnd() * 0.2})`;
      g.fillRect(-len / 2.4, -wid / 2 + 0.5, len / 1.2, 1.4);
      // bristle drag lines
      for (let k = 0; k < 3; k++) {
        const yy = (rnd() - 0.5) * wid * 0.8;
        g.fillStyle = rnd() < 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.12)';
        g.fillRect(-len / 2, yy, len, 0.8);
      }
      g.restore();
    });
  }
  // derive the valley channel from local darkness
  const img = g.getImageData(0, 0, size, size);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255;
    d[i + 1] = Math.max(0, Math.min(255, (0.62 - r) * 2.6 * 255));
    d[i + 2] = 0;
  }
  g.putImageData(img, 0, 0);
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = NoColorSpace;
  t.anisotropy = 4;
  return t;
}
