/**
 * 打开软件就开工（她 2026-12-12 定、2026-12-15 做）：前台切到勾选的软件、持续 N 分钟（默认 2）→ 桌宠按这个软件的反应来：
 *   问一句「要开始番茄吗？」（默认）/ 直接开番茄 / 只进陪伴（陪你干活的样子，不开番茄）。
 * 离开这个软件：没弹的计时清零、弹着的卡收起；可选「自动开的番茄离开 N 分钟就暂停」。
 * 预置画图/建模/办公软件，也能自己加进程名，或点「列出正在开的软件」直接勾（Rust procs::running_apps）。
 * 这里是纯函数（tests/misc.test.ts 有测试），桌宠窗口挂接在 ./index.ts。
 */

export type AwReact = 'ask' | 'pomo' | 'company';
export const REACT_NAME: Record<AwReact, string> = { ask: '先问一句', pomo: '直接开番茄', company: '只进陪伴' };
export interface AwApp { id: string; name: string; /** 进程名，逗号分开，不分大小写，.exe 可写可不写 */ match: string; on: boolean; react: AwReact; preset?: boolean }
export interface AwCfg { on: boolean; min: number; apps: AwApp[]; /** 自动开的番茄：离开软件后暂停 */ pauseLeave: boolean; leaveMin: number; /** 「这次不用」后多久不再问同一个软件（分钟） */ quiet: number; /** 她删掉的预置（不再补回来） */ removed?: string[] }

/** 预置：画图 / 建模 / 设计；Procreate 只有 iPad 版，电脑上没有，不放 */
export const PRESET_APPS: AwApp[] = [
  { id: 'ps', name: 'Photoshop', match: 'Photoshop.exe', on: true, react: 'ask', preset: true },
  { id: 'csp', name: 'Clip Studio Paint', match: 'CLIPStudioPaint.exe, CLIPStudio.exe', on: true, react: 'ask', preset: true },
  { id: 'sai', name: 'SAI', match: 'sai.exe, sai2.exe', on: true, react: 'ask', preset: true },
  { id: 'krita', name: 'Krita', match: 'krita.exe', on: true, react: 'ask', preset: true },
  { id: 'blender', name: 'Blender', match: 'blender.exe', on: true, react: 'ask', preset: true },
  { id: 'acad', name: 'AutoCAD', match: 'acad.exe', on: true, react: 'ask', preset: true },
  { id: 'revit', name: 'Revit', match: 'Revit.exe', on: true, react: 'ask', preset: true },
  { id: 'skp', name: 'SketchUp', match: 'SketchUp.exe', on: true, react: 'ask', preset: true },
  { id: 'rhino', name: 'Rhino', match: 'Rhino.exe', on: false, react: 'ask', preset: true },
  { id: 'ai', name: 'Illustrator', match: 'Illustrator.exe', on: false, react: 'ask', preset: true },
  { id: 'max', name: '3ds Max', match: '3dsmax.exe', on: false, react: 'ask', preset: true },
  { id: 'wps', name: 'WPS', match: 'wps.exe, et.exe, wpp.exe', on: false, react: 'company', preset: true },
];
export const DEFAULT_AW: AwCfg = { on: false, min: 2, apps: PRESET_APPS, pauseLeave: false, leaveMin: 5, quiet: 60 };

export function awCfgOf(x?: Partial<AwCfg> | null): AwCfg {
  const c: AwCfg = { ...DEFAULT_AW, ...(x || {}) };
  const apps = Array.isArray(x?.apps) ? x!.apps.map((a) => ({ ...a })) : PRESET_APPS.map((a) => ({ ...a }));
  // 以后加的预置补到后面（她删掉的预置用 removed 记着，不补回来）
  const removed = new Set(x?.removed || []);
  for (const p of PRESET_APPS) if (!apps.some((a) => a.id === p.id) && !removed.has(p.id)) apps.push({ ...p });
  c.apps = apps;
  c.min = Math.max(0.5, Math.min(30, Number(c.min) || 2));
  c.leaveMin = Math.max(1, Math.min(60, Number(c.leaveMin) || 5));
  c.quiet = Math.max(5, Math.min(480, Number(c.quiet) || 60));
  return c;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\.exe$/, '');
/** 前台进程名对上哪个勾选的软件 */
export function matchApp(proc: string, apps: AwApp[]): AwApp | null {
  const p = norm(proc || '');
  if (!p) return null;
  for (const a of apps) {
    if (!a.on) continue;
    if (a.match.split(/[,，;；]/).map(norm).filter(Boolean).includes(p)) return a;
  }
  return null;
}

/** 进程名 → 显示名（列表里没起名字时用） */
export const prettyProc = (p: string) => p.replace(/\.exe$/i, '');

export interface AwState {
  /** 正在用的那个软件（id）和从什么时候开始连续在用 */
  cur: string; since: number;
  /** 离开的时间（短暂切走 20 秒内回来不算离开） */
  leftAt: number;
  /** 已经为这一段触发过 */
  fired: boolean;
  /** 「这次不用」：这个软件到什么时候前不再问 */
  quietUntil: Record<string, number>;
}
export const freshAw = (): AwState => ({ cur: '', since: 0, leftAt: 0, fired: false, quietUntil: {} });

export type AwAction = { type: 'fire'; app: AwApp } | { type: 'leave'; app: string; ms: number } | null;
export const BLIP = 20_000;

/**
 * 每 5 秒喂一次前台进程名。返回要做的事：
 *  fire = 在勾选的软件里连续待满 N 分钟（这一段只触发一次；离开电脑 3 分钟以上不算在用）；
 *  leave = 离开了一个触发过的软件（ms = 离开多久了，每次都报，index.ts 自己判断要不要暂停番茄 / 收卡）。
 * 番茄进行中不 fire（但照样记离开）。
 */
export function step(s: AwState, x: { t: number; proc: string; idle: number; pomoBusy: boolean }, c: AwCfg): { s: AwState; act: AwAction } {
  const o: AwState = { ...s, quietUntil: { ...s.quietUntil } };
  if (!c.on) return { s: freshAw(), act: null };
  const hit = x.idle > 180 ? null : matchApp(x.proc, c.apps);
  if (hit && hit.id === o.cur) {
    o.leftAt = 0;
    if (!o.fired && x.t - o.since >= c.min * 60_000 && !x.pomoBusy && (o.quietUntil[hit.id] || 0) <= x.t) {
      o.fired = true;
      return { s: o, act: { type: 'fire', app: hit } };
    }
    return { s: o, act: null };
  }
  if (hit) {
    // 换到另一个勾选的软件：重新计时
    o.cur = hit.id; o.since = x.t; o.leftAt = 0; o.fired = false;
    return { s: o, act: null };
  }
  // 不在勾选的软件里
  if (!o.cur) return { s: o, act: null };
  if (!o.leftAt) o.leftAt = x.t;
  const away = x.t - o.leftAt;
  if (away < BLIP) return { s: o, act: null }; // 切出去看一眼很快回来：不算离开
  const was = o.cur;
  // 没触发过 / 触发过但离开超过 30 分钟：这一段结束，下次回来重新计时
  if (!o.fired || away >= RESET_MS) { o.cur = ''; o.since = 0; o.leftAt = 0; o.fired = false; }
  return { s: o, act: { type: 'leave', app: was, ms: away } };
}
export const RESET_MS = 30 * 60_000;

export function askText(app: string, min: number): string {
  return `你开着 ${app} ${min >= 1 ? Math.round(min) + ' 分钟' : '一会儿'}了，要开始番茄吗？`;
}
