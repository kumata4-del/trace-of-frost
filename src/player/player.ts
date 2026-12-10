import { Vector3 } from 'three';
import { JUMPS, type JumpType, PHYS, ROT_NAMES, WORLD } from '../core/config';
import type { Ctx } from '../core/context';
import type { Actions } from '../core/input';
import {
  type AirStepResult, applySkatingFriction, chargeLevel, type CollisionResult, computeTakeoff,
  countRotations as countRotationsPure, decideFacingTransition, type FrictionResult, isQuintReady, isSextReady,
  judgeLandingRotations, landScrubFactor, nextJumpType as nextJumpTypePure, resolveCollidersAndBoundary, stepAirMotion,
} from '../core/physics';
import { clamp, damp, dampAngle, lerp, TAU, wrapAngle } from '../core/utils';
import { defaultPose, SkaterModel } from './skater';

export type PlayerState = 'skate' | 'air' | 'spin' | 'stumble';

const TIER_COLORS: [number, number, number][] = [
  [0.9, 0.95, 1.0],
  [0.45, 0.85, 1.0],
  [1.0, 0.78, 0.32],
  [0.95, 0.5, 1.0],
];

const _v = new Vector3();

interface PendingLanding { n: number; type: JumpType; early: boolean }

export function jumpCode(n: number, type: JumpType): string {
  return `${n}${type}`;
}
export function jumpName(n: number, type: JumpType): string {
  return `${ROT_NAMES[n]}${JUMPS[type].name}`;
}

export class Player {
  readonly model = new SkaterModel();
  readonly pose = defaultPose();
  x: number = WORLD.start.x;
  z: number = WORLD.start.z;
  y = 0;
  vx = 0;
  vz = 0;
  vy = 0;
  /** travel/edge direction used by the physics */
  heading: number = WORLD.start.heading;
  visualYaw: number = WORLD.start.heading;
  state: PlayerState = 'skate';
  speed = 0;
  slip = 0;
  vf = 0;
  vr = 0;
  turnRate = 0;

  /** skating backward (body faces opposite to the travel direction) */
  backward = false;
  private faceOff = 0;
  private turnT = -1;
  private turnFrom = 0;

  drift = false;
  driftDir = 0;
  charge = 0;
  /** charge just released by letting go of the edge (grace window for jumping) */
  private chargeMem = 0;
  private chargeMemT = -10;
  /** travel direction when the hockey stop began (S → backward skating) */
  private brakeFace = 0;
  private spinQueued = false;
  boostT = 0;
  goeBoostT = 0;
  tailwind = 0;
  /** 0..1 — carried along an aurora lane (set every frame by AuroraLanes) */
  glide = 0;
  /** extra take-off speed on offer right now (the spirit whale's breath; set every frame by WhaleSong) */
  lift = 0;
  private wallHitT = -10;
  brake = 0;
  bauer = 0;
  pushing = 0;

  spinRate = 0;
  spinAngle = 0;

  jumpT = 0;
  jumpDur = 0;
  jumpRot = 0;
  jumpType: JumpType = 'A';
  jumpTurns = 0;
  jumpAngle = 0;
  /** completed rotations counted from the actual air angle */
  airRot = 0;
  private faceBase = 0;
  private lastJumpPress = -10;
  private pending: PendingLanding | null = null;
  private goeWait = 0;

  stumbleT = 0;
  wobbleT = 0;
  /** what is left of the slow-down after a landing without GOE */
  private scrubT = 0;
  lastEdgeTurn = -10;
  invuln = 0;

  private hasPrevBlade = false;
  private prevLx = 0;
  private prevLz = 0;
  private prevRx = 0;
  private prevRz = 0;
  private emitAcc = 0;
  private sparkAcc = 0;
  private windAcc = 0;
  private readonly _wind = { strength: 0, radius: 0 };
  private readonly _airRes: AirStepResult = { y: 0, vy: 0, jumpT: 0, jumpAngle: 0, airRot: 0, landed: false };
  private readonly _fricRes: FrictionResult = { vx: 0, vz: 0, vf: 0, vr: 0, speed: 0, slip: 0 };
  private readonly _colRes: CollisionResult = { x: 0, z: 0, vx: 0, vz: 0, colliderImpact: false, wallHitVn: 0, wallNx: 0, wallNz: 0 };

  get low(): boolean {
    return this.bauer > 0.6;
  }
  get grounded(): boolean {
    return this.state !== 'air';
  }
  get chargeTier(): number {
    return chargeLevel(this.charge);
  }
  /** Wind field produced while spinning (reuses internal object to avoid per-frame allocations). */
  get wind(): { strength: number; radius: number } {
    if (this.state !== 'spin') {
      this._wind.strength = 0;
      this._wind.radius = 0;
      return this._wind;
    }
    const s = clamp((this.spinRate - 5) / 24, 0, 1);
    this._wind.strength = s;
    this._wind.radius = 2.5 + 6.5 * s;
    return this._wind;
  }
  /** Which jump a takeoff right now would produce. */
  nextJumpType(t = -1): JumpType {
    return nextJumpTypePure(this.backward, this.drift, this.jumpCharge(t));
  }
  /** Charge usable by a jump: the live charge, or the one released < 0.3 s ago. */
  jumpCharge(t: number): number {
    return Math.max(this.charge, t >= 0 && t - this.chargeMemT < 0.3 ? this.chargeMem : 0);
  }
  quintReady(ctx: Ctx): boolean {
    return isQuintReady(ctx.progress.awakened, this.backward, this.jumpCharge(ctx.time), this.goeBoostT, this.tailwind);
  }
  sextReady(ctx: Ctx): boolean {
    return isSextReady(ctx.progress.awakened, this.backward, this.jumpCharge(ctx.time), this.goeBoostT, this.tailwind);
  }

  /**
   * Knocked off balance. `soft` is a glancing blow (the orb's light blades):
   * a small shove on top of what is left of the glide, and a shorter stumble.
   */
  knock(dx: number, dz: number, power: number, ctx: Ctx, reason: string, soft = false): void {
    if (this.invuln > 0) return;
    const l = Math.hypot(dx, dz) || 1;
    const keep = soft ? 0.4 : 0;
    this.vx = this.vx * keep + (dx / l) * power;
    this.vz = this.vz * keep + (dz / l) * power;
    if (this.state === 'air') {
      this.y = 0;
      this.vy = 0;
      this.faceOff = this.faceBase + this.jumpAngle;
      this.pending = null;
    }
    if (this.state === 'spin') this.heading = wrapAngle(this.heading + this.spinAngle);
    this.state = 'stumble';
    this.stumbleT = soft ? 0.4 : 0.75;
    this.drift = false;
    this.charge *= soft ? 0.6 : 0.3;
    this.invuln = soft ? 0.9 : 1.2;
    this.turnT = -1;
    ctx.audio.bump();
    ctx.shake(0.35);
    ctx.events.emit('hit', { x: this.x, z: this.z, reason });
    _v.set(this.x, 0.3, this.z);
    ctx.shavings.burst(_v, 18, 4, 3, 0.8, 0.12, 0.95, 0.97, 1);
  }

  update(dt: number, a: Actions, ctx: Ctx): void {
    const t = ctx.time;
    // a spin asked for mid-stumble or mid-air starts as soon as she is back on her edges
    if (a.spinPressed) this.spinQueued = true;
    if (!a.spin) this.spinQueued = false;
    this.invuln = Math.max(0, this.invuln - dt);
    this.boostT = Math.max(0, this.boostT - dt);
    this.goeBoostT = Math.max(0, this.goeBoostT - dt);
    this.wobbleT = Math.max(0, this.wobbleT - dt);
    const prevHeading = this.heading;
    if (this.state !== 'air') this.y = 0;

    let kPar = PHYS.kPar, kPerp = PHYS.kPerp, carve = PHYS.carve;
    let brakeTarget = 0;
    let bauerTarget = 0;
    let pushTarget = 0;
    let addVf = 0;
    let jumpPressed = a.jumpPressed;

    // GOE window after touchdown (late press)
    if (this.pending && this.state !== 'air') {
      this.goeWait -= dt;
      if (jumpPressed && !this.pending.early) {
        jumpPressed = false; // this press is the GOE input, not a new jump
        this.resolveLanding(ctx, true);
      } else if (this.goeWait <= 0) this.resolveLanding(ctx, false);
    }

    switch (this.state) {
      case 'stumble': {
        this.stumbleT -= dt;
        kPar = 1.3;
        kPerp = 2.5;
        carve = 0;
        if (this.stumbleT <= 0) this.state = 'skate';
        break;
      }
      case 'air': {
        kPar = PHYS.kAir;
        kPerp = PHYS.kAir;
        carve = 0;
        const air = stepAirMotion(this.y, this.vy, this.jumpT, this.jumpDur, this.jumpTurns, this.jumpType, dt, this._airRes);
        this.y = air.y;
        this.vy = air.vy;
        this.jumpT = air.jumpT;
        this.jumpAngle = air.jumpAngle;
        if (air.airRot !== this.airRot) {
          this.airRot = air.airRot;
          if (air.airRot > 0) {
            ctx.hud.trickLive(`${jumpCode(air.airRot, this.jumpType)}  ${jumpName(air.airRot, this.jumpType)}`, air.airRot >= 5 ? `${air.airRot}回転!! 着氷の瞬間に Space` : '回転中… 着氷の瞬間に Space で GOE');
            ctx.audio.chime(523.25 * Math.pow(1.122, air.airRot), 0.05, 0.5);
          }
        }
        if (jumpPressed) this.lastJumpPress = t;
        if (air.landed) this.touchdown(ctx);
        break;
      }
      case 'spin': {
        if (!a.spin) {
          this.heading = wrapAngle(this.heading + this.spinAngle);
          this.spinAngle = 0;
          this.state = 'skate';
          this.spinRate = 0;
        } else {
          this.spinRate = Math.min(this.spinRate + 9.5 * dt, 34);
          this.spinAngle += this.spinRate * dt;
          kPar = kPerp = PHYS.kSpin;
          carve = 0;
        }
        break;
      }
      case 'skate': {
        if (a.flipPressed && this.turnT < 0 && this.brake < 0.3) this.threeTurn(ctx);
        // W / ↑ always means "skate forward": turn round if we are rolling backward
        const fwdKey = a.push > 0.05;
        const backKey = a.brake > 0.3 && !fwdKey;
        if (backKey && !this.backward && this.turnT < 0 && this.brake < 0.05) {
          this.brakeFace = this.speed > 0.5 ? Math.atan2(this.vx, this.vz) : this.heading;
        }
        const facingAction = decideFacingTransition(this.backward, this.speed, this.turnT, a.push, a.brake);
        if (facingAction === 'faceSwapForward') this.faceSwap(false);
        else if (facingAction === 'threeTurnForward') this.threeTurn(ctx);
        else if (facingAction === 'faceSwapBackward') this.faceSwap(true, this.brakeFace);
        if (this.spinQueued && this.bauer < 0.4) {
          this.spinQueued = false;
          this.state = 'spin';
          this.spinRate = clamp(5 + this.speed * 1.1, 5, 18);
          this.spinAngle = 0;
          this.endDrift(ctx, false);
          ctx.hud.trick('スピン', 'E 長押しで加速 — 風を起こす');
          break;
        }
        if (jumpPressed) {
          this.takeoff(ctx, this.lift, 0.001);
          break;
        }
        bauerTarget = a.bauer ? 1 : 0;
        const wantsBrake = backKey && !this.backward && this.bauer < 0.5;
        if (wantsBrake && this.speed > 0.6) brakeTarget = 1;

        // drift / edge turn
        if (!this.drift && a.edge && Math.abs(a.steer) > 0.3 && this.speed > 3 && this.bauer < 0.3 && brakeTarget === 0) {
          this.drift = true;
          this.driftDir = Math.sign(a.steer);
        }
        if (this.drift && (!a.edge || this.speed < 2.2 || brakeTarget > 0 || bauerTarget > 0)) this.endDrift(ctx, true);

        // steering
        const spd01 = clamp(this.speed / 14, 0, 1);
        let turn: number;
        if (this.drift) {
          const st = clamp(a.steer * this.driftDir, -0.6, 1);
          turn = this.driftDir * (PHYS.driftTurnBase + PHYS.driftTurnRange * st);
          kPerp = PHYS.kPerpDrift;
          carve = PHYS.carveDrift;
          this.lastEdgeTurn = t;
          const mult = (this.backward ? PHYS.backwardCharge : 1) * (ctx.progress.level >= 2 ? 1.3 : 1);
          this.charge = Math.min(1, this.charge + (0.12 + clamp(Math.abs(this.vr) / 5, 0, 1) * 0.62) * mult * dt);
        } else {
          turn = a.steer * lerp(PHYS.turnSlow, PHYS.turnFast, spd01);
          if (a.edge && Math.abs(a.steer) > 0.3) {
            turn *= 1.45;
            this.lastEdgeTurn = t;
          }
          this.charge = Math.max(0, this.charge - 0.04 * dt);
        }
        if (this.bauer > 0.3) {
          turn *= lerp(1, 0.45, this.bauer);
          kPar = lerp(kPar, PHYS.kParBauer, this.bauer);
          kPerp = lerp(kPerp, PHYS.kPerpBauer, this.bauer);
        }
        if (this.brake > 0.05) {
          // hockey stop: rotate body perpendicular to travel; lateral grip skyrockets
          const velAng = Math.atan2(this.vx, this.vz);
          const c1 = velAng + Math.PI / 2, c2 = velAng - Math.PI / 2;
          const target = Math.abs(wrapAngle(c1 - this.heading)) < Math.abs(wrapAngle(c2 - this.heading)) ? c1 : c2;
          if (this.speed > 0.8) this.heading += wrapAngle(target - this.heading) * (1 - Math.exp(-16 * dt)) * this.brake;
          kPerp = lerp(kPerp, PHYS.kPerpBrake, this.brake);
          kPar = lerp(kPar, PHYS.kParBrake, this.brake);
          carve = lerp(carve, 0, this.brake);
          turn *= 1 - this.brake;
        }
        this.heading = wrapAngle(this.heading - turn * dt);

        // pushing: forward strokes (W) or backward crossovers (S while backward)
        const pushIn = fwdKey ? a.push : backKey && this.backward ? a.brake : 0;
        if (pushIn > 0.05 && this.brake < 0.3 && this.bauer < 0.4) {
          pushTarget = pushIn;
          if (this.vf < PHYS.maxPushSpeed) addVf += PHYS.pushAccel * pushIn * dt * (this.vf < 0 ? 2.4 : this.vf < 3 ? 1.4 : 1) * (this.backward ? 0.92 : 1);
        }
        if (this.boostT > 0) {
          kPar = Math.min(kPar, 0.06);
          addVf += 3.5 * dt;
        }
        // the awakened lake's tailwind: the tangent (-z, x) all over the lake — clockwise seen from above, the orb on her right
        if (this.tailwind > 0) {
          addVf += 1.8 * this.tailwind * dt;
          kPar = Math.min(kPar, lerp(kPar, 0.12, this.tailwind));
        }
        // an aurora lane under the blades: a little more than the tailwind it always comes with
        // (gliding straight, together they settle near 21 m/s, against 15 m/s for the wind alone)
        if (this.glide > 0) {
          addVf += 0.8 * this.glide * dt;
          kPar = Math.min(kPar, lerp(kPar, 0.12, this.glide));
        }
        break;
      }
    }

    this.brake = damp(this.brake, brakeTarget, 9, dt);
    this.bauer = damp(this.bauer, this.state === 'skate' ? bauerTarget : 0, 7, dt);
    this.pushing = damp(this.pushing, pushTarget, 5, dt);

    if (this.scrubT > 0) {
      const f = landScrubFactor(this.scrubT, dt);
      this.vx *= f;
      this.vz *= f;
      this.scrubT -= dt;
    }

    // ---- velocity decomposition along facing (f) and right (r) with energy-conserving carve & speed cap
    const fr = applySkatingFriction(this.vx, this.vz, this.heading, addVf, kPar, kPerp, carve, dt, PHYS.maxSpeed, this._fricRes);
    this.vx = fr.vx;
    this.vz = fr.vz;
    this.vf = fr.vf;
    this.vr = fr.vr;
    this.slip = fr.slip;
    this.speed = fr.speed;
    this.turnRate = wrapAngle(this.heading - prevHeading) / Math.max(dt, 1e-4);

    // ---- tailwind detection
    if (ctx.progress.awakened && this.speed > 4) {
      const r = Math.hypot(this.x, this.z) || 1;
      const wx = -this.z / r, wz = this.x / r;
      const align = (this.vx * wx + this.vz * wz) / this.speed;
      this.tailwind = damp(this.tailwind, align > 0.55 ? 1 : 0, 4, dt);
    } else this.tailwind = damp(this.tailwind, 0, 4, dt);

    // ---- integrate & collide
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.collide(ctx);

    // ---- three-turn animation (visual facing flips 180°)
    if (this.turnT >= 0) {
      this.turnT += dt / PHYS.threeTurnTime;
      const k = Math.min(1, this.turnT);
      const e = k * k * (3 - 2 * k);
      this.faceOff = this.turnFrom + Math.PI * e;
      if (this.turnT >= 1) {
        this.turnT = -1;
        this.faceOff = this.backward ? Math.PI : 0;
      }
    }

    // ---- visuals
    if (this.state === 'spin') this.visualYaw = this.heading + this.faceOff + this.spinAngle;
    else if (this.state === 'air') this.visualYaw = this.heading + this.faceBase + this.jumpAngle;
    else this.visualYaw = dampAngle(this.visualYaw, this.heading + this.faceOff, 16, dt);

    this.updatePose(dt, t);
    this.model.root.position.set(this.x, Math.max(this.y, 0), this.z);
    this.model.root.rotation.y = this.visualYaw;
    this.model.apply(this.pose);

    this.blades(dt, ctx);
  }

  private threeTurn(ctx: Ctx): void {
    this.turnT = 0;
    this.turnFrom = this.backward ? Math.PI : 0;
    this.backward = !this.backward;
    this.vx *= 0.97;
    this.vz *= 0.97;
    ctx.audio.threeTurn();
    if (this.trickHintT < ctx.time) {
      ctx.hud.trick(this.backward ? 'スリーターン → 後ろ向き' : 'スリーターン → 前向き', this.backward ? 'エッジチャージ 1.3倍' : '');
      this.trickHintT = ctx.time + 1.2;
    }
    _v.set(this.x, 0.08, this.z);
    ctx.shavings.burst(_v, 8, 2, 1.2, 0.5, 0.08, 0.95, 0.97, 1);
  }
  private trickHintT = 0;

  /**
   * Swap forward/backward without moving the body: the travel direction
   * flips to the other side of where she is facing (used at low speed).
   */
  private faceSwap(toBackward: boolean, facing?: number): void {
    const face = facing ?? this.heading + this.faceOff;
    this.backward = toBackward;
    this.faceOff = toBackward ? Math.PI : 0;
    this.heading = wrapAngle(face + this.faceOff);
    this.turnT = -1;
    this.brake = 0;
  }

  /** Completed rotations for an air angle (an Axel needs the extra half turn first). */
  countRotations(angle: number): number {
    return countRotationsPure(angle, this.jumpType);
  }

  /** Take off. startY > 0 when launched from a ramp. */
  takeoff(ctx: Ctx, extraVy: number, startY: number): void {
    const launch = computeTakeoff(
      this.speed, this.jumpCharge(ctx.time), this.backward, this.drift,
      ctx.progress.level, ctx.progress.awakened, this.goeBoostT, this.tailwind, extraVy, startY,
    );
    this.vy = launch.vy;
    this.jumpDur = launch.dur;
    this.jumpRot = launch.rot;
    this.jumpType = launch.type;
    this.jumpTurns = launch.turns;
    this.faceBase = this.backward ? Math.PI : 0;
    this.turnT = -1;
    this.charge = 0;
    this.drift = false;
    this.bauer = 0;
    this.state = 'air';
    this.jumpT = 0;
    this.jumpAngle = 0;
    this.airRot = 0;
    this.chargeMemT = -10;
    this.lastJumpPress = -10;
    this.y = startY;
    this.hasPrevBlade = false;
    ctx.audio.takeoff(launch.rot);
    ctx.hud.trick(JUMPS[launch.type].name, launch.rot >= 5 ? `${ROT_NAMES[launch.rot]}の踏み切り!! — 着氷の瞬間に Space` : '回転を数える… 着氷の瞬間に Space で GOE');
    _v.set(this.x, 0.1 + startY, this.z);
    ctx.shavings.burst(_v, 10, 2.5, 2, 0.6, 0.1, 0.95, 0.97, 1);
    if (launch.quint) ctx.sparkles.burst(_v, 40, 5, 4, 1, 0.16, 1, 0.9, 0.55, 1);
    if (launch.sext) {
      // six rotations leave the ice in a burst of aurora light
      ctx.sparkles.burst(_v, 46, 6, 5, 1.1, 0.16, 0.55, 1, 0.8, 1);
      ctx.sparkles.burst(_v, 30, 4, 7, 1.3, 0.14, 0.78, 0.6, 1, 1);
    }
  }

  private touchdown(ctx: Ctx): void {
    this.y = 0;
    this.vy = 0;
    this.state = 'skate';
    // the judged rotation count is exactly what the body turned in the air (clamped to catalog max)
    const n = judgeLandingRotations(this.jumpAngle, this.jumpType);
    this.jumpAngle = 0;
    this.jumpRot = n;
    // every landing ends on a back-outside edge
    this.backward = true;
    this.faceOff = Math.PI;
    this.visualYaw = this.heading + this.faceOff;
    const early = this.lastJumpPress > 0 && ctx.time - this.lastJumpPress > PHYS.goeWindow;
    this.pending = { n, type: this.jumpType, early };
    this.goeWait = PHYS.goeWindow;
    ctx.shake(0.12 + n * 0.08);
    _v.set(this.x, 0.08, this.z);
    ctx.shavings.burst(_v, 16 + n * 10, 3 + n, 2.5, 0.8, 0.12, 0.95, 0.97, 1);
    ctx.events.emit('land', { rotations: n, goe: false, type: this.jumpType, score: JUMPS[this.jumpType].base[n], x: this.x, z: this.z });
    if (n === 5) {
      ctx.slowmo(0.22, 0.9);
      ctx.flash(0.55);
      ctx.shake(0.8);
      ctx.audio.quintChord();
    } else if (n >= 6) {
      ctx.slowmo(0.18, 1.15);
      ctx.flash(0.7);
      ctx.shake(1);
      ctx.audio.sextChord();
    }
    if (ctx.time - this.lastJumpPress <= PHYS.goeWindow) this.resolveLanding(ctx, true);
    else if (early) this.resolveLanding(ctx, false);
  }

  private resolveLanding(ctx: Ctx, goe: boolean): void {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    const { n, type } = p;
    const base = JUMPS[type].base[n];
    const bonus = goe ? base * 0.3 + 0.2 * n : 0;
    const score = base + bonus;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    if (goe) {
      const add = 2 + n * 1.2;
      this.vx += fx * add;
      this.vz += fz * add;
      this.boostT = 0.5;
      this.goeBoostT = 1.8;
      ctx.hud.trick(`${jumpCode(n, type)}  ${jumpName(n, type)}`, `基礎点 ${base.toFixed(2)}  ＋ GOE ${bonus.toFixed(2)}  —  着氷ブースト!`, score);
      _v.set(this.x, 0.2, this.z);
      ctx.sparkles.burst(_v, 30 + n * 6, 5, 3, 1, 0.15, 1, 0.85, 0.5, 2);
    } else {
      // the speed it costs is taken little by little over the wobble (see landScrubFactor)
      this.wobbleT = PHYS.landScrubTime;
      this.scrubT = PHYS.landScrubTime;
      ctx.hud.trick(`${jumpCode(n, type)}  ${jumpName(n, type)}`, `基礎点 ${base.toFixed(2)}  —  ${p.early ? 'GOE 入力が早すぎた' : 'GOE ならず (よろけ)'}`, score);
    }
    ctx.audio.landing(n, goe);
    // a hop is not a trick: only 2 rotations and up carry the flow
    ctx.addResonance(score, n >= 2 ? 'jump' : undefined);
    const rec = ctx.progress.record;
    rec.jumps++;
    if (goe) rec.goes++;
    if (n === 5) rec.quints++;
    if (n >= 6) rec.sexts++;
    if (score > rec.bestScore) {
      rec.bestScore = score;
      rec.bestName = `${jumpCode(n, type)}${goe ? ' (GOE)' : ''}`;
    }
    ctx.progress.bestJump = Math.max(ctx.progress.bestJump, n);
  }

  private endDrift(ctx: Ctx, release: boolean): void {
    if (!this.drift) return;
    this.drift = false;
    if (!release) return;
    this.chargeMem = this.charge;
    this.chargeMemT = ctx.time;
    const tier = this.chargeTier;
    if (tier > 0) {
      const amount = [0, 4, 6.5, 9][tier];
      const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
      this.vx += fx * amount;
      this.vz += fz * amount;
      this.boostT = 0.3 + tier * 0.25;
      this.charge = 0;
      ctx.audio.boost(tier);
      ctx.hud.trick(['', 'エッジブースト', 'スーパーエッジ', 'ウルトラエッジ'][tier], tier >= 3 ? 'チャージ MAX' : `チャージ Lv.${tier}`);
      const c = TIER_COLORS[tier];
      _v.set(this.x, 0.2, this.z);
      ctx.sparkles.burst(_v, 24, 4, 2, 0.6, 0.14, c[0], c[1], c[2], 1);
    }
  }

  /** Give a speed kick along the travel direction (used by gimmick bonuses). */
  kick(amount: number): void {
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    this.vx += fx * amount;
    this.vz += fz * amount;
    this.boostT = Math.max(this.boostT, 0.5);
  }

  private collide(ctx: Ctx): void {
    const col = resolveCollidersAndBoundary(this.x, this.z, this.vx, this.vz, ctx.colliders, ctx.expanded, this._colRes);
    this.x = col.x;
    this.z = col.z;
    this.vx = col.vx;
    this.vz = col.vz;
    if (col.colliderImpact && this.state === 'skate') {
      ctx.audio.bump();
      ctx.shake(0.2);
    }
    if (col.wallHitVn > 3.5 && ctx.time - this.wallHitT > 0.35) {
      this.wallHitT = ctx.time;
      ctx.audio.bump();
      ctx.shake(Math.min(0.3, 0.08 + col.wallHitVn * 0.015));
      _v.set(this.x + col.wallNx * 0.4, 0.5, this.z + col.wallNz * 0.4);
      ctx.shavings.burst(_v, 10 + Math.round(col.wallHitVn), 2.5, 2.2, 0.6, 0.11, 0.95, 0.97, 1);
      if (ctx.expanded) ctx.sparkles.burst(_v, 8, 2.5, 2, 0.7, 0.12, 0.5, 1, 0.8, 1);
    }
  }

  private updatePose(dt: number, t: number): void {
    const p = this.pose;
    const sp = clamp(this.speed / 14, 0, 1);
    const drift = this.drift ? 1 : 0;
    const air = this.state === 'air';
    const spin = this.state === 'spin';
    const stumble = this.state === 'stumble' ? 1 : this.wobbleT > 0 ? 0.45 : 0;
    const spinF = spin ? clamp((this.spinRate - 5) / 22, 0, 1) : 0;
    const turning = this.turnT >= 0 ? Math.sin(Math.min(1, this.turnT) * Math.PI) : 0;
    const facing = Math.cos(this.faceOff); // roll direction flips when facing backward

    let hipH = 0.98 - 0.13 * drift - 0.17 * this.brake - 0.05 * this.pushing - 0.04 * sp - 0.08 * turning;
    let pitch = 0.2 + 0.18 * sp + 0.12 * drift - 0.3 * this.brake + 0.12 * this.pushing;
    let roll = clamp(-this.turnRate * this.speed * 0.03, -0.6, 0.6) * facing;
    if (this.brake > 0.05) roll = lerp(roll, -Math.sign(this.vr) * 0.4 * facing, this.brake);
    let armsOut = 0.3 + 0.45 * drift + 0.4 * this.brake + 0.15 * sp + 0.4 * turning;
    let armsTuck = 0;
    if (spin) {
      hipH = 1.0;
      pitch = 0.04;
      roll = 0;
      armsOut = lerp(0.95, 0.2, spinF);
      armsTuck = spinF;
    } else if (air) {
      hipH = 1.02;
      pitch = 0.05;
      roll = 0;
      armsTuck = 1;
      armsOut = 0;
    }
    p.hipH = damp(p.hipH, hipH, 12, dt);
    p.pitch = damp(p.pitch, pitch, 8, dt);
    p.roll = damp(p.roll, roll, 7, dt);
    p.armsOut = damp(p.armsOut, armsOut, 8, dt);
    p.armsTuck = damp(p.armsTuck, armsTuck, 12, dt);
    p.bauer = this.bauer;
    p.spinLeg = damp(p.spinLeg, spin ? 1 : 0, 10, dt);
    p.airTuck = damp(p.airTuck, air ? 1 : 0, 16, dt);
    p.stumble = damp(p.stumble, stumble, 10, dt);
    p.brake = this.brake;
    p.strideAmp = damp(p.strideAmp, this.state === 'skate' ? this.pushing : 0, 5, dt);
    p.stride += dt * (3.2 + this.speed * 0.25) * (this.pushing > 0.05 ? 1 : 0.3);
    p.wind = damp(p.wind, clamp(this.speed / 13, 0, 1) + (air ? 0.25 : 0), 4, dt);
    p.turn = damp(p.turn, this.turnRate * facing, 6, dt);
    p.spin = damp(p.spin, spinF, 5, dt);
    p.time = t;
  }

  /** Blade marks, ice shavings and edge sparks (zero-allocation). */
  private blades(dt: number, ctx: Ctx): void {
    if (this.state === 'air' || this.y > 0.05) {
      this.hasPrevBlade = false;
      return;
    }
    const yaw = this.visualYaw;
    const rx = -Math.cos(yaw), rz = Math.sin(yaw);
    const half = lerp(0.2, 0.36, this.bauer) + 0.08 * this.brake;
    const lx = this.x + rx * half, lz = this.z + rz * half;
    const rxp = this.x - rx * half, rzp = this.z - rz * half;
    const trail = ctx.ice.trail;
    const slip = this.state === 'spin' ? 1.5 : this.slip;
    if (this.hasPrevBlade) {
      const moved = Math.hypot(lx - this.prevLx, lz - this.prevLz);
      if (moved > 2.5) {
        this.prevLx = lx; this.prevLz = lz; this.prevRx = rxp; this.prevRz = rzp;
      } else if (moved > 0.11) {
        const w = clamp(1.2 + slip * 0.3, 1.2, 3.6);
        const alpha = clamp(0.28 + slip * 0.06, 0.28, 0.62);
        trail.segmentPair(this.prevLx, this.prevLz, lx, lz, this.prevRx, this.prevRz, rxp, rzp, w, alpha);
        if (this.brake > 0.2 && this.speed > 1) trail.scrape(this.x, this.z, 0.55, 0.1 * this.brake);
        this.prevLx = lx; this.prevLz = lz; this.prevRx = rxp; this.prevRz = rzp;
      }
    } else {
      this.hasPrevBlade = true;
      this.prevLx = lx; this.prevLz = lz; this.prevRx = rxp; this.prevRz = rzp;
    }

    // shavings
    const spinAmt = this.state === 'spin' ? this.spinRate * 0.05 : 0;
    const amt = Math.max(0, this.slip - 1.8) * 0.7 + this.brake * this.speed * 1.1 + spinAmt;
    this.emitAcc += amt * dt * 22;
    const sdirX = Math.sign(this.vr) * -Math.cos(this.heading), sdirZ = Math.sign(this.vr) * Math.sin(this.heading);
    let guard = 0;
    while (this.emitAcc >= 1 && guard++ < 12) {
      this.emitAcc -= 1;
      const left = Math.random() < 0.5;
      const bx = left ? lx : rxp, bz = left ? lz : rzp;
      const s = 1.5 + Math.random() * 3.5;
      let dx = sdirX * s + this.vx * 0.45 + (Math.random() - 0.5) * 1.5;
      let dz = sdirZ * s + this.vz * 0.45 + (Math.random() - 0.5) * 1.5;
      if (this.state === 'spin') {
        const a = Math.random() * TAU;
        dx = Math.cos(a) * s;
        dz = Math.sin(a) * s;
      }
      ctx.shavings.emit(bx, 0.05, bz, dx, 1.2 + Math.random() * 2.6, dz, 0.5 + Math.random() * 0.6,
        0.07 + Math.random() * 0.08, 0.93, 0.96, 1, 0.95, 9, 2.2);
    }
    this.emitAcc = Math.min(this.emitAcc, 3);

    // drift charge sparks
    if (this.drift) {
      this.sparkAcc += dt * (10 + this.charge * 30);
      const c = TIER_COLORS[this.chargeTier];
      while (this.sparkAcc >= 1) {
        this.sparkAcc -= 1;
        const left = Math.random() < 0.5;
        ctx.sparkles.emit(left ? lx : rxp, 0.06, left ? lz : rzp, (Math.random() - 0.5) * 2 - this.vx * 0.15, 0.8 + Math.random() * 1.8,
          (Math.random() - 0.5) * 2 - this.vz * 0.15, 0.25 + Math.random() * 0.25, 0.08 + this.chargeTier * 0.03,
          c[0], c[1], c[2], 1, 4, 1);
      }
    }

    // tailwind streaks of light
    if (this.tailwind > 0.3) {
      this.windAcc += dt * 26 * this.tailwind;
      while (this.windAcc >= 1) {
        this.windAcc -= 1;
        const a = Math.random() * TAU, r = 1 + Math.random() * 3;
        ctx.sparkles.emit(this.x + Math.cos(a) * r - this.vx * 0.2, 0.3 + Math.random() * 1.6, this.z + Math.sin(a) * r - this.vz * 0.2,
          this.vx * 1.4, 0, this.vz * 1.4, 0.35, 0.07, 0.6, 1, 0.8, 0.8, 0, 0.2);
      }
    }
  }
}
