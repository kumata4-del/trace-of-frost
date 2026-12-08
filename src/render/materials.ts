import {
  AdditiveBlending, BufferGeometry, Color, Float32BufferAttribute, type ColorRepresentation, Group, Material, Matrix4, Mesh,
  MeshLambertMaterial, MeshToonMaterial, Object3D, Plane, Sprite, SpriteMaterial, Texture, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getGlowTexture, makeBrushTexture, makeToonGradient } from './textures';

/** Group-of-Seven inspired palette. */
export const PAL = {
  dusk: new Color('#1b2d45'), // the deep blue every shadow falls back to
  fog: new Color('#48648a'), // blue-hour mist
  fogDark: new Color('#16243a'),
  sky: new Color('#7f9dc6'), // dusk sky mirrored in the ice
  warm: new Color('#ffb070'), // low sun, lamps, the orb
  aurora: new Color('#7ff0c8'),
  ice: new Color('#5f9fb0'),
  iceDeep: new Color('#153647'), // deep teal lake bed (mood board)
  coat: '#382c4c', // deep plum navy (character sheet #3B2C52, lit)
  coatDark: '#271d3a',
  gold: '#d4a853',
  scarf: '#e6a942', // saffron yellow
  scarfDark: '#b77d22',
  beret: '#efece4', // ivory cable knit
  white: '#f3f1ea',
  skin: '#f1c9a8',
  hair: '#6b4128',
  tights: '#3b3f4a',
  boot: '#fbfaf6',
  blade: '#d7dee6',
  brass: '#b88a3e',
  brassDark: '#7a5a28',
  pine: '#1f3b33',
  pine2: '#2b4a3a',
  rock: '#7d776f', // weathered grey granite
  ochre: '#9c7650', // warm brown rock
  rust: '#6f5644', // dark umber
  snow: '#e6edf2',
  wood: '#6b4a32',
  woodDark: '#4a3224',
  iron: '#2e2b33',
  goose: '#6f6150',
  gooseBelly: '#b9ab96',
  black: '#1b1b1f',
};

let toonGrad: Texture | null = null;
const toonCache = new Map<string, MeshToonMaterial>();

export function toon(color: ColorRepresentation, opts: { emissive?: ColorRepresentation; emissiveIntensity?: number; paint?: number } = {}): MeshToonMaterial {
  const key = `${new Color(color).getHexString()}|${opts.emissive ?? ''}|${opts.emissiveIntensity ?? ''}|${opts.paint ?? 0}`;
  const hit = toonCache.get(key);
  if (hit) return hit;
  toonGrad ??= makeToonGradient();
  const m = new MeshToonMaterial({ color, gradientMap: toonGrad });
  if (opts.emissive !== undefined) {
    m.emissive = new Color(opts.emissive);
    m.emissiveIntensity = opts.emissiveIntensity ?? 1;
  }
  if (opts.paint) painterly(m, opts.paint);
  toonCache.set(key, m);
  return m;
}

const brushUniform = { value: null as Texture | null };

/**
 * Oil-paint look: modulate the base colour with impasto
 * brush strokes projected tri-planar in world space, plus a cool tint in
 * the stroke valleys. `amount` 0..1.
 */
export function painterly<M extends Material>(m: M, amount = 1, scale = 0.32): M {
  brushUniform.value ??= makeBrushTexture();
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uBrush = brushUniform;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vPaintPos;
varying vec3 vPaintNrm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vPaintPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
          vPaintPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif
        vPaintNrm = normalize(mat3(modelMatrix) * objectNormal);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uBrush;
varying vec3 vPaintPos;
varying vec3 vPaintNrm;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 bw = pow(abs(vPaintNrm), vec3(3.0));
          bw /= (bw.x + bw.y + bw.z + 1e-4);
          vec3 q = vPaintPos * ${scale.toFixed(3)};
          vec2 bx = texture2D(uBrush, q.zy).rg, by = texture2D(uBrush, q.xz).rg, bz = texture2D(uBrush, q.xy).rg;
          vec2 b = bx * bw.x + by * bw.y + bz * bw.z;
          float k = ${amount.toFixed(3)};
          diffuseColor.rgb *= mix(1.0, 0.8 + 0.42 * b.x, k);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.84, 0.93, 1.1), b.y * 0.55 * k);
        }`);
  };
  m.customProgramCacheKey = () => `paint${amount}_${scale}`;
  return m;
}

/**
 * Terrain material: smooth rock whose upward-facing surfaces are covered in
 * snow. The blend is per pixel from the (object-space) normal plus a little
 * noise, so the snow line wanders naturally instead of following polygons.
 * Vertex colours carry the bare rock colour. Meshes using it must be authored
 * Y-up with no tilt (the landscape is baked in world space).
 */
export function snowRock(): MeshLambertMaterial {
  brushUniform.value ??= makeBrushTexture();
  const m = new MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uBrush = brushUniform;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vSnowPos;
varying vec3 vSnowNrm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSnowPos = position;
        vSnowNrm = normal;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uBrush;
varying vec3 vSnowPos;
varying vec3 vSnowNrm;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec3 sn = normalize(vSnowNrm);
          float n1 = texture2D(uBrush, vSnowPos.xz * 0.045).r;
          float n2 = texture2D(uBrush, vSnowPos.xz * 0.21 + 0.37).r;
          float up = sn.y + (n1 - 0.5) * 0.5 + (n2 - 0.5) * 0.2;
          float snowK = smoothstep(0.5, 0.76, up);
          vec3 bw = pow(abs(sn), vec3(3.0));
          bw /= (bw.x + bw.y + bw.z + 1e-4);
          vec3 q = vSnowPos * 0.3;
          float br = texture2D(uBrush, q.zy).r * bw.x + texture2D(uBrush, q.xz).r * bw.y + texture2D(uBrush, q.xy).r * bw.z;
          // bare rock: soft brushed variation, darker on undersides
          vec3 rock = diffuseColor.rgb * (0.78 + 0.42 * br) * mix(0.68, 1.0, smoothstep(-0.3, 0.5, sn.y));
          vec3 snowCol = mix(vec3(0.82, 0.88, 0.96), vec3(0.97, 0.98, 1.0), n2);
          diffuseColor.rgb = mix(rock, snowCol, snowK);
        }`);
  };
  m.customProgramCacheKey = () => 'snowRock';
  return m;
}

/**
 * Opt an object into the key light's soft shadows. Glows, additive effects
 * and custom-shader meshes are skipped.
 */
export function shadowed<T extends Object3D>(root: T, cast = true, receive = true): T {
  root.traverse((o) => {
    if (!(o instanceof Mesh) || Array.isArray(o.material)) return;
    const m = o.material as Material;
    if (!(m instanceof MeshToonMaterial || m instanceof MeshLambertMaterial)) return;
    if (m.blending === AdditiveBlending) return;
    o.castShadow = cast && !(m.transparent && m.opacity < 0.5);
    o.receiveShadow = receive && !m.transparent;
  });
  return root;
}

export function flatLambert(color: ColorRepresentation): MeshLambertMaterial {
  return new MeshLambertMaterial({ color, flatShading: true });
}

const mirrorCache = new WeakMap<Material, Material>();
/** Reflections live strictly below the ice: clip anything that would poke above y = 0. */
const MIRROR_CLIP = new Plane(new Vector3(0, -1, 0), 0);
const mirrorList: { m: Material; base: number }[] = [];

/** 0 = normal, 1 = vivid reflections (resonance level 2). */
export function setMirrorVividness(k: number): void {
  for (const e of mirrorList) e.m.opacity = Math.min(1, e.base * (1 + 0.26 * k));
}

/**
 * Variant of a material used for the scale.y=-1 reflection proxies.
 * Slightly darker, cooler and translucent so it reads as a reflection
 * seen through the ice.
 */
export function mirrorMaterial(m: Material): Material {
  const hit = mirrorCache.get(m);
  if (hit) return hit;
  let out: Material = m;
  if (m instanceof MeshToonMaterial || m instanceof MeshLambertMaterial) {
    const c = m.clone();
    // clone() drops shader patches: reflections keep the snow blend / brush strokes
    c.onBeforeCompile = m.onBeforeCompile;
    c.customProgramCacheKey = m.customProgramCacheKey;
    c.color.multiplyScalar(0.82);
    // vertex-coloured materials have a white base colour: only add a cool tint
    const lift = m.vertexColors ? new Color('#000000') : c.color.clone().multiplyScalar(0.28);
    c.emissive = c.emissive.clone().add(lift).add(new Color('#0a1620'));
    c.transparent = true;
    c.opacity = m.opacity * 0.78;
    c.depthWrite = true;
    c.clippingPlanes = [MIRROR_CLIP];
    out = c;
    mirrorList.push({ m: c, base: c.opacity });
  }
  mirrorCache.set(m, out);
  return out;
}

export function makeGlow(color: ColorRepresentation, size: number, opacity = 1): Sprite {
  const mat = new SpriteMaterial({
    map: getGlowTexture(),
    color,
    transparent: true,
    opacity,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  const s = new Sprite(mat);
  s.scale.setScalar(size);
  s.renderOrder = 15;
  return s;
}

/**
 * Merge every static mesh under `root` into one mesh per material (draw-call
 * reduction for props built from many primitives). Children flagged with
 * userData.keep stay as live objects.
 */
export function bake(root: Group): Group {
  root.updateMatrixWorld(true);
  const inv = new Matrix4().copy(root.matrixWorld).invert();
  const byMat = new Map<Material, BufferGeometry[]>();
  const keep: Object3D[] = [];
  root.traverse((o) => {
    if (o === root) return;
    if (o.userData.keep) {
      keep.push(o);
      return;
    }
    let p = o.parent;
    while (p && p !== root) {
      if (p.userData.keep) return;
      p = p.parent;
    }
    if (o instanceof Mesh && !Array.isArray(o.material)) {
      const g = (o.geometry as BufferGeometry).index ? (o.geometry as BufferGeometry).toNonIndexed() : (o.geometry as BufferGeometry).clone();
      for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
      if (!g.attributes.uv) g.setAttribute('uv', new Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      if (!g.attributes.normal) g.computeVertexNormals();
      g.applyMatrix4(new Matrix4().multiplyMatrices(inv, o.matrixWorld));
      const list = byMat.get(o.material) ?? [];
      list.push(g);
      byMat.set(o.material, list);
    }
  });
  const out = new Group();
  out.position.copy(root.position);
  out.quaternion.copy(root.quaternion);
  out.scale.copy(root.scale);
  for (const [mat, geos] of byMat) {
    const merged = mergeGeometries(geos, false);
    if (merged) out.add(new Mesh(merged, mat));
  }
  for (const k of keep) {
    // re-express in root space
    const m = new Matrix4().multiplyMatrices(inv, k.matrixWorld);
    k.removeFromParent();
    m.decompose(k.position, k.quaternion, k.scale);
    out.add(k);
  }
  return out;
}
