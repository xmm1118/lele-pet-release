/**
 * 桌宠的全部数据：一个 JSON 文件（Windows：%APPDATA%\com.deskbuddy.pet\lele-pet-data.json）。
 * 每个窗口都「现读 → 改 → 立刻写回」，写完 Rust 会广播 store-changed，其它窗口重新读。
 */
import type { PlayCfg } from './playcfg';
import type { FxCfg } from './fxcfg';
import { FEISHU_DEFAULTS, OLD_BASES } from './personal';
import { invoke, listen, WINDOW_LABEL } from './platform';
import type { WorkMode } from './assistant/modes';
import type { CustomAcc, Outfit } from './outfit';

export type ScreenRole = 'work' | 'bgm' | 'timer' | 'none';

/** 还要做的（没完成、没取消） */
export const isOpenTodo = (t: { status: string }) => t.status !== '已完成' && t.status !== '已取消';

export interface TodoItem {
  id: string;
  title: string;
  mode: WorkMode | null;
  due: number | null;
  hasTime: boolean;
  isDeadline?: boolean;
  priority: string;
  status: '待办' | '已完成' | '已取消';
  /** 推迟过（飞书「已延期」；之后完成记「延期已完成」） */
  delayed?: boolean;
  estMinutes: number | null;
  planStart: number | null;
  planEnd: number | null;
  doneAt: number | null;
  raw: string;
  createdAt: number;
  /** 提醒过的阶段：'pre' 提前 10 分钟，'due' 到点 */
  reminded?: string[];
  trial?: boolean;
  /** 同步到飞书后记下 record_id */
  feishuId?: string;
  /** 本机改了状态/安排，还没写回飞书 */
  feishuDirty?: boolean;
  /** 飞书「计划」表的计划类型：日计划 / 周计划 / 月计划 */
  kind?: PlanKind;
  /** 计划分类（工作/科研/成长/运动/休息/社交/娱乐/日常/机动） */
  cat?: string;
  /** 飞书「精力」：1 轻 / 2 中 / 3 重（同手机 LeleBench.ENERGY）；没标不写 */
  energy?: number;
  /** 飞书「推迟次数」：过点没做又往后拖、收工挪明天各 +1 */
  pushed?: number;
  /** 飞书「实际用时」（分），只读，做完的块显示「估X 实Y」 */
  actualMin?: number;
  /** 拆分出来的子任务：原任务的飞书 record_id（没同步过就是本机 id）和名字（备注里也写「父项目：…」） */
  parentId?: string;
  parentTitle?: string;
  /** 编辑时她把日期清空了（未排期）：同步时把飞书的日期/计划开始/计划结束也清掉 */
  noDate?: boolean;
  /** 胶囊日历（2026-12-12）：fixed = 固定日程（上课、例会；放在 d.fixed 里，不算待办），飞书「类型」=固定日程 */
  sched?: 'fixed';
  /** 固定日程的重复规则：只存一行，显示时展开；飞书「重复」列（例：每周;至2027-01-16;跳过2026-12-22） */
  repeat?: CalRepeat;
  /** 周/月计划从飞书读回的「计划开始」（日计划用 planStart） */
  rangeStart?: number | null;
}

export interface CalRepeat {
  every: 'none' | 'week' | '2week' | 'month';
  /** 到哪天为止（含这天，当天 0 点的毫秒）；没有 = 一直重复 */
  until?: number | null;
  /** 这几次不上：'2026-12-22' */
  skip?: string[];
}

export type PlanKind = '日计划' | '周计划' | '月计划';

/** 一轮番茄 → 飞书「时间片」表的一条 */
export interface SliceItem {
  id: string;
  start: number;
  end: number;
  min: number;
  task: string;
  mode: WorkMode | null;
  cat?: string;
  /** 写进飞书「备注」的附加一句（比如摄像头识别次数） */
  note?: string;
}

export interface IdeaItem {
  id: string;
  content: string;
  mode: WorkMode | null;
  /** 九类分类（和计划同一套）；旧数据没有 */
  cat?: string;
  tags: string[];
  createdAt: number;
  raw: string;
  trial?: boolean;
  feishuId?: string;
}

/** 番茄钟（桌宠窗口负责走时、发星琼） */
export interface PomoState {
  phase: 'idle' | 'focus' | 'break';
  startedAt: number;
  endsAt: number;
  totalSec: number;
  task: string;
  trial?: boolean;
  /** 计时屏上的番茄钟在走（那一页说了算，结算靠它发来的「完成一轮」） */
  clock?: boolean;
  /** 和手机共用番茄钟：这一轮的 ID（电脑 pc-xxxxxxxx）、谁发起的、是否暂停中 */
  round?: string;
  origin?: 'pc' | 'phone';
  paused?: boolean;
  /** 刚被停止/终止的时间（空闲时带着）：计时屏据此把那页也停下，几秒内不把那页的计时当成「她在那页点了开始」（2026-12-09） */
  stoppedAt?: number;
}

/** 星琼账本：每一笔都有唯一 key，和工作台互相同步时靠它去重 */
export interface LedgerEntry {
  key: string;
  amt: number;
  reason: string;
  at: string; // ISO
  /** 番茄钟一轮的分钟数（同步到工作台 __pomo.min） */
  pomoMin?: number;
  trial?: boolean;
}

export interface Settings {
  /** 角色 id；导入的 Codex 宠物是 'codex:<id>' */
  character: string;
  /** 旧版配饰开关（保留兼容，现在用 outfits） */
  accessories: Partial<Record<string, string[]>>;
  /** 每个角色一套装扮：帽子 / 眼镜耳机 / 键盘 / 鼠标 / 桌子 */
  outfits: Partial<Record<string, Partial<Outfit>>>;
  /** 自己上传的配饰（图片存成 dataURL） */
  customAcc: CustomAcc[];
  /** desk = 坐在小桌子后面敲键盘（默认）；stand = 站着 */
  view: 'desk' | 'stand' | 'kbd' | 'free';
  /** 手打键盘时按键字母弹出来（只显示，不存） */
  keyLabels?: boolean;
  /** 左撇子的角色（手打键盘时鼠标放左手边） */
  lefty?: string[];
  followMouse: boolean;
  typingLink: boolean;
  autoHideFullscreen: boolean;
  followCursorScreen: boolean;
  autoTimerScreen: boolean;
  screens: Record<string, ScreenRole>;
  pomoFocus: number;
  pomoBreak: number;
  /** 和手机同步番茄钟（飞书「设备状态」表的「番茄钟」那一行），默认开 */
  pomoSync?: boolean;
  /** 番茄钟「准备」画面勾了「记住上次，下次直接开始」：点🍅直接按 pomoFocus+pomoBreak 开始（她 2026-12-03） */
  pomoRemember?: boolean;
  /** 专注时可以点猫（耳朵动/咕噜、点多了睁一只眼）；关掉后专注时点猫没反应。默认开（2026-12-03） */
  catTap?: boolean;
  /** 猫猫的小鱼干：每完成一轮番茄 +1 根（have），点一下喂给猫（fed 记喂过多少根） */
  catFish?: { have: number; fed: number };
  /** 每个角色的番茄钟样式：工作台那几套的 id，或 'simple'（预设：主题色 + 角色） */
  clockStyle: Record<string, string>;
  /** 语音和生图接口（见 ai.ts）；Key 只存本机 */
  ai?: { asr?: Record<string, unknown>; tts?: Record<string, unknown>; image?: Record<string, unknown> };
  remindBefore: number;
  sleepyHour: number;
  /** 深夜犯困（打瞌睡、说困了）可以整个关掉；她 2026-12-01 要的 */
  sleepyOn?: boolean;
  /** 开工/收工小结（她 2026-12-01 要的） */
  briefOn?: boolean;
  /** 几点收工（出收工小结） */
  offHour?: number;
  /** 今天已经出过的小结：{start: '2026-12-01', end: '…'} */
  briefLog?: { start?: string; end?: string };
  petScale: number;
  /** 桌宠大小：按「屏幕|角色」分别记（0.5–1.5）；没记过的用 petSizeDefault */
  petSizes: Record<string, number>;
  petSizeDefault: number;
  /** 桌宠下方的语音/输入/通知按钮：一直显示 / 鼠标停上去才显示 / 关掉 */
  petBar: 'show' | 'hover' | 'off';
  /** 下面那排按钮放哪些（她 2026-12-01：要自选）；没设过 = 默认那 5 个 */
  petBarBtns?: string[];
  /** 她想不想开机自启（2026-12-04）：每次启动按它重新登记一次，exe 换了位置/更新后路径才不会过期；没设过 = 看系统里登记了没有 */
  autostart?: boolean;
  /** 已经提示过的新版本号（同一版只提示一次） */
  updNoticed?: string;
  /** 上次运行的版本号（更新后头顶冒「我更新到 x 啦」气泡用） */
  seenBuild?: string;
  /** 玩法（src/playcfg.ts）：手模式、上窗、点醒、小跟班 */
  play?: Partial<PlayCfg>;
  /** 语音对话光球（src/orb/orbCfg.ts）：颜色、免提、字幕、每个角色的音色、小窗位置 */
  orb?: Partial<import('./orb/orbCfg').OrbCfg>;
  /** 小玩法与音效（src/fxcfg.ts）：陪敲、飞、唱歌、钻洞、音效 */
  fx?: Partial<FxCfg>;
  /** 桌面壁纸（src/wall.ts）：图片/视频/关闭、文件、填充方式、暂停条件、右键菜单开关 */
  wall?: Partial<import('./wall').WallCfg>;
  mode: WorkMode;
  /** 小助手看不出分类时用的九类默认值 */
  defaultCat: string;
  provider: 'rules' | 'llm';
  feishu: {
    appId: string;
    appSecret: string;
    appToken: string;
    todosTableId: string;
    ideasTableId: string;
    sliceTableId: string;
    endpoint: string;
    /** 工作台三餐表（表 16）所在 Base；空 = 和上面同一个 */
    mealsAppToken: string;
    mealsTableId: string;
    /** 工作台照片库（画廊）表：实拍三餐照片放进「🍽️ 三餐」分类 */
    galleryTableId: string;
    /** 「设备状态」表（和手机共用番茄钟）和里面 键=番茄钟 那一行的 record_id（行号空了会按 键 搜） */
    pomoTableId: string;
    pomoRowId: string;
    /** 「消费记录」「习惯打卡」「习惯配置表」 */
    expenseTableId: string;
    habitTableId: string;
    habitCfgTableId: string;
    /** 暂存文档（飞书 wiki 或 docx 链接）：「暂存 + 链接」追加到这篇文档末尾 */
    stashDoc?: string;
    /** 礼物版不用 */
    dubanTableId?: string;
    /** 礼物版不用 */
    dubanAppToken?: string;
  };
  /** 飞书设置已经整份写进本机存档的版本（pinFeishu）；写过之后安装包里不带默认表号也不用重填 */
  feishuPinned?: number;
  /** 电脑通知（她 2026-12-02，src/sysnotify.ts）：读别的软件弹的 Windows 通知，桌宠冒泡；默认开 */
  notifyOn?: boolean;
  /** 番茄钟专注中只记不弹；默认开 */
  notifyDnd?: boolean;
  /** all = 全部；allow = 只看名单里的软件；block = 名单里的软件不看 */
  notifyFilter?: 'all' | 'allow' | 'block';
  /** 名单：软件名或关键词，逗号 / 空格分开（例：微信, 飞书, Codex） */
  notifyApps?: string;
  /** 常驻伙伴（她 2026-12-02「叫个伙伴来」）：角色 id，最多 3 个；打开桌宠时自动叫出来 */
  buddies?: string[];
  /** 每个伙伴的大小（相对主桌宠身高，0.5–1.6，默认 1；她 2026-12-02） */
  buddySize?: Record<string, number>;
  /** 胶囊日历（2026-12-12）：上次看的 周 / 月；周日开头；固定日程提前几分钟说一句（0 = 不说）；藏起来的类别 */
  calView?: 'week' | 'month';
  calSunday?: boolean;
  calRemind?: number;
  calHide?: string[];
  /** 聊天模式（2026-12-15，src/chatq/）：桌宠不定时弹 1–3 道小问题；on 默认开，freq 少/中/多，off = 不想被问的话题 id */
  chatq?: { on?: boolean; freq?: 'low' | 'mid' | 'high'; off?: string[] };
  /** 状态机四数值（2026-12-15，src/vitals/）：总开关默认关；每个数值单独开关 */
  vitals?: Partial<import('./vitals/model').VCfg>;
  /** 打开软件就开工（2026-12-15，src/appwatch/）：总开关默认关 */
  appwatch?: Partial<import('./appwatch/model').AwCfg>;
}

export interface StoreData {
  v: number;
  settings: Settings;
  todos: TodoItem[];
  ideas: IdeaItem[];
  pomo: PomoState;
  ledger: LedgerEntry[];
  /** 从工作台导入的星琼余额（基数），桌宠自己挣的在 ledger 里 */
  jadeBase: number;
  /** 已经包含在 jadeBase 里的奖励 key（来自工作台 __shop.rx） */
  baseKeys: string[];
  stats: Record<string, { keys: number; clicks?: number; focusMin: number; rounds: number }>;
  keyTotal: number;
  petPos: { x: number; y: number; monitor: string } | null;
  /** 胶囊上次被拖到的位置（物理像素，左上角） */
  capPos?: { x: number; y: number; monitor: string } | null;
  trial: { done: boolean; active: boolean; step: number };
  lastSync: { exported?: string; imported?: string; feishu?: string; feishuErr?: string; /** 飞书「计划」表缺的列（固定日程要用），缺了就只存本机 */ calMissing?: string[] };
  /** 本机删掉、待从飞书删除的 record_id */
  feishuDeleted: string[];
  /** 待写进飞书「时间片」的番茄 */
  feishuSlices: SliceItem[];
  /** 三餐记录（图片是压好的 webp dataURL，约 512px） */
  meals: MealItem[];
  /** 桌宠窗口交给小助手处理的一句话 / 一张图（拖图、粘贴、底下输入框、按住说话） */
  inbox: { text?: string; pic?: string; ts: number } | null;
  /** 提醒和通知（最新在前，最多 50 条） */
  notices: NoticeItem[];
  /** 电脑上别的软件弹的通知（最新在前，最多 50 条，只存本机） */
  sysNotes: SysNoteItem[];
  /** 固定日程（胶囊日历）：和待办分开放，免得被当成「没做完的」 */
  fixed?: TodoItem[];
  /** 固定日程开始前提醒过的那几次（id@日期，最多留 60 条） */
  calReminded?: string[];
  /** 聊天模式的状态：下次几点问、最近问过的话题（不重复）、勿扰到几点 */
  chatq?: { nextAt?: number; recent?: { id: string; at: number }[]; snooze?: number };
  /** 聊天模式的问答记录（最多 80 条），对话窗打开时接在前面显示 */
  chatLog?: ChatLogItem[];
  /** 她最近一次在对话窗/桌宠输入框说话的时间：刚聊过就不主动弹问题 */
  chatAt?: number;
  /** 状态机四数值的当前值（src/vitals/model.ts VState） */
  vitals?: import('./vitals/model').VState;
}

export interface ChatLogItem { who: 'pet' | 'me'; text: string; ts: number; src: 'chatq' }

export interface SysNoteItem {
  id: string;
  /** 来源软件（显示名） */
  app: string;
  /** Windows 的 AUMID，名单过滤时也会匹配它 */
  appId: string;
  title: string;
  body: string;
  ts: number;
  read: boolean;
}

export interface MealItem {
  id: string;
  date: string;
  at: number;
  mealType: '早餐' | '午餐' | '晚餐' | '零食';
  dishes: string[];
  raw: string;
  /** 实拍 / AI 配图 / 空（插画卡） */
  source: '实拍' | 'AI 配图' | '';
  img?: string;
  feishuId?: string;
  feishuDirty?: boolean;
  albumSynced?: boolean;
  /** 删了但飞书上还有，等同步时删掉 */
  deleted?: boolean;
  createdAt: number;
  /** 小乐估的（同手机 LeleSnap.guessMeal；三餐表 食物/份量/估算热量/营养备注），可改 */
  food?: string;
  portion?: string;
  kcal?: number;
  nutri?: string;
}

export interface NoticeItem {
  id: string;
  text: string;
  ts: number;
  read: boolean;
  todoId?: string;
}

export const DEFAULT_SETTINGS: Settings = {
  character: 'lele',
  accessories: {},
  outfits: {},
  customAcc: [],
  clockStyle: {},
  view: 'desk',
  keyLabels: true,
  followMouse: true,
  typingLink: true,
  autoHideFullscreen: true,
  followCursorScreen: false,
  autoTimerScreen: false,
  screens: {},
  pomoFocus: 25,
  pomoBreak: 5,
  pomoSync: true,
  catTap: true,
  remindBefore: 10,
  calRemind: 10,
  sleepyHour: 23,
  sleepyOn: true,
  notifyOn: true,
  notifyDnd: true,
  notifyFilter: 'all',
  notifyApps: '',
  briefOn: true,
  offHour: 22,
  petScale: 1,
  petSizes: {},
  petSizeDefault: 0.8,
  petBar: 'show',
  mode: 'teaching',
  defaultCat: '日常',
  provider: 'rules',
  feishu: { ...FEISHU_DEFAULTS },
};

export function emptyStore(): StoreData {
  return {
    v: 1,
    settings: structuredClone(DEFAULT_SETTINGS),
    todos: [],
    ideas: [],
    pomo: { phase: 'idle', startedAt: 0, endsAt: 0, totalSec: 0, task: '' },
    ledger: [],
    jadeBase: 0,
    baseKeys: [],
    stats: {},
    keyTotal: 0,
    petPos: null,
    trial: { done: false, active: false, step: 0 },
    lastSync: {},
    feishuDeleted: [],
    feishuSlices: [],
    meals: [],
    inbox: null,
    notices: [],
    sysNotes: [],
    fixed: [],
    calReminded: [],
  };
}

function fillBlank<T extends Record<string, string>>(def: T, got?: Partial<T>): T {
  const o = { ...def };
  for (const [k, v] of Object.entries(got || {})) if (v) (o as Record<string, string>)[k] = v as string;
  return o;
}

function normalize(raw: unknown): StoreData {
  const d = emptyStore();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<StoreData>;
  // 成长仪表盘 Base 的 token 被截短了：补全
  const ft = r.settings?.feishu?.appToken;
  if (OLD_BASES.growth && ft && ft !== OLD_BASES.growth && OLD_BASES.growth.startsWith(ft) && ft.length >= 12) r.settings!.feishu!.appToken = OLD_BASES.growth;
  if (OLD_BASES.workbench && r.settings?.feishu && r.settings.feishu.appToken === OLD_BASES.workbench) {
    // 早先默认接的是工作台 Base 的「待办/灵感箱」，改为成长仪表盘的「计划/灵感表/时间片」
    Object.assign(r.settings.feishu, { appToken: '', todosTableId: '', ideasTableId: '', sliceTableId: '' });
    if (Array.isArray(r.todos)) for (const t of r.todos) if (t.feishuId) { delete t.feishuId; t.feishuDirty = false; }
    if (Array.isArray(r.ideas)) for (const i of r.ideas) delete i.feishuId;
    r.feishuDeleted = [];
  }
  return {
    ...d,
    ...r,
    settings: { ...d.settings, ...(r.settings || {}), feishu: fillBlank(d.settings.feishu, r.settings?.feishu) },
    pomo: { ...d.pomo, ...(r.pomo || {}) },
    trial: { ...d.trial, ...(r.trial || {}) },
    todos: Array.isArray(r.todos) ? r.todos : [],
    ideas: Array.isArray(r.ideas) ? r.ideas : [],
    ledger: Array.isArray(r.ledger) ? r.ledger : [],
    baseKeys: Array.isArray(r.baseKeys) ? r.baseKeys : [],
    feishuDeleted: Array.isArray(r.feishuDeleted) ? r.feishuDeleted : [],
    feishuSlices: Array.isArray(r.feishuSlices) ? r.feishuSlices : [],
    meals: Array.isArray(r.meals) ? r.meals : [],
    notices: Array.isArray(r.notices) ? r.notices : [],
    sysNotes: Array.isArray(r.sysNotes) ? r.sysNotes : [],
    fixed: Array.isArray(r.fixed) ? r.fixed : [],
    calReminded: Array.isArray(r.calReminded) ? r.calReminded : [],
    stats: r.stats && typeof r.stats === 'object' ? r.stats : {},
  };
}

/**
 * 一次性迁移：把「存档 + 安装包默认值」合并后的完整飞书设置写回存档。
 * 以后的安装包不再带她的表号（personal.ts 清空），她本机存档里已经有一整份，fillBlank 只用非空值覆盖，所以不用重填。
 * 只在桌宠主窗口启动时跑；GIFT 版默认值本来就是空的，写进去也没影响。
 */
export async function pinFeishu(): Promise<void> {
  const cur = await loadStore();
  if ((cur.settings.feishuPinned || 0) >= 1) return;
  await mutate((d) => {
    d.settings.feishu = fillBlank(DEFAULT_SETTINGS.feishu, d.settings.feishu);
    d.settings.feishuPinned = 1;
  });
}

let cache: StoreData = emptyStore();
const subs = new Set<(d: StoreData) => void>();

export async function loadStore(): Promise<StoreData> {
  try {
    cache = normalize(JSON.parse(await invoke<string>('store_load')));
  } catch {
    cache = emptyStore();
  }
  return cache;
}

export function getStore(): StoreData {
  return cache;
}

/**
 * 读最新 → 改 → 写回。
 * 2026-12-09：几个窗口（桌宠、计时屏、面板、聊天）同时改时会互相盖掉（各自读完再写，后写的把先写的冲掉：
 * 冒烟里桌宠刚按的「暂停」被计时屏同一秒写的一笔盖没了）。现在用浏览器的 Web Locks 把「读 → 改 → 写」排成一队（同源窗口共用一把锁），
 * 通知订阅放在锁外面（订阅里再 mutate 只是排到后面，不会卡死）。没有 Web Locks 的环境照旧直接写。
 */
type Locks = { request: (name: string, cb: () => Promise<void>) => Promise<void> };
export async function mutate(fn: (d: StoreData) => void): Promise<StoreData> {
  let ran = false;
  const run = async () => {
    ran = true;
    const d = await loadStore();
    fn(d);
    cache = d;
    await invoke('store_save', { data: JSON.stringify(d), source: WINDOW_LABEL });
  };
  const locks = (typeof navigator !== 'undefined' ? (navigator as unknown as { locks?: Locks }).locks : undefined);
  if (locks?.request) {
    try { await locks.request('lele-store', run); } catch (e) { if (ran) throw e; await run(); }
  } else await run();
  subs.forEach((s) => s(cache));
  return cache;
}

export function subscribe(fn: (d: StoreData) => void) {
  subs.add(fn);
  return () => subs.delete(fn);
}

export async function watchStore() {
  await listen<string>('store-changed', async (src) => {
    if (src === WINDOW_LABEL) return;
    await loadStore();
    subs.forEach((s) => s(cache));
  });
}

/* ───────── 小工具 ───────── */

export function isoDay(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function todayStats(d: StoreData) {
  const k = isoDay(now());
  if (!d.stats[k]) d.stats[k] = { keys: 0, clicks: 0, focusMin: 0, rounds: 0 };
  return d.stats[k];
}

export const newId = (p = 'pet') => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** 「现在」——预览截图时可以用 ?now=2026-11-25T23:30 固定时间 */
const NOW_OVERRIDE = new URLSearchParams(location.search).get('now');
const NOW_SHIFT = NOW_OVERRIDE ? new Date(NOW_OVERRIDE).getTime() - Date.now() : 0;
export function now(): Date {
  return new Date(Date.now() + NOW_SHIFT);
}
export function nowMs(): number {
  return Date.now() + NOW_SHIFT;
}

export function jadeBalance(d: StoreData): number {
  return d.jadeBase + d.ledger.reduce((a, e) => a + e.amt, 0);
}
