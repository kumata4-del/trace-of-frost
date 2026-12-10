import { GOALS, MISSIONS, RESONANCE } from '../core/config';
import type { Progress } from '../core/context';
import type { Device } from '../core/input';
import { keyText } from '../core/touchMath';

const KB_GUIDE: [string, string][] = [
  ['W / ↑', '前へ滑る'],
  ['A D / ← →', '曲がる'],
  ['S / ↓', '止まる → 後ろ滑り'],
  ['Shift + 左右', 'エッジターン'],
  ['F / 右クリック', '前後反転 (スリーターン)'],
  ['Space', 'ジャンプ / 着氷で GOE'],
  ['E 長押し', 'スピン'],
  ['C 長押し', 'イナバウアー (アーチ)'],
  ['M', 'ノート'],
  ['H', 'ガイド表示'],
];
const PAD_GUIDE: [string, string][] = [
  ['左スティック', '曲がる'],
  ['RT / ↑', '前へ滑る'],
  ['LT / ↓', '止まる → 後ろ滑り'],
  ['LB・RB + 左右', 'エッジターン'],
  ['Y', '前後反転'],
  ['A', 'ジャンプ / GOE'],
  ['X 長押し', 'スピン'],
  ['B 長押し', 'イナバウアー'],
  ['Back / Start', 'ノート'],
];

/** Seal progress pips: one star per shard, one windmill per mill. */
const STAR_SVG = '<svg viewBox="0 0 24 24"><path d="M12 2.6 L14.7 9 L21.6 9.6 L16.3 14.1 L18 20.9 L12 17.2 L6 20.9 L7.7 14.1 L2.4 9.6 L9.3 9 Z"/></svg>';
const MILL_SVG = '<svg viewBox="0 0 24 24"><path d="M12 11 L5 4 M12 11 L19 4 M12 11 L5 18 M12 11 L19 18"/><path d="M9.5 21 L10.5 12 L13.5 12 L14.5 21 Z"/></svg>';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  parent?.appendChild(e);
  return e;
}

export interface HudState {
  /** a five-rotation take-off is possible right now (lights up the quint mission) */
  quintReady: boolean;
  device: Device;
  progress: Progress;
}

export class Hud {
  onMute: (() => void) | null = null;
  onBook: (() => void) | null = null;
  private trickEl: HTMLElement;
  private trickTitle: HTMLElement;
  private trickSub: HTMLElement;
  private trickScore: HTMLElement;
  private toastEl: HTMLElement;
  private hintEl: HTMLElement;
  private meterEl: HTMLElement;
  private meterFill: HTMLElement;
  private meterLabel: HTMLElement;
  private missionEl: HTMLElement;
  private missionNum: HTMLElement;
  private missionTitle: HTMLElement;
  private missionCodes: HTMLElement;
  private missionHow: HTMLElement;
  private missionKey = '';
  /** > 0 while the "cleared" stamp of the previous mission is still on screen */
  private missionHold = 0;
  private scoreEl: HTMLElement;
  private scoreNum: HTMLElement;
  private scoreBar: HTMLElement;
  private starEls: HTMLElement[] = [];
  private millEls: HTMLElement[] = [];
  private starNum!: HTMLElement;
  private millNum!: HTMLElement;
  private orbEl: HTMLElement;
  private guideEl: HTMLElement;
  private muteBtn: HTMLButtonElement;
  private fpsEl: HTMLElement;
  private guideDevice: Device | null = null;
  private lastGuideVisible = true;
  private trickT = 0;
  private trickShown = false;
  private toastT = 0;
  private toastShown = false;
  private hintText = '';
  private hintT = 0;
  private hintShown = false;
  private meterT = 0;
  private meterShown = false;
  private shownScore = 0;
  private lastScoreText = '0.00';
  private lastBarWidth = -1;
  private key = '';
  guideVisible = true;
  /** the device in use: key names inside texts are rewritten for it (see keyText) */
  device: Device = 'kb';

  constructor(root: HTMLElement) {
    const title = el('div', 'hud-title', root);
    title.innerHTML = '<div class="t1">Trace of Frost</div><div class="t2">霜の軌跡 — 星降りの凍湖・リブラ湖</div>';

    const tr = el('div', 'hud-tr', root);
    const btns = el('div', 'hud-btns', tr);
    const book = el('button', 'hud-btn', btns, '<span class="ico">✎</span> ノート <kbd>M</kbd>');
    book.addEventListener('click', () => this.onBook?.());
    this.muteBtn = el('button', 'hud-btn', btns, '');
    this.muteBtn.addEventListener('click', () => this.onMute?.());
    this.setMuted(false);
    // phones: a full-screen toggle (shown only on touch, where the API exists)
    const root0 = document.documentElement;
    if (document.fullscreenEnabled && typeof root0.requestFullscreen === 'function') {
      const fs = el('button', 'hud-btn hud-fs', btns, '<span class="ico">⛶</span> 全画面');
      fs.addEventListener('click', () => {
        if (document.fullscreenElement) void document.exitFullscreen();
        else {
          void root0.requestFullscreen({ navigationUI: 'hide' }).then(() => {
            const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
            void o.lock?.('landscape').catch(() => {});
          }).catch(() => {});
        }
      });
      document.addEventListener('fullscreenchange', () => fs.classList.toggle('off', !!document.fullscreenElement));
    }

    const seal = el('div', 'hud-seal', tr);
    this.scoreEl = el('div', 'res', seal);
    el('span', 'rl', this.scoreEl, '共鳴');
    this.scoreNum = el('span', 'rn', this.scoreEl, '0.00');
    const bar = el('div', 'rb', seal);
    this.scoreBar = el('div', 'rf', bar);
    for (const k of [RESONANCE.melody, RESONANCE.vivid]) {
      const n = el('div', 'notch', bar);
      n.style.left = `${(k / RESONANCE.goal) * 100}%`;
    }
    const row = (cls: string, label: string, svg: string, n: number, into: HTMLElement[]): HTMLElement => {
      const r = el('div', `goal ${cls}`, seal);
      el('span', 'gl', r, label);
      const pips = el('div', 'pips', r);
      for (let i = 0; i < n; i++) into.push(el('div', 'pip', pips, svg));
      return el('span', 'gn', r, `0/${n}`);
    };
    this.starNum = row('stars', '星のかけら', STAR_SVG, GOALS.stars, this.starEls);
    this.millNum = row('mills', '風車', MILL_SVG, GOALS.windmills, this.millEls);
    this.orbEl = el('div', 'orb', seal, '◯ 封印');

    this.trickEl = el('div', 'hud-trick', root);
    this.trickTitle = el('div', 'tt', this.trickEl);
    this.trickSub = el('div', 'ts', this.trickEl);
    this.trickScore = el('div', 'tsc', this.trickEl);

    // one box for both messages: free-standing on desktop, a stack between the thumbs on touch
    const msgs = el('div', 'hud-msgs', root);
    this.toastEl = el('div', 'hud-toast', msgs);
    this.hintEl = el('div', 'hud-hint', msgs);

    this.meterEl = el('div', 'hud-meter', root);
    this.meterLabel = el('span', 'ml', this.meterEl);
    const mb = el('div', 'mb', this.meterEl);
    this.meterFill = el('div', 'mf', mb);

    // the one jump mission currently on offer + progress n/5
    this.missionEl = el('div', 'hud-mission', root);
    const mh = el('div', 'mh', this.missionEl);
    el('span', 'ml', mh, 'ジャンプミッション');
    this.missionNum = el('span', 'mn', mh);
    const mrow = el('div', 'mrow', this.missionEl);
    el('span', 'mbox', mrow, '<i>✓</i>');
    this.missionTitle = el('span', 'mt', mrow);
    this.missionCodes = el('span', 'mc', mrow);
    this.missionHow = el('div', 'mhow', this.missionEl);

    this.guideEl = el('div', 'hud-guide', root);
    this.fpsEl = el('div', 'hud-fps', root);
  }

  setMuted(m: boolean): void {
    this.muteBtn.innerHTML = m ? '<span class="ico">♪̸</span> 消音中 <kbd>N</kbd>' : '<span class="ico">♪</span> 音あり <kbd>N</kbd>';
    this.muteBtn.classList.toggle('off', m);
  }

  /** Trick popup. `score` shows the points added to the resonance. */
  trick(title: string, sub = '', score?: number): void {
    this.trickTitle.textContent = title;
    this.trickSub.textContent = keyText(sub, this.device);
    this.trickScore.textContent = score !== undefined ? `+${score.toFixed(2)}` : '';
    this.trickEl.classList.remove('show');
    void this.trickEl.offsetWidth;
    this.trickEl.classList.add('show');
    this.trickShown = true;
    this.trickT = 2.4;
  }

  /** Update the current trick popup in place (live rotation count in the air). */
  trickLive(title: string, sub: string): void {
    if (!this.trickEl.classList.contains('show')) {
      this.trick(title, sub);
      return;
    }
    this.trickTitle.textContent = title;
    this.trickSub.textContent = keyText(sub, this.device);
    this.trickScore.textContent = '';
    this.trickEl.classList.remove('tick');
    void this.trickEl.offsetWidth;
    this.trickEl.classList.add('tick');
    this.trickT = Math.max(this.trickT, 1.6);
  }

  toast(text: string): void {
    this.toastEl.textContent = keyText(text, this.device);
    this.toastEl.classList.add('show');
    this.toastShown = true;
    this.toastT = 3.8;
  }

  /** Contextual hint; must be called every frame while relevant. */
  hint(text: string): void {
    this.hintText = keyText(text, this.device);
    this.hintT = 0.25;
  }

  meter(label: string, v: number): void {
    this.meterLabel.textContent = label;
    this.meterFill.style.width = `${Math.max(0, Math.min(1, v)) * 100}%`;
    this.meterT = 0.25;
  }

  /** Stamp the current mission as cleared; the next one slides in once the stamp has been read. */
  missionClear(): void {
    this.missionEl.classList.remove('next');
    this.missionEl.classList.add('clear');
    this.missionHold = 2.2;
  }

  private drawMission(p: Progress, quintReady: boolean): void {
    const total = MISSIONS.length;
    const m = MISSIONS[p.mission];
    const locked = !!m?.awakened && !p.awakened;
    const key = `${p.mission}|${locked}|${quintReady && !!m?.awakened}|${this.device}`;
    if (key === this.missionKey) return;
    const advanced = this.missionKey !== '' && !this.missionKey.startsWith(`${p.mission}|`);
    this.missionKey = key;
    const e = this.missionEl;
    e.classList.remove('clear');
    e.classList.toggle('done', !m);
    e.classList.toggle('locked', locked);
    e.classList.toggle('ready', !!m?.awakened && quintReady);
    if (!m) {
      this.missionNum.textContent = `${total}/${total}`;
      this.missionTitle.textContent = 'すべてのミッションを達成!';
      this.missionCodes.textContent = '';
      this.missionHow.textContent = '3回転から5回転クイントまで — 氷はあなたのもの';
    } else {
      this.missionNum.textContent = `${p.mission + 1}/${total}`;
      this.missionTitle.textContent = m.title;
      this.missionCodes.textContent = m.codes;
      this.missionHow.textContent = keyText(locked ? '封印を解いて覚醒すると解禁される' : m.awakened && quintReady ? 'いまなら5回転で踏み切れる — Space!' : m.how, this.device);
    }
    if (advanced) {
      e.classList.remove('next');
      void e.offsetWidth;
      e.classList.add('next');
    }
  }

  pulseScore(): void {
    this.scoreEl.classList.remove('pulse');
    void this.scoreEl.offsetWidth;
    this.scoreEl.classList.add('pulse');
  }

  setFps(text: string | null): void {
    this.fpsEl.style.display = text ? 'block' : 'none';
    if (text) this.fpsEl.textContent = text;
  }

  update(dt: number, s: HudState): void {
    this.device = s.device;
    if (this.trickShown) {
      this.trickT -= dt;
      if (this.trickT <= 0) {
        this.trickEl.classList.remove('show');
        this.trickShown = false;
      }
    }
    if (this.toastShown) {
      this.toastT -= dt;
      if (this.toastT <= 0) {
        this.toastEl.classList.remove('show');
        this.toastShown = false;
      }
    }
    if (this.hintT > 0) {
      this.hintT -= dt;
      if (this.hintEl.textContent !== this.hintText) this.hintEl.textContent = this.hintText;
      if (!this.hintShown) {
        this.hintEl.classList.add('show');
        this.hintShown = true;
      }
    } else if (this.hintShown) {
      this.hintEl.classList.remove('show');
      this.hintShown = false;
    }
    if (this.meterT > 0) {
      this.meterT -= dt;
      if (!this.meterShown) {
        this.meterEl.classList.add('show');
        this.meterShown = true;
      }
    } else if (this.meterShown) {
      this.meterEl.classList.remove('show');
      this.meterShown = false;
    }

    // jump mission: keep the cleared stamp up for a moment, then show the next one
    if (this.missionHold > 0) this.missionHold -= dt;
    if (this.missionHold <= 0) this.drawMission(s.progress, s.quintReady);

    if (this.lastGuideVisible !== this.guideVisible) {
      this.lastGuideVisible = this.guideVisible;
      this.guideEl.classList.toggle('hide', !this.guideVisible);
    }
    if (this.guideDevice !== s.device) {
      this.guideDevice = s.device;
      // touch: the on-screen buttons label themselves
      const g = s.device === 'pad' ? PAD_GUIDE : s.device === 'touch' ? [] : KB_GUIDE;
      this.guideEl.innerHTML = g.map(([k, v]) => `<div><kbd>${k}</kbd><span>${v}</span></div>`).join('');
    }

    // resonance counter (animated count-up; write DOM only on visible change)
    const p = s.progress;
    if (this.shownScore !== p.resonance) {
      this.shownScore += (p.resonance - this.shownScore) * Math.min(1, dt * 6);
      if (Math.abs(p.resonance - this.shownScore) < 0.005) this.shownScore = p.resonance;
      const txt = this.shownScore.toFixed(2);
      if (txt !== this.lastScoreText) {
        this.lastScoreText = txt;
        this.scoreNum.textContent = txt;
      }
    }
    const barPct = Math.min(1, p.resonance / RESONANCE.goal) * 100;
    if (barPct !== this.lastBarWidth) {
      this.lastBarWidth = barPct;
      this.scoreBar.style.width = `${barPct}%`;
    }
    let mills = 0;
    for (let i = 0; i < p.windmills.length; i++) if (p.windmills[i]) mills++;
    const key = `${p.stars}|${mills}|${p.sealWeak}|${p.unsealed}|${p.awakened}|${p.level}`;
    if (key !== this.key) {
      this.key = key;
      const light = (els: HTMLElement[], n: number) => {
        for (let i = 0; i < els.length; i++) {
          const e = els[i];
          if (i < n && !e.classList.contains('on')) {
            e.classList.add('on', 'pop');
            setTimeout(() => e.classList.remove('pop'), 1600);
          } else if (i >= n) e.classList.remove('on');
        }
      };
      light(this.starEls, p.stars);
      light(this.millEls, mills);
      this.starNum.textContent = `${p.stars}/${GOALS.stars}`;
      this.millNum.textContent = `${mills}/${GOALS.windmills}`;
      this.starNum.classList.toggle('done', p.stars >= GOALS.stars);
      this.millNum.classList.toggle('done', mills >= GOALS.windmills);
      this.scoreEl.parentElement!.classList.toggle('awake', p.awakened);
      this.scoreEl.parentElement!.dataset.level = String(p.level);
      this.orbEl.textContent = p.awakened ? '✺ 覚醒' : p.unsealed ? '✺ 解放' : p.sealWeak ? '◎ 封印が弱まった — 円で囲め' : '◯ 星のオーブは封印されている';
      this.orbEl.classList.toggle('ready', p.sealWeak && !p.unsealed);
    }
  }
}
