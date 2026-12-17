/**
 * 今天的「实际」时间片（2026-12-06，照手机 android 67c300e/e276df4/864e09e：LeleAxis.kt / LeleActual.saveCandidates）。
 * 读写飞书「时间片」表（和手机同一张、同一套字段）：
 *  - candidate=true 的行是手机/电脑「猜的·待确认」：时间轴上画虚线半透明，不算进统计；确认 = candidate=false、source=human:lele；删除 = 删行。
 *  - 拖选一段 + 点类别 = 新建一条（备注「乐乐桌宠时间轴补记」，dedup_key lele-axis|日期|开始）。
 *  - 从今日待办拖到实际轴：新建时间片并写「关联今日计划」，计划表那行写实际用时（可勾做完）。
 */
import { createRow, day0, dayOf, deleteRow, fieldNames, ME, num, str, todayRows, updateRow, type Fields } from './fs';
import { getStore, mutate, nowMs } from '../store';

export interface Slice {
  id: string; start: number; end: number; cat: string; title: string;
  unplanned: boolean; source: string; planName: string; cand: boolean; note: string;
}

/** 类别（同手机 LeleActual.CATS） */
export const CATS = ['工作', '科研', '成长', '输出', '运动', '休息', '社交', '娱乐', '日常', '饮食', '睡眠', '家庭', '其他'] as const;
const COLORS: Record<string, string> = {
  工作: '#4F7CAC', 科研: '#6A5ACD', 成长: '#3E8E5E', 输出: '#B0662F', 运动: '#2E9E8F', 休息: '#8DA38A', 社交: '#D08B5B', 娱乐: '#D7312B',
  日常: '#8A8F98', 饮食: '#E0A23B', 睡眠: '#5C6B8A', 家庭: '#C0607A',
};
export const catColor = (c: string) => COLORS[c] || '#9A9A9A';

const p2 = (n: number) => String(n).padStart(2, '0');
export const hmStr = (m: number) => (m >= 1440 ? '23:59' : `${p2(Math.floor(m / 60))}:${p2(m % 60)}`);
export function toMin(s: string): number | null {
  const m = /^(\d{1,2})[:：](\d{2})/.exec(s.trim());
  if (!m) return null;
  const v = +m[1] * 60 + +m[2];
  return v >= 0 && v <= 1440 ? v : null;
}
const isTrue = (v: unknown) => v === true || str(v) === 'true';

/** 今天所有时间片 */
export async function loadSlices(): Promise<Slice[]> {
  const rows = await todayRows('slice');
  const out: Slice[] = [];
  for (const r of rows) {
    const s = toMin(str(r.f['开始时间']));
    let e = toMin(str(r.f['结束时间']));
    if (s == null || e == null) continue;
    if (e <= s) e = e === 0 ? 1440 : s + 5;
    out.push({
      id: r.id, start: s, end: e, cat: str(r.f['活动类别']) || '其他', title: str(r.f['具体活动']),
      unplanned: isTrue(r.f['是否偏离计划']), source: str(r.f['source']), planName: str(r.f['关联今日计划']),
      cand: isTrue(r.f['candidate']), note: str(r.f['备注']),
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

/** 统计只算确认过的：已记分钟、7 点到现在的空白 */
export function coverage(slices: Slice[], nowMin: number) {
  const cov = new Uint8Array(1440);
  for (const s of slices) if (!s.cand) for (let m = Math.max(0, s.start); m < Math.min(1440, s.end); m++) cov[m] = 1;
  let rec = 0, gap = 0;
  for (let m = 0; m < 1440; m++) rec += cov[m];
  for (let m = 7 * 60; m < Math.min(1440, nowMin); m++) if (!cov[m]) gap++;
  return { recorded: rec, gap, cands: slices.filter((s) => s.cand).length };
}

let has: Set<string> | null = null;
async function keep(f: Fields): Promise<Fields> {
  try { has ||= new Set(await fieldNames('slice')); } catch { return f; }
  // candidate 这列手机端加的；表里没有就不写（别的列都是老字段）
  if (!has.has('candidate')) delete f.candidate;
  return f;
}

/** 新建（id 空）或修改一段；planTitle 非空时写「关联今日计划」，计划表那行写实际用时，planDone 再勾完成 */
export async function saveSlice(o: { id?: string; start: number; end: number; cat: string; title: string; unplanned?: boolean; planTitle?: string; planId?: string; planDone?: boolean }) {
  const f: Fields = {
    开始时间: hmStr(o.start), 结束时间: hmStr(o.end), 活动类别: o.cat, 具体活动: o.title.trim() || o.cat, 实际用时: Math.max(0, o.end - o.start),
  };
  if (o.unplanned !== undefined) f['是否偏离计划'] = o.unplanned;
  if (o.planTitle) f['关联今日计划'] = o.planTitle;
  if (!o.id) Object.assign(f, { 日期: day0(), 备注: '乐乐桌宠时间轴补记', source: ME, dedup_key: `lele-axis|${dayOf()}|${hmStr(o.start)}`, candidate: false });
  if (o.id) await updateRow('slice', o.id, await keep(f));
  else await createRow('slice', await keep(f));
  if (o.planId) await markPlan(o.planId, o.end - o.start, !!o.planDone);
}

/** 计划表那行：实际用时；做完了顺手勾掉（本机有这条就改本机，交给同步写回；没有就直接写飞书） */
async function markPlan(id: string, minutes: number, done: boolean) {
  const t = getStore().todos.find((x) => x.id === id || x.feishuId === id);
  if (t) {
    await mutate((d) => {
      const x = d.todos.find((y) => y.id === t.id);
      if (!x) return;
      x.actualMin = (x.actualMin || 0) + minutes;
      if (done && x.status === '待办') { x.status = '已完成'; x.doneAt = nowMs(); }
      x.feishuDirty = true;
    });
    if (!t.feishuId) return;
    // 实际用时不在同步字段里：直接写一下（同手机）
    await updateRow('plan', t.feishuId, { 实际用时: (t.actualMin || 0) + minutes }).catch(() => undefined);
    return;
  }
  await updateRow('plan', id, { 实际用时: minutes, ...(done ? { 状态: '已完成', 是否完成: true, 完成度: 1, 实际结束: nowMs() } : {}) });
}

export async function moveSlice(id: string, start: number, end: number) {
  await updateRow('slice', id, { 开始时间: hmStr(start), 结束时间: hmStr(end), 实际用时: Math.max(0, end - start) });
}

/** 待确认 → 确认（同手机 LeleAxis.confirm） */
export async function confirmSlice(id: string) {
  await updateRow('slice', id, await keep({ candidate: false, source: ME }));
}

export async function deleteSlice(id: string) {
  await deleteRow('slice', id);
}

export { num };
