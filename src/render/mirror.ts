import { Group, Mesh, Object3D, Sprite } from 'three';
import { mirrorMaterial } from './materials';

interface Pair {
  src: Object3D[];
  dst: Object3D[];
  dynamic: boolean;
}

/**
 * Ultra-light planar reflection: objects are cloned (sharing geometry) under
 * a root with scale.y = -1, so they appear mirrored below the ice (Y < 0).
 * The semi-transparent ice shader drawn on top makes them read as
 * reflections. Sources must be direct children of the scene.
 */
export class MirrorSystem {
  readonly root = new Group();
  private pairs: Pair[] = [];

  constructor() {
    this.root.scale.y = -1;
    this.root.name = 'mirror-root';
  }

  add(src: Object3D, dynamic = true): Object3D {
    const clone = src.clone(true);
    clone.traverse((o) => {
      if (o instanceof Mesh) {
        o.material = Array.isArray(o.material) ? o.material.map(mirrorMaterial) : mirrorMaterial(o.material);
        o.castShadow = false;
        o.receiveShadow = false;
        o.renderOrder = Math.min(o.renderOrder, 5);
      }
      if (o instanceof Sprite) o.renderOrder = 5;
      if (o.userData.noMirror) o.visible = false;
    });
    const s: Object3D[] = [];
    const d: Object3D[] = [];
    src.traverse((o) => s.push(o));
    clone.traverse((o) => d.push(o));
    this.root.add(clone);
    const pair = { src: s, dst: d, dynamic };
    this.pairs.push(pair);
    this.sync(pair);
    return clone;
  }

  private sync(p: Pair): void {
    const n = p.src.length;
    for (let i = 0; i < n; i++) {
      const a = p.src[i], b = p.dst[i];
      b.position.copy(a.position);
      b.quaternion.copy(a.quaternion);
      b.scale.copy(a.scale);
      b.visible = a.visible && !a.userData.noMirror;
    }
  }

  /** Stop syncing and hide a mirrored source once it has permanently dissolved. */
  detach(src: Object3D): void {
    for (let i = this.pairs.length - 1; i >= 0; i--) {
      const p = this.pairs[i];
      if (p.src[0] === src) {
        p.dst[0].visible = false;
        this.root.remove(p.dst[0]);
        this.pairs.splice(i, 1);
        return;
      }
    }
  }

  update(): void {
    for (let i = 0; i < this.pairs.length; i++) {
      const p = this.pairs[i];
      if (p.dynamic) this.sync(p);
    }
  }
}
