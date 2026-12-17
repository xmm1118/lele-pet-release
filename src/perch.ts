/**
 * 上窗与摔哭（照小黑桌宠 1.0.45 的玩法，她 2026-12-02）：
 *  - Rust（src-tauri/src/winlist.rs）列出看得见的别的软件窗口；新窗口一出来，按设置的机会跳上去趴在它顶边。
 *  - 趴着时跟着那个窗口走；窗口关了 / 最小化 / 顶到屏幕外了，就从原来的高度掉下来（重力），落地沮丧哭。
 *  - 只在 Windows 的「站立」模式；Mac 上 Rust 返回空列表，什么都不会发生。
 *  坐标都是物理像素（和 setWinPos / winPos 一致）。
 */
import { invoke, IS_TAURI, monAt, monitors, setWinPos, winPos, type MonitorInfo } from './platform';

interface WinRect { id: number; x: number; y: number; w: number; h: number; z: number; fg: boolean }

export interface PerchHooks {
  /** 现在能不能跳（站立模式、没在拖、没开菜单/胶囊、没贴边、没睡着） */
  allowed(): boolean;
  /** 窗口顶到脚底的距离（CSS 像素，已经算上缩放） */
  footY(): number;
  /** 窗口左边到身体中线（CSS 像素） */
  centerX(): number;
  /** 她正在拖桌宠 */
  userGrab(): boolean;
  cfg(): { on: boolean; chance: number; gapMin: number };
  onJump(): void;
  onPerched(): void;
  onFall(): void;
  /** 落地；h = 掉了多高（CSS 像素） */
  onLand(h: number): void;
}

type Phase = 'none' | 'jump' | 'perch' | 'fall';
let phase: Phase = 'none';
let hooks: PerchHooks | null = null;
let known = new Set<number>();
let primed = false;
let lastJump = 0;
let perchId = 0;
let offX = 0;
let last: WinRect | null = null;
let busy = false;
let mons: MonitorInfo[] = [];

/** 正在跳 / 趴着 / 掉落：pet.ts 用它跳过「拖动帧」「贴边吸附」「跟着鼠标换屏」 */
export function perchActive(): boolean {
  return phase !== 'none';
}
/** 不趴了（切胶囊时用：不再跟着别的窗口挪） */
export function cancelPerch() {
  phase = 'none';
  last = null;
}
export function perchPhase(): Phase {
  return phase;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function startPerch(h: PerchHooks) {
  hooks = h;
  if (!IS_TAURI) return;
  setInterval(() => void scan(), 800);
  setInterval(() => void follow(), 100);
  setInterval(async () => { try { mons = await monitors(); } catch { /* 用旧的 */ } }, 5000);
}

async function scan() {
  if (!hooks) return;
  const c = hooks.cfg();
  if (!c.on) { primed = false; return; }
  const list = await invoke<WinRect[]>('list_windows').catch(() => null);
  if (!list) return;
  const ids = new Set(list.map((w) => w.id));
  // 第一次只记下已经开着的窗口，不往上跳
  if (!primed) { known = ids; primed = true; return; }
  const fresh = list.filter((w) => !known.has(w.id) && (w.fg || w.z === 0));
  known = ids;
  if (!fresh.length || phase !== 'none' || !hooks.allowed()) return;
  if (Date.now() - lastJump < c.gapMin * 60_000) return;
  if (Math.random() * 100 >= c.chance) return;
  const id = fresh[0].id;
  // 等窗口弹出来的动画放完再跳
  setTimeout(() => void tryJump(id), 700);
}

async function tryJump(id: number) {
  if (!hooks || phase !== 'none' || !hooks.allowed()) return;
  const r = await invoke<WinRect | null>('window_rect', { id }).catch(() => null);
  if (!r) return;
  const p = await winPos();
  const sf = p.sf || 1;
  if (!mons.length) mons = await monitors();
  const m = monAt(mons, r.x + r.w / 2, r.y + 4);
  if (!m) return;
  const foot = hooks.footY() * sf;
  const cx = hooks.centerX() * sf;
  const ty = Math.round(r.y - foot + 2 * sf);
  // 窗口顶上没地方站（最大化 / 贴着屏幕顶）就算了
  if (ty < m.y - 4) return;
  // 站在窗口顶边偏右的地方（避开左上角的标题和图标）
  const anchor = r.x + r.w * (0.55 + Math.random() * 0.3);
  const tx = clampX(anchor - cx, r, cx, sf, m);
  offX = tx - r.x;
  phase = 'jump';
  lastJump = Date.now();
  hooks.onJump();
  await arc(p.x, p.y, tx, ty, 650, sf);
  if (phase !== 'jump') return;
  perchId = id;
  last = r;
  phase = 'perch';
  hooks.onPerched();
}

/** 身体中线不出窗口左右边（留 30px），整个桌宠窗口不出屏幕 */
function clampX(x: number, r: WinRect, cx: number, sf: number, m: MonitorInfo) {
  const lo = r.x + 30 * sf - cx, hi = r.x + r.w - 30 * sf - cx;
  let v = Math.min(Math.max(x, lo), Math.max(lo, hi));
  v = Math.min(Math.max(v, m.x - cx * 0.6), m.x + m.w - cx * 1.4);
  return Math.round(v);
}

/** 抛物线跳过去 */
async function arc(x0: number, y0: number, x1: number, y1: number, dur: number, sf: number) {
  const peak = Math.min(y0, y1) - 120 * sf;
  const cy = 2 * peak - (y0 + y1) / 2;
  const t0 = performance.now();
  for (;;) {
    if (phase !== 'jump') return;
    const u = Math.min(1, (performance.now() - t0) / dur);
    const x = x0 + (x1 - x0) * u;
    const y = (1 - u) * (1 - u) * y0 + 2 * u * (1 - u) * cy + u * u * y1;
    await setWinPos(Math.round(x), Math.round(y)).catch(() => {});
    if (u >= 1) return;
    await sleep(16);
  }
}

async function follow() {
  if (!hooks || phase !== 'perch' || busy) return;
  busy = true;
  try {
    if (hooks.userGrab()) { phase = 'none'; return; } // 她把桌宠拎走了
    const r = await invoke<WinRect | null>('window_rect', { id: perchId }).catch(() => null);
    if (phase !== 'perch') return;
    if (!r) { await fall(); return; } // 窗口关了 / 最小化了
    if (last && r.x === last.x && r.y === last.y && r.w === last.w) return;
    const p = await winPos();
    const sf = p.sf || 1;
    const m = monAt(mons, r.x + r.w / 2, r.y + 4);
    const foot = hooks.footY() * sf;
    const cx = hooks.centerX() * sf;
    const ty = Math.round(r.y - foot + 2 * sf);
    if (!m || ty < m.y - 4) { await fall(); return; } // 窗口被拉到顶（最大化）
    last = r;
    await setWinPos(clampX(r.x + offX, r, cx, sf, m), ty).catch(() => {});
  } finally {
    busy = false;
  }
}

/** 从现在的高度掉到这块屏的工作区底边（任务栏上沿） */
async function fall() {
  if (!hooks) return;
  phase = 'fall';
  hooks.onFall();
  const p = await winPos();
  const sf = p.sf || 1;
  if (!mons.length) mons = await monitors();
  const m = monAt(mons, p.x + p.w / 2, p.y + p.h / 2) || mons.find((x) => x.primary) || mons[0];
  if (!m) { phase = 'none'; return; }
  const floor = Math.round(m.wy + m.wh - hooks.footY() * sf);
  const y0 = p.y;
  let y = p.y, vy = 0, t = performance.now();
  // 先在半空愣一下（断了翅膀那一下）
  await sleep(220);
  t = performance.now();
  while (y < floor) {
    await sleep(16);
    if (phase !== 'fall') return; // 切胶囊了（cancelPerch）
    const now = performance.now();
    const dt = Math.min(0.05, (now - t) / 1000);
    t = now;
    vy += 2600 * sf * dt;
    y = Math.min(floor, y + vy * dt);
    await setWinPos(p.x, Math.round(y)).catch(() => {});
  }
  phase = 'none';
  hooks.onLand(Math.max(0, (floor - y0) / sf));
}
