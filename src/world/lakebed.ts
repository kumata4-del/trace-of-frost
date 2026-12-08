import {
  Color, DirectionalLight, DoubleSide, Fog, HemisphereLight, IcosahedronGeometry, InstancedMesh,
  Mesh, MeshLambertMaterial, Object3D, PlaneGeometry, Scene,
} from 'three';
import { OUTER } from '../core/config';
import { mulberry32, TAU } from '../core/utils';
import { makeLakebedTexture } from '../render/textures';

export const LAKEBED_Y = -1.5;

/**
 * Layer 1: the lake floor, sunken rocks and swaying weed. Rendered in its own
 * pass before the main scene (depth cleared afterwards) so mirrored
 * reflections are never occluded by it.
 */
export class Lakebed {
  readonly scene = new Scene();
  private weedMat: MeshLambertMaterial;
  private timeUniform = { value: 0 };

  constructor(fog: Fog) {
    const s = this.scene;
    s.fog = fog;
    s.add(new HemisphereLight('#a8d0d8', '#0c1c20', 1.3));
    const sun = new DirectionalLight('#d8f0ff', 0.8);
    sun.position.set(-20, 40, 25);
    s.add(sun);

    const tex = makeLakebedTexture();
    tex.repeat.set(10, 10);
    const floor = new PlaneGeometry(240, 240, 1, 1);
    floor.rotateX(-Math.PI / 2);
    const fm = new MeshLambertMaterial({ map: tex, color: new Color('#c8dde2') });
    const mesh = new Mesh(floor, fm);
    mesh.position.y = LAKEBED_Y;
    s.add(mesh);
    const d = new Object3D();

    const rnd = mulberry32(5);
    // sunken rocks
    // smooth, rounded stones (never faceted — see CLAUDE.md)
    const rockGeo = new IcosahedronGeometry(1, 2);
    const rocks = new InstancedMesh(rockGeo, new MeshLambertMaterial({ color: '#5c5547' }), 200);
    for (let i = 0; i < rocks.count; i++) {
      const a = rnd() * TAU, r = Math.sqrt(rnd()) * (OUTER.wallR + 6);
      d.position.set(Math.cos(a) * r, LAKEBED_Y - 0.1, Math.sin(a) * r);
      d.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
      const sc = 0.3 + rnd() * rnd() * 1.4;
      d.scale.set(sc * (0.8 + rnd() * 0.6), sc * 0.6, sc * (0.8 + rnd() * 0.6));
      d.updateMatrix();
      rocks.setMatrixAt(i, d.matrix);
    }
    s.add(rocks);

    // water weed ribbons
    const weedGeo = new PlaneGeometry(0.14, 1, 1, 6);
    weedGeo.translate(0, 0.5, 0);
    this.weedMat = new MeshLambertMaterial({ color: '#3f6a4c', side: DoubleSide });
    const tu = this.timeUniform;
    this.weedMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = tu;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.61;
         float k = position.y * position.y;
         transformed.x += sin(uTime * 1.1 + ph + position.y * 2.2) * 0.22 * k;
         transformed.z += cos(uTime * 0.8 + ph * 1.3) * 0.12 * k;`,
      );
    };
    const weeds = new InstancedMesh(weedGeo, this.weedMat, 900);
    let n = 0;
    for (let c = 0; c < 110 && n < weeds.count; c++) {
      const a = rnd() * TAU, r = 6 + Math.sqrt(rnd()) * (OUTER.wallR - 4);
      const cx = Math.cos(a) * r, cz = Math.sin(a) * r;
      const k = 4 + Math.floor(rnd() * 9);
      for (let j = 0; j < k && n < weeds.count; j++, n++) {
        d.position.set(cx + (rnd() - 0.5) * 2.2, LAKEBED_Y, cz + (rnd() - 0.5) * 2.2);
        d.rotation.set(0, rnd() * TAU, 0);
        d.scale.set(1, 0.4 + rnd() * 0.85, 1);
        d.updateMatrix();
        weeds.setMatrixAt(n, d.matrix);
      }
    }
    weeds.count = n;
    s.add(weeds);
  }

  update(time: number): void {
    this.timeUniform.value = time;
  }
}
