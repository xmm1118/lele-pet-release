/**
 * 节奏功能（日复盘 / 早上挑一件 / 开个头 / 主动问专注）用到的飞书小工具。
 * 和手机端「小乐」写同一个 Base（成长仪表盘）、同一套字段和 dedup_key（见 lele-android LeleRhythm.kt / LeleBenchData.kt）。
 * 表号：先看本机存档 settings.feishu[键]（默认值在 personal.ts），空了就按表名在 Base 里找一次并存下。
 */
import { api, tableId } from '../sync/feishu';
import { rhythmReady, rtable as rtableB, type RTable } from './base';
import { getStore, mutate, nowMs } from '../store';
import { GIFT } from '../personal';

/** 没连飞书时的说法（礼物版：找送你桌宠的人开通） */
export const NO_FS = GIFT ? '这个要连飞书才能用，找送你桌宠的人开通' : '还没在设置里连上飞书';

export const ME = 'human:lele';
const DAY = 86_400_000;

/** rhythmA 的短名 → 设置里的键（表号查找和 rhythmB 共用 base.ts 的 rtable） */
export const RHYTHM_TABLES = {
  day: 'dayReviewTableId',
  week: 'weekReviewTableId',
  proj: 'projTableId',
  start: 'startTableId',
  fixed: 'fixedTableId',
} as const satisfies Record<string, RTable>;
export type RhythmTable = keyof typeof RHYTHM_TABLES | 'plan' | 'slice';

const cfg = () => getStore().settings.feishu;

/** 有应用号 + Secret + Base 就能用（同 base.ts rhythmReady） */
export const fsOn = rhythmReady;

export async function rtable(k: RhythmTable): Promise<string> {
  if (k === 'plan') return tableId('todosTableId');
  if (k === 'slice') return tableId('sliceTableId');
  if (!fsOn()) return '';
  try { return await rtableB(RHYTHM_TABLES[k]); } catch { return ''; }
}

async function need(k: RhythmTable): Promise<string> {
  if (!fsOn()) throw new Error(NO_FS);
  if (k === 'plan') { const t = await tableId('todosTableId'); if (!t) throw new Error('飞书里没找到「计划」表'); return t; }
  if (k === 'slice') { const t = await tableId('sliceTableId'); if (!t) throw new Error('飞书里没找到「时间片」表'); return t; }
  return rtableB(RHYTHM_TABLES[k]);
}

export type Fields = Record<string, unknown>;
export interface Row { id: string; f: Fields }

/** 文本 / 单选 / 多选 / 富文本 → 字符串 */
export const str = (v: unknown): string => {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? String((x as { text?: string; name?: string }).text ?? (x as { name?: string }).name ?? '') : String(x))).join('');
  if (typeof v === 'object') {
    const o = v as { text?: string; text_arr?: string[]; value?: unknown };
    if (o.text_arr) return o.text_arr.join('、');
    if (o.text) return o.text;
    if (o.value !== undefined) return str(o.value);
  }
  return '';
};
export const num = (v: unknown): number => {
  if (typeof v === 'number') return v;
  const n = Number(str(v));
  return Number.isFinite(n) ? n : 0;
};
/** 关联字段 → record_id 列表（列表接口和搜索接口给的样子不一样，都认） */
export const links = (v: unknown): string[] => {
  const out: string[] = [];
  const walk = (x: unknown) => {
    if (!x) return;
    if (typeof x === 'string') { if (/^rec/.test(x)) out.push(x); return; }
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (typeof x === 'object') {
      const o = x as { link_record_ids?: string[]; record_ids?: string[]; record_id?: string };
      if (o.link_record_ids) o.link_record_ids.forEach(walk);
      if (o.record_ids) o.record_ids.forEach(walk);
      if (o.record_id) walk(o.record_id);
    }
  };
  walk(v);
  return [...new Set(out)];
};

/** 某张表「日期」是今天的行（和手机 todayRows 一样用 Today 过滤） */
export async function todayRows(k: RhythmTable, dateField = '日期'): Promise<Row[]> {
  const t = await need(k);
  const out: Row[] = [];
  let pt = '';
  for (let i = 0; i < 5; i++) {
    const d = await api(cfg(), 'POST', `/tables/${t}/records/search?page_size=500${pt ? `&page_token=${pt}` : ''}`, {
      filter: { conjunction: 'and', conditions: [{ field_name: dateField, operator: 'is', value: ['Today'] }] },
    });
    for (const it of d.items || []) out.push({ id: it.record_id, f: it.fields || {} });
    if (!d.has_more || !d.page_token) break;
    pt = d.page_token;
  }
  return out;
}

/** 整张表（最多 max 行，按创建顺序取最后的） */
export async function allRows(k: RhythmTable, max = 2000): Promise<Row[]> {
  const t = await need(k);
  const out: Row[] = [];
  let pt = '';
  for (let i = 0; i < 20; i++) {
    const d = await api(cfg(), 'GET', `/tables/${t}/records?page_size=500${pt ? `&page_token=${pt}` : ''}`);
    for (const it of d.items || []) out.push({ id: it.record_id, f: it.fields || {} });
    if (!d.has_more || !d.page_token) break;
    pt = d.page_token;
  }
  return out.slice(-max);
}

export async function createRow(k: RhythmTable, fields: Fields): Promise<string> {
  const t = await need(k);
  const d = await api(cfg(), 'POST', `/tables/${t}/records`, { fields });
  return d.record?.record_id || '';
}
export async function updateRow(k: RhythmTable, id: string, fields: Fields): Promise<void> {
  const t = await need(k);
  await api(cfg(), 'PUT', `/tables/${t}/records/${id}`, { fields });
}

export async function deleteRow(k: RhythmTable, id: string): Promise<void> {
  const t = await need(k);
  await api(cfg(), 'DELETE', `/tables/${t}/records/${id}`);
}
/** 按条件搜（conditions 是飞书 filter 的 conditions），最多 maxPages×500 行 */
export async function searchRows(k: RhythmTable, conditions: unknown[], maxPages = 4): Promise<Row[]> {
  const t = await need(k);
  const out: Row[] = [];
  let pt = '';
  for (let i = 0; i < maxPages; i++) {
    const d = await api(cfg(), 'POST', `/tables/${t}/records/search?page_size=500${pt ? `&page_token=${pt}` : ''}`, { filter: { conjunction: 'and', conditions } });
    for (const it of d.items || []) out.push({ id: it.record_id, f: it.fields || {} });
    if (!d.has_more || !d.page_token) break;
    pt = d.page_token;
  }
  return out;
}
export interface FieldInfo { name: string; type: number; linkTable?: string }
const fieldInfoCache = new Map<string, FieldInfo[]>();
/** 字段名 + 类型（18 单向关联 / 21 双向关联 时带上关联到的表） */
export async function fieldInfo(k: RhythmTable): Promise<FieldInfo[]> {
  const t = await need(k);
  if (fieldInfoCache.has(t)) return fieldInfoCache.get(t)!;
  const d = await api(cfg(), 'GET', `/tables/${t}/fields?page_size=100`);
  const list: FieldInfo[] = (d.items || []).map((x: { field_name: string; type: number; property?: { table_id?: string } }) => ({ name: x.field_name, type: x.type, linkTable: x.property?.table_id }));
  fieldInfoCache.set(t, list);
  return list;
}

const fieldCache = new Map<string, string[]>();
/** 表里有哪些字段（写可选字段前先看一眼） */
export async function fieldNames(k: RhythmTable): Promise<string[]> {
  const t = await need(k);
  if (fieldCache.has(t)) return fieldCache.get(t)!;
  const d = await api(cfg(), 'GET', `/tables/${t}/fields?page_size=100`);
  const names = (d.items || []).map((x: { field_name: string }) => x.field_name);
  fieldCache.set(t, names);
  return names;
}

/* ───────── 日期小工具（和手机 LeleStartStore.day 一样：本地时区 yyyy-MM-dd） ───────── */
const p2 = (n: number) => String(n).padStart(2, '0');
export const dayOf = (ms = nowMs()) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
export const day0 = (ms = nowMs()) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const hhmm = (ms: number) => { const d = new Date(ms); return `${p2(d.getHours())}${p2(d.getMinutes())}`; };
export const hm = (min: number) => `${p2(Math.floor(min / 60) % 24)}:${p2(min % 60)}`;
export const nowMin = () => { const d = new Date(nowMs()); return d.getHours() * 60 + d.getMinutes(); };
export const mondayOf = (ms = nowMs()) => { const s = day0(ms); return s - ((new Date(s).getDay() + 6) % 7) * DAY; };

/* ───────── 本机记的节奏状态（存档里的 rhythm 键；不占 Settings 类型） ───────── */
export interface RhythmLocal {
  /** 今天已写过日复盘 / 已挑过一件（本机或从飞书看到）：值是那天的 yyyy-MM-dd */
  dayDone?: string;
  picked?: string;
  pickedWhat?: string;
  /** 主动问专注：今天先不（yyyy-MM-dd）、各触发上次问的时间 */
  pushOff?: string;
  pushAt?: Record<string, number>;
  /** 「再玩 10 分钟」到这个时间再问 */
  snooze?: number;
  /** 开个头记录（本机留一份，看做前做后对照） */
  starts?: { at: number; goal: string; before: number; after: number; done: number; total: number }[];
  /** 桌宠胶囊/本周安排里点了某件任务：今天页打开后弹它的编辑框 */
  editReq?: { id: string; at: number };
  /** 本机暂存的日复盘（没连飞书时） */
  days?: Record<string, Record<string, string>>;
}
export const local = (): RhythmLocal => ((getStore() as unknown as { rhythm?: RhythmLocal }).rhythm) || {};
export async function setLocal(fn: (r: RhythmLocal) => void) {
  await mutate((d) => {
    const x = d as unknown as { rhythm?: RhythmLocal };
    x.rhythm ||= {};
    fn(x.rhythm);
  });
}
