/**
 * 计时屏：在「计时屏」那块显示器上全屏显示大时钟 / 番茄钟、今日专注时长、当前任务。乐乐风格，纯 CSS，不放视频。
 */
import { CHARS, charOf, clockFor, spriteUrl } from '../chars';
import { fmtMMSS, pausePomo, pomoElapsedMin, recordClockRound, stopPomo } from '../actions';
import { getStore, isOpenTodo, jadeBalance, mutate, now, nowMs, subscribe, todayStats } from '../store';
import { closeSelf, listen } from '../platform';
import { $, esc } from '../util';
import { CatPage } from './catpomo';
import { bindPrep, beginPomo, prepHTML, skipPrep } from '../pomoPrep';
import { sectorOn } from '../rhythm/base';
import { sectorSvg } from '../rhythm/sector';

let root: HTMLElement;

let clockKey = '';
let simplePrep = false;
let catPage: CatPage | null = null;

/* ───────── 番茄 暂停/继续、终止（2026-12-09）：计时屏每种样子顶上都有这一条，都先确认 ───────── */
let tAsk: 'pause' | 'end' | null = null;
let tAskKey = '';
let pcPaint: () => void = () => {};
const roundKey = () => { const p = getStore().pomo; return `${p.phase}|${p.round || p.startedAt}`; };
function pcHTML(): string {
  const p = getStore().pomo;
  if (p.phase === 'idle') { tAsk = null; return ''; }
  if (tAsk && tAskKey !== roundKey()) tAsk = null;
  if (tAsk) {
    const q = tAsk === 'pause' ? '要暂停这轮番茄吗？' : p.phase === 'break' ? '要结束这次休息吗？' : `要终止这轮番茄吗？已专注 ${pomoElapsedMin()} 分钟`;
    return `<span class="ts-pc-q">${esc(q)}</span><button type="button" data-pc="yes" class="primary">确定</button><button type="button" data-pc="no">取消</button>`;
  }
  return `${p.paused ? '<span class="ts-pc-q">⏸ 已暂停</span>' : ''}${p.phase === 'focus' ? `<button type="button" data-pc="${p.paused ? 'resume' : 'pause'}">${p.paused ? '▶ 继续' : '⏸ 暂停'}</button>` : ''}<button type="button" data-pc="end">⏹ ${p.phase === 'focus' ? '终止' : '结束休息'}</button>`;
}
function askPc(k: 'pause' | 'end') { if (getStore().pomo.phase === 'idle') return; tAsk = k; tAskKey = roundKey(); pcPaint(); }
function mountPc(el: HTMLElement) {
  const bar = document.createElement('div');
  bar.className = 'ts-pc';
  bar.id = 'tsPc';
  bar.hidden = true;
  el.appendChild(bar);
  pcPaint = () => { const h = pcHTML(); if (bar.dataset.h !== h) { bar.innerHTML = h; bar.dataset.h = h; } bar.hidden = !h; };
  bar.addEventListener('click', async (e) => {
    const k = (e.target as HTMLElement).closest<HTMLElement>('[data-pc]')?.dataset.pc;
    if (!k) return;
    e.stopPropagation();
    if (k === 'pause') askPc('pause');
    if (k === 'end') askPc('end');
    if (k === 'resume') await pausePomo(false);
    if (k === 'no') tAsk = null;
    if (k === 'yes') {
      const a = tAsk;
      tAsk = null;
      if (a === 'pause') await pausePomo(true);
      if (a === 'end') await stopPomo(); // 和桌宠同一条路：按已专注时长记（≥80% 算一轮），回到空闲，广播 pomo-stopped
    }
    pcPaint();
  });
  subscribe(() => pcPaint());
  setInterval(() => pcPaint(), 1000);
  pcPaint();
  (window as unknown as { __tsPc: unknown }).__tsPc = { ask: askPc, yes: () => (bar.querySelector('[data-pc=yes]') as HTMLButtonElement | null)?.click(), text: () => bar.textContent || '' };
}

/** 猫猫番茄钟页面（桃桃 / 咪酱，2026-12-03）：整屏代码画的场景，直接读本机数据，不用 iframe 桥 */
function mountCatPage(el: HTMLElement) {
  clockKey = 'cat';
  catPage = new CatPage(el, getStore().settings.character, {
    stats: () => { const d = getStore(); const st = todayStats(structuredClone(d)); return { focusMin: st.focusMin, rounds: st.rounds, task: d.pomo.task || '' }; },
    start: () => void beginPomo(getStore().settings.pomoFocus, getStore().settings.pomoBreak, undefined, getStore().pomo.task),
    // 2026-12-09：停止 / 跳过休息 都先确认，走和桌宠同一条停止路径
    stop: () => askPc('end'),
    skipBreak: () => askPc('end'),
    close: () => closeSelf(),
    prep: () => prepHTML('pp-big', skipPrep() ? '🍅 这一轮做什么' : '🍅 准备开始番茄钟', { pick: true, compact: skipPrep() }),
  });
  bindPrep(el, () => catPage?.closePrep(), () => catPage?.closePrep());
  mountPc(el);
  // 桌宠那边 monitor 判成在刷娱乐软件：这页的猫也睁一只眼瞥你
  void listen('cat-peek', () => catPage?.peek());
}

/** 角色有工作台那套番茄钟时：整屏放那一页（白厄 / 万敌 / 丹恒 / 真理医生），否则用下面的预设 */
function mountClock(el: HTMLElement, page: string, style: string) {
  clockKey = `${page}/${style}`;
  el.innerHTML = `<div class="clock-host"><iframe id="clockFrame" src="clocks/${page}/index.html?embed=clock&theme=${style}" allow="autoplay; fullscreen"></iframe>
    <button class="ts-close" id="tsClose">✕ 关闭（Esc）</button></div>`;
  $('#tsClose', el).addEventListener('click', () => closeSelf());
  mountPc(el.querySelector('.clock-host') as HTMLElement);
  const f = $<HTMLIFrameElement>('#clockFrame', el);
  f.addEventListener('load', () => {
    try {
      f.contentWindow?.addEventListener('keydown', (e) => e.key === 'Escape' && closeSelf());
      fitClock(f);
      bridgeClock(f);
    } catch {}
  });
}

/**
 * 计时屏上的番茄钟和桌宠的计时对齐（她 2026-11-29：桌宠自己先走了，计时屏要点开始）。
 * 那一页和我们同源，直接看它的「开始专注 / 暂停」按钮：
 *  - 那页开始了、桌宠没在走 → 桌宠跟着开始（标记 clock，结算交给那页的「完成一轮」）
 *  - 那页暂停 → 桌宠的结束时间往后推，等于一起停
 *  - 桌宠在专注而那页没走 → 每 2 秒替她按一次那页的「开始」，直到走起来（她自己刚点过就不补）
 *  - 桌宠停了、那页还在走 → 按那页的「结束」
 */
function bridgeClock(f: HTMLIFrameElement) {
  const doc = () => f.contentDocument;
  // 每一页的开始/暂停、结束按钮不一样（她 2026-11-30：白厄页的 [id$="-go"] 会点到抽卡 #warp-go；乐乐页 #reset 是「重来」不是结束）
  const pick = (sels: string[]): HTMLButtonElement | null => {
    const d = doc();
    if (!d) return null;
    let first: HTMLButtonElement | null = null;
    for (const s of sels) {
      for (const b of d.querySelectorAll<HTMLButtonElement>(s)) {
        if (b.offsetParent !== null) return b; // 沉浸模式时用看得见的那个
        first ||= b;
      }
    }
    return first;
  };
  const goBtn = () => pick(['.baie-cine [data-cine="toggle"]', '#baie-toggle', '#bGo', '#go']);
  const stopBtn = () => pick(['.baie-cine [data-cine="end"]', '#baie-end', '#bStop', '#end']);
  // 她自己在页面里点按钮时，3 秒内不替她补按（免得抢按钮）
  let userAt = 0, autoAt = 0, stopAt = 0;
  const hook = () => { const d = doc(); if (d && !(d as Document & { __petHook?: boolean }).__petHook) { (d as Document & { __petHook?: boolean }).__petHook = true; d.addEventListener('pointerdown', (e) => { if (e.isTrusted) userAt = nowMs(); }, true); } };
  const running = () => /暂停/.test(goBtn()?.textContent || '');
  const inBreak = () => /休息/.test(goBtn()?.textContent || '');
  /**
   * 把那一页停到空闲（2026-12-09 修）：以前按那页的「结束」——白厄页「结束轮回」一律算完成一轮、其它页 ≥80% 也算，
   * 那页随即发「完成一轮」，这边 recordClockRound 又把已经停下的桌宠拉进休息、撒花。现在优先用那页的 __petStop（只回空闲，不记、不发消息），老页面才按「结束」。
   */
  const stopPage = () => {
    stopAt = nowMs();
    const pw = f.contentWindow as (Window & { __petStop?: () => boolean }) | null;
    try { if (pw?.__petStop) { pw.__petStop(); return; } } catch { /* 老页面 */ }
    stopBtn()?.click();
  };
  void listen('pomo-stopped', () => { if (running() || getStore().pomo.phase === 'idle') stopPage(); });
  let lastPhase = getStore().pomo.phase;
  let lastPaused = !!getStore().pomo.paused;
  const t = setInterval(async () => {
    if (!f.isConnected) return clearInterval(t);
    const p = getStore().pomo;
    const run = running();
    if (!goBtn()) return;
    hook();
    const mine = nowMs() - userAt < 4000; // 这几秒里她自己在那页点过
    const justStopped = !!p.stoppedAt && nowMs() - p.stoppedAt < 6000;
    if (p.phase !== 'idle' && p.clock && !!p.paused !== lastPaused && !mine) {
      // 桌宠这边（角标 / 计时屏顶上那条）暂停或继续了：替她按那页的暂停/继续
      if (p.paused && run) goBtn()?.click();
      else if (!p.paused && !run) goBtn()?.click();
    } else if (p.phase === 'focus' && !p.clock && inBreak()) {
      // 2026-12-06 她说「开个头开番茄先出 5 分钟休息」：那一页的休息存在 localStorage（clock.brk / __brk，刷新后接着走），
      // 上一轮结束后的休息没走完就关了计时屏，下次桌宠开始专注时那页还在休息：现在桌宠这边是新开的专注（不是那页带的）→ 先跳过那页的休息，下一秒再按时长开始。
      if (nowMs() - autoAt > 1500) { autoAt = nowMs(); stopPage(); }
    } else if (p.phase === 'idle' && (lastPhase !== 'idle' || justStopped) && (run || lastPhase !== 'idle')) {
      // 桌宠这边停了（点了终止、聊天里说停、休息走完）→ 那页也回到空闲
      if (nowMs() - stopAt > 1500) stopPage();
    } else if (run && !inBreak() && p.phase === 'idle' && mine && !justStopped) {
      // 只有她这几秒真的在那页里点了「开始」，才跟着那页开始（按那页的时长）。
      // 2026-12-09 修：以前只要桌宠空闲、那页还在走就当成「她在那页点了开始」——桌宠刚停、那页没停住时，桌宠就按那页的 25 分钟重新开始计时
      const pw = f.contentWindow as (Window & { __petDur?: () => number }) | null;
      const m = Math.round(pw?.__petDur?.() || getStore().settings.pomoFocus);
      await mutate((d) => { d.pomo = { phase: 'focus', startedAt: nowMs(), endsAt: nowMs() + m * 60000, totalSec: m * 60, task: d.pomo.task || '', clock: true }; });
    } else if (run && p.phase === 'idle' && !mine) {
      // 桌宠空闲、那页却在走（不是她刚点的）：那页停下，不把它当成新的一轮
      if (nowMs() - stopAt > 1500) stopPage();
    } else if (!run && p.phase !== 'idle' && p.clock && !p.paused && mine) {
      // 她在那页点了暂停：桌宠也暂停（时间冻住、手机那边也显示暂停）
      await mutate((d) => { if (d.pomo.phase !== 'idle') d.pomo.paused = true; });
    } else if (run && p.paused && p.clock && mine) {
      await mutate((d) => { d.pomo.paused = false; });
    } else if (!run && p.phase === 'focus' && !p.clock && !p.paused && nowMs() - userAt > 3000 && nowMs() - autoAt > 2000) {
      // 桌宠在专注、那页没走：记住「要走」，每 2 秒补按一次，直到那页真的走起来（页面加载慢也不会错过）
      autoAt = nowMs();
      // 桌宠「准备」画面选的时长：先告诉那页（专注 = 这一轮的总长，休息 = 设置里的），再按开始
      try { (f.contentWindow as (Window & { __petSetDur?: (m: number, b: number) => boolean }) | null)?.__petSetDur?.(Math.round(p.totalSec / 60) || getStore().settings.pomoFocus, getStore().settings.pomoBreak); } catch { /* 老页面没有这个口子 */ }
      goBtn()?.click();
    } else if (run && p.phase === 'focus' && !p.clock && !inBreak()) {
      await mutate((d) => { if (d.pomo.phase === 'focus') d.pomo.clock = true; });
    }
    lastPhase = getStore().pomo.phase;
    lastPaused = !!getStore().pomo.paused;
  }, 1000);
  window.addEventListener('beforeunload', () => { void mutate((d) => { if (d.pomo.clock) d.pomo.clock = false; }); });
}

/**
 * 工作台的时钟页是给「iframe 随内容变高」写的：舞台按宽度 16:9 撑开，整屏时会把下面的时间和「开始专注」挤出屏幕。
 * 这里按窗口高度给舞台封顶（等比缩窄、居中），让舞台 + 下面的按钮一屏放下。
 */
function fitClock(f: HTMLIFrameElement) {
  const w = f.contentWindow as (Window & typeof globalThis) | null;
  const doc = f.contentDocument;
  if (!w || !doc) return;
  const fit = () => {
    const stage = doc.querySelector<HTMLElement>('.stage');
    const app = doc.getElementById('app') || doc.body;
    if (!stage) return;
    stage.style.maxWidth = '';
    stage.style.margin = '';
    const sh = stage.offsetHeight;
    const sw = stage.offsetWidth;
    if (!sh || !sw) return;
    const rest = app.scrollHeight - sh; // 舞台以外（时间、按钮、说明）的高度
    const avail = w.innerHeight - rest - 12;
    if (sh > avail && avail > 160) {
      stage.style.maxWidth = `${Math.floor((avail * sw) / sh)}px`;
      stage.style.margin = '0 auto';
    }
  };
  let n = 0;
  const t = setInterval(() => {
    fit();
    if (++n > 20) clearInterval(t);
  }, 300);
  w.addEventListener('resize', () => setTimeout(fit, 80));
  new MutationObserver(() => setTimeout(fit, 80)).observe(doc.body, { childList: true, subtree: false });
}

export function mountTimer(el: HTMLElement) {
  root = el;
  window.addEventListener('keydown', (e) => e.key === 'Escape' && closeSelf());
  window.addEventListener('message', (e) => {
    const d = e.data as { type?: string };
    // 那页走完一轮：按这一轮实际的分钟记（开个头的一步可能是 3 分钟，不是设置里的 25）
    // 2026-12-09：桌宠已经停了（空闲）时那页发来的「完成一轮」不算——不然停止后又被拉进休息
    if (d?.type === 'amph:round-done' && getStore().pomo.phase === 'idle') return;
    if (d?.type === 'amph:round-done') void recordClockRound(getStore().pomo.phase === 'focus' && getStore().pomo.totalSec ? Math.round(getStore().pomo.totalSec / 60) : getStore().settings.pomoFocus);
    // 那页休息完：只有桌宠这边也在休息才回到空闲（别把刚开始的专注清掉）
    if (d?.type === 'amph:break-done') void mutate((x) => { if (x.pomo.phase === 'break') x.pomo = { phase: 'idle', startedAt: 0, endsAt: 0, totalSec: 0, task: '' }; });
  });
  const pick = () => {
    const s = getStore().settings;
    return clockFor(s.character, s.clockStyle?.[s.character]);
  };
  const first = pick();
  if (first?.page === 'cat') {
    mountCatPage(el);
    subscribe(() => {
      const c = pick();
      if (!c || c.page !== 'cat') location.reload();
      else catPage?.setChar(getStore().settings.character);
    });
    return;
  }
  if (first) {
    mountClock(el, first.page, first.style);
    subscribe(() => {
      const c = pick();
      const k = c ? `${c.page}/${c.style}` : 'simple';
      if (k !== clockKey) location.reload();
    });
    return;
  }
  clockKey = 'simple';
  el.innerHTML = `<div class="timer-screen" id="ts">
    <div class="paper-blob b1"></div><div class="paper-blob b2"></div><div class="paper-blob b3"></div>
    <button class="ts-close" id="tsClose">✕ 关闭计时屏（Esc）</button>
    <div class="ts-main">
      <div class="ts-ring" id="ring"><div class="ts-sector" id="tsSector"></div><div class="ts-ring-in"><div class="ts-label" id="label"></div><div class="ts-big mono" id="big"></div><div class="ts-sub" id="sub"></div></div></div>
      <div class="ts-side">
        <img class="ts-char" id="tsChar" alt="" />
        <div class="ts-cards">
          <div class="ts-card"><span>今日专注</span><b id="focusMin"></b></div>
          <div class="ts-card"><span>完成轮数</span><b id="rounds"></b></div>
          <div class="ts-card"><span>星琼</span><b id="jade"></b></div>
        </div>
        <div class="ts-task"><span>当前任务</span><b id="task"></b></div>
        <div class="ts-btns" id="btns"></div>
      </div>
    </div>
  </div>`;
  $('#tsClose', el).addEventListener('click', () => closeSelf());
  bindPrep(el, () => { simplePrep = false; tick(); }, () => { simplePrep = false; tick(); });
  mountPc(el);
  el.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (b?.dataset.act === 'start') {
      // 2026-12-03：先出准备画面（勾了「记住上次」就直接开始）
      // 2026-12-09：先选这轮做什么（勾了「记住上次」只出任务选择）
      simplePrep = true;
    }
    if (b?.dataset.act === 'stop') askPc('end');
    tick();
  });
  subscribe(() => {
    const c = pick();
    if (c) return location.reload();
    tick();
  });
  tick();
  setInterval(tick, 500);
}

function tick() {
  const d = getStore();
  const p = d.pomo;
  const c = charOf(d.settings.character);
  const st = todayStats(structuredClone(d));
  root.style.setProperty('--accent', c.color);
  const img = $<HTMLImageElement>('#tsChar', root);
  const sprite = p.phase === 'focus' ? c.sprites.focus : p.phase === 'break' ? c.sprites.cheer : c.sprites.idle;
  const src = spriteUrl(sprite);
  if (!img.src.endsWith(src)) img.src = src;
  img.classList.toggle('pixel', !!c.pixel);
  const ring = $('#ring', root);
  const n = now();
  if (p.phase === 'idle') {
    ring.style.setProperty('--p', `${((n.getSeconds() + n.getMilliseconds() / 1000) / 60) * 360}deg`);
    ring.className = 'ts-ring clock';
    $('#label', root).textContent = `${n.getMonth() + 1}月${n.getDate()}日 星期${'日一二三四五六'[n.getDay()]}`;
    $('#big', root).textContent = `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`;
    $('#sub', root).textContent = `${c.name}陪着你`;
  } else {
    const left = (p.endsAt - nowMs()) / 1000;
    // 红色扇形倒计时（Time Timer 式，2026-12-04）：「我的节奏 → 提醒」里打开，或节奏窗口用石头记皮肤
    const sec = p.phase === 'focus' && sectorOn();
    ring.className = `ts-ring ${p.phase}${sec ? ' sector' : ''}`;
    const sw = $('#tsSector', root);
    if (sec) { const k = `${Math.ceil(left / 10)}|${p.totalSec}`; if (sw.dataset.k !== k) { sw.dataset.k = k; sw.innerHTML = sectorSvg(left, p.totalSec); } } else if (sw.innerHTML) { sw.innerHTML = ''; sw.dataset.k = ''; }
    ring.style.setProperty('--p', `${Math.min(1, Math.max(0, 1 - left / p.totalSec)) * 360}deg`);
    $('#label', root).textContent = p.paused ? '已暂停' : p.phase === 'focus' ? '专注中' : '休息一下';
    $('#big', root).textContent = fmtMMSS(left);
    $('#sub', root).textContent = `现在 ${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`;
  }
  $('#focusMin', root).innerHTML = `${st.focusMin}<small> 分钟</small>`;
  $('#rounds', root).innerHTML = `${st.rounds}<small> 轮</small>`;
  $('#jade', root).innerHTML = `${jadeBalance(d)}`;
  const next = d.todos.filter((t) => isOpenTodo(t)).sort((a, b) => (a.due ?? 9e15) - (b.due ?? 9e15))[0];
  $('#task', root).textContent = p.task || next?.title || '还没定，先专注一会儿也很好';
  const btns = $('#btns', root);
  const html = p.phase === 'idle' ? (simplePrep ? prepHTML('pp-big', skipPrep() ? '🍅 这一轮做什么' : '🍅 准备开始番茄钟', { pick: true, compact: skipPrep() }) : `<button class="primary big" data-act="start">🍅 开始专注 ${d.settings.pomoFocus} 分钟</button>`) : `<button class="big" data-act="stop">⏹ ${p.phase === 'focus' ? '终止' : '结束休息'}</button>`;
  // 准备画面开着时不重画（选好的任务、正在写的新任务不被冲掉）
  if (btns.dataset.h !== html && !(simplePrep && p.phase === 'idle' && btns.querySelector('[data-pp-box]'))) {
    btns.innerHTML = html;
    btns.dataset.h = html;
  }
  void esc;
}
