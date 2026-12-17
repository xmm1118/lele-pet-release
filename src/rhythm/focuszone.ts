/**
 * 专注时段提醒（2026-12-06，照手机 864e09e LeleFocus.kt 对齐到电脑）：
 * 电脑原来已有两种分心提醒：番茄里刷视频那句（monitor.ts）、不在番茄时连续分心 N 分钟问「要不要专注」（nudge.ts）。
 * 这里补手机那套「只在专注时段里管」：番茄/计时进行中、睡觉时间、自己定的时段；
 * 连续刷 ≥ N 分钟，或最近 60 分钟累计 ≥ M 分钟才说一句；同一时段至少隔 20 分钟再说。默认关（同手机），设置在「我的节奏 → 提醒」。
 * 「刷」= 专注监测认成「刷视频 / 娱乐」的前台软件（她纠正过的规则也算）。
 */
import { getStore, nowMs } from '../store';
import type { MonTick } from '../monitor';
import { cfgOf } from './base';
import { fixedBusy } from './freetime';
import { gateMark, gateOpen } from './gate';

const MIN = 60_000;
export interface ZoneCfg { fzOn: boolean; fzPomo: boolean; fzSleep: boolean; fzSleepRange: string; fzCustom: string; fzCont: number; fzWin: number }
export const zoneCfg = (): ZoneCfg => {
  const c = cfgOf() as unknown as Partial<ZoneCfg>;
  const n = (v: unknown, d: number) => { const x = Math.round(Number(v)); return Number.isFinite(x) && x >= 5 ? Math.min(180, x) : d; };
  return { fzOn: !!c.fzOn, fzPomo: c.fzPomo !== false, fzSleep: c.fzSleep !== false, fzSleepRange: String(c.fzSleepRange || ''), fzCustom: String(c.fzCustom || ''), fzCont: n(c.fzCont, 40), fzWin: n(c.fzWin, 40) };
};

/** 「23:00-07:00, 14:00-15:30」→ [[开始分, 结束分]] */
export function ranges(s: string): [number, number][] {
  const out: [number, number][] = [];
  for (const r of s.split(/[,，\n;；]/)) {
    const p = r.trim().split(/[-–~～]/);
    if (p.length !== 2) continue;
    const t = p.map((x) => /^(\d{1,2})[:：](\d{2})$/.exec(x.trim()));
    if (!t[0] || !t[1]) continue;
    out.push([+t[0][1] * 60 + +t[0][2], +t[1][1] * 60 + +t[1][2]]);
  }
  return out;
}
const inRange = (m: number, [a, b]: [number, number]) => (b > a ? m >= a && m < b : m >= a || m < b);

/** 现在在不在专注时段里，在的话返回原因 */
export function zoneWhy(t = nowMs(), c = zoneCfg()): string | null {
  if (!c.fzOn) return null;
  const d = new Date(t);
  const m = d.getHours() * 60 + d.getMinutes();
  if (c.fzPomo && getStore().pomo.phase === 'focus') return '番茄钟进行中';
  if (c.fzSleep) {
    let sl = ranges(c.fzSleepRange);
    if (!sl.length) {
      // 没填就用「固定时间」里带「睡」的那几段
      try { sl = fixedBusy(t).filter((b) => b.title.includes('睡')).map((b) => [new Date(b.start).getHours() * 60 + new Date(b.start).getMinutes(), Math.round((b.end - new Date(b.end).setHours(0, 0, 0, 0)) / MIN) || 1440]); } catch { sl = []; }
    }
    if (sl.some((r) => inRange(m, r))) return '睡觉时间';
  }
  if (ranges(c.fzCustom).some((r) => inRange(m, r))) return '专注时段';
  return null;
}

/* 最近 3 小时的分心片段 [开始, 结束] */
let spans: [number, number][] = [];
let cur: number | null = null;
let lastNag = 0;

/** 专注监测每 5 秒一下；say = 桌宠说一句。返回说了没 */
export function zoneTick(x: MonTick, say: (text: string) => void, canShow: () => boolean): boolean {
  const t = x.t;
  const fun = x.kind === 'distract';
  if (fun && cur == null) cur = t;
  if (!fun && cur != null) { spans.push([cur, t]); cur = null; }
  spans = spans.filter((s) => t - s[1] < 3 * 60 * MIN);
  const c = zoneCfg();
  const why = zoneWhy(t, c);
  if (!why || !fun) return false;
  if (t - lastNag < 20 * MIN) return false;
  const all: [number, number][] = [...spans, [cur ?? t, t]];
  const winStart = t - 60 * MIN;
  const sum = Math.round(all.reduce((a, [s, e]) => a + Math.max(0, Math.min(e, t) - Math.max(s, winStart)), 0) / MIN);
  // 连续：从最后一段往前合并，间隔不到 3 分钟算一口气
  let a = all[all.length - 1][0];
  for (let i = all.length - 2; i >= 0; i--) { if (a - all[i][1] < 3 * MIN) a = all[i][0]; else break; }
  const cont = Math.round((t - a) / MIN);
  if (cont < c.fzCont && sum < c.fzWin) return false;
  if (!canShow() || !gateOpen('focus-zone')) return false;
  lastNag = t;
  gateMark();
  const text = cont >= c.fzCont ? `已经连续刷了 ${cont} 分钟` : `最近一小时刷了 ${sum} 分钟`;
  say(`${why} · ${text}。放下${x.label || '它'}，回到正事上吧；真要歇一会儿，就开个番茄的休息。`);
  return true;
}

export const _zoneDbg = { reset() { spans = []; cur = null; lastNag = 0; } };
