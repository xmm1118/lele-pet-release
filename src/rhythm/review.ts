/**
 * 周复盘、季度目标、生命之花 + 月复盘（同手机端 LeleRhythm.kt 的表、字段、口径）。
 * 愿景目标 → 项目任务追踪 → 周复盘；月复盘 + 生命之花评价 + 改进实验。
 */
import {
  createRec, findOne, listAll, num, rb, rbMut, reviewMonth, reviewWeek, quarter, txt, updateRec, ME, day0,
  type FocusItem, type Rec,
} from './base';

export const DIMS = ['职业', '财富', '健康', '家庭', '社交', '成长', '娱乐', '自我'];
/** 复盘表里的评分列名（财富那一列叫「财务评分」） */
export const scoreCol = (dim: string) => (dim === '财富' ? '财务评分' : `${dim}评分`);
const VISION: Record<string, string> = { 职业: '学术与教学立身', 健康: '健康与精力管理', 财富: '财务与职业发展', 自我: '自我实现与创客人生' };

export interface Goal { id: string; no: string; name: string; type: string; dim: string; status: string; start: number; end: number; measure: string; desc: string; dedup: string }
export interface Proj { id: string; name: string; status: string; next: string; block: string; goal: string; active: boolean }
export interface Flower { dim: string; self: number; expect: number; month: number; focus: boolean; id: string }

/* ───────── 读 ───────── */
export async function goals(): Promise<Goal[]> {
  return (await listAll('goalsTableId')).map(({ id, f }) => ({
    id, no: txt(f['ID']), name: txt(f['目标名称']), type: txt(f['目标类型']), dim: txt(f['生命之花维度']), status: txt(f['状态']),
    start: num(f['开始日期']), end: num(f['结束日期']), measure: txt(f['衡量标准']), desc: txt(f['目标描述']), dedup: txt(f['dedup_key']),
  }));
}

export async function projects(): Promise<Proj[]> {
  return (await listAll('projTableId')).map(({ id, f }) => {
    const status = txt(f['项目状态']);
    return { id, name: txt(f['项目名称']).trim(), status, next: txt(f['下次番茄做什么']).trim(), block: txt(f['卡点阻塞项']).trim(), goal: txt(f['目标名称']), active: !/完成|暂停/.test(status) };
  }).filter((p) => p.name).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
}

export async function flowers(): Promise<Flower[]> {
  return (await listAll('flowerTableId')).map(({ id, f }) => ({
    id, dim: txt(f['维度']), self: num(f['自评分']), expect: num(f['预期分']), month: num(f['评分月份']), focus: f['本年度重点'] === true,
  })).filter((x) => x.dim);
}

export function quarterGoals(all: Goal[], q = quarter()) {
  return all.filter((g) => g.type === '季度目标' && g.start >= q.start && g.start <= q.end && g.status !== '已搁置');
}

/* ───────── 已做了没（先看本机，再查飞书；查到填了就记下，不再催） ───────── */
const done = (k: string) => !!rb().done?.[k];
const setDone = (k: string) => rbMut((r) => { (r.done ||= {})[k] = Date.now(); });

export async function weekFilled(): Promise<boolean> {
  const w = reviewWeek();
  if (done(`w_${w.key}`)) return true;
  const hit = await findOne('weekReviewTableId', '周次', w.label);
  const ok = !!hit && !!txt(hit.f['三个Wins']).trim();
  if (ok) await setDone(`w_${w.key}`);
  return ok;
}
export async function monthFilled(): Promise<boolean> {
  const m = reviewMonth();
  if (done(`m_${m.key}`)) return true;
  const hit = await findOne('monthReviewTableId', '月份', m.label);
  const ok = !!hit && DIMS.some((d) => num(hit.f[scoreCol(d)]) > 0);
  if (ok) await setDone(`m_${m.key}`);
  return ok;
}
export async function quarterFilled(): Promise<boolean> {
  const q = quarter();
  if (done(`q_${q.key}`)) return true;
  const ok = quarterGoals(await goals(), q).length > 0;
  if (ok) await setDone(`q_${q.key}`);
  return ok;
}
export const localDone = { week: () => done(`w_${reviewWeek().key}`), month: () => done(`m_${reviewMonth().key}`), quarter: () => done(`q_${quarter().key}`) };

/* ───────── 周复盘 ───────── */
export interface WeekDraft { wins: string[]; problem: string; focus: { proj: Proj; what: string; next: string }[] }

/** 这一周的周复盘行（她在飞书里填的也算） */
export async function weekExisting(): Promise<{ wins: string[]; problem: string; focusText: string; projIds: string[] } | null> {
  const hit = await findOne('weekReviewTableId', '周次', reviewWeek().label);
  if (!hit) return null;
  const wins = txt(hit.f['三个Wins']).split(/\n+/).map((s) => s.replace(/^\s*\d+\s*[.、．)]\s*/, '').trim()).filter(Boolean);
  const ids = Array.isArray(hit.f['关联项目']) ? (hit.f['关联项目'] as unknown[]).flatMap((x) => (typeof x === 'string' ? [x] : Array.isArray((x as { record_ids?: string[] })?.record_ids) ? (x as { record_ids: string[] }).record_ids : [])) : [];
  const link = hit.f['关联项目'] as { link_record_ids?: string[] } | undefined;
  if (link && Array.isArray(link.link_record_ids)) ids.push(...link.link_record_ids);
  return { wins, problem: txt(hit.f['核心问题']), focusText: txt(hit.f['下周重点']), projIds: ids };
}

/** 周日：三个 Wins、核心问题、下周重点（最多 3 个，各挂一个项目），顺手更新这几个项目的「下次番茄做什么」 */
export async function saveWeek(dr: WeekDraft): Promise<void> {
  const w = reviewWeek();
  const focus = dr.focus.slice(0, 3);
  const wins = dr.wins.map((s) => s.trim()).filter(Boolean).map((s, i) => `${i + 1}. ${s}`).join('\n');
  const body = {
    周次: w.label, 起止日期: w.start, 三个Wins: wins, 核心问题: dr.problem.trim(),
    下周重点: focus.map((x, i) => `${i + 1}. ${x.proj.name}${x.what.trim() ? '：' + x.what.trim() : ''}`).join('\n'),
    关联项目: focus.length ? focus.map((x) => x.proj.id) : undefined,
  };
  const hit = await findOne('weekReviewTableId', '周次', w.label).catch(() => null);
  if (hit) await updateRec('weekReviewTableId', hit.id, body);
  else await createRec('weekReviewTableId', body);
  for (const x of focus) if (x.next.trim() && x.next.trim() !== x.proj.next) await updateRec('projTableId', x.proj.id, { 下次番茄做什么: x.next.trim() });
  await rbMut((r) => {
    r.focus = { week: w.key, items: focus.map((x) => ({ id: x.proj.id, name: x.proj.name, next: x.next.trim() || x.proj.next, what: x.what.trim() })) };
    (r.done ||= {})[`w_${w.key}`] = Date.now();
  });
}

/** 本周三个重点（周日复盘时定的；给「早上挑一件」用）。周一、周二时 reviewWeek 指上周，那份正好就是本周重点 */
export function weekFocus(): FocusItem[] {
  return rb().focus?.items || [];
}

export async function setNext(projId: string, next?: string, block?: string) {
  await updateRec('projTableId', projId, { 下次番茄做什么: next, 卡点阻塞项: block });
}

/* ───────── 季度目标 ───────── */
export interface QuarterItem { goal: Goal; name: string; measure: string }

/** 季初：每条（年目标 → 季度目标 + 衡量标准），最多 5 条；没选的、在进行中的年目标这一季标「已搁置」 */
export async function saveQuarter(items: QuarterItem[], shelve: Goal[], all: Goal[]): Promise<void> {
  const q = quarter();
  for (const { goal: g, name, measure } of items.slice(0, 5)) {
    const key = `Q${q.key}_${g.id}`;
    const fields = {
      目标名称: name.trim(), 目标类型: '季度目标', 周期类型: '季度', 生命之花维度: g.dim || undefined,
      衡量标准: measure.trim(), 目标描述: `属于年目标：${g.name}（${q.label}）`,
      开始日期: q.start, 结束日期: q.end, 状态: '进行中', source: ME, dedup_key: key,
    };
    const old = all.find((x) => x.dedup === key);
    if (old) await updateRec('goalsTableId', old.id, fields);
    else await createRec('goalsTableId', { ...fields, 进度: 0 });
    if (g.status === '已搁置') await updateRec('goalsTableId', g.id, { 状态: '进行中' });
  }
  for (const g of shelve) await updateRec('goalsTableId', g.id, { 状态: '已搁置' });
  await rbMut((r) => { (r.done ||= {})[`q_${q.key}`] = Date.now(); });
}

/* ───────── 生命之花 + 月复盘 + 改进实验 ───────── */
export interface MonthDraft { scores: Record<string, number>; highlights: string; lesson: string; next: string; exp?: { dim: string; name: string; plan: string } | null }

/** 上一次的自评/期望（本月之前最近一次） */
export function lastFlower(all: Flower[], before = reviewMonth().start) {
  const out: Record<string, Flower> = {};
  for (const f of all) if (f.month < before && (!out[f.dim] || f.month > out[f.dim].month)) out[f.dim] = f;
  return out;
}

export async function monthExisting(): Promise<Rec | null> {
  return findOne('monthReviewTableId', '月份', reviewMonth().label);
}

export async function saveMonth(dr: MonthDraft, all: Flower[]): Promise<void> {
  const m = reviewMonth();
  const prev = lastFlower(all, m.start);
  const mine = all.filter((f) => day0(f.month) === day0(m.start));
  for (const dim of DIMS) {
    const s = dr.scores[dim];
    if (!s) continue;
    const pv = prev[dim];
    const fields = {
      维度: dim, 自评分: s, 预期分: pv?.expect && pv.expect > 0 ? pv.expect : 7, 评分月份: m.start, 本年度重点: pv?.focus ?? false,
      趋势: pv ? (s > pv.self ? '↑上升' : s < pv.self ? '↓下降' : '→持平') : undefined,
    };
    const had = mine.find((f) => f.dim === dim);
    if (had) await updateRec('flowerTableId', had.id, fields);
    else await createRec('flowerTableId', fields);
  }
  const arrow = (d: string, s: number) => { const pv = prev[d]; return pv ? (s > pv.self ? '↑' : s < pv.self ? '↓' : '→') : ''; };
  const body: Record<string, unknown> = {
    月份: m.label, 起止日期: m.start,
    本月三个高光时刻: dr.highlights.trim(), 本月最大教训: dr.lesson.trim(), 下月重点: dr.next.trim(),
    生命之花月度评分趋势: DIMS.filter((d) => dr.scores[d]).map((d) => `${d}${dr.scores[d]}${arrow(d, dr.scores[d])}`).join(' '),
  };
  for (const d of DIMS) if (dr.scores[d]) body[scoreCol(d)] = dr.scores[d];
  const hit = await monthExisting().catch(() => null);
  if (hit) await updateRec('monthReviewTableId', hit.id, body);
  else await createRec('monthReviewTableId', body);
  if (dr.exp && dr.exp.name.trim()) {
    await createRec('expTableId', {
      实验名称: dr.exp.name.trim(), 针对问题: `生命之花「${dr.exp.dim}」差距最大（${m.label}）`, 具体方案: dr.exp.plan.trim(),
      实验状态: '🧪 试验中', 开始日期: day0(), 实验天数: 0, 关联愿景: VISION[dr.exp.dim], source: ME,
    });
  }
  await rbMut((r) => { (r.done ||= {})[`m_${m.key}`] = Date.now(); });
}

