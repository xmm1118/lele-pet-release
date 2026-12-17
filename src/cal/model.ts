/**
 * 胶囊周/月日历（2026-12-12）的数据层：五类怎么认、固定日程怎么展开、拖动/新增/撤销怎么改数据。
 * 五类：
 *   fixed    固定日程（d.fixed，不算待办；日期 + 起止时间，可每周/双周/每月重复，只存一行，显示时展开）
 *   timed    定时待办（日期 + 开始/结束）
 *   dated    只定日期的待办（有日期没开始时间）
 *   deadline 截止型（只有计划结束：截止日插 🚩，前 3 天变橙）
 *   plan     周计划 / 月计划（周视图 / 月视图最上面一条）
 *   loose    未排期（右侧收纳栏）
 * 飞书「计划」表：只定日期 = 日计划 + 日期、没有计划开始；定时 = 日期 + 计划开始/结束；截止 = 只填计划结束；
 * 固定日程多「类型」「重复」两列（缺列时只存本机，见 sync/feishu.ts）。
 */
import { isOpenTodo, newId, nowMs, type CalRepeat, type StoreData, type TodoItem } from '../store';

export type CalKind = 'fixed' | 'timed' | 'dated' | 'deadline' | 'plan' | 'loose';
export const KIND_NAME: Record<Exclude<CalKind, 'loose'>, string> = { fixed: '固定日程', timed: '定时待办', dated: '只定日期', deadline: '截止', plan: '周/月计划' };
export const DAY = 86400000;
const p2 = (n: number) => String(n).padStart(2, '0');
export const day0 = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const addDays = (ms: number, n: number) => { const d = new Date(ms); d.setDate(d.getDate() + n); return d.getTime(); };
export const dkey = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
export const fromKey = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
export const hm = (ms: number) => { const d = new Date(ms); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
export const minOf = (ms: number) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };
export const WD = ['日', '一', '二', '三', '四', '五', '六'];

/** 这一周的第一天（周一或周日开头） */
export function weekStart(ms: number, sunday = false): number {
  const d = day0(ms);
  const wd = new Date(d).getDay();
  return addDays(d, -(sunday ? wd : (wd + 6) % 7));
}

const PLANISH = /(这|本|下)(个)?(周|星期|礼拜|月)|月底|月内|周末前/;

/** 一条待办在日历上算哪一类 */
export function kindOf(t: TodoItem): CalKind {
  if (t.sched === 'fixed') return 'fixed';
  const when = t.planStart ?? t.due;
  const isPlanKind = t.kind === '周计划' || t.kind === '月计划';
  if (isPlanKind && (t.rangeStart != null || when == null || PLANISH.test(t.raw || ''))) return 'plan';
  if (!t.kind && when != null && !t.hasTime && PLANISH.test(t.raw || '') && !t.isDeadline) return 'plan';
  if (t.isDeadline && t.due != null && !t.hasTime) return 'deadline';
  if (isPlanKind && t.due != null) return 'deadline';
  if (when == null) return 'loose';
  if (t.hasTime) return 'timed';
  return 'dated';
}

/** 周 / 月计划覆盖哪段：[开始, 结束]（没日期的算这周 / 这个月） */
export function planSpan(t: TodoItem): { month: boolean; s: number; e: number } {
  const month = t.kind === '月计划' || (!t.kind && /月/.test(t.raw || ''));
  const ref = t.due ?? t.rangeStart ?? nowMs();
  if (month) {
    const d = new Date(t.rangeStart ?? ref);
    const s = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    return { month, s, e: t.due ?? new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() - 1 };
  }
  const s = t.rangeStart ?? weekStart(ref);
  return { month, s, e: t.due ?? addDays(s, 7) - 1 };
}

/** 一次出现（固定日程每周一次就是好几次） */
export interface Occ {
  t: TodoItem;
  kind: CalKind;
  /** 哪天（0 点） */
  day: number;
  s?: number;
  e?: number;
  /** id@日期 */
  key: string;
}

const durOf = (t: TodoItem) => Math.max(15, t.estMinutes || 60) * 60000;
export function timedSpan(t: TodoItem): [number, number] {
  const s = t.planStart ?? t.due!;
  const e = t.planEnd && t.planEnd > s ? t.planEnd : s + durOf(t);
  return [s, e];
}

/** 固定日程在 [a, b) 里出现的那几天 */
export function expandFixed(t: TodoItem, a: number, b: number): Occ[] {
  const base = t.planStart ?? t.due;
  if (base == null) return [];
  const [s0, e0] = timedSpan(t);
  const len = e0 - s0;
  const r = t.repeat || { every: 'none' };
  const skip = new Set(r.skip || []);
  const until = r.until != null ? day0(r.until) + DAY - 1 : Infinity;
  const out: Occ[] = [];
  const push = (s: number) => {
    const day = day0(s);
    if (day < a || day >= b || s > until || skip.has(dkey(day))) return;
    out.push({ t, kind: 'fixed', day, s, e: s + len, key: `${t.id}@${dkey(day)}` });
  };
  if (r.every === 'none') { push(s0); return out; }
  const o = new Date(s0);
  if (r.every === 'month') {
    const dom = o.getDate();
    const start = new Date(a);
    let y = start.getFullYear(), m = start.getMonth() - 1;
    for (let i = 0; i < 16; i++, m++) {
      const d = new Date(y, m, dom, o.getHours(), o.getMinutes());
      if (d.getDate() !== dom) continue;            // 31 号的月份没有就跳过
      if (d.getTime() < s0) continue;
      if (d.getTime() >= b) break;
      push(d.getTime());
    }
    return out;
  }
  const step = r.every === '2week' ? 14 : 7;
  // 从第一次往后数到 a 附近（按日历天数算，躲开夏令时）
  const d0 = day0(s0);
  let n = Math.max(0, Math.floor((day0(a) - d0) / DAY / step) - 1);
  for (let i = 0; i < 60; i++, n++) {
    const d = new Date(addDays(d0, n * step));
    d.setHours(o.getHours(), o.getMinutes(), 0, 0);
    const s = d.getTime();
    if (s < s0) continue;
    if (day0(s) >= b) break;
    push(s);
  }
  return out;
}

/** [a, b) 里所有要画的：固定日程展开、待办按类放好（未排期不在里面） */
export function occurrences(d: StoreData, a: number, b: number): Occ[] {
  const out: Occ[] = [];
  for (const f of d.fixed || []) if (f.status !== '已取消') out.push(...expandFixed(f, a, b));
  for (const t of d.todos) {
    if (t.trial || t.status === '已取消') continue;
    const k = kindOf(t);
    if (k === 'loose' || k === 'plan') continue;
    if (k === 'timed') {
      const [s, e] = timedSpan(t);
      const day = day0(s);
      if (day >= a && day < b) out.push({ t, kind: k, day, s, e, key: `${t.id}@${dkey(day)}` });
    } else {
      const day = day0(t.due ?? t.planStart!);
      if (day >= a && day < b) out.push({ t, kind: k, day, key: `${t.id}@${dkey(day)}` });
    }
  }
  return out.sort((x, y) => (x.s ?? x.day) - (y.s ?? y.day));
}

export function plansIn(d: StoreData, a: number, b: number, month: boolean): TodoItem[] {
  return d.todos.filter((t) => !t.trial && isOpenTodo(t) && kindOf(t) === 'plan').filter((t) => {
    const sp = planSpan(t);
    return sp.month === month && sp.s < b && sp.e >= a;
  });
}

export function looseTodos(d: StoreData): TodoItem[] {
  return d.todos.filter((t) => !t.trial && isOpenTodo(t) && kindOf(t) === 'loose').sort((a, b) => b.createdAt - a.createdAt);
}

/** 同一天有时间的块：重叠的并排（lane / lanes），ovl = 和别的块撞了 */
export function layoutDay(xs: Occ[]): Map<string, { lane: number; lanes: number; ovl: boolean }> {
  const res = new Map<string, { lane: number; lanes: number; ovl: boolean }>();
  const list = xs.filter((x) => x.s != null).sort((a, b) => a.s! - b.s! || b.e! - a.e!);
  let group: Occ[] = [];
  let gEnd = -Infinity;
  const flush = () => {
    const lanesEnd: number[] = [];
    const lane = new Map<string, number>();
    for (const x of group) {
      let i = lanesEnd.findIndex((e) => e <= x.s!);
      if (i < 0) { i = lanesEnd.length; lanesEnd.push(0); }
      lanesEnd[i] = x.e!;
      lane.set(x.key, i);
    }
    for (const x of group) res.set(x.key, { lane: lane.get(x.key)!, lanes: lanesEnd.length, ovl: lanesEnd.length > 1 });
    group = [];
  };
  for (const x of list) {
    if (group.length && x.s! >= gEnd) flush();
    group.push(x);
    gEnd = group.length === 1 ? x.e! : Math.max(gEnd, x.e!);
  }
  if (group.length) flush();
  return res;
}

/* ───────── 重复规则 ↔ 飞书「重复」文字 ───────── */
const EVERY_NAME: Record<CalRepeat['every'], string> = { none: '不重复', week: '每周', '2week': '双周', month: '每月' };
export const everyName = (r?: CalRepeat) => EVERY_NAME[r?.every || 'none'];
export function repeatText(r?: CalRepeat): string {
  const parts = [everyName(r)];
  if (r?.until) parts.push(`至${dkey(r.until)}`);
  if (r?.skip?.length) parts.push(`跳过${r.skip.join(',')}`);
  return parts.join(';');
}
export function parseRepeat(s: string): CalRepeat {
  const t = String(s || '');
  const every: CalRepeat['every'] = /双周|隔周|每两周/.test(t) ? '2week' : /每月/.test(t) ? 'month' : /每周|每星期/.test(t) ? 'week' : 'none';
  const u = t.match(/至\s*(\d{4})-(\d{1,2})-(\d{1,2})/);
  const sk = t.match(/跳过([\d,\-，\s]+)/);
  return {
    every,
    until: u ? new Date(+u[1], +u[2] - 1, +u[3]).getTime() : null,
    skip: sk ? sk[1].split(/[,，\s]+/).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)) : [],
  };
}

/* ───────── 改数据（都在 mutate 里调） ───────── */
type Snap = Pick<TodoItem, 'due' | 'hasTime' | 'isDeadline' | 'planStart' | 'planEnd' | 'kind' | 'noDate' | 'estMinutes' | 'rangeStart'>;
const SNAP_KEYS: (keyof Snap)[] = ['due', 'hasTime', 'isDeadline', 'planStart', 'planEnd', 'kind', 'noDate', 'estMinutes', 'rangeStart'];
export function snap(t: TodoItem): Snap { const o = {} as Record<string, unknown>; for (const k of SNAP_KEYS) o[k] = t[k]; return o as Snap; }
export function restore(t: TodoItem, s: Snap) { for (const k of SNAP_KEYS) (t as unknown as Record<string, unknown>)[k] = s[k]; touch(t); }
function touch(t: TodoItem) { t.feishuDirty = true; t.reminded = []; }

/** 只定日期：去掉时间，日期定到 day */
export function setDateOnly(t: TodoItem, day: number) {
  const wasDeadline = kindOf(t) === 'deadline';
  t.hasTime = false;
  t.planStart = null;
  t.planEnd = null;
  t.noDate = false;
  t.due = day0(day) + 23 * 3600000 + 59 * 60000;
  if (!wasDeadline) { t.kind = '日计划'; t.isDeadline = false; t.rangeStart = null; }
  touch(t);
}
/** 换天：有时间的保留几点，没时间的仍只定日期 / 截止 */
export function moveToDay(t: TodoItem, day: number) {
  const k = kindOf(t);
  if (k === 'timed') {
    const [s, e] = timedSpan(t);
    const shift = day0(day) - day0(s);
    setTime(t, s + shift, e + shift);
  } else setDateOnly(t, day);
}
/** 定时间：s~e */
export function setTime(t: TodoItem, s: number, e: number) {
  t.planStart = s;
  t.planEnd = e;
  t.due = s;
  t.hasTime = true;
  t.isDeadline = false;
  t.noDate = false;
  t.kind = '日计划';
  t.rangeStart = null;
  if (!t.estMinutes) t.estMinutes = Math.round((e - s) / 60000);
  touch(t);
}

/** 这一天的固定日程有没有撞上 [s, e) */
export function clashFixed(d: StoreData, s: number, e: number, exceptId = ''): Occ | null {
  const day = day0(s);
  return occurrences(d, day, day + DAY).find((o) => o.kind === 'fixed' && o.t.id !== exceptId && o.s! < e && o.e! > s) || null;
}

/** 新建一条固定日程（放 d.fixed） */
export function newFixed(title: string, s: number, e: number, repeat: CalRepeat, cat = '工作'): TodoItem {
  return {
    id: newId('fix'), title, mode: null, cat, due: s, hasTime: true, isDeadline: false, priority: '中', status: '待办',
    estMinutes: Math.round((e - s) / 60000), planStart: s, planEnd: e, doneAt: null, raw: title, createdAt: nowMs(),
    kind: '日计划', sched: 'fixed', repeat, feishuDirty: true,
  };
}

/* ───────── 一句话：「每周二8点工程制图」「隔周三14:00-15:30 组会」「每月5号 交月报」 ───────── */
const CN: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0, 七: 0 };
export interface FixedGuess { every: CalRepeat['every']; rest: string; wd?: number; dom?: number; endH?: number; endM?: number }
export function guessRepeat(text: string): FixedGuess | null {
  const t = text.trim();
  let m = t.match(/^(?:每|逢)(两|隔)?(?:个)?(?:周|星期|礼拜)([一二三四五六日天七])/) || t.match(/^(隔|双)周([一二三四五六日天七])/);
  if (m) {
    const every = m[1] ? '2week' : /^(隔|双)周/.test(t) ? '2week' : 'week';
    return { every, wd: CN[m[2]], rest: t.slice(m[0].length), ...endTime(t) };
  }
  m = t.match(/^每(?:个)?月\s*(\d{1,2})\s*(?:号|日)/);
  if (m) return { every: 'month', dom: +m[1], rest: t.slice(m[0].length), ...endTime(t) };
  return null;
}
function endTime(t: string): { endH?: number; endM?: number } {
  const m = t.match(/(\d{1,2})\s*[:：点]\s*(\d{1,2}|半)?\s*(?:分)?\s*(?:到|至|-|—|–|~|～)\s*(\d{1,2})\s*(?:[:：点]\s*(\d{1,2}|半)?)?/);
  if (!m) return {};
  return { endH: +m[3], endM: m[4] === '半' ? 30 : m[4] ? +m[4] : 0 };
}
/** 去掉「到9点半」这类结束时间，免得被当成标题 */
export function stripEnd(t: string): string {
  return t.replace(/\s*(?:到|至|-|—|–|~|～)\s*\d{1,2}\s*(?:[:：点]\s*(?:\d{1,2}|半)?)?\s*(?:分)?/, ' ');
}
