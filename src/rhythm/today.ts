/**
 * 今天的安排（2026-12-04，照手机端 android-v0.1.52.37 搬：LeleDayGrid.kt / LeleHome.kt Timeline / LeleFocusAids.kt / LeleBench）。
 * 只管算和改数据，不碰界面（界面在 src/views/today.ts，桌宠右键/胶囊在 pethook.ts）。
 * 改的是本机待办（feishuDirty），桌宠窗口的同步循环 20 秒内写回飞书「计划」表：计划开始 / 计划结束 / 预计时长 / 精力 / 推迟次数。
 * 礼物版没飞书时一样能用，只存在本机。
 */
import { isOpenTodo, mutate, getStore, nowMs, type StoreData, type TodoItem } from '../store';
import { postponeTodo, startPomo } from '../actions';
import { ENERGY } from '../sync/feishu';
import { day0 } from './base';
import { fixedBusy, timedOn } from './freetime';
import { cfgOf } from './base';

export { ENERGY };
export const SNAP = 15;
export const MIN_LEN = 5;
export const snap = (m: number) => Math.floor((m + SNAP / 2) / SNAP) * SNAP;

/** 时间轴上的一块：固定时间（不能拖）或一件计划。start/end 是当天第几分钟 */
export interface Blk { key: string; start: number; end: number; title: string; todo: TodoItem | null; fixed: boolean }
export const blkLen = (b: Blk) => b.end - b.start;
const done = (t: TodoItem | null) => !!t && t.status === '已完成';

const minIn = (ms: number, d0: number) => Math.round((ms - d0) / 60000);

/** 这件算「日计划」吗（周/月计划、截止日期不上时间轴） */
const isDay = (t: TodoItem) => (!t.kind || t.kind === '日计划') && !t.isDeadline;

export interface Today {
  blocks: Blk[];
  /** 今天有日子、没定时间的 */
  loose: TodoItem[];
  /** 没日子的（未排期），拖上来就排到今天 */
  undated: TodoItem[];
  /** 今天的计划（时间轴上的 + 今天没定时间的），算精力、估时、推迟用 */
  plans: TodoItem[];
}

export function today(d: StoreData = getStore(), now = nowMs()): Today {
  const d0 = day0(now);
  const blocks: Blk[] = [];
  fixedBusy(now).forEach((b, i) => {
    const s = Math.max(0, minIn(b.start, d0)), e = Math.min(1440, minIn(b.end, d0));
    if (e > s) blocks.push({ key: `f:${i}`, start: s, end: e, title: b.title, todo: null, fixed: true });
  });
  const loose: TodoItem[] = [], undated: TodoItem[] = [], plans: TodoItem[] = [];
  for (const t of d.todos) {
    if (t.trial || t.status === '已取消' || !isDay(t)) continue;
    const tb = timedOn(t, now);
    if (tb) {
      const s = Math.max(0, minIn(tb.start, d0));
      const e = Math.min(1440, Math.max(s + SNAP, minIn(tb.end, d0)));
      blocks.push({ key: `p:${t.id}`, start: s, end: e, title: t.title, todo: t, fixed: false });
      plans.push(t);
      continue;
    }
    if (!isOpenTodo(t)) {
      if (t.doneAt && day0(t.doneAt) === d0 && t.due != null && day0(t.due) === d0) plans.push(t);
      continue;
    }
    const v = t.planStart ?? t.due;
    if (v == null) undated.push(t);
    else if (day0(v) === d0) { loose.push(t); plans.push(t); }
  }
  return { blocks, loose, undated, plans };
}

/** 块标题：名字 · 轻/中/重 · 推了N次 · 估X 实Y（同手机 LeleHome.tag） */
export function tag(t: TodoItem): string {
  let s = t.title;
  if (t.energy) s += ` · ${ENERGY[t.energy - 1]}`;
  if ((t.pushed || 0) >= 3) s += ` · 推了${t.pushed}次`;
  if (done(t) && t.actualMin && t.estMinutes) s += ` · 估${t.estMinutes} 实${t.actualMin}`;
  return s;
}

/** [s,e) 和别的块（不含自己、不含已完成的）最早的重叠 */
export function firstOverlap(blocks: Blk[], selfKey: string, s: number, e: number): Blk | null {
  return blocks.filter((b) => b.key !== selfKey && !done(b.todo) && b.start < e && s < b.end).sort((a, b) => a.start - b.start)[0] || null;
}

/** 重叠的块并排：key → [第几列, 共几列] */
export function lanes(blocks: Blk[]): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  const sorted = [...blocks].sort((a, b) => a.start - b.start || blkLen(b) - blkLen(a));
  let cluster: [Blk, number][] = [];
  let cEnd = -Infinity;
  const ends: number[] = [];
  const flush = () => { const n = Math.max(-1, ...cluster.map((x) => x[1])) + 1; cluster.forEach(([b, l]) => out.set(b.key, [l, n])); cluster = []; ends.length = 0; };
  for (const b of sorted) {
    if (cluster.length && b.start >= cEnd) { flush(); cEnd = -Infinity; }
    let lane = ends.findIndex((e) => e <= b.start);
    if (lane < 0) { ends.push(b.end); lane = ends.length - 1; } else ends[lane] = b.end;
    cluster.push([b, lane]);
    cEnd = Math.max(cEnd, b.end);
  }
  if (cluster.length) flush();
  return out;
}

/**
 * 拖完写回：今天 startMin 开始、minutes 分钟（计划开始/计划结束/预计时长）。
 * 已经过点没做、又往后挪：推迟次数 +1（同手机 LeleHome save 的 missed）。
 */
export async function movePlan(id: string, startMin: number, minutes: number) {
  const now = nowMs();
  const d0 = day0(now);
  const nowMin = minIn(now, d0);
  await mutate((d) => {
    const t = d.todos.find((x) => x.id === id);
    if (!t) return;
    const old = timedOn(t, now);
    const oldS = old ? minIn(old.start, d0) : -1, oldE = old ? minIn(old.end, d0) : -1;
    const missed = isOpenTodo(t) && old != null && oldE <= nowMin && startMin > oldS;
    const st = d0 + startMin * 60000;
    t.planStart = st;
    t.planEnd = st + minutes * 60000;
    t.estMinutes = minutes;
    t.due = st;
    t.hasTime = true;
    t.isDeadline = false;
    if (!t.kind) t.kind = '日计划';
    t.reminded = [];
    if (missed) t.pushed = (t.pushed || 0) + 1;
    t.feishuDirty = true;
  });
}

export async function setEnergy(id: string, level: number) {
  await mutate((d) => {
    const t = d.todos.find((x) => x.id === id);
    if (!t) return;
    t.energy = level >= 1 && level <= 3 ? level : undefined;
    t.feishuDirty = true;
  });
}

/* ───────── 精力额度（Structured 式）：轻 1 / 中 2 / 重 3，一天上限默认 10 ───────── */
export const energyCap = () => Math.max(3, Math.min(30, Math.round(cfgOf().energyCap || 10)));
export const energyUsed = (plans: TodoItem[]) => plans.reduce((a, t) => a + (t.energy || 0), 0);

/** 推了 3 次以上、还没做完的 */
export const stuck = (plans: TodoItem[]) => plans.filter((t) => (t.pushed || 0) >= 3 && isOpenTodo(t));

/** 估时对照：做完、有预计和实际的 ≥2 件时，实际比预计多/少用百分比 */
export function estimate(plans: TodoItem[]): { n: number; pct: number; text: string } | null {
  const est = plans.filter((t) => done(t) && (t.actualMin || 0) > 0 && (t.estMinutes || 0) > 0);
  if (est.length < 2) return null;
  const a = est.reduce((x, t) => x + t.actualMin!, 0), e = est.reduce((x, t) => x + t.estMinutes!, 0);
  const pct = Math.round(((a - e) * 100) / e);
  const text = pct > 10 ? `估时：实际比预计多用了 ${pct}%，下次排时间留宽一点` : pct < -10 ? `估时：比预计快了 ${-pct}%` : '估时挺准';
  return { n: est.length, pct, text };
}

/* ───────── 现在做这件（ControlledChaos 式）：当前时段 > 下一件 > 没定时间里最轻的 ───────── */
export function nowPick(t: Today = today(), now = nowMs()): { todo: TodoItem; minutes: number; why: string } | null {
  const nm = minIn(now, day0(now));
  const open = t.blocks.filter((b) => b.todo && isOpenTodo(b.todo));
  const cur = open.find((b) => b.start <= nm && nm < Math.max(b.end, b.start + SNAP));
  const next = open.filter((b) => b.start > nm).sort((a, b) => a.start - b.start)[0];
  const light = [...t.loose, ...t.undated].filter(isOpenTodo).sort((a, b) => (a.energy || 2) - (b.energy || 2))[0];
  const todo = cur?.todo || next?.todo || light;
  if (!todo) return null;
  const est = todo.estMinutes || 0;
  return { todo, minutes: est >= 5 && est <= 25 ? est : 25, why: cur ? '正在这个时间段' : next ? '下一件' : '没定时间里最轻的' };
}

/** 「专注 N 分」：开一轮番茄（走 actions.startPomo，桌宠/计时屏/手机都跟着这份数据） */
export async function focusOn(title: string, minutes: number) {
  const m = Math.max(5, Math.min(25, Math.round(minutes || 25)));
  await startPomo(m, title);
}

/* ───────── 收工（Llama Life 式）：今天没做完的挪到明天同一时间，推迟次数 +1 ───────── */
export async function carryToTomorrow(ids: string[]): Promise<number> {
  const tm = new Date(nowMs() + 86400000);
  for (const id of ids) await postponeTodo(id, tm); // 日期、计划开始/结束 +1 天，推迟次数 +1
  return ids.length;
}
export const unfinishedToday = (t: Today = today()) => t.plans.filter(isOpenTodo);

export const hm = (m: number) => (m >= 1440 ? '24:00' : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
