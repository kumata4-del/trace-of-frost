/** Tunables for skating physics. All friction terms are used as exp(-k*dt). */
export const PHYS = {
  kPar: 0.35, // forward glide friction (long inertia)
  kPerp: 6.0, // normal edge grip
  kPerpDrift: 2.1, // edge turn / drift
  kPerpBrake: 10.5, // hockey stop
  kParBrake: 0.9,
  kParBauer: 0.16, // Ina Bauer: low friction glide
  kPerpBauer: 4.0,
  kSpin: 1.35, // isotropic decay while spinning
  kAir: 0.04,
  carve: 0.55, // fraction of removed lateral speed redirected forward
  carveDrift: 0.6,
  pushAccel: 8.5,
  maxPushSpeed: 11.5,
  turnSlow: 3.3,
  turnFast: 2.0,
  driftTurnBase: 1.3,
  driftTurnRange: 1.1,
  gravity: 24,
  maxSpeed: 28,
  radius: 0.45,
  backwardCharge: 1.3, // edge-charge multiplier while skating backward
  goeWindow: 0.12, // ± seconds around touchdown
  landScrub: 0.2, // share of the speed a landing without GOE costs…
  landScrubTime: 0.45, // …spread over this long (the wobble), never taken in one step
  threeTurnTime: 0.38,
};

/** Jump catalogue: base values per rotation count (index = rotations). */
export type JumpType = 'A' | 'T' | 'Lz';
export const JUMPS: Record<JumpType, { name: string; base: number[]; max: number }> = {
  A: { name: 'アクセル', base: [0, 1.1, 3.3, 8.0, 12.5], max: 4 },
  T: { name: 'トーループ', base: [0, 0.4, 1.3, 4.2, 9.5, 14.0, 19.0], max: 6 },
  Lz: { name: 'ルッツ', base: [0, 0.6, 2.1, 5.9, 11.5, 14.0, 20.5], max: 6 },
};
export const ROT_NAMES = ['', 'シングル', 'ダブル', 'トリプル', 'クワド', 'クイント', 'セクスタプル'];
/** airtime (s) at which each extra rotation becomes possible: 1..6 */
export const ROT_AIRTIME = [0, 0, 0.56, 0.76, 0.96, 1.16, 1.36];

export const RESONANCE = { goal: 30, melody: 10, vivid: 20 };

/**
 * Jump missions, offered strictly one at a time in this order.
 * A landing clears the current one when the take-off facing matches and the
 * judged rotation count reaches `rot` (the Axel is the only forward take-off).
 */
export interface Mission { rot: number; forward: boolean; title: string; codes: string; how: string; awakened?: boolean }
export const MISSIONS: Mission[] = [
  { rot: 3, forward: true, title: '3回転 — 前向き踏み切り', codes: '3A', how: '前向きで全速 → エッジターンを少しためて Space' },
  { rot: 3, forward: false, title: '3回転 — 後ろ向き踏み切り', codes: '3T / 3Lz', how: 'S で後ろ滑り → 全速でエッジターンを少しためて Space' },
  { rot: 4, forward: true, title: '4回転 — 前向き踏み切り', codes: '4A', how: '前向き・全速・エッジチャージ MAX で Space' },
  { rot: 4, forward: false, title: '4回転 — 後ろ向き踏み切り', codes: '4T / 4Lz', how: '後ろ滑り・全速・エッジチャージ MAX で Space' },
  { rot: 5, forward: false, title: '5回転クイント — 後ろ向き踏み切り', codes: '5T / 5Lz', how: '追い風か GOE ブースト中に、後ろ向き・チャージ MAX で Space', awakened: true },
  { rot: 6, forward: false, title: '6回転セクスタプル — 後ろ向き踏み切り', codes: '6T / 6Lz', how: '追い風に乗ったまま、GOE ブーストが切れる前に、後ろ向き・チャージ MAX で Space', awakened: true },
];

/** What weakens the seal: every star shard (fog clouds + thin ice) and every windmill. */
export const GOALS = { stars: 5, windmills: 4 };

export const WORLD = {
  lakeRadius: 66,
  iceRadius: 108,
  fogNear: 20,
  fogFar: 50,
  start: { x: 0, z: 31, heading: Math.PI },
  orb: { x: 0, z: 0 },
  waveMax: 24,
  guideR: 12.5, // the ritual guide ring around the orb
  penguinHome: { x: 25, z: 24 },
  islands: [
    { x: -32, z: -26, r: 9, h: 3.4, trees: 16, seed: 11, grove: true },
    { x: 38, z: -4, r: 5.5, h: 2.2, trees: 6, seed: 23, grove: false },
    // rim: true — an obstacle on the outer edge of the lake; it dissolves into light when the seal breaks
    { x: -30, z: 40, r: 5, h: 1.9, trees: 5, seed: 37, grove: false, rim: true },
    { x: 22, z: -48, r: 4, h: 1.6, trees: 3, seed: 41, grove: false, rim: true },
    { x: 54, z: 36, r: 2.6, h: 1.1, trees: 1, seed: 53, grove: false, rim: true },
    { x: -58, z: -4, r: 3, h: 1.3, trees: 0, seed: 67, grove: false, rim: true },
  ] as { x: number; z: number; r: number; h: number; trees: number; seed: number; grove: boolean; rim?: boolean }[],
  /** frozen windmills (spin beside one to wake it) — one per quarter of the lake */
  windmills: [
    { x: -17, z: -37 },
    { x: -47, z: -11 },
    { x: 40, z: -38 },
    { x: 34, z: 44 },
  ],
  /** dense fog clouds (spin to blow them away) — each hides a star shard */
  fogClumps: [
    { x: 15, z: 43 },
    { x: 6, z: -55 },
  ],
  /** cracked thin ice (land a 2+ rotation jump on it) — a star shard rises from below */
  thinIce: [
    { x: -17, z: 25 },
    { x: 33, z: -25 },
    { x: -3, z: -40 },
  ],
  archAngles: [-0.48, -0.16, 0.16, 0.48],
  archRadius: 52,
};

/**
 * The open lake revealed when the seal breaks: one disc, out to a glowing ice wall.
 * wallR is where the skater's centre stops; the wall itself stands PHYS.radius further out.
 */
export const OUTER = {
  wallR: 96,
  ringR: 88, // the jump ramps stand on this circle
  ramps: [0.2, 1.9, 3.25, 4.65, 5.95], // angles of the jump ramps (face CCW)
  fogWallAfter: 112, // the dense fog begins just behind the wall
};

/**
 * What the lake offers once the frozen sky has woken (all of it sits on the open ice,
 * nothing here is an obstacle):
 *  - constellations: stars on the ice to join up with the blades, in order
 *  - lanes: ribbons of aurora that carry the skater the way the wind blows (clockwise seen from above)
 *  - shooting stars: jump inside the ring at the moment one lands
 *  - the spirit whale: keep up a fast, steady line and it swims in beneath the skater until it sings
 */
export interface ConstellationDef {
  name: string;
  /** centre: angle around the orb (rad) and distance from it (m) */
  angle: number;
  radius: number;
  /** stars in drawing order — [along the wind's tangent (-z, x), outward], metres from the centre */
  pts: [number, number][];
}
export interface SkyStep { at: number; name: string; what: string }
export interface LaneDef { name: string; r: number; amp: number; waves: number; phase: number; half: number }

export const AFTER = {
  constellations: [
    { name: '精霊鯨座', angle: 1.05, radius: 76, pts: [[-11, 4], [-7, 0], [-1, -2.5], [5, -2], [10, 1], [6, 5]] },
    { name: '風車座', angle: 2.58, radius: 76, pts: [[0, 7], [8, 0], [0, -7], [-8, 0], [0, 7]] },
    { name: '迷いペンギン座', angle: 3.95, radius: 76, pts: [[-11, -3], [-5.5, 3.5], [0, -3], [5.5, 3.5], [11, -3]] },
    { name: '霜の刃座', angle: 5.3, radius: 76, pts: [[-12, 1], [-6, -2], [0, -3], [6, -2], [11, 1], [12, 5.5]] },
  ] as ConstellationDef[],
  /** how close the blades must pass to a star (m) */
  starReach: 2.3,
  /** the line fades if the next star is not reached within this long (s) */
  starGap: 14,
  lanes: [
    { name: '内の環', r: 64.5, amp: 2.5, waves: 6, phase: 0.4, half: 2.2 },
    { name: '外の環', r: OUTER.ringR, amp: 0, waves: 0, phase: 0, half: 2.2 },
  ] as LaneDef[],
  /** off the ribbon for longer than this (s) and the chain is banked */
  laneGrace: 0.8,
  /** a chain shorter than this (m) scores nothing */
  laneMin: 30,
  shootingStar: { first: 16, every: [16, 24] as [number, number], shower: [5, 7] as [number, number], fall: 5.5, catchR: 3.2 },
  whale: { near: 5.5, leave: 14, pace: 8, fill: 3.5, breathR: 4.5, breathLife: 6.5, lift: 4.5, cooldown: 20 },
  /**
   * The sky keeps waking: resonance earned since the awakening ("at") deepens it one step at a time.
   * Each step changes what is seen and heard (aurora, stars, music) — see Game.skyUp in main.ts.
   */
  sky: [
    { at: 25, name: 'オーロラの帳', what: 'オーロラが濃くなり、氷の上まで光が降りてきた' },
    { at: 60, name: '星の河', what: '夜空に星の河がかかり、流れ星がよく落ちるようになった' },
    { at: 120, name: '二重のオーロラ', what: 'もう一重のオーロラが立ち、旋律が重なる' },
    { at: 200, name: '満天の凍湖', what: '空のすべてが目を覚ました — 精霊鯨もよく歌う' },
  ] as SkyStep[],
  /** how often shooting stars fall at sky step 0..4 (factor on the waiting time) */
  skyStarWait: [1, 0.85, 0.65, 0.65, 0.5],
  /** the whale's rest between songs at the last sky step (factor) */
  skyWhaleRest: 0.5,
  /**
   * Flow: linking a *different* kind of trick within `window` seconds raises the multiplier by `step`,
   * up to `max`. The same kind again neither raises it nor buys more time.
   */
  flow: { window: 12, step: 0.25, max: 3 },
};

