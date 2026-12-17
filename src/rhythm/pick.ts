/**
 * 早上挑一件（照手机 LeleRhythm.pickToday）：
 * 候选 = 本周重点项目（周复盘表最近一行的「关联项目」）的「下次番茄做什么」；没有就用在推的项目。
 * 候选优先用 rhythmB 周复盘时定的本周重点（review.ts weekFocus()，本机），没有再读周复盘表最近一行，再没有就用在推的项目。
 * 排进今天第一段空闲：空闲统一用 rhythmB 的 freetime.ts freeSlots（固定时间表 + 今天有具体时间的待办），另外避开飞书计划表里今天已有时间的事。
 * 写「计划」表：计划类型=日计划、优先级=P0 必须做、关联项目、同步项目、source=human:lele、dedup_key={yyyy-MM-dd}_{HHmm}_PL_{做什么}（同手机）。
 */
import { getStore, isoDay, mutate, newId, now, nowMs, type TodoItem } from '../store';
import { weekFocus as weekFocusLocal } from './review';
import { rb, reviewWeek } from './base';
import { freeSlots } from './freetime';
import { allRows, createRow, day0, dayOf, fsOn, hhmm, hm, links, local, ME, mondayOf, num, setLocal, str, todayRows, updateRow } from './fs';

export interface Proj { id: string; name: string; status: string; next: string; block: string }
const active = (p: Proj) => !/完成|暂停/.test(p.status);

let projCache: { at: number; v: Proj[] } | null = null;
/** 改了项目表（下次番茄做什么）后清掉缓存，挑一件时读到新的 */
export const dropProjCache = () => { projCache = null; };
export async function projects(): Promise<Proj[]> {
  if (projCache && Date.now() - projCache.at < 10 * 60_000) return projCache.v;
  const v = (await allRows('proj')).map((r) => ({ id: r.id, name: str(r.f['项目名称']).trim(), status: str(r.f['项目状态']), next: str(r.f['下次番茄做什么']).trim(), block: str(r.f['卡点阻塞项']).trim() }))
    .filter((p) => p.name).sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  projCache = { at: Date.now(), v };
  return v;
}

/** 本周重点（飞书兜底）：周复盘表里起止日期不晚于今天的最近一行（周日复盘写的是下周重点） */
export async function weekFocusFs(all?: Proj[]): Promise<Proj[]> {
  const ps = all || (await projects());
  const rows = await allRows('week', 400);
  const today = day0();
  const cand = rows.filter((r) => num(r.f['起止日期']) > 0 && num(r.f['起止日期']) <= today + 86_400_000 && num(r.f['起止日期']) >= mondayOf() - 14 * 86_400_000)
    .sort((a, b) => num(b.f['起止日期']) - num(a.f['起止日期']));
  for (const r of cand) {
    const ids = links(r.f['关联项目']);
    let hit = ids.map((id) => ps.find((p) => p.id === id)).filter(Boolean) as Proj[];
    if (!hit.length) {
      // 关联项目没读出来：按「下周重点」里写的项目名对
      const txt = str(r.f['下周重点']);
      hit = ps.filter((p) => p.name && txt.includes(p.name));
    }
    if (hit.length) return hit;
  }
  return [];
}

export interface Candidate { proj: Proj; what: string; focus: boolean }
export async function candidates(): Promise<Candidate[]> {
  const all = await projects();
  // 1) 周日复盘定的本周重点（本机 rhythmB.focus）；2) 周复盘表最近一行；3) 在推的项目
  // 只认最近一次周复盘（上周日或本周日写的）定的重点，更早的过期了
  const fw = rb().focus?.week || '';
  const fresh = fw && (fw === reviewWeek().key || fw === reviewWeek(mondayOf() - 86_400_000).key);
  const wf = fresh ? weekFocusLocal() : [];
  if (wf.length) {
    return wf.slice(0, 8).map((x) => {
      const p = all.find((q) => q.id === x.id) || { id: x.id, name: x.name, status: '', next: x.next, block: '' };
      return { proj: p, what: (x.next || p.next || x.what).trim(), focus: true };
    });
  }
  const f = await weekFocusFs(all).catch(() => [] as Proj[]);
  const list = f.length ? f : all.filter((p) => active(p) && p.next);
  return list.slice(0, 8).map((p) => ({ proj: p, what: p.next, focus: f.length > 0 }));
}

/** 今天已经挑过一件没有（手机挑过也算）：计划表今天有挂了项目、dedup_key 是 _PL_ 那种的日计划 */
export async function pickedToday(): Promise<{ what: string; at: number } | null> {
  const L = local();
  if (L.picked === dayOf()) return { what: L.pickedWhat || '', at: 0 };
  if (!fsOn()) return null;
  try {
    const rows = await todayRows('plan');
    const hit = rows.find((r) => links(r.f['关联项目']).length > 0 && /_PL_/.test(str(r.f['dedup_key'])) && (!str(r.f['计划类型']) || str(r.f['计划类型']) === '日计划'));
    if (!hit) return null;
    const what = str(hit.f['计划名称']);
    await setLocal((x) => { x.picked = dayOf(); x.pickedWhat = what; });
    return { what, at: num(hit.f['计划开始']) };
  } catch {
    return null;
  }
}

/** 飞书计划表里今天已有时间的事（手机上排的、还没拉到本机的）→ 给 freeSlots 当额外忙碌段 */
async function planBusyFs(): Promise<{ start: number; end: number }[]> {
  if (!fsOn()) return [];
  try {
    const out: { start: number; end: number }[] = [];
    for (const r of await todayRows('plan')) {
      const s = num(r.f['计划开始']);
      if (!s || /已取消/.test(str(r.f['状态']))) continue;
      out.push({ start: s, end: num(r.f['计划结束']) || s + Math.max(15, num(r.f['预计时长'])) * 60_000 });
    }
    return out;
  } catch {
    return [];
  }
}

/** 第一段放得下 minutes 的空闲（从现在起，取整到 5 分钟）；返回当天第几分钟，放不下 -1。空闲算法同「我的节奏 → 空闲时间」 */
export async function firstFree(minutes: number): Promise<number> {
  const slots = await freeSlots(nowMs(), { minLen: minutes, extraBusy: await planBusyFs() });
  const s = slots[0];
  return s ? Math.round((s.start - day0()) / 60_000) : -1;
}

function kindOf(name: string): string {
  if (/论文|科研|选题|GIS|数据/.test(name)) return '科研';
  if (name.startsWith('P1') || name.startsWith('P0.1.1')) return '工作';
  if (name.startsWith('P2.1')) return '运动';
  if (name.startsWith('P0')) return '日常';
  return '成长';
}

/** 排进第一段空闲并写进计划表；返回开始时间（分钟） */
export async function pickToday(p: Proj, what: string, minutes: number): Promise<{ start: number; msg: string }> {
  what = what.trim();
  const start = await firstFree(minutes);
  if (start < 0) throw new Error(`今天剩下的空闲放不下 ${minutes} 分钟`);
  const startMs = day0() + start * 60_000;
  let rid = '';
  if (fsOn()) {
    rid = await createRow('plan', {
      计划名称: what, 计划类型: '日计划', 日期: day0(), 状态: '未开始', 分类: kindOf(p.name), 优先级: 'P0 必须做',
      计划开始: startMs, 计划结束: startMs + minutes * 60_000, 预计时长: minutes,
      关联项目: [p.id], 同步项目: [p.name],
      source: ME, dedup_key: `${dayOf()}_${hhmm(startMs)}_PL_${what}`,
    });
    if (what !== p.next) await updateRow('proj', p.id, { 下次番茄做什么: what }).catch(() => undefined);
    projCache = null;
  }
  // 本机待办里也放一条（已带 feishuId，不会再推一次；下次拉取会对上同一行）
  await mutate((d) => {
    const t: TodoItem = {
      id: rid ? `fs_${rid}` : newId('pet'), title: what, mode: null, due: startMs, hasTime: true, priority: '高', status: '待办',
      estMinutes: minutes, planStart: startMs, planEnd: startMs + minutes * 60_000, doneAt: null, raw: `早上挑的一件（${p.name}）`, createdAt: nowMs(),
      kind: '日计划', cat: kindOf(p.name), ...(rid ? { feishuId: rid } : {}),
    };
    d.todos.push(t);
  });
  await setLocal((x) => { x.picked = dayOf(); x.pickedWhat = what; });
  return { start, msg: `排好了：${hm(start)} 开始「${what}」，${minutes} 分钟。` };
}

/** 今天最重要的一件：早上挑的 > 今天高优先级/最早的待办 */
export function topToday(): string {
  const L = local();
  if (L.picked === dayOf() && L.pickedWhat) {
    const t = getStore().todos.find((x) => x.title === L.pickedWhat && x.status === '待办');
    if (t || !getStore().todos.some((x) => x.title === L.pickedWhat)) return L.pickedWhat;
  }
  const day = isoDay(now());
  const pri: Record<string, number> = { 高: 0, 中: 1, 低: 2 };
  const open = getStore().todos.filter((t) => t.status === '待办' && !t.trial);
  const today = open.filter((t) => { const v = t.planStart ?? t.due; return v != null && isoDay(new Date(v)) <= day; });
  const list = (today.length ? today : open).slice().sort((a, b) => (pri[a.priority] ?? 1) - (pri[b.priority] ?? 1) || ((a.planStart ?? a.due ?? 9e15) - (b.planStart ?? b.due ?? 9e15)));
  return list[0]?.title || '';
}
