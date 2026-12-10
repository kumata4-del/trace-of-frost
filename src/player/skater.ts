import {
  BoxGeometry, type BufferAttribute, type BufferGeometry, CapsuleGeometry, ConeGeometry, CylinderGeometry, DoubleSide, Group,
  LatheGeometry, Matrix4, Mesh, MeshToonMaterial, Object3D, Sphere, SphereGeometry, Sprite, TorusGeometry, Vector2, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp } from '../core/utils';
import { bake, makeGlow, PAL, toon } from '../render/materials';
import { getToonGradient, makeCoatTexture, makeKnitTexture, makeScarfTexture } from '../render/textures';

/** Pose parameters blended every frame by the controller. */
export interface Pose {
  hipH: number; // hip height
  pitch: number; // torso forward(+)/back(-)
  roll: number; // whole-body edge roll
  stride: number; // stroke phase (radians)
  strideAmp: number; // 0..1
  armsOut: number; // 0 down .. 1 horizontal
  armsTuck: number; // 0..1 pulled into chest (spin / air)
  bauer: number; // 0..1 Ina Bauer / hydroblade
  spinLeg: number; // 0..1 free leg raised (scratch spin)
  airTuck: number; // 0..1 legs crossed in air
  stumble: number; // 0..1
  brake: number; // 0..1
  wind: number; // 0..1 apparent wind (speed) for scarf / coat
  turn: number; // signed yaw rate, for scarf lag
  spin: number; // 0..1 spin speed, for coat flare
  time: number;
}

export function defaultPose(): Pose {
  return {
    hipH: 1.0, pitch: 0.2, roll: 0, stride: 0, strideAmp: 0, armsOut: 0.3, armsTuck: 0, bauer: 0,
    spinLeg: 0, airTuck: 0, stumble: 0, brake: 0, wind: 0, turn: 0, spin: 0, time: 0,
  };
}

const THIGH = 0.44, SHIN = 0.42, ANKLE = 0.15;
const SCARF_SEGS = 8;

interface Leg { hip: Group; knee: Group; ankle: Group }
interface Arm { shoulder: Group; elbow: Group }

function capsule(r: number, len: number, mat: MeshToonMaterial): Mesh {
  const g = new CapsuleGeometry(r, len, 3, 10);
  g.translate(0, -(len / 2 + r * 0.6), 0);
  return new Mesh(g, mat);
}

function mapped(tex: ReturnType<typeof makeCoatTexture>, double = false): MeshToonMaterial {
  const m = new MeshToonMaterial({ map: tex, gradientMap: getToonGradient() });
  if (double) m.side = DoubleSide;
  return m;
}

/** Build into a temporary group, merge by material, dispose temp geometries, move results into target. */
function baked(target: Object3D, build: (g: Group) => void): void {
  const tmp = new Group();
  build(tmp);
  const b = bake(tmp);
  tmp.traverse((o) => {
    if (o instanceof Mesh) o.geometry.dispose();
  });
  for (const c of [...b.children]) target.add(c);
}

/**
 * Many small rigid pieces drawn as one mesh. Each piece keeps its rest shape and is written into
 * the shared buffers wherever its bone has swung to. The scarf tails are sixteen links: as meshes of
 * their own they cost a draw call each in the main, the shadow and the reflection pass, every frame.
 */
class Linked {
  readonly mesh: Mesh;
  private rest: Float32Array;
  private restN: Float32Array;
  private bone: Uint8Array;
  private pos: BufferAttribute;
  private nrm: BufferAttribute;

  /** `pieces`: geometry in its bone's space + the index of that bone in `bones` (matrices in the mesh's own space). */
  constructor(pieces: { geo: BufferGeometry; bone: number }[], mat: MeshToonMaterial, private bones: Matrix4[], bounds: Sphere) {
    const geo = mergeGeometries(pieces.map((p) => p.geo), false)!;
    this.bone = new Uint8Array(geo.attributes.position.count);
    let at = 0;
    for (const p of pieces) {
      const n = p.geo.attributes.position.count;
      this.bone.fill(p.bone, at, at + n);
      at += n;
      p.geo.dispose();
    }
    this.pos = geo.attributes.position as BufferAttribute;
    this.nrm = geo.attributes.normal as BufferAttribute;
    this.rest = (this.pos.array as Float32Array).slice();
    this.restN = (this.nrm.array as Float32Array).slice();
    geo.boundingSphere = bounds; // the pieces move: cull by the room they can reach
    this.mesh = new Mesh(geo, mat);
  }

  update(): void {
    const p = this.pos.array as Float32Array, n = this.nrm.array as Float32Array, r = this.rest, rn = this.restN;
    for (let i = 0, k = 0; i < this.bone.length; i++, k += 3) {
      const e = this.bones[this.bone[i]].elements;
      const x = r[k], y = r[k + 1], z = r[k + 2];
      p[k] = e[0] * x + e[4] * y + e[8] * z + e[12];
      p[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
      p[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
      const a = rn[k], b = rn[k + 1], c = rn[k + 2]; // bones only turn and shift: no scale to undo
      n[k] = e[0] * a + e[4] * b + e[8] * c;
      n[k + 1] = e[1] * a + e[5] * b + e[9] * c;
      n[k + 2] = e[2] * a + e[6] * b + e[10] * c;
    }
    this.pos.needsUpdate = true;
    this.nrm.needsUpdate = true;
  }
}

/**
 * The heroine: plum-navy flared coat with a gold-embroidered hem, mustard scarf,
 * ivory cable-knit beret, dark tights, white figure skates with silver blades,
 * and a small brass lantern hanging at her hip.
 */
export class SkaterModel {
  readonly root = new Group();
  readonly lean = new Group();
  readonly hips = new Group();
  readonly torso = new Group();
  readonly head = new Group();
  readonly lanternGlow: Sprite;
  private skirt: Mesh;
  private legs: Leg[] = [];
  private arms: Arm[] = [];
  /** the scarf tails' bones (never in the scene: they only carry each link's swing) */
  private scarfTails: Object3D[][] = [];
  /** each link's matrix in the torso's space, chain after chain */
  private tailMats: Matrix4[] = [];
  private tailCloth: Linked;
  private tailFringe: Linked;

  constructor() {
    const coatTop = mapped(makeCoatTexture(false));
    const coatSkirt = mapped(makeCoatTexture(true), true);
    const coat = toon(PAL.coat);
    const gold = toon(PAL.gold, { emissive: '#3a2a10', emissiveIntensity: 0.5 });
    const skin = toon(PAL.skin);
    const tights = toon(PAL.tights);
    const boot = toon(PAL.boot);
    const heel = toon('#7a5232');
    const blade = toon(PAL.blade, { emissive: '#56606c', emissiveIntensity: 0.5 });
    const hairM = toon(PAL.hair);
    const knitTex = makeKnitTexture();
    knitTex.repeat.set(3, 1.4);
    const knit = mapped(knitTex);
    const scarfTex = makeScarfTexture();
    const scarf = mapped(scarfTex, true);
    const scarfFringe = toon(PAL.scarfDark);
    const white = toon('#ffffff');
    const ribTex = makeKnitTexture();
    ribTex.repeat.set(6, 0.4);
    const rib = mapped(ribTex);
    const cuffMat = mapped(makeCoatTexture(false), true);

    this.root.add(this.lean);
    this.lean.add(this.hips);
    this.hips.position.y = 1.0;

    // ---- legs + white figure skates (laced boots, brown heels, long silver blades)
    const lace = toon('#d8d0c2');
    for (const side of [1, -1]) {
      const hip = new Group();
      hip.position.set(0.085 * side, 0, 0);
      hip.add(capsule(0.07, THIGH - 0.1, tights));
      const knee = new Group();
      knee.position.y = -THIGH;
      hip.add(knee);
      knee.add(capsule(0.058, SHIN - 0.16, tights));
      const ankle = new Group();
      ankle.position.y = -SHIN;
      knee.add(ankle);
      baked(ankle, (g) => {
        const shaft = new Mesh(new CylinderGeometry(0.074, 0.07, 0.26, 12), boot);
        shaft.position.set(0, 0.05, -0.005);
        g.add(shaft);
        const cuffTop = new Mesh(new TorusGeometry(0.072, 0.012, 5, 12), boot);
        cuffTop.rotation.x = Math.PI / 2;
        cuffTop.position.y = 0.18;
        g.add(cuffTop);
        const foot = new Mesh(new CapsuleGeometry(0.062, 0.15, 4, 10), boot);
        foot.rotation.x = Math.PI / 2;
        foot.scale.set(1, 1, 0.85);
        foot.position.set(0, -0.075, 0.055);
        g.add(foot);
        // criss-cross laces up the front
        for (let k = 0; k < 5; k++) {
          for (const s of [1, -1]) {
            const l = new Mesh(new BoxGeometry(0.075, 0.009, 0.01), lace);
            l.position.set(0, -0.04 + k * 0.045, 0.072 + (k === 0 ? 0.02 : 0));
            l.rotation.set(-0.25, 0, s * 0.45);
            g.add(l);
          }
        }
        const bow = new Mesh(new TorusGeometry(0.018, 0.006, 4, 8), lace);
        bow.position.set(0.012, 0.17, 0.07);
        g.add(bow);
        const h = new Mesh(new BoxGeometry(0.075, 0.05, 0.075), heel);
        h.position.set(0, -0.125, -0.035);
        g.add(h);
        const sole = new Mesh(new BoxGeometry(0.09, 0.018, 0.25), heel);
        sole.position.set(0, -0.13, 0.055);
        g.add(sole);
        const bl = new Mesh(new BoxGeometry(0.014, 0.03, 0.38), blade);
        bl.position.set(0, -ANKLE + 0.008, 0.045);
        g.add(bl);
        const curl = new Mesh(new TorusGeometry(0.035, 0.007, 4, 10, Math.PI * 0.9), blade);
        curl.rotation.y = Math.PI / 2;
        curl.position.set(0, -ANKLE + 0.04, 0.225);
        g.add(curl);
        const pick = new Mesh(new ConeGeometry(0.014, 0.04, 4), blade);
        pick.rotation.x = Math.PI / 2 + 0.6;
        pick.position.set(0, -ANKLE + 0.02, 0.22);
        g.add(pick);
        for (const z of [-0.085, 0.17]) {
          const stanchion = new Mesh(new BoxGeometry(0.014, 0.04, 0.03), blade);
          stanchion.position.set(0, -0.135, z);
          g.add(stanchion);
        }
      });
      this.hips.add(hip);
      this.legs.push({ hip, knee, ankle });
    }

    // ---- A-line flared coat skirt with a fluted hem (on the hips so it moves with them)
    const skirtProfile = [
      [0.44, -0.4], [0.425, -0.37], [0.36, -0.27], [0.27, -0.15], [0.2, -0.05], [0.165, 0.03], [0.16, 0.07],
    ].map(([r, y]) => new Vector2(r, y));
    const skirtGeo = new LatheGeometry(skirtProfile, 40);
    {
      // godets: the lower skirt ripples in soft folds
      const pos = skirtGeo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const k = clamp((-y - 0.02) / 0.38, 0, 1);
        const a = Math.atan2(x, z);
        const f = 1 + Math.sin(a * 9) * 0.05 * k * k + Math.sin(a * 4 + 1) * 0.02 * k;
        pos.setXYZ(i, x * f, y - (Math.cos(a * 9) * 0.012 * k * k), z * f);
      }
      skirtGeo.computeVertexNormals();
    }
    this.skirt = new Mesh(skirtGeo, coatSkirt);
    this.hips.add(this.skirt);
    // pockets with gold-edged flaps
    baked(this.skirt, (g) => {
      for (const s of [1, -1]) {
        const flap = new Mesh(new BoxGeometry(0.12, 0.04, 0.02), coat);
        flap.position.set(0.17 * s, -0.12, 0.24);
        flap.rotation.set(-0.42, s * 0.62, 0);
        g.add(flap);
        const edge = new Mesh(new BoxGeometry(0.125, 0.01, 0.024), gold);
        edge.position.set(0.17 * s, -0.138, 0.245);
        edge.rotation.set(-0.42, s * 0.62, 0);
        g.add(edge);
      }
    });

    // ---- torso: fitted bodice with wide lapels and gold buttons
    this.hips.add(this.torso);
    const topProfile = [
      [0.165, 0.0], [0.155, 0.08], [0.16, 0.2], [0.18, 0.32], [0.185, 0.39], [0.15, 0.45], [0.08, 0.485], [0.001, 0.49],
    ].map(([r, y]) => new Vector2(r, y));
    baked(this.torso, (g) => {
      g.add(new Mesh(new LatheGeometry(topProfile, 20), coatTop));
      // broad notched lapels with gold piping
      for (const s of [1, -1]) {
        const lap = new Mesh(new BoxGeometry(0.1, 0.24, 0.022), coat);
        lap.position.set(0.07 * s, 0.33, 0.17);
        lap.rotation.set(-0.2, s * 0.12, s * 0.42);
        g.add(lap);
        const trim = new Mesh(new BoxGeometry(0.012, 0.25, 0.026), gold);
        trim.position.set(0.105 * s, 0.33, 0.172);
        trim.rotation.set(-0.2, s * 0.12, s * 0.42);
        g.add(trim);
        const notch = new Mesh(new BoxGeometry(0.07, 0.05, 0.024), coat);
        notch.position.set(0.12 * s, 0.43, 0.13);
        notch.rotation.set(-0.5, s * 0.5, s * -0.3);
        g.add(notch);
      }
      // gold buttons (double row hint)
      for (let i = 0; i < 2; i++) {
        const b = new Mesh(new SphereGeometry(0.021, 8, 6), gold);
        b.position.set(0.045, 0.2 - i * 0.1, 0.168);
        g.add(b);
      }
      // white blouse at the neck
      const blouse = new Mesh(new SphereGeometry(0.075, 8, 6), white);
      blouse.scale.set(1, 0.7, 0.55);
      blouse.position.set(0, 0.41, 0.1);
      g.add(blouse);
      // back yoke seam
      const yoke = new Mesh(new TorusGeometry(0.17, 0.006, 4, 16, Math.PI * 0.8), gold);
      yoke.rotation.set(Math.PI / 2 + 0.25, 0, Math.PI * 1.1);
      yoke.position.set(0, 0.34, -0.02);
      g.add(yoke);
    });

    // scarf: thick wrap + knot (static), two long fringed tails (dynamic)
    baked(this.torso, (g) => {
      const wrap = new Mesh(new TorusGeometry(0.115, 0.058, 8, 18), scarf);
      wrap.rotation.x = Math.PI / 2 - 0.12;
      wrap.position.y = 0.5;
      g.add(wrap);
      const wrap2 = new Mesh(new TorusGeometry(0.12, 0.045, 8, 18), scarf);
      wrap2.rotation.set(Math.PI / 2 + 0.2, 0.15, 0);
      wrap2.position.y = 0.46;
      g.add(wrap2);
      const knot = new Mesh(new SphereGeometry(0.062, 8, 6), scarf);
      knot.scale.set(1.1, 0.9, 0.8);
      knot.position.set(0.07, 0.44, 0.1);
      g.add(knot);
    });
    // every link of both tails is a box on a bone; the boxes are drawn as one mesh, the fringes as another
    const cloth: { geo: BufferGeometry; bone: number }[] = [];
    const fringe: { geo: BufferGeometry; bone: number }[] = [];
    const place = new Object3D();
    for (const [sx, sz, len, wid] of [[0.1, -0.05, 1.15, 0.12], [0.06, -0.09, 0.92, 0.11]] as const) {
      const chain: Object3D[] = [];
      for (let i = 0; i < SCARF_SEGS; i++) {
        const seg = new Object3D();
        if (i === 0) seg.position.set(sx, 0.45, sz);
        else seg.position.y = -0.09 * len;
        const bone = this.tailMats.length;
        this.tailMats.push(new Matrix4());
        const geo = new BoxGeometry(wid, 0.095 * len, 0.018);
        geo.translate(0, -0.045 * len, 0);
        cloth.push({ geo, bone });
        if (i === SCARF_SEGS - 1) {
          for (let k = 0; k < 6; k++) {
            const fr = new BoxGeometry(0.008, 0.07, 0.008);
            place.position.set(-wid / 2 + 0.01 + k * ((wid - 0.02) / 5), -0.09 * len - 0.035, 0);
            place.rotation.z = (k - 2.5) * 0.06;
            place.updateMatrix();
            fr.applyMatrix4(place.matrix);
            fringe.push({ geo: fr, bone });
          }
        }
        chain.push(seg);
      }
      this.scarfTails.push(chain);
    }
    // the tails hang from the collar and are 0.9 m long at most, whichever way they fly
    const reach = new Sphere(new Vector3(0.08, 0.45, -0.07), 1.1);
    this.tailCloth = new Linked(cloth, scarf, this.tailMats, reach);
    this.tailFringe = new Linked(fringe, scarfFringe, this.tailMats, reach);
    this.torso.add(this.tailCloth.mesh, this.tailFringe.mesh);

    // small brass lantern at the hip (light for the dark grove)
    const lanternRig = new Group();
    lanternRig.position.set(0.25, -0.02, 0.06);
    const brass = toon(PAL.brass, { emissive: '#3a2a10', emissiveIntensity: 0.4 });
    baked(lanternRig, (g) => {
      const frame = new Mesh(new BoxGeometry(0.08, 0.016, 0.08), brass);
      frame.position.y = -0.14;
      g.add(frame);
      const cap = new Mesh(new ConeGeometry(0.06, 0.05, 4), brass);
      cap.position.y = -0.035;
      cap.rotation.y = Math.PI / 4;
      g.add(cap);
      const ring = new Mesh(new TorusGeometry(0.02, 0.005, 4, 8), brass);
      ring.position.y = 0.0;
      g.add(ring);
    });
    const lanternCore = new Mesh(new BoxGeometry(0.06, 0.08, 0.06), toon('#ffd690', { emissive: '#ffae45', emissiveIntensity: 1.6 }));
    lanternCore.position.y = -0.09;
    lanternRig.add(lanternCore);
    this.lanternGlow = makeGlow('#ffb260', 0.8, 0.85);
    this.lanternGlow.position.y = -0.09;
    lanternRig.add(this.lanternGlow);
    this.torso.add(lanternRig);

    // ---- arms (coat sleeves, wide gold-embroidered turn-back cuffs, bare hands)
    for (const side of [1, -1]) {
      const shoulder = new Group();
      shoulder.position.set(0.19 * side, 0.39, 0);
      baked(shoulder, (g) => {
        const pad = new Mesh(new SphereGeometry(0.07, 10, 8), coat);
        pad.position.y = -0.01;
        g.add(pad);
        g.add(capsule(0.058, 0.18, coat));
      });
      const elbow = new Group();
      elbow.position.y = -0.27;
      shoulder.add(elbow);
      baked(elbow, (g) => {
        g.add(capsule(0.055, 0.12, coat));
        const cuff = new Mesh(new CylinderGeometry(0.084, 0.072, 0.09, 12, 1, true), cuffMat);
        cuff.position.y = -0.19;
        g.add(cuff);
        for (const y of [-0.15, -0.235]) {
          const trim = new Mesh(new TorusGeometry(y > -0.2 ? 0.081 : 0.084, 0.008, 4, 14), gold);
          trim.rotation.x = Math.PI / 2;
          trim.position.y = y;
          g.add(trim);
        }
        const hand = new Mesh(new SphereGeometry(0.048, 8, 6), skin);
        hand.scale.set(0.8, 1.2, 0.55);
        hand.position.y = -0.29;
        g.add(hand);
        const thumb = new Mesh(new SphereGeometry(0.018, 5, 4), skin);
        thumb.position.set(0, -0.28, 0.035);
        g.add(thumb);
      });
      this.torso.add(shoulder);
      this.arms.push({ shoulder, elbow });
    }

    // ---- head: friendly face, wavy brown bob, big ivory cable-knit beret
    this.head.position.y = 0.5;
    this.torso.add(this.head);
    baked(this.head, (g) => {
      const face = new Mesh(new SphereGeometry(0.15, 16, 12), skin);
      face.scale.set(1, 0.98, 0.96);
      face.position.y = 0.14;
      g.add(face);
      for (const s of [1, -1]) {
        const eye = new Mesh(new SphereGeometry(0.026, 8, 6), toon('#3b2418'));
        eye.scale.set(0.85, 1.2, 0.5);
        eye.position.set(0.055 * s, 0.15, 0.134);
        g.add(eye);
        const hl = new Mesh(new SphereGeometry(0.008, 4, 3), white);
        hl.position.set(0.05 * s + 0.007, 0.164, 0.146);
        g.add(hl);
        const brow = new Mesh(new BoxGeometry(0.04, 0.008, 0.01), toon('#5a3420'));
        brow.position.set(0.057 * s, 0.195, 0.137);
        brow.rotation.z = s * -0.18;
        g.add(brow);
        const cheek = new Mesh(new SphereGeometry(0.03, 6, 4), toon('#ee9a8a'));
        cheek.scale.set(1, 0.6, 0.35);
        cheek.position.set(0.088 * s, 0.105, 0.115);
        g.add(cheek);
        // side locks of the wavy bob
        for (let k = 0; k < 2; k++) {
          const lock = new Mesh(new SphereGeometry(0.065, 8, 6), hairM);
          lock.scale.set(0.55, 1.1, 0.85);
          lock.position.set((0.13 + k * 0.02) * s, 0.09 - k * 0.04, -0.01 - k * 0.06);
          lock.rotation.z = s * (0.25 + k * 0.2);
          g.add(lock);
        }
        const flick = new Mesh(new ConeGeometry(0.035, 0.1, 5), hairM);
        flick.position.set(0.155 * s, 0.0, 0.0);
        flick.rotation.z = s * 2.5;
        g.add(flick);
      }
      const nose = new Mesh(new SphereGeometry(0.017, 6, 4), toon('#eeb898'));
      nose.position.set(0, 0.125, 0.15);
      g.add(nose);
      const smile = new Mesh(new TorusGeometry(0.032, 0.008, 4, 10, Math.PI), toon('#9c3b33'));
      smile.rotation.z = Math.PI;
      smile.position.set(0, 0.083, 0.137);
      g.add(smile);
      const hair = new Mesh(new SphereGeometry(0.163, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), hairM);
      hair.position.y = 0.15;
      hair.rotation.x = -0.42;
      g.add(hair);
      const back = new Mesh(new SphereGeometry(0.155, 12, 8), hairM);
      back.scale.set(1.1, 0.95, 0.92);
      back.position.set(0, 0.09, -0.055);
      g.add(back);
      for (let i = 0; i < 5; i++) {
        const curl = new Mesh(new SphereGeometry(0.05, 6, 5), hairM);
        const a = -0.9 + i * 0.45;
        curl.position.set(Math.sin(a) * 0.13, -0.0 - Math.abs(a) * 0.02, -0.08 + Math.cos(a) * -0.05);
        g.add(curl);
      }
      for (let i = 0; i < 4; i++) {
        const bang = new Mesh(new SphereGeometry(0.046, 6, 5), hairM);
        bang.scale.set(1.1, 0.7, 0.6);
        bang.position.set(-0.075 + i * 0.05, 0.23, 0.105);
        bang.rotation.z = (i - 1.5) * 0.3;
        g.add(bang);
      }
      // beret: big puffy cable-knit crown slouched back + ribbed band
      const crown = new Mesh(new SphereGeometry(0.235, 20, 12), knit);
      crown.scale.set(1.08, 0.6, 1.04);
      crown.position.set(0, 0.315, -0.06);
      crown.rotation.set(-0.3, 0, 0.06);
      g.add(crown);
      const band = new Mesh(new TorusGeometry(0.152, 0.034, 8, 22), rib);
      band.rotation.x = Math.PI / 2 - 0.3;
      band.position.set(0, 0.255, -0.005);
      g.add(band);
      const nub = new Mesh(new SphereGeometry(0.03, 6, 5), knit);
      nub.position.set(0, 0.45, -0.1);
      g.add(nub);
    });
  }

  /** Apply pose. Legs use 2-bone IK to keep blades on the ice. */
  apply(p: Pose): void {
    const t = p.time;
    this.lean.rotation.z = p.roll + Math.sin(t * 23) * 0.12 * p.stumble;
    this.lean.rotation.x = Math.sin(t * 17) * 0.1 * p.stumble;

    const bauer = p.bauer;
    const hipH = lerp(p.hipH, 0.66, bauer);
    this.hips.position.y = hipH;
    this.hips.position.z = -0.12 * bauer;
    this.torso.rotation.x = lerp(p.pitch, -1.05, bauer) + Math.sin(t * 9) * 0.1 * p.stumble;
    this.torso.rotation.z = -p.roll * 0.3;
    this.head.rotation.x = lerp(0, -0.45, bauer) + 0.1 * p.brake;

    // coat skirt: flares in spins, trails in the wind
    const flare = 1 + p.spin * 0.55 + p.airTuck * 0.12;
    this.skirt.scale.set(flare, 1 - p.spin * 0.22, flare);
    this.skirt.rotation.x = -0.12 * p.wind - this.torso.rotation.x * 0.15 + Math.sin(t * 7) * 0.02 * p.wind;

    // scarf tails: wind lift + flutter, lag in turns, flung outward in spins
    const lift = clamp(0.4 + p.wind * 1.05 + p.spin * 0.6 + p.airTuck * 0.5, 0, 1.45);
    const freq = 5 + p.wind * 12;
    const amp = 0.06 + 0.3 * p.wind + 0.3 * p.spin;
    const turnLag = clamp(-p.turn * 0.12, -0.6, 0.6);
    for (let ci = 0; ci < this.scarfTails.length; ci++) {
      const chain = this.scarfTails[ci];
      const side = (ci ? 0.32 : 0.62) * (1 - p.wind * 0.45);
      const spinOut = p.spin * 0.7 * (ci ? -1 : 1);
      for (let i = 0; i < chain.length; i++) {
        const seg = chain[i];
        const k = i / SCARF_SEGS;
        const flutter = Math.sin(t * freq - i * 0.9 + ci * 1.7) * amp * (0.4 + k);
        seg.rotation.x = (i === 0 ? lift : 0.04 * lift) + flutter;
        seg.rotation.z = (i === 0 ? side + turnLag + spinOut : 0.03) + flutter * 0.5;
        seg.rotation.y = flutter * 0.3;
        // each link hangs off the one before it
        seg.updateMatrix();
        const m = this.tailMats[ci * SCARF_SEGS + i];
        if (i === 0) m.copy(seg.matrix);
        else m.multiplyMatrices(this.tailMats[ci * SCARF_SEGS + i - 1], seg.matrix);
      }
    }
    this.tailCloth.update();
    this.tailFringe.update();

    // ---- legs
    const reach = clamp(hipH - ANKLE, 0.3, THIGH + SHIN - 0.002);
    const cosA = (THIGH * THIGH + reach * reach - SHIN * SHIN) / (2 * THIGH * reach);
    const cosK = (THIGH * THIGH + SHIN * SHIN - reach * reach) / (2 * THIGH * SHIN);
    const hipA = Math.acos(clamp(cosA, -1, 1));
    const kneeA = Math.PI - Math.acos(clamp(cosK, -1, 1));
    for (let i = 0; i < 2; i++) {
      const L = this.legs[i];
      const s = i === 0 ? 1 : -1; // left = +x
      const push = Math.max(0, Math.sin(p.stride) * s) * p.strideAmp;
      let hx = -hipA + push * 0.35;
      let kx = kneeA - push * 0.3;
      let hz = s * (0.05 + push * 0.5);
      if (i === 1) {
        hx = lerp(hx, -0.55, p.spinLeg);
        kx = lerp(kx, 1.5, p.spinLeg);
        hz = lerp(hz, 0.25, p.spinLeg);
      }
      hx = lerp(hx, -0.08, p.airTuck);
      kx = lerp(kx, 0.12, p.airTuck);
      hz = lerp(hz, -s * 0.07, p.airTuck);
      if (i === 0) {
        hx = lerp(hx, -1.05, bauer);
        kx = lerp(kx, 1.35, bauer);
      } else {
        hx = lerp(hx, 0.55, bauer);
        kx = lerp(kx, 0.25, bauer);
      }
      hz = lerp(hz, s * 0.32, bauer);
      hz += s * 0.12 * p.brake;
      L.hip.rotation.set(hx, 0, hz);
      L.knee.rotation.x = kx;
      L.ankle.rotation.x = -(hx + kx) * (1 - bauer * 0.4);
      L.ankle.rotation.z = -hz;
    }

    // ---- arms
    for (let i = 0; i < 2; i++) {
      const A = this.arms[i];
      const s = i === 0 ? 1 : -1;
      const swing = Math.sin(p.stride + (i ? Math.PI : 0)) * 0.35 * p.strideAmp;
      let out = lerp(0.25, 1.35, p.armsOut);
      let fwd = swing - 0.1;
      let elbow = -0.35;
      out = lerp(out, 0.35, p.armsTuck);
      fwd = lerp(fwd, -1.2, p.armsTuck);
      elbow = lerp(elbow, -1.9, p.armsTuck);
      out = lerp(out, 1.45, bauer);
      fwd = lerp(fwd, 0.5, bauer);
      elbow = lerp(elbow, -0.1, bauer);
      out += p.stumble * (0.8 + Math.sin(t * 25 + i * 2) * 0.6);
      fwd += p.stumble * Math.sin(t * 19 + i) * 0.8;
      A.shoulder.rotation.set(fwd, 0, s * out);
      A.elbow.rotation.set(elbow, 0, 0);
    }
  }
}
