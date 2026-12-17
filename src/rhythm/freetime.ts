/**
 * 空闲时间：飞书「固定时间」表（睡眠、吃饭、通勤、固定日程；同手机端 LeleBenchData.pullFixed 的字段）
 * + 当天有具体时间的待办/日程（会议、上课）→ 算出一天里空着的段。
 * 「帮我安排今天」（assistant/planner.ts）用 planBusy() 当忙碌时段；rhythmA 的「早上挑一件」用 freeSlots()。
 */
import type { BusyBlock } from '../assistant/planner';
import { getStore, isOpenTodo, type StoreData, type TodoItem } from '../store';
import { day0, listAll, list, minOf, num, rb, rbMut, rhythmReady, txt, type FixedRow } from './base';

const WD = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
/** 手机端没同步过固定时间时的默认值 */
const DEFAULT_FIXED: FixedRow[] = [
  { name: '睡眠', type: '睡眠', days: [], start: '23:30', end: '07:00', from: 0, to: 0 },
  { name: '早饭', type: '饮食', days: [], start: '07:30', end: '08:00', from: 0, to: 0 },
  { name: '午饭', type: '饮食', days: [], start: '12:00', end: '13:00', from: 0, to: 0 },
  { name: '晚饭', type: '饮食', days: [], start: '18:00', end: '19:00', from: 0, to: 0 },
];

export interface FreeSlot { start: number; end: number; min: number }

let pulling: Promise<FixedRow[]> | null = null;
/** 从飞书拉整张固定时间表，存本机（6 小时内不重复拉，force 强制） */
export function refreshFixed(force = false): Promise<FixedRow[]> {
  const r = rb();
  if (!force && r.fixed && r.fixedAt && Date.now() - r.fixedAt < 6 * 3600_000) return Promise.resolve(r.fixed);
  if (!rhythmReady()) return Promise.resolve(r.fixed || []);
  pulling ||= (async () => {
    const rows = (await listAll('fixedTableId', 1)).map(({ f }) => ({
      name: txt(f['名称']).trim() || txt(f['类型']), type: txt(f['类型']), days: list(f['星期']),
      start: txt(f['开始']).trim(), end: txt(f['结束']).trim(), from: num(f['生效起']), to: num(f['生效止']),
    })).filter((x) => minOf(x.start, -1) >= 0 && minOf(x.end, -1) >= 0);
    await rbMut((x) => { x.fixed = rows; x.fixedAt = Date.now(); });
    return rows;
  })().finally(() => { pulling = null; });
  return pulling;
}

/** 某天用得上的固定时间（看星期、生效起止） */
export function fixedFor(date: number, rows: FixedRow[] = rb().fixed?.length ? rb().fixed! : DEFAULT_FIXED): FixedRow[] {
  const d0 = day0(date);
  const wd = WD[new Date(d0).getDay()];
  return rows.filter((r) => (!r.days.length || r.days.includes(wd)) && !(r.from > 0 && d0 + 86400000 <= day0(r.from)) && !(r.to > 0 && d0 > day0(r.to)));
}

/** 固定时间 → 当天的忙碌段（跨夜的拆成两段：今天夜里那段 + 凌晨那段） */
export function fixedBusy(date: number): BusyBlock[] {
  const d0 = day0(date);
  const out: BusyBlock[] = [];
  for (const r of fixedFor(date)) {
    const s = minOf(r.start), e = minOf(r.end);
    if (e > s) out.push({ title: r.name, start: d0 + s * 60000, end: d0 + e * 60000 });
    else { out.push({ title: r.name, start: d0 + s * 60000, end: d0 + 1440 * 60000 }); out.push({ title: r.name, start: d0, end: d0 + e * 60000 }); }
  }
  return out;
}

/** 这件待办在那天有具体时间（会议、上课、已排好的事） */
export function timedOn(t: TodoItem, date: number): BusyBlock | null {
  const s = t.planStart ?? (t.hasTime && !t.isDeadline ? t.due : null);
  if (s == null || day0(s) !== day0(date)) return null;
  const e = t.planEnd && t.planEnd > s ? t.planEnd : s + (t.estMinutes && t.estMinutes > 0 ? t.estMinutes : 60) * 60000;
  return { title: t.title, start: s, end: e };
}
export const isTimedToday = (t: TodoItem, now: Date | number = Date.now()) => !!timedOn(t, +now);

/** 「帮我安排今天」的忙碌时段：固定时间 + 今天有具体时间的待办（同步用本机缓存；顺手在后台刷新固定时间） */
export function planBusy(d: StoreData = getStore(), now: Date | number = Date.now()): BusyBlock[] {
  void refreshFixed().catch(() => []);
  const day = +now;
  const todo = d.todos.filter((t) => isOpenTodo(t) && !t.trial).map((t) => timedOn(t, day)).filter((x): x is BusyBlock => !!x);
  return [...fixedBusy(day), ...todo].sort((a, b) => a.start - b.start);
}

function slotsOf(day: number, busy: BusyBlock[], from: number, minLen: number): FreeSlot[] {
  const d0 = day0(day), dEnd = d0 + 86400000;
  const bs = busy.map((b) => ({ s: Math.max(d0, b.start), e: Math.min(dEnd, b.end) })).filter((b) => b.e > b.s).sort((a, b) => a.s - b.s);
  const out: FreeSlot[] = [];
  let cur = Math.max(d0, from);
  for (const b of bs) {
    if (b.s > cur) out.push({ start: cur, end: b.s, min: Math.round((b.s - cur) / 60000) });
    cur = Math.max(cur, b.e);
  }
  if (cur < dEnd) out.push({ start: cur, end: dEnd, min: Math.round((dEnd - cur) / 60000) });
  return out.filter((x) => x.min >= minLen);
}

/**
 * 某天空着的时间段（去掉固定时间、那天有具体时间的待办/日程、extraBusy）。今天从现在（取整到 5 分钟）算起。
 * 默认只留 ≥ 15 分钟的段。固定时间 6 小时内拉过就用缓存，拉不到用本机缓存/默认值。
 */
export async function freeSlots(date: Date | number = Date.now(), opts: { minLen?: number; extraBusy?: { start: number; end: number }[] } = {}): Promise<FreeSlot[]> {
  try { await refreshFixed(); } catch { /* 用缓存 */ }
  return freeSlotsCached(date, opts);
}

/** 同上，不联网（只用本机缓存） */
export function freeSlotsCached(date: Date | number = Date.now(), opts: { minLen?: number; extraBusy?: { start: number; end: number }[] } = {}): FreeSlot[] {
  const day = +date;
  const now = Date.now();
  const from = day0(day) === day0(now) ? Math.ceil(now / 300000) * 300000 : day0(day);
  const busy = [...planBusyNoRefresh(day), ...(opts.extraBusy || []).map((b) => ({ title: '', ...b }))];
  return slotsOf(day, busy, from, opts.minLen ?? 15);
}

function planBusyNoRefresh(day: number): BusyBlock[] {
  const d = getStore();
  return [...fixedBusy(day), ...d.todos.filter((t) => isOpenTodo(t) && !t.trial).map((t) => timedOn(t, day)).filter((x): x is BusyBlock => !!x)];
}
