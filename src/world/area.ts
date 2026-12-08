import { OUTER, WORLD } from '../core/config';

/**
 * The skateable ice is always one disc around the orb, and this file is the
 * only place that says how big it is:
 *   sealed    — the fog-walled lake (WORLD.lakeRadius)
 *   expanded  — the whole open lake, out to the glowing ice wall (OUTER.wallR)
 * Physics, camera, map and scenery all ask here; nothing else may clamp the
 * player, so no leftover "old" boundary can survive the unsealing.
 */
export function areaRadius(expanded: boolean): number {
  return expanded ? OUTER.wallR : WORLD.lakeRadius - 1;
}

/** Signed distance to the edge of the skateable ice (negative inside). */
export function areaSDF(x: number, z: number, expanded: boolean): number {
  return Math.hypot(x, z) - areaRadius(expanded);
}

/** Outward normal of the area boundary. */
export function areaNormal(x: number, z: number): [number, number] {
  const l = Math.hypot(x, z) || 1;
  return [x / l, z / l];
}
