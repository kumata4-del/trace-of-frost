import {
  CanvasTexture, CircleGeometry, Color, LinearFilter, Mesh, NoColorSpace, ShaderMaterial, Texture,
  UniformsLib, UniformsUtils, Vector3, Vector4,
} from 'three';
import { WORLD } from '../core/config';
import { PAL } from '../render/materials';

export const MAX_SHADOWS = 28;
export const MAX_ICE_LIGHTS = 10;
/** Fade passes until 8-bit alpha (1 - 0.022)^n < 1/255, after which GPU uploads stop completely. */
const FADE_STEPS_MAX = 260;

/**
 * Off-screen canvas holding blade scratches. It covers a window that follows
 * the player (scrolls by whole pixels), giving crisp thin lines.
 */
export class TrailCanvas {
  readonly size = 1024;
  readonly worldSize = 64;
  readonly ppu = this.size / this.worldSize;
  readonly canvas: HTMLCanvasElement;
  readonly texture: CanvasTexture;
  readonly cx: number[] = [0, 0];
  private g: CanvasRenderingContext2D;
  private tmp: HTMLCanvasElement;
  private tg: CanvasRenderingContext2D;
  private dirty = true;
  private fadeT = 0;
  private fadeSteps = 0;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = this.size;
    this.g = this.canvas.getContext('2d')!;
    this.g.lineCap = 'round';
    this.g.lineJoin = 'round';
    this.tmp = document.createElement('canvas');
    this.tmp.width = this.tmp.height = this.size;
    this.tg = this.tmp.getContext('2d')!;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.flipY = false;
    this.texture.colorSpace = NoColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = LinearFilter;
  }

  /** Keep the window centred near the player. */
  follow(x: number, z: number): void {
    const dx = x - this.cx[0], dz = z - this.cx[1];
    if (Math.abs(dx) < 8 && Math.abs(dz) < 8) return;
    const px = Math.round(dx * this.ppu), pz = Math.round(dz * this.ppu);
    if (this.fadeSteps > 0) {
      this.tg.clearRect(0, 0, this.size, this.size);
      this.tg.drawImage(this.canvas, 0, 0);
      this.g.clearRect(0, 0, this.size, this.size);
      this.g.drawImage(this.tmp, -px, -pz);
      this.dirty = true;
    }
    this.cx[0] += px / this.ppu;
    this.cx[1] += pz / this.ppu;
  }

  /** Draw both blade lines in one batched canvas stroke with zero allocations. */
  segmentPair(
    ax0: number, az0: number, bx0: number, bz0: number,
    ax1: number, az1: number, bx1: number, bz1: number,
    widthPx: number, alpha: number,
  ): void {
    const cx0 = this.cx[0], cz0 = this.cx[1], ppu = this.ppu, half = this.size * 0.5;
    const g = this.g;
    g.strokeStyle = `rgba(255,255,255,${alpha})`;
    g.lineWidth = widthPx;
    g.beginPath();
    g.moveTo((ax0 - cx0) * ppu + half, (az0 - cz0) * ppu + half);
    g.lineTo((bx0 - cx0) * ppu + half, (bz0 - cz0) * ppu + half);
    g.moveTo((ax1 - cx0) * ppu + half, (az1 - cz0) * ppu + half);
    g.lineTo((bx1 - cx0) * ppu + half, (bz1 - cz0) * ppu + half);
    g.stroke();
    this.fadeSteps = FADE_STEPS_MAX;
    this.dirty = true;
  }

  /** Soft, wide snowy scrape (hockey stop). */
  scrape(x: number, z: number, radius: number, alpha: number): void {
    const px = (x - this.cx[0]) * this.ppu + this.size * 0.5;
    const py = (z - this.cx[1]) * this.ppu + this.size * 0.5;
    const r = radius * this.ppu;
    const grd = this.g.createRadialGradient(px, py, 0, px, py, r);
    grd.addColorStop(0, `rgba(255,255,255,${alpha})`);
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    this.g.fillStyle = grd;
    this.g.fillRect(px - r, py - r, r * 2, r * 2);
    this.fadeSteps = FADE_STEPS_MAX;
    this.dirty = true;
  }

  update(dt: number): void {
    if (this.fadeSteps > 0) {
      this.fadeT += dt;
      if (this.fadeT > 0.3) {
        this.fadeT = 0;
        this.fadeSteps--;
        const g = this.g;
        if (this.fadeSteps <= 0) {
          g.clearRect(0, 0, this.size, this.size);
        } else {
          g.globalCompositeOperation = 'destination-out';
          g.fillStyle = 'rgba(0,0,0,0.022)';
          g.fillRect(0, 0, this.size, this.size);
          g.globalCompositeOperation = 'source-over';
        }
        this.dirty = true;
      }
    }
    if (this.dirty) {
      this.texture.needsUpdate = true;
      this.dirty = false;
    }
  }

  dispose(): void {
    this.texture.dispose();
  }
}

export class Ice {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  readonly trail = new TrailCanvas();
  readonly shadows: Vector4[] = [];
  readonly lights: Vector4[] = [];
  readonly lightColors: Color[] = [];
  private shadowCount = 0;

  constructor(detail: Texture) {
    for (let i = 0; i < MAX_SHADOWS; i++) this.shadows.push(new Vector4());
    for (let i = 0; i < MAX_ICE_LIGHTS; i++) {
      this.lights.push(new Vector4());
      this.lightColors.push(new Color());
    }
    const uniforms = UniformsUtils.merge([
      UniformsLib.fog,
      {
        uDetail: { value: null },
        uTrail: { value: null },
        uTrailRect: { value: new Vector4() },
        uIceColor: { value: PAL.ice.clone() },
        uDeepColor: { value: PAL.iceDeep.clone() },
        uSkyColor: { value: PAL.sky.clone() },
        uSunDir: { value: new Vector3(-0.5, 0.45, 0.6).normalize() },
        uSunColor: { value: new Color('#fff0d8') },
        uTime: { value: 0 },
        uShadows: { value: [] },
        uShadowCount: { value: 0 },
        uLights: { value: [] },
        uLightColors: { value: [] },
        uTrailTint: { value: new Color('#bff0ff') },
        uTrailGlow: { value: 0 },
        uAwake: { value: 0 },
        uClarity: { value: 0 },
        uAurora: { value: 0 },
        // how far the sky has woken (AFTER.sky), each 0..1: x first step, y river of stars, z third step, w every star out
        uSky: { value: new Vector4() },
        uSkyPulse: { value: 0 },
      },
    ]);
    // arrays must reference our live objects (merge clones them)
    uniforms.uDetail.value = detail;
    uniforms.uTrail.value = this.trail.texture;
    uniforms.uShadows.value = this.shadows;
    uniforms.uLights.value = this.lights;
    uniforms.uLightColors.value = this.lightColors;

    this.material = new ShaderMaterial({
      uniforms,
      fog: true,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        #include <fog_pars_vertex>
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        #define MAX_SHADOWS ${MAX_SHADOWS}
        #define MAX_LIGHTS ${MAX_ICE_LIGHTS}
        uniform sampler2D uDetail;
        uniform sampler2D uTrail;
        uniform vec4 uTrailRect;
        uniform vec3 uIceColor, uDeepColor, uSkyColor, uSunDir, uSunColor;
        uniform float uTime, uTrailGlow, uAwake, uClarity, uAurora, uSkyPulse;
        uniform vec4 uSky;
        uniform vec3 uTrailTint;
        uniform vec4 uShadows[MAX_SHADOWS];
        uniform int uShadowCount;
        uniform vec4 uLights[MAX_LIGHTS];
        uniform vec3 uLightColors[MAX_LIGHTS];
        varying vec3 vWorld;
        #include <fog_pars_fragment>

        float h21(vec2 q) { return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
        /** smooth value noise 0..1 */
        float vnoise(vec2 q) {
          vec2 i = floor(q), f = fract(q);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
        }

        vec3 auroraCol(vec2 p, float t) {
          float h = p.x * 0.018 + p.y * 0.013 + t * 0.08;
          vec3 a = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + h));
          return mix(vec3(0.35, 1.0, 0.62), a, 0.45) + vec3(0.25, 0.18, 0.0) * smoothstep(0.6, 1.0, sin(h * 9.0));
        }

        void main() {
          vec2 p = vWorld.xz;
          vec3 V = normalize(cameraPosition - vWorld);
          float vy = max(V.y, 0.12);
          // parallax offset per unit depth into the ice
          vec2 par = V.xz / vy;

          // Pristine black ice: no scratches, no cracks. Only sparse bubbles
          // hanging at several depths, and the sky in the surface.
          // rotated octaves so the value-noise lattice never shows as square patches
          vec2 pr = mat2(0.8, -0.6, 0.6, 0.8) * p;
          vec2 pq = mat2(0.6, 0.8, -0.8, 0.6) * p;
          float nA = vnoise(pr * 0.06) * 0.5 + vnoise(pq * 0.13 + 9.3) * 0.3 + vnoise(p * 0.29 + 4.1) * 0.2;
          float region = smoothstep(0.5, 0.74, nA); // bubbles gather in loose drifts
          float b1 = texture2D(uDetail, (p - par * 0.12) * 0.09).g * region;
          float b2 = texture2D(uDetail, (p - par * 0.45) * 0.06 + vec2(0.71, 0.29)).g * region;
          float b3 = texture2D(uDetail, (p - par * 0.95) * 0.05 + vec2(0.13, 0.83)).g * region;

          float fres = 0.04 + 0.96 * pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);

          // deep teal body of clear ice
          vec3 col = mix(uDeepColor, uIceColor, 0.26 + 0.07 * nA);
          // trapped air bubbles: faint bright rims at several depths
          col += vec3(0.8, 0.93, 1.0) * (b1 * 0.11 + b2 * 0.07 + b3 * 0.04);
          // sky reflection: cool dusk overhead, warm afterglow toward the low sun;
          // after awakening the aurora curtains shimmer in it
          vec2 L2 = normalize(uSunDir.xz);
          vec3 R = reflect(-V, vec3(0.0, 1.0, 0.0));
          float sunward = pow(max(dot(normalize(R.xz + 1e-4), L2), 0.0), 3.0);
          float bands = smoothstep(0.3, 0.75, vnoise(vec2(p.x * 0.035 + uTime * 0.03, p.y * 0.09)));
          vec3 sky = mix(uSkyColor, uSunColor * 0.85, sunward * 0.55 * (1.0 - uAurora * 0.6));
          sky = mix(sky, auroraCol(p * 0.5, uTime) * 0.85 + uSkyColor * 0.35, uAurora * (0.3 + 0.7 * bands));
          col = mix(col, sky, fres * 0.78 * (1.0 - 0.3 * uClarity));

          // The waking sky, mirrored (after the awakening; all of it is reflection, nothing is drawn into the ice).
          if (uSky.x + uSkyPulse > 0.001) {
            // the surge when the sky wakes a step further: the whole mirror flares in aurora colours
            float surge = vnoise(vec2(p.x * 0.03 - uTime * 0.2, p.y * 0.05 + uTime * 0.1));
            col += auroraCol(p * 0.5, uTime) * (0.35 + 0.65 * surge) * 0.26 * uSkyPulse;
            // stars: picked by the reflected direction, so they hold still in the mirror as she skates
            float starry = uSky.y + uSky.w;
            if (starry > 0.001) {
              float bd = dot(R, normalize(vec3(0.42, 0.50, -0.76)));
              float band = exp(-bd * bd * 22.0); // the river of stars
              // an even lattice over the mirrored sky (stereographic: no pinching straight overhead)
              vec2 sq = R.xz / (1.0 + R.y);
              // bright stars: few, soft-edged, pale gold and pale blue
              vec2 sp = sq * 62.0;
              vec2 sc = floor(sp);
              vec2 so = fract(sp) - 0.5 - (vec2(h21(sc + 5.3), h21(sc + 9.1)) - 0.5) * 0.6;
              float sd = length(so);
              float big = 0.6 + 0.8 * h21(sc + 7.7);
              float core = (1.0 - smoothstep(0.02, 0.075 * big, sd)) + 0.35 * exp(-sd * sd * 110.0 / big);
              float tw = 0.6 + 0.4 * sin(uTime * 2.2 + h21(sc + 3.1) * 40.0);
              // in the river they crowd together; with every star out they fill the whole mirror
              float dens = max(band * 0.36 * uSky.y, 0.16 * uSky.w) + 0.035 * uSky.y;
              float star = step(1.0 - dens, h21(sc)) * core * tw;
              vec3 starCol = mix(vec3(1.0, 0.90, 0.68), vec3(0.78, 0.90, 1.0), step(0.5, h21(sc + 1.7)));
              // star dust along the river, and its faint blue glow
              vec2 dp = sq * 190.0;
              vec2 dc = floor(dp);
              vec2 dof = fract(dp) - 0.5 - (vec2(h21(dc + 2.3), h21(dc + 6.1)) - 0.5) * 0.6;
              float dust = step(0.70, h21(dc + 17.0)) * (1.0 - smoothstep(0.05, 0.2, length(dof)))
                * (0.5 + 0.5 * sin(uTime * 1.3 + h21(dc) * 30.0));
              float cloud = 0.45 + 0.55 * vnoise(sq * 9.0);
              col += starCol * star * (1.0 + 0.4 * uSky.w)
                + (vec3(0.82, 0.92, 1.0) * dust * 0.6 + vec3(0.10, 0.20, 0.55) * cloud * 0.22) * band * uSky.y;
            }
          }

          float glint = pow(max(dot(R, uSunDir), 0.0), 48.0);
          col += uSunColor * glint * 0.45;

          // blade scratches
          vec2 tuv = (p - uTrailRect.xy) / uTrailRect.z + 0.5;
          float trail = 0.0, trailDeep = 0.0;
          if (tuv.x > 0.0 && tuv.y > 0.0 && tuv.x < 1.0 && tuv.y < 1.0) {
            trail = texture2D(uTrail, tuv).a;
            // the groove's shadow seen a little deeper through the ice (parallax)
            trailDeep = texture2D(uTrail, tuv + par * 0.045 / uTrailRect.z).a;
          }
          col *= 1.0 - trailDeep * 0.22 * (1.0 - trail);
          vec3 glowCol = mix(uTrailTint, auroraCol(p, uTime), uAwake);
          vec3 tcol = mix(vec3(0.97, 0.99, 1.0), glowCol, clamp(uTrailGlow, 0.0, 1.0) * 0.7);
          col = mix(col, tcol, clamp(trail * 1.1, 0.0, 0.92));
          col += glowCol * trail * uTrailGlow * 0.8;

          float alpha = mix(0.46, 0.96, fres) * (1.0 - 0.2 * uClarity) + trail * 0.5 + (b1 + b2) * 0.04;

          // contact shadows: soft ellipses leaning away from the key light
          float sh = 0.0;
          for (int i = 0; i < MAX_SHADOWS; i++) {
            if (i >= uShadowCount) break;
            vec4 s = uShadows[i];
            vec2 q = p - s.xy + L2 * s.z * 0.2;
            float al = dot(q, L2);
            float d = length(vec2(al / 1.4, length(q - L2 * al))) / s.z;
            float k = 1.0 - smoothstep(0.1, 1.0, d);
            sh = max(sh, s.w * k * k);
          }
          col *= 1.0 - sh * 0.62;
          alpha += sh * 0.25;

          // warm/cool light pools (lantern, orb, windmill lamps, ice whale)
          for (int i = 0; i < MAX_LIGHTS; i++) {
            vec4 L = uLights[i];
            if (L.z <= 0.0) continue;
            float d = length(p - L.xy) / L.w;
            float f = exp(-d * d * 2.5) * L.z;
            col += uLightColors[i] * f * (0.7 + 0.6 * b1);
            alpha += f * 0.15;
          }

          gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    });
    const geo = new CircleGeometry(WORLD.iceRadius, 180);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new Mesh(geo, this.material);
    this.mesh.renderOrder = 10;
    this.mesh.frustumCulled = false;
  }

  beginShadows(): void {
    this.shadowCount = 0;
  }
  addShadow(x: number, z: number, r: number, strength: number): void {
    if (this.shadowCount >= MAX_SHADOWS) return;
    this.shadows[this.shadowCount++].set(x, z, r, strength);
  }
  setLight(i: number, x: number, z: number, intensity: number, radius: number, color: Color | string): void {
    this.lights[i].set(x, z, intensity, radius);
    if (typeof color === 'string') this.lightColors[i].set(color);
    else this.lightColors[i].copy(color);
  }

  update(dt: number, time: number, playerX: number, playerZ: number): void {
    this.trail.follow(playerX, playerZ);
    this.trail.update(dt);
    const u = this.material.uniforms;
    u.uTime.value = time;
    u.uShadowCount.value = this.shadowCount;
    (u.uTrailRect.value as Vector4).set(this.trail.cx[0], this.trail.cx[1], this.trail.worldSize, 0);
  }

  dispose(): void {
    this.trail.dispose();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
