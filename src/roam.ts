/**
 * 自由模式：桌宠自己在屏幕底边（任务栏上沿）走来走去，像 Shimeji 那样。
 * 走 → 停 → 坐 → 再走；碰到屏幕边就掉头；被拖到半空松手后会掉下来。
 * 主桌宠和「增殖」出来的分身都用这一套。窗口位置用物理像素。
 * 2026-12-11：走路分「起步 / 循环 / 停下」，窗口只在换帧的那一下往前挪（每帧挪多少见 clip.ts walkPlan），
 * 脚不再打滑；停下再走半步、一格比一格慢，最后回待机。碰到屏幕边：先停下，掉头再起步。
 */
import { monAt, monitors, setWinPos, winPos, type MonitorInfo } from './platform';
import type { WalkPlan } from './clip';

export type RoamMode = 'walk' | 'idle' | 'sit' | 'fall' | 'held';

export interface Roamer {
  mode: RoamMode;
  dir: -1 | 1;
  /** 刚刚是自己挪的窗口（onMoved 里用来区分是不是被人拖） */
  selfMoving(): boolean;
  /** 被人拖着的时候调用；松手 0.3 秒后开始往下掉 */
  held(): void;
  /** 走路现在放到这一行的第几格（-1 = 没在按帧走，调用方自己按时间放） */
  walkCol: number;
  walkPhase: '' | 'start' | 'loop' | 'stop';
  /** 上一次掉下来落地的时间（performance.now），用来做落地压扁 */
  landedAt: number;
  /** 先站着别走 ms 毫秒（🎬 动作 在演） */
  pause(ms: number): void;
  /** 先歇着（闲久了犯困）：在走就放完停下那几步再停，不急刹 */
  settle(ms: number): void;
  stop(): void;
}

export function startRoam(opts: {
  /** 窗口底边到脚底的距离（CSS 像素） */
  footPad: () => number;
  /** 走路速度（CSS 像素/秒） */
  speed?: number;
  /** 这只角色的走路帧表（没有套图的角色返回 null，照旧匀速平移） */
  walkPlan?: () => WalkPlan | null;
  onChange?: (r: Roamer) => void;
}): Roamer {
  let mons: MonitorInfo[] = [];
  let x = 0, y = 0, w = 0, h = 0, sf = 1, vy = 0;
  let ready = false, stopped = false, busy = false;
  let lastSelf = 0, heldAt = 0;
  let until = performance.now() + 1500;
  let restUntil = 0;
  const r: Roamer = {
    mode: 'idle',
    dir: Math.random() < 0.5 ? -1 : 1,
    walkCol: -1,
    walkPhase: '',
    landedAt: 0,
    selfMoving: () => performance.now() - lastSelf < 160,
    held() {
      heldAt = performance.now();
      if (r.mode !== 'held') { r.mode = 'held'; endWalk(); opts.onChange?.(r); }
    },
    pause(ms: number) {
      if (r.mode === 'walk' || r.mode === 'sit') { r.mode = 'idle'; endWalk(); opts.onChange?.(r); }
      if (r.mode === 'idle') until = Math.max(until, performance.now() + ms);
    },
    settle(ms: number) {
      if (r.mode === 'walk' && r.walkPhase) { beginStop(performance.now()); restUntil = performance.now() + ms; until = Math.max(until, performance.now() + ms); return; }
      r.pause(ms);
    },
    stop() { stopped = true; },
  };
  // 按帧走：现在在哪一段、这一段第几项、这一格放到什么时候
  let plan: WalkPlan | null = null;
  let wIdx = 0, wUntil = 0, stopBase = 0, turnAfter = false;
  const endWalk = () => { r.walkCol = -1; r.walkPhase = ''; turnAfter = false; };
  const beginWalk = (now: number) => {
    plan = opts.walkPlan?.() || null;
    if (!plan || !plan.loop.length) { endWalk(); return; }
    r.walkPhase = 'start'; wIdx = 0; wUntil = now; r.walkCol = plan.start[0]?.[0] ?? 0; turnAfter = false;
  };
  const beginStop = (now: number, turn = false) => {
    if (r.walkPhase === 'stop') { turnAfter = turnAfter || turn; return; }
    r.walkPhase = 'stop'; wIdx = 0; stopBase = Math.max(0, r.walkCol); wUntil = Math.min(wUntil, now + 40); turnAfter = turn;
  };
  /** 走到下一格：返回这一格要挪多少（CSS 像素）；null = 停下段放完了 */
  const nextWalkFrame = (): number | null => {
    if (!plan) return 0;
    const L = plan.loop.length;
    if (r.walkPhase === 'start') {
      const e = plan.start[wIdx];
      if (e) { wIdx++; r.walkCol = e[0] % L; wUntil += e[1]; return e[2]; }
      r.walkPhase = 'loop'; wIdx = ((plan.start[plan.start.length - 1]?.[0] ?? -1) + 1) % L;
    }
    if (r.walkPhase === 'loop') {
      const e = plan.loop[wIdx % L];
      wIdx = (wIdx + 1) % L; r.walkCol = e[0]; wUntil += e[1]; return e[2];
    }
    const e = plan.stop[wIdx];
    if (!e) return null;
    wIdx++;
    const col = (stopBase + (e[0] < 0 ? -e[0] : e[0])) % L;
    r.walkCol = col; wUntil += e[1];
    return plan.loop[col][2] * e[2];
  };

  const pick = (now: number) => {
    const roll = Math.random();
    const prev = r.mode;
    if (roll < 0.55) { r.mode = 'walk'; if (Math.random() < 0.35) r.dir = r.dir === 1 ? -1 : 1; until = now + 2500 + Math.random() * 5000; beginWalk(now); }
    else if (roll < 0.85) { r.mode = 'idle'; until = now + 1500 + Math.random() * 3000; }
    else { r.mode = 'sit'; until = now + 4000 + Math.random() * 6000; }
    if (prev !== r.mode) opts.onChange?.(r);
  };
  const sync = async () => {
    const p = await winPos();
    x = p.x; y = p.y; w = p.w; h = p.h; sf = p.sf;
    mons = await monitors();
    ready = true;
  };
  const mon = () => {
    const cx = x + w / 2, cy = y + h / 2;
    return monAt(mons, cx, cy);
  };
  let last = performance.now();
  const tick = async () => {
    if (stopped) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!ready || busy) { setTimeout(tick, 33); return; }
    const m = mon();
    if (!m) { setTimeout(tick, 200); return; }
    const floor = m.wy + m.wh - h + opts.footPad() * sf;
    let nx = x, ny = y;
    if (r.mode === 'held') {
      if (now - heldAt > 300) {
        busy = true; await sync(); busy = false;
        vy = 0; r.mode = y < floor - 2 ? 'fall' : 'idle'; until = now + 1200; if (r.mode === 'idle') r.landedAt = now; opts.onChange?.(r);
      }
      setTimeout(tick, 33); return;
    }
    if (y < floor - 2 && r.mode !== 'fall') { r.mode = 'fall'; vy = 0; endWalk(); opts.onChange?.(r); }
    if (r.mode === 'fall') {
      vy += 2600 * sf * dt;
      ny = y + vy * dt;
      if (ny >= floor) { ny = floor; vy = 0; r.mode = 'idle'; until = now + 900; r.landedAt = now; opts.onChange?.(r); }
    } else {
      if (y > floor + 2) ny = floor; // 屏幕换了分辨率 / 任务栏挪了
      if (r.mode === 'walk' && r.walkPhase) {
        // 按帧走：只在换格的那一下往前挪这一格的步长
        const lo = m.wx - w * 0.15, hi = m.wx + m.ww - w * 0.85;
        let guard = 0;
        while (r.mode === 'walk' && now >= wUntil && guard++ < 4) {
          const a = nextWalkFrame();
          if (a == null) {
            // 停下段放完：回待机；碰了边的话掉头重新起步
            if (turnAfter) { r.dir = r.dir === 1 ? -1 : 1; beginWalk(now); until = Math.max(until, now + 2000); opts.onChange?.(r); }
            else { r.mode = 'idle'; endWalk(); until = Math.max(now + 700 + Math.random() * 1500, restUntil); opts.onChange?.(r); }
            break;
          }
          nx += r.dir * a * sf;
        }
        if (now - wUntil > 500) wUntil = now; // 窗口卡住/切走过：别一口气追帧
        if (nx < lo) { nx = lo; if (r.dir < 0) beginStop(now, true); }
        if (nx > hi) { nx = hi; if (r.dir > 0) beginStop(now, true); }
        if (r.mode === 'walk' && now > until && r.walkPhase !== 'stop') beginStop(now);
      } else if (r.mode === 'walk') {
        nx = x + r.dir * (opts.speed ?? 46) * sf * dt;
        const lo = m.wx - w * 0.15, hi = m.wx + m.ww - w * 0.85;
        if (nx < lo) { nx = lo; r.dir = 1; opts.onChange?.(r); }
        if (nx > hi) { nx = hi; r.dir = -1; opts.onChange?.(r); }
      }
      if (now > until && !(r.mode === 'walk' && r.walkPhase)) pick(now);
    }
    if (Math.round(nx) !== Math.round(x) || Math.round(ny) !== Math.round(y)) {
      x = nx; y = ny; lastSelf = now;
      busy = true;
      await setWinPos(x, y).catch(() => {});
      busy = false;
    }
    setTimeout(tick, 33);
  };
  sync().then(() => { opts.onChange?.(r); tick(); });
  // 屏幕插拔、分辨率变了：过一会儿重读一次
  const t = setInterval(async () => { if (stopped) { clearInterval(t); return; } mons = await monitors(); }, 5000);
  return r;
}
