/**
 * 时间都去哪了（2026-12-15，思路参考 Patina 的「今天 / 历史 / 数据」页，MIT，代码是自己写的，见 THIRD_PARTY_NOTICES.md）：
 * 把专注监测记下的片段（monitor.ts 的 focus.segs，只存今天）按天汇总成一小份（focusDays），
 * 记录页的分类占比、每小时柱、常用应用、时间线、年度热力图，胶囊里「过去一小时」都从这里取。
 * 番茄钟用现有的 stats[日期].focusMin/rounds 和账本里带 pomoMin 的那几笔。
 * 只读数据、不碰界面；离开电脑（away）不算进活跃时长。
 */
import { BUILTIN_RULES, type FocusKind, type FocusRule, type FocusSeg } from './monitor';
import { isoDay, nowMs, type StoreData } from './store';

/** 一天的汇总：c 每类分钟；a 每个软件 {分钟, 类}；h 每类 24 个小时的分钟；t 时间线 [开始分, 结束分, 类]（只留最近 31 天）；k 每类对应的 kind */
export interface DayRoll {
  c: Record<string, number>;
  a: Record<string, { m: number; c: string }>;
  h?: Record<string, number[]>;
  t?: [number, number, string][];
  k?: Record<string, FocusKind>;
}
type WithFocus = StoreData & { focus?: { day: string; segs: FocusSeg[] }; focusDays?: Record<string, DayRoll>; focusRules?: FocusRule[] };

export const AWAY = '离开电脑';
export const UNCAT = '未分类';
/** 内置几类的颜色（深浅底都看得清）；她自己加的规则按 kind 上色 */
const CAT_COLOR: Record<string, string> = {
  'AI 助手 / agent': '#8b6fd6',
  写代码: '#3f86c9',
  '文档 / 文献': '#3ea5a0',
  '设计 / 画图': '#d48a45',
  '办公 / 教学': '#5f9f4f',
  聊天沟通: '#d9a92e',
  '刷视频 / 娱乐': '#dd5f70',
  [UNCAT]: '#9aa0a8',
  [AWAY]: '#c9c6bb',
};
const KIND_COLOR: Record<FocusKind, string> = { work: '#4f8fc0', agent: '#8b6fd6', neutral: '#c9a13a', distract: '#dd5f70', away: '#c9c6bb' };
const EXTRA = ['#2f9e8f', '#b4699e', '#7f8f3a', '#c2703d', '#5a7fd0', '#a08a5a'];

export function catColor(cat: string, kind?: FocusKind): string {
  if (CAT_COLOR[cat]) return CAT_COLOR[cat];
  if (kind && kind !== 'neutral') return KIND_COLOR[kind];
  let h = 0;
  for (const ch of cat) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return EXTRA[h % EXTRA.length];
}

/** 片段属于哪一类：命中规则就用规则的名字，没命中（label 是软件名）算「未分类」 */
export function catOf(s: { kind: FocusKind; label: string }, ruleLabels: Set<string>): string {
  if (s.kind === 'away') return AWAY;
  return ruleLabels.has(s.label) ? s.label : UNCAT;
}
export function ruleLabelSet(d: StoreData): Set<string> {
  return new Set([...BUILTIN_RULES, ...(((d as WithFocus).focusRules) || [])].map((r) => r.label));
}
export const appName = (app: string) => (app || '其他').replace(/\.exe$/i, '').replace(/^.*[\\/]/, '') || '其他';

const dayStart = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const dayKeyOf = (ms: number) => isoDay(new Date(ms));
const keyToMs = (k: string) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };

/** 把一批片段汇总进一天（片段跨零点就切开，各算各的天） */
export function rollSegs(segs: FocusSeg[], labels: Set<string>, into: Record<string, DayRoll> = {}): Record<string, DayRoll> {
  for (const s of segs) {
    let a = s.s;
    while (a < s.e) {
      const d0 = dayStart(a);
      const b = Math.min(s.e, d0 + 86_400_000);
      addPiece(into, dayKeyOf(a), d0, a, b, s, labels);
      a = b;
    }
  }
  return into;
}
function addPiece(into: Record<string, DayRoll>, key: string, d0: number, a: number, b: number, s: FocusSeg, labels: Set<string>) {
  const r = (into[key] ||= { c: {}, a: {} });
  const cat = catOf(s, labels);
  const m = (b - a) / 60000;
  if (m <= 0) return;
  (r.k ||= {})[cat] = s.kind;
  const t = (r.t ||= []);
  const sm = (a - d0) / 60000, em = (b - d0) / 60000;
  const last = t[t.length - 1];
  if (last && last[2] === cat && sm - last[1] < 1.5) last[1] = Math.max(last[1], em);
  else t.push([sm, em, cat]);
  if (cat === AWAY) return;
  r.c[cat] = (r.c[cat] || 0) + m;
  const an = appName(s.app);
  const ao = (r.a[an] ||= { m: 0, c: cat });
  ao.m += m;
  if (cat !== UNCAT) ao.c = cat;
  const h = ((r.h ||= {})[cat] ||= new Array(24).fill(0));
  let x = a;
  while (x < b) {
    const hr = new Date(x).getHours();
    const he = Math.min(b, dayStart(x) + (hr + 1) * 3_600_000);
    h[hr] += (he - x) / 60000;
    x = he;
  }
}

/** 两份同一天的汇总加在一起（存档 + 还在 focus.segs 里的） */
function mergeRoll(x: DayRoll | undefined, y: DayRoll | undefined): DayRoll | undefined {
  if (!x) return y;
  if (!y) return x;
  const o: DayRoll = { c: { ...x.c }, a: {}, h: {}, t: [...(x.t || []), ...(y.t || [])].sort((p, q) => p[0] - q[0]), k: { ...(x.k || {}), ...(y.k || {}) } };
  for (const [k, v] of Object.entries(y.c)) o.c[k] = (o.c[k] || 0) + v;
  for (const src of [x.a, y.a]) for (const [k, v] of Object.entries(src)) { const a = (o.a[k] ||= { m: 0, c: v.c }); a.m += v.m; }
  for (const src of [x.h || {}, y.h || {}]) for (const [k, v] of Object.entries(src)) { const h = (o.h![k] ||= new Array(24).fill(0)); v.forEach((n, i) => { h[i] += n; }); }
  return o;
}

/** monitor.ts 换天时调用：把旧片段压成一天一份存进 focusDays，顺手清掉太老的细节 */
export function archiveSegs(d: StoreData, segs: FocusSeg[]) {
  const x = d as WithFocus;
  if (!segs.length) return;
  const fresh = rollSegs(segs, ruleLabelSet(d));
  const days = (x.focusDays ||= {});
  for (const [k, r] of Object.entries(fresh)) {
    const m = mergeRoll(days[k], r)!;
    // 存档前把小数压一压（文件小一点）
    for (const c of Object.keys(m.c)) m.c[c] = Math.round(m.c[c] * 10) / 10;
    for (const a of Object.keys(m.a)) m.a[a].m = Math.round(m.a[a].m * 10) / 10;
    for (const h of Object.values(m.h || {})) h.forEach((n, i) => { h[i] = Math.round(n * 10) / 10; });
    m.t = (m.t || []).map(([s, e, c]) => [Math.round(s * 10) / 10, Math.round(e * 10) / 10, c] as [number, number, string]);
    // 软件只留前 30 个
    const top = Object.entries(m.a).sort((p, q) => q[1].m - p[1].m).slice(0, 30);
    m.a = Object.fromEntries(top);
    days[k] = m;
  }
  const now = nowMs();
  for (const [k, r] of Object.entries(days)) {
    const age = (now - keyToMs(k)) / 86_400_000;
    if (age > 31) delete r.t;
    if (age > 100) delete r.h;
    if (age > 800) delete days[k];
  }
}

/** 某一天的汇总（存档 + focus 里还没存档的片段） */
export function rollOf(d: StoreData, key: string, labels = ruleLabelSet(d)): DayRoll | undefined {
  const x = d as WithFocus;
  const live = x.focus?.segs?.length ? rollSegs(x.focus.segs.filter((s) => dayKeyOf(s.s) === key || dayKeyOf(s.e) === key), labels)[key] : undefined;
  return mergeRoll(x.focusDays?.[key], live);
}

/** 番茄：某天几轮、几分钟（stats）和每一轮的起止（账本 pomoMin，at 是结束时间） */
export function pomoOf(d: StoreData, key: string): { min: number; rounds: number; list: [number, number][] } {
  const s = d.stats?.[key];
  const d0 = keyToMs(key), d1 = d0 + 86_400_000;
  const list: [number, number][] = [];
  for (const e of d.ledger || []) {
    if (!e.pomoMin || e.trial) continue;
    const end = Date.parse(e.at);
    if (end >= d0 && end < d1 + e.pomoMin * 60000) list.push([Math.max(d0, end - e.pomoMin * 60000), Math.min(d1, end)]);
  }
  return { min: s?.focusMin || list.reduce((a, [p, q]) => a + (q - p) / 60000, 0), rounds: s?.rounds || list.length, list };
}

export type Range = 'day' | 'week' | 'month';
/** 范围里的每一天（key 列表）和标题；off = 往前几个单位 */
export function rangeDays(range: Range, off: number, mondayFirst = true, base = nowMs()): { keys: string[]; label: string; start: number } {
  const t = new Date(dayStart(base));
  if (range === 'day') {
    t.setDate(t.getDate() - off);
    const label = off === 0 ? '今天' : off === 1 ? '昨天' : `${t.getMonth() + 1}月${t.getDate()}日`;
    return { keys: [isoDay(t)], label, start: t.getTime() };
  }
  if (range === 'week') {
    const wd = (t.getDay() + (mondayFirst ? 6 : 0)) % 7;
    t.setDate(t.getDate() - wd - off * 7);
    const keys: string[] = [];
    const e = new Date(t);
    for (let i = 0; i < 7; i++) { keys.push(isoDay(e)); e.setDate(e.getDate() + 1); }
    e.setDate(e.getDate() - 1);
    const label = off === 0 ? '本周' : off === 1 ? '上周' : `${t.getMonth() + 1}/${t.getDate()}–${e.getMonth() + 1}/${e.getDate()}`;
    return { keys, label, start: t.getTime() };
  }
  t.setDate(1);
  t.setMonth(t.getMonth() - off);
  const keys: string[] = [];
  const e = new Date(t);
  while (e.getMonth() === t.getMonth()) { keys.push(isoDay(e)); e.setDate(e.getDate() + 1); }
  const label = off === 0 ? '本月' : off === 1 ? '上个月' : `${t.getFullYear()}年${t.getMonth() + 1}月`;
  return { keys, label, start: t.getTime() };
}

export interface RangeAgg {
  total: number;
  cats: { cat: string; min: number; color: string }[];
  apps: { app: string; cat: string; min: number; color: string }[];
  /** 每小时：每类分钟（按类排好的） */
  hours: { cat: string; v: number; color: string }[][];
  /** 每天：活跃分钟、番茄分钟 */
  days: { key: string; min: number; pomo: number }[];
  pomoMin: number;
  rounds: number;
  /** 有数据的天数（算日均用） */
  activeDays: number;
}

export function aggregate(d: StoreData, keys: string[]): RangeAgg {
  const labels = ruleLabelSet(d);
  const cats: Record<string, number> = {};
  const kinds: Record<string, FocusKind> = {};
  const apps: Record<string, { m: number; c: string }> = {};
  const hours: Record<string, number>[] = Array.from({ length: 24 }, () => ({}));
  const days: RangeAgg['days'] = [];
  let pomoMin = 0, rounds = 0, activeDays = 0;
  for (const k of keys) {
    const r = rollOf(d, k, labels);
    const p = pomoOf(d, k);
    pomoMin += p.min; rounds += p.rounds;
    let dm = 0;
    if (r) {
      for (const [c, m] of Object.entries(r.c)) { cats[c] = (cats[c] || 0) + m; dm += m; }
      Object.assign(kinds, r.k || {});
      for (const [a, v] of Object.entries(r.a)) { const o = (apps[a] ||= { m: 0, c: v.c }); o.m += v.m; if (v.c !== UNCAT) o.c = v.c; }
      for (const [c, arr] of Object.entries(r.h || {})) arr.forEach((n, i) => { if (n) hours[i][c] = (hours[i][c] || 0) + n; });
    }
    if (dm > 0.5 || p.min > 0) activeDays++;
    days.push({ key: k, min: dm, pomo: p.min });
  }
  const catList = Object.entries(cats).filter(([, m]) => m >= 0.5).sort((a, b) => b[1] - a[1]).map(([cat, min]) => ({ cat, min, color: catColor(cat, kinds[cat]) }));
  const order = new Map(catList.map((c, i) => [c.cat, i]));
  return {
    total: catList.reduce((a, c) => a + c.min, 0),
    cats: catList,
    apps: Object.entries(apps).filter(([, v]) => v.m >= 0.5).sort((a, b) => b[1].m - a[1].m).map(([app, v]) => ({ app, cat: v.c, min: v.m, color: catColor(v.c, kinds[v.c]) })),
    hours: hours.map((h) => Object.entries(h).sort((a, b) => (order.get(a[0]) ?? 99) - (order.get(b[0]) ?? 99)).map(([cat, v]) => ({ cat, v, color: catColor(cat, kinds[cat]) }))),
    days,
    pomoMin,
    rounds,
    activeDays,
  };
}

/** 一整年每天的活跃分钟（没有监测数据的那天用番茄分钟顶上）+ 番茄轮数 */
export function yearDays(d: StoreData, year: number): Map<string, { min: number; pomo: number; rounds: number }> {
  const out = new Map<string, { min: number; pomo: number; rounds: number }>();
  const labels = ruleLabelSet(d);
  const x = d as WithFocus;
  const keys = new Set<string>();
  for (const k of Object.keys(x.focusDays || {})) if (k.startsWith(`${year}-`)) keys.add(k);
  for (const k of Object.keys(d.stats || {})) if (k.startsWith(`${year}-`)) keys.add(k);
  for (const s of x.focus?.segs || []) { const k = dayKeyOf(s.s); if (k.startsWith(`${year}-`)) keys.add(k); }
  for (const e of d.ledger || []) if (e.pomoMin && !e.trial) { const k = dayKeyOf(Date.parse(e.at)); if (k.startsWith(`${year}-`)) keys.add(k); }
  for (const k of keys) {
    const r = rollOf(d, k, labels);
    const p = pomoOf(d, k);
    const m = r ? Object.values(r.c).reduce((a, b) => a + b, 0) : 0;
    if (m > 0 || p.min > 0) out.set(k, { min: m, pomo: p.min, rounds: p.rounds });
  }
  return out;
}

/** 胶囊「过去一小时」：从 since 到 now 的片段（按类上色），给 extra（还没写进存档的 pending + cur）一起算 */
export function recentPieces(d: StoreData, since: number, until: number, extra: FocusSeg[] = []): { s: number; e: number; cat: string; color: string; app: string }[] {
  const labels = ruleLabelSet(d);
  const x = d as WithFocus;
  const segs = [...(x.focus?.segs || []), ...extra].filter((s) => s.e > since && s.s < until).sort((a, b) => a.s - b.s);
  const out: { s: number; e: number; cat: string; color: string; app: string }[] = [];
  for (const s of segs) {
    const cat = catOf(s, labels);
    const last = out[out.length - 1];
    // 存档里和 cur 重叠的那段（同一段已经 flush 过一次）：从上一段结尾接着算
    const a = Math.max(since, s.s, last ? last.e : 0), b = Math.min(until, s.e);
    if (b - a < 1000) continue;
    if (last && last.cat === cat && a - last.e < 60000) { last.e = b; continue; }
    out.push({ s: a, e: b, cat, color: catColor(cat, s.kind), app: appName(s.app) });
  }
  return out;
}

/** 「3小时20分」「45分」「<1分」 */
export function fmtMin(m: number, short = false): string {
  if (m < 1) return m > 0 ? (short ? '<1m' : '<1分') : short ? '0m' : '0分';
  const h = Math.floor(m / 60), mm = Math.round(m % 60);
  if (short) return h ? `${h}h${mm ? ` ${mm}m` : ''}` : `${mm}m`;
  return h ? `${h}小时${mm ? `${mm}分` : ''}` : `${mm}分`;
}
