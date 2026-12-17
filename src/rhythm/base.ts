/**
 * 「我的节奏」（rhythmB）公共部分：飞书表号、读写小工具、本机状态、季/周/月口径。
 * 和手机端「小乐」（LeleRhythm.kt / LeleSnowball.kt / LeleBenchData.kt / LeleStartData.kt）写同一份数据、同样的字段名和口径。
 */
import { FEISHU_DEFAULTS, GIFT } from '../personal';
import { api, pickTable } from '../sync/feishu';
import { getStore, mutate, type StoreData } from '../store';

/* ───────── 表 ───────── */
export type RTable =
  | 'dayReviewTableId' | 'startTableId'
  | 'goalsTableId' | 'projTableId' | 'weekReviewTableId' | 'monthReviewTableId' | 'flowerTableId'
  | 'expTableId' | 'tipTableId' | 'flowTableId' | 'fixedTableId' | 'moodTableId';

/** 设置里的键 → 认得的表名（先精确，再看只有一张包含第一个名字的） */
export const RTABLE_NAMES: Record<RTable, string[]> = {
  dayReviewTableId: ['日复盘', '日复盘表', '每日复盘'],
  startTableId: ['开个头记录', '开个头'],
  goalsTableId: ['愿景目标', '愿景目标表', '目标'],
  projTableId: ['项目任务追踪', '项目任务', '项目追踪', '项目'],
  weekReviewTableId: ['周复盘', '周复盘表', '每周复盘'],
  monthReviewTableId: ['月复盘', '月复盘表'],
  flowerTableId: ['生命之花评价', '生命之花', '生命之花评分'],
  expTableId: ['改进实验', '改进实验表'],
  tipTableId: ['个人锦囊库', '锦囊库', '锦囊'],
  flowTableId: ['流程库', '流程'],
  fixedTableId: ['固定时间', '固定时间表', '固定日程'],
  moodTableId: ['情绪日记', '情绪记录', '心情'],
};

type Cfg = StoreData['settings']['feishu'];
const fcfg = (): Cfg => getStore().settings.feishu;
const fget = (k: string) => ((fcfg() as unknown as Record<string, string | undefined>)[k] || '').trim();

/** 有应用号 + Secret + Base 就能用（不要求待办/灵感表都配好；rhythmA 的 fsOn 也走这里） */
export function rhythmReady(): boolean {
  const c = fcfg();
  return !!(c.appId && c.appSecret && c.appToken);
}
export function notReadyMsg(): string {
  return GIFT && !fcfg().appToken ? '这个要先开通飞书：请找送你桌宠的人帮你设置' : '还没连上飞书（设置 → 数据同步）';
}

let tableList: Promise<{ table_id: string; name: string }[]> | null = null;
async function listTables(): Promise<{ table_id: string; name: string }[]> {
  const out: { table_id: string; name: string }[] = [];
  let pt = '';
  for (let i = 0; i < 5; i++) {
    const d = await api(fcfg(), 'GET', `/tables?page_size=100${pt ? `&page_token=${pt}` : ''}`);
    out.push(...(d.items || []));
    if (!d.has_more || !d.page_token) break;
    pt = d.page_token;
  }
  return out;
}
/**
 * 表号（rhythmA、rhythmB 共用这一处）：settings.feishu → 安装包默认值（personal.ts FEISHU_DEFAULTS）→ 按表名找；
 * 找到就写进本机存档，以后安装包不带也不用重填。
 */
export async function rtable(k: RTable): Promise<string> {
  const have = fget(k);
  if (have) return have;
  let id = ((FEISHU_DEFAULTS as unknown as Record<string, string | undefined>)[k] || '').trim();
  if (!id) {
    tableList ||= listTables();
    try {
      id = pickTable(await tableList, RTABLE_NAMES[k]);
    } catch {
      tableList = null;
      id = '';
    }
  }
  if (!id) throw new Error(`飞书里没找到「${RTABLE_NAMES[k][0]}」表`);
  await mutate((d) => { const f = d.settings.feishu as unknown as Record<string, string>; if (!f[k]) f[k] = id; });
  return id;
}

/* ───────── 读写 ───────── */
export type Fields = Record<string, unknown>;
export interface Rec { id: string; f: Fields; mtime?: number }

function need() {
  if (!rhythmReady()) throw new Error(notReadyMsg());
}

/** 整张表（最多 page 页 × 500） */
export async function listAll(k: RTable, pages = 10, auto = false): Promise<Rec[]> {
  need();
  const t = await rtable(k);
  const out: Rec[] = [];
  let pt = '';
  for (let i = 0; i < pages; i++) {
    const d = await api(fcfg(), 'GET', `/tables/${t}/records?page_size=500${auto ? '&automatic_fields=true' : ''}${pt ? `&page_token=${pt}` : ''}`);
    for (const it of d.items || []) out.push({ id: it.record_id, f: it.fields || {}, mtime: it.last_modified_time });
    if (!d.has_more || !d.page_token) break;
    pt = d.page_token;
  }
  return out;
}

/** 按一个字段「等于」找第一条 */
export async function findOne(k: RTable, field: string, value: string): Promise<Rec | null> {
  need();
  const t = await rtable(k);
  const d = await api(fcfg(), 'POST', `/tables/${t}/records/search?page_size=1`, {
    filter: { conjunction: 'and', conditions: [{ field_name: field, operator: 'is', value: [value] }] },
  });
  const it = (d.items || [])[0];
  return it ? { id: it.record_id, f: it.fields || {} } : null;
}

export async function createRec(k: RTable, fields: Fields): Promise<string> {
  need();
  const t = await rtable(k);
  const d = await api(fcfg(), 'POST', `/tables/${t}/records`, { fields: clean(fields) });
  return d.record?.record_id || '';
}

export async function updateRec(k: RTable, id: string, fields: Fields): Promise<void> {
  need();
  const t = await rtable(k);
  await api(fcfg(), 'PUT', `/tables/${t}/records/${id}`, { fields: clean(fields) });
}

function clean(f: Fields): Fields {
  const o: Fields = {};
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== null && v !== '') o[k] = v;
  return o;
}

/** 任意字段值 → 文本（文本数组、单选、多选、公式/查找引用都认） */
export function txt(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' || typeof x === 'number' ? String(x) : txt((x as { text?: unknown; name?: unknown })?.text ?? (x as { name?: unknown })?.name ?? (x as { value?: unknown })?.value))).join('');
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (Array.isArray(o.text_arr)) return (o.text_arr as unknown[]).map(String).join('、');
    if ('value' in o) return txt(o.value);
    if ('text' in o) return txt(o.text);
  }
  return '';
}
export function num(v: unknown): number {
  if (typeof v === 'number') return v;
  const n = Number(txt(v));
  return Number.isFinite(n) ? n : 0;
}
export function list(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : txt(x))).filter(Boolean);
  const s = txt(v);
  return s ? [s] : [];
}

/* ───────── 本机状态（存档里的 rhythmB，不改 store.ts 的类型） ───────── */
export interface FixedRow { name: string; type: string; days: string[]; start: string; end: string; from: number; to: number }
export interface FlowStep { title: string; minutes: number; detail: string }
export interface Flow { id: string; name: string; steps: FlowStep[]; uses: number; recId?: string; source?: string }
export interface FlowRun { flowId: string; name: string; steps: FlowStep[]; i: number; stepAt: number; pausedAt: number; pauseAcc: number; startedAt: number; spent: number[] }
export interface MoodLog { at: number; level: number; feels: string[]; note: string }
export interface FocusItem { id: string; name: string; next: string; what: string }
export interface RB {
  cfg?: {
    on?: boolean; weekAt?: string; monthAt?: string; quarterAt?: string; expOn?: boolean; expAt?: string;
    /** 今天页（2026-12-04 照手机 android-v0.1.52.37 搬）：每日精力上限、专注过半问一句、流程语音报步、节奏窗口皮肤、红色扇形倒计时 */
    energyCap?: number; checkIn?: boolean; voice?: boolean; skin?: RSkin; sector?: boolean;
  };
  done?: Record<string, number>;
  posted?: Record<string, string>;
  snooze?: Record<string, number>;
  focus?: { week: string; items: FocusItem[] };
  fixed?: FixedRow[];
  fixedAt?: number;
  flows?: Flow[];
  flowsAt?: number;
  run?: FlowRun | null;
  moods?: MoodLog[];
  tipLast?: { id: string; name: string; stars: number; at: number };
  expChk?: Record<string, string>;
  /** 专注过半已经问过的那一轮（pomo.round） */
  checkedRound?: string;
}
export const rb = (d: StoreData = getStore()): RB => ((d as unknown as { rhythmB?: RB }).rhythmB ||= {});
export function rbMut(fn: (r: RB) => void) {
  return mutate((d) => fn(rb(d)));
}
export const cfgOf = (r: RB = rb()) => ({ on: true, weekAt: '20:30', monthAt: '20:30', quarterAt: '09:00', expOn: true, expAt: '21:30', energyCap: 10, checkIn: true, voice: true, skin: '' as RSkin, sector: false, ...(r.cfg || {}) });
/** 「我的节奏」窗口皮肤：'' 跟角色颜色；石头记；翁法罗斯·夜（原暗色）；翁法罗斯·昼（亮色，同手机 bg #F6F1E6 / surface #FFFCF5 / accent #8C6A2B） */
export type RSkin = '' | 'stone' | 'amph-night' | 'amph-day';
export const RSKINS: [RSkin, string][] = [['', '跟角色'], ['stone', '石头记'], ['amph-night', '翁法罗斯·夜'], ['amph-day', '翁法罗斯·昼']];
/** 红色扇形倒计时显示吗：石头记皮肤默认显示，其它皮肤看开关 */
export const sectorOn = () => { const c = cfgOf(); return c.skin === 'stone' || !!c.sector; };

/* ───────── 日期口径（和手机一致） ───────── */
const p2 = (n: number) => String(n).padStart(2, '0');
export const dayKey = (ms = Date.now()) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
export const day0 = (ms = Date.now()) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const hmOf = (ms: number) => { const d = new Date(ms); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
export const minOf = (hm: string, def = 0) => { const m = /^(\d{1,2})[:：](\d{2})$/.exec((hm || '').trim()); return m ? +m[1] * 60 + +m[2] : def; };

/** 季度：12–2 月、3–5 月、6–8 月、9–11 月（跟学期走） */
export function quarter(now = Date.now()) {
  const c = new Date(day0(now));
  const m = c.getMonth();
  const back = (m - 11 + 12) % 3;
  const s = new Date(c.getFullYear(), m - back, 1);
  const e = new Date(s.getFullYear(), s.getMonth() + 3, 1).getTime() - 1;
  const ed = new Date(e);
  const label = `${s.getFullYear()}年${s.getMonth() + 1}月–${s.getFullYear() === ed.getFullYear() ? '' : ed.getFullYear() + '年'}${ed.getMonth() + 1}月`;
  return { key: `${s.getFullYear()}-${p2(s.getMonth() + 1)}`, label, start: s.getTime(), end: e, dayIn: Math.floor((c.getTime() - s.getTime()) / 86400000) };
}

/** 周：周一到周日；周一、周二补做的是上一周 */
export function reviewWeek(now = Date.now()) {
  const c = new Date(day0(now));
  const dow = c.getDay(); // 0 = 周日
  c.setDate(c.getDate() - ((dow + 6) % 7));
  if (dow === 1 || dow === 2) c.setDate(c.getDate() - 7);
  // ISO 周数（手机用 Calendar MONDAY + minimalDays 4，也是 ISO）
  const th = new Date(c); th.setDate(th.getDate() + 3);
  const y = th.getFullYear();
  const j4 = new Date(y, 0, 4);
  const wk = 1 + Math.round(((day0(th.getTime()) - day0(j4.getTime())) / 86400000 - 3 + ((j4.getDay() + 6) % 7)) / 7);
  const end = new Date(c); end.setDate(end.getDate() + 6);
  const md = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;
  return { key: `${c.getFullYear()}-W${wk}`, label: `第${wk}周（${md(c)}-${md(end)}）`, start: c.getTime() };
}

/** 月：20 号以后复盘本月，之前补上个月 */
export function reviewMonth(now = Date.now()) {
  const c = new Date(day0(now));
  if (c.getDate() < 20) c.setMonth(c.getMonth() - 1, 1); else c.setDate(1);
  return { key: `${c.getFullYear()}-${p2(c.getMonth() + 1)}`, label: `${c.getFullYear()}年${c.getMonth() + 1}月`, start: c.getTime() };
}

export const ME = 'human:lele';
