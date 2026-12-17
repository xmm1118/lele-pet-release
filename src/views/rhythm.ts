/**
 * 乐乐面板里除「设置」以外的页（2026-12-08 合成面板前是「我的节奏」窗口，借设置窗打开）。
 * 面板（views/panel.ts）管左栏、标题、返回条；这里只画右边的内容：
 * 今天 · 时间轴 · 任务 · 记录 · 复盘（概览/周复盘/月复盘/季度目标）· 工具箱（流程/空闲时间/锦囊）。
 * 切页不整页重载：go(tab) 只换内容；unmount() 卸掉定时器和订阅，免得重复触发。
 * 写到一半的复盘/季度目标/流程/锦囊自动暂存进 localStorage（rbDrafts），切页、关窗再开都还在。
 */
import '../rhythm/rb.css';
import { getStore, subscribe } from '../store';
import { esc } from '../util';
import { charOf } from '../chars';
import { cfgOf, dayKey, hmOf, notReadyMsg, quarter, rb, rbMut, reviewMonth, reviewWeek, rhythmReady } from '../rhythm/base';
import type { RTab } from '../rhythm/hooks';
import {
  DIMS, flowers, goals, lastFlower, localDone, monthExisting, monthFilled, projects, quarterFilled, quarterGoals, saveMonth, saveQuarter, saveWeek,
  weekExisting, weekFilled, weekFocus, type Flower, type Goal, type Proj,
} from '../rhythm/review';
import { fmtMs, nextStep, parseSteps, pauseFlow, pullFlows, removeFlow, saveFlow, startFlow, stepElapsed, stepsText, stopFlow, flowsCached } from '../rhythm/flows';
import { fixedFor, freeSlots, refreshFixed, type FreeSlot } from '../rhythm/freetime';
import { checkIn, loadExps, loadTips, newExp, newTip, rateTip, SCENES, setExpStatus, STARS, toTip, useTip, type Exp, type Tip } from '../rhythm/tips';
import { addMood, FACES, FEELS, moodFromText, streak } from '../rhythm/mood';
import { bindToday, todayDragging, todayHtml, todayTick } from './today';
import { homeHtml, homeClick, homeInput } from './home';
import { tasksHtml, tasksClick, tasksInput, tasksLoad } from './tasks';
import { bindCal, calDragging } from '../cal/view';
import { recordsHtml, recordsClick, recordsInput, recordsKey } from './records';

export type Nav = (route: string, back?: boolean) => void;
const TABS: RTab[] = ['rhythm-home', 'rhythm-today', 'rhythm-tasks', 'rhythm-records', 'rhythm-review', 'rhythm-week', 'rhythm-quarter', 'rhythm-month', 'rhythm-flows', 'rhythm-free', 'rhythm-tips', 'rhythm-mood'];

let root: HTMLElement;
let tab: RTab = 'rhythm-home';
let msg = '';
let err = '';
let busy = false;

/* 读来的数据 */
let projs: Proj[] | null = null;
let goalsAll: Goal[] | null = null;
let flowerAll: Flower[] | null = null;
let tips: Tip[] | null = null;
let exps: Exp[] | null = null;
let slots: FreeSlot[] | null = null;
const status: { w?: boolean; m?: boolean; q?: boolean } = {};
const loading = new Set<string>();

/* 表单 */
const wk = { loaded: false, wins: ['', '', ''], problem: '', chosen: [] as string[], what: {} as Record<string, string>, next: {} as Record<string, string>, all: false };
const qf = { pick: {} as Record<string, boolean>, name: {} as Record<string, string>, measure: {} as Record<string, string> };
const mf = { loaded: false, step: 0, scores: {} as Record<string, number>, high: '', lesson: '', next: '', expName: '', expPlan: '' };
const tf = { scene: '', shown: null as Tip | null, newName: '', newHow: '', newScenes: [] as string[], newMin: 0, expName: '', expProblem: '', expPlan: '' };
let flowEdit: { id?: string; name: string; text: string } | null = null;
let moodNote = '';

let nav: Nav = () => {};
let alive = false;

/* 草稿：周复盘按周、月复盘按月、季度目标按季、流程/锦囊/心情按天（切页、关窗再开都还在） */
const DRAFT = 'lele.rb.drafts';
let draftT = 0;
let restored = '';
function draftKeys() { return { w: reviewWeek().key, m: reviewMonth().key, q: quarter().key, d: dayKey() }; }
function loadDrafts() {
  try {
    const x = JSON.parse(localStorage.getItem(DRAFT) || '{}');
    const k = draftKeys();
    const got: string[] = [];
    if (x.wk && x.wkKey === k.w) { Object.assign(wk, x.wk, { loaded: false }); got.push('周复盘'); }
    if (x.qf && x.qfKey === k.q) { Object.assign(qf, x.qf); got.push('季度目标'); }
    if (x.mf && x.mfKey === k.m) { Object.assign(mf, x.mf, { loaded: false }); got.push('月复盘'); }
    if (x.day === k.d) {
      if (x.tf) Object.assign(tf, x.tf, { shown: null });
      if (x.flowEdit) flowEdit = x.flowEdit;
      if (x.moodNote) moodNote = x.moodNote;
    }
    restored = got.join('、');
  } catch { /* 坏了就不要 */ }
}
const hasText = (o: Record<string, unknown>) => JSON.stringify(o).replace(/"[^"]*":/g, '').replace(/[\[\]{}",:0-9.\s]|true|false|null/g, '').length > 0;
function saveDrafts(now = false) {
  clearTimeout(draftT);
  const run = () => {
    const k = draftKeys();
    const out: Record<string, unknown> = { day: k.d };
    const w = { wins: wk.wins, problem: wk.problem, chosen: wk.chosen, what: wk.what, next: wk.next };
    if (hasText({ a: w.wins, b: w.problem, c: w.what })) Object.assign(out, { wk: w, wkKey: k.w });
    if (hasText({ a: qf.name, b: qf.measure }) || Object.values(qf.pick).some(Boolean)) Object.assign(out, { qf, qfKey: k.q });
    const m = { step: mf.step, scores: mf.scores, high: mf.high, lesson: mf.lesson, next: mf.next, expName: mf.expName, expPlan: mf.expPlan };
    if (hasText({ a: m.high, b: m.lesson, c: m.next, d: m.expPlan })) Object.assign(out, { mf: m, mfKey: k.m });
    const t = { ...tf, shown: null };
    if (hasText({ a: t.newName, b: t.newHow, c: t.expName, d: t.expProblem, e: t.expPlan })) out.tf = t;
    if (flowEdit && hasText({ a: flowEdit.name, b: flowEdit.text })) out.flowEdit = flowEdit;
    if (moodNote.trim()) out.moodNote = moodNote;
    try { localStorage.setItem(DRAFT, JSON.stringify(out)); } catch { /* 存不下就算了 */ }
  };
  if (now) run(); else draftT = window.setTimeout(run, 400);
}
function dropDraft(k: 'wk' | 'qf' | 'mf') {
  try { const x = JSON.parse(localStorage.getItem(DRAFT) || '{}'); delete x[k]; delete x[`${k}Key`]; localStorage.setItem(DRAFT, JSON.stringify(x)); } catch { /* 无所谓 */ }
}
loadDrafts();
window.addEventListener('pagehide', () => saveDrafts(true));

/** 挂到面板右边（host 就是 .set-body）；返回 go / unmount */
export function mountRhythm(host: HTMLElement, first: RTab, navFn: Nav) {
  root = host;
  nav = navFn;
  alive = true;
  const offToday = bindToday(root, render);
  // 2026-12-12 任务页的周/月日历：事件绑在内容区上，整页重画也不丢
  const offCal = bindCal(root, { key: 'panel', repaint: () => render(), startHead: (t) => void import('./home').then((m) => m.sayInChat(`开个头：${t}`)), openTimeline: () => nav('timeline') });
  root.addEventListener('click', (e) => void onClick(e));
  root.addEventListener('input', onInput);
  root.addEventListener('change', onInput);
  root.addEventListener('keydown', (e) => { recordsKey(e); });
  const unsub = subscribe(() => { if (!alive || todayDragging() || calDragging()) return; const ae = document.activeElement as HTMLElement | null; if (!root.contains(ae) || ae === document.body || (['rhythm-today', 'rhythm-home', 'rhythm-tasks'].includes(tab) && !ae?.matches('input,textarea'))) render(); else paintRun(); });
  const t1 = window.setInterval(() => { paintRun(); if (['rhythm-today', 'rhythm-home'].includes(tab)) todayTick(root); }, 1000);
  // 时间轴/今天的「现在」线和正在做的那块：一分钟重画一次（拖着、正在打字时不画）
  const t2 = window.setInterval(() => { if (['rhythm-today', 'rhythm-home'].includes(tab) && !todayDragging() && !(document.activeElement as HTMLElement)?.matches('input,textarea,select')) render(); }, 60_000);
  go(TABS.includes(first) ? first : 'rhythm-home');
  return {
    go: (t: RTab) => { saveDrafts(true); go(TABS.includes(t) ? t : 'rhythm-home'); },
    unmount: () => { saveDrafts(true); alive = false; unsub(); clearInterval(t1); clearInterval(t2); offToday(); offCal(); root.innerHTML = ''; },
  };
}

function go(t: RTab) {
  tab = t;
  msg = '';
  err = '';
  root.scrollTop = 0;
  render();
  void load();
}

/** 进到一页时读它要的飞书数据 */
async function load() {
  if (!rhythmReady()) return;
  const want: Record<RTab, string[]> = {
    rhythm: ['status', 'slots', 'exps'],
    'rhythm-home': ['slots'],
    'rhythm-today': ['slots'],
    'rhythm-tasks': [],
    'rhythm-records': [],
    'rhythm-review': ['status'],
    'rhythm-week': ['projs', 'week'],
    'rhythm-quarter': ['goals'],
    'rhythm-month': ['flowers', 'month'],
    'rhythm-flows': ['flows'],
    'rhythm-free': ['fixed'],
    'rhythm-tips': ['tips', 'exps'],
    'rhythm-mood': [],
    'rhythm-set': [],
  };
  if (tab === 'rhythm-tasks') void tasksLoad(render);
  await Promise.all((want[tab] || []).map((k) => fetchOne(k)));
}

async function fetchOne(k: string, force = false) {
  if (loading.has(k)) return;
  loading.add(k);
  try {
    if (k === 'status') {
      const [w, m, q] = await Promise.all([weekFilled().catch(() => localDone.week()), monthFilled().catch(() => localDone.month()), quarterFilled().catch(() => localDone.quarter())]);
      Object.assign(status, { w, m, q });
    }
    if (k === 'slots' || k === 'fixed') { if (k === 'fixed') await refreshFixed(force); slots = await freeSlots(Date.now(), { minLen: 15 }); }
    if (k === 'exps' && (force || !exps)) exps = await loadExps();
    if (k === 'tips' && (force || !tips)) tips = await loadTips(force);
    if (k === 'projs' && (force || !projs)) projs = await projects();
    if (k === 'goals' && (force || !goalsAll)) goalsAll = await goals();
    if (k === 'flowers' && (force || !flowerAll)) {
      flowerAll = await flowers();
      const last = lastFlower(flowerAll);
      for (const d of DIMS) if (!mf.scores[d]) mf.scores[d] = last[d]?.self && last[d].self > 0 ? last[d].self : 5;
    }
    if (k === 'flows') await pullFlows();
    if (k === 'week' && !wk.loaded) {
      wk.loaded = true;
      const ex = await weekExisting();
      if (ex) {
        if (!wk.wins.some(Boolean)) wk.wins = [...ex.wins, '', '', ''].slice(0, Math.max(3, ex.wins.length));
        if (!wk.problem) wk.problem = ex.problem;
        if (!wk.chosen.length) wk.chosen = ex.projIds.slice(0, 3);
      }
      const f = weekFocus();
      for (const x of f) if (wk.chosen.includes(x.id) && !wk.what[x.id]) wk.what[x.id] = x.what;
    }
    if (k === 'month' && !mf.loaded) {
      mf.loaded = true;
      const ex = await monthExisting();
      if (ex) {
        const T = (v: unknown) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : (x as { text?: string })?.text || '')).join('') : '');
        mf.high ||= T(ex.f['本月三个高光时刻']);
        mf.lesson ||= T(ex.f['本月最大教训']);
        mf.next ||= T(ex.f['下月重点']);
      }
    }
  } catch (e) {
    err = `读不到飞书：${(e as Error).message}`;
  } finally {
    loading.delete(k);
  }
  if (alive) render();
}

/* ───────── 画 ───────── */
/** 不用连飞书也能看的页（礼物版没飞书：其它页显示提示，不空白） */
const LOCAL_OK: RTab[] = ['rhythm-set', 'rhythm-mood', 'rhythm-today', 'rhythm-home', 'rhythm-tasks', 'rhythm-records'];
const TITLES: Partial<Record<RTab, string>> = { 'rhythm-review': '复盘', 'rhythm-week': '周复盘', 'rhythm-month': '生命之花 · 月复盘', 'rhythm-quarter': '季度目标', 'rhythm-flows': '流程', 'rhythm-free': '空闲时间', 'rhythm-tips': '锦囊 · 改进实验' };
function render() {
  if (!root || !alive) return;
  const c = charOf(getStore().settings.character);
  document.documentElement.style.setProperty('--accent', c.color);
  const sc = root.scrollTop;
  let html = '';
  try {
    html = rhythmReady() || LOCAL_OK.includes(tab) ? body() : `<h1>${TITLES[tab] || '乐乐面板'}</h1><div class="rb-card"><p class="rb-err">${esc(notReadyMsg())}</p><p class="rb-muted">今天、时间轴（计划）、任务、记录不用飞书也能用。</p></div>`;
  } catch (e) {
    html = `<h1>${TITLES[tab] || '乐乐面板'}</h1><p class="rb-err">这一页没画出来：${esc((e as Error).message)}</p>`;
  }
  root.innerHTML = `${html}${err ? `<p class="rb-err">${esc(err)}</p>` : ''}${msg ? `<p class="rb-msg">${esc(msg)}</p>` : ''}`;
  root.scrollTop = sc;
  paintRun();
}

const wait = (k: string) => `<p class="rb-muted">${loading.has(k) ? '正在读飞书…' : err ? '' : '正在读飞书…'}</p>`;
const field = (label: string, k: string, v: string, ph = '', area = false) =>
  `<label class="rb-field"><span>${label}</span>${area ? `<textarea data-k="${k}" placeholder="${esc(ph)}">${esc(v)}</textarea>` : `<input data-k="${k}" value="${esc(v)}" placeholder="${esc(ph)}"/>`}</label>`;

function body(): string {
  switch (tab) {
    case 'rhythm-home': return homeHtml();
    case 'rhythm-today': return todayHtml();
    case 'rhythm-tasks': return tasksHtml(nav);
    case 'rhythm-records': return recordsHtml(moodCard());
    case 'rhythm-review': return reviewTab();
    case 'rhythm-week': return weekTab();
    case 'rhythm-quarter': return quarterTab();
    case 'rhythm-month': return monthTab();
    case 'rhythm-flows': return flowsTab();
    case 'rhythm-free': return freeTab();
    case 'rhythm-tips': return tipsTab();
    case 'rhythm-mood': return recordsHtml(moodCard());
    default: return homeHtml();
  }
}

/** 复盘概览：日复盘（三句，在聊天里写）+ 周 / 月 / 季度三张状态卡 + 试验中的实验 */
function reviewTab(): string {
  const w = reviewWeek(), m = reviewMonth(), q = quarter();
  const st = (v: boolean | undefined) => (v === undefined ? '<span class="rb-muted">查一下…</span>' : v ? '<span class="rb-ok">✓ 已做</span>' : '<span class="rb-todo">还没做</span>');
  const run = (exps || []).filter((e) => e.status === '🧪 试验中');
  return `<h1>复盘</h1><p class="lead">每天三句 → 周日复盘定三个重点 → 月底看生命之花 → 季初定目标。${restored ? ` <span class="rb-ok">上次没写完的${esc(restored)}草稿帮你留着。</span>` : ''}</p>
  <div class="rb-grid">
    <div class="rb-card"><h3>日复盘 <span class="rb-tag">三句话</span></h3><span class="rb-muted">在聊天窗口里写：读今天的番茄和待办，给三句草稿</span><div class="rb-actions"><button data-say="复盘今天" class="primary">去写</button></div></div>
    <div class="rb-card"><h3>周复盘 <span class="rb-tag">${esc(w.label)}</span></h3>${st(status.w)}<div class="rb-actions"><button data-nav="review/week" class="primary">去写</button></div></div>
    <div class="rb-card"><h3>生命之花 · 月复盘 <span class="rb-tag">${esc(m.label)}</span></h3>${st(status.m)}<div class="rb-actions"><button data-nav="review/month">去打分</button></div></div>
    <div class="rb-card"><h3>季度目标 <span class="rb-tag">${esc(q.label)}</span></h3>${st(status.q)}<div class="rb-actions"><button data-nav="review/quarter">去看</button></div></div>
  </div>
  ${exps && run.length ? `<div class="rb-card"><h3>试验中的改进实验</h3><ul class="rb-list">${run.map(expLi).join('')}</ul></div>` : ''}
  <p class="rb-muted">提醒时间在 <button class="link" data-nav-back="settings/rhy#remind">设置 → 任务与节奏 → 节奏提醒</button> 里改。</p>`;
}

const slotsHtml = (l: FreeSlot[]) => (l.length ? `<ul class="rb-list">${l.map((s) => `<li class="rb-slot"><span>${hmOf(s.start)} – ${s.end - s.start >= 86400000 - 60000 || hmOf(s.end) === '00:00' ? '24:00' : hmOf(s.end)}</span><small class="rb-muted">${s.min >= 60 ? `${Math.floor(s.min / 60)} 小时${s.min % 60 ? ` ${s.min % 60} 分` : ''}` : `${s.min} 分钟`}</small></li>`).join('')}</ul>` : '<p class="rb-muted">今天剩下的时间都排满了。</p>');

const expLi = (e: Exp) => `<li><span><b>${esc(e.name)}</b> <small class="rb-muted">第 ${e.days} 天${e.plan ? ' · ' + esc(e.plan) : ''}</small></span>${e.checkedToday ? '<span class="rb-ok">今天打过卡 ✅</span>' : `<button data-exp="check" data-id="${e.id}" class="primary">打卡</button>`}</li>`;

/* 周复盘 */
function weekTab(): string {
  const w = reviewWeek();
  if (!projs) return `<h1>周复盘</h1><p class="lead">${esc(w.label)}</p>${wait('projs')}`;
  const act = projs.filter((p) => p.active || wk.chosen.includes(p.id));
  const show = wk.all ? act : act.slice(0, 40);
  const chosen = wk.chosen.map((id) => projs!.find((p) => p.id === id)).filter((p): p is Proj => !!p);
  for (const p of chosen) if (wk.next[p.id] === undefined) wk.next[p.id] = p.next;
  return `<h1>周复盘</h1><p class="lead">${esc(w.label)}。只填三件事。写到一半切到别页、关掉窗口都会自动暂存。${status.w || localDone.week() ? ' <span class="rb-ok">这周已经写过，改了再存会覆盖。</span>' : ''}</p>
  <div class="rb-card"><h3>三个 Wins</h3>${wk.wins.map((v, i) => field(`${i + 1}.`, `wk.win.${i}`, v, i === 0 ? '这周做成的事，小的也算' : '')).join('')}</div>
  <div class="rb-card"><h3>核心问题</h3>${field('', 'wk.problem', wk.problem, '这周反复卡在哪？一句话说清', true)}</div>
  <div class="rb-card"><h3>下周重点 <span class="rb-tag">最多 3 个，各挂一个项目（${chosen.length}/3）</span></h3>
    <div class="rb-chips">${show.map((p) => { const on = wk.chosen.includes(p.id); return `<button class="rb-chip ${on ? 'on' : ''}" data-wk-pick="${p.id}" ${!on && wk.chosen.length >= 3 ? 'disabled' : ''} title="${esc(p.status)}">${esc(p.name.slice(0, 24))}</button>`; }).join('')}
    ${act.length > 40 ? `<button class="rb-chip" data-wk-all>${wk.all ? '收起' : `全部 ${act.length} 个`}</button>` : ''}</div>
    ${chosen.map((p, i) => `<div class="rb-card"><h3>${i + 1}. ${esc(p.name)}</h3>${p.block ? `<p class="rb-muted">卡点：${esc(p.block.slice(0, 80))}</p>` : ''}
      ${field('下周在它上面要做到', `wk.what.${p.id}`, wk.what[p.id] || '', '比如：完成分析初稿')}
      ${field('下次番茄做什么（会更新到项目里）', `wk.next.${p.id}`, wk.next[p.id] || '', '25 分钟内能开始的一个具体动作')}</div>`).join('')}
  </div>
  <div class="rb-actions"><button class="primary big" data-save="week" ${busy ? 'disabled' : ''}>${busy ? '正在写进飞书…' : '写进周复盘'}</button></div>`;
}

/* 季度目标 */
function quarterTab(): string {
  const q = quarter();
  if (!goalsAll) return `<h1>季度目标</h1><p class="lead">${esc(q.label)}</p>${wait('goals')}`;
  const existing = quarterGoals(goalsAll, q);
  const years = goalsAll.filter((g) => g.type === '年目标' && g.status !== '已完成').sort((a, b) => a.name.localeCompare(b.name, 'zh'));
  const n = years.filter((g) => qf.pick[g.id]).length;
  return `<h1>季度目标</h1><p class="lead">${esc(q.label)}（季度按 12–2 / 3–5 / 6–8 / 9–11 月）。每个还在进行的年目标写一条这一季要到的地方，配一个能数的衡量标准。最多 5 条，其余这一季先搁置。写到一半切到别页、关掉窗口都会自动暂存。</p>
  ${existing.length ? `<div class="rb-card"><h3>这一季已经写了</h3><ul class="rb-list">${existing.map((g) => `<li><span><b>${esc(g.name)}</b> <small class="rb-muted">${esc(g.measure || '还没写衡量标准')}</small></span></li>`).join('')}</ul></div>` : ''}
  <h2>选这一季要推的（${n}/5）</h2>
  ${years.length ? years.map((g) => { const on = !!qf.pick[g.id]; return `<div class="rb-card"><h3>${esc(g.name)} <span class="rb-tag">${esc(g.dim)}${g.status === '已搁置' ? ' · 上季搁置' : ''}</span>
    <button class="rb-chip ${on ? 'on' : ''}" data-q-pick="${g.id}" ${!on && n >= 5 ? 'disabled' : ''} style="margin-left:auto">${on ? '这一季推' : '先搁置'}</button></h3>
    ${on ? field('这一季做到哪一步', `q.name.${g.id}`, qf.name[g.id] || '', '比如：论文初稿投出') + field('怎么数（衡量标准）', `q.measure.${g.id}`, qf.measure[g.id] || '', '比如：投出 1 篇；每周 ≥3 次运动') : ''}</div>`; }).join('') : '<p class="rb-muted">愿景目标表里没有在进行的年目标。</p>'}
  <div class="rb-actions"><button class="primary big" data-save="quarter" ${busy || !n ? 'disabled' : ''}>${busy ? '正在写进飞书…' : '定下来'}</button></div>`;
}

/* 生命之花 + 月复盘 */
function monthTab(): string {
  const m = reviewMonth();
  if (!flowerAll) return `<h1>生命之花 · 月复盘</h1><p class="lead">${esc(m.label)}</p>${wait('flowers')}`;
  const last = lastFlower(flowerAll, m.start);
  const exp = (d: string) => (last[d]?.expect && last[d].expect > 0 ? last[d].expect : 7);
  const gap = (d: string) => exp(d) - (mf.scores[d] || 5);
  const worst = DIMS.reduce((a, b) => (gap(b) > gap(a) ? b : a), DIMS[0]);
  if (!mf.expName || /^[^：]+：$/.test(mf.expName)) mf.expName = `${worst}：`;
  return `<h1>生命之花 · 月复盘</h1><p class="lead">${esc(m.label)}（20 号以后复盘本月，之前补上个月）。凭感觉给八个维度打分，1 到 10。写到一半切到别页、关掉窗口都会自动暂存。${status.m || localDone.month() ? ' <span class="rb-ok">这个月已经写过，再存会更新。</span>' : ''}</p>
  <div class="rb-card">${DIMS.map((d) => `<div class="rb-score ${d === worst ? 'worst' : ''}"><b style="text-align:left;color:var(--ink)">${d}</b><input type="range" min="1" max="10" step="1" value="${mf.scores[d] || 5}" data-k="m.score.${d}"/><b id="rbS_${d}">${mf.scores[d] || 5}</b><small class="rb-muted">期望 ${exp(d)}${last[d] ? ` · 上次 ${last[d].self}` : ''}</small></div>`).join('')}
  <p class="rb-muted">差距最大：<b>${worst}</b>（期望 ${exp(worst)}，自评 ${mf.scores[worst] || 5}）。下个月给它一个小实验。</p></div>
  <div class="rb-card"><h3>月复盘</h3>
    ${field('本月三个高光时刻', 'm.high', mf.high, '1. \n2. \n3. ', true)}
    ${field('本月最大教训', 'm.lesson', mf.lesson, '', true)}
    ${field('下月重点', 'm.next', mf.next, '', true)}</div>
  <div class="rb-card"><h3>改进实验 <span class="rb-tag">针对「${worst}」，不想开就把名字清空</span></h3>
    ${field('实验名字', 'm.expName', mf.expName, '')}
    ${field('具体怎么做（做几天）', 'm.expPlan', mf.expPlan, '比如：每天 22:30 手机放客厅，试 14 天', true)}</div>
  <div class="rb-actions"><button class="primary big" data-save="month" ${busy ? 'disabled' : ''}>${busy ? '正在写进飞书…' : '写进飞书'}</button></div>`;
}

/* 流程 */
function flowsTab(): string {
  const run = rb().run;
  const fl = flowsCached();
  let h = '<h1>流程</h1><p class="lead">飞书「流程库」里的固定流程（手机上建的也在）。点「开始」后一步一计时，桌宠头上也会挂着当前这一步。</p>';
  if (run) {
    const s = run.steps[run.i];
    h += `<div class="rb-card rb-run"><div class="rb-muted">${esc(run.name)} · 第 ${run.i + 1}/${run.steps.length} 步</div><div class="rb-big">${esc(s.title)}</div>${s.detail ? `<p>${esc(s.detail)}</p>` : ''}
      <div class="rb-time" id="rbRunT"></div><div class="rb-bar"><i id="rbRunBar"></i></div>
      <ol class="rb-steps">${run.steps.map((x, i) => `<li class="${i < run.i ? 'done' : i === run.i ? 'cur' : ''}">${i + 1}. ${esc(x.title)} <small>${x.minutes} 分${i < run.i && run.spent[i] != null ? ` · 用了 ${fmtMs(run.spent[i])}` : ''}</small></li>`).join('')}</ol>
      <div class="rb-actions" style="justify-content:center"><button data-run="back" ${run.i ? '' : 'disabled'}>◀ 上一步</button><button data-run="pause">${run.pausedAt ? '▶ 继续' : '⏸ 暂停'}</button><button data-run="next" class="primary big">✓ ${run.i + 1 >= run.steps.length ? '走完' : '下一步'}</button><button data-run="stop" class="danger">结束</button></div></div>`;
  }
  if (flowEdit) {
    h += `<div class="rb-card"><h3>${flowEdit.id ? '改流程' : '新流程'}</h3>${field('名字', 'fe.name', flowEdit.name, '比如：晨间仪式')}
      ${field('步骤（一行一步：标题|分钟|说明）', 'fe.text', flowEdit.text, '喝一杯温水|2|\n478 呼吸三轮|2|吸 4 秒，屏 7 秒，呼 8 秒', true)}
      <div class="rb-actions"><button class="primary" data-flow="save" ${busy ? 'disabled' : ''}>存进流程库</button><button data-flow="cancel">取消</button></div></div>`;
  } else h += '<div class="rb-actions" style="margin:0 0 12px"><button data-flow="new">＋ 新流程</button><button data-flow="pull">从飞书刷新</button></div>';
  h += loading.has('flows') && !fl.length ? wait('flows') : fl.length ? fl.map((f) => `<div class="rb-card"><h3>${esc(f.name)} <span class="rb-tag">${f.steps.length} 步 · ${f.steps.reduce((a, s) => a + s.minutes, 0)} 分钟 · 用过 ${f.uses} 次${f.source ? ' · ' + esc(f.source) : ''}</span></h3>
    <p class="rb-muted">${f.steps.map((s) => esc(s.title)).join(' → ')}</p>
    <div class="rb-actions"><button class="primary" data-flow="start" data-id="${esc(f.id)}" ${run ? 'disabled' : ''}>开始</button><button data-flow="edit" data-id="${esc(f.id)}">改</button><button class="danger" data-flow="del" data-id="${esc(f.id)}">停用</button></div></div>`).join('') : '<p class="rb-muted">流程库里还没有流程。</p>';
  return h;
}

/** 跑流程的计时（每秒只改两个元素，不重画） */
function paintRun() {
  const run = rb().run;
  const t = root?.querySelector('#rbRunT');
  if (!run || !t) return;
  const el = stepElapsed(run);
  const lim = run.steps[run.i].minutes * 60000;
  t.textContent = `${fmtMs(el)} / ${run.steps[run.i].minutes}:00`;
  const bar = root.querySelector('#rbRunBar') as HTMLElement | null;
  if (bar) { bar.style.width = `${Math.min(100, (el / lim) * 100)}%`; bar.classList.toggle('over', el > lim); }
}

/* 空闲时间 */
function freeTab(): string {
  const rows = rb().fixed || [];
  const today = fixedFor(Date.now());
  return `<h1>空闲时间</h1><p class="lead">飞书「固定时间」表（睡眠、吃饭、通勤、固定日程）+ 今天有具体时间的待办/日程，算出今天还空着的时间。「帮我安排今天」也按这个排。</p>
  <div class="rb-card"><h3>今天空着的 <span class="rb-tag">≥ 15 分钟</span></h3>${slots ? slotsHtml(slots) : wait('fixed')}</div>
  <div class="rb-card"><h3>今天用到的固定时间 <span class="rb-tag">${rows.length ? `表里共 ${rows.length} 条${rb().fixedAt ? ' · ' + hmOf(rb().fixedAt!) + ' 读的' : ''}` : '表里没读到，先用默认值'}</span></h3>
    <ul class="rb-list">${today.map((r) => `<li><span><b>${esc(r.name)}</b> ${esc(r.start)}–${esc(r.end)}</span><small class="rb-muted">${esc(r.type)}${r.days.length ? ' · ' + esc(r.days.join('')) : ' · 每天'}</small></li>`).join('')}</ul>
    <div class="rb-actions"><button data-free="pull">从飞书刷新</button></div><p class="rb-muted">要改固定时间，在飞书表里改或在手机「小乐 → 固定时间」里改，这里点刷新。</p></div>`;
}

/* 锦囊和改进实验 */
function tipsTab(): string {
  let h = '<h1>锦囊 · 改进实验</h1><p class="lead">卡住时按场景递一条锦囊，用完点好用/没用调星级；改进实验每天打卡，有效的沉淀成锦囊。聊天里说「卡住了」「想刷手机」也会递锦囊。</p>';
  h += `<div class="rb-card"><h3>🎒 现在是什么情况？</h3><div class="rb-chips">${SCENES.map((s) => `<button class="rb-chip ${tf.scene === s ? 'on' : ''}" data-scene="${esc(s)}">${esc(s)}</button>`).join('')}</div>`;
  if (!tips) h += wait('tips');
  else {
    const l = (tf.scene ? tips.filter((t) => t.scenes.includes(tf.scene)) : tips).slice().sort((a, b) => b.stars - a.stars || b.uses - a.uses);
    h += l.length ? `<ul class="rb-list">${l.map((t) => `<li><span><b>${esc(t.name)}</b> ${t.stars ? STARS[t.stars - 1] : '<small class="rb-muted">没评过</small>'} <small class="rb-muted">用过 ${t.uses} 次${t.minutes ? ` · ${t.minutes} 分钟` : ''}</small><br/><span class="rb-how">${esc(t.how)}</span></span>
      <button data-tip="use" data-id="${t.id}">用它</button><button data-tip="good" data-id="${t.id}">👍 好用</button><button data-tip="bad" data-id="${t.id}">👎 没用</button></li>`).join('')}</ul>` : '<p class="rb-muted">这个情况还没有锦囊。</p>';
    h += `<details><summary>＋ 加一个锦囊</summary>${field('锦囊名称', 'tf.newName', tf.newName)}${field('具体做法', 'tf.newHow', tf.newHow, '', true)}
      <div class="rb-chips">${SCENES.map((s) => `<button class="rb-chip ${tf.newScenes.includes(s) ? 'on' : ''}" data-newscene="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      ${field('大概几分钟（可不填）', 'tf.newMin', tf.newMin ? String(tf.newMin) : '')}<div class="rb-actions"><button class="primary" data-tip="add">存到锦囊库</button></div></details>`;
  }
  h += '</div>';
  h += '<div class="rb-card"><h3>🧪 改进实验</h3>';
  if (!exps) h += wait('exps');
  else {
    const run = exps.filter((e) => e.status === '🧪 试验中');
    const ideas = exps.filter((e) => e.status === '💡 想法' || !e.status);
    h += run.length ? `<ul class="rb-list">${run.map((e) => `${expLi(e).replace('</li>', '')}<button data-exp="tip" data-id="${e.id}">🧘 沉淀为锦囊</button><button data-exp="ok" data-id="${e.id}">✅ 已验证</button><button data-exp="drop" data-id="${e.id}">🗑️ 废弃</button></li>`).join('')}</ul>` : '<p class="rb-muted">现在没有试验中的实验。</p>';
    if (ideas.length) h += `<h3 style="margin-top:12px">💡 想法</h3><ul class="rb-list">${ideas.map((e) => `<li><span>${esc(e.name)}</span><button data-exp="start" data-id="${e.id}">开始试</button></li>`).join('')}</ul>`;
    h += `<details><summary>＋ 新实验</summary>${field('实验名称', 'tf.expName', tf.expName)}${field('针对问题', 'tf.expProblem', tf.expProblem)}${field('具体方案', 'tf.expPlan', tf.expPlan, '', true)}<div class="rb-actions"><button class="primary" data-exp="new">开始试验</button></div></details>`;
  }
  return h + '</div>';
}

/* 心情（放在「记录」页里） */
function moodCard(): string {
  const ms = (rb().moods || []).slice(-8).reverse();
  return `<div class="rb-card" id="rec-mood"><h3>😊 心情 <span class="rb-tag">${streak() ? `连续 ${streak()} 天` : ''}</span></h3>
  <div class="rb-mood-faces">${FACES.map((f, i) => `<button data-mood="${i + 1}">${f}</button>`).join('')}</div>
  ${field('一句话', 'mood.note', moodNote, '有点烦 6 / 开心 9 / 心情 3')}<div class="rb-chips">${FEELS.map((f) => `<button class="rb-chip" data-feel="${f}">${f}</button>`).join('')}</div>
  <div class="rb-actions"><button class="primary" data-mood="text">＋ 记一条</button></div>
  ${ms.length ? `<ul class="rb-list">${ms.map((m) => `<li><span>${FACES[Math.max(1, m.level) - 1]} ${esc(m.feels.join('、'))} ${esc(m.note)}</span><small class="rb-muted">${new Date(m.at).toLocaleString()}</small></li>`).join('')}</ul>` : '<p class="rb-muted">这台电脑上还没记过。</p>'}</div>`;
}

/* ───────── 输入 ───────── */
function onInput(e: Event) {
  const t = e.target as HTMLInputElement;
  const k = t.dataset.k;
  if (homeInput(e) || recordsInput(e) || tasksInput(e)) return;
  if (!k) return;
  saveDrafts();
  const v = t.value;
  const [a, b, c] = k.split('.');
  if (a === 'wk') {
    if (b === 'win') wk.wins[+c] = v;
    else if (b === 'problem') wk.problem = v;
    else if (b === 'what') wk.what[c] = v;
    else if (b === 'next') wk.next[c] = v;
  } else if (a === 'q') (b === 'name' ? qf.name : qf.measure)[c] = v;
  else if (a === 'm') {
    if (b === 'score') { mf.scores[c] = +v; const s = root.querySelector(`#rbS_${c}`); if (s) s.textContent = v; if (e.type === 'change') render(); }
    else (mf as unknown as Record<string, string>)[b] = v;
  } else if (a === 'tf') (tf as unknown as Record<string, string | number>)[b] = b === 'newMin' ? +v || 0 : v;
  else if (a === 'fe' && flowEdit) (flowEdit as unknown as Record<string, string>)[b] = v;
  else if (a === 'mood') moodNote = v;
}

async function act(label: string, fn: () => Promise<unknown>, after?: () => void) {
  busy = true; err = ''; msg = '';
  render();
  try {
    await fn();
    msg = label;
    after?.();
  } catch (e) {
    err = `没写进去：${(e as Error).message}`;
  } finally {
    busy = false;
    render();
  }
}

async function onClick(e: MouseEvent) {
  const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
  if (!b || b.disabled) return;
  const d = b.dataset;
  saveDrafts();
  if (d.nav) return nav(d.nav);
  if (d.navBack) return nav(d.navBack, true);
  if (d.say) { const { sayInChat } = await import('./home'); return sayInChat(d.say); }
  if (await homeClick(b, render, nav)) return;
  if (await tasksClick(b, render, nav)) return;
  if (await recordsClick(b, render)) return;
  // 周复盘
  if (d.wkPick) { const id = d.wkPick; wk.chosen = wk.chosen.includes(id) ? wk.chosen.filter((x) => x !== id) : [...wk.chosen, id].slice(0, 3); return render(); }
  if ('wkAll' in d) { wk.all = !wk.all; return render(); }
  if (d.save === 'week' && projs) {
    const focus = wk.chosen.map((id) => projs!.find((p) => p.id === id)).filter((p): p is Proj => !!p).map((p) => ({ proj: p, what: wk.what[p.id] || '', next: wk.next[p.id] ?? p.next }));
    if (!wk.wins.some((x) => x.trim())) { err = '先写至少一个 Win'; return render(); }
    if (focus.some((f) => !f.next.trim())) { err = '每个重点项目写一个「下次番茄做什么」'; return render(); }
    return act('周复盘写好了，三个项目的「下次番茄做什么」也更新了 ✓', () => saveWeek({ wins: wk.wins, problem: wk.problem, focus }), () => { dropDraft('wk'); status.w = true; projs = null; void fetchOne('projs', true); });
  }
  // 季度
  if (d.qPick) { qf.pick[d.qPick] = !qf.pick[d.qPick]; return render(); }
  if (d.save === 'quarter' && goalsAll) {
    const all = goalsAll;
    const years = all.filter((g) => g.type === '年目标' && g.status !== '已完成');
    const items = years.filter((g) => qf.pick[g.id]).map((g) => ({ goal: g, name: (qf.name[g.id] || '').trim(), measure: (qf.measure[g.id] || '').trim() }));
    if (items.some((x) => !x.name)) { err = '选了的年目标都要写「这一季做到哪一步」'; return render(); }
    const shelve = years.filter((g) => !qf.pick[g.id] && g.status === '进行中');
    if (!confirm(`写 ${items.length} 条季度目标${shelve.length ? `，另外 ${shelve.length} 个年目标这一季标「已搁置」` : ''}？`)) return;
    return act('季度目标定下来了 ✓', () => saveQuarter(items, shelve, all), () => { dropDraft('qf'); Object.assign(qf, { pick: {}, name: {}, measure: {} }); status.q = true; goalsAll = null; void fetchOne('goals', true); });
  }
  // 月
  if (d.save === 'month' && flowerAll) {
    const all = flowerAll;
    const last = lastFlower(all);
    const gap = (x: string) => (last[x]?.expect && last[x].expect > 0 ? last[x].expect : 7) - (mf.scores[x] || 5);
    const worst = DIMS.reduce((a, c) => (gap(c) > gap(a) ? c : a), DIMS[0]);
    const name = mf.expName.trim();
    const exp = name && name !== `${worst}：` ? { dim: worst, name, plan: mf.expPlan } : null;
    return act(`生命之花和月复盘写好了${exp ? '，改进实验也开了' : ''} ✓`, () => saveMonth({ scores: { ...mf.scores }, highlights: mf.high, lesson: mf.lesson, next: mf.next, exp }, all), () => { dropDraft('mf'); status.m = true; flowerAll = null; exps = null; });
  }
  // 流程
  if (d.flow === 'new') { flowEdit = { name: '', text: '' }; return render(); }
  if (d.flow === 'cancel') { flowEdit = null; return render(); }
  if (d.flow === 'pull') return void fetchOne('flows', true);
  if (d.flow === 'edit') { const f = flowsCached().find((x) => x.id === d.id); if (f) flowEdit = { id: f.id, name: f.name, text: stepsText(f.steps) }; return render(); }
  if (d.flow === 'save' && flowEdit) { const fe = flowEdit; return act('存进流程库了 ✓', () => saveFlow(fe.name, parseSteps(fe.text), { id: fe.id, source: '自建' }), () => { flowEdit = null; }); }
  if (d.flow === 'del') { const f = flowsCached().find((x) => x.id === d.id); if (f && confirm(`停用「${f.name}」？`)) return act('停用了', () => removeFlow(f)); return; }
  if (d.flow === 'start') { const f = flowsCached().find((x) => x.id === d.id); if (f) { await startFlow(f); render(); } return; }
  if (d.run === 'next') { const r = await nextStep(); if (r === 'done') msg = '流程走完啦 🎉'; return render(); }
  if (d.run === 'back') { await nextStep(true); return render(); }
  if (d.run === 'pause') { await pauseFlow(); return render(); }
  if (d.run === 'stop') { await stopFlow(); return render(); }
  // 空闲时间
  if (d.free === 'pull') { slots = null; render(); return void fetchOne('fixed', true); }
  // 锦囊
  if (d.scene) { tf.scene = tf.scene === d.scene ? '' : d.scene; return render(); }
  if (d.newscene) { const s = d.newscene; tf.newScenes = tf.newScenes.includes(s) ? tf.newScenes.filter((x) => x !== s) : [...tf.newScenes, s]; return render(); }
  if (d.tip) {
    const t = tips?.find((x) => x.id === d.id);
    if (d.tip === 'add') {
      if (!tf.newName.trim()) { err = '锦囊要有个名字'; return render(); }
      return act('存进锦囊库了 ✓', () => newTip(tf.newName, tf.newHow, tf.newScenes, tf.newMin), () => { Object.assign(tf, { newName: '', newHow: '', newScenes: [], newMin: 0 }); tips = null; void fetchOne('tips', true); });
    }
    if (!t) return;
    if (d.tip === 'use') return act(`用了「${t.name}」，用完回来点好用/没用`, () => useTip(t), () => { tips = tips!.map((x) => (x.id === t.id ? { ...x, uses: x.uses + 1 } : x)); });
    return act(d.tip === 'good' ? `「${t.name}」+1 星` : `「${t.name}」-1 星`, async () => { const s = await rateTip(t, d.tip === 'good' ? 1 : -1); tips = tips!.map((x) => (x.id === t.id ? { ...x, stars: s } : x)); });
  }
  // 改进实验
  if (d.exp) {
    const x = exps?.find((y) => y.id === d.id);
    if (d.exp === 'new') {
      if (!tf.expName.trim()) { err = '实验要有个名字'; return render(); }
      return act('新实验开始了 ✓', () => newExp(tf.expName, tf.expProblem, tf.expPlan), () => { Object.assign(tf, { expName: '', expProblem: '', expPlan: '' }); exps = null; void fetchOne('exps', true); });
    }
    if (!x) return;
    const reload = () => { exps = null; void fetchOne('exps', true); };
    if (d.exp === 'check') return act(`「${x.name}」打卡了，第 ${x.days + 1} 天 ✅`, () => checkIn(x), reload);
    if (d.exp === 'tip') return act(`「${x.name}」沉淀成锦囊了`, () => toTip(x, tf.scene ? [tf.scene] : [], 0), () => { reload(); tips = null; });
    if (d.exp === 'ok') return act(`「${x.name}」标为已验证`, () => setExpStatus(x, '✅ 已验证'), reload);
    if (d.exp === 'drop') return act(`「${x.name}」标为废弃`, () => setExpStatus(x, '🗑️ 废弃'), reload);
    if (d.exp === 'start') return act(`「${x.name}」开始试验`, () => setExpStatus(x, '🧪 试验中'), reload);
  }
  // 心情
  if (d.feel) { moodNote = `${moodNote} ${d.feel}`.trim(); return render(); }
  if (d.mood === 'text') {
    const v = moodNote.trim();
    if (!v) return;
    const r = await moodFromText(/^(心情|情绪)/.test(v) ? v : `心情 ${v}`);
    msg = r || '没看懂，换个说法？比如「有点烦 6」';
    moodNote = '';
    return render();
  }
  if (d.mood) { const lv = +d.mood; const r = await addMood(lv, [], ''); msg = `${FACES[lv - 1]} 记下了${r.ok ? '' : '（' + r.msg + '）'}`; return render(); }
}
