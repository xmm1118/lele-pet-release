/**
 * 节奏提醒（桌宠主窗口里每 2 分钟看一次）：到点了、本机没记已做、飞书上也没填，才催；一天一次。
 * - 季初三周内：每天 09:00 后催写季度目标
 * - 周日晚（默认 20:30）催周复盘；周一、周二白天补上周
 * - 月底最后一天晚上（默认 20:30）催生命之花 + 月复盘；1–5 号白天补上个月
 * - 改进实验：每天（默认 21:30）有试验中、今天还没打卡的就提醒打卡
 */
import { cfgOf, dayKey, minOf, quarter, rb, rbMut, reviewMonth, reviewWeek, rhythmReady } from './base';
import type { RTab } from './hooks';
import { localDone, monthFilled, quarterFilled, weekFilled } from './review';
import { loadExps } from './tips';

export interface Remind { kind: 'q' | 'w' | 'm' | 'e'; title: string; text: string; tab: RTab }

const posted = (k: string) => rb().posted?.[k] === dayKey();
const snoozed = (k: string) => (rb().snooze?.[k] || 0) > Date.now();

export async function dueRemind(now = Date.now()): Promise<Remind | null> {
  const c = cfgOf();
  if (!c.on || !rhythmReady()) return null;
  const d = new Date(now);
  const min = d.getHours() * 60 + d.getMinutes();
  const dow = d.getDay();
  const dom = d.getDate();
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() === dom;
  const ok = (k: string) => !posted(k) && !snoozed(k);
  const q = quarter(now);
  try {
    if (ok('q') && q.dayIn < 21 && min >= minOf(c.quarterAt, 540) && min < 1320 && !localDone.quarter() && !(await quarterFilled()))
      return { kind: 'q', tab: 'rhythm-quarter', title: `新的一季：${q.label}`, text: '给每个在进行的年目标写一条季度目标 + 能数的衡量标准，最多 5 条，其余这一季先搁置。' };
    const wk = (dow === 0 && min >= minOf(c.weekAt, 1230)) || ((dow === 1 || dow === 2) && min >= 600 && min < 1320);
    if (ok('w') && wk && !localDone.week() && !(await weekFilled()))
      return { kind: 'w', tab: 'rhythm-week', title: dow === 0 ? '周日了，做个周复盘吧' : `上周的周复盘还没做（${reviewWeek(now).label}）`, text: '三个 Wins、核心问题、下周重点（最多 3 个，各挂项目），再写好它们的「下次番茄做什么」。' };
    const mo = (lastDay && min >= minOf(c.monthAt, 1230)) || (dom <= 5 && min >= 600 && min < 1320);
    if (ok('m') && mo && !localDone.month() && !(await monthFilled()))
      return { kind: 'm', tab: 'rhythm-month', title: `${reviewMonth(now).label}：生命之花 + 月复盘`, text: '给八个维度打个分，看哪个差距最大，下个月给它开一个改进实验。' };
    if (ok('e') && c.expOn && min >= minOf(c.expAt, 1290)) {
      const left = (await loadExps()).filter((e) => e.status === '🧪 试验中' && !e.checkedToday);
      if (left.length) return { kind: 'e', tab: 'rhythm-tips', title: '改进实验今天打卡了吗？', text: left.map((e) => `「${e.name}」已坚持 ${e.days} 天`).join('、') };
      await markPosted('e');
    }
  } catch {
    /* 飞书一时连不上：这次不催，下次再看 */
  }
  return null;
}

export const markPosted = (k: string) => rbMut((r) => { (r.posted ||= {})[k] = dayKey(); });
export const snooze = (k: string, min = 60) => rbMut((r) => { (r.snooze ||= {})[k] = Date.now() + min * 60_000; });
