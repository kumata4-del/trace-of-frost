import { constellationStars, laneRadius, skyProgress } from '../core/afterglow';
import { AFTER, GOALS, JUMPS, type JumpType, MISSIONS, OUTER, WORLD } from '../core/config';
import type { Progress } from '../core/context';
import type { Device } from '../core/input';
import { type Best, bestTitle } from '../core/records';
import { keyText } from '../core/touchMath';
import { mulberry32, TAU } from '../core/utils';

const INK = '#3d2f24';
const RED = '#9b2b22';
const GOLD = '#a8781e';
const MAP = 520;
const S = (MAP / 2 - 16) / (OUTER.wallR + 4);

const TECHS: { name: string; kb: string; pad: string; touch: string; desc: string; gimmick: string }[] = [
  { name: '前へ／後ろへ', kb: 'W・↑ ／ S・↓', pad: 'RT ／ LT', touch: 'スティック ↑ ／ ↓', desc: '↑ はいつでも前向き滑走 (後ろ向きなら向き直って加速)。↓ は止まってから後ろ滑り、押し続けると後ろ向きに加速。', gimmick: '前向き→アクセル、後ろ向き→トーループ、後ろ向き＋チャージ→ルッツ。' },
  { name: 'エッジターン', kb: 'Shift + A/D', pad: 'LB/RB + スティック', touch: '「エッジ」＋スティック左右', desc: '横滑りでエッジチャージを溜め、離して加速。後ろ向きならチャージ 1.3 倍。離して 0.3 秒以内のジャンプにもチャージが乗る。体の横に出る弧がチャージの量 — 目盛りは下から Lv.1・Lv.2・MAX。MAX より先は溜めても変わらない。', gimmick: '突進してくる極北の迷いペンギンを寸前で切り返すと共鳴ボーナス。' },
  { name: 'スリーターン', kb: 'F / 右クリック', pad: 'Y', touch: '「ターン」', desc: '前向き ↔ 後ろ向きを滑らかに反転。ジャンプの着氷後は自動で後ろ向きになる。', gimmick: '速度を保ったまま後ろ向きに入る — トーループ・ルッツの準備。' },
  { name: 'ジャンプ', kb: 'Space', pad: 'A', touch: '「ジャンプ」', desc: '滞空時間で回転数が決まり、空中で回った数がそのまま判定になる。着氷の瞬間 (±0.12 秒) にもう一度押すと GOE。', gimmick: '2回転以上の着氷でひび割れを割り、星のかけらを出す / 氷面を走る光の刃を跳び越える。' },
  { name: 'スピン', kb: 'E 長押し', pad: 'X 長押し', touch: '「スピン」長押し', desc: '進入速度が回転に。押し続けるほど速く回り、渦の風を起こす。', gimmick: '凍った風車 4基を回して灯をともす / 濃い霧の雲を吹き飛ばして星のかけらを出す。' },
  { name: 'イナバウアー', kb: 'C 長押し', pad: 'B 長押し', touch: '「バウアー」長押し', desc: '体を低く反らせて低摩擦で伸びやかに滑る。頭上の低いアーチをくぐる専用の技。', gimmick: '低い氷のアーチをくぐる (共鳴ボーナス)。' },
  { name: 'コンパルソリー', kb: '滑走で円を描く', pad: '同左', touch: '滑走で円を描く', desc: '軌跡が閉じた瞬間を図形として判定する。', gimmick: '星のかけら 5つと風車 4基で封印が弱まり、光の円が浮かぶ — それに沿って星のオーブを一周。' },
];

function fmtTime(t: number): string {
  const m = Math.floor(t / 60), s = Math.floor(t % 60);
  return `${m}分${String(s).padStart(2, '0')}秒`;
}

export class Notebook {
  readonly el: HTMLElement;
  open = false;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private right: HTMLElement;
  private redrawT = 0;

  constructor(root: HTMLElement, private getState: () => { progress: Progress; px: number; pz: number; heading: number; expanded: boolean; device: Device; best: Best }) {
    this.el = document.createElement('div');
    this.el.id = 'notebook';
    this.el.innerHTML = `
      <div class="book">
        <div class="page left">
          <h2>星降りの凍湖 — リブラ湖の地図</h2>
          <canvas width="${MAP}" height="${MAP}"></canvas>
          <p class="note"></p>
        </div>
        <div class="gutter"></div>
        <div class="page right"></div>
        <button class="close">閉じる <kbd>M</kbd></button>
      </div>`;
    root.appendChild(this.el);
    this.canvas = this.el.querySelector('canvas')!;
    this.g = this.canvas.getContext('2d')!;
    this.right = this.el.querySelector('.page.right')!;
    this.el.querySelector('.close')!.addEventListener('click', () => this.toggle());
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) this.toggle();
    });
  }

  toggle(): void {
    this.open = !this.open;
    this.el.classList.toggle('open', this.open);
    if (this.open) this.render();
  }

  update(dt: number): void {
    if (!this.open) return;
    this.redrawT -= dt;
    if (this.redrawT <= 0) {
      this.redrawT = 0.25;
      this.drawMap();
    }
  }

  private render(): void {
    const { progress: p, expanded, device, best } = this.getState();
    const touch = device === 'touch';
    const ck = (b: boolean) => (b ? '<span class="ck">✓</span>' : '<span class="bx">□</span>');
    const types: JumpType[] = ['A', 'T', 'Lz'];
    const jt = `<table class="jt"><tr><th></th>${[1, 2, 3, 4, 5, 6].map((n) => `<th>${n}回転</th>`).join('')}</tr>${types
      .map((t) => `<tr><td>${JUMPS[t].name} (${t})</td>${[1, 2, 3, 4, 5, 6].map((n) => {
        const v = JUMPS[t].base[n];
        return v === undefined ? '<td>—</td>' : `<td class="${n >= 5 ? 'q' : ''}">${v.toFixed(2)}</td>`;
      }).join('')}</tr>`)
      .join('')}</table>`;
    const r = p.record;
    const record = p.unsealed
      ? `<ul class="rec">
          <li>ベストジャンプ: <b>${r.bestName || '—'}</b> (${r.bestScore.toFixed(2)} pt)</li>
          <li>共鳴スコア合計: <b>${p.resonance.toFixed(2)}</b> pt${p.awakened ? ` (覚醒時 ${r.awakenScore.toFixed(2)})` : ''}</li>
          <li>ジャンプ ${r.jumps} 回 / GOE ${r.goes} 回 / クイント <b>${r.quints}</b> 回 / セクスタプル <b>${r.sexts}</b> 回</li>
          <li>極北の迷いペンギン 寸前回避 ${r.dodges} 回</li>
          <li>凍てつく空が目を覚ますまで ${fmtTime(r.unsealTime)} — 地図に軌跡を記録した</li>
        </ul>`
      : '<p class="locked">— 星のオーブの封印を解いたら、ここに記録を残そう。</p>';
    // personal bests, kept between visits (only the lines that have a record)
    const consBest = AFTER.constellations.map((c, i) => (best.cons[i] > 0 ? `${c.name} ${best.cons[i].toFixed(1)} 秒` : '')).filter(Boolean);
    const bestLines = [
      best.resonance > 0 ? `最高の共鳴: <b>${best.resonance.toFixed(2)}</b> pt${best.sky > 0 ? ` ・ 空の目覚め ${best.sky} / ${AFTER.sky.length}` : ''}${best.flow > 1 ? ` ・ 流れ ×${best.flow.toFixed(2)}` : ''}` : '',
      best.jumpScore > 0 ? `ベストジャンプ: <b>${best.jumpName}</b> (${best.jumpScore.toFixed(2)} pt)` : '',
      best.unseal > 0 ? `凍てつく空が目を覚ますまで 最速 ${fmtTime(best.unseal)}` : '',
      best.lane > 0 || best.stars > 0 ? [best.lane > 0 ? `オーロラの道 最長 ${best.lane} m` : '', best.stars > 0 ? `流れ星 ${best.stars} 個` : ''].filter(Boolean).join(' ・ ') : '',
      consBest.length ? `星座 最速: ${consBest.join(' ・ ')}` : '',
    ].filter(Boolean);
    const bestBlock = bestLines.length
      ? `<h3>自己ベスト <span class="keys">称号</span> <span class="title">${bestTitle(best)}</span></h3><ul class="rec">${bestLines.map((l) => `<li>${l}</li>`).join('')}</ul><div class="td">この端末のブラウザに残り、次に訪れたときも引き継がれる。</div>`
      : '';
    const sky = skyProgress(p.resonance - r.awakenScore);
    const recBlock = `<h3>記録</h3>${record}${bestBlock}`;
    this.right.innerHTML = `
      ${p.unsealed ? `<div class="rec-top">${recBlock}</div>` : ''}
      <h2>凍湖の言い伝え</h2>
      <p class="lore">星明かりが凍りつく、名もなき極北の湖。地図に名はなく、星を量る天秤になぞらえて、旅人は〈リブラ湖〉— 星降りの凍湖と呼ぶ。</p>
      <ul class="lore-list">
        <li><b>星のかけら</b> かつて空から降り、霧の雲と氷の下に散らばった五つの光。</li>
        <li><b>四つの風車</b> 風を忘れて凍りついた灯。回せば明かりがともり、光が氷を走る。</li>
        <li><b>星のオーブ</b> 湖の中央で光の鎖に封じられた、眠りについたオーロラの記憶。</li>
        <li><b>極北の迷いペンギン</b> 白い霧に帰り道をなくした群れ。驚くとまっすぐ突進してくる。</li>
        <li><b>氷下の精霊鯨</b> ${p.awakened ? '凍てつく空とともに目を覚まし、いまは湖底を渡っている。その歌が氷を鳴らす。' : '湖底で眠る巨きな影。凍てつく空が目を覚ますとき、ともに泳ぎだすという。'}</li>
      </ul>
      <h2>技の覚え書き</h2>
      <ol class="techs">
        ${TECHS.map((t) => `<li><div class="tn">${t.name}<span class="keys">${touch ? t.touch : `${t.kb}・${t.pad}`}</span></div><div class="td">${t.desc}</div><div class="tg">→ ${t.gimmick}</div></li>`).join('')}
      </ol>
      <h3>ジャンプ基礎点</h3>
      ${jt}
      <div class="td">4回転はクワド、5回転はクイント、6回転はセクスタプル。アクセルは半回転多い最高難度 (4A まで)。5回転と6回転は覚醒後だけ — 後ろ向き・チャージ MAX に、GOE ブーストか追い風が重なると5回転、両方が重なると6回転で踏み切れる。追い風は覚醒後の凍湖全体に吹く — 氷の上を流れる光の筋がその向き。同じ向き（時計回り・星のオーブを右手に見る向き）に滑ると乗れて、ぐんと速くなる。</div>
      <h3>凍てつく空を呼び覚ます</h3>
      <ul class="prog">
        <li>${ck(p.fogCleared.every(Boolean))} 濃い霧の雲 ${p.fogCleared.filter(Boolean).length} / ${p.fogCleared.length} — スピンの風で吹き飛ばす → 星のかけら</li>
        <li>${ck(p.thinIce.every(Boolean))} 氷のひび割れ ${p.thinIce.filter(Boolean).length} / ${p.thinIce.length} — 2回転以上の着氷で割る → 星のかけら</li>
        <li>${ck(p.stars >= GOALS.stars)} 星のかけら ${p.stars} / ${GOALS.stars}</li>
        <li>${ck(p.windmills.every(Boolean))} 風車 ${p.windmills.filter(Boolean).length} / ${GOALS.windmills} — そばで高速スピンして灯をともす</li>
        <li>${ck(p.sealWeak)} すべてそろうと光の鎖が砕け、封印が弱まる</li>
        <li>${ck(p.unsealed)} 浮かんだ光の円に沿って、星のオーブを一周して円を閉じる</li>
        <li>${ck(p.awakened)} 覚醒 — 氷下の精霊鯨が泳ぎだし、凍湖が光る氷の壁まで広がる。5回転・6回転 解禁</li>
      </ul>
      ${p.awakened ? `<h3>目覚めた凍湖</h3>
      <ul class="prog">
        <li>${ck(p.after.constellations.every(Boolean))} 星座 ${p.after.constellations.filter(Boolean).length} / ${AFTER.constellations.length} — 端の星から順に、線が消える前にブレードでつなぐ<span class="sub">${AFTER.constellations.map((c, i) => `<span class="${p.after.constellations[i] ? 'on' : ''}">${p.after.constellations[i] ? '★' : '☆'} ${c.name}</span>`).join('')}</span></li>
        <li>${ck(p.after.starsCaught > 0)} 流れ星 ${p.after.starsCaught} 個 — 光の輪の中で、輪が閉じる瞬間に跳んでつかまえる。つかまえるとエッジチャージが満ちる</li>
        <li>${ck(p.after.laneBest > 0)} オーロラの道 最長 ${p.after.laneBest} m ・ 一周 ${p.after.laneLaps} 回 — 時計回り（追い風と同じ向き）に乗ると加速し、外れずにつないだ距離が共鳴になる</li>
        <li>${ck(p.after.whaleSongs > 0)} 精霊鯨の歌 ${p.after.whaleSongs} 回 — 速さを保ってなめらかに滑りつづけると真下に寄ってきて歌い、光の息吹を上げる。その中で跳ぶと高く舞い上がる</li>
      </ul>
      <div class="td">四つの星座をすべて描くと、流星群がはじまる。</div>
      <h3>空の目覚め ${sky.step} / ${AFTER.sky.length}</h3>
      <ul class="prog">
        ${AFTER.sky.map((s, i) => `<li>${ck(i < sky.step)} ${s.name} <span class="keys">覚醒してからの共鳴 ${s.at}</span>${i < sky.step ? ` — ${s.what}` : i === sky.step ? ` — あと ${sky.toNext.toFixed(1)}` : ''}</li>`).join('')}
      </ul>
      <div class="td">覚醒してから集めた共鳴で、空はさらに深く目を覚ます。段が進むたびに、オーロラ・星・旋律が変わる。</div>
      <h3>流れ <span class="keys">この滑走の最高 ×${p.after.flowBest.toFixed(2)}</span></h3>
      <div class="td">別の技に ${AFTER.flow.window} 秒以内につなぐたび、共鳴の倍率が ×${AFTER.flow.step.toFixed(2)} ずつ上がる (最大 ×${AFTER.flow.max.toFixed(2)})。同じ技を続けても上がらず、時間も延びない。技として数えるのは — 2回転以上のジャンプ / 星座の星 / オーロラの道 100 m ごと / 流れ星のキャッチ / 精霊鯨の歌 / 迷いペンギンの回避。</div>` : ''}
      <h3>ジャンプミッション ${Math.min(p.mission + 1, MISSIONS.length)} / ${MISSIONS.length}</h3>
      <ul class="prog">
        ${MISSIONS.map((m, i) => (i > p.mission
          ? `<li class="locked"><span class="bx">□</span> ${i + 1}. ？？？</li>`
          : `<li>${ck(i < p.mission)} ${i + 1}. ${m.title} <span class="keys">${m.codes}</span>${i === p.mission ? ` — ${m.awakened && !p.awakened ? '封印を解いて覚醒すると解禁' : keyText(m.how, device)}` : ''}</li>`)).join('')}
      </ul>
      <div class="td">ひとつずつ順番に出題される。踏み切りの向き (前向き＝アクセル / 後ろ向き＝トーループ・ルッツ) が合い、着氷で数えた回転数が届けばクリア。</div>
      ${p.unsealed ? '' : recBlock}`;
    (this.el.querySelector('.note') as HTMLElement).textContent = expanded
      ? '— 霧が晴れ、旧い岸も岩もアーチも光に還った。オーロラ色に光る氷の壁まで、リブラ湖はひとつづきの氷。その下を、精霊鯨の影が渡っていく。'
      : '— 白い霧の向こうへは行けない。星のかけらとオーロラの記憶は、まだこの霧の奥に眠っている。';
    this.right.scrollTop = 0;
    this.drawMap();
  }

  private w(x: number, z: number): [number, number] {
    return [MAP / 2 + x * S, MAP / 2 + z * S];
  }

  private inkPath(pts: [number, number][], rnd: () => number, close: boolean, width = 1.6, jit = 1.2): void {
    const g = this.g;
    for (let pass = 0; pass < 2; pass++) {
      g.beginPath();
      pts.forEach(([x, y], i) => {
        const jx = x + (rnd() - 0.5) * jit, jy = y + (rnd() - 0.5) * jit;
        if (i === 0) g.moveTo(jx, jy);
        else g.lineTo(jx, jy);
      });
      if (close) g.closePath();
      g.lineWidth = width * (pass ? 0.6 : 1);
      g.globalAlpha = pass ? 0.5 : 0.9;
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  private blob(cx: number, cy: number, r: number, rnd: () => number, n = 28, wob = 0.18): [number, number][] {
    const pts: [number, number][] = [];
    const ph = rnd() * 10;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU;
      const rr = r * (1 + Math.sin(a * 3 + ph) * wob * 0.5 + (rnd() - 0.5) * wob);
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
    return pts;
  }

  /** What the woken lake offers: the aurora lanes and the constellations. */
  private drawAfter(p: Progress): void {
    const g = this.g;
    g.save();
    g.setLineDash([2, 5]);
    g.strokeStyle = 'rgba(46,140,120,0.6)';
    g.lineWidth = 2.2;
    for (const lane of AFTER.lanes) {
      g.beginPath();
      for (let i = 0; i <= 120; i++) {
        const t = (i / 120) * TAU, r = laneRadius(lane, t);
        const [x, y] = this.w(Math.cos(t) * r, Math.sin(t) * r);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      g.stroke();
    }
    g.restore();
    AFTER.constellations.forEach((def, i) => {
      const done = p.after.constellations[i];
      const pts = constellationStars(def).map((s) => this.w(s.x, s.z));
      g.save();
      g.strokeStyle = done ? GOLD : 'rgba(61,47,36,0.4)';
      g.lineWidth = done ? 1.6 : 1;
      if (!done) g.setLineDash([2, 3]);
      g.beginPath();
      pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = done ? GOLD : INK;
      for (const [x, y] of pts) {
        g.beginPath();
        g.arc(x, y, done ? 2.4 : 1.7, 0, TAU);
        g.fill();
      }
      g.restore();
      // the name sits on the wall side of the figure, clear of the windmills and the inner lane
      const [lx, ly] = this.w(Math.cos(def.angle) * (def.radius + 11), Math.sin(def.angle) * (def.radius + 11));
      g.save();
      g.font = '11px "Klee One", "Yu Mincho", serif';
      g.textAlign = 'center';
      g.lineJoin = 'round';
      g.lineWidth = 4;
      g.strokeStyle = 'rgba(233,240,238,0.92)'; // the map's ice, so the lane's dashes do not run through the name
      g.strokeText(def.name, lx, ly + 4);
      g.restore();
      this.label(def.name, lx, ly + 4, 11, done ? GOLD : INK);
    });
  }

  private label(text: string, x: number, y: number, size = 15, color = INK): void {
    const g = this.g;
    g.font = `${size}px "Klee One", "Yu Mincho", serif`;
    g.fillStyle = color;
    g.textAlign = 'center';
    g.fillText(text, x, y);
  }

  private drawMap(): void {
    const g = this.g;
    const st = this.getState();
    const p = st.progress;
    const rnd = mulberry32(5);
    g.clearRect(0, 0, MAP, MAP);
    g.lineCap = 'round';
    g.lineJoin = 'round';

    // watercolour lake wash
    for (let i = 0; i < 7; i++) {
      const [cx, cy] = this.w((rnd() - 0.5) * 40, (rnd() - 0.5) * 40);
      const grd = g.createRadialGradient(cx, cy, 10, cx, cy, WORLD.lakeRadius * S * (0.8 + rnd() * 0.3));
      grd.addColorStop(0, 'rgba(120,160,185,0.16)');
      grd.addColorStop(1, 'rgba(120,160,185,0)');
      g.fillStyle = grd;
      g.fillRect(0, 0, MAP, MAP);
    }
    // the skateable ice: the fog-walled lake while sealed, the whole open lake after
    const edgeR = st.expanded ? OUTER.wallR : WORLD.lakeRadius;
    const lake = this.blob(MAP / 2, MAP / 2, edgeR * S, rnd, st.expanded ? 96 : 60, st.expanded ? 0.012 : 0.05);
    g.fillStyle = 'rgba(140,180,200,0.22)';
    g.beginPath();
    lake.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fill();
    g.strokeStyle = INK;
    this.inkPath(lake, rnd, true, 2);
    if (st.expanded) {
      // the glowing ice wall: a second line and a rank of little spires outside it
      g.save();
      g.strokeStyle = 'rgba(46,140,120,0.55)';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(MAP / 2, MAP / 2, (OUTER.wallR + 1.6) * S, 0, TAU);
      g.stroke();
      g.strokeStyle = INK;
      g.lineWidth = 1;
      for (let i = 0; i < 120; i++) {
        const a = (i / 120) * TAU, r0 = (OUTER.wallR + 1.6) * S, r1 = r0 + 4 + rnd() * 5;
        g.beginPath();
        g.moveTo(MAP / 2 + Math.cos(a - 0.008) * r0, MAP / 2 + Math.sin(a - 0.008) * r0);
        g.lineTo(MAP / 2 + Math.cos(a) * r1, MAP / 2 + Math.sin(a) * r1);
        g.lineTo(MAP / 2 + Math.cos(a + 0.008) * r0, MAP / 2 + Math.sin(a + 0.008) * r0);
        g.stroke();
      }
      g.restore();
      // the old shoreline, now only a faint memory on the ice
      g.save();
      g.setLineDash([3, 6]);
      g.strokeStyle = 'rgba(61,47,36,0.22)';
      g.lineWidth = 1;
      g.beginPath();
      g.arc(MAP / 2, MAP / 2, WORLD.lakeRadius * S, 0, TAU);
      g.stroke();
      g.restore();
      for (const a of OUTER.ramps) {
        const [x, y] = this.w(Math.cos(a) * OUTER.ringR, Math.sin(a) * OUTER.ringR);
        g.fillStyle = GOLD;
        g.save();
        g.translate(x, y);
        g.rotate(a + Math.PI);
        g.beginPath();
        g.moveTo(-6, 4);
        g.lineTo(6, 4);
        g.lineTo(6, -4);
        g.closePath();
        g.fill();
        g.restore();
      }
      this.label('光る氷の壁', MAP / 2, MAP / 2 - OUTER.wallR * S + 15, 13, GOLD);
      if (p.awakened) this.drawAfter(p);
    }
    // fog wall hatching outside
    g.save();
    g.strokeStyle = 'rgba(61,47,36,0.25)';
    g.lineWidth = 1;
    for (let i = 0; i < (st.expanded ? 0 : 90); i++) {
      const a = (i / 90) * TAU;
      const r0 = (WORLD.lakeRadius + 2) * S, r1 = r0 + 8 + rnd() * 10;
      g.beginPath();
      g.moveTo(MAP / 2 + Math.cos(a) * r0, MAP / 2 + Math.sin(a) * r0);
      g.lineTo(MAP / 2 + Math.cos(a + 0.03) * r1, MAP / 2 + Math.sin(a + 0.03) * r1);
      g.stroke();
    }
    g.restore();

    // islands (the rim islets are gone once the seal has broken)
    for (const isl of WORLD.islands) {
      if (isl.rim && st.expanded) continue;
      const [ix, iy] = this.w(isl.x, isl.z);
      const b = this.blob(ix, iy, isl.r * S * 1.05, rnd, 18, 0.3);
      g.fillStyle = 'rgba(176,122,62,0.35)';
      g.beginPath();
      b.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      g.fill();
      g.strokeStyle = INK;
      this.inkPath(b, rnd, true, 1.4);
      for (let t = 0; t < Math.min(isl.trees, 6); t++) {
        const tx = ix + (rnd() - 0.5) * isl.r * S, ty = iy + (rnd() - 0.5) * isl.r * S;
        g.fillStyle = 'rgba(31,59,51,0.85)';
        g.beginPath();
        g.moveTo(tx, ty - 7);
        g.lineTo(tx - 4, ty + 3);
        g.lineTo(tx + 4, ty + 3);
        g.closePath();
        g.fill();
      }
    }

    // penguin colony
    {
      const [gx, gy] = this.w(WORLD.penguinHome.x, WORLD.penguinHome.z);
      g.strokeStyle = INK;
      g.setLineDash([3, 5]);
      g.beginPath();
      g.arc(gx, gy, 11 * S, 0, TAU);
      g.stroke();
      g.setLineDash([]);
      for (let k = 0; k < 3; k++) {
        const bx = gx - 10 + k * 10, by = gy + (k % 2) * 5;
        g.beginPath();
        g.ellipse(bx, by, 3, 5, 0, 0, TAU);
        g.stroke();
        g.beginPath();
        g.arc(bx, by - 6, 2, 0, TAU);
        g.stroke();
      }
      this.label('極北の迷いペンギン', gx, gy + 20, 13);
    }

    // windmills
    WORLD.windmills.forEach((w, i) => {
      const [x, y] = this.w(w.x, w.z);
      g.strokeStyle = INK;
      g.lineWidth = 1.6;
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * TAU + 0.4;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9);
        g.stroke();
      }
      g.beginPath();
      g.arc(x, y, 2.5, 0, TAU);
      g.stroke();
      if (p.windmills[i]) this.check(x + 9, y - 9);
      else this.label('風車', x, y + 20, 12);
    });
    // fog clumps
    WORLD.fogClumps.forEach((f, i) => {
      const [x, y] = this.w(f.x, f.z);
      g.strokeStyle = p.fogCleared[i] ? 'rgba(61,47,36,0.35)' : INK;
      g.lineWidth = 1.4;
      for (let k = 0; k < 3; k++) {
        g.beginPath();
        g.arc(x - 7 + k * 7, y - (k === 1 ? 3 : 0), 5 + (k === 1 ? 2 : 0), Math.PI, TAU);
        g.stroke();
      }
      g.beginPath();
      g.moveTo(x - 12, y);
      g.lineTo(x + 12, y);
      g.stroke();
      if (p.fogCleared[i]) this.check(x + 12, y - 8);
      else this.label('霧の雲 ★', x, y + 16, 12);
    });
    // thin ice
    WORLD.thinIce.forEach((t, i) => {
      const [x, y] = this.w(t.x, t.z);
      g.strokeStyle = INK;
      g.lineWidth = 1.2;
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * TAU + 0.2;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * (6 + (k % 2) * 4), y + Math.sin(a) * (6 + (k % 2) * 4));
        g.stroke();
      }
      g.beginPath();
      g.arc(x, y, 9, 0, TAU);
      g.stroke();
      if (p.thinIce[i]) this.check(x + 10, y - 9);
      else this.label('ひび割れ ★', x, y + 20, 12);
    });
    // arches (they dissolve with the rest of the rim when the seal breaks)
    if (!st.expanded) WORLD.archAngles.forEach((a, i) => {
      const [x, y] = this.w(Math.cos(a) * WORLD.archRadius, Math.sin(a) * WORLD.archRadius);
      g.strokeStyle = INK;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x - 6, y + 5);
      g.lineTo(x - 6, y - 2);
      g.quadraticCurveTo(x, y - 9, x + 6, y - 2);
      g.lineTo(x + 6, y + 5);
      g.stroke();
      if (p.arches[i]) this.check(x + 9, y - 8);
    });
    if (!st.expanded) {
      const [x, y] = this.w(Math.cos(0) * (WORLD.archRadius + 8), 0);
      g.save();
      g.translate(x + 4, y);
      g.rotate(Math.PI / 2);
      this.label('アーチ回廊', 0, 0, 13);
      g.restore();
    }
    // orb
    {
      const [x, y] = this.w(WORLD.orb.x, WORLD.orb.z);
      g.strokeStyle = p.unsealed ? '#b88a2a' : INK;
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(x, y, 7, 0, TAU);
      g.stroke();
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * TAU;
        g.beginPath();
        g.moveTo(x + Math.cos(a) * 10, y + Math.sin(a) * 10);
        g.lineTo(x + Math.cos(a) * (p.unsealed ? 18 : 13), y + Math.sin(a) * (p.unsealed ? 18 : 13));
        g.stroke();
      }
      g.setLineDash([2, 6]);
      g.beginPath();
      g.arc(x, y, WORLD.waveMax * S * 0.55, 0, TAU);
      g.stroke();
      g.setLineDash([]);
      this.label(p.unsealed ? '目覚めた星のオーブ' : '星のオーブ', x, y + 32, 14, p.unsealed ? '#8a6418' : INK);
      if (!p.unsealed) {
        const mills = p.windmills.filter(Boolean).length;
        this.label(p.sealWeak ? '↻ 円で囲め' : `★ ${p.stars}/${GOALS.stars}  風車 ${mills}/${GOALS.windmills}`, x, y - 26, 12, RED);
      }
    }

    // compass
    {
      const x = MAP - 46, y = 50;
      g.strokeStyle = INK;
      g.lineWidth = 1.3;
      g.beginPath();
      g.moveTo(x, y + 18);
      g.lineTo(x, y - 18);
      g.moveTo(x - 18, y);
      g.lineTo(x + 18, y);
      g.stroke();
      g.fillStyle = INK;
      g.beginPath();
      g.moveTo(x, y - 22);
      g.lineTo(x - 4, y - 12);
      g.lineTo(x + 4, y - 12);
      g.fill();
      this.label('N', x, y - 26, 13);
    }

    // trajectory record + the ritual circle
    {
      const path = p.record.path;
      if (path.length > 4) {
        g.save();
        g.strokeStyle = 'rgba(61,47,110,0.28)';
        g.lineWidth = 1;
        g.beginPath();
        for (let i = 0; i < path.length; i += 2) {
          const [x, y] = this.w(path[i], path[i + 1]);
          const jump = i > 0 && Math.hypot(path[i] - path[i - 2], path[i + 1] - path[i - 1]) > 12;
          if (i === 0 || jump) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
        g.restore();
      }
      if (p.record.ritual.length > 2) {
        g.save();
        g.strokeStyle = GOLD;
        g.lineWidth = 2.4;
        g.shadowColor = 'rgba(255,200,90,0.8)';
        g.shadowBlur = 6;
        g.beginPath();
        p.record.ritual.forEach((q, i) => {
          const [x, y] = this.w(q.x, q.z);
          if (i) g.lineTo(x, y);
          else g.moveTo(x, y);
        });
        g.stroke();
        g.restore();
      }
    }

    // player
    {
      const [x, y] = this.w(st.px, st.pz);
      const fx = Math.sin(st.heading), fz = Math.cos(st.heading);
      g.fillStyle = RED;
      g.beginPath();
      g.arc(x, y, 4.5, 0, TAU);
      g.fill();
      g.strokeStyle = RED;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + fx * 14, y + fz * 14);
      g.stroke();
      this.label('わたし', x, y - 10, 12, RED);
    }
  }

  private check(x: number, y: number): void {
    const g = this.g;
    g.strokeStyle = RED;
    g.lineWidth = 2.2;
    g.beginPath();
    g.moveTo(x - 4, y);
    g.lineTo(x - 1, y + 4);
    g.lineTo(x + 6, y - 5);
    g.stroke();
  }
}
