/**
 * 飞书多维表格同步：桌宠直接调 open.feishu.cn（App Secret 只存她自己电脑上的数据文件）。
 * 写进「个人成长仪表盘」Base：
 *   待办 → 「计划」表（日计划 / 周计划 / 月计划；只有截止日期的放周计划或月计划，计划结束 = 截止）
 *   一轮番茄 → 「时间片」表
 *   灵感 → 「灵感表」
 * 拉回：今天的日计划、覆盖本周的周计划、覆盖本月的月计划，以及还没完成、带截止日期的计划。
 */
import { FEISHU_DEFAULTS } from '../personal';
import { JW_TABLES } from '../jiaowuWin';
import type { IdeaItem, PlanKind, Settings, SliceItem, StoreData, TodoItem } from '../store';
import { getStore, mutate, pinFeishu } from '../store';
import { IS_TAURI } from '../platform';
import { parseRepeat, repeatText } from '../cal/model';

const DAY = 86400000;
export const dayStart = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const weekRange = (ms: number): [number, number] => { const s = dayStart(ms); const wd = (new Date(s).getDay() + 6) % 7; return [s - wd * DAY, s + (7 - wd) * DAY - 1]; };
export const monthRange = (ms: number): [number, number] => { const d = new Date(ms); return [new Date(d.getFullYear(), d.getMonth(), 1).getTime(), new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() - 1]; };

/** 一条待办属于哪种计划 */
export function planKind(t: TodoItem): PlanKind {
  if (t.kind) return t.kind;
  const raw = t.raw || t.title;
  if (/(这|本|下)(个)?月|月底|月内|这一?个月/.test(raw)) return '月计划';
  if (/(这|本|下)(周|星期|礼拜)|周末前|这几天/.test(raw)) return '周计划';
  // 说了具体哪天做 / 有具体时间 / 排进了今天 → 日计划
  if (t.planStart || (t.due && t.hasTime && !t.isDeadline)) return '日计划';
  // 2026-12-12 日历：只定日期（有日期、没时间、不是截止）= 日计划 + 日期
  if (t.due && !t.hasTime && !t.isDeadline) return '日计划';
  // 只有截止日期：一周内的放周计划，更远的放月计划
  if (t.due) return t.due - Date.now() <= 7 * DAY ? '周计划' : '月计划';
  return '日计划';
}

/** 计划表「精力」单选：轻 1 / 中 2 / 重 3 点 */
export const ENERGY = ['轻', '中', '重'] as const;

const PRI_TO: Record<string, string> = { 高: 'P0 必须做', 中: 'P1 想做', 低: 'P2 可以放放' };
const PRI_BACK = (v: string) => (/^P0/.test(v) ? '高' : /^P1/.test(v) ? '中' : v ? '低' : '中');
const CAT: Record<string, string> = { research: '科研', teaching: '工作', office: '工作' };

/** 字段对照：「计划」表字段名 ← 桌宠数据 */
export const TODO_FIELDS = {
  计划名称: (t: TodoItem) => t.title,
  计划类型: (t: TodoItem) => planKind(t),
  分类: (t: TodoItem) => t.cat || (t.mode ? CAT[t.mode] : '工作'),
  优先级: (t: TodoItem) => PRI_TO[t.priority] ?? 'P1 想做',
  状态: (t: TodoItem) => (t.status === '已完成' ? (t.delayed ? '延期已完成' : '已完成') : t.status === '已取消' ? '已取消' : t.delayed ? '已延期' : '未开始'),
  是否完成: (t: TodoItem) => t.status === '已完成',
  日期: (t: TodoItem) => {
    const k = planKind(t);
    if (k !== '日计划') return undefined;
    return dayStart(t.planStart ?? t.due ?? t.createdAt);
  },
  计划开始: (t: TodoItem) => {
    const k = planKind(t);
    if (k === '周计划' && !t.planStart && /(这|本|下)(周|星期|礼拜)/.test(t.raw || '')) return weekRange(t.due ?? Date.now())[0];
    if (k === '月计划' && !t.planStart && /(这|本|下)(个)?月/.test(t.raw || '')) return monthRange(t.due ?? Date.now())[0];
    return t.planStart ?? (k === '日计划' && t.hasTime ? t.due ?? undefined : undefined);
  },
  计划结束: (t: TodoItem) => {
    const k = planKind(t);
    if (t.planEnd) return t.planEnd;
    if (k === '日计划') return t.hasTime && t.due && t.estMinutes ? t.due + t.estMinutes * 60000 : undefined;
    if (t.due) return t.due; // 截止日期
    if (/(这|本|下)(周|星期|礼拜)/.test(t.raw || '')) return weekRange(Date.now())[1];
    if (/(这|本|下)(个)?月/.test(t.raw || '')) return monthRange(Date.now())[1];
    return undefined;
  },
  预计时长: (t: TodoItem) => t.estMinutes ?? undefined,
  // 手机端（LeleBench）加的两个字段；表里没有这两列时 syncFeishu 会去掉，不报错
  精力: (t: TodoItem) => (t.energy && t.energy >= 1 && t.energy <= 3 ? ENERGY[t.energy - 1] : undefined),
  推迟次数: (t: TodoItem) => (t.pushed ? t.pushed : undefined),
  实际结束: (t: TodoItem) => t.doneAt ?? undefined,
  备注: (t: TodoItem) => [t.parentTitle ? `父项目：${t.parentTitle}` : '', t.raw && t.raw !== t.title && !t.parentTitle ? `原话：${t.raw}` : '', t.due && !t.hasTime ? `截止 ${new Date(t.due).toLocaleDateString()}` : '', '来自乐乐桌宠'].filter(Boolean).join('\n'),
  source: () => 'human:lele',
  // 2026-12-12 胶囊日历：固定日程多两列（表里没有就不写，固定日程只存本机，见 syncFeishu）
  类型: (t: TodoItem) => (t.sched === 'fixed' ? '固定日程' : undefined),
  重复: (t: TodoItem) => (t.sched === 'fixed' ? repeatText(t.repeat) : undefined),
} as const;
/** 固定日程要用的两列 */
export const CAL_FIELDS = ['类型', '重复'];

export const IDEA_FIELDS = {
  灵感: (i: IdeaItem) => i.content,
  分类: (i: IdeaItem) => (i.tags.includes('选题') ? '选题' : '灵感'),
  用途: (i: IdeaItem) => (i.cat === '科研' || i.mode === 'research' ? ['科研'] : i.mode === 'teaching' ? ['教学'] : undefined),
  是否列入计划: () => false,
} as const;

const hm = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
export const SLICE_FIELDS = {
  日期: (x: SliceItem) => dayStart(x.start),
  开始时间: (x: SliceItem) => hm(x.start),
  结束时间: (x: SliceItem) => hm(x.end),
  活动类别: (x: SliceItem) => x.cat || (x.mode === 'research' ? '科研' : '工作'),
  具体活动: (x: SliceItem) => x.task || '番茄专注',
  活动番茄数: () => 1,
  实际用时: (x: SliceItem) => x.min,
  关联今日计划: (x: SliceItem) => x.task || undefined,
  备注: (x: SliceItem) => (x.note ? `乐乐桌宠番茄钟；${x.note}` : '乐乐桌宠番茄钟'),
  source: () => 'system:pomodoro',
} as const;

export function toFeishuFields<T>(item: T, map: Record<string, (x: T) => unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(map)) {
    const v = f(item);
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  }
  return out;
}


const API = 'https://open.feishu.cn/open-apis';
type Cfg = Settings['feishu'];

async function hfetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (IS_TAURI) {
    const m = await import('@tauri-apps/plugin-http');
    return m.fetch(url, { ...init, connectTimeout: 20000 } as RequestInit);
  }
  return fetch(url, init);
}

let tok: { v: string; until: number; key: string } | null = null;
async function token(c: Cfg): Promise<string> {
  const key = c.appId + c.appSecret;
  if (tok && tok.key === key && Date.now() < tok.until) return tok.v;
  const r = await hfetch(`${API}/auth/v3/tenant_access_token/internal`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ app_id: c.appId.trim(), app_secret: c.appSecret.trim() }),
  });
  const j = await r.json();
  if (j.code !== 0) throw new Error(`登录飞书失败：${j.msg || j.code}（${c.appSecret ? '检查 App ID / App Secret 是否粘贴完整' : 'App Secret 还没填'}）`);
  tok = { v: j.tenant_access_token, until: Date.now() + (j.expire - 300) * 1000, key };
  return tok.v;
}

/** 浏览器预览自测用（无头浏览器注入 window.__feishuMock）；装好的桌宠（Tauri）里永远不走这里 */
type FsMock = (method: string, path: string, body?: unknown) => unknown;
const fsMock = (): FsMock | undefined => (!IS_TAURI ? (globalThis as unknown as { __feishuMock?: FsMock }).__feishuMock : undefined);

export async function api(c: Cfg, method: string, path: string, body?: unknown) {
  const mk = fsMock();
  if (mk) return mk(method, path, body) as never;
  const t = await token(c);
  const r = await hfetch(`${API}/bitable/v1/apps/${c.appToken}${path}`, {
    method,
    headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json; charset=utf-8' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json();
  if (j.code !== 0) throw new Error(`飞书返回 ${j.code}：${j.msg}`);
  return j.data;
}

/** 防重复键：{日期}_{时间段}_ML_{内容hash8}，如 2026-11-26_0800-0900_ML_a3b1c9e2 */
function mealKey(m: { date: string; at: number; dishes: string[]; mealType: string; createdAt: number }) {
  const h = new Date(m.at).getHours();
  const p = (n: number) => String(n).padStart(2, '0');
  let x = 0x811c9dc5;
  for (const ch of `${m.mealType}|${m.dishes.join('、')}|${m.createdAt}`) x = Math.imul(x ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return `${m.date}_${p(h)}00-${p((h + 1) % 24)}00_ML_${x.toString(16).padStart(8, '0')}`;
}

/** 上传一张图做多维表格附件，返回 file_token */
export async function uploadMedia(c: Cfg, appToken: string, blob: Blob, name: string): Promise<string> {
  if (fsMock()) return `mock_file_${name}`;
  const t = await token(c);
  const fd = new FormData();
  fd.append('file_name', name);
  fd.append('parent_type', 'bitable_image');
  fd.append('parent_node', appToken);
  fd.append('size', String(blob.size));
  fd.append('file', blob, name);
  const r = await hfetch(`${API}/drive/v1/medias/upload_all`, { method: 'POST', headers: { Authorization: `Bearer ${t}` }, body: fd });
  const j = await r.json();
  if (j.code !== 0) throw new Error(`飞书上传图片失败 ${j.code}：${j.msg}`);
  return j.data.file_token;
}

let mealFieldCache: { id: string; set: Set<string> } | null = null;
async function mealFields(mc: Cfg, id: string): Promise<Set<string> | null> {
  if (mealFieldCache?.id === id) return mealFieldCache.set;
  try {
    const d = await api(mc, 'GET', `/tables/${id}/fields?page_size=100`);
    mealFieldCache = { id, set: new Set((d.items || []).map((x: { field_name: string }) => x.field_name)) };
    return mealFieldCache.set;
  } catch { return null; }
}

/**
 * 三餐 → 工作台的「三餐」表（表 16）；实拍照片再放一份进照片库「🍽️ 三餐」分类。
 * 表 ID 没填就只存本机。返回已写好的 { 本机 id → record_id } 和已删的本机 id。
 */
async function pushMeals(c: Cfg, d0: StoreData) {
  const out = { ids: {} as Record<string, string>, clean: [] as string[], gone: [] as string[], album: [] as string[] };
  if (!c.mealsTableId) return out;
  const app = c.mealsAppToken || c.appToken;
  const mc = { ...c, appToken: app };
  for (const m of d0.meals) {
    if (m.deleted) {
      if (m.feishuId) {
        try {
          await api(mc, 'DELETE', `/tables/${c.mealsTableId}/records/${m.feishuId}`);
        } catch {
          /* 已经没了 */
        }
      }
      out.gone.push(m.id);
      continue;
    }
    if (m.feishuId && !m.feishuDirty) continue;
    // 字段同手机 67c300e LeleSnap.saveMeal（工作台 Base 三餐表）；dedup_key = lele-meal|日期|餐别|毫秒
    const fields: Record<string, unknown> = {
      菜品: m.dishes.join('、') || m.mealType,
      食物: m.food || m.dishes.join('、') || undefined,
      份量: m.portion || undefined,
      估算热量: m.kcal && m.kcal > 0 ? m.kcal : undefined,
      营养备注: m.nutri || undefined,
      日期: new Date(m.date + 'T00:00').getTime(),
      餐别: m.mealType,
      记录时间: m.at,
      原话: m.raw || m.dishes.join('、') || '',
      source: 'human:lele',
      dedup_key: `lele-meal|${m.date}|${m.mealType}|${m.at}`,
    };
    for (const k of Object.keys(fields)) if (fields[k] === undefined) delete fields[k];
    let blob: Blob | null = null;
    if (m.img) {
      const { dataUrlToBlob } = await import('../meals');
      blob = dataUrlToBlob(m.img);
      fields['餐图'] = [{ file_token: await uploadMedia(c, app, blob, `meal-${m.date}-${m.mealType}.webp`) }];
      fields['配图来源'] = m.source || 'AI 配图';
    }
    const mf = await mealFields(mc, c.mealsTableId);
    if (mf) for (const k of ['食物', '份量', '估算热量', '营养备注']) if (k in fields && !mf.has(k)) delete fields[k];
    if (m.feishuId) await api(mc, 'PUT', `/tables/${c.mealsTableId}/records/${m.feishuId}`, { fields });
    else out.ids[m.id] = (await api(mc, 'POST', `/tables/${c.mealsTableId}/records`, { fields })).record.record_id;
    out.clean.push(m.id);
    if (c.galleryTableId && m.source === '实拍' && blob && !m.albumSynced) {
      try {
        // 照片库和计划/灵感/时间片在同一个 Base（成长仪表盘），不是三餐表那个 Base
        const tk = await uploadMedia(c, c.appToken, blob, `${m.mealType}-${m.date}.webp`);
        await api(c, 'POST', `/tables/${c.galleryTableId}/records`, {
          fields: { 照片: [{ file_token: tk }], 拍摄日期: m.at, 分类: '🍽️ 三餐', 描述: `${m.mealType} · ${m.dishes.join('、') || '一餐'}`, 标签: ['三餐', m.mealType], dedup_key: mealKey(m).replace('_ML_', '_PH_'), source: 'human:lele' },
        });
        out.album.push(m.id);
      } catch {
        /* 画廊没建好不影响三餐表 */
      }
    }
  }
  return out;
}

export function feishuReady(c: Cfg = getStore().settings.feishu) {
  return !!(c.appId && c.appSecret && c.appToken && c.todosTableId && c.ideasTableId);
}

export async function testFeishu(c: Cfg): Promise<{ ok: boolean; message: string }> {
  try {
    const d = await api(c, 'GET', `/tables/${c.todosTableId}/records?page_size=1`);
    const d2 = await api(c, 'GET', `/tables/${c.ideasTableId}/records?page_size=1`);
    const d3 = c.sliceTableId ? await api(c, 'GET', `/tables/${c.sliceTableId}/records?page_size=1`) : null;
    return { ok: true, message: `连上了：计划 ${d.total ?? 0} 条，灵感表 ${d2.total ?? 0} 条${d3 ? `，时间片 ${d3.total ?? 0} 条` : ''}` };
  } catch (e) {
    return { ok: false, message: String((e as Error).message || e) };
  }
}

const SEL = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) ? String(v[0] ?? '') : v && typeof v === 'object' && 'text' in v ? String((v as { text: string }).text) : '');
const TXT = (v: unknown): string => {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : (x as { text?: string })?.text ?? '')).join('');
  return '';
};
function fromRecord(rec: { record_id: string; fields: Record<string, unknown> }): TodoItem | null {
  const f = rec.fields;
  const title = TXT(f['计划名称']).trim();
  if (!title) return null;
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  const kind = (SEL(f['计划类型']) || '日计划') as PlanKind;
  const st = SEL(f['状态']);
  const done = st === '已完成' || st === '延期已完成' || f['是否完成'] === true;
  const ps = num(f['计划开始']);
  const pe = num(f['计划结束']);
  const day = num(f['日期']);
  const cat = SEL(f['分类']);
  return {
    id: `fs_${rec.record_id}`,
    title,
    kind: ['日计划', '周计划', '月计划'].includes(kind) ? kind : '日计划',
    mode: cat === '科研' ? 'research' : null,
    cat: cat || undefined,
    // 日计划：有开始时间就按开始时间提醒；周/月计划：计划结束当截止
    due: kind === '日计划' ? ps ?? day : pe,
    hasTime: kind === '日计划' && !!ps,
    isDeadline: kind !== '日计划' && !!pe,
    priority: PRI_BACK(SEL(f['优先级'])),
    status: done ? '已完成' : '待办',
    delayed: st === '已延期' || st === '延期已完成' || undefined,
    estMinutes: num(f['预计时长']),
    planStart: kind === '日计划' ? ps : null,
    planEnd: kind === '日计划' ? pe : null,
    doneAt: num(f['实际结束']) ?? (done ? Date.now() : null),
    energy: (ENERGY as readonly string[]).indexOf(SEL(f['精力'])) + 1 || undefined,
    pushed: num(f['推迟次数']) || undefined,
    actualMin: num(f['实际用时']) || undefined,
    ...(kind !== '日计划' && ps ? { rangeStart: ps } : {}),
    ...(/固定日程/.test(SEL(f['类型']) || TXT(f['类型'])) ? { sched: 'fixed' as const, repeat: parseRepeat(TXT(f['重复']) || SEL(f['重复'])), hasTime: true, planStart: ps ?? day, planEnd: pe, due: ps ?? day } : {}),
    raw: '',
    createdAt: day ?? ps ?? Date.now(),
    feishuId: rec.record_id,
  };
}

/** 拉回哪些：今天的日计划、本周的周计划、本月的月计划、没完成且带截止的 */
function wanted(f: Record<string, unknown>): boolean {
  const now = Date.now();
  const kind = SEL(f['计划类型']);
  const st = SEL(f['状态']);
  if (st === '已取消') return false;
  const done = st === '已完成' || st === '延期已完成' || f['是否完成'] === true;
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  const day = num(f['日期']), ps = num(f['计划开始']), pe = num(f['计划结束']);
  const overlaps = ([a, b]: [number, number]) => {
    const s0 = ps ?? day ?? pe, e0 = pe ?? ps ?? day;
    return s0 != null && e0 != null && s0 <= b && e0 >= a;
  };
  // 该做没做的：近两个月里没完成、没取消的（日常惯例那些不拉，免得刷屏）
  const src = TXT(f['source']);
  const when = pe ?? ps ?? day;
  if (!done && when != null && when < dayStart(now) && now - when < 62 * DAY && !/routine/.test(src)) return true;
  // 2026-12-12 日历：固定日程（重复的还没过结束日、不重复的近 6 周到 3 个月内）和 3 个月内还没做的日计划也拉回来
  if (/固定日程/.test(SEL(f['类型']) || TXT(f['类型']))) {
    const r = parseRepeat(TXT(f['重复']) || SEL(f['重复']));
    const at = ps ?? day;
    if (r.every !== 'none') return !r.until || r.until >= now - 42 * DAY;
    return at != null && at >= now - 42 * DAY && at <= now + 92 * DAY;
  }
  if (kind === '日计划' && !done && day != null && day >= dayStart(now) && day <= now + 92 * DAY) return true;
  if (kind === '日计划') return day != null ? dayStart(day) === dayStart(now) : !done && pe != null && pe >= dayStart(now);
  if (kind === '周计划') return overlaps(weekRange(now)) || (!done && pe != null && pe >= dayStart(now) && pe - now < 14 * DAY);
  if (kind === '月计划') return overlaps(monthRange(now)) || (!done && pe != null && pe >= dayStart(now) && pe - now < 62 * DAY);
  return false;
}

/** 手机端后加的列：飞书「计划」表里没有这一列就不写（静默跳过） */
const OPTIONAL_PLAN_FIELDS = ['精力', '推迟次数', '类型', '重复'];
let planFieldCache: { key: string; at: number; names: Set<string> } | null = null;
async function planFields(c: Cfg): Promise<Set<string>> {
  const key = `${c.appToken}/${c.todosTableId}`;
  if (planFieldCache && planFieldCache.key === key && Date.now() - planFieldCache.at < 30 * 60_000) return planFieldCache.names;
  const names = new Set<string>();
  try {
    let pt = '';
    for (let i = 0; i < 5; i++) {
      const r = await api(c, 'GET', `/tables/${c.todosTableId}/fields?page_size=100${pt ? `&page_token=${pt}` : ''}`);
      for (const it of r.items || []) if (it.field_name) names.add(it.field_name);
      if (!r.has_more || !r.page_token) break;
      pt = r.page_token;
    }
  } catch {
    /* 读不到列名：这次不写那两列 */
  }
  planFieldCache = { key, at: Date.now(), names };
  return names;
}

let busy = false;
/** 一次同步：先把本机新增/改动/删除写进飞书，再把飞书上的待办拉回来 */
export async function syncFeishu(pull = true): Promise<string> {
  const d0 = getStore();
  const c = d0.settings.feishu;
  if (!feishuReady(c) || busy) return '';
  busy = true;
  try {
    const todos = [...d0.todos, ...(d0.fixed || [])].filter((t) => !t.trial && (!t.feishuId || t.feishuDirty));
    const ideas = d0.ideas.filter((i) => !i.trial && !i.feishuId);
    const del = [...d0.feishuDeleted];
    const ids: Record<string, string> = {};
    const done = new Set<string>();
    const has = todos.length ? await planFields(c) : null;
    // 固定日程：表里没有「类型」「重复」两列就不往飞书写（写了也存不下重复规则），留在本机，设置里提示加列；不能丢数据
    let calMissing: string[] | null = null;
    if (has && has.size && todos.some((t) => t.sched === 'fixed')) calMissing = CAL_FIELDS.filter((k) => !has.has(k));
    for (const t of todos) {
      if (t.sched === 'fixed' && (!has || !has.size || (calMissing && calMissing.length))) continue;
      const fields = toFeishuFields(t, TODO_FIELDS);
      for (const k of OPTIONAL_PLAN_FIELDS) if (k in fields && !has?.has(k)) delete fields[k];
      if (t.feishuId) {
        // 只定日期（日计划、没时间）：把飞书上原来的计划开始/结束清掉，不然拉回来又变成定时的
        const dateOnly = planKind(t) === '日计划' && !t.hasTime && t.planStart == null && t.planEnd == null && !t.sched;
        await api(c, 'PUT', `/tables/${c.todosTableId}/records/${t.feishuId}`, { fields: { ...fields, 实际结束: t.doneAt ?? null, ...(dateOnly ? { 计划开始: null, 计划结束: null } : {}), ...(t.noDate ? { 日期: null, 计划开始: null, 计划结束: null } : {}) } });
      } else {
        const r = await api(c, 'POST', `/tables/${c.todosTableId}/records`, { fields });
        ids[t.id] = r.record.record_id;
      }
      done.add(t.id);
    }
    for (const i of ideas) {
      const r = await api(c, 'POST', `/tables/${c.ideasTableId}/records`, { fields: toFeishuFields(i, IDEA_FIELDS) });
      ids[i.id] = r.record.record_id;
    }
    const slices = c.sliceTableId ? [...d0.feishuSlices] : [];
    for (const x of slices) await api(c, 'POST', `/tables/${c.sliceTableId}/records`, { fields: toFeishuFields(x, SLICE_FIELDS) });
    const meals = await pushMeals(c, d0);
    for (const rid of del) {
      try {
        await api(c, 'DELETE', `/tables/${c.todosTableId}/records/${rid}`);
      } catch {
        /* 飞书上已经删了 */
      }
    }
    let remote: TodoItem[] | null = null;
    if (pull) {
      remote = [];
      let pt = '';
      for (let n = 0; n < 20; n++) {
        const r = await api(c, 'GET', `/tables/${c.todosTableId}/records?page_size=500${pt ? `&page_token=${pt}` : ''}`);
        for (const it of r.items || []) {
          if (!wanted(it.fields || {})) continue;
          const t = fromRecord(it);
          if (t) remote.push(t);
        }
        if (!r.has_more) break;
        pt = r.page_token;
      }
    }
    const stamp = new Date().toISOString();
    await mutate((d: StoreData) => {
      d.fixed = d.fixed || [];
      for (const t of [...d.todos, ...d.fixed]) {
        if (ids[t.id]) t.feishuId = ids[t.id];
        if (done.has(t.id)) delete t.feishuDirty;
      }
      if (calMissing) { if (calMissing.length) d.lastSync.calMissing = calMissing; else delete d.lastSync.calMissing; }
      for (const i of d.ideas) if (ids[i.id]) i.feishuId = ids[i.id];
      for (const m of d.meals) {
        if (meals.ids[m.id]) m.feishuId = meals.ids[m.id];
        if (meals.clean.includes(m.id)) delete m.feishuDirty;
        if (meals.album.includes(m.id)) m.albumSynced = true;
      }
      d.meals = d.meals.filter((m) => !meals.gone.includes(m.id));
      d.feishuDeleted = d.feishuDeleted.filter((x) => !del.includes(x));
      const sent = new Set(slices.map((x) => x.id));
      d.feishuSlices = d.feishuSlices.filter((x) => !sent.has(x.id));
      if (remote) {
        const byRid = new Map(remote.map((t) => [t.feishuId!, t]));
        for (const t of d.fixed) {
          const r = t.feishuId && byRid.get(t.feishuId);
          if (r && !t.feishuDirty && r.sched === 'fixed') Object.assign(t, { ...r, id: t.id, createdAt: t.createdAt });
          if (r) byRid.delete(t.feishuId!);
        }
        for (const t of d.todos) {
          const r = t.feishuId && byRid.get(t.feishuId);
          if (r && !t.feishuDirty) {
            // 工作台那边改过：以飞书为准（保留本机的提醒记录）
            Object.assign(t, { ...r, id: t.id, createdAt: t.createdAt, reminded: t.reminded });
          }
          if (r) byRid.delete(t.feishuId!);
        }
        for (const t of byRid.values()) if (!d.feishuDeleted.includes(t.feishuId!)) (t.sched === 'fixed' ? d.fixed : d.todos).push(t);
        // 飞书上删掉的：本机也删（只删同步过、本机没改的）
        const alive = new Set(remote.map((t) => t.feishuId));
        d.todos = d.todos.filter((t) => !t.feishuId || t.feishuDirty || alive.has(t.feishuId) || !!ids[t.id]);
        d.fixed = d.fixed.filter((t) => !t.feishuId || t.feishuDirty || alive.has(t.feishuId) || !!ids[t.id]);
      }
      d.lastSync.feishu = stamp;
      delete d.lastSync.feishuErr;
    });
    return `已同步 ${stamp.slice(11, 16)}`;
  } catch (e) {
    const msg = String((e as Error).message || e);
    await mutate((d) => {
      d.lastSync.feishuErr = msg;
    });
    return msg;
  } finally {
    busy = false;
  }
}

/* ───────── 表号空了：按表名自动找 ───────── */
type TableKey = 'todosTableId' | 'ideasTableId' | 'sliceTableId' | 'galleryTableId' | 'pomoTableId' | 'expenseTableId' | 'habitTableId' | 'habitCfgTableId' | 'mealsTableId' | 'dubanTableId';
/** [设置里的键, 在哪个 Base, 认得的表名（先精确对上，再看包含第一个关键字且只有一张）, 排除] */
export const TABLE_NAMES: [TableKey, 'main' | 'meals', string[], RegExp?][] = [
  ['todosTableId', 'main', ['计划', '今日计划表', '计划表']],
  ['ideasTableId', 'main', ['灵感表', '灵感记录', '备课灵感记录', '灵感箱']],
  ['sliceTableId', 'main', ['时间片', '每日实际时间记录']],
  ['galleryTableId', 'main', ['照片库', '画廊']],
  ['pomoTableId', 'main', ['设备状态']],
  ['expenseTableId', 'main', ['消费记录', '消费']],
  ['habitTableId', 'main', ['习惯打卡', '打卡'], /配置/],
  ['habitCfgTableId', 'main', ['习惯配置表', '习惯配置']],
  ['mealsTableId', 'meals', ['三餐', '三餐记录']],
  ...JW_TABLES,
];

async function listTables(c: Cfg, appToken: string): Promise<{ table_id: string; name: string }[]> {
  const t = await token(c);
  const out: { table_id: string; name: string }[] = [];
  let page = '';
  for (let i = 0; i < 10; i++) {
    const r = await hfetch(`${API}/bitable/v1/apps/${appToken}/tables?page_size=100${page ? `&page_token=${page}` : ''}`, { headers: { Authorization: `Bearer ${t}` } });
    const j = await r.json();
    if (j.code !== 0) throw new Error(`飞书返回 ${j.code}：${j.msg}`);
    out.push(...(j.data?.items || []));
    if (!j.data?.has_more || !j.data?.page_token) break;
    page = j.data.page_token;
  }
  return out;
}

export function pickTable(list: { table_id: string; name: string }[], names: string[], not?: RegExp): string {
  const clean = (x: string) => x.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').trim();
  for (const n of names) {
    const hit = list.find((t) => clean(t.name) === n);
    if (hit) return hit.table_id;
  }
  const many = list.filter((t) => t.name.includes(names[0]) && !(not && not.test(t.name)));
  return many.length === 1 ? many[0].table_id : '';
}

let filling: Promise<string> | null = null;
/** 有 appId + appSecret + appToken、但某个表号是空的：列出 Base 里的表，按表名找到就存下。返回找到了哪些 */
export function fillMissingTables(force = false): Promise<string> {
  if (filling) return filling;
  filling = (async () => {
    const c = getStore().settings.feishu;
    if (!c.appId || !c.appSecret || !c.appToken) return '';
    const todo = TABLE_NAMES.filter(([k, base]) => (force || !c[k]) && (base === 'main' || c.mealsAppToken));
    if (!todo.length) return '';
    const found: Partial<Record<TableKey, string>> = {};
    const lists: Record<string, { table_id: string; name: string }[]> = {};
    for (const [k, base, names, not] of todo) {
      const app = k === 'dubanTableId' ? c.dubanAppToken || c.mealsAppToken : base === 'meals' ? c.mealsAppToken : c.appToken;
      try {
        lists[app] ||= await listTables(c, app);
      } catch {
        continue;
      }
      const id = pickTable(lists[app], names, not);
      if (id && id !== c[k]) found[k] = id;
    }
    if (Object.keys(found).length) await mutate((d) => { for (const [k, v] of Object.entries(found)) if (force || !d.settings.feishu[k as TableKey]) d.settings.feishu[k as TableKey] = v; });
    return Object.keys(found).map((k) => TABLE_NAMES.find((x) => x[0] === k)![2][0]).join('、');
  })().finally(() => { filling = null; });
  return filling;
}

/** 某张表的表号：空的话先按表名找一次 */
export async function tableId(k: TableKey): Promise<string> {
  const v = getStore().settings.feishu[k];
  if (v) return v;
  await fillMissingTables().catch(() => '');
  return getStore().settings.feishu[k] || '';
}

/** 桌宠窗口里跑：每 20 秒推本机改动，每 2 分钟拉一次飞书 */
export function startFeishuLoop() {
  // 先把完整飞书设置写进存档（一次性迁移），再补空着的表号
  setTimeout(() => void pinFeishu().catch(() => undefined).then(() => fillMissingTables()).catch(() => ''), 1500);
  let n = 0;
  const go = () => {
    if (!feishuReady()) return;
    void syncFeishu(n++ % 6 === 0);
  };
  setTimeout(go, 3000);
  setInterval(go, 20_000);
}

/* ───────── 暂存文档：把链接追加到一篇飞书文档末尾 ───────── */
export const STASH_DOC_DEFAULT = FEISHU_DEFAULTS.stashDoc || '';

async function fsGet(c: Cfg, path: string, method = 'GET', body?: unknown) {
  const t = await token(c);
  const r = await hfetch(`${API}${path}`, { method, headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json; charset=utf-8' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (j.code !== 0) {
    const hint = /permission|forbidden|access|scope|权限/i.test(String(j.msg)) || [1770032, 131006, 99991672, 99991663, 1254302].includes(j.code)
      ? '（应用要在文档里有「可编辑」权限，并在飞书开放平台开通 wiki 节点读取和云文档编辑权限）' : '';
    throw new Error(`飞书返回 ${j.code}：${j.msg}${hint}`);
  }
  return j.data;
}

/** 文档链接 → docx 的 document_id */
async function stashDocId(c: Cfg): Promise<string> {
  const url = (c.stashDoc || STASH_DOC_DEFAULT).trim();
  const m = url.match(/\/(wiki|docx|docs)\/([A-Za-z0-9]+)/);
  if (!url) throw new Error('还没设暂存文档：去 设置→数据同步 粘贴一篇飞书文档或知识库链接');
  if (!m) throw new Error('暂存文档链接看不懂，去 设置→数据同步 里重新粘贴');
  if (m[1] !== 'wiki') return m[2];
  const d = await fsGet(c, `/wiki/v2/spaces/get_node?token=${m[2]}&obj_type=wiki`);
  if (d.node?.obj_type !== 'docx') throw new Error('这个知识库节点不是新版文档（docx），没法往里追加');
  return d.node.obj_token;
}

/** 追加一条：日期 · 备注，下面一行一个链接 */
export async function stashLinks(note: string, urls: string[]): Promise<void> {
  const c = getStore().settings.feishu;
  if (!c.appSecret) throw new Error('还没填飞书 App Secret（设置→数据同步）');
  const doc = await stashDocId(c);
  const n = new Date();
  const p2 = (x: number) => String(x).padStart(2, '0');
  const stamp = `${n.getFullYear()}-${p2(n.getMonth() + 1)}-${p2(n.getDate())} ${p2(n.getHours())}:${p2(n.getMinutes())}`;
  const txt = (elements: unknown[]) => ({ block_type: 2, text: { elements } });
  const children: unknown[] = [txt([{ text_run: { content: `📌 ${stamp}  `, text_element_style: { bold: true } } }, { text_run: { content: note || '暂存' } }])];
  for (const u of urls) children.push(txt([{ text_run: { content: u, text_element_style: { link: { url: encodeURIComponent(u) } } } }]));
  await fsGet(c, `/docx/v1/documents/${doc}/blocks/${doc}/children?document_revision_id=-1`, 'POST', { children });
}

/* ───────── 照片库（她 2026-12-01：发图「存」= 存进多维表格照片库，不是存电脑） ───────── */
let galleryCatCache: string[] | null = null;
/** 照片库「分类」单选的选项（读一次缓存） */
export async function galleryCats(): Promise<string[]> {
  if (galleryCatCache) return galleryCatCache;
  const c = getStore().settings.feishu;
  if (!feishuReady(c) || !c.galleryTableId) return [];
  try {
    const d = await api(c, 'GET', `/tables/${c.galleryTableId}/fields?page_size=100`);
    const f = (d.items || []).find((x: { field_name: string }) => x.field_name === '分类');
    galleryCatCache = ((f?.property?.options || []) as { name: string }[]).map((o) => o.name).filter(Boolean);
  } catch {
    galleryCatCache = [];
  }
  return galleryCatCache;
}
export function galleryCatsCached() {
  return galleryCatCache || [];
}
/** 一张图放进照片库，返回记录号 */
export async function savePhoto(blob: Blob, cat: string, desc: string): Promise<string> {
  const c = getStore().settings.feishu;
  if (!feishuReady(c)) throw new Error('飞书还没连上（设置 → 飞书）');
  if (!c.galleryTableId) throw new Error('设置里还没填照片库的表号');
  const at = Date.now();
  const tk = await uploadMedia(c, c.appToken, blob, `photo-${at}.webp`);
  const fields: Record<string, unknown> = { 照片: [{ file_token: tk }], 拍摄日期: at, 描述: desc || '随手存', source: 'human:lele', dedup_key: `PH_${at}` };
  if (cat) fields['分类'] = cat;
  const r = await api(c, 'POST', `/tables/${c.galleryTableId}/records`, { fields });
  return r.record?.record_id || '';
}
