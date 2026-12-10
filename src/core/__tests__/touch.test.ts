import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { clampStick, keyText, STICK_DEAD, stickToActions } from '../touchMath';

describe('virtual stick → actions', () => {
  it('rests at zero and ignores the dead zone', () => {
    expect(stickToActions(0, 0, 52)).toEqual({ steer: 0, push: 0, brake: 0 });
    expect(stickToActions(52 * STICK_DEAD * 0.9, -52 * STICK_DEAD * 0.9, 52)).toEqual({ steer: 0, push: 0, brake: 0 });
  });

  it('maps up to push, down to brake, sideways to steer', () => {
    expect(stickToActions(0, -52, 52)).toEqual({ steer: 0, push: 1, brake: 0 });
    expect(stickToActions(0, 52, 52)).toEqual({ steer: 0, push: 0, brake: 1 });
    expect(stickToActions(52, 0, 52).steer).toBe(1);
    expect(stickToActions(-52, 0, 52).steer).toBe(-1);
  });

  it('reaches full push and full steer on a diagonal', () => {
    const a = stickToActions(200, -200, 52); // thumb far outside the ring
    expect(a.steer).toBeGreaterThan(0.85);
    expect(a.push).toBeGreaterThan(0.85);
    expect(a.brake).toBe(0);
  });

  it('never leaves its ranges, never pushes and brakes at once, whatever comes in', () => {
    const wild = fc.oneof(fc.double({ min: -1e6, max: 1e6 }), fc.constant(Number.NaN), fc.constant(Number.POSITIVE_INFINITY), fc.constant(Number.NEGATIVE_INFINITY));
    fc.assert(fc.property(wild, wild, wild, (dx, dy, r) => {
      const a = stickToActions(dx, dy, r);
      expect(a.steer).toBeGreaterThanOrEqual(-1);
      expect(a.steer).toBeLessThanOrEqual(1);
      expect(a.push).toBeGreaterThanOrEqual(0);
      expect(a.push).toBeLessThanOrEqual(1);
      expect(a.brake).toBeGreaterThanOrEqual(0);
      expect(a.brake).toBeLessThanOrEqual(1);
      expect(a.push * a.brake).toBe(0);
    }));
  });

  it('keeps the knob inside the ring', () => {
    fc.assert(fc.property(fc.double({ min: -5000, max: 5000, noNaN: true }), fc.double({ min: -5000, max: 5000, noNaN: true }), (dx, dy) => {
      const [x, y] = clampStick(dx, dy, 52);
      expect(Math.hypot(x, y)).toBeLessThanOrEqual(52 + 1e-6);
    }));
    expect(clampStick(Number.NaN, 3, 52)).toEqual([0, 0]);
  });
});

describe('key names in texts follow the device', () => {
  const samples = [
    'W で漕ぎ出そう — M で凍湖のノートを開く',
    '迷いペンギンの体当たり!  Shift+左右 のエッジターンで寸前にかわそう',
    'かわした!  エッジターン (Shift+左右) 中にかわすと共鳴ボーナス',
    'もっと速く回れ — スピン (E) を長押しして風を強めろ',
    '凍った風車 — すぐそばで E 長押しの高速スピン、風で羽を回せ',
    '低い氷のアーチ — C 長押しのイナバウアーでくぐれ (共鳴ボーナス)',
    'S で後ろ滑り → 全速でエッジターンを少しためて Space',
    '光の刃に足をすくわれた!  迫ってきたら Space のジャンプで跳び越えよう',
    '氷のひび割れ — この上に2回転以上のジャンプで着氷して割れ (Space)',
    'いまなら5回転で踏み切れる — Space!',
    'いまなら6回転で踏み切れる — Space!',
    '追い風に乗ったまま、GOE ブーストが切れる前に、後ろ向き・チャージ MAX で Space',
    'セクスタプルの踏み切り!! — 着氷の瞬間に Space',
    '流れ星が落ちてくる — 光の輪の中で、輪が閉じる瞬間に Space で跳んでつかまえろ',
    '精霊鯨の息吹 — 光の中にいるうちに Space で高く跳べ',
  ];

  it('leaves keyboard text untouched', () => {
    for (const s of samples) expect(keyText(s, 'kb')).toBe(s);
  });

  it('names the on-screen buttons on touch — no keyboard key survives', () => {
    for (const s of samples) {
      const t = keyText(s, 'touch');
      expect(t).not.toMatch(/Space|Shift|[A-Z] 長押し|\(E\)|[WSM] で/);
    }
    expect(keyText('E 長押しで加速 — 風を起こす', 'touch')).toBe('「スピン」長押しで加速 — 風を起こす');
    expect(keyText('回転中… 着氷の瞬間に Space で GOE', 'touch')).toBe('回転中… 着氷の瞬間に「ジャンプ」で GOE');
    expect(keyText(samples[0], 'touch')).toContain('スティックを上へ倒して');
    expect(keyText('精霊鯨の息吹 — 光の中にいるうちに Space で高く跳べ', 'touch')).toBe('精霊鯨の息吹 — 光の中にいるうちに「ジャンプ」で高く跳べ');
  });

  it('names the gamepad buttons on a pad', () => {
    for (const s of samples) expect(keyText(s, 'pad')).not.toMatch(/Space|Shift|[EC] 長押し|[WS] で/);
    expect(keyText('光の刃は Space で跳び越えろ', 'pad')).toBe('光の刃は A ボタン で跳び越えろ');
  });

  it('leaves texts without key names alone, on every device', () => {
    for (const s of [
      '封印が解けた', '星のかけら 3 / 5 — 光が星のオーブへ走る', 'GOE ならず (よろけ)', '3A  トリプルアクセル',
      '星座の星 — 端の星から順に、線が消える前にブレードでつないで描け',
      '氷下の精霊鯨 — 速さを保ってなめらかに滑りつづけると、真下に寄ってきて歌う',
      'オーロラの道  312 m', '迷いペンギン座  3 / 5',
    ]) {
      expect(keyText(s, 'touch')).toBe(s);
      expect(keyText(s, 'pad')).toBe(s);
    }
  });
});
