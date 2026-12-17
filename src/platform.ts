import { DEMO_DATA_PATH } from './personal';
/**
 * 平台层：真机（Tauri）和浏览器预览（mock）用同一组函数。
 * 浏览器预览只用来自检截图：数据放 localStorage，窗口之间用 BroadcastChannel 互相通知。
 */
export const IS_TAURI = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export const QS = new URLSearchParams(location.search);
export const MOCK = !IS_TAURI;

export interface MonitorInfo {
  key: string; // 名称@x,y —— 用来记住每块屏的用途
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** 工作区（去掉任务栏） */
  wx: number;
  wy: number;
  ww: number;
  wh: number;
  scale: number;
  primary: boolean;
}

export interface CursorInfo {
  x: number;
  y: number;
  wx: number;
  wy: number;
  ww: number;
  wh: number;
  sf: number;
}

type Unlisten = () => void;

let tauriCore: typeof import('@tauri-apps/api/core') | null = null;
let tauriEvent: typeof import('@tauri-apps/api/event') | null = null;
let tauriWindow: typeof import('@tauri-apps/api/window') | null = null;

export async function initPlatform() {
  if (!IS_TAURI) return;
  [tauriCore, tauriEvent, tauriWindow] = await Promise.all([
    import('@tauri-apps/api/core'),
    import('@tauri-apps/api/event'),
    import('@tauri-apps/api/window'),
  ]);
}

export const WINDOW_LABEL: string = QS.get('w') || 'pet';

/* ───────── 调用 Rust ───────── */

export async function invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (tauriCore) return tauriCore.invoke<T>(cmd, args);
  return mockInvoke(cmd, args) as T;
}

/* ───────── 事件 ───────── */

const bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('lele-pet') : null;
const localHandlers = new Map<string, Set<(p: unknown) => void>>();

export async function listen<T>(name: string, cb: (payload: T) => void): Promise<Unlisten> {
  if (tauriEvent) {
    return tauriEvent.listen<T>(name, (e) => cb(e.payload));
  }
  const set = localHandlers.get(name) ?? new Set();
  set.add(cb as (p: unknown) => void);
  localHandlers.set(name, set);
  return () => set.delete(cb as (p: unknown) => void);
}

export async function emit(name: string, payload?: unknown) {
  if (tauriEvent) return tauriEvent.emit(name, payload);
  bc?.postMessage({ name, payload });
  localHandlers.get(name)?.forEach((h) => h(payload));
}

bc?.addEventListener('message', (e) => {
  const { name, payload } = e.data || {};
  localHandlers.get(name)?.forEach((h) => h(payload));
});

/** 浏览器预览：外层「假桌面」页面可以用 postMessage 往里送光标位置 */
window.addEventListener('message', (e) => {
  const d = e.data;
  if (d && d.lelePet && d.name) localHandlers.get(d.name)?.forEach((h) => h(d.payload));
});

/* ───────── 窗口 ───────── */

export function currentWindow() {
  return tauriWindow?.getCurrentWindow() ?? null;
}

export async function monitors(): Promise<MonitorInfo[]> {
  if (tauriWindow) {
    const list = await tauriWindow.availableMonitors();
    const prim = await tauriWindow.primaryMonitor();
    return list.map((m, i) => {
      const wa = (m as unknown as { workArea?: { position: { x: number; y: number }; size: { width: number; height: number } } }).workArea;
      const name = m.name || `显示器${i + 1}`;
      return {
        key: `${name}@${m.position.x},${m.position.y}`,
        name,
        x: m.position.x,
        y: m.position.y,
        w: m.size.width,
        h: m.size.height,
        wx: wa ? wa.position.x : m.position.x,
        wy: wa ? wa.position.y : m.position.y,
        ww: wa ? wa.size.width : m.size.width,
        wh: wa ? wa.size.height - 0 : m.size.height - Math.round(48 * m.scaleFactor),
        scale: m.scaleFactor,
        primary: !!prim && prim.name === m.name && prim.position.x === m.position.x && prim.position.y === m.position.y,
      };
    });
  }
  return MOCK_MONITORS;
}

export const MOCK_MONITORS: MonitorInfo[] = [
  { key: '\\\\.\\DISPLAY1@0,0', name: '\\\\.\\DISPLAY1', x: 0, y: 0, w: 2560, h: 1440, wx: 0, wy: 0, ww: 2560, wh: 1392, scale: 1.25, primary: true },
  { key: '\\\\.\\DISPLAY2@2560,0', name: '\\\\.\\DISPLAY2', x: 2560, y: 0, w: 1920, h: 1080, wx: 2560, wy: 0, ww: 1920, wh: 1040, scale: 1, primary: false },
  { key: '\\\\.\\DISPLAY3@-1920,180', name: '\\\\.\\DISPLAY3', x: -1920, y: 180, w: 1920, h: 1080, wx: -1920, wy: 180, ww: 1920, wh: 1040, scale: 1, primary: false },
];

export async function winPos(): Promise<{ x: number; y: number; w: number; h: number; sf: number }> {
  const w = currentWindow();
  if (!w) return { x: 2100, y: 960, w: 300, h: 400, sf: 1 };
  const [p, s, sf] = await Promise.all([w.outerPosition(), w.outerSize(), w.scaleFactor()]);
  return { x: p.x, y: p.y, w: s.width, h: s.height, sf };
}

export async function setWinPos(x: number, y: number) {
  const w = currentWindow();
  if (!w || !tauriWindow) return;
  const { PhysicalPosition } = await import('@tauri-apps/api/dpi');
  await w.setPosition(new PhysicalPosition(Math.round(x), Math.round(y)));
}

/** 改窗口大小（逻辑像素，和 CSS 一致） */
export async function setWinSize(w: number, h: number) {
  const win = currentWindow();
  if (!win || !tauriWindow) return;
  const { LogicalSize } = await import('@tauri-apps/api/dpi');
  await win.setSize(new LogicalSize(Math.round(w), Math.round(h)));
}

export async function startDrag() {
  await currentWindow()?.startDragging();
}

export async function showSelf() {
  await currentWindow()?.show();
}

export async function closeSelf() {
  if (IS_TAURI) await invoke('close_window', { label: WINDOW_LABEL });
  else window.close();
}

export async function onMoved(cb: () => void): Promise<Unlisten> {
  const w = currentWindow();
  if (!w) return () => {};
  return w.onMoved(() => cb());
}

export async function openWindow(kind: 'chat' | 'settings' | 'guide' | 'timer' | 'agent' | 'orb', opts: { tab?: string; rect?: { x: number; y: number; w: number; h: number } } = {}) {
  if (IS_TAURI) return invoke('open_window', { kind, tab: opts.tab ?? null, rect: opts.rect ?? null });
  // 浏览器预览：在新标签页打开
  console.info('[预览] 打开窗口', kind, opts);
  return null;
}

/* ───────── 开机自启 ───────── */

export async function autostart(on?: boolean): Promise<boolean> {
  if (!IS_TAURI) return !!on;
  const a = await import('@tauri-apps/plugin-autostart');
  if (on === true) await a.enable();
  if (on === false) await a.disable();
  return a.isEnabled();
}

export type AutostartDiag = {
  exe: string;
  by_autostart: boolean;
  os: string;
  entries: { name: string; data: string; approved: boolean | null; same_exe: boolean }[];
  err: string;
};
/** 开机自启排查：现在的 exe、这次是不是开机拉起来的、注册表 Run 登记项、任务管理器里有没有被禁用（只 Windows 读得到登记项） */
export async function autostartDiag(): Promise<AutostartDiag | null> {
  if (!IS_TAURI) return null;
  try { return await invoke<AutostartDiag>('autostart_diag'); } catch { return null; }
}

/** 窗口逻辑像素变了（拖到缩放不同的屏、改了系统缩放）时回调 */
export async function onScaleChanged(cb: () => void): Promise<Unlisten> {
  const w = currentWindow();
  if (!w) return () => {};
  return w.onScaleChanged(() => cb());
}

/* ───────── 浏览器预览用的假实现 ───────── */

const MOCK_KEY = 'lele-pet-mock-store';

function mockInvoke(cmd: string, args?: Record<string, unknown>): unknown {
  switch (cmd) {
    case 'store_load':
      return localStorage.getItem(MOCK_KEY) || '{}';
    case 'store_save':
      localStorage.setItem(MOCK_KEY, String(args?.data ?? '{}'));
      bc?.postMessage({ name: 'store-changed', payload: args?.source });
      return null;
    case 'data_path':
      return DEMO_DATA_PATH;
    case 'key_count':
      return 0;
    default:
      return null;
  }
}

/** 点 (x,y) 所在的屏；不在任何屏上就取最近的那块（换屏/拔插后坐标可能落在缝里） */
export function monAt(list: MonitorInfo[], x: number, y: number): MonitorInfo | undefined {
  const hit = list.find((m) => x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h);
  if (hit || !list.length) return hit;
  const dist = (m: MonitorInfo) => {
    const dx = Math.max(m.x - x, 0, x - (m.x + m.w));
    const dy = Math.max(m.y - y, 0, y - (m.y + m.h));
    return dx * dx + dy * dy;
  };
  return [...list].sort((a, b) => dist(a) - dist(b))[0];
}

/** 屏的名字（不含坐标）：屏幕挪了位置、分辨率变了也认得出是同一块 */
export const monName = (key: string) => key.replace(/@-?\d+,-?\d+$/, '');

/** 按 key 找；找不到再按名字找（旧存档的 key 带坐标，换了排列就对不上） */
export function sameMon(list: MonitorInfo[], key: string | undefined | null): MonitorInfo | undefined {
  if (!key) return undefined;
  return list.find((m) => m.key === key) || list.find((m) => monName(m.key) === monName(key));
}

/** 这块屏的用途：先按 key，再按名字；都没设过时主屏=工作屏，其它=不用 */
export function roleOf<R extends string>(screens: Record<string, R>, m: MonitorInfo, fallback: (m: MonitorInfo) => R): R {
  if (screens[m.key]) return screens[m.key];
  const k = Object.keys(screens).find((k) => monName(k) === monName(m.key));
  return k ? screens[k] : fallback(m);
}

/* ───────── 找回窗口：别掉到屏幕外 / 任务栏下面（她 2026-12-03：自由模式切胶囊后掉没了） ───────── */

export interface Box { x: number; y: number; w: number; h: number }

/** 矩形和屏（work=工作区，去掉任务栏；否则整块屏）重叠的面积 */
export function overlapArea(b: Box, m: MonitorInfo, work: boolean): number {
  const mx = work ? m.wx : m.x, my = work ? m.wy : m.y, mw = work ? m.ww : m.w, mh = work ? m.wh : m.h;
  const ow = Math.min(b.x + b.w, mx + mw) - Math.max(b.x, mx);
  const oh = Math.min(b.y + b.h, my + mh) - Math.max(b.y, my);
  return ow > 0 && oh > 0 ? ow * oh : 0;
}

/** 这个矩形看得见的比例（取重叠最多的那块屏；0~1） */
export function visibleFrac(list: MonitorInfo[], b: Box, work: boolean): number {
  if (!list.length || b.w <= 0 || b.h <= 0) return 1;
  return Math.max(...list.map((m) => overlapArea(b, m, work))) / (b.w * b.h);
}

/** 和矩形重叠最多的屏；都不重叠就取离中心最近的 */
export function bestMon(list: MonitorInfo[], b: Box): MonitorInfo | undefined {
  let best: MonitorInfo | undefined, ba = 0;
  for (const m of list) { const a = overlapArea(b, m, false); if (a > ba) { ba = a; best = m; } }
  return best || monAt(list, b.x + b.w / 2, b.y + b.h / 2);
}

/** 把窗口左上角夹进屏 m 的工作区；bottomSlack = 允许窗口底边超出工作区的像素（透明窗口脚下那段空白） */
export function clampInto(m: MonitorInfo, x: number, y: number, w: number, h: number, bottomSlack = 0): { x: number; y: number } {
  const nx = Math.min(Math.max(x, m.wx), m.wx + Math.max(0, m.ww - w));
  const ny = Math.min(Math.max(y, m.wy), m.wy + Math.max(0, m.wh - h + bottomSlack));
  return { x: Math.round(nx), y: Math.round(ny) };
}
