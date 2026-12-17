/**
 * 玩法（照小黑桌宠 1.0.45 的玩法思路，她 2026-12-02；图全是现有正面图 + CSS 变形 + 代码画的小跟班）：
 *  1. 手模式：中键点宠物开/关（光标变小手）。点一下 = 摸头；按住往下压 = Q 弹压扁，压久了挤出一个小跟班；
 *     左右推 = 不倒翁摇晃；往上提 = 拎起来换地方（交给原来的拖动）。
 *  2. 上窗与摔哭（src/perch.ts）：跳上新窗口趴着，窗口没了就掉下来哭，小跟班跑过来安慰。
 *  3. 睡着后点他才醒：开了以后打字不吵醒，点一下伸懒腰醒来。
 *  4. 小跟班：闲着才出来 / 常驻 N 只；双击某一只 = 单独送它回家。
 *  5. 更新后头顶气泡「我更新到 x 啦，点我看看更新了什么」。
 * pet.ts 只在几个地方调这里：initPlay / playRow / playHitEls / sleepGate / playClick。
 */
import './play.css';
import { helperKind, helperName, helperSvg } from './helpers';
import { pickHand, type HandTrigger } from './handlines';
import { playCfg, type PlayCfg } from './playcfg';
import { cancelPerch, perchActive, startPerch } from './perch';
import { getStore, mutate } from './store';
import { IS_TAURI, QS } from './platform';
import { BUILD, latestVersion } from './update';
import { GIFT } from './personal';
import { esc } from './util';

export interface PlayCtx {
  root: HTMLElement;
  say(text: string, ms?: number): void;
  /** 往上提：交给原来的拖动（拎起来那几帧） */
  lift(): void;
  charId(): string;
  view(): 'desk' | 'stand' | 'kbd' | 'free';
  /** 菜单开着、正在拖、胶囊等：这时不上窗 */
  busy(): boolean;
  /** 贴边探头 / 缩成胶囊：小跟班先藏起来 */
  hidden(): boolean;
  /** 她正在拖桌宠 */
  dragging(): boolean;
  petState(): string;
  render(): void;
}

let ctx: PlayCtx;
/** 按角色抽一句手模式台词（src/handlines.ts，她 2026-12-17） */
const line = (t: HandTrigger) => pickHand(ctx.charId(), t, helperName(ctx.charId()));
let pet: HTMLElement;
let anim: HTMLElement;
let layer: HTMLElement;
const cfg = (): PlayCfg => playCfg(getStore().settings);
const now = () => Date.now();

/* ───────── 全套图的行（codex.ts ROW）：跳 4、沮丧 5、挥手 3 ───────── */
let rowOv: { row: number; until: number } | null = null;
/** 玩法要临时换的行（站立/自由用全套图的角色）；没有就 null */
export function playRow(): number | null {
  if (rowOv && now() < rowOv.until) return rowOv.row;
  rowOv = null;
  return null;
}
function setRow(row: number, ms: number) {
  rowOv = { row, until: now() + ms };
}

/* ───────── Q 弹：.anim 的 scale / rotate（和 CSS 动画的 transform 叠加，不冲突） ───────── */
const sp = { sq: 0, vsq: 0, rot: 0, vrot: 0, tsq: 0, trot: 0, held: false };
let springOn = false;
function kick() {
  if (springOn) return;
  springOn = true;
  let t = performance.now();
  const step = () => {
    const n = performance.now();
    const dt = Math.min(0.033, (n - t) / 1000);
    t = n;
    if (sp.held) {
      sp.sq += (sp.tsq - sp.sq) * 0.35;
      sp.rot += (sp.trot - sp.rot) * 0.3;
      sp.vsq = 0;
      sp.vrot = 0;
    } else {
      // 压扁回弹快、来回几下；不倒翁慢、晃得久
      sp.vsq += (-260 * sp.sq - 11 * sp.vsq) * dt;
      sp.sq += sp.vsq * dt;
      sp.vrot += (-55 * sp.rot - 2.4 * sp.vrot) * dt;
      sp.rot += sp.vrot * dt;
    }
    const still = !sp.held && Math.abs(sp.sq) < 0.002 && Math.abs(sp.vsq) < 0.02 && Math.abs(sp.rot) < 0.15 && Math.abs(sp.vrot) < 0.3;
    if (still) {
      sp.sq = sp.vsq = sp.rot = sp.vrot = 0;
      for (const el of [anim, ctx.root.querySelector<HTMLElement>('#sideDesk')]) if (el) { el.style.scale = ''; el.style.rotate = ''; el.style.translate = ''; }
      springOn = false;
      return;
    }
    const sq = Math.max(-0.25, Math.min(0.48, sp.sq));
    for (const el of springEls()) {
      el.style.scale = `${(1 + sq * 0.6).toFixed(4)} ${(1 - sq).toFixed(4)}`;
      el.style.rotate = `${sp.rot.toFixed(2)}deg`;
      // 歪头：晃的时候上半身比脚多偏一点（不倒翁）
      el.style.translate = `${(sp.rot * 0.35).toFixed(2)}px 0`;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
/** 跟着弹的元素：身体那层；陪伴场景（侧身工位）显示时连那张图一起 */
function springEls(): HTMLElement[] {
  const side = ctx.root.querySelector<HTMLElement>('#sideDesk');
  return side && !side.hidden ? [anim, side] : [anim];
}
function impulse(dsq: number, drot = 0) {
  sp.vsq += dsq;
  sp.vrot += drot;
  kick();
}

/* ───────── 小手光标 ───────── */
const HAND = (grab: boolean) => {
  const svg = grab
    ? `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M8 14c0-2 3-2 3 0v-2c0-2 3-2 3 0v-1c0-2 3-2 3 0v1c0-2 3-2 3 0v6c1-2 4-1 3 1l-3 6c-1 2-3 4-6 4h-2c-3 0-5-2-5-5z" fill="#fff" stroke="#3b2a22" stroke-width="1.6" stroke-linejoin="round"/></svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M9 16V7c0-2 3-2 3 0v7V5c0-2 3-2 3 0v9V6c0-2 3-2 3 0v8V8c0-2 3-2 3 0v11c1-2 4-2 4 0l-3 6c-1 3-3 5-7 5h-1c-4 0-6-3-6-6l-2-4c-1-2 2-3 3-1z" fill="#fff" stroke="#3b2a22" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}") 14 6, ${grab ? 'grabbing' : 'pointer'}`;
};

/* ───────── 手模式 ───────── */
let handOn = false;
let handAt = 0;
let handTold = false;
function setHand(on: boolean) {
  handOn = on;
  handAt = now();
  pet.classList.toggle('hand-on', on);
  pet.style.cursor = on ? HAND(false) : '';
  if (on && !handTold) {
    handTold = true;
    ctx.say('手模式：点一下摸摸头，往下按会弹，左右推会晃，往上提能拎走。再按一下中键收起来', 6000);
  } else ctx.say(on ? '小手来啦' : '小手收起来啦', 1600);
}

/** 手模式开着没（底栏 ✋ 高亮用） */
export function handActive(): boolean {
  return handOn;
}
/** 底栏 ✋：和中键点宠物一样开/关；设置里关了手模式就提示一句 */
export function toggleHand(): boolean {
  if (!pet || !ctx) return false;
  if (!cfg().handMode && !handOn) {
    ctx.say('手模式在设置 → 玩法里关着，打开后再点我', 3500);
    return false;
  }
  setHand(!handOn);
  return handOn;
}

type Gest = { x: number; y: number; id: number; kind: '' | 'press' | 'push'; deepAt: number; spawned: boolean; peak: number };
let g: Gest | null = null;

function bindHand() {
  const pr = ctx.root.querySelector<HTMLElement>('#petRoot')!;
  // 捕获阶段：手模式下先于 pet.ts 自己的拖动/点击处理
  pr.addEventListener('pointerdown', (e) => {
    if (!pet.contains(e.target as Node)) return;
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
      if (cfg().handMode) setHand(!handOn);
      return;
    }
    if (!handOn || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    handAt = now();
    g = { x: e.clientX, y: e.clientY, id: e.pointerId, kind: '', deepAt: 0, spawned: false, peak: 0 };
    try { pet.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    pet.style.cursor = HAND(true);
  }, true);
  pr.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    e.stopPropagation();
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    const h = pet.getBoundingClientRect().height || 200;
    if (!g.kind) {
      if (Math.hypot(dx, dy) < 6) return;
      if (dy < -10 && -dy > Math.abs(dx)) {
        // 往上提：拎起来换地方（原来的拖动）
        endGesture(e.pointerId);
        ctx.lift();
        ctx.say(line('lift'), 2200);
        return;
      }
      g.kind = dy > 0 && dy >= Math.abs(dx) ? 'press' : 'push';
      sp.held = true;
      kick();
    }
    if (g.kind === 'press') {
      sp.tsq = Math.max(0, Math.min(0.42, dy / (h * 0.55)));
      sp.trot = 0;
      g.peak = Math.max(g.peak, sp.tsq);
      if (sp.tsq > 0.22) {
        if (!g.deepAt) g.deepAt = now();
        // 压久一点：挤出一个小跟班
        if (!g.spawned && now() - g.deepAt > 900) {
          g.spawned = true;
          squeezeOut();
        }
      } else g.deepAt = 0;
    } else {
      sp.trot = Math.max(-22, Math.min(22, dx * 0.35));
      sp.tsq = 0;
      g.peak = Math.max(g.peak, Math.abs(sp.trot));
    }
  }, true);
  const up = (e: PointerEvent) => {
    if (!g || e.pointerId !== g.id) return;
    e.stopPropagation();
    const wasTap = !g.kind;
    const { kind, spawned, peak } = g;
    endGesture(e.pointerId);
    if (wasTap && e.type === 'pointerup') pat();
    // 松手时说一句：压下去一点（挤出小跟班那次已经说过了）/ 推得晃起来
    else if (e.type === 'pointerup' && kind === 'press' && !spawned && peak > 0.12) ctx.say(line('press'), 1800);
    else if (e.type === 'pointerup' && kind === 'push' && peak > 8) ctx.say(line('push'), 1800);
  };
  pr.addEventListener('pointerup', up, true);
  pr.addEventListener('pointercancel', up, true);
  // 中键不要触发浏览器的自动滚动
  pr.addEventListener('mousedown', (e) => { if (e.button === 1 && pet.contains(e.target as Node)) e.preventDefault(); }, true);
  pr.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); }, true);
  // 一分钟没摸就自己收起来
  setInterval(() => { if (handOn && !g && now() - handAt > 60_000) setHand(false); }, 5000);
}
function endGesture(id: number) {
  try { pet.releasePointerCapture(id); } catch { /* ignore */ }
  g = null;
  sp.held = false;
  sp.tsq = 0;
  sp.trot = 0;
  handAt = now();
  if (handOn) pet.style.cursor = HAND(false);
  kick();
}

function pat() {
  if (wakeUp()) return;
  impulse(2.2);
  floatText('❤', pet, 0.5, 0.15);
  ctx.say(line('pat'), 1800);
}

/** 在某个元素上方飘一个字（爱心、摸摸） */
function floatText(t: string, host: HTMLElement, fx: number, fy: number) {
  const lr = layer.getBoundingClientRect();
  const r = host.getBoundingClientRect();
  const k = lr.width ? lr.width / layer.offsetWidth : 1;
  const s = document.createElement('span');
  s.className = 'play-float';
  s.textContent = t;
  s.style.left = `${(r.left - lr.left + r.width * fx) / k}px`;
  s.style.top = `${(r.top - lr.top + r.height * fy) / k}px`;
  layer.appendChild(s);
  setTimeout(() => s.remove(), 1300);
}

/* ───────── 睡着后点他才醒 ───────── */
let woke = false;
let wokeAct = 0;
let gated = false;
/**
 * computeState 里在「打字」之前调：深夜犯困时段且开了「点他才醒」，没被点醒就一直睡（打字不吵醒）。
 * 点醒后 10 分钟没打字又睡回去。没开这个设置 → 一律 false（保持原来的行为）。
 */
export function sleepGate(sleepyTime: boolean, typing: boolean): boolean {
  if (!sleepyTime || !cfg().clickWake) {
    woke = false;
    gated = false;
    return false;
  }
  if (woke) {
    if (typing) wokeAct = now();
    if (now() - wokeAct < 10 * 60_000) { gated = false; return false; }
    woke = false;
  }
  gated = true;
  return true;
}
/** 睡着（被拦着）时点一下：伸个懒腰醒来。醒了返回 true（这次点击就不做别的了） */
function wakeUp(): boolean {
  if (!gated) return false;
  gated = false;
  woke = true;
  wokeAct = now();
  setRow(3, 1600);
  impulse(-3.2);
  ctx.say(line('wake'), 2600);
  ctx.render();
  return true;
}
/** 现在是不是「睡着、打字也不醒」（键盘爪子、陪伴场景别跟着打字） */
export function playAsleep(): boolean {
  return gated && cfg().clickWake;
}
/** pet.ts onPetClick 一开头调：返回 true = 这次点击已经处理（点醒了） */
export function playClick(): boolean {
  return wakeUp();
}

/* ───────── 小跟班 ───────── */
const HS = 34; // 小跟班大小（CSS px，在舞台里会跟着桌宠缩放）
const STAGE_W = 300;
type HMode = 'walk' | 'idle' | 'comfort' | 'home' | 'enter';
interface Helper { el: HTMLElement; x: number; dir: 1 | -1; mode: HMode; until: number; extra: boolean; leaveAt: number; tx: number; born: number }
const helpers: Helper[] = [];
const dismissed: number[] = []; // 被送回家的常驻小跟班：3 分钟后回来
let idleSince = now();
let lastSpawn = 0;
let helperChar = '';

function makeHelper(x: number, extra: boolean, mode: HMode = 'walk'): Helper {
  const el = document.createElement('div');
  el.className = 'helper';
  el.innerHTML = `<div class="h-in">${helperSvg(ctx.charId(), HS)}</div>`;
  el.title = `${helperName(ctx.charId())}（双击送它回家）`;
  layer.appendChild(el);
  const h: Helper = { el, x, dir: Math.random() < 0.5 ? -1 : 1, mode, until: now() + 2000, extra, leaveAt: extra ? now() + 45_000 : 0, tx: x, born: now() };
  el.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    goHome(h, true);
  });
  el.addEventListener('click', () => hop(h));
  place(h);
  return h;
}
function place(h: Helper) {
  h.el.style.left = `${h.x.toFixed(1)}px`;
  // 小鱼干、小老鼠画的是脸朝左
  const k = helperKind(ctx.charId());
  const f = k === 'fish' || k === 'mouse' ? -h.dir : h.dir;
  (h.el.firstElementChild as HTMLElement).style.transform = `scaleX(${f})`;
}
function hop(h: Helper) {
  if (h.mode === 'home') return;
  h.el.classList.remove('hop');
  void h.el.offsetWidth;
  h.el.classList.add('hop');
}
function goHome(h: Helper, byUser: boolean) {
  if (h.mode === 'home') return;
  h.mode = 'home';
  if (byUser && !h.extra && cfg().helperMode === 'stay') dismissed.push(now() + 3 * 60_000);
  const house = document.createElement('div');
  house.className = 'h-house';
  house.textContent = '🏠';
  house.style.left = `${h.x + HS / 2}px`;
  layer.appendChild(house);
  h.el.classList.add('going-home');
  if (byUser) ctx.say(`${helperName(ctx.charId())}回家啦`, 1600);
  setTimeout(() => {
    h.el.remove();
    house.classList.add('bye');
    setTimeout(() => house.remove(), 400);
    const i = helpers.indexOf(h);
    if (i >= 0) helpers.splice(i, 1);
  }, 750);
}
/** 压扁挤出来一只（从脚边蹦出来） */
function squeezeOut() {
  if (helpers.length >= 6) return;
  const pr = petBox();
  const side = Math.random() < 0.5 ? -1 : 1;
  const h = makeHelper(pr.cx - HS / 2, true, 'walk');
  h.dir = side as 1 | -1;
  h.tx = Math.max(4, Math.min(STAGE_W - HS - 4, pr.cx - HS / 2 + side * (pr.w / 2 + 10 + Math.random() * 30)));
  h.el.classList.add('pop');
  helpers.push(h);
  impulse(-2.5);
  ctx.say(line('squeeze'), 2000);
}
/** 桌宠身体在舞台里的位置（舞台坐标，未缩放） */
function petBox() {
  const lr = layer.getBoundingClientRect();
  const r = pet.getBoundingClientRect();
  const k = lr.width ? lr.width / layer.offsetWidth : 1;
  const l = (r.left - lr.left) / k;
  const w = r.width / k;
  return { l, w, cx: l + w / 2 };
}
/** 摔哭了：小跟班跑过来围观安慰（没有就叫两只出来） */
function comfort() {
  const live = helpers.filter((h) => h.mode !== 'home');
  if (live.length < 2) {
    for (let i = live.length; i < 2; i++) {
      const fromLeft = i % 2 === 0;
      const h = makeHelper(fromLeft ? -HS : STAGE_W, true, 'comfort');
      h.leaveAt = now() + 25_000;
      helpers.push(h);
    }
  }
  const pb = petBox();
  helpers.filter((h) => h.mode !== 'home').forEach((h, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    h.mode = 'comfort';
    h.tx = Math.max(2, Math.min(STAGE_W - HS - 2, pb.cx - HS / 2 + side * (pb.w * 0.32 + 6 + Math.floor(i / 2) * (HS - 6))));
    h.until = now() + 7000;
  });
}

let lastFrame = performance.now();
function helperFrame() {
  const n = performance.now();
  const dt = Math.min(0.05, (n - lastFrame) / 1000);
  lastFrame = n;
  layer.classList.toggle('h-hidden', ctx.hidden());
  for (const h of helpers) {
    if (h.mode === 'home') continue;
    if (h.extra && h.leaveAt && now() > h.leaveAt && h.mode !== 'comfort') { goHome(h, false); continue; }
    if (h.mode === 'comfort' || h.mode === 'enter' || (h.extra && Math.abs(h.tx - h.x) > 1 && now() - h.born < 1500)) {
      const d = h.tx - h.x;
      if (Math.abs(d) > 1) {
        h.dir = d > 0 ? 1 : -1;
        h.x += Math.sign(d) * Math.min(Math.abs(d), (h.mode === 'comfort' ? 75 : 55) * dt);
        h.el.classList.add('walking');
      } else {
        h.el.classList.remove('walking');
        if (h.mode === 'comfort') {
          // 面朝桌宠，一跳一跳地安慰
          h.dir = petBox().cx > h.x + HS / 2 ? 1 : -1;
          if (!h.el.classList.contains('cheer')) {
            h.el.classList.add('cheer');
            floatText(Math.random() < 0.5 ? '摸摸' : '不哭', h.el, 0.5, -0.2);
          }
          if (now() > h.until) { h.el.classList.remove('cheer'); h.mode = 'idle'; h.until = now() + 1500; }
        } else if (h.mode === 'enter') { h.mode = 'idle'; h.until = now() + 1200; }
      }
      place(h);
      continue;
    }
    if (h.mode === 'walk') {
      h.x += h.dir * 20 * dt;
      if (h.x < 4) { h.x = 4; h.dir = 1; }
      if (h.x > STAGE_W - HS - 4) { h.x = STAGE_W - HS - 4; h.dir = -1; }
      h.el.classList.add('walking');
    } else h.el.classList.remove('walking');
    if (now() > h.until) {
      const r = Math.random();
      if (r < 0.5) { h.mode = 'walk'; if (Math.random() < 0.4) h.dir = h.dir === 1 ? -1 : 1; h.until = now() + 1500 + Math.random() * 3000; }
      else { h.mode = 'idle'; h.until = now() + 1200 + Math.random() * 2500; if (Math.random() < 0.35) hop(h); }
    }
    place(h);
  }
  requestAnimationFrame(helperFrame);
}

/** 每半秒：按设置调整小跟班数量 */
function helperTick() {
  const c = cfg();
  // 换了角色：小跟班换成新角色的
  if (helperChar !== ctx.charId()) {
    helperChar = ctx.charId();
    helpers.splice(0).forEach((h) => h.el.remove());
  }
  const st = ctx.petState();
  if (st !== 'idle') idleSince = now();
  while (dismissed.length && dismissed[0] < now()) dismissed.shift();
  const n = Math.max(0, Math.min(5, Math.round(c.helperCount)));
  const want = c.helperMode === 'stay'
    ? Math.max(0, n - dismissed.length)
    : st === 'idle' && now() - idleSince > 20_000 ? n : 0;
  const mine = helpers.filter((h) => !h.extra && h.mode !== 'home');
  if (mine.length < want && now() - lastSpawn > 1500 && !ctx.hidden()) {
    lastSpawn = now();
    // 从左边或右边走进来
    const fromLeft = Math.random() < 0.5;
    const h = makeHelper(fromLeft ? -HS : STAGE_W, false, 'enter');
    h.tx = 20 + Math.random() * (STAGE_W - HS - 40);
    helpers.push(h);
  } else if (mine.length > want) {
    goHome(mine[0], false);
  }
}

/* ───────── 摔哭的眼泪 ───────── */
let tears: HTMLElement;
function cry(ms: number) {
  tears.hidden = false;
  tears.classList.remove('on');
  void tears.offsetWidth;
  tears.classList.add('on');
  setTimeout(() => { tears.hidden = true; tears.classList.remove('on'); }, ms);
}

/* ───────── 更新后头顶气泡 ───────── */
let updEl: HTMLElement;
let updOpen = false;
let updUntil = 0;
async function checkUpdBubble() {
  if (!IS_TAURI || GIFT || BUILD === 'dev' || QS.get('demo')) return;
  const d = getStore();
  const seen = d.settings.seenBuild;
  if (seen === BUILD) return;
  await mutate((x) => { x.settings.seenBuild = BUILD; });
  // 第一次装（没用过）不冒；以前用过的（没记过版本号但已经走完试玩/提示过更新）算更新
  if (!seen && !d.trial.done && !d.settings.updNoticed) return;
  updUntil = now() + 3 * 60_000;
  paintUpd(`<div class="b-text">我更新到 ${esc(BUILD)} 啦，点我看看更新了什么</div>`);
}
function paintUpd(html: string) {
  updEl.innerHTML = html;
  updEl.hidden = !html;
}
async function openUpdNotes() {
  updOpen = true;
  updUntil = now() + 10 * 60_000;
  paintUpd(`<div class="b-text">正在读更新说明…</div>`);
  const v = await latestVersion();
  const notes = v?.build && v.build.slice(0, 7) === BUILD ? v.notes : v?.notes;
  paintUpd(
    `<div class="b-text">${esc(BUILD)} 更新了这些：</div>` +
      `<div class="upd-notes">${notes ? esc(notes).replace(/\n/g, '<br>') : '说明没读到（可能是网不通），可以在 右键 → 👗 换装 → 通用 里看版本'}</div>` +
      (v && v.build.slice(0, 7) !== BUILD ? `<div class="upd-notes muted">（上面是最新版 ${esc(v.build.slice(0, 7))} 的说明）</div>` : '') +
      `<div class="b-btns"><button data-pact="upd-ok" class="primary">好</button></div>`,
  );
}

/* ───────── pet.ts 用的 ───────── */

/** 要接住点击的元素（小跟班、更新气泡、手模式下桌宠四周留一圈）：[元素, 外扩像素] */
export function playHitEls(): Array<[Element, number]> {
  const out: Array<[Element, number]> = [];
  if (!layer || ctx.hidden()) return out;
  for (const h of helpers) if (h.mode !== 'home') out.push([h.el, 1]);
  if (updEl && !updEl.hidden) out.push([updEl, 2]);
  if (handOn) out.push([pet, g ? 60 : 10]);
  return out;
}

export function initPlay(c: PlayCtx) {
  ctx = c;
  pet = c.root.querySelector<HTMLElement>('#pet')!;
  anim = c.root.querySelector<HTMLElement>('#anim')!;
  const pr = c.root.querySelector<HTMLElement>('#petRoot')!;
  layer = document.createElement('div');
  layer.className = 'play-layer';
  pr.appendChild(layer);
  tears = document.createElement('div');
  tears.className = 'play-tears';
  tears.hidden = true;
  tears.innerHTML = '<i></i><i></i><i></i><i></i>';
  anim.appendChild(tears);
  updEl = document.createElement('div');
  updEl.className = 'bubble play-upd';
  updEl.hidden = true;
  pr.appendChild(updEl);
  updEl.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b?.dataset.pact === 'upd-ok') { updOpen = false; paintUpd(''); return; }
    if (!updOpen) void openUpdNotes();
  });
  // 原来的气泡在说话时让一让
  setInterval(() => {
    if (!updEl.innerHTML) return;
    if (now() > updUntil) { paintUpd(''); return; }
    const busyBubble = !(c.root.querySelector<HTMLElement>('#bubble')?.hidden ?? true);
    updEl.classList.toggle('yield', busyBubble && !updOpen);
  }, 500);

  bindHand();
  requestAnimationFrame(helperFrame);
  setInterval(helperTick, 500);
  setTimeout(() => void checkUpdBubble(), 4000);

  startPerch({
    allowed: () => c.view() === 'stand' && !c.busy() && !c.dragging() && !handOn && c.petState() !== 'sleepy',
    footY: () => pet.getBoundingClientRect().bottom,
    centerX: () => { const r = pet.getBoundingClientRect(); return r.left + r.width / 2; },
    userGrab: () => c.dragging(),
    cfg: () => { const p = cfg(); return { on: p.perchOn, chance: p.perchChance, gapMin: p.perchGapMin }; },
    onJump: () => { setRow(4, 5000); impulse(-2.5); },
    onPerched: () => { rowOv = null; impulse(2.6); ctx.say(line('perch'), 1800); },
    onFall: () => { setRow(5, 8000); },
    onLand: (h) => {
      impulse(3.4);
      if (h > 80) {
        setRow(5, 4200);
        cry(4200);
        ctx.say(line('fall'), 4000);
        comfort();
      } else rowOv = null;
    },
  });
}

export { perchActive, cancelPerch };
