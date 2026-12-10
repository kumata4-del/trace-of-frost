import {
  AdditiveBlending, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, LatheGeometry, Mesh,
  ShaderMaterial, Vector2,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, damp, dampAngle } from '../core/utils';
import { LAKEBED_Y } from './lakebed';

/** Body along +z (nose at +z), with aBody = 0 at the nose .. 1 at the fluke tips. */
function whaleGeometry(): BufferGeometry {
  // lathe profile: (radius, y) where y runs nose -> tail
  const prof: [number, number][] = [
    [0.001, 0], [0.6, 0.25], [1.05, 0.9], [1.3, 1.9], [1.38, 3.2], [1.3, 4.6], [1.1, 6.2], [0.85, 7.8],
    [0.58, 9.4], [0.36, 10.8], [0.22, 12.0], [0.14, 12.8], [0.001, 13.2],
  ];
  const body = new LatheGeometry(prof.map(([r, y]) => new Vector2(r, y)), 18);
  body.rotateX(Math.PI / 2); // y -> z  (nose at z=0, tail at z=13.2)
  body.scale(1, 0.72, 1);
  body.translate(0, 0, -6.6);
  body.rotateY(Math.PI); // nose at +z

  // flukes: flat swept shape
  const fl: number[] = [];
  const flk = (s: number) => {
    const root = [0, 0, -6.4], tipA = [3.0 * s, 0, -8.6], tipB = [2.2 * s, 0, -7.0], notch = [0.35 * s, 0, -7.6];
    fl.push(...root, ...tipB, ...tipA, ...root, ...tipA, ...notch);
  };
  flk(1);
  flk(-1);
  const flukes = new BufferGeometry();
  flukes.setAttribute('position', new Float32BufferAttribute(fl, 3));
  flukes.setAttribute('uv', new Float32BufferAttribute(new Float32Array((fl.length / 3) * 2), 2));
  flukes.computeVertexNormals();

  // long humpback pectoral fins
  const pf: number[] = [];
  const fin = (s: number) => {
    const a = [1.1 * s, -0.4, 3.2], b = [1.1 * s, -0.4, 2.2], tip = [4.6 * s, -0.9, 0.6], mid = [3.2 * s, -0.75, 2.2];
    pf.push(...a, ...b, ...mid, ...b, ...tip, ...mid);
  };
  fin(1);
  fin(-1);
  const fins = new BufferGeometry();
  fins.setAttribute('position', new Float32BufferAttribute(pf, 3));
  fins.setAttribute('uv', new Float32BufferAttribute(new Float32Array((pf.length / 3) * 2), 2));
  fins.computeVertexNormals();

  const b = body.toNonIndexed();
  body.dispose();
  const merged = mergeGeometries([b, flukes, fins], false)!;
  b.dispose();
  flukes.dispose();
  fins.dispose();
  // aBody: 0 at the nose (+6.6) .. 1 at the tail (-8.6)
  const pos = merged.attributes.position;
  const ab = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) ab[i] = clamp((6.6 - pos.getZ(i)) / 15.2, 0, 1);
  merged.setAttribute('aBody', new Float32BufferAttribute(ab, 1));
  return merged;
}

/**
 * The ancient ice whale: a glowing spirit that swims under the ice
 * (lake-bed layer) once the world awakens, circling and racing the skater.
 */
export class Whale {
  readonly group = new Group();
  readonly material: ShaderMaterial;
  x = 0;
  z = -40;
  yaw = 0;
  speed = 3;
  /** 0..1 — how far it has left the skater's flank to swim right beneath her (see WhaleSong) */
  invite = 0;
  private k = 0;
  private orbit = 0;
  private swim = 0;
  private active = false;

  constructor() {
    this.material = new ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uA: { value: 0 },
        uSwim: { value: 0 },
        uColA: { value: new Color('#7ff7d8') },
        uColB: { value: new Color('#8fb8ff') },
      },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      forceSinglePass: true, // additive: one pass sums to the same light as two
      fog: false,
      vertexShader: /* glsl */ `
        attribute float aBody;
        uniform float uSwim;
        varying float vBody;
        varying vec3 vN;
        varying vec3 vV;
        varying vec3 vLocal;
        void main() {
          vec3 p = position;
          // undulation grows toward the tail (dorso-ventral, like a whale)
          float w = aBody * aBody;
          p.y += sin(uSwim - aBody * 3.2) * 0.85 * w;
          vBody = aBody;
          vLocal = position;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vN = normalize(mat3(modelMatrix) * normal);
          vV = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime, uA;
        uniform vec3 uColA, uColB;
        varying float vBody;
        varying vec3 vN;
        varying vec3 vV;
        varying vec3 vLocal;
        void main() {
          float rim = pow(1.0 - abs(dot(normalize(vN), vV)), 2.0);
          // ventral grooves + drifting light motes inside the body
          float grooves = smoothstep(0.75, 1.0, sin(vLocal.x * 9.0)) * step(vLocal.y, -0.1) * 0.35;
          float motes = smoothstep(0.92, 1.0, sin(vLocal.z * 2.1 - uTime * 1.6) * sin(vLocal.x * 3.0 + uTime));
          float pulse = 0.8 + 0.2 * sin(uTime * 1.3 - vBody * 6.0);
          vec3 col = mix(uColA, uColB, vBody);
          float a = (0.12 + rim * 0.75 + grooves + motes * 0.5) * pulse * uA;
          gl_FragColor = vec4(col * a, 1.0);
        }
      `,
    });
    const mesh = new Mesh(whaleGeometry(), this.material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 50;
    this.group.add(mesh);
    this.group.position.set(this.x, LAKEBED_Y + 0.55, this.z);
    this.group.visible = false;
  }

  /** Begin surfacing from the far side of the lake. */
  awaken(px: number, pz: number): void {
    this.active = true;
    const a = Math.atan2(pz, px) + Math.PI;
    this.x = Math.cos(a) * 45;
    this.z = Math.sin(a) * 45;
    this.yaw = Math.atan2(px - this.x, pz - this.z);
    this.group.visible = true;
  }

  get glow(): number {
    return this.k;
  }

  update(dt: number, time: number, px: number, pz: number, pvx: number, pvz: number): void {
    if (!this.active) return;
    this.k = Math.min(1, this.k + dt * 0.3);
    const ps = Math.hypot(pvx, pvz);
    let tx: number, tz: number;
    if (ps > 4) {
      // swim alongside: just off the skater's flank, slightly ahead
      const fx = pvx / ps, fz = pvz / ps;
      const side = Math.sin(time * 0.05) > 0 ? 1 : -1;
      const off = 7.5 * (1 - this.invite), lead = 4 - 2.5 * this.invite;
      tx = px + fx * lead - fz * off * side;
      tz = pz + fz * lead + fx * off * side;
    } else {
      this.orbit += dt * 0.22;
      const orbitR = 10 - 7 * this.invite;
      tx = px + Math.cos(this.orbit) * orbitR;
      tz = pz + Math.sin(this.orbit) * orbitR;
    }
    const dx = tx - this.x, dz = tz - this.z;
    const d = Math.hypot(dx, dz);
    const want = Math.atan2(dx, dz);
    this.yaw = dampAngle(this.yaw, want, d > 3 ? 0.9 : 0.3, dt);
    const targetSpeed = clamp(d * 0.6 + ps * 0.85, 2.5, 15);
    this.speed = damp(this.speed, targetSpeed, 0.8, dt);
    this.x += Math.sin(this.yaw) * this.speed * dt;
    this.z += Math.cos(this.yaw) * this.speed * dt;
    this.swim += dt * (1.2 + this.speed * 0.12);
    this.group.position.set(this.x, LAKEBED_Y + 0.55 + Math.sin(time * 0.4) * 0.12, this.z);
    this.group.rotation.set(0, this.yaw, Math.sin(this.swim * 0.5) * 0.06);
    this.material.uniforms.uTime.value = time;
    this.material.uniforms.uSwim.value = this.swim;
    this.material.uniforms.uA.value = this.k * (0.85 + 0.15 * Math.sin(time * 0.7));
  }

  /** forward offset point used for the ice light pool (zero-allocation getters) */
  get lightX(): number {
    return this.x + Math.sin(this.yaw) * 1.5;
  }
  get lightZ(): number {
    return this.z + Math.cos(this.yaw) * 1.5;
  }
}

