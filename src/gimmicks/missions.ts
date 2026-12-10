import { Vector3 } from 'three';
import { MISSIONS } from '../core/config';
import type { Ctx } from '../core/context';
import type { GameEvents } from '../core/events';
import { judgeMission } from '../core/gameLogic';

const _v = new Vector3();

/**
 * The jump missions (`MISSIONS`), offered one at a time in a fixed order.
 *
 * Judged on the `land` event, which fires exactly once per touchdown with the
 * rotation count the body really turned and the jump type fixed at take-off:
 * the Axel ('A') is the forward take-off, toe loop / Lutz are the backward ones.
 * A landing clears the current mission when the facing matches and the
 * rotations reach the asked number — and only ever one mission per jump.
 */
export class Missions {
  constructor(ctx: Ctx) {
    ctx.events.on('land', (e) => this.judge(ctx, e));
  }

  private judge(ctx: Ctx, e: GameEvents['land']): void {
    const pr = ctx.progress;
    const res = judgeMission(pr.mission, pr.awakened, e.type, e.rotations);
    if (res.status !== 'cleared') {
      if (res.status === 'locked' && e.rotations >= 4) {
        ctx.hud.toast(`${res.requiredRot}回転は、封印を解いて覚醒してから`);
      } else if (res.status === 'wrong_facing') {
        ctx.hud.toast(`踏み切りの向きが違う — いまのミッションは${res.requiredForward ? '前向き (アクセル)' : '後ろ向き (トーループ / ルッツ)'}`);
      } else if (res.status === 'under_rotated') {
        ctx.hud.toast(`あと ${res.missingRot} 回転 — ${e.rotations}回転だった (ミッションは${res.requiredRot}回転)`);
      }
      return;
    }

    const m = MISSIONS[res.missionIndex];
    pr.mission = res.nextMission;
    const total = MISSIONS.length;
    const last = res.isLast;
    const bonus = res.bonus;
    ctx.addResonance(bonus);
    ctx.hud.missionClear();
    ctx.hud.toast(last
      ? `ミッション ${total}/${total} 達成!  すべてのジャンプミッションをやり遂げた  (共鳴 +${bonus.toFixed(2)})`
      : `ミッション ${res.missionIndex + 1}/${total} 達成!  ${m.title}  →  次: ${MISSIONS[pr.mission].title}`);
    // milestone: hit-stop + shake + particles + sound
    ctx.hitstop(last ? 0.9 : 0.4);
    ctx.flash(last ? 0.35 : 0.12);
    _v.set(e.x, 0.5, e.z);
    ctx.sparkles.burst(_v, last ? 90 : 46, last ? 8 : 6, 4.5, 1.3, 0.17, 1, 0.86, 0.5, 2);
    ctx.sparkles.burst(_v, 20, 3, 6, 1.6, 0.12, 1, 0.97, 0.8, 0.6);
    const scale = [783.99, 987.77, 1174.66, 1567.98];
    for (let i = 0; i < scale.length; i++) ctx.audio.chime(scale[i] * (last ? 1.1225 : 1), 0.07, 1.4, i * 0.09);
    if (last) ctx.audio.chime(2093, 0.06, 2.2, 0.42);
  }
}
