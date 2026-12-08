import { Vector3 } from 'three';
import { MISSIONS } from '../core/config';
import type { Ctx } from '../core/context';
import type { GameEvents } from '../core/events';

const _v = new Vector3();

/**
 * Five jump missions, offered one at a time in a fixed order.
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
    const m = MISSIONS[pr.mission];
    if (!m) return;
    const forward = e.type === 'A';
    const facingOk = forward === m.forward;
    const locked = !!m.awakened && !pr.awakened;
    if (!facingOk || e.rotations < m.rot || locked) {
      // a near miss says why, so a good jump never fails silently
      if (locked) {
        if (e.rotations >= 4) ctx.hud.toast('5回転クイントは、封印を解いて覚醒してから');
      } else if (!facingOk && e.rotations >= m.rot) {
        ctx.hud.toast(`踏み切りの向きが違う — いまのミッションは${m.forward ? '前向き (アクセル)' : '後ろ向き (トーループ / ルッツ)'}`);
      } else if (facingOk && e.rotations >= 2) {
        ctx.hud.toast(`あと ${m.rot - e.rotations} 回転 — ${e.rotations}回転だった (ミッションは${m.rot}回転)`);
      }
      return;
    }

    const index = pr.mission;
    pr.mission++;
    const total = MISSIONS.length;
    const last = pr.mission >= total;
    const bonus = last ? 3 : 1;
    ctx.addResonance(bonus);
    ctx.hud.missionClear();
    ctx.hud.toast(last
      ? `ミッション ${total}/${total} 達成!  すべてのジャンプミッションをやり遂げた  (共鳴 +${bonus.toFixed(2)})`
      : `ミッション ${index + 1}/${total} 達成!  ${m.title}  →  次: ${MISSIONS[pr.mission].title}`);
    // milestone: hit-stop + shake + particles + sound
    ctx.hitstop(last ? 0.9 : 0.4);
    ctx.flash(last ? 0.35 : 0.12);
    _v.set(e.x, 0.5, e.z);
    ctx.sparkles.burst(_v, last ? 90 : 46, last ? 8 : 6, 4.5, 1.3, 0.17, 1, 0.86, 0.5, 2);
    ctx.sparkles.burst(_v, 20, 3, 6, 1.6, 0.12, 1, 0.97, 0.8, 0.6);
    const scale = [783.99, 987.77, 1174.66, 1567.98];
    scale.forEach((f, i) => ctx.audio.chime(f * (last ? 1.1225 : 1), 0.07, 1.4, i * 0.09));
    if (last) ctx.audio.chime(2093, 0.06, 2.2, 0.42);
    ctx.events.emit('mission', { index });
    ctx.events.emit('progress', undefined);
  }
}
