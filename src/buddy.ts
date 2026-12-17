/**
 * 伙伴 & 角色互动（她 2026-12-02）。
 * - 每个桌宠窗口（主桌宠 'pet'、伙伴 'clone-b<n>'、分身 'clone-<n>'）每 200ms 广播自己身体在屏幕上的位置（Tauri 事件 duo-pos）。
 * - 每一对里 label 小的那只当「裁判」：两只靠近（<250px）时随机挑一种互动，广播 duo-act，两边各演自己那一半。
 * - 被拎起来扔到另一只旁边：扔的那只直接通知对方吓一跳。
 * - 组合彩蛋、台词在 src/duo.ts。
 * 主桌宠不会被挪窗口（canMove=false），需要走动的那半由伙伴来演；演不了就退回打招呼。
 */
import { CHAR_ORDER, CHARS, charOf, spriteUrl } from './chars';
import { emit, invoke, IS_TAURI, listen, monAt, monitors } from './platform';
import { getStore, mutate } from './store';
import { BUDDY_SIZES } from './vis';
import { BUDDY_GROUPS, CATS, EXTRA_NAMES, GENERIC_WEIGHT, GROUP_RULES, LEAP_DROP_PX, LEAP_HOLD_MS, LEAP_PERCH_LINE, linesFor, MINI_BUDDIES, MINI_LINES, miniOf, NEAR_PX, rulesFor, type DuoKind } from './duo';
import { arc, bez, catcherOf, chestPt, easeIO, easeOut, headPt, jumpCell, jumperOf, LEAP_T, leapScale, loopPick, perchCell, shoulderPt, type Box, type Pt } from './leap';

/** 同时最多几个伙伴（她 2026-12-02 放宽到 5，Rust spawn_clone 里同一个数） */
export const MAX_BUDDIES = 5;

/** 身体在屏幕上的位置（物理像素） */
export interface BodyRect { x: number; y: number; w: number; h: number; sf: number }

export interface PeerInfo extends BodyRect {
  label: string;
  char: string;
  move: boolean;
  busy: boolean;
  at: number;
}

/** 动作（语义行，各窗口自己换成精灵图的行） */
export type PoseRow = 'idle' | 'wave' | 'jump' | 'sit' | 'think' | 'walkL' | 'walkR' | 'held';
/** 叠在身体上的位移效果 */
export type Fx = 'nod' | 'lean' | 'shake' | 'rub' | 'spin' | 'glow' | 'bump' | 'big' | 'hide' | '';
export interface Pose {
  row?: PoseRow; fx?: Fx; dir?: -1 | 1; until: number;
  /** 直接指定正面图的一格 [行, 列]（比 row 优先；leap 里猫的起跳/星星眼/趴着） */
  cell?: [number, number];
  /** 正面图以外的一条横图（public/chars/ 下 1×n，每格 192×208）：画第 col 格（leap 里无限张手接住/抱着） */
  art?: { url: string; n: number; col: number };
}

export interface DuoHost {
  label: string;
  char(): string;
  /** 身体那块元素（量位置用） */
  bodyEl(): HTMLElement | null;
  /** 效果叠在哪个元素上（用 CSS 的 translate/rotate/scale 单独属性，不和原来的 transform 打架） */
  fxEl(): HTMLElement | null;
  canMove(): boolean;
  /** 正被人拎着 */
  held(): boolean;
  /** 不参加（缩成胶囊、藏起来、自己在忙） */
  off?(): boolean;
  say(text: string, ms: number): void;
  pose(p: Pose | null): void;
  /** 沿地面走到身体中心 x = cx（物理像素）；超时就停 */
  walkTo?(cx: number, speed: number, maxMs: number, abort: () => boolean): Promise<void>;
  /** 按 fn(k: 0→1) 给的身体中心一路挪过去 */
  path?(fn: (k: number) => { cx: number; cy: number }, ms: number, row: (k: number, dx: number) => PoseRow, abort: () => boolean): Promise<void>;
  /** 开演：先别自己溜达 */
  freeze?(): void;
  /** 演完了：继续自己溜达 */
  release?(): void;
  /** 主桌宠：现在能不能叫伙伴（只有自由模式能，她 2026-12-02） */
  buddiesOk?(): boolean;
  /** 站在地上了（不是正在掉、不是被拎着）；没有就当站着 */
  grounded?(): boolean;
  /** 把自己的窗口提到别的桌宠上面（leap：猫要盖在无限身上） */
  raise?(): void;
}

interface ActMsg {
  id: string;
  kind: DuoKind;
  a: string;
  b: string;
  la: string;
  lb: string;
  /** 要走动的那只（可空） */
  mover?: string;
  ms: number;
  /** 多只一起的互动：参加的窗口（领头的在第 0 个，没有领头的就全是 members） */
  group?: string[];
  /** 有没有领头的 */
  lead?: boolean;
  /** 领头的说的话 */
  gline?: string;
  /** 合体后放大的那个窗口 */
  big?: string;
  /** 开始时间（Date.now，同一台电脑上各窗口对得上） */
  t0?: number;
  /** 合体的中心 / 排队往哪边 */
  cx?: number;
  side?: -1 | 1;
  /** leap：头顶趴多久 */
  hold?: number;
  /** 用户拖过去松手触发的：对方正忙也打断它来演 */
  force?: boolean;
}

const peers = new Map<string, PeerInfo>();
const peerCbs = new Set<() => void>();
let host: DuoHost;
let busyUntil = 0;
let actId = '';
let abortFlag = false;
const cool = new Map<string, number>();
/** 自己发起的互动（Tauri 的事件也会发回给自己） */
const localIds = new Set<string>();
const met = new Set<string>();

const now = () => performance.now();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export function nameOf(id: string): string {
  const mini = miniOf(id);
  if (mini) return mini.name;
  if (EXTRA_NAMES[id] && !(id in CHARS)) return EXTRA_NAMES[id];
  return charOf(id).name;
}

/** 现在桌面上的伙伴（不含主桌宠和同角色分身） */
export function buddiesNow(): PeerInfo[] {
  const t = Date.now();
  return [...peers.values()].filter((p) => p.label.startsWith('clone-b') && t - p.at < 1500).sort((a, b) => a.label.localeCompare(b.label));
}
export function onPeers(cb: () => void) { peerCbs.add(cb); return () => peerCbs.delete(cb); }

let myRect: BodyRect | null = null;
let sfCache = 1;
async function measure(): Promise<BodyRect | null> {
  const el = host.bodyEl();
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  let wx = 0, wy = 0;
  if (IS_TAURI) {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const w = getCurrentWindow();
    const p = await w.outerPosition();
    wx = p.x; wy = p.y;
  } else {
    wx = window.screenX; wy = window.screenY;
  }
  const sf = sfCache;
  return { x: wx + r.left * sf, y: wy + r.top * sf, w: r.width * sf, h: r.height * sf, sf };
}
const cx = (r: BodyRect) => r.x + r.w / 2;
const cy = (r: BodyRect) => r.y + r.h / 2;
const distPx = (a: BodyRect, b: BodyRect) => Math.hypot(cx(a) - cx(b), cy(a) - cy(b)) / (a.sf || 1);

/* ───────── 效果（CSS 单独的 translate / rotate / scale，叠在原来的动画上） ───────── */

let pose: Pose | null = null;
let poseAt = 0;
/** leap 的整体缩放 / 镜像（不跟着 pose 过期，演完在 finally 里复原） */
let leapK = 1;
let leapFlip = 1;
function setPose(p: Pose | null) {
  pose = p;
  poseAt = now();
  host.pose(p);
}
function fxLoop() {
  const el = host?.fxEl();
  if (el) {
    const t = now();
    let tx = 0, ty = 0, rot = 0, sx = 1, sy = 1, filter = '', op = 1;
    if (pose && t < pose.until && pose.fx) {
      const d = pose.dir || 1;
      const left = pose.until - t;
      const ease = Math.min(1, left / 300);   // 收尾慢慢回正
      switch (pose.fx) {
        case 'nod': ty = 7 * Math.max(0, Math.sin(t / 160)) * ease; break;
        case 'lean': { const k = Math.min(1, (t - poseAt) / 600); rot = d * 8 * Math.max(0, k) * ease; tx = d * 6 * Math.max(0, k) * ease; break; }
        case 'shake': ty = -Math.abs(Math.sin(t / 70)) * 10 * ease; tx = Math.sin(t / 22) * 4 * ease; break;
        case 'rub': tx = d * (8 + Math.sin(t / 170) * 7) * ease; rot = d * Math.sin(t / 170) * 5 * ease; break;
        case 'spin': sx = Math.cos(t / 190); if (Math.abs(sx) < 0.15) sx = sx < 0 ? -0.15 : 0.15; break;
        case 'bump': { const k = (t - poseAt) % 900; tx = d * (k < 180 ? k / 180 * 14 : Math.max(0, 14 - (k - 180) / 40)) * ease; break; }
        case 'big': { const k = Math.min(1, (t - poseAt) / 350); sx = 1 + 0.9 * k * ease; filter = 'drop-shadow(0 0 10px rgba(255,236,170,.95))'; break; }
        case 'hide': op = Math.max(0, 1 - (t - poseAt) / 250); if (left < 250) op = 1 - left / 250; break;
        case 'glow': filter = `drop-shadow(0 0 6px rgba(200,215,235,0.95)) drop-shadow(0 0 12px rgba(150,170,200,0.8))`; ty = -Math.sin(t / 120) * 2; break;
      }
    }
    el.style.translate = tx || ty ? `${tx.toFixed(1)}px ${ty.toFixed(1)}px` : '';
    el.style.rotate = rot ? `${rot.toFixed(2)}deg` : '';
    if (pose?.fx === 'big') sy = sx;
    // leap：猫缩成抱得住的大小、往左跳时整只镜像（以脚底中心为轴）
    sx *= leapK * leapFlip; sy *= leapK;
    el.style.scale = sx !== 1 || sy !== 1 ? `${sx.toFixed(3)} ${sy.toFixed(3)}` : '';
    el.style.filter = filter;
    el.style.opacity = op < 1 ? op.toFixed(2) : '';
  }
  requestAnimationFrame(fxLoop);
}

/* ───────── 演自己那一半 ───────── */

function peerOf(label: string): PeerInfo | undefined {
  const p = peers.get(label);
  return p && Date.now() - p.at < 1500 ? p : undefined;
}

/** 小伙伴（比格奇美拉）只会「嗷呜」 */
function speak(text: string, ms = 2600) {
  if (!text) return;
  { const mb = miniOf(host.char()); if (mb) text = (mb.say.length ? mb.say : MINI_LINES)[Math.floor(Math.random() * (mb.say.length || MINI_LINES.length))]; }
  host.say(text, ms);
}
function sayLater(text: string, ms: number) {
  if (!text) return;
  setTimeout(() => { if (!abortFlag) speak(text); }, ms);
}
/** 等到 Date.now() 到 t（多只一起的互动按同一个时间点对齐） */
const until = (t: number) => sleep(Math.max(0, t - Date.now()));

async function perform(m: ActMsg) {
  const me = host.label;
  if (m.group) return performGroup(m);
  const role: 'a' | 'b' = m.a === me ? 'a' : 'b';
  const other = role === 'a' ? m.b : m.a;
  const line = role === 'a' ? m.la : m.lb;
  actId = m.id;
  abortFlag = false;
  busyUntil = now() + m.ms + 1500;
  leapK = 1;                                  // 上一场 leap 被打断时可能还缩着
  leapFlip = 1;
  const o = () => peerOf(other);
  const dirTo = (): -1 | 1 => { const p = o(); return p && myRect && cx(p) < cx(myRect) ? -1 : 1; };
  const aborted = () => abortFlag || actId !== m.id || host.held();
  const iMove = m.mover === me && host.canMove() && !!host.walkTo;
  host.freeze?.();
  try {
    switch (m.kind) {
      case 'greet': {
        const d = dirTo();
        setPose({ row: d < 0 ? 'walkL' : 'walkR', until: now() + 550 });
        await sleep(550);
        if (aborted()) break;
        setPose({ row: 'wave', until: now() + 2600 });
        sayLater(line, role === 'a' ? 0 : 1200);
        await sleep(2600);
        break;
      }
      case 'nod': {
        setPose({ fx: 'nod', until: now() + 2200 });
        sayLater(line, role === 'a' ? 0 : 1100);
        await sleep(2200);
        break;
      }
      case 'sit': {
        if (iMove) {
          const p = o();
          if (p && myRect) {
            const side = cx(myRect) < cx(p) ? -1 : 1;
            await host.walkTo!(cx(p) + side * 125 * p.sf, 80, 4000, aborted);
          }
        }
        if (aborted()) break;
        setPose({ row: 'sit', fx: 'lean', dir: dirTo(), until: now() + 9000 });
        sayLater(line, role === 'a' ? 300 : 1800);
        await sleep(9000);
        break;
      }
      case 'chase': {
        const runner = m.mover === me;
        if (runner && iMove) {
          speak(line, 2400);
          const p = o();
          if (p && myRect) {
            const away = cx(myRect) >= cx(p) ? 1 : -1;
            await host.walkTo!(cx(myRect) + away * 380 * myRect.sf, 120, 3800, aborted);
            if (!aborted()) {
              const q = o();
              if (q && myRect) await host.walkTo!(cx(q) + away * 140 * q.sf, 120, 3800, aborted);
            }
          }
        } else if (host.canMove() && host.walkTo) {
          sayLater(line, 700);
          await sleep(500);
          const end = now() + 6000;
          while (!aborted() && now() < end) {
            const p = o();
            if (!p || !myRect) break;
            const side = cx(myRect) < cx(p) ? -1 : 1;
            await host.walkTo(cx(p) + side * 120 * p.sf, 105, 350, aborted);
          }
        } else {
          setPose({ row: 'jump', until: now() + 1800 });
          sayLater(line, 700);
          await sleep(1800);
        }
        break;
      }
      case 'startle': {
        if (role === 'b') {
          setPose({ row: 'jump', fx: 'shake', until: now() + 1500 });
          sayLater(line, 100);
          await sleep(1500);
        }
        break;
      }
      case 'rub': {
        if (iMove) {
          const p = o();
          if (p && myRect) {
            const side = cx(myRect) < cx(p) ? -1 : 1;
            await host.walkTo!(cx(p) + side * 95 * p.sf, 80, 3500, aborted);
          }
        }
        if (aborted()) break;
        setPose({ fx: 'rub', dir: dirTo(), until: now() + 3600 });
        sayLater(line, role === 'a' ? 0 : 1300);
        await sleep(3600);
        break;
      }
      case 'tailchase': {
        const d = dirTo();
        const end = now() + 3600;
        setPose({ fx: 'spin', until: end });
        sayLater(line, role === 'a' ? 0 : 1200);
        while (now() < end && !aborted()) {
          const k = Math.cos(now() / 190);
          host.pose({ row: (k >= 0 ? d : -d) < 0 ? 'walkL' : 'walkR', fx: 'spin', until: end });
          await sleep(120);
        }
        break;
      }
      case 'orbit': {
        if (role === 'a' && iMove && host.path) {
          const p = o();
          if (p && myRect) {
            const c0 = cx(p), y0 = cy(myRect), R = 170 * p.sf, start = cx(myRect);
            const a0 = Math.acos(Math.max(-1, Math.min(1, (start - c0) / R)));
            speak(line, 2600);
            await host.path((k) => {
              const ang = a0 + k * Math.PI * 4;
              return { cx: c0 + Math.cos(ang) * R, cy: y0 - Math.max(0, Math.sin(ang)) * 26 * p.sf };
            }, 7000, (_k, dx) => (dx < 0 ? 'walkL' : 'walkR'), aborted);
          }
        } else {
          setPose({ fx: 'nod', until: now() + 1600 });
          sayLater(line, 1500);
          await sleep(5000);
        }
        break;
      }
      case 'highfive':
      case 'side': {
        if (iMove) {
          const p = o();
          if (p && myRect) {
            const side = cx(myRect) < cx(p) ? -1 : 1;
            await host.walkTo!(cx(p) + side * (m.kind === 'side' ? 105 : 85) * p.sf, 90, 3500, aborted);
          }
        } else await sleep(1200);
        if (aborted()) break;
        if (m.kind === 'highfive') {
          setPose({ row: 'jump', fx: 'bump', dir: dirTo(), until: now() + 1800 });
          sayLater(line, role === 'a' ? 0 : 900);
          await sleep(1800);
        } else {
          setPose({ fx: 'lean', dir: dirTo(), until: now() + 5000 });
          sayLater(line, role === 'a' ? 200 : 1600);
          await sleep(5000);
        }
        break;
      }
      case 'heel': {
        if (role === 'a' && iMove) {
          sayLater(line, 0);
          const end = now() + 7000;
          while (!aborted() && now() < end) {
            const p = o();
            if (!p || !myRect) break;
            const side = cx(myRect) < cx(p) ? -1 : 1;
            await host.walkTo!(cx(p) + side * 70 * p.sf, 95, 400, aborted);
          }
          if (!aborted()) { setPose({ row: 'sit', fx: 'lean', dir: dirTo(), until: now() + 3000 }); await sleep(3000); }
        } else {
          sayLater(line, 1800);
          await sleep(5000);
        }
        break;
      }
      case 'leap': {
        if (role === 'a') await leapJumper(m, o, aborted);
        else await leapCatcher(m, aborted);
        break;
      }
      case 'fetch': {
        if (role === 'b') {
          setPose({ row: 'wave', fx: 'glow', until: now() + 2600 });
          sayLater(line, 0);
          await sleep(2600);
        } else if (iMove && host.path) {
          await sleep(500);
          const p = o();
          if (p && myRect && !aborted()) {
            const x0 = cx(myRect), y0 = cy(myRect);
            const side = x0 < cx(p) ? -1 : 1;
            const x1 = cx(p) + side * 140 * p.sf;
            const lift = 160 * myRect.sf;
            setPose({ row: 'held', fx: 'glow', until: now() + 1700 });
            await host.path((k) => ({ cx: x0 + (x1 - x0) * k, cy: y0 - Math.sin(k * Math.PI) * lift - k * 30 * myRect!.sf }), 1500, () => 'held', aborted);
            sayLater(line, 0);
          }
        }
        break;
      }
    }
  } finally {
    if (actId === m.id) {
      leapK = 1;
      leapFlip = 1;
      setPose(null);
      busyUntil = now() + 400;
      host.release?.();
    }
  }
}

/* ───────── 奔向师父（leap，她 2026-12-16：小黑 × 无限） ─────────
 * 两个窗口各演一半，用 duo-cue 对节拍：a（猫）ready → caught → climb → perched → down，b（接的人）跟着换姿势。
 * 猫的位置用「不缩放时身体框的脚底中心」算（缩放以脚底中心为轴），身体框中心 = 脚底 - 高/2。 */

const cueSeen = new Map<string, number>();
function gotCue(id: string, name: string) {
  cueSeen.set(`${id}:${name}`, Date.now());
  if (cueSeen.size > 200) for (const k of [...cueSeen.keys()].slice(0, 100)) cueSeen.delete(k);
}
function cue(id: string, name: string) { gotCue(id, name); void emit('duo-cue', { id, name }); }
const hasCue = (id: string, name: string) => cueSeen.has(`${id}:${name}`);
async function waitCue(id: string, name: string, ms: number, abort: () => boolean): Promise<boolean> {
  const end = now() + ms;
  while (now() < end) {
    if (hasCue(id, name)) return true;
    if (abort()) return false;
    await sleep(40);
  }
  return hasCue(id, name);
}
/** 等 ms，stop() 了就提前醒 */
async function nap(ms: number, stop: () => boolean) { const end = now() + ms; while (now() < end && !stop()) await sleep(60); }
const boxOf = (p: BodyRect): Box => ({ x: p.x, y: p.y, w: p.w, h: p.h });

/** 猫那一半：跑过去 → 跳进怀里 → 爬头顶 → 跟着走 → 跳下来 */
async function leapJumper(m: ActMsg, o: () => PeerInfo | undefined, aborted: () => boolean) {
  const J = jumperOf(host.char());
  const p0 = o();
  const C = p0 ? catcherOf(p0.char) : undefined;
  if (!J || !C || !p0 || !myRect || !host.path || !host.walkTo || !host.canMove()) {
    // 演不了（例：小黑是主桌宠、挪不了窗口）：退回打招呼
    setPose({ row: 'wave', until: now() + 2600 });
    speak(m.la, 2600);
    await sleep(2600);
    return;
  }
  leapK = 1; leapFlip = 1;
  await sleep(250);                                   // 等量到不缩放时的身体框
  if (!myRect || aborted()) return;
  const sf = myRect.sf;
  const w0 = myRect.w, h0 = myRect.h;
  const foot = (): Pt => ({ x: cx(myRect!), y: myRect!.y + h0 });
  const side: 1 | -1 = cx(myRect) >= cx(p0) ? 1 : -1;  // 猫在师父哪边
  // 1. 离太近先退开一点（要「从远处」跑过去）
  if (Math.abs(cx(myRect) - cx(p0)) < 300 * sf) await host.walkTo(cx(p0) + side * 360 * sf, 170, 2600, aborted);
  if (aborted()) return;
  // 2. 冲过去：「师父——！」
  cue(m.id, 'ready');
  speak(m.la, 2400);
  { const q = o(); if (!q) return; await host.walkTo(cx(q) + side * 175 * sf, 230, 5000, aborted); }
  if (aborted()) return;
  // 3. 起跳：先蹲一下，再沿抛物线跳到怀里，空中缩成抱得住的大小
  setPose({ cell: J.jump[0], until: now() + 400 });
  await sleep(260);
  if (aborted() || !myRect) return;
  host.raise?.();
  let last = o();
  if (!last) return;
  const live = () => { const q = o(); if (q) last = q; return boxOf(last!); };
  const s = leapScale({ w: w0 }, live(), J);
  const start = foot();
  leapFlip = side > 0 ? -1 : 1;                       // 正面图跳的那行朝右；往左跳整只镜像
  let cur: Pt = start;
  const at = (p: Pt) => ({ cx: p.x, cy: p.y - h0 / 2 });
  await host.path((k) => {
    const ch = chestPt(live(), C);
    cur = arc(start, ch, 65 * sf, easeOut(k));
    leapK = 1 + (s - 1) * easeIO(k);
    host.pose({ cell: jumpCell(J, k), until: now() + 250 });
    return at(cur);
  }, LEAP_T.jump, () => 'jump', aborted);
  if (aborted()) return;
  leapFlip = 1; leapK = s;
  cue(m.id, 'caught');
  // 4. 在怀里（星星眼招手），师父：「……又长胖了。」
  await host.path((k) => {
    cur = chestPt(live(), C);
    host.pose({ cell: loopPick(J.arms, k * LEAP_T.arms, 300), until: now() + 250 });
    return at(cur);
  }, LEAP_T.arms, () => 'idle', aborted);
  if (aborted()) return;
  // 5. 爬上头顶：怀里 → 肩膀外侧 → 头顶（先朝外走、再朝里）
  cue(m.id, 'climb');
  setPose({ until: now() + 200 });
  const c0 = cur;
  await host.path((k) => {
    const b = live();
    const e = easeIO(k);
    cur = bez(c0, shoulderPt(b, C, side), headPt(b, C), e);
    cur.y -= Math.abs(Math.sin(k * Math.PI * 6)) * 4 * sf;   // 一步一步往上蹭
    return at(cur);
  }, LEAP_T.climb, (k) => ((k < 0.45 ? side : -side) > 0 ? 'walkR' : 'walkL'), aborted);
  if (aborted()) return;
  // 6. 趴在头顶：「这里视野最好」；师父走动时跟着（位置 200ms 广播一次，这里每帧往目标追一点，不抖）
  cue(m.id, 'perched');
  const hold = m.hold || 30000;
  const perchLine = LEAP_PERCH_LINE[host.char()];
  if (perchLine) sayLater(perchLine, 500);
  let lost = 0;
  await host.path((k) => {
    const q = o();
    if (q) { last = q; lost = 0; } else lost++;
    const hp = headPt(boxOf(last!), C);
    cur = { x: cur.x + (hp.x - cur.x) * 0.35, y: cur.y + (hp.y - cur.y) * 0.35 };
    host.pose({ cell: perchCell(J, k * hold), until: now() + 250 });
    return at(cur);
  }, hold, () => 'idle', () => aborted() || lost > 60);
  if (aborted()) return;
  // 7. 跳下来，落在师父旁边，空中变回原来大小
  cue(m.id, 'down');
  const b = live();
  const land: Pt = { x: b.x + b.w / 2 + side * 130 * sf, y: b.y + b.h };
  const from = cur;
  leapFlip = side > 0 ? 1 : -1;
  await host.path((k) => {
    cur = arc(from, land, 60 * sf, k);
    leapK = s + (1 - s) * easeIO(k);
    host.pose({ cell: jumpCell(J, k), until: now() + 250 });
    return at(cur);
  }, LEAP_T.down, () => 'jump', aborted);
  leapK = 1; leapFlip = 1;
  setPose({ cell: J.jump[J.jump.length - 1], until: now() + 300 });
  await sleep(300);
}

/** 接的人那一半：张手等 → 接住往后仰 → 抱着叹气 → 猫在头顶时自己慢慢走 */
async function leapCatcher(m: ActMsg, aborted: () => boolean) {
  const C = catcherOf(host.char());
  const id = m.id;
  const pose = (col: number, ms: number): Pose => C
    ? { art: { url: `${import.meta.env.BASE_URL}chars/${C.art}`, n: C.n, col }, until: now() + ms }
    : { row: 'wave', until: now() + ms };
  if (!(await waitCue(id, 'ready', 9000, aborted))) return;
  await sleep(500);
  setPose(pose(C?.ready ?? 0, 7000));
  if (!(await waitCue(id, 'caught', 8000, aborted))) return;
  setPose(pose(C?.catchCol ?? 0, 600));
  sayLater(m.lb, 250);
  await sleep(LEAP_T.catchFlash);
  const t0 = now();
  const hold = C?.hold || [0];
  while (!aborted() && !hasCue(id, 'climb') && now() - t0 < 6000) {
    setPose(pose(hold[Math.floor((now() - t0) / 1400) % hold.length], 300));
    await sleep(80);
  }
  // 猫爬上去时手还托一下
  if (!aborted()) { setPose(pose(hold[0], LEAP_T.climb * 0.6)); await sleep(LEAP_T.climb * 0.6); }
  setPose(null);
  if (!(await waitCue(id, 'perched', 3000, aborted))) return;
  const stop = () => aborted() || hasCue(id, 'down');
  if (host.canMove() && host.walkTo && myRect) {
    // 伙伴：在原地附近慢慢走几趟（主桌宠挪不了窗口：自由模式里它自己会溜达，猫照样跟着）
    const home = cx(myRect), sf = myRect.sf;
    while (!stop()) {
      await nap(1500 + Math.random() * 2500, stop);
      if (stop()) break;
      await host.walkTo(home + (Math.random() * 2 - 1) * 220 * sf, 42, 6000, stop);
    }
  } else await waitCue(id, 'down', (m.hold || 30000) + 4000, aborted);
  setPose(null);
  await sleep(900);
}

function leapMsg(me: PeerInfo, a: PeerInfo, b: PeerInfo, force = false): ActMsg {
  const [la, lb] = linesFor('leap', a.char, b.char);
  const hold = LEAP_HOLD_MS[0] + Math.random() * (LEAP_HOLD_MS[1] - LEAP_HOLD_MS[0]);
  return { id: `${me.label}-${Date.now()}`, kind: 'leap', a: a.label, b: b.label, la, lb, mover: a.label, ms: hold + 16000, hold, force };
}

/* ───────── 裁判：挑互动 ───────── */

function pickKind(me: PeerInfo, p: PeerInfo, first: boolean): ActMsg | null {
  const anyMove = me.move || p.move;
  type C = { kind: DuoKind; a: PeerInfo; b: PeerInfo; w: number };
  const cands: C[] = [];
  if (first) cands.push({ kind: 'greet', a: me, b: p, w: 1 });
  else {
    for (const { rule, swap } of rulesFor(me.char, p.char)) {
      if (rule.kind === 'fetch') continue;
      const a = swap ? p : me, b = swap ? me : p;
      if ((rule.kind === 'orbit' || rule.kind === 'heel' || rule.kind === 'leap') && !a.move) continue;
      if ((rule.kind === 'highfive' || rule.kind === 'side') && !a.move && !b.move) continue;
      cands.push({ kind: rule.kind, a, b, w: rule.weight ?? 2 });
    }
    for (const [k, w] of Object.entries(GENERIC_WEIGHT) as Array<[DuoKind, number]>) {
      if (k === 'chase' && !anyMove) continue;
      if (cands.some((c) => c.kind === k)) continue;
      cands.push({ kind: k, a: me, b: p, w });
    }
    // 两只猫：通用动作的权重降一点，多蹭蹭追尾巴
    if (CATS.includes(me.char) && CATS.includes(p.char)) for (const c of cands) if (c.kind === 'sit' || c.kind === 'chase') c.w *= 0.6;
  }
  const sum = cands.reduce((s, c) => s + c.w, 0);
  let r = Math.random() * sum;
  let c = cands[0];
  for (const x of cands) { r -= x.w; if (r <= 0) { c = x; break; } }
  if (!c) return null;
  const [la, lb] = linesFor(c.kind, c.a.char, c.b.char);
  let mover: string | undefined;
  if (c.kind === 'orbit') mover = c.a.label;
  else if (c.kind === 'chase') { const m = [c.a, c.b].filter((x) => x.move); mover = m[Math.floor(Math.random() * m.length)]?.label; }
  else if (c.kind === 'sit' || c.kind === 'rub') mover = c.b.move ? c.b.label : c.a.move ? c.a.label : undefined;
  else if (c.kind === 'highfive' || c.kind === 'side') mover = c.b.move ? c.b.label : c.a.move ? c.a.label : undefined;
  else if (c.kind === 'heel') mover = c.a.label;
  if (c.kind === 'leap') return leapMsg(me, c.a, c.b);
  const ms = ({ greet: 3200, nod: 2300, sit: 12000, chase: 9000, startle: 1600, rub: 7000, tailchase: 3700, orbit: 7500, fetch: 2600, highfive: 5000, side: 8000, heel: 10000 } as Record<string, number>)[c.kind] || 5000;
  return { id: `${me.label}-${Date.now()}`, kind: c.kind, a: c.a.label, b: c.b.label, la, lb, mover, ms };
}

function myInfo(): PeerInfo | null {
  if (!myRect) return null;
  return { ...myRect, label: host.label, char: host.char(), move: host.canMove(), busy: now() < busyUntil || host.held() || !!host.off?.(), at: Date.now() };
}

function start(m: ActMsg) {
  localIds.add(m.id);
  void emit('duo-act', m);
  void perform(m);
}

function referee() {
  const me = myInfo();
  if (!me || me.busy) return;
  const t = Date.now();
  if (Math.random() < 0.3 && groupReferee(me)) return;
  for (const p of peers.values()) {
    if (t - p.at > 1500 || p.busy) continue;
    if (!(me.label < p.label)) continue;           // 每一对只由 label 小的那只当裁判
    const key = pairKey(me.label, p.label);
    if ((cool.get(key) || 0) > t) continue;
    const d = distPx(me, p);
    // 离太远：有没有「拎回来」的组合
    for (const { rule, swap } of rulesFor(me.char, p.char)) {
      if (rule.kind !== 'fetch' || !rule.far || d < rule.far) continue;
      const a = swap ? p : me, b = swap ? me : p;
      if (!a.move || Math.random() > 0.35) continue;
      const [la, lb] = linesFor('fetch', a.char, b.char);
      cool.set(key, t + 30000 + Math.random() * 20000);
      return start({ id: `${me.label}-${t}`, kind: 'fetch', a: a.label, b: b.label, la, lb, mover: a.label, ms: 2600 });
    }
    // 隔着一段：偶尔「奔向师父」（近处由 pickKind 按权重抽）
    if (d > NEAR_PX && d < 1000) {
      for (const { rule, swap } of rulesFor(me.char, p.char)) {
        if (rule.kind !== 'leap') continue;
        const a = swap ? p : me, b = swap ? me : p;
        if (!a.move || Math.random() > 0.05) continue;
        cool.set(key, t + 40000 + Math.random() * 30000);
        return start(leapMsg(me, a, b));
      }
    }
    if (d > NEAR_PX) continue;
    const first = !met.has(key);
    if (!first && Math.random() > 0.3) continue;
    const m = pickKind(me, p, first);
    if (!m) continue;
    met.add(key);
    cool.set(key, t + 22000 + Math.random() * 25000);
    return start(m);
  }
}

/* ───────── 好几只一起：围着转 / 排一排 / 合体 ───────── */

function groupReferee(me: PeerInfo): boolean {
  const t = Date.now();
  const all = [me, ...[...peers.values()].filter((p) => t - p.at < 1500 && !p.busy && distPx(me, p) < 700)];
  const rules = [...GROUP_RULES].sort(() => Math.random() - 0.5);
  for (const g of rules) {
    // 每个角色只要一只
    const seen = new Set<string>();
    const mem = all.filter((p) => g.members.includes(p.char) && p.move && !seen.has(p.char) && (seen.add(p.char), true));
    if (mem.length < g.min) continue;
    if (g.need && !g.need.every((c) => mem.some((p) => p.char === c))) continue;
    const lead = g.lead ? all.find((p) => g.lead!.includes(p.char) && !mem.includes(p)) : undefined;
    if (g.lead && !lead) continue;
    const parts = lead ? [lead, ...mem] : mem;
    if (parts.some((p) => p.label < me.label) || !parts.includes(me)) continue;   // 组里 label 最小的那只当裁判
    const key = `${g.kind}:${parts.map((p) => p.label).sort().join('|')}`;
    if ((cool.get(key) || 0) > t) continue;
    if (Math.random() > (g.weight ?? 2) / 4) continue;
    cool.set(key, t + 45000 + Math.random() * 30000);
    const avg = mem.reduce((s, p) => s + cx(p), 0) / mem.length;
    const msg: ActMsg = {
      id: `${me.label}-${t}`, kind: g.kind, a: parts[0].label, b: parts[1].label, la: '', lb: '', ms: g.kind === 'merge' ? 9000 : 8000,
      group: parts.map((p) => p.label), lead: !!lead,
      gline: g.leadLines ? g.leadLines[Math.floor(Math.random() * g.leadLines.length)] : '',
      big: g.big ? mem.find((p) => p.char === g.big)?.label : undefined,
      t0: t, cx: avg, side: lead ? (avg < cx(lead) ? -1 : 1) : 1,
    };
    start(msg);
    return true;
  }
  return false;
}

async function performGroup(m: ActMsg) {
  const me = host.label;
  const i = m.group!.indexOf(me);
  if (i < 0) return;
  actId = m.id;
  abortFlag = false;
  busyUntil = now() + m.ms + 1500;
  leapK = 1;
  leapFlip = 1;
  const aborted = () => abortFlag || actId !== m.id || host.held();
  const t0 = m.t0 || Date.now();
  const isLead = m.lead && i === 0;
  const k = m.lead ? i - 1 : i;                 // 在 members 里排第几
  const n = m.group!.length - (m.lead ? 1 : 0);
  const leadPeer = () => (m.lead ? (i === 0 ? null : peerOf(m.group![0])) : null);
  const canWalk = host.canMove() && !!host.walkTo;
  host.freeze?.();
  try {
    if (m.kind === 'ring') {
      if (isLead) {
        speak(m.gline || '', 3000);
        setPose({ fx: 'nod', until: now() + 2000 });
        await sleep(7000);
      } else if (host.path) {
        const p = leadPeer();
        if (p && myRect) {
          const c0 = cx(p), y0 = cy(myRect), R = (150 + 20 * k) * p.sf;
          const ph = (k / Math.max(1, n)) * Math.PI * 2;
          await host.path((q) => ({ cx: c0 + Math.cos(ph + q * Math.PI * 4) * R, cy: y0 - Math.max(0, Math.sin(ph + q * Math.PI * 4)) * 22 * p.sf }),
            6500, (_q, dx) => (dx < 0 ? 'walkL' : 'walkR'), aborted);
          sayLater('嗷呜', 0);
        }
      }
    } else if (m.kind === 'lineup') {
      if (isLead) speak(m.gline || '', 3000);
      else if (canWalk && myRect) {
        const p = leadPeer();
        const side = m.side || 1;
        const sf = myRect.sf;
        const x = p ? cx(p) + side * (100 + 78 * k) * sf : (m.cx || cx(myRect)) + (k - (n - 1) / 2) * 80 * sf;
        await host.walkTo!(x, 100, 3200, aborted);
      }
      await until(t0 + 3600);
      if (!aborted() && !isLead) {
        setPose({ row: 'jump', until: now() + 1400 });
        sayLater('嗷呜', 100 + k * 250);
        await sleep(1400);
      } else await sleep(1400);
    } else if (m.kind === 'merge') {
      // 1. 凑到一起
      if (canWalk && myRect) await host.walkTo!((m.cx || cx(myRect)) + (k - (n - 1) / 2) * 30 * myRect.sf, 110, 3000, aborted);
      await until(t0 + 3300);
      if (aborted()) return;
      // 2. 合体：放大的那只变大发光，其它两只先藏起来，2 秒
      if (me === m.big) { setPose({ fx: 'big', until: now() + 2000 }); speak('嗷呜——！！', 2000); }
      else setPose({ fx: 'hide', until: now() + 2000 });
      await sleep(2000);
      setPose(null);
      // 3. 散开
      if (canWalk && myRect && !aborted()) {
        const dir = k === 0 ? -1 : k === 1 ? 0 : 1;
        if (dir) await host.walkTo!(cx(myRect) + dir * (180 + Math.random() * 120) * myRect.sf, 120, 2500, aborted);
        else { setPose({ row: 'jump', until: now() + 1000 }); await sleep(1000); }
      }
    }
  } finally {
    if (actId === m.id) {
      setPose(null);
      busyUntil = now() + 400;
      host.release?.();
    }
  }
}

/** 刚被扔下：落地后看看身边有没有别的桌宠，有就吓它一跳 */
async function afterDrop() {
  await sleep(900);
  let me = myInfo();
  if (!me) return;
  // 小黑被拖到无限附近松手：必定「奔向师父」（她 2026-12-16）。先等落地
  for (const p of peers.values()) {
    if (Date.now() - p.at > 1500 || !me.move) continue;
    const leap = rulesFor(me.char, p.char).find(({ rule, swap }) => rule.kind === 'leap' && !swap);
    if (!leap || distPx(me, p) > LEAP_DROP_PX) continue;
    for (let i = 0; i < 40 && host.grounded && !host.grounded(); i++) await sleep(100);
    if (host.held()) return;
    await sleep(250);
    me = myInfo();
    if (!me) return;
    cool.set(pairKey(me.label, p.label), Date.now() + 30000);
    if (now() < busyUntil) abortFlag = true;
    return start(leapMsg(me, me, p, true));
  }
  for (const p of peers.values()) {
    if (Date.now() - p.at > 1500 || p.busy) continue;
    if (distPx(me, p) > NEAR_PX) continue;
    const [la, lb] = linesFor('startle', me.char, p.char);
    cool.set(pairKey(me.label, p.label), Date.now() + 12000);
    void emit('duo-act', { id: `${me.label}-${Date.now()}`, kind: 'startle', a: me.label, b: p.label, la, lb, ms: 1600 } as ActMsg);
    return;
  }
}

/* ───────── 启动 ───────── */

const CSS = `
.duo-say{position:absolute;left:50%;top:4px;transform:translateX(-50%);max-width:200px;padding:4px 10px;border-radius:12px;background:#fffdf7;border:2px solid var(--accent,#4f8a3c);font-size:13px;line-height:1.35;color:#333;white-space:nowrap;box-shadow:0 2px 6px rgba(40,50,30,.2);pointer-events:none;z-index:5}
.duo-say[hidden]{display:none}
.bd-panel h4{margin:8px 0 4px;font-size:13px;color:#666;font-weight:600}
.bd-row{display:flex;align-items:center;gap:6px;padding:3px 0;border-bottom:1px dashed #e5e0d2}
.bd-row img{width:30px;height:30px;object-fit:contain}
.bd-row span{flex:1}
.bd-row .bd-size{flex:none;display:flex;gap:2px}
.bd-row .bd-size button{padding:1px 5px;font-size:12px}
.bd-row button,.bd-grid button,.bd-all{border:1px solid #ccc;background:#fff;border-radius:8px;font-size:13px;padding:2px 8px;cursor:pointer}
.bd-row button.on{background:#e8f3e0;border-color:#4f8a3c}
.bd-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.bd-grid button{display:flex;flex-direction:column;align-items:center;padding:4px 2px}
.bd-grid button img{width:40px;height:40px;object-fit:contain}
.bd-grid button[disabled]{opacity:.4}
.bd-dot{display:inline-block;width:30px;height:30px;border-radius:50%;border:2px solid rgba(0,0,0,.15)}
.bd-grid .bd-dot{width:40px;height:40px}
.bd-groups{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:6px}
.bd-grid small{font-size:11px;color:#888}
.bd-tip{font-size:12px;color:#888;margin:6px 0 0}
`;
export function ensureDuoCss() {
  if (document.getElementById('duo-css')) return;
  const s = document.createElement('style');
  s.id = 'duo-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

export async function startDuo(h: DuoHost) {
  host = h;
  ensureDuoCss();
  requestAnimationFrame(fxLoop);
  if (IS_TAURI) {
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      sfCache = await getCurrentWindow().scaleFactor();
      setInterval(async () => { try { sfCache = await getCurrentWindow().scaleFactor(); } catch { /* 关了 */ } }, 5000);
    } catch { /* ignore */ }
  }
  await listen<PeerInfo>('duo-pos', (p) => {
    if (!p || p.label === host.label) return;
    const had = peers.has(p.label);
    peers.set(p.label, { ...p, at: Date.now() });
    if (!had) peerCbs.forEach((f) => f());
  });
  await listen<{ id: string; name: string }>('duo-cue', (c) => { if (c?.id && c.name) gotCue(c.id, c.name); });
  await listen<{ label: string }>('duo-gone', (p) => {
    if (p && peers.delete(p.label)) peerCbs.forEach((f) => f());
  });
  await listen<ActMsg>('duo-act', (m) => {
    if (!m || localIds.has(m.id)) return;                                  // 自己发的已经在演了
    if (m.a !== host.label && m.b !== host.label && !m.group?.includes(host.label)) return;
    if (m.kind === 'startle' && m.a === host.label) return;               // 扔下来的那只自己不用演
    if (now() < busyUntil && actId !== m.id) {
      if (m.kind !== 'startle' && !m.force) return;                        // 正忙：只理会「吓一跳」和拖过去松手的「奔向师父」
      abortFlag = true;
    }
    void perform(m);
  });
  window.addEventListener('beforeunload', () => { void emit('duo-gone', { label: host.label }); });

  // 每 200ms 广播位置
  let wasHeld = false;
  let lastSig = '';
  setInterval(async () => {
    try {
      if (host.off?.()) return;
      myRect = await measure();
      const me = myInfo();
      if (me) void emit('duo-pos', me);
      const held = host.held();
      if (wasHeld && !held) void afterDrop();
      if (held && now() < busyUntil) abortFlag = true;   // 演到一半被拎走
      wasHeld = held;
      // 有伙伴走了（窗口关了）
      const t = Date.now();
      for (const [k, p] of peers) if (t - p.at > 3000) peers.delete(k);
      const sig = buddiesNow().map((b) => b.label).join(',');
      if (sig !== lastSig) { lastSig = sig; peerCbs.forEach((f) => f()); }
    } catch { /* 窗口关了 */ }
  }, 200);
  setInterval(referee, 1000);

  // 主桌宠：启动时把常驻伙伴叫出来（只在自由模式）
  if (host.label === 'pet' && IS_TAURI) setTimeout(() => { if (host.buddiesOk?.() ?? true) void callPinned(); }, 4000);
}

/** 把常驻伙伴叫出来（已经在的不重复叫） */
export async function callPinned() {
  if (!IS_TAURI) return;
  const want = (getStore().settings.buddies || []).slice(0, MAX_BUDDIES);
  const have = buddiesNow().map((b) => b.char);
  for (const id of want) {
    const i = have.indexOf(id);
    if (i >= 0) { have.splice(i, 1); continue; }
    if (host?.buddiesOk && !host.buddiesOk()) return;
    await invoke('spawn_clone', { buddy: id }).catch(() => {});
    await sleep(400);
  }
}

/** 把桌面上的伙伴都送回去（切出自由模式时） */
export async function sendAllBuddies() {
  const list = [...peers.values()].filter((p) => p.label.startsWith('clone-b'));
  for (const p of list) { await invoke('close_window', { label: p.label }).catch(() => {}); peers.delete(p.label); }
  if (list.length) peerCbs.forEach((f) => f());
  return list.length;
}

/* ───────── 主桌宠里的「叫个伙伴来」面板 ───────── */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
/** 礼物版只放她挑的角色 */
const GIFT = ((import.meta.env.VITE_GIFT_CHARS as string) || '').split(',').filter(Boolean);
const giftOk = (id: string) => !GIFT.length || GIFT.includes(id);

/** 伙伴头像：自带角色用待机图，小伙伴用单图，还没有图的用彩色圆 */
export function buddyImg(id: string): string {
  const mini = miniOf(id);
  if (mini) return mini.url;
  if (id in CHARS || id.startsWith('codex:')) return spriteUrl(charOf(id).sprites.idle);
  return `${import.meta.env.BASE_URL}chars/${id}_idle.webp`;
}
export function buddyColor(id: string): string {
  return miniOf(id)?.color || (id in CHARS ? charOf(id).color : '#9a8fd0');
}
const imgTag = (id: string) => `<img src="${esc(buddyImg(id))}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('i'),{className:'bd-dot',style:'background:${esc(buddyColor(id))}'}))"/>`;

/** 伙伴大小 小/中/大（相对主桌宠身高） */
function sizeBtns(id: string): string {
  const cur = getStore().settings.buddySize?.[id] ?? 1;
  return BUDDY_SIZES.map(([k, n]) => `<button data-act="bd-size" data-char="${esc(id)}" data-k="${k}" class="${Math.abs(cur - k) < 0.01 ? 'on' : ''}" title="大小：${n}">${n}</button>`).join('');
}

export function buddyPanelHtml(mainChar: string): string {
  const list = buddiesNow();
  const pins = getStore().settings.buddies || [];
  const full = list.length >= MAX_BUDDIES;
  const rows = list.length
    ? list.map((b) => `<div class="bd-row">${imgTag(b.char)}<span>${esc(nameOf(b.char))}</span><span class="bd-size">${sizeBtns(b.char)}</span><button data-act="bd-pin" data-char="${esc(b.char)}" class="${pins.includes(b.char) ? 'on' : ''}" title="下次打开桌宠自动叫来">📌 ${pins.includes(b.char) ? '常驻' : '设为常驻'}</button><button data-act="bd-send" data-label="${esc(b.label)}" data-char="${esc(b.char)}">送回去</button></div>`).join('')
    : '<p class="np-empty">桌面上还没有伙伴</p>';
  // 光球（2026-12-13）不当伙伴叫：它只是一颗语音对话球，没有伙伴的动作
  const ids = CHAR_ORDER.filter((id) => id !== mainChar && !CHARS[id].orbChar);
  const dup = (n: string) => ids.filter((x) => CHARS[x].name === n).length > 1;
  const btn = (id: string, name: string, sub = '') => `<button data-act="bd-call" data-char="${esc(id)}"${full ? ' disabled' : ''}>${imgTag(id)}${esc(name)}${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
  const grid = ids.map((id) => btn(id, CHARS[id].name, dup(CHARS[id].name) ? CHARS[id].sub : '')).join('')
    + MINI_BUDDIES.filter((m) => giftOk(m.id)).map((m) => btn(m.id, m.name, '奇美拉')).join('');
  const groups = BUDDY_GROUPS.filter((g) => g.ids.every(giftOk))
    .map((g) => `<button data-act="bd-group" data-ids="${esc(g.ids.join(','))}" class="bd-all"${full ? ' disabled' : ''}>👥 ${esc(g.name)}</button>`).join(' ');
  return `<div class="bd-panel"><div class="np-head"><b>🤝 叫个伙伴来</b>${list.length ? '<button data-act="bd-all">全送回去</button>' : ''}<button data-act="np-close">✕</button></div>
  <h4>桌面上的伙伴（${list.length}/${MAX_BUDDIES}）</h4>${rows}
  <h4>叫谁来${full ? `（已经 ${MAX_BUDDIES} 个了，先送回去一个）` : ''}</h4>${groups ? `<div class="bd-groups">${groups}</div>` : ''}<div class="bd-grid">${grid}</div>
  <p class="bd-tip">伙伴走到旁边会和别的桌宠打招呼、一起坐、追着跑；单击伙伴放个动作，双击送它回去，右键伙伴换大小（小/中/大，伙伴按主角色身高对齐）。📌 常驻 = 下次打开桌宠自动叫来。</p></div>`;
}

async function callOne(id: string): Promise<boolean> {
  if (buddiesNow().length >= MAX_BUDDIES) return false;
  try { await invoke<number>('spawn_clone', { buddy: id }); return true; } catch { return false; }
}

/** 面板里的按钮；返回要主桌宠说的话（空 = 不说） */
export async function onBuddyAct(b: HTMLElement): Promise<string> {
  const act = b.dataset.act || '';
  const id = b.dataset.char || '';
  const tooMany = `最多叫 ${MAX_BUDDIES} 个伙伴哦`;
  if (act === 'bd-call' && id) {
    if (buddiesNow().length >= MAX_BUDDIES) return tooMany;
    return (await callOne(id)) ? `叫 ${nameOf(id)} 来啦～` : `${nameOf(id)} 没叫来（可能已经 ${MAX_BUDDIES} 个了）`;
  }
  if (act === 'bd-group' && b.dataset.ids) {
    const main = getStore().settings.character;
    const have = buddiesNow().map((p) => p.char);
    const want = b.dataset.ids.split(',').filter((x) => x && x !== main && !have.includes(x));
    const got: string[] = [];
    let room = MAX_BUDDIES - have.length;
    for (const x of want) {
      if (room <= 0) break;
      if (await callOne(x)) { got.push(nameOf(x)); room--; }
      await sleep(300);
    }
    if (!got.length) return want.length ? tooMany : '他们都已经在啦';
    return `叫来了 ${got.join('、')}${got.length < want.length ? `（满 ${MAX_BUDDIES} 个了，没叫全）` : ''}`;
  }
  if (act === 'bd-send' && b.dataset.label) {
    await invoke('close_window', { label: b.dataset.label }).catch(() => {});
    peers.delete(b.dataset.label);
    peerCbs.forEach((f) => f());
    return `${nameOf(id)} 回去啦`;
  }
  if (act === 'bd-all') {
    for (const p of buddiesNow()) { await invoke('close_window', { label: p.label }).catch(() => {}); peers.delete(p.label); }
    peerCbs.forEach((f) => f());
    return '伙伴们都回去啦';
  }
  if (act === 'bd-size' && id) {
    const k = Number(b.dataset.k) || 1;
    await mutate((d) => { d.settings.buddySize = { ...(d.settings.buddySize || {}), [id]: k }; });
    return '';
  }
  if (act === 'bd-pin' && id) {
    let on = false;
    await mutate((d) => {
      const s = d.settings.buddies || [];
      if (s.includes(id)) d.settings.buddies = s.filter((x) => x !== id);
      else { d.settings.buddies = [...s, id].slice(-MAX_BUDDIES); on = true; }
    });
    return on ? `${nameOf(id)} 设成常驻了，下次打开会自动来` : `${nameOf(id)} 不常驻了`;
  }
  return '';
}

/** 伙伴自己在屏幕上不出界：把身体中心 x 限制在所在屏幕的工作区里 */
export async function clampCx(x: number, y: number, halfW: number): Promise<number> {
  try {
    const ms = await monitors();
    const m = monAt(ms, x, y) || ms[0];
    if (!m) return x;
    return Math.min(Math.max(x, m.wx + halfW), m.wx + m.ww - halfW);
  } catch { return x; }
}
