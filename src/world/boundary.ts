import { AdditiveBlending, CylinderGeometry, DoubleSide, Group, Mesh, RingGeometry, ShaderMaterial } from 'three';
import { OUTER, PHYS } from '../core/config';
import { PAL } from '../render/materials';

const CURTAIN_H = 5.5;
const GLOW_IN = 16; // how far the light pools onto the ice, inward from the wall

/**
 * The light of the outer wall, so "how far can I skate" reads from anywhere on
 * the open lake: an aurora-coloured frozen border line on the ice exactly at
 * the foot of the wall (with a pool of light spilling inward), and a low
 * curtain of the same light standing on it. Both sit at OUTER.wallR +
 * PHYS.radius — the very line where the skater's body meets the wall.
 * Hidden while the lake is sealed; fades in as the old shore melts.
 */
export class Boundary {
  readonly root = new Group();
  private floor: ShaderMaterial;
  private curtain: ShaderMaterial;

  constructor() {
    const edge = OUTER.wallR + PHYS.radius;
    const common = /* glsl */ `
      uniform float uA, uTime;
      uniform vec3 uGreen;
      const vec3 VIOLET = vec3(0.62, 0.48, 1.0);
      // aurora hue drifting slowly around the lake
      vec3 hue(float ang, float h) {
        float w = 0.5 + 0.5 * sin(ang * 3.0 + uTime * 0.25);
        vec3 c = mix(uGreen, vec3(0.35, 0.85, 1.0), w);
        return mix(c, VIOLET, clamp(h, 0.0, 1.0));
      }
    `;
    const uniforms = () => ({ uA: { value: 0 }, uTime: { value: 0 }, uGreen: { value: PAL.aurora }, uEdge: { value: edge } });

    // frozen border line + pool of light on the ice
    this.floor = new ShaderMaterial({
      uniforms: uniforms(),
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vP;
        void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        ${common}
        uniform float uEdge;
        varying vec2 vP;
        void main() {
          float r = length(vP);
          float d = uEdge - r; // metres inward from the foot of the wall
          float ang = atan(vP.y, vP.x);
          float line = exp(-d * d * 9.0);
          float pool = (exp(-max(d, 0.0) * 0.42) + 0.35 * exp(-max(d, 0.0) * 0.16)) * step(0.0, d);
          // frost needles growing inward from the border
          float needles = pow(0.5 + 0.5 * sin(ang * 420.0), 6.0) * exp(-max(d, 0.0) * 1.4) * step(0.0, d);
          float breath = 0.85 + 0.15 * sin(uTime * 1.3 + ang * 5.0);
          float g = (line * 1.25 + pool * 0.34 + needles * 0.5) * breath * uA;
          if (g < 0.004) discard;
          gl_FragColor = vec4(hue(ang, 0.0) * g + vec3(1.0) * line * 0.35 * uA, 1.0);
        }
      `,
    });
    const ring = new Mesh(new RingGeometry(edge - GLOW_IN, edge + 0.5, 256, 1), this.floor);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.035;
    ring.renderOrder = 12;

    // low curtain of light standing on the border
    this.curtain = new ShaderMaterial({
      uniforms: uniforms(),
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      forceSinglePass: true, // additive: one pass sums to the same light as two
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vAng;
        void main() { vUv = uv; vAng = atan(position.z, position.x); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        ${common}
        varying vec2 vUv;
        varying float vAng;
        void main() {
          float h = vUv.y;
          float rays = 0.55 + 0.45 * sin(vAng * 160.0 + sin(vAng * 23.0 + uTime * 0.6) * 2.0);
          float sway = 0.75 + 0.25 * sin(vAng * 9.0 - uTime * 0.5);
          float g = pow(1.0 - h, 2.4) * (0.3 + 0.34 * rays) * sway * uA;
          if (g < 0.004) discard;
          gl_FragColor = vec4(hue(vAng, h * 1.3) * g, 1.0);
        }
      `,
    });
    const wall = new Mesh(new CylinderGeometry(edge + 0.05, edge + 0.05, CURTAIN_H, 256, 1, true), this.curtain);
    wall.position.y = CURTAIN_H / 2;
    wall.renderOrder = 13;

    this.root.add(ring, wall);
    this.root.visible = false;
  }

  /** k: 0 = sealed (hidden) … 1 = the open lake's wall is fully lit. */
  update(time: number, k: number): void {
    this.root.visible = k > 0.002;
    if (!this.root.visible) return;
    this.floor.uniforms.uA.value = k;
    this.floor.uniforms.uTime.value = time;
    this.curtain.uniforms.uA.value = k;
    this.curtain.uniforms.uTime.value = time;
  }
}
