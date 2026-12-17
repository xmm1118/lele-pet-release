/**
 * 「待安排」（2026-12-06，照手机 864e09e LeleBench.pending / reschedule）：
 *  - 延期：计划表里 计划类型=日计划、日期在最近 14 天且早于今天、还没做完（状态 空/未开始/进行中/已延期）；推迟次数多的排前面。
 *  - 未排期：日计划、日期为空、还没做完。
 * 操作：放到今天 / 放到明天（日期改了、计划开始/结束清空、状态 未开始，延期的推迟次数 +1）；不做了 = 状态 已取消；
 * 已完成（照手机 23bbe72）：日期早于今天的写「延期已完成」，否则「已完成」。
 * 本机待办里有同一行（同一个 record_id）就一起改，免得下次同步又写回去。
 */
import { ENERGY } from '../sync/feishu';
import { getStore, mutate } from '../store';
import { day0, num, searchRows, str, updateRow } from './fs';

const DAY = 86_400_000;
export interface PendRow { id: string; name: string; day: number; minutes: number; status: string; cat: string; energy: number; pushed: number }

const OPEN = new Set(['', '未开始', '进行中', '已延期']);
function row(id: string, f: Record<string, unknown>): PendRow {
  const s = num(f['计划开始']), e = num(f['计划结束']);
  const m = num(f['预计时长']) || (s > 0 && e > s ? Math.round((e - s) / 60_000) : 0);
  return { id, name: str(f['计划名称']) || '（没写名字）', day: num(f['日期']), minutes: m, status: str(f['状态']), cat: str(f['分类']), energy: (ENERGY as readonly string[]).indexOf(str(f['精力'])) + 1, pushed: num(f['推迟次数']) };
}
const cond = (field_name: string, operator: string, ...value: string[]) => ({ field_name, operator, value });

export async function pending(): Promise<{ late: PendRow[]; loose: PendRow[] }> {
  const since = day0() - 14 * DAY;
  const [a, b] = await Promise.all([
    searchRows('plan', [cond('日期', 'isLess', 'Today'), cond('日期', 'isGreater', 'ExactDate', String(since)), cond('计划类型', 'is', '日计划')]),
    searchRows('plan', [cond('日期', 'isEmpty'), cond('计划类型', 'is', '日计划')]),
  ]);
  const late = a.map((x) => row(x.id, x.f)).filter((r) => OPEN.has(r.status)).sort((x, y) => y.pushed - x.pushed || y.day - x.day);
  const loose = b.map((x) => row(x.id, x.f)).filter((r) => OPEN.has(r.status));
  return { late, loose };
}

/** dayOffset 0 今天 / 1 明天；-1 = 已完成；null = 不做了（已取消） */
export async function reschedule(r: PendRow, dayOffset: number | null) {
  const d = day0() + (dayOffset ?? 0) * DAY;
  const f: Record<string, unknown> = dayOffset == null
    ? { 状态: '已取消' }
    : dayOffset < 0
      ? { 状态: r.day > 0 && r.day < day0() ? '延期已完成' : '已完成' }
      : { 日期: d, 状态: '未开始', 计划开始: null, 计划结束: null, ...(r.day > 0 ? { 推迟次数: r.pushed + 1 } : {}) };
  await updateRow('plan', r.id, f);
  const local = getStore().todos.find((t) => t.feishuId === r.id);
  if (!local) return;
  await mutate((s) => {
    const t = s.todos.find((x) => x.feishuId === r.id);
    if (!t) return;
    if (dayOffset == null) { t.status = '已取消'; return; }
    if (dayOffset < 0) { t.status = '已完成'; t.doneAt = Date.now(); delete t.feishuDirty; return; }
    t.due = d; t.hasTime = false; t.planStart = null; t.planEnd = null; t.isDeadline = false; t.kind = '日计划'; t.status = '待办'; t.reminded = [];
    if (r.day > 0) t.pushed = r.pushed + 1;
    delete t.feishuDirty; // 已经直接写进飞书了
  });
}

/** 任务卡类别标签点一下换类别：直接改飞书计划表这一行的「分类」，本机同一行一起改 */
export async function setPendCat(id: string, cat: string) {
  await updateRow('plan', id, { 分类: cat });
  if (!getStore().todos.some((t) => t.feishuId === id)) return;
  await mutate((s) => { const t = s.todos.find((x) => x.feishuId === id); if (t) t.cat = cat; });
}
