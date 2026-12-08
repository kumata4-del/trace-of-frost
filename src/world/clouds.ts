import {
  Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedMesh, Matrix4, PlaneGeometry, Quaternion,
  ShaderMaterial, Texture, UniformsLib, UniformsUtils, Vector3,
} from 'three';
import { WORLD } from '../core/config';
import { mulberry32, TAU } from '../core/utils';

const _m = new Matrix4();
const _q = new Quaternion();
const _v = new Vector3();
const _s = new Vector3();

/**
 * Camera-facing cloud billboards drawn as one InstancedMesh.
 * Per-instance opacity / rotation live in instanced attributes.
 */
export class CloudSet {
  readonly mesh: InstancedMesh;
  readonly opacity: InstancedBufferAttribute;
  readonly rot: InstancedBufferAttribute;
  readonly spin: InstancedBufferAttribute;
  readonly material: ShaderMaterial;

  constructor(tex: Texture, count: number, opts: { fogMix: number; lit: string; shade: string; renderOrder: number }) {
    const geo = new PlaneGeometry(1, 1);
    this.opacity = new InstancedBufferAttribute(new Float32Array(count).fill(1), 1);
    this.opacity.setUsage(DynamicDrawUsage);
    this.rot = new InstancedBufferAttribute(new Float32Array(count), 1);
    this.spin = new InstancedBufferAttribute(new Float32Array(count), 1);
    geo.setAttribute('aOpacity', this.opacity);
    geo.setAttribute('aRot', this.rot);
    geo.setAttribute('aSpin', this.spin);
    const uniforms = UniformsUtils.merge([
      UniformsLib.fog,
      {
        map: { value: null },
        uLit: { value: new Color(opts.lit) },
        uShade: { value: new Color(opts.shade) },
        uFogMix: { value: opts.fogMix },
        uOpacity: { value: 1 },
        uDark: { value: 0 },
        uTime: { value: 0 },
      },
    ]);
    uniforms.map.value = tex;
    this.material = new ShaderMaterial({
      uniforms,
      fog: true,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aOpacity;
        attribute float aRot;
        attribute float aSpin;
        uniform float uTime;
        varying vec2 vUv;
        varying float vOpacity;
        varying float vShade;
        #include <fog_pars_vertex>
        void main() {
          vec3 center = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float s = length(instanceMatrix[0].xyz);
          vec4 mvPosition = viewMatrix * vec4(center, 1.0);
          float ang = aRot + uTime * aSpin;
          float c = cos(ang), sn = sin(ang);
          vec2 q = mat2(c, sn, -sn, c) * position.xy;
          mvPosition.xy += q * s;
          gl_Position = projectionMatrix * mvPosition;
          vUv = uv;
          vOpacity = aOpacity;
          vShade = position.y + 0.5;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        uniform vec3 uLit, uShade;
        uniform float uFogMix, uOpacity, uDark;
        varying vec2 vUv;
        varying float vOpacity;
        varying float vShade;
        #include <fog_pars_fragment>
        void main() {
          float a = texture2D(map, vUv).a * vOpacity * uOpacity;
          if (a < 0.004) discard;
          vec3 col = mix(uShade, uLit, smoothstep(0.1, 0.9, vShade));
          col *= mix(1.0, 0.45, uDark);
          gl_FragColor = vec4(col, a);
          #include <colorspace_fragment>
          #ifdef USE_FOG
            float fogFactor = smoothstep(FOG_NEAR, FOG_FAR, length(vFogDelta)) * uFogMix;
            gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
          #endif
        }
      `,
    });
    this.mesh = new InstancedMesh(geo, this.material, count);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = opts.renderOrder;
  }

  set(i: number, x: number, y: number, z: number, scale: number, opacity: number, rot: number): void {
    _v.set(x, y, z);
    _s.setScalar(scale);
    _m.compose(_v, _q, _s);
    this.mesh.setMatrixAt(i, _m);
    this.opacity.setX(i, opacity);
    this.rot.setX(i, rot);
  }

  commit(): void {
    this.mesh.instanceMatrix.needsUpdate = true;
    this.opacity.needsUpdate = true;
    this.rot.needsUpdate = true;
  }
}

/** The white wall of fog/cloud that rings the lake. Can be blown outward. */
export class CloudWall {
  readonly set: CloudSet;
  private base: { a: number; r: number; y: number; s: number; o: number; rot: number; push: number }[] = [];
  private lastK = -1;

  constructor(tex: Texture) {
    const n = 170;
    this.set = new CloudSet(tex, n, { fogMix: 0.55, lit: '#f6f8fa', shade: '#c9d3dc', renderOrder: 20 });
    const rnd = mulberry32(77);
    for (let i = 0; i < n; i++) {
      const push = 0.7 + rnd() * 0.6;
      this.base.push({
        a: (i / n) * TAU + rnd() * 0.05,
        r: WORLD.lakeRadius + 5 + rnd() * 18,
        y: 1 + rnd() * rnd() * 22,
        s: 16 + rnd() * 18,
        o: 0.7 + rnd() * 0.3,
        rot: rnd() * TAU,
        push,
      });
      this.set.spin.setX(i, 0.01 * push);
    }
    this.set.spin.needsUpdate = true;
    this.layout(0, 0);
  }

  get mesh(): InstancedMesh {
    return this.set.mesh;
  }
  get material(): ShaderMaterial {
    return this.set.material;
  }

  /** k: 0 = closed ring around the lake, 1 = blown out past the outer wall. */
  layout(k: number, time: number): void {
    this.set.material.uniforms.uTime.value = time;
    if (Math.abs(k - this.lastK) < 1e-5) return;
    this.lastK = k;
    const e = k * k * (3 - 2 * k);
    for (let i = 0; i < this.base.length; i++) {
      const b = this.base[i];
      const r = b.r + e * (62 * b.push);
      const swirl = b.a + e * 0.35 * b.push;
      const y = b.y + e * 6 * b.push;
      const op = b.o * (1 - e * 0.55);
      this.set.set(i, Math.cos(swirl) * r, y, Math.sin(swirl) * r, b.s * (1 + e * 0.6), op, b.rot);
    }
    this.set.commit();
  }
}
