import { AdditiveBlending, Mesh, MeshBasicMaterial, RingGeometry, Scene } from 'three';

interface Ring { mesh: Mesh; mat: MeshBasicMaterial; t: number; life: number; max: number; active: boolean }

/** Expanding shockwave rings on the ice (2+ rotation landings). */
export class Shockwaves {
  private pool: Ring[] = [];
  constructor(scene: Scene) {
    const geo = new RingGeometry(0.86, 1, 72);
    geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 4; i++) {
      const mat = new MeshBasicMaterial({ color: '#cfefff', transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false });
      const mesh = new Mesh(geo, mat);
      mesh.visible = false;
      mesh.renderOrder = 12;
      scene.add(mesh);
      this.pool.push({ mesh, mat, t: 0, life: 0.7, max: 6, active: false });
    }
  }

  spawn(x: number, z: number, max: number): void {
    const r = this.pool.find((p) => !p.active) ?? this.pool[0];
    r.active = true;
    r.t = 0;
    r.max = max;
    r.mesh.position.set(x, 0.05, z);
    r.mesh.visible = true;
  }

  update(dt: number): void {
    for (const r of this.pool) {
      if (!r.active) continue;
      r.t += dt;
      const k = r.t / r.life;
      const e = 1 - Math.pow(1 - Math.min(k, 1), 3);
      r.mesh.scale.setScalar(0.5 + e * r.max);
      r.mat.opacity = Math.max(0, 1 - k) * 0.9;
      if (k >= 1) {
        r.active = false;
        r.mesh.visible = false;
      }
    }
  }
}
