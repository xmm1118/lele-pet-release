/**
 * 桌宠主窗口里的节奏功能：右键/胶囊菜单里「▶ 现在做这件」「😊 记心情」的处理（按钮在 pet.ts），
 * 节奏提醒小卡片，跑流程时桌宠头上挂当前这一步（一步一计时）。
 * pet.ts 只调一次 installRhythm(root, say)。
 */
import './rb.css';
import { getStore, subscribe } from '../store';
import { esc } from '../util';
import { cfgOf, rb, rbMut, rhythmReady } from './base';
import { focusOn, nowPick } from './today';
import { fmtMs, nextStep, pauseFlow, stepElapsed, stopFlow } from './flows';
import { openRhythm } from './hooks';
import { dueRemind, markPosted, snooze, type Remind } from './remind';
import { addMood, FACES, moodFromText } from './mood';
import { gateBusy, gateMark, gateOpen } from './gate';

type Say = (text: string, ms?: number) => void;
let root: HTMLElement;
let say: Say = () => {};
let box: HTMLDivElement;
let mode: '' | 'mood' | 'remind' | 'now' = '';
let nowMin = 0;
let remind: Remind | null = null;
let overStep = -1;

export function installRhythm(el: HTMLElement, sayFn: Say) {
  root = el;
  say = sayFn;
  box = document.createElement('div');
  box.className = 'rb-pop';
  box.hidden = true;
  (root.querySelector('#petRoot') || root).appendChild(box);

  // 2026-12-08：右键菜单和胶囊菜单里的「▶ 现在做这件」「😊 记心情」「📋 面板」「🕒 时间轴」直接写在 pet.ts 里按用途分组，不再用 MutationObserver 往最后插

  root.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!b) return;
    const a = b.dataset.act || b.dataset.cap || b.dataset.rb;
    if (a === 'rb-open') return void openRhythm('home');
    if (a === 'rb-mood') { mode = 'mood'; paint(); return; }
    if (a === 'rb-now') return void openNow(!!b.dataset.cap);
    if (!b.dataset.rb) return;
    e.stopPropagation();
    const k = b.dataset.rb;
    if (k === 'face') { const lv = +(b.dataset.v || 3); close(); const r = await addMood(lv, [], ''); say(`${FACES[lv - 1]} 记下了${r.ok ? '' : '（' + r.msg + '）'}`, 3000); }
    if (k === 'mood-send') await sendMood();
    // 节奏提醒的 ✕ = 晚点（不然 2 分钟后又弹出来）；记心情/其它卡片的 ✕ 只是关掉
    if (k === 'close') { if (mode === 'remind' && remind) await snooze(remind.kind, 60); close(); }
    if (k === 'go' && remind) { const r = remind; await markPosted(r.kind); close(); await openRhythm(r.tab); }
    if (k === 'later' && remind) { await snooze(remind.kind, 60); close(); say('好，一小时后再提醒你', 2500); }
    if (k === 'skip' && remind) { await markPosted(remind.kind); close(); }
    if (k === 'now-go') {
      const p = nowPick();
      close();
      if (p) { await focusOn(p.todo.title, nowMin || p.minutes); say(`陪你专注 ${nowMin || p.minutes} 分钟：${p.todo.title}`, 3500); }
    }
    if (k === 'now-day') { close(); await openRhythm('rhythm-today'); }
    if (k === 'f-next') { const r = await nextStep(); overStep = -1; if (r === 'done') say('流程走完啦 🎉', 3500); }
    if (k === 'f-back') { await nextStep(true); overStep = -1; }
    if (k === 'f-pause') await pauseFlow();
    if (k === 'f-stop') { await stopFlow(); say('流程先停在这儿', 2500); }
    paint();
  });
  root.addEventListener('change', (e) => {
    const t = e.target as HTMLSelectElement;
    if (t.id === 'rbNowMin') { nowMin = +t.value; const g = box.querySelector('[data-rb="now-go"]'); if (g) g.textContent = `专注 ${nowMin} 分`; }
  });
  root.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (t.id === 'rbMoodIn' && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void sendMood(); }
    if (t.id === 'rbMoodIn' && e.key === 'Escape') close();
  });

  subscribe(() => { if (mode !== 'mood' && mode !== 'now') paint(); speakStep(); });
  setInterval(checkIn, 5000);
  gateBusy('rb-remind', () => mode === 'remind' && !!remind);
  setInterval(tick, 1000);
  setInterval(() => void checkRemind(), 120_000);
  setTimeout(() => void checkRemind(), 20_000);
  paint();
}

function close() {
  mode = '';
  remind = null;
  paint();
}

async function sendMood() {
  const inp = box.querySelector('#rbMoodIn') as HTMLInputElement | null;
  const v = inp?.value.trim() || '';
  if (!v) return;
  const t = (await moodFromText(/^(心情|情绪)/.test(v) ? v : `心情 ${v}`)) || '没看懂，换个说法？比如「有点烦 6」';
  close();
  say(t.split('\n')[0], 4000);
}

const inCapsule = () => { const c = root.querySelector('#capsule') as HTMLElement | null; return !!c && !c.hidden; };

async function checkRemind() {
  if (remind || mode || inCapsule() || !rhythmReady() || !gateOpen('rb-remind')) return;
  const r = await dueRemind();
  // 查飞书要几秒：回来再看一次闸，别和刚弹的小结/专注推送撞在一起
  if (!r || mode || inCapsule() || !gateOpen('rb-remind')) return;
  gateMark();
  remind = r;
  mode = 'remind';
  paint();
}

/** 跑流程：每秒更新计时；这一步超时第一次冒个泡 */
function tick() {
  const run = rb().run;
  if (!run || mode) return;
  const t = box.querySelector('#rbFlowT');
  const el = stepElapsed(run);
  const lim = run.steps[run.i].minutes * 60_000;
  if (t) t.textContent = `${fmtMs(el)} / ${run.steps[run.i].minutes}:00`;
  const bar = box.querySelector('#rbFlowBar') as HTMLElement | null;
  if (bar) { bar.style.width = `${Math.min(100, (el / lim) * 100)}%`; bar.classList.toggle('over', el > lim); }
  if (el > lim && overStep !== run.i && !run.pausedAt) { overStep = run.i; say(`「${run.steps[run.i].title}」时间到啦，好了就点 ✓`, 3500); }
}

function paint() {
  if (!box) return;
  const run = rb().run;
  if (inCapsule()) { box.hidden = true; return; }
  if (mode === 'mood') {
    box.hidden = false;
    box.innerHTML = `<div class="rb-h">现在心情怎么样？<button data-rb="close" class="rb-x">✕</button></div>
      <div class="rb-faces">${FACES.map((f, i) => `<button data-rb="face" data-v="${i + 1}">${f}</button>`).join('')}</div>
      <div class="rb-row"><input id="rbMoodIn" placeholder="一句话：有点烦 6" autocomplete="off"/><button data-rb="mood-send" class="primary">记</button></div>`;
    setTimeout(() => (box.querySelector('#rbMoodIn') as HTMLInputElement | null)?.focus(), 30);
    return;
  }
  if (mode === 'now') {
    const p = nowPick();
    if (!p) { mode = ''; return paint(); }
    const m = nowMin || p.minutes;
    box.hidden = false;
    box.innerHTML = `<div class="rb-h">▶ 现在做这件<button data-rb="close" class="rb-x">✕</button></div><b class="rb-step">${esc(p.todo.title)}</b><p>${esc(p.why)}${p.todo.estMinutes ? ` · 预计 ${p.todo.estMinutes} 分` : ''}</p>
      <div class="rb-row"><select id="rbNowMin">${[5, 10, 15, 20, 25].map((v) => `<option value="${v}" ${v === m ? 'selected' : ''}>${v} 分</option>`).join('')}</select><button data-rb="now-go" class="primary">专注 ${m} 分</button><button data-rb="now-day">🕒 时间轴</button></div>`;
    return;
  }
  if (mode === 'remind' && remind) {
    box.hidden = false;
    box.innerHTML = `<div class="rb-h">🌱 ${esc(remind.title)}<button data-rb="close" class="rb-x">✕</button></div><p>${esc(remind.text)}</p>
      <div class="rb-row"><button data-rb="go" class="primary">去填</button><button data-rb="later">晚点</button><button data-rb="skip">今天不了</button></div>`;
    return;
  }
  if (run) {
    const s = run.steps[run.i];
    box.hidden = false;
    box.innerHTML = `<div class="rb-h">🧭 ${esc(run.name)} · ${run.i + 1}/${run.steps.length}</div>
      <b class="rb-step">${esc(s.title)}</b>${s.detail ? `<p>${esc(s.detail)}</p>` : ''}
      <div class="rb-bar"><i id="rbFlowBar"></i></div><div class="rb-t" id="rbFlowT"></div>
      <div class="rb-row"><button data-rb="f-back" title="上一步" ${run.i ? '' : 'disabled'}>◀</button><button data-rb="f-pause">${run.pausedAt ? '▶ 继续' : '⏸'}</button><button data-rb="f-next" class="primary">✓ ${run.i + 1 >= run.steps.length ? '走完' : '下一步'}</button><button data-rb="f-stop" title="结束">✕</button></div>`;
    tick();
    return;
  }
  box.hidden = true;
  box.innerHTML = '';
}

/** 右键「▶ 现在做这件」：桌宠头上出小卡（专注 N 分）；胶囊里直接开始 */
function openNow(fromCapsule: boolean) {
  if (getStore().pomo.phase !== 'idle') { say(`正在${getStore().pomo.phase === 'focus' ? '专注' : '休息'}：${getStore().pomo.task || '这一轮'}`, 3000); return; }
  const p = nowPick();
  if (!p) { say('今天没有要做的事了，去「时间轴」排一件？', 3500); return; }
  nowMin = 0;
  if (fromCapsule || inCapsule()) { void focusOn(p.todo.title, p.minutes); return; }
  mode = 'now';
  paint();
}

/** 陪伴提醒（body doubling）：专注 ≥15 分的一轮过半时问一句，每轮一次，走节奏提醒那道闸 */
function checkIn() {
  const p = getStore().pomo;
  if (p.phase !== 'focus' || p.paused || p.totalSec < 15 * 60) return;
  const id = p.round || String(p.startedAt);
  if (rb().checkedRound === id) return;
  const left = (p.endsAt - Date.now()) / 1000;
  if (left > p.totalSec / 2) return;
  const mark = () => void rbMut((x) => { x.checkedRound = id; });
  if (left < 60 || !cfgOf().checkIn) return mark();
  if (inCapsule() || mode || !gateOpen('checkin')) return;
  gateMark();
  mark();
  say(`过半啦，还在「${p.task || '手上这件事'}」上吗？再坚持 ${Math.max(1, Math.round(left / 60))} 分`, 9000);
}

/** 流程语音报步（Routinery 式）：跑流程每到一步念「第 N 步，标题，M 分钟」；只在桌宠窗口念，免得两个窗口一起念 */
let spoken = '';
function speakStep() {
  const run = rb().run;
  if (!run) { spoken = ''; return; }
  const k = `${run.flowId}|${run.startedAt}|${run.i}`;
  if (k === spoken) return;
  const stale = !spoken && Date.now() - run.stepAt > 5000; // 刚打开桌宠时那一步早就开始了：不补念
  spoken = k;
  if (stale || !cfgOf().voice || typeof speechSynthesis === 'undefined') return;
  const st = run.steps[run.i];
  if (!st) return;
  setTimeout(() => {
    try {
      const u = new SpeechSynthesisUtterance(`第${run.i + 1}步，${st.title}，${st.minutes}分钟`);
      u.lang = 'zh-CN';
      const v = speechSynthesis.getVoices().find((x) => /^zh/i.test(x.lang));
      if (v) u.voice = v;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } catch { /* 系统没有语音：不念 */ }
  }, 600);
}
