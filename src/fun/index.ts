/**
 * 小玩法（照「小黑桌宠 1.0.45」的玩法思路，图和声音都是自己代码画/合成的）：
 *  1. 陪你敲键盘：站立/自由模式下一打字，脚边搬来一把小键盘，跟着按键位置轻敲、摇头；
 *     小跟班偶尔跑来踩键盘/扯键盘，按空格一巴掌拍飞（抛物线 + 旋转）。
 *  2. 飞一会儿：长出翅膀，整个桌宠窗口跟着鼠标滑翔/俯冲；鼠标在附近快速晃会躲闪，
 *     鼠标停下就凑近歪头看；点它一下翅膀碎掉、摔回桌面；20–40 秒后自己落地。
 *  3. 唱歌：代码画的小话筒 + 飘音符 + 身体摇摆。
 *  4. 钻洞：脚下开小黑洞秒进秒出（「先藏起来」「叫乐乐过来」都走这个）。
 *  2–4 只给小黑（她 2026-12-02：万敌长出小黑的黑翅膀很怪）；别的角色的 🎬 动作 是通用动作（src/fun/acts.ts），
 *  按角色自己图里有的行列出来，点了放一遍再回到平时。
 * 和 pet.ts 只通过 PlayCtx 打交道；#pet 上只写 rotate / translate / clip-path 这几个独立属性，不碰 transform。
 */
import './play.css';
import { helperSvg, helperName } from '../helpers';
import { play as sfx } from '../sfx';
import { fxCfg } from '../fxcfg';
import { emit, monAt, setWinPos, winPos, type CursorInfo, type MonitorInfo } from '../platform';
import { keyPos, kbSvg } from './minikb';
import { wingColor, wingSvg } from './wings';
import { actionsFor, isSpecialKey, specialActs, type ActSheet } from './acts';
import { skillOf, SPEAR_SVG, type SkillDef } from './skills';
import { buddiesNow } from '../buddy';
import { chimeraOf } from '../chimera';

export type PlayView = 'desk' | 'stand' | 'kbd' | 'free';

export interface PlayCtx {
  root: HTMLElement;
  /** 现在实际显示的模式（已经算上 setViewOverride） */
  view(): PlayView;
  /** 她在设置里选的模式 */
  baseView(): PlayView;
  charId(): string;
  /** 临时换模式（飞行/唱歌时从桌前、手打键盘切到站立）；'' = 还原 */
  setViewOverride(v: PlayView | ''): void;
  say(text: string, ms?: number): void;
  mons(): MonitorInfo[];
  /** 自己挪完窗口、落地了（让 pet.ts 记位置、贴边判断） */
  landed(): void;
  /** 这只角色站立/自由时用的套图（通用动作按它列清单）；没有套图 = null */
  actSheet(): Promise<ActSheet | null>;
  /** 放一遍套图的某一行（ms 毫秒），放完回到平时 */
  playRow(row: number, ms: number, walk?: boolean): void;
}

type Busy = '' | 'fly' | 'sing' | 'hole';
/** 通用动作里代码做的位移 */
type Move = { kind: 'hop' | 'spin' | 'wiggle' | 'walk'; t0: number; ms: number };

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];

export class Play {
  private ctx: PlayCtx;
  private busyKind: Busy = '';
  /** #pet 的摇摆角度、上下位移（各个效果叠加后统一写） */
  private rot = 0;
  private ty = 0;
  private move: Move | null = null;

  constructor(ctx: PlayCtx) {
    this.ctx = ctx;
    const loop = () => {
      this.tick();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    // 自检/录像用（ci/smoke.mjs）：直接触发小跟班、动作
    (window as unknown as Record<string, unknown>).__play = {
      act: (n: string, ms?: number) => this.act(n, ms),
      keys: (names: string[]) => this.keys(names, names.length || 1),
      helper: () => { if (this.kb.on && !this.kb.helper) this.helperSpawn(); return !!this.kb.helper; },
      state: () => ({ busy: this.busyKind, kb: this.kb.on, helper: this.kb.helper?.phase || '', fly: this.fly.mode, skill: this.sk?.label || '', override: this.overrideOn,
        props: this.ctx.root.querySelectorAll('.fx-prop, .fx-wings, .sk-dot, .sk-spear, .sk-catch').length, rot: this.pet()?.style.rotate || '', tr: this.pet()?.style.translate || '' }),
      click: () => this.click(),
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.holeArmed) {
        this.holeArmed = false;
        setTimeout(() => void this.holeIn(), 60);
      }
    });
  }

  /* ───────── 给 pet.ts 用的 ───────── */

  /** 飞行、钻洞时：不要贴边、不要跟屏、不要当成被拖 */
  busy(): boolean {
    return this.busyKind === 'fly' || this.busyKind === 'hole';
  }

  /** 要不要让 Rust 把按键名送过来（陪敲要知道按的是哪个键、是不是空格） */
  wantsKeyNames(view: PlayView): boolean {
    return fxCfg().typeAlong && (view === 'stand' || view === 'free');
  }

  /** 陪敲、飞行、唱歌时角色用待机那行（不然打字状态会换成抱着笔记本那行，和小键盘重复） */
  stateOverride(cur: string): 'idle' | null {
    if ((this.busyKind === 'fly' || this.busyKind === 'sing') && cur !== 'remind' && cur !== 'celebrate') return 'idle';
    if (this.kb.on && cur === 'typing') return 'idle';
    return null;
  }

  /** 右键 → 🎬 动作：通用动作（按角色有的图）+ 这个角色的专属动作（小黑：飞/唱歌/钻洞） */
  async menuHtml(): Promise<string> {
    const items = actionsFor(this.ctx.charId(), await this.ctx.actSheet().catch(() => null));
    const cls = (i: number) => `m-${Math.min(5, 1 + Math.floor(i / 2))}`;
    const btns = items.map((it, i) => `<button data-act="fx-${it.key}" class="${cls(i)}">${it.label}</button>`).join('');
    return `${btns || '<button data-act="menu-close" class="m-1" disabled>这个角色还没有动作图</button>'}<button data-act="menu-close" class="m-close" title="关闭">✕ 关闭</button>`;
  }

  /** 专属动作只认挂在这个角色身上的；通用动作 row-<行> / mv-<位移> */
  act(name: string, ms?: number) {
    if (this.busyKind) return;
    const id = this.ctx.charId();
    if (isSpecialKey(id, name)) {
      if (name === 'fly') void this.flyStart(null, ms);
      if (name === 'skill') {
        const d = skillOf(id);
        if (d?.kind === 'chase') void this.chaseStart(d, ms);
        else if (d) void this.flyStart(d, ms);
      }
      if (name === 'sing') void this.sing();
      if (name === 'hole') void (async () => { await this.holeOut(); await wait(1100); await this.holeIn(); })();
      return;
    }
    void (async () => {
      const it = actionsFor(id, await this.ctx.actSheet().catch(() => null)).find((x) => x.key === name);
      if (!it) return;
      if (it.row != null) this.ctx.playRow(it.row, it.ms || 2400);
      else if (it.move === 'walk') { this.move = { kind: 'walk', t0: performance.now(), ms: it.ms || 2600 }; this.ctx.playRow(1, it.ms || 2600, true); }
      else if (it.move) this.move = { kind: it.move, t0: performance.now(), ms: it.ms || 1000 };
    })();
  }

  /** 钻洞只给有这个专属动作的角色（小黑）；别的角色「先藏起来」「叫过来」直接藏/挪 */
  private holeOk() { return isSpecialKey(this.ctx.charId(), 'hole'); }
  /** 现在这只角色有没有专属动作（设置页说明用） */
  hasSpecial() { return !!specialActs(this.ctx.charId()); }

  /** 单击桌宠：飞行中 = 翅膀碎掉。返回 true 表示这次点击被吃掉了 */
  click(): boolean {
    if (this.busyKind !== 'fly') return false;
    if (this.sk?.kind === 'chase') { this.chaseEnd(true); return true; }
    if (this.fly.mode !== 'fall' && this.fly.mode !== 'land') this.breakWings();
    return true;
  }

  cursor(c: CursorInfo) {
    const t = performance.now();
    const f = this.fly;
    if (f.cur) {
      const dt = Math.max(1, t - f.curAt) / 1000;
      const sp = Math.hypot(c.x - f.cur.x, c.y - f.cur.y) / c.sf / dt;
      f.spd = f.spd * 0.6 + sp * 0.4;
      if (Math.hypot(c.x - f.cur.x, c.y - f.cur.y) > 2) f.movedAt = t;
    }
    f.cur = { x: c.x, y: c.y };
    f.curAt = t;
  }

  /** 全局按键：names 只在 wantsKeyNames 为真时才有 */
  keys(names: string[], delta: number) {
    const v = this.ctx.view();
    const f = fxCfg();
    if (!f.typeAlong || (v !== 'stand' && v !== 'free') || this.busyKind || !delta) return;
    this.kbShow();
    const list = names.length ? names : Array.from({ length: Math.min(delta, 6) }, () => '');
    list.forEach((n, i) => setTimeout(() => this.kbTap(n), i * 55));
  }

  /** 「先藏起来」：先钻洞，再真的藏窗口；再出来时（窗口重新可见）从洞里冒出来 */
  async hideWithHole(doHide: () => Promise<unknown>) {
    if (!this.holeOk()) return void (await doHide());
    await this.holeOut();
    await doHide();
    this.holeReset();
    this.holeArmed = true;
  }

  /** 「叫乐乐过来」：原地钻进去 → 挪窗口 → 新位置冒出来 */
  async moveWithHole(doMove: () => Promise<unknown>) {
    if (this.busyKind || !this.holeOk()) return void (await doMove());
    await this.holeOut();
    await doMove();
    await wait(80);
    await this.holeIn();
  }

  /* ───────── 公共 ───────── */

  private pet() { return this.ctx.root.querySelector<HTMLElement>('#pet')!; }
  private host() { return this.ctx.root.querySelector<HTMLElement>('#petRoot')!; }

  /** #pet 在 #petRoot 里的位置（#petRoot 自己的坐标，未缩放） */
  private petBox() {
    const host = this.host();
    const hr = host.getBoundingClientRect();
    const k = hr.width / (host.offsetWidth || 300) || 1;
    const pe = this.pet();
    const pr = pe.getBoundingClientRect();
    // 宽高、底边用布局尺寸（不受 rotate/translate 影响）；中心用实际位置（.pet 靠 translateX(-50%) 居中）
    const w = pe.offsetWidth, h = pe.offsetHeight;
    const cx = (pr.left + pr.width / 2 - hr.left) / k;
    const bottom = pe.offsetTop + h;
    return { cx, w, h, top: bottom - h, bottom, k };
  }

  private tick() {
    const t = performance.now();
    this.kbTick(t);
    let rot = 0, ty = 0;
    if (this.kb.on || this.kb.shakeA) { rot += this.kb.shakeA; ty += this.kb.bob; }
    if (this.busyKind === 'fly') rot += this.fly.tilt;
    if (this.busyKind === 'sing') { rot += Math.sin(t / 300) * 6; ty += -Math.abs(Math.sin(t / 300)) * 4; }
    // 通用动作的位移：跳一下 / 转个圈 / 摇一摇 / 走两步（朝右走出去一点再走回来，不出窗口）
    let tx = 0, sx = 1;
    const mv = this.move;
    if (mv) {
      const k = (t - mv.t0) / mv.ms;
      if (k >= 1) this.move = null;
      else if (mv.kind === 'hop') ty += -Math.sin(Math.min(1, k * 1.25) * Math.PI) * 26;
      else if (mv.kind === 'spin') { sx = Math.cos(k * Math.PI * 2); ty += -Math.sin(k * Math.PI) * 10; }   // 原地转身一圈（左右翻过去再翻回来，不绕脚底转）
      else if (mv.kind === 'wiggle') rot += Math.sin(k * Math.PI * 8) * 9 * (1 - k);
      else if (mv.kind === 'walk') { const w = this.pet()?.offsetWidth || 120; tx = Math.sin(k * Math.PI) * w * 0.12; ty += -Math.abs(Math.sin(k * Math.PI * 8)) * 3; }
    }
    this.rot = rot;
    this.ty = ty;
    const pe = this.pet();
    if (!pe) return;
    const want = Math.abs(rot) > 0.05 ? `${rot.toFixed(2)}deg` : '';
    if (pe.style.rotate !== want) pe.style.rotate = want;
    const sw = Math.abs(sx - 1) > 0.001 ? `${(Math.sign(sx) * Math.max(0.06, Math.abs(sx))).toFixed(3)} 1` : '';
    if (pe.style.scale !== sw) pe.style.scale = sw;
    if (!this.holeAnims.length) {
      const tw = Math.abs(ty) > 0.05 || Math.abs(tx) > 0.05 ? `${tx.toFixed(1)}px ${ty.toFixed(1)}px` : '';
      if (pe.style.translate !== tw) pe.style.translate = tw;
    }
  }

  /* ───────── 1. 陪你敲键盘 ───────── */

  private kb = {
    on: false, el: null as HTMLElement | null, lastKey: 0, shakeA: 0, shakeV: 0, bob: 0, n: 0, wiggleUntil: 0,
    w: 110, h: 40, left: 0, top: 0,
    helper: null as null | Helper, lastPrankCheck: 0, hintN: 0,
  };

  private kbShow() {
    const k = this.kb;
    k.lastKey = performance.now();
    if (k.on && k.el?.isConnected) return;
    const box = this.petBox();
    k.w = clamp(box.w * 0.62, 78, 132);
    k.h = k.w * 0.36;
    k.left = box.cx - k.w / 2;
    k.top = box.bottom - k.h + 2;
    if (!k.el) {
      k.el = document.createElement('div');
      k.el.className = 'fx-kb';
      k.el.innerHTML = kbSvg();
    }
    Object.assign(k.el.style, { left: `${k.left}px`, top: `${k.top}px`, width: `${k.w}px`, height: `${k.h}px` });
    if (!k.el.isConnected) this.host().appendChild(k.el);
    k.on = true;
    k.lastPrankCheck = performance.now();
    requestAnimationFrame(() => k.el?.classList.add('on'));
  }

  private kbHide() {
    const k = this.kb;
    if (!k.on) return;
    k.on = false;
    k.el?.classList.remove('on');
    const el = k.el;
    setTimeout(() => { if (!this.kb.on) el?.remove(); }, 380);
    if (k.helper && k.helper.phase !== 'fly') this.helperLeave();
  }

  private kbTap(name: string) {
    const k = this.kb;
    if (!k.on || !k.el) return;
    if (name === 'Space' && k.helper && (k.helper.phase === 'in' || k.helper.phase === 'mess')) this.slap();
    const p = keyPos(name);
    const cap = k.el.querySelector<SVGElement>(`[data-k="${p.id}"]`);
    if (cap) {
      cap.classList.remove('hit');
      void (cap as unknown as HTMLElement).getBoundingClientRect();
      cap.classList.add('hit');
      setTimeout(() => cap.classList.remove('hit'), 130);
    }
    // 跟着键的位置往那边轻轻一点头，左右交替；每敲 9 下摇一次头
    k.n++;
    k.shakeV += (p.x - 0.5) * 70 + (k.n % 2 ? 12 : -12);
    k.bob = 2.2;
    if (k.n % 9 === 0) k.wiggleUntil = performance.now() + 650;
    sfx('key', { vol: 0.8 });
  }

  private kbTick(t: number) {
    const k = this.kb;
    // 弹簧：摇头角度回正
    const dt = 1 / 60;
    let target = 0;
    if (t < k.wiggleUntil) target = Math.sin((t / 650) * Math.PI * 2 * 3) * 7;
    k.shakeV += (-(k.shakeA - target) * 160 - k.shakeV * 14) * dt;
    k.shakeA += k.shakeV * dt;
    if (!k.on && Math.abs(k.shakeA) < 0.05 && Math.abs(k.shakeV) < 0.05) { k.shakeA = 0; k.shakeV = 0; }
    k.bob *= 0.85;
    if (k.on) {
      const v = this.ctx.view();
      if (t - k.lastKey > 3200 || (v !== 'stand' && v !== 'free') || this.busyKind || !fxCfg().typeAlong) this.kbHide();
      else this.prankCheck(t);
    }
    this.helperTick(t);
  }

  /* 小跟班捣乱 */
  private prankCheck(t: number) {
    const k = this.kb;
    if (t - k.lastPrankCheck < 1000) return;
    k.lastPrankCheck = t;
    const min = fxCfg().prankMin;
    if (!min || k.helper) return;
    // 只在一直在打字时算（最近 1.5 秒有按键）
    if (t - k.lastKey > 1500) return;
    if (Math.random() < 1 / (min * 60)) this.helperSpawn();
  }

  private helperSpawn() {
    const k = this.kb;
    const host = this.host();
    const W = host.offsetWidth || 300;
    const side: -1 | 1 = Math.random() < 0.5 ? -1 : 1;
    const size = clamp(k.w * 0.36, 28, 40);
    const el = document.createElement('div');
    el.className = 'fx-helper run';
    el.innerHTML = `<div class="hp-in">${helperSvg(this.ctx.charId(), size)}</div>`;
    host.appendChild(el);
    const floor = k.top + k.h - size + 2;
    const h: Helper = {
      el, size, side, phase: 'in', mode: Math.random() < 0.55 ? 'stomp' : 'tug',
      x: side < 0 ? -size - 4 : W + 4, y: floor, floor, vx: 0, vy: 0, rot: 0, vr: 0,
      t0: performance.now(), until: 0, nextHop: 0, hopFrom: null, hopTo: null,
    };
    k.helper = h;
    this.helperPlace(h);
  }

  private helperPlace(h: Helper) {
    h.el.style.left = `${h.x}px`;
    h.el.style.top = `${h.y}px`;
    h.el.style.width = h.el.style.height = `${h.size}px`;
    const face = h.phase === 'out' ? (h.side < 0 ? -1 : 1) : h.side < 0 ? 1 : -1; // 朝着跑的方向
    h.el.style.setProperty('--face', String(face));
    h.el.style.rotate = h.rot ? `${h.rot.toFixed(1)}deg` : '';
  }

  private helperTick(t: number) {
    const h = this.kb.helper;
    if (!h) return;
    const k = this.kb;
    const dt = 1 / 60;
    const name = helperName(this.ctx.charId());
    if (h.phase === 'in') {
      const tx = h.mode === 'tug' ? (h.side < 0 ? k.left - h.size * 0.55 : k.left + k.w - h.size * 0.45) : h.side < 0 ? k.left - h.size * 0.2 : k.left + k.w - h.size * 0.8;
      const dir = Math.sign(tx - h.x);
      h.x += dir * 95 * dt;
      if ((dir > 0 && h.x >= tx) || (dir < 0 && h.x <= tx) || dir === 0) {
        h.x = tx;
        h.phase = 'mess';
        h.until = t + rnd(6000, 9000);
        h.nextHop = t;
        h.el.classList.remove('run');
        h.el.classList.add(h.mode);
        k.hintN++;
        this.ctx.say(k.hintN <= 2 ? `${name}来捣乱了！按空格拍飞它` : pick(['喂！别闹', `${name}又来了…`, '我的键盘！', '按空格！按空格！']), 2600);
      }
    } else if (h.phase === 'mess') {
      if (h.mode === 'stomp') {
        // 在键盘上蹦来蹦去，踩到哪个键哪个键亮
        if (!h.hopTo && t >= h.nextHop) {
          h.hopFrom = { x: h.x, y: h.y, t };
          h.hopTo = { x: k.left + rnd(0.05, 0.75) * k.w, y: k.top - h.size * 0.62 };
        }
        if (h.hopTo && h.hopFrom) {
          const u = clamp((t - h.hopFrom.t) / 360, 0, 1);
          h.x = h.hopFrom.x + (h.hopTo.x - h.hopFrom.x) * u;
          h.y = h.hopFrom.y + (h.hopTo.y - h.hopFrom.y) * u - Math.sin(u * Math.PI) * 16;
          if (u >= 1) {
            h.hopFrom = null; h.hopTo = null; h.nextHop = t + rnd(180, 420);
            const capX = clamp((h.x + h.size / 2 - k.left) / k.w, 0, 0.999);
            this.kbStomp(capX);
          }
        }
      } else {
        // 扯键盘：键盘被一下一下往它那边拽
        const pull = Math.max(0, Math.sin(t / 140)) * 5 * (h.side < 0 ? -1 : 1);
        if (k.el) k.el.style.translate = `${pull.toFixed(1)}px 0`;
        h.rot = (h.side < 0 ? -1 : 1) * (8 + Math.sin(t / 140) * 6);
      }
      if (t > h.until) this.helperLeave();
    } else if (h.phase === 'out') {
      h.x += (h.side < 0 ? -1 : 1) * 120 * dt;
      if (h.y < h.floor) h.y = Math.min(h.floor, h.y + 160 * dt);
      const W = this.host().offsetWidth || 300;
      if (h.x < -h.size - 10 || h.x > W + 10) this.helperRemove();
    } else if (h.phase === 'fly') {
      h.vy += 1300 * dt;
      h.x += h.vx * dt;
      h.y += h.vy * dt;
      h.rot += h.vr * dt;
      const host = this.host();
      if (h.y > host.offsetHeight + 60 || h.x < -120 || h.x > (host.offsetWidth || 300) + 120 || t - h.t0 > 2500) this.helperRemove();
    }
    if (this.kb.helper === h) this.helperPlace(h);
  }

  private kbStomp(x: number) {
    const k = this.kb;
    if (!k.el) return;
    const caps = k.el.querySelectorAll<SVGElement>('[data-k]');
    const near = [...caps].filter((c) => Math.abs(Number(c.dataset.x) - x) < 0.12 && c.dataset.k !== 'Space');
    const c = near.length ? pick(near) : null;
    if (c) {
      c.classList.add('hit');
      setTimeout(() => c.classList.remove('hit'), 160);
    }
    k.el.classList.remove('jolt');
    void k.el.offsetWidth;
    k.el.classList.add('jolt');
    sfx('key', { vol: 0.6 });
  }

  private helperLeave() {
    const h = this.kb.helper;
    if (!h || h.phase === 'fly' || h.phase === 'out') return;
    h.phase = 'out';
    h.rot = 0;
    h.side = (h.x + h.size / 2 < this.kb.left + this.kb.w / 2 ? -1 : 1);
    h.el.classList.remove('stomp', 'tug');
    h.el.classList.add('run');
    if (this.kb.el) this.kb.el.style.translate = '';
  }

  private helperRemove() {
    const h = this.kb.helper;
    if (!h) return;
    h.el.remove();
    this.kb.helper = null;
    if (this.kb.el) this.kb.el.style.translate = '';
  }

  /** 按空格：一巴掌拍飞 */
  private slap() {
    const h = this.kb.helper;
    if (!h) return;
    const k = this.kb;
    const away = h.x + h.size / 2 < k.left + k.w / 2 ? -1 : 1;
    h.phase = 'fly';
    h.t0 = performance.now();
    h.vx = away * rnd(300, 420);
    h.vy = -rnd(460, 560);
    h.vr = away * rnd(700, 1000);
    h.el.classList.remove('stomp', 'tug', 'run');
    h.el.classList.add('flying');
    if (k.el) k.el.style.translate = '';
    // 往小跟班那边猛一甩头 + 「啪！」
    k.shakeV += away * 260;
    const pop = document.createElement('div');
    pop.className = 'fx-pow';
    pop.textContent = '啪！';
    pop.style.left = `${h.x + h.size / 2}px`;
    pop.style.top = `${h.y}px`;
    this.host().appendChild(pop);
    setTimeout(() => pop.remove(), 650);
    sfx('slap');
    if (Math.random() < 0.5) this.ctx.say(pick(['走你～', '拍飞！', '别捣乱啦', '好啦，继续干活']), 1600);
  }

  /* ───────── 2. 飞一会儿 ───────── */

  private fly = {
    mode: 'follow' as 'follow' | 'dive' | 'dodge' | 'peer' | 'fall' | 'land',
    cur: null as null | { x: number; y: number }, curAt: 0, movedAt: 0, spd: 0,
    x: 0, y: 0, w: 0, h: 0, sf: 1, vx: 0, vy: 0, side: 1 as -1 | 1,
    ax: 0, ay: 0, l: 0, r: 0, top: 0, bot: 0,
    endAt: 0, diveAt: 0, diveUntil: 0, dodgeUntil: 0, dodgeCool: 0, tilt: 0, flapAt: 0, emitAt: 0, last: 0,
    wings: null as HTMLElement | null, stop: false,
    trailAt: 0, dropAt: 0, spearAt: 0, caught: false, standUp: false, pounceAt: 0, dotOff: 0, dotOffUntil: 0, rowAt: 0, catchEl: null as HTMLElement | null,
  };
  /** 现在在放哪个角色本领（null = 小黑原来的飞） */
  private sk: SkillDef | null = null;
  private overrideOn = false;
  private setOv(v: PlayView | '') { this.overrideOn = !!v; this.ctx.setViewOverride(v); }

  private async flyStart(d: SkillDef | null = null, ms?: number) {
    this.busyKind = 'fly';
    this.sk = d;
    this.kbHide();
    this.helperRemove();
    const base = this.ctx.baseView();
    if (base !== 'stand') this.setOv('stand');
    await wait(260);
    const f = this.fly;
    const wp = await winPos();
    Object.assign(f, { x: wp.x, y: wp.y, w: wp.w, h: wp.h, sf: wp.sf, vx: 0, vy: 0, mode: 'follow', stop: false, tilt: 0, caught: false, standUp: false, catchEl: null });
    // 角色在窗口里的位置（物理像素）：中心、四边
    const pe = this.pet();
    const pr = pe.getBoundingClientRect();
    f.ax = (pr.left + pr.width / 2) * f.sf;
    f.ay = (pr.top + pr.height * 0.45) * f.sf;
    f.l = pr.left * f.sf; f.r = pr.right * f.sf; f.top = pr.top * f.sf; f.bot = pr.bottom * f.sf;
    const now = performance.now();
    f.endAt = now + (ms ?? (d ? rnd(d.ms[0], d.ms[1]) : rnd(20000, 40000)));
    f.dropAt = now + 1500;
    f.trailAt = now;
    f.spearAt = now + Math.min(1500, (f.endAt - now) * 0.6);
    f.diveAt = now + rnd(4000, 7000);
    f.last = now;
    f.side = f.cur && f.cur.x < f.x + f.ax ? 1 : -1;
    if (d) {
      // 角色本领：代码画的道具（光翼 / 水流 / 云 / 竹蜻蜓 / 火箭 / 泡泡 / 年糕气球 / 浴缸），身体跳一下或换成想事情那行
      if (d.prop) {
        const wEl = document.createElement('div');
        wEl.className = `fx-prop sk-${d.pos} ${d.propCls || ''} grow`;
        wEl.innerHTML = d.prop();
        pe.appendChild(wEl);
        f.wings = wEl;
      } else f.wings = null;
      this.ctx.playRow(d.bodyRow ?? 4, d.bodyRow != null ? Math.max(1200, f.endAt - now) : 800);
      sfx(d.kind === 'spear' ? 'lift' : 'wing');
      this.ctx.say(pick(d.say.start), 2000);
    } else {
    // 长出翅膀
    const wEl = document.createElement('div');
    wEl.className = 'fx-wings grow';
    wEl.innerHTML = wingSvg(wingColor(this.ctx.charId()), 'l') + wingSvg(wingColor(this.ctx.charId()), 'r');
    pe.appendChild(wEl);
    f.wings = wEl;
    sfx('wing');
    this.ctx.say(pick(['起飞！', '我会飞啦～', '追上你的鼠标！']), 2000);
    }
    void this.flyLoop();
  }

  private async flyLoop() {
    const f = this.fly;
    while (!f.stop) {
      const t = performance.now();
      const dt = Math.min(0.05, (t - f.last) / 1000);
      f.last = t;
      this.flyStep(t, dt);
      const nx = Math.round(f.x), ny = Math.round(f.y);
      await setWinPos(nx, ny).catch(() => {});
      await wait(16);
    }
  }

  private flyStep(t: number, dt: number) {
    const f = this.fly;
    const sf = f.sf;
    const mons = this.ctx.mons();
    const pcx = f.x + f.ax, pcy = f.y + f.ay;
    const m = monAt(mons, pcx, pcy) || (f.cur && monAt(mons, f.cur.x, f.cur.y)) || mons[0];
    const floorY = m ? m.wy + m.wh - f.h - 10 * sf : f.y;
    if (f.mode === 'fall') {
      f.vy += 2600 * sf * dt;
      f.vx *= 0.96;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      if (f.caught) f.vy = Math.min(f.vy, 320 * sf);
      if (this.sk?.spinFall && !f.caught) f.tilt += 620 * dt;
      else { f.tilt += (f.vx > 0 ? 1 : -1) * 260 * dt * 0.2; f.tilt = clamp(f.tilt, -35, 35); }
      if (f.y >= floorY) { f.y = floorY; this.flyEnd(true); }
      return;
    }
    if (f.mode === 'land') {
      f.vx *= 0.9;
      f.x += f.vx * dt;
      f.y = Math.min(floorY, f.y + (this.sk?.kind === 'spear' ? 1300 : 300) * sf * dt);
      f.tilt = Math.sin(t / 260) * 6;
      this.flap(0.5, t);
      if (f.y >= floorY - 0.5) this.flyEnd(false);
      return;
    }
    const d = this.sk;
    if (d && d.kind === 'spear' && t > f.spearAt) { f.mode = 'land'; return; }
    if (t > f.endAt) {
      if (d?.end === 'fall') { this.breakWings(true); return; }
      f.mode = 'land';
      this.ctx.say(d ? pick(d.say.end) : pick(['飞累了，下去歇会儿', '降落～']), 1800);
      return;
    }
    // 小翅膀：随时可能扑腾不动掉下来
    if (d?.dropP && t > f.dropAt) { f.dropAt = t + 1000; if (Math.random() < d.dropP) { this.breakWings(); return; } }
    if (d?.trail && t - f.trailAt > d.trail.every) { f.trailAt = t; this.trail(d); }
    const cur = f.cur || { x: pcx, y: pcy };
    const dist = Math.hypot(cur.x - pcx, cur.y - pcy) / sf;
    const still = t - f.movedAt > 750;
    // 鼠标在眼前快速一晃：躲开
    if (f.mode !== 'dodge' && f.spd > 1400 && dist < 210 && t > f.dodgeCool) {
      f.mode = 'dodge';
      let dx = pcx - cur.x, dy = pcy - cur.y;
      const n = Math.hypot(dx, dy) || 1;
      dx /= n; dy /= n;
      const a = (Math.random() < 0.5 ? 1 : -1) * 0.9;
      const rx = dx * Math.cos(a) - dy * Math.sin(a), ry = dx * Math.sin(a) + dy * Math.cos(a);
      f.vx = rx * 1300 * sf;
      f.vy = ry * 1300 * sf - 200 * sf;
      f.dodgeUntil = t + 450;
      f.dodgeCool = t + 1300;
      sfx('wing');
    }
    let tx = pcx, ty = pcy, vmax = 850;
    if (f.mode === 'dodge') {
      if (t > f.dodgeUntil) f.mode = 'follow';
      f.vx *= 0.93; f.vy *= 0.93;
    } else {
      if (still) f.mode = 'peer';
      else if (f.mode === 'peer') f.mode = 'follow';
      if (f.mode === 'follow' && t > f.diveAt && f.spd > 40) { f.mode = 'dive'; f.diveUntil = t + 750; }
      if (f.mode === 'dive' && t > f.diveUntil) {
        f.mode = 'follow';
        f.side = f.side === 1 ? -1 : 1; // 从鼠标底下俯冲过去，到另一边
        f.diveAt = t + rnd(4500, 8500);
      }
      if (f.mode === 'peer') { tx = cur.x + f.side * 92 * sf; ty = cur.y + 6 * sf; vmax = 260; }
      else if (f.mode === 'dive') { tx = cur.x - f.side * 30 * sf; ty = cur.y + 150 * sf; vmax = 1500; }
      else { tx = cur.x + f.side * 150 * sf; ty = cur.y - 110 * sf; vmax = 850; }
      if (d?.kind === 'spear') { tx = cur.x + f.side * 60 * sf; ty = cur.y - 60 * sf; vmax = 1500; }
      if (d?.speed) vmax *= d.speed;
      if (d?.ceil && m) ty = Math.max(ty, floorY + f.ay - d.ceil * sf);
      let dvx = (tx - pcx) * 3.2, dvy = (ty - pcy) * 3.2;
      const dl = Math.hypot(dvx, dvy), cap = vmax * sf;
      if (dl > cap) { dvx *= cap / dl; dvy *= cap / dl; }
      const kk = Math.min(1, dt * (f.mode === 'dive' ? 6 : 4.2));
      f.vx += (dvx - f.vx) * kk;
      f.vy += (dvy - f.vy) * kk;
    }
    let nx = f.x + f.vx * dt, ny = f.y + f.vy * dt;
    // 别飞出屏幕：角色中心要落在某块屏里；落到屏外就按原来那块屏夹回来
    if (m && !monAt(mons, nx + f.ax, ny + f.ay)) {
      nx = clamp(nx, m.x - f.l, m.x + m.w - f.r);
      ny = clamp(ny, m.y - f.top, m.wy + m.wh - f.bot);
      if (nx !== f.x + f.vx * dt) f.vx *= -0.3;
      if (ny !== f.y + f.vy * dt) f.vy *= -0.3;
    }
    if (m) ny = Math.min(ny, floorY);
    if (d?.ceil && m) ny = Math.max(ny, floorY - d.ceil * sf * 1.3);
    f.x = nx; f.y = ny;
    // 身体朝飞的方向倾；凑近看时往鼠标那边歪头
    const want = f.mode === 'peer' ? -f.side * 14 + Math.sin(t / 520) * 3 : clamp((f.vx / sf / 900) * 22, -24, 24);
    f.tilt += (want - f.tilt) * Math.min(1, dt * 6);
    const speed = Math.hypot(f.vx, f.vy) / sf;
    this.flap(f.mode === 'dive' || f.mode === 'dodge' || f.vy < -200 * sf ? 0.2 : f.mode === 'peer' ? 0.42 : speed > 300 ? 0.28 : 0.36, t);
    if (t - f.emitAt > 200) {
      f.emitAt = t;
      // 给地上的小跟班用（xh-a 那边）：桌宠现在飞在哪（物理像素，角色中心）
      void emit('pet-fly', { on: true, x: Math.round(f.x + f.ax), y: Math.round(f.y + f.ay), mode: f.mode });
    }
  }

  private flap(period: number, t: number) {
    const f = this.fly;
    if (!f.wings) return;
    f.wings.style.setProperty('--flap', `${period}s`);
    if (t - f.flapAt > period * 1000 * 2) {
      f.flapAt = t;
      sfx('wing', { vol: period < 0.3 ? 0.9 : 0.55 });
    }
  }

  private breakWings(natural = false) {
    const f = this.fly;
    const d = this.sk;
    if (d?.hit === 'stand') {
      // 万敌：被拍倒立刻站起
      f.mode = 'fall'; f.vy = 0; f.vx *= 0.3; f.standUp = true;
      sfx('slap');
      this.ctx.say(pick(d.say.hit), 1600);
      return;
    }
    if (d) return this.skillBreak(d, natural);
    f.mode = 'fall';
    f.vy = Math.min(f.vy, 0) * 0.3;
    f.vx *= 0.3;
    const wEl = f.wings;
    f.wings = null;
    if (wEl) {
      const host = this.host();
      const hr = host.getBoundingClientRect();
      const k = hr.width / (host.offsetWidth || 300) || 1;
      const color = wingColor(this.ctx.charId());
      // 碎片：从两只翅膀的位置迸开，往下掉
      wEl.querySelectorAll('svg').forEach((sv) => {
        const r = sv.getBoundingClientRect();
        for (let i = 0; i < 11; i++) {
          const s = document.createElement('i');
          s.className = 'fx-shard';
          s.style.background = color;
          s.style.left = `${(r.left - hr.left) / k + rnd(0.1, 0.9) * (r.width / k)}px`;
          s.style.top = `${(r.top - hr.top) / k + rnd(0.1, 0.8) * (r.height / k)}px`;
          s.style.setProperty('--dx', `${rnd(-90, 90).toFixed(0)}px`);
          s.style.setProperty('--dy', `${rnd(120, 260).toFixed(0)}px`);
          s.style.setProperty('--r', `${rnd(-540, 540).toFixed(0)}deg`);
          s.style.setProperty('--d', `${rnd(0.7, 1.2).toFixed(2)}s`);
          s.style.width = `${rnd(5, 11).toFixed(0)}px`;
          s.style.height = `${rnd(4, 8).toFixed(0)}px`;
          host.appendChild(s);
          setTimeout(() => s.remove(), 1300);
        }
      });
      wEl.remove();
    }
    sfx('break');
    this.ctx.say(pick(['啊！翅膀！', '哎呀——', '呜哇掉下去了']), 1600);
  }

  private flyEnd(hard: boolean) {
    const f = this.fly;
    f.stop = true;
    const pe = this.pet();
    const d = this.sk;
    if (d) return this.skillEnd(d, hard);
    if (f.wings) {
      const w = f.wings;
      f.wings = null;
      w.classList.add('fold');
      setTimeout(() => w.remove(), 400);
    }
    f.tilt = 0;
    pe.classList.remove('fx-land', 'fx-land-soft');
    void pe.offsetWidth;
    pe.classList.add(hard ? 'fx-land' : 'fx-land-soft');
    setTimeout(() => pe.classList.remove('fx-land', 'fx-land-soft'), 700);
    sfx('drop', { vol: hard ? 1 : 0.4 });
    if (hard) this.ctx.say(pick(['好疼…', '呜，翅膀没了', '摔了个屁股墩']), 2200);
    void emit('pet-fly', { on: false });
    setTimeout(() => {
      this.busyKind = '';
      this.setOv('');
      this.ctx.landed();
    }, 120);
  }

  /* ───────── 2b. 各角色专属本领（src/fun/skills.ts） ───────── */

  /** 宿主坐标里的一点：道具附近 */
  private propPoint(d: SkillDef) {
    const b = this.petBox();
    const y = d.pos === 'feet' || d.pos === 'tub' ? b.bottom - b.h * 0.08 : d.pos === 'head' ? b.top + b.h * 0.05 : d.pos === 'above' ? b.top - b.h * 0.1 : b.top + b.h * 0.5;
    const x = d.pos === 'back' ? b.cx + rnd(-0.3, 0.3) * b.w : b.cx + rnd(-0.4, 0.4) * b.w;
    return { x, y, b };
  }

  private trail(d: SkillDef) {
    if (!d.trail) return;
    const { x, y } = this.propPoint(d);
    const s = document.createElement('i');
    s.className = `sk-tr ${d.trail.cls}`;
    s.style.left = `${x.toFixed(0)}px`;
    s.style.top = `${y.toFixed(0)}px`;
    s.style.setProperty('--c', d.trail.color);
    s.style.setProperty('--dx', `${rnd(-40, 40).toFixed(0)}px`);
    s.style.setProperty('--dy', `${(d.trail.cls === 'sk-bub' || d.trail.cls === 'sk-ember' ? -rnd(30, 70) : rnd(30, 80)).toFixed(0)}px`);
    this.host().appendChild(s);
    setTimeout(() => s.remove(), 1000);
  }

  /** 本领被打断（点一下）或时间到、道具没了：碎片 / 溅水 / 泡泡破，然后掉下去 */
  private skillBreak(d: SkillDef, natural: boolean) {
    const f = this.fly;
    f.mode = 'fall';
    f.vy = Math.min(f.vy, 0) * 0.3;
    f.vx *= 0.3;
    const wEl = f.wings;
    f.wings = null;
    const host = this.host();
    if (wEl) {
      const hr = host.getBoundingClientRect();
      const k = hr.width / (host.offsetWidth || 300) || 1;
      const r = wEl.getBoundingClientRect();
      const n = d.hit === 'pop' ? 10 : 18;
      for (let i = 0; i < n; i++) {
        const s = document.createElement('i');
        s.className = `fx-shard sk-${d.hit}`;
        s.style.background = d.color;
        s.style.left = `${(r.left - hr.left) / k + rnd(0.1, 0.9) * (r.width / k)}px`;
        s.style.top = `${(r.top - hr.top) / k + rnd(0.1, 0.8) * (r.height / k)}px`;
        s.style.setProperty('--dx', `${rnd(-100, 100).toFixed(0)}px`);
        s.style.setProperty('--dy', `${(d.hit === 'splash' ? rnd(-60, 200) : rnd(100, 240)).toFixed(0)}px`);
        s.style.setProperty('--r', `${rnd(-540, 540).toFixed(0)}deg`);
        s.style.setProperty('--d', `${rnd(0.6, 1.1).toFixed(2)}s`);
        const sz = rnd(5, 11);
        s.style.width = `${sz.toFixed(0)}px`;
        s.style.height = `${(d.hit === 'shatter' ? sz * 0.7 : sz).toFixed(0)}px`;
        host.appendChild(s);
        setTimeout(() => s.remove(), 1300);
      }
      if (d.hit === 'pop') {
        const ring = document.createElement('i');
        ring.className = 'sk-ring';
        Object.assign(ring.style, { left: `${(r.left - hr.left + r.width / 2) / k}px`, top: `${(r.top - hr.top + r.height / 2) / k}px`, width: `${r.width / k}px`, height: `${r.width / k}px` });
        host.appendChild(ring);
        setTimeout(() => ring.remove(), 500);
      }
      wEl.remove();
    }
    sfx(d.hit === 'splash' ? 'drop' : d.hit === 'pop' ? 'pop' : 'break');
    this.ctx.say(pick(natural ? d.say.end : d.say.hit), 1600);
    // 蜜果羹：比格椰在场就跑来扶
    if (this.ctx.charId() === 'mgg' && buddiesNow().some((p) => p.char === 'byeye')) {
      f.caught = true;
      const c = chimeraOf('byeye');
      if (c) {
        const b = this.petBox();
        const el = document.createElement('div');
        el.className = 'sk-catch';
        el.innerHTML = `<img src="${c.url}" alt="">`;
        const w = clamp(b.w * 0.7, 50, 120);
        Object.assign(el.style, { width: `${w}px`, left: `${b.cx - w / 2}px`, top: `${b.bottom - w * 0.55}px` });
        host.appendChild(el);
        f.catchEl = el;
      }
    }
  }

  /** 落地：按角色收尾（沮丧一下 / 立刻站起 / GAME OVER / 合书骂一句 / 矛从天而降钉在旁边再拔出来） */
  private skillEnd(d: SkillDef, hard: boolean) {
    const f = this.fly;
    const pe = this.pet();
    const host = this.host();
    if (f.wings) { const w = f.wings; f.wings = null; w.classList.add('fold'); setTimeout(() => w.remove(), 400); }
    f.tilt = 0;
    const soft = !hard || f.caught;
    pe.classList.remove('fx-land', 'fx-land-soft');
    void pe.offsetWidth;
    pe.classList.add(soft ? 'fx-land-soft' : 'fx-land');
    setTimeout(() => pe.classList.remove('fx-land', 'fx-land-soft'), 700);
    sfx('drop', { vol: soft ? 0.4 : 1 });
    let hold = 120;
    if (f.caught) {
      this.ctx.say('嗷呜！（比格椰扶住了蜜果羹）', 2200);
      const el = f.catchEl;
      f.catchEl = null;
      setTimeout(() => { el?.classList.add('bye'); setTimeout(() => el?.remove(), 400); }, 1400);
    } else if (f.standUp) {
      this.ctx.playRow(4, 700);
      this.ctx.say(pick(d.say.hurt), 1600);
    } else if (hard) {
      this.ctx.playRow(5, 1600);
      this.ctx.say(pick(d.say.hurt), 2200);
    }
    if (d.kind === 'spear' && !f.standUp) {
      // 天谴之矛：从高处掷下，钉在鼠标那一侧的地上，地面震裂，落地后拔矛
      const b = this.petBox();
      const side = f.cur && f.cur.x < f.x + f.ax ? -1 : 1;
      const x = clamp(b.cx + side * b.w * 0.55, 14, (host.offsetWidth || 300) - 14);
      const sp = document.createElement('div');
      sp.className = 'sk-spear';
      sp.innerHTML = SPEAR_SVG;
      const h = clamp(b.h * 0.75, 70, 170);
      Object.assign(sp.style, { left: `${x}px`, top: `${b.bottom - h + 8}px`, height: `${h}px`, width: `${h / 6}px` });
      host.appendChild(sp);
      const cr = document.createElement('div');
      cr.className = 'sk-crack';
      cr.innerHTML = '<svg viewBox="0 0 100 20"><path d="M50 2 L40 10 L28 8 L18 16 M50 2 L60 11 L74 9 L86 17 M50 2 L50 18" stroke="#5a1a10" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>';
      Object.assign(cr.style, { left: `${x - b.w * 0.35}px`, top: `${b.bottom - 6}px`, width: `${b.w * 0.7}px` });
      setTimeout(() => { host.appendChild(cr); sfx('slap'); pe.classList.add('fx-land'); this.ctx.say(pick(d.say.end), 1800); }, 260);
      setTimeout(() => { sp.classList.add('pull'); cr.classList.add('bye'); }, 1500);
      setTimeout(() => { sp.remove(); cr.remove(); pe.classList.remove('fx-land'); }, 2100);
      hold = 2150;
    }
    if (d.after === 'gameover' && hard) {
      const g = document.createElement('div');
      g.className = 'sk-gameover';
      g.textContent = 'GAME OVER';
      const b = this.petBox();
      Object.assign(g.style, { left: `${b.cx}px`, top: `${b.top + b.h * 0.3}px` });
      host.appendChild(g);
      setTimeout(() => g.remove(), 1800);
    }
    void emit('pet-fly', { on: false });
    setTimeout(() => {
      this.busyKind = '';
      this.sk = null;
      f.caught = false; f.standUp = false;
      this.setOv('');
      this.ctx.landed();
    }, hold);
  }

  /* ───────── 2c. 猫：追小红点（四脚在地上跑，不飞、不长翅膀） ───────── */

  private dotEl: HTMLElement | null = null;

  private async chaseStart(d: SkillDef, ms?: number) {
    this.busyKind = 'fly';
    this.sk = d;
    this.kbHide();
    this.helperRemove();
    if (this.ctx.baseView() !== 'stand') this.setOv('stand');
    await wait(260);
    const f = this.fly;
    const wp = await winPos();
    Object.assign(f, { x: wp.x, y: wp.y, w: wp.w, h: wp.h, sf: wp.sf, vx: 0, vy: 0, mode: 'follow', stop: false, tilt: 0, wings: null });
    const pr = this.pet().getBoundingClientRect();
    f.ax = (pr.left + pr.width / 2) * f.sf;
    f.ay = (pr.top + pr.height * 0.45) * f.sf;
    const now = performance.now();
    f.endAt = now + (ms ?? rnd(d.ms[0], d.ms[1]));
    f.pounceAt = now + 1200;
    f.last = now;
    f.rowAt = 0;
    const dot = document.createElement('i');
    dot.className = 'sk-dot';
    this.host().appendChild(dot);
    this.dotEl = dot;
    this.ctx.say(pick(d.say.start), 1800);
    while (!f.stop) {
      const t = performance.now();
      const dt = Math.min(0.05, (t - f.last) / 1000);
      f.last = t;
      this.chaseStep(t, dt);
      if (f.stop) break;
      await setWinPos(Math.round(f.x), Math.round(f.y)).catch(() => {});
      await wait(16);
    }
  }

  private chaseStep(t: number, dt: number) {
    const f = this.fly;
    const sf = f.sf;
    const mons = this.ctx.mons();
    const pcx = f.x + f.ax;
    const m = monAt(mons, pcx, f.y + f.ay) || mons[0];
    const floorY = m ? m.wy + m.wh - f.h - 10 * sf : f.y;
    if (t > f.endAt) return this.chaseEnd(false);
    // 不在地上就先掉下去（四脚落地）
    if (f.y < floorY) { f.vy += 2400 * sf * dt; f.y = Math.min(floorY, f.y + f.vy * dt); } else { f.vy = 0; f.y = floorY; }
    const cur = f.cur || { x: pcx + 200 * sf, y: 0 };
    const dx = cur.x - pcx;
    let want = 0;
    if (Math.abs(dx) > 80 * sf && !this.move) {
      want = Math.sign(dx) * Math.min(560, Math.abs(dx) * 2.4) * sf;
      if (t - f.rowAt > 280) { f.rowAt = t; this.ctx.playRow(dx > 0 ? 1 : 2, 320); }
    } else if (t > f.pounceAt) {
      // 蹲一下扑过去 —— 扑空（小红点溜到另一边）
      f.pounceAt = t + rnd(1500, 2300);
      this.move = { kind: 'hop', t0: t, ms: 650 };
      this.ctx.playRow(4, 650);
      f.dotOff = (dx >= 0 ? 1 : -1) * rnd(50, 80);
      f.dotOffUntil = t + 700;
      sfx('boing', { vol: 0.5 });
      if (Math.random() < 0.4) this.ctx.say(pick(['喵！', '扑！', '又跑了？！']), 1200);
    }
    f.vx += (want - f.vx) * Math.min(1, dt * 6);
    let nx = f.x + f.vx * dt;
    if (m) nx = clamp(nx, m.x - f.ax + 20 * sf, m.x + m.w - f.ax - 20 * sf);
    f.x = nx;
    // 小红点：鼠标在窗口里的横坐标，贴在地上
    const dot = this.dotEl;
    if (dot) {
      const host = this.host();
      const hr = host.getBoundingClientRect();
      const k = hr.width / (host.offsetWidth || 300) || 1;
      const b = this.petBox();
      const off = t < f.dotOffUntil ? f.dotOff : 0;
      const lx = clamp(((cur.x - f.x) / sf) / k + off, 8, (host.offsetWidth || 300) - 8);
      dot.style.left = `${lx.toFixed(0)}px`;
      dot.style.top = `${(b.bottom - 4).toFixed(0)}px`;
    }
  }

  private chaseEnd(byClick: boolean) {
    const f = this.fly;
    if (f.stop) return;
    f.stop = true;
    const d = this.sk;
    this.dotEl?.remove();
    this.dotEl = null;
    const line = d ? pick(byClick ? d.say.hurt : d.say.end) : '';
    if (line) this.ctx.say(line, 2000);
    if (line.includes('翻身')) this.move = { kind: 'spin', t0: performance.now(), ms: 900 };
    setTimeout(() => {
      this.busyKind = '';
      this.sk = null;
      this.setOv('');
      this.ctx.landed();
    }, 300);
  }

  /* ───────── 3. 唱歌 ───────── */

  private async sing() {
    this.busyKind = 'sing';
    this.kbHide();
    const base = this.ctx.baseView();
    if (base === 'desk' || base === 'kbd') this.setOv('stand');
    await wait(220);
    const host = this.host();
    const box = this.petBox();
    const mic = document.createElement('div');
    mic.className = 'fx-mic';
    mic.innerHTML = MIC_SVG;
    const mw = clamp(box.w * 0.16, 16, 26);
    Object.assign(mic.style, { width: `${mw}px`, height: `${mw * 2.1}px`, left: `${box.cx + box.w * 0.1}px`, top: `${box.top + box.h * 0.5}px` });
    host.appendChild(mic);
    const len = sfx('sing') || 3.4;
    this.ctx.say(pick(SONGS), Math.round(len * 1000) + 600);
    const noteTimer = setInterval(() => {
      const n = document.createElement('span');
      n.className = 'fx-note';
      n.textContent = pick(['♪', '♫', '♩', '♬']);
      n.style.left = `${box.cx + box.w * 0.1 + mw * 0.3}px`;
      n.style.top = `${box.top + box.h * 0.46}px`;
      n.style.setProperty('--dx', `${rnd(-50, 50).toFixed(0)}px`);
      n.style.setProperty('--r', `${rnd(-30, 30).toFixed(0)}deg`);
      host.appendChild(n);
      setTimeout(() => n.remove(), 1700);
    }, 360);
    await wait(Math.max(3200, len * 1000 + 300));
    clearInterval(noteTimer);
    mic.classList.add('bye');
    setTimeout(() => mic.remove(), 300);
    this.busyKind = '';
    this.setOv('');
  }

  /* ───────── 4. 钻洞 ───────── */

  private holeAnims: Animation[] = [];
  private holeEl: HTMLElement | null = null;
  private holeArmed = false;

  private holeMake() {
    const box = this.petBox();
    const host = this.host();
    if (!this.holeEl) {
      this.holeEl = document.createElement('div');
      this.holeEl.className = 'fx-hole';
    }
    const hw = clamp(box.w * 0.95, 70, 200);
    Object.assign(this.holeEl.style, { width: `${hw}px`, height: `${hw * 0.26}px`, left: `${box.cx - hw / 2}px`, top: `${box.bottom - hw * 0.13}px` });
    if (!this.holeEl.isConnected) host.appendChild(this.holeEl);
    return { box, hole: this.holeEl };
  }

  private holeReset() {
    this.holeAnims.forEach((a) => a.cancel());
    this.holeAnims = [];
    this.holeEl?.remove();
    const pe = this.pet();
    pe.style.clipPath = '';
    if (this.busyKind === 'hole') this.busyKind = '';
  }

  /** 钻进洞里（之后角色保持藏着，直到 holeIn 或 holeReset） */
  async holeOut() {
    if (this.busyKind && this.busyKind !== 'hole') return;
    this.busyKind = 'hole';
    this.kbHide();
    this.holeAnims.forEach((a) => a.cancel());
    const { box, hole } = this.holeMake();
    const pe = this.pet();
    const d = box.h + 12;
    const a1 = hole.animate([{ transform: 'scale(0.05)', opacity: 0.4 }, { transform: 'scale(1)', opacity: 1 }], { duration: 150, easing: 'ease-out', fill: 'forwards' });
    this.holeAnims = [a1];
    await a1.finished.catch(() => {});
    sfx('hole');
    const a2 = pe.animate(
      [{ translate: '0px 0px', clipPath: 'inset(-60% -60% 0px -60%)' }, { translate: '0px -8px', clipPath: 'inset(-60% -60% -8px -60%)', offset: 0.25 }, { translate: `0px ${d}px`, clipPath: `inset(-60% -60% ${d}px -60%)` }],
      { duration: 280, easing: 'ease-in', fill: 'forwards' },
    );
    this.holeAnims.push(a2);
    await a2.finished.catch(() => {});
    const a3 = hole.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(0.05)', opacity: 0 }], { duration: 140, easing: 'ease-in', fill: 'forwards' });
    this.holeAnims.push(a3);
    await a3.finished.catch(() => {});
  }

  /** 从洞里冒出来 */
  async holeIn() {
    if (this.busyKind && this.busyKind !== 'hole') return;
    this.busyKind = 'hole';
    this.holeAnims.forEach((a) => a.cancel());
    const { box, hole } = this.holeMake();
    const pe = this.pet();
    const d = box.h + 12;
    const sunk = pe.animate([{ translate: `0px ${d}px`, clipPath: `inset(-60% -60% ${d}px -60%)` }, { translate: `0px ${d}px`, clipPath: `inset(-60% -60% ${d}px -60%)` }], { duration: 1, fill: 'forwards' });
    this.holeAnims = [sunk];
    const a1 = hole.animate([{ transform: 'scale(0.05)', opacity: 0.4 }, { transform: 'scale(1)', opacity: 1 }], { duration: 150, easing: 'ease-out', fill: 'forwards' });
    this.holeAnims.push(a1);
    await a1.finished.catch(() => {});
    sfx('pop');
    const a2 = pe.animate(
      [{ translate: `0px ${d}px`, clipPath: `inset(-60% -60% ${d}px -60%)` }, { translate: '0px -16px', clipPath: 'inset(-60% -60% -16px -60%)', offset: 0.7 }, { translate: '0px 0px', clipPath: 'inset(-60% -60% 0px -60%)' }],
      { duration: 340, easing: 'cubic-bezier(.2,.9,.3,1.2)', fill: 'forwards' },
    );
    sunk.cancel();
    this.holeAnims = [a1, a2];
    await a2.finished.catch(() => {});
    const a3 = hole.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(0.05)', opacity: 0 }], { duration: 160, easing: 'ease-in', fill: 'forwards' });
    this.holeAnims.push(a3);
    await a3.finished.catch(() => {});
    this.holeReset();
  }
}

interface Helper {
  el: HTMLElement;
  size: number;
  side: -1 | 1;
  phase: 'in' | 'mess' | 'out' | 'fly';
  mode: 'stomp' | 'tug';
  x: number; y: number; floor: number;
  vx: number; vy: number; rot: number; vr: number;
  t0: number; until: number; nextHop: number;
  hopFrom: null | { x: number; y: number; t: number };
  hopTo: null | { x: number; y: number };
}

function wait(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}

const SONGS = ['♪ 今天也要好好打工～', '♪ 啦啦啦，番茄熟了一颗～', '♪ 摸鱼不如一起加油～', '♪ 敲键盘的你最好看～', '♪ 下课铃响啦啦啦～'];

const MIC_SVG = `<svg viewBox="0 0 20 42" xmlns="http://www.w3.org/2000/svg"><defs><radialGradient id="fxmg" cx=".35" cy=".35" r=".7"><stop offset="0" stop-color="#f4f4f4"/><stop offset=".6" stop-color="#9a9aa4"/><stop offset="1" stop-color="#55555e"/></radialGradient></defs>
<rect x="7" y="15" width="6" height="25" rx="2.6" fill="#2d2d33"/><rect x="7.6" y="17" width="1.4" height="20" rx=".7" fill="#5c5c66"/><rect x="6" y="14" width="8" height="3.5" rx="1.2" fill="#c9a24a"/>
<circle cx="10" cy="8.5" r="7.5" fill="url(#fxmg)" stroke="#45454d" stroke-width=".8"/><path d="M4 7.5 h12 M3.5 10 h13 M5 5 h10 M5 12.5 h10 M7 2.6 v11.8 M10 1.2 v14.6 M13 2.6 v11.8" stroke="#5a5a63" stroke-width=".45" opacity=".7"/></svg>`;
