/**
 * 三句日复盘（她 2026-12-03，照手机「小乐」晚上三句）：
 * 小确幸 / 最大收获 / 最大卡点（+ 明天最想做的一件、心情 1–5）→ 飞书「日复盘」今天那一行（没有就新建）。
 * 口径同 LeleRhythm.dayToday / saveDay：按 日期=Today 找行，取填得最多的那行；新建时 周期类型=日、source=human:lele、dedup_key=DR_yyyy-MM-dd。
 */
import { GIFT } from '../personal';
import { getStore, isoDay, now, todayStats } from '../store';
import { todaySummary } from '../monitor';
import { charOf } from '../chars';
import { createRow, day0, dayOf, fieldNames, fsOn, local, ME, NO_FS, setLocal, str, num, todayRows, updateRow } from './fs';
import { askText, jsonOf } from './llm';

export const DAY_FIELDS = ['今日小确幸', '今日最大收获', '今日最大卡点', '明日计划', '情绪均分'] as const;
export type DayKey = (typeof DAY_FIELDS)[number];
export type DayReview = Partial<Record<DayKey, string>>;

let cache: { at: number; v: DayReview & { _id?: string } } | null = null;

/** 飞书里今天已填的（她在飞书或手机上填的也算）；有前三句之一就记成今天已复盘 */
export async function dayToday(force = false): Promise<DayReview & { _id?: string }> {
  if (!fsOn()) return { ...(local().days?.[dayOf()] || {}) };
  if (!force && cache && Date.now() - cache.at < 5 * 60_000) return cache.v;
  const rows = await todayRows('day');
  const filled = (f: Record<string, unknown>) => DAY_FIELDS.filter((k) => str(f[k]).trim() || (k === '情绪均分' && num(f[k]) > 0)).length;
  const best = rows.sort((a, b) => filled(b.f) - filled(a.f))[0];
  const v: DayReview & { _id?: string } = {};
  if (best) {
    v._id = best.id;
    for (const k of DAY_FIELDS) {
      const s = k === '情绪均分' ? (num(best.f[k]) > 0 ? String(Math.round(num(best.f[k]))) : '') : str(best.f[k]).trim();
      if (s) v[k] = s;
    }
  }
  cache = { at: Date.now(), v };
  if (v.今日小确幸 || v.今日最大收获 || v.今日最大卡点) await markDone();
  return v;
}

async function markDone() {
  if (local().dayDone !== dayOf()) await setLocal((r) => { r.dayDone = dayOf(); });
}

/** 今天写过日复盘没有（手机写了电脑就不催）；连不上飞书时按本机记的 */
export async function dayDone(): Promise<boolean> {
  if (local().dayDone === dayOf()) return true;
  if (!fsOn()) return false;
  try {
    const v = await dayToday();
    return !!(v.今日小确幸 || v.今日最大收获 || v.今日最大卡点);
  } catch {
    return false;
  }
}

export async function saveDay(r: DayReview): Promise<string> {
  const body: Record<string, unknown> = {};
  for (const k of DAY_FIELDS) {
    const v = (r[k] || '').trim();
    if (!v) continue;
    body[k] = k === '情绪均分' ? Number(v) : v;
  }
  if (!fsOn()) {
    await setLocal((x) => { (x.days ||= {})[dayOf()] = { ...(x.days?.[dayOf()] || {}), ...(r as Record<string, string>) }; x.dayDone = dayOf(); });
    return `先记在这台电脑上了（${NO_FS}）`;
  }
  // 飞书视图常用「复盘内容」一列看：四句拼一段；再补今天的番茄数、计划完成率（同手机 LeleRhythm.saveDay）
  const all = [['小确幸', r.今日小确幸], ['收获', r.今日最大收获], ['卡点', r.今日最大卡点], ['明天', r.明日计划]].filter(([, v]) => (v || '').trim()).map(([k, v]) => `${k}：${(v || '').trim()}`);
  if (all.length) body['复盘内容'] = all.join('\n');
  try {
    const pomos = (await todayRows('slice')).reduce((a, x) => a + num(x.f['活动番茄数']), 0);
    if (pomos > 0) body['番茄钟数'] = pomos;
  } catch { /* 时间片表读不到就不填 */ }
  try {
    const plans = await todayRows('plan');
    if (plans.length) body['计划完成率'] = plans.filter((x) => x.f['是否完成'] === true || /已完成/.test(str(x.f['状态']))).length / plans.length;
  } catch { /* 同上 */ }
  try { const has = new Set(await fieldNames('day')); for (const k of ['复盘内容', '番茄钟数', '计划完成率']) if (k in body && !has.has(k)) delete body[k]; } catch { /* 读不到字段就照写 */ }
  const rows = await todayRows('day');
  const hit = cache?.v._id && rows.find((x) => x.id === cache!.v._id) ? cache!.v._id : rows[0]?.id;
  if (hit) await updateRow('day', hit, body);
  else await createRow('day', { ...body, 日期: day0(), 周期类型: '日', source: ME, dedup_key: `DR_${dayOf()}` });
  cache = null;
  await markDone();
  return '已存到飞书「日复盘」表 · 今天那一行';
}

/** 今天这台电脑上看得到的：番茄、完成的待办、还剩的、专注时长 */
export function todayFacts() {
  const d = getStore();
  const day = isoDay(now());
  const s = todayStats(structuredClone(d));
  const done = d.todos.filter((t) => t.status === '已完成' && t.doneAt && isoDay(new Date(t.doneAt)) === day).map((t) => t.title);
  const left = d.todos.filter((t) => t.status === '待办' && (t.planStart ?? t.due) != null && isoDay(new Date((t.planStart ?? t.due)!)) === day).map((t) => t.title);
  const sum = todaySummary();
  const workMin = Math.round((sum.byKind.work || 0) + (sum.byKind.agent || 0));
  const funMin = Math.round(sum.byKind.distract || 0);
  return { rounds: s.rounds, focusMin: Math.round(s.focusMin), done, left, workMin, funMin, picked: local().picked === dayOf() ? local().pickedWhat || '' : '' };
}

export function factsText(f = todayFacts()): string {
  const parts = [`番茄 ${f.rounds} 轮（专注 ${f.focusMin} 分钟）`];
  if (f.done.length) parts.push(`完成 ${f.done.length} 件：${f.done.slice(0, 5).join('、')}${f.done.length > 5 ? ' 等' : ''}`);
  else parts.push('还没勾掉待办');
  if (f.left.length) parts.push(`今天还剩 ${f.left.length} 件：${f.left.slice(0, 3).join('、')}`);
  if (f.workMin || f.funMin) parts.push(`电脑上工作约 ${f.workMin} 分钟${f.funMin ? `、娱乐约 ${f.funMin} 分钟` : ''}`);
  if (f.picked) parts.push(`早上挑的一件：${f.picked}`);
  return parts.join('；');
}

/** 两个小问题的回答 → 三句草稿（有模型用模型，没有按规则拼） */
export async function draftDay(ans: { good: string; stuck: string }, had: DayReview): Promise<DayReview> {
  const f = todayFacts();
  const name = charOf(getStore().settings.character).name;
  const sys = `你是${name}，帮一位${GIFT ? '朋友' : '大学老师'}写当天的三句复盘。语气像她自己写的日记：短、具体、口语，每句不超过 30 个字，不要鸡汤。只输出 JSON：{"joy":"今日小确幸","gain":"今日最大收获","stuck":"今日最大卡点","tomorrow":"明天最想做的一件"}`;
  const user = `今天的数据：${factsText(f)}。\n她说今天顺心的事：${ans.good || '（没说）'}\n她说卡住的地方：${ans.stuck || '（没说）'}\n${had.今日小确幸 || had.今日最大收获 ? `飞书里已经写了：${JSON.stringify(had)}，在它基础上改。` : ''}`;
  const t = await askText(sys, user, 400).catch(() => '');
  const o = t ? jsonOf<{ joy?: string; gain?: string; stuck?: string; tomorrow?: string }>(t, '{') : null;
  if (o && (o.joy || o.gain || o.stuck)) return { 今日小确幸: o.joy || '', 今日最大收获: o.gain || '', 今日最大卡点: o.stuck || '', 明日计划: o.tomorrow || '' };
  return {
    今日小确幸: had.今日小确幸 || ans.good || (f.rounds ? `专注了 ${f.rounds} 个番茄` : ''),
    今日最大收获: had.今日最大收获 || (f.done.length ? `做完了${f.done.slice(0, 2).join('、')}` : f.picked ? `推进了「${f.picked}」` : ''),
    今日最大卡点: had.今日最大卡点 || ans.stuck || (f.left.length ? `「${f.left[0]}」还没动` : ''),
    明日计划: had.明日计划 || f.left[0] || '',
  };
}
