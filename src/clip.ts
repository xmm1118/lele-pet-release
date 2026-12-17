/**
 * 分段动画（2026-12-11 动画升级，她同意的）：
 *  - 每一帧单独的毫秒数：关键姿势（手举到最高、跳到最高点、想事情托腮）多停 120–300 ms，过渡帧快一点；
 *  - 一个动作分「进入 / 循环 / 退出」三段：前几帧只放一次，中间那段按需要循环，最后几帧收回待机；
 *  - 切行时不硬切：状态动作（干活、犯困…）回待机前先放完退出段，换行时整只淡入一下。
 * 只借了「每帧毫秒表 + 三段」的思路，数字是按我们 8×11 套图（一行 8 帧）自己定的，所有角色通用。
 * 想给某个角色单独调：在 CLIP_CHAR 里写它和要改的动作即可（只写要改的字段）。
 */

export type ClipKey = 'idle' | 'walk' | 'wave' | 'jump' | 'fail' | 'sleepy' | 'work' | 'think' | 'sit' | 'drag' | 'dragCalm' | 'daze' | 'doze' | 'sleep';

export interface ClipDef {
  /** 普通帧多少毫秒 */
  base: number;
  /** 关键姿势多停：[帧在这一行里的位置 0–1, 毫秒]（按这一行实际帧数折算到第几帧） */
  hold?: Array<[number, number]>;
  /** 前几帧是进入段（只放一次） */
  inN?: number;
  /** 后几帧是退出段（回待机前放） */
  outN?: number;
  /** 「放一遍」至少多久：不够就把中间循环段多放几圈 */
  minMs?: number;
  /** 「放一遍」最多多久 */
  maxMs?: number;
}

/** 默认表（一行 8 帧的我们自己的套图；帧数不同按比例折算） */
export const CLIP_DEFAULT: Record<ClipKey, ClipDef> = {
  idle: { base: 700 },
  walk: { base: 110 },
  // 挥手：抬手进来 → 摆两下（手到最高那格停一下）→ 放下
  wave: { base: 110, hold: [[0.43, 240], [0.71, 200]], inN: 2, outN: 2, minMs: 1500, maxMs: 3000 },
  // 跳：下蹲蓄力停一下 → 腾空最高点停一下 → 落地缓一下
  jump: { base: 85, hold: [[0.14, 180], [0.57, 240], [1, 200]], inN: 2, outN: 2, minMs: 1000, maxMs: 2200 },
  fail: { base: 140, hold: [[0.57, 300], [1, 280]], inN: 2, outN: 2, minMs: 1800, maxMs: 3200 },
  // 犯困/等待：慢，点头那格停久一点
  sleepy: { base: 380, hold: [[0.43, 300 + 380], [1, 300 + 380]], inN: 2, outN: 2, minMs: 2600, maxMs: 4200 },
  work: { base: 120, hold: [[0, 160]], inN: 1, outN: 1, minMs: 2000, maxMs: 3600 },
  // 想事情：托腮/歪头那两格停 300 ms
  think: { base: 160, hold: [[0.29, 300], [0.71, 300]], inN: 2, outN: 2, minMs: 2200, maxMs: 3600 },
  // 坐下：坐稳那格停一下
  sit: { base: 300, hold: [[0, 220]], inN: 1, outN: 1, minMs: 2400, maxMs: 4000 },
  // 拖拽 4 帧：头一帧吓一跳（停 260），后面乱蹬；冷静型慢晃
  drag: { base: 110, hold: [[0, 260]], inN: 1 },
  dragCalm: { base: 420, hold: [[0, 400]], inN: 1 },
  // 闲置分级（站立/自由用「想事情」「犯困」那两行慢放）
  daze: { base: 620, hold: [[0.29, 1400], [0.71, 1400]], inN: 2, outN: 2 },
  doze: { base: 560, hold: [[0.43, 900], [1, 900]], inN: 2, outN: 2 },
  sleep: { base: 1200, inN: 3, outN: 2 },
};

/** 个别角色单独调（只写要改的字段）。冷静型角色动作慢一点、停得久一点 */
export const CLIP_CHAR: Record<string, Partial<Record<ClipKey, Partial<ClipDef>>>> = {
  ratio: { wave: { base: 130 }, think: { base: 190 }, jump: { base: 95 } },
  dh: { wave: { base: 130 }, think: { base: 190 }, jump: { base: 95 } },
  phn: { wave: { base: 130 }, think: { base: 190 } },
  wx: { wave: { base: 140 }, think: { base: 200 } }, // 无限：慢一点、淡定（2026-12-15）
};

export function clipDef(key: ClipKey, charId = ''): ClipDef {
  const o = CLIP_CHAR[charId]?.[key];
  return o ? { ...CLIP_DEFAULT[key], ...o } : CLIP_DEFAULT[key];
}

/** 套图的行 → 用哪张时长表。kind：std = 我们的 8×11；free = 自由套图（蜜果羹/糯米团行义不同）；codex = 导入的 */
export function keyForRow(row: number, kind: 'std' | 'free' | 'codex' = 'std', charId = ''): ClipKey | null {
  if (kind === 'free' && (charId === 'mgg' || charId === 'nmt')) {
    const m: Record<number, ClipKey> = { 0: 'idle', 1: 'walk', 2: 'walk', 3: 'wave', 4: 'jump', 5: 'fail', 6: 'sit', 7: 'doze', 8: 'think' };
    return m[row] ?? null;
  }
  const m: Record<number, ClipKey> = { 0: 'idle', 1: 'walk', 2: 'walk', 3: 'wave', 4: 'jump', 5: 'fail', 6: 'sleepy', 7: 'work', 8: 'think' };
  return m[row] ?? null;
}

/** 每一帧的毫秒数 */
export function frameMs(def: ClipDef, n: number): number[] {
  const ms = Array.from({ length: Math.max(1, n) }, () => def.base);
  for (const [pos, v] of def.hold || []) {
    const i = Math.round(Math.min(1, Math.max(0, pos)) * (ms.length - 1));
    ms[i] = Math.max(120, v);
  }
  return ms;
}

/** [格, 毫秒] */
export type Seq = Array<[number, number]>;

function segs(def: ClipDef, n: number) {
  const inN = Math.min(def.inN ?? 0, Math.max(0, n - 2));
  const outN = Math.min(def.outN ?? 0, Math.max(0, n - inN - 2));
  const all = Array.from({ length: n }, (_, i) => i);
  let mid = all.slice(inN, n - outN);
  if (mid.length < 2) mid = all;
  return { inF: all.slice(0, inN), mid, outF: all.slice(n - outN) };
}

/** 「放一遍」：进入一次 → 中间循环到够 minMs（不超过 maxMs）→ 退出一次 */
export function onceSeq(key: ClipKey, n: number, charId = ''): Seq {
  return onceSeqDef(clipDef(key, charId), n);
}
export function onceSeqDef(def: ClipDef, n: number): Seq {
  const ms = frameMs(def, n);
  const { inF, mid, outF } = segs(def, n);
  const seq: Seq = inF.map((i) => [i, ms[i]]);
  const outMs = outF.reduce((a, i) => a + ms[i], 0);
  const lap = mid.reduce((a, i) => a + ms[i], 0);
  let tot = seq.reduce((a, x) => a + x[1], 0);
  const min = def.minMs ?? 0, max = def.maxMs ?? 1e9;
  let laps = 0;
  do {
    for (const i of mid) seq.push([i, ms[i]]);
    tot += lap;
    laps++;
  } while (tot + outMs < min && tot + lap + outMs <= max && laps < 12);
  for (const i of outF) seq.push([i, ms[i]]);
  return seq;
}

/** 退出段（状态动作回待机前放） */
export function outSeq(key: ClipKey, n: number, charId = ''): Seq {
  const def = clipDef(key, charId);
  const ms = frameMs(def, n);
  return segs(def, n).outF.map((i) => [i, Math.min(ms[i], 260)]);
}

export function seqMs(seq: Seq): number {
  return seq.reduce((a, x) => a + x[1], 0);
}

/** 按经过的时间取格；done = 放完了（停在最后一格） */
export function sampleSeq(seq: Seq, el: number): { col: number; done: boolean } {
  let t = Math.max(0, el);
  for (const [c, ms] of seq) {
    if (t < ms) return { col: c, done: false };
    t -= ms;
  }
  return { col: seq.length ? seq[seq.length - 1][0] : 0, done: true };
}

/** 状态循环：进入段放一次，之后中间段一直循环 */
export function loopCol(key: ClipKey, n: number, el: number, charId = ''): number {
  const def = clipDef(key, charId);
  const ms = frameMs(def, n);
  const { inF, mid } = segs(def, n);
  let t = Math.max(0, el);
  for (const i of inF) {
    if (t < ms[i]) return i;
    t -= ms[i];
  }
  const lap = mid.reduce((a, i) => a + ms[i], 0) || 1;
  t %= lap;
  for (const i of mid) {
    if (t < ms[i]) return i;
    t -= ms[i];
  }
  return mid[0];
}

/** 一行「放一遍」要多久（动作菜单、单击都用） */
export function onceMs(row: number, frames: number, charId = '', kind: 'std' | 'free' | 'codex' = 'std'): number {
  const k = keyForRow(row, kind, charId);
  if (!k || k === 'idle' || k === 'walk') return 2400;
  return seqMs(onceSeq(k, frames, charId));
}

/* ───────── 播放器：记住现在放的是哪一行、从什么时候开始 ───────── */

export interface StepIn {
  charId: string;
  row: number;
  /** 某行有几帧 */
  frames: (r: number) => number;
  now: number;
  kind?: 'std' | 'free' | 'codex';
  /** 「放一遍」：从 t0 起放这一行的 onceSeq（单击、动作菜单、闲着自己放） */
  once?: { t0: number };
  /** 强制用哪张时长表（闲置分级用「想事情/犯困」行但放得更慢） */
  key?: ClipKey;
  /** 关掉 = 和以前一样（固定帧时长、硬切） */
  smooth?: boolean;
}

export interface StepOut {
  row: number;
  /** null = 待机行，调用方自己画呼吸 */
  col: number | null;
  /** 刚换了行（调用方淡入一下） */
  switched: boolean;
}

export class RowPlayer {
  row = -1;
  t0 = 0;
  key: ClipKey | null = null;
  once = false;
  private seq: Seq | null = null;
  private seqKey = '';
  private exit: { row: number; seq: Seq; t0: number } | null = null;

  reset() { this.row = -1; this.exit = null; this.seq = null; }

  step(o: StepIn): StepOut {
    const smooth = o.smooth !== false;
    const kind = o.kind || 'std';
    let switched = false;
    const key = o.key || keyForRow(o.row, kind, o.charId);
    const t0want = o.once ? o.once.t0 : null;
    if (o.row !== this.row || (t0want != null && t0want !== this.t0) || key !== this.key) {
      // 状态动作（不是「放一遍」）回待机：先放退出段（干活 → 坐回来，犯困 → 抬起头）
      if (smooth && this.row > 0 && o.row === 0 && !this.once && this.key && this.key !== 'walk' && this.key !== 'drag' && this.key !== 'dragCalm' && o.now - this.t0 > 400) {
        const s = outSeq(this.key, o.frames(this.row), o.charId);
        if (s.length) this.exit = { row: this.row, seq: s, t0: o.now };
      } else this.exit = null;
      this.row = o.row;
      this.key = key;
      this.once = !!o.once;
      this.t0 = t0want ?? o.now;
      this.seq = null;
      switched = true;
    }
    if (this.exit) {
      const s = sampleSeq(this.exit.seq, o.now - this.exit.t0);
      if (!s.done && o.row === 0) return { row: this.exit.row, col: s.col, switched: false };
      this.exit = null;
      switched = true;
    }
    const n = Math.max(1, o.frames(o.row));
    if (o.row === 0 && key === 'idle') return { row: 0, col: null, switched };
    const el = o.now - this.t0;
    if (!smooth || !key) {
      const per = o.row === 6 || o.row === 7 ? 380 : 150;
      return { row: o.row, col: Math.floor(el / per) % n, switched };
    }
    if (this.once && key !== 'walk' && key !== 'idle') {
      const sk = `${key}|${n}|${o.charId}`;
      if (!this.seq || this.seqKey !== sk) { this.seq = onceSeq(key, n, o.charId); this.seqKey = sk; }
      return { row: o.row, col: sampleSeq(this.seq, el).col, switched };
    }
    return { row: o.row, col: loopCol(key, n, el, o.charId), switched };
  }
}

/* ───────── 走路：起步 / 循环 / 停下，位移跟着帧走 ───────── */

export interface WalkPlan {
  /** 每段：[格, 毫秒, 这一帧往前挪多少 CSS 像素] */
  start: Array<[number, number, number]>;
  loop: Array<[number, number, number]>;
  stop: Array<[number, number, number]>;
}

/**
 * 一行走路图（一般 8 帧 = 两步）。速度 speed（CSS 像素/秒）保持和以前一样的速度感；
 * 每帧挪的距离不均匀：迈腿那两格挪得多、两脚着地那格挪得少（一圈加起来 = 速度 × 一圈时长），所以脚不打滑。
 * 起步：前两帧慢一点、挪得少；停下：再走半步、一格比一格挪得少，最后回待机。
 */
export function walkPlan(n: number, speed: number, charId = ''): WalkPlan {
  const N = Math.max(2, n);
  const ms = clipDef('walk', charId).base;
  // 一步（半圈）里：着地 0.6 → 迈腿 1.3 → 1.3 → 收腿 0.8 的权重
  const half = Math.max(1, Math.floor(N / 2));
  const shape = (i: number) => {
    const p = (i % half) / half; // 0..1
    return 0.6 + 0.75 * Math.sin(Math.PI * Math.min(1, p + 0.5 / half));
  };
  const w = Array.from({ length: N }, (_, i) => shape(i));
  const sum = w.reduce((a, b) => a + b, 0);
  const lapPx = speed * (ms * N) / 1000;
  const adv = w.map((x) => (x / sum) * lapPx);
  const loop: WalkPlan['loop'] = adv.map((a, i) => [i, ms, a]);
  const start: WalkPlan['start'] = [[0, Math.round(ms * 1.5), adv[0] * 0.3], [1, Math.round(ms * 1.25), adv[1] * 0.6]];
  // 停下：再走两三格（格号是「接着当前格往后数第几格」，用负数 -1、-2… 表示），挪动是那一格正常挪动的几成，逐格减少
  const stop: WalkPlan['stop'] = [];
  const k = Math.min(3, half);
  for (let j = 0; j < k; j++) stop.push([-1 - j, Math.round(ms * (1.2 + j * 0.25)), 0.55 - j * 0.2]);
  return { start, loop, stop };
}

/* ───────── 待机：加权随机、不连着两次一样、隔几次才许再放、大动作限频 ───────── */

export interface PoolItem<T> {
  v: T;
  /** 权重 */
  w: number;
  /** 放过之后，至少隔几次别的才许再放（0 = 只要不是紧挨着就行） */
  gap?: number;
  /** 大动作：两次之间至少隔多少毫秒 */
  capMs?: number;
}

export class Picker<T> {
  private hist: T[] = [];
  private at = new Map<T, number>();
  constructor(private rnd: () => number = Math.random) {}
  get last(): T | undefined { return this.hist[this.hist.length - 1]; }
  pick(items: PoolItem<T>[], now: number): T | null {
    if (!items.length) return null;
    const ok = (it: PoolItem<T>, strict: boolean) => {
      if (items.length > 1 && it.v === this.last) return false;
      if (!strict) return true;
      const g = it.gap ?? 0;
      if (g > 0 && this.hist.slice(-1 - g).includes(it.v)) return false;
      if (it.capMs && now - (this.at.get(it.v) ?? -1e12) < it.capMs) return false;
      return true;
    };
    let pool = items.filter((it) => ok(it, true));
    // 都在冷却：只要求别和上一次一样，但大动作的限频不放松
    if (!pool.length) pool = items.filter((it) => ok(it, false) && !(it.capMs && now - (this.at.get(it.v) ?? -1e12) < it.capMs));
    if (!pool.length) pool = items.filter((it) => ok(it, false));
    if (!pool.length) pool = items;
    const tot = pool.reduce((a, it) => a + Math.max(0, it.w), 0) || 1;
    let x = this.rnd() * tot;
    let v = pool[pool.length - 1].v;
    for (const it of pool) { x -= Math.max(0, it.w); if (x < 0) { v = it.v; break; } }
    this.hist.push(v);
    if (this.hist.length > 12) this.hist.shift();
    this.at.set(v, now);
    return v;
  }
}

/** 闲置分级：用户多久没动键盘鼠标 → 0 平时 / 1 发呆 / 2 打盹 / 3 睡着 */
export const IDLE_TIER_MS = [60_000, 150_000, 330_000];
export function idleTier(idleMs: number): 0 | 1 | 2 | 3 {
  return idleMs >= IDLE_TIER_MS[2] ? 3 : idleMs >= IDLE_TIER_MS[1] ? 2 : idleMs >= IDLE_TIER_MS[0] ? 1 : 0;
}
