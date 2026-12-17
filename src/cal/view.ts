/**
 * 胶囊周/月日历（2026-12-12）：胶囊展开、面板「任务」页共用这一份。
 * calHtml(key) 只出 HTML；bindCal(el, host) 把点击 / 拖动 / 输入绑在一个不会被换掉的外层上（面板整页重画也不丢）。
 * 周视图：七列 + 当天栏 + 7:00–23:00 时间格（15 分对齐）+ 右侧未排期；月视图：6×7，每格前两件 +N，单击右侧出当天清单，双击跳那一周。
 */
import './cal.css';
import { cancelTodo, completeTodo, postponeTodo, saveTodo, startPomo } from '../actions';
import { parseRules } from '../assistant/parser';
import { getStore, isOpenTodo, mutate, nowMs, type CalRepeat, type StoreData, type TodoItem } from '../store';
import { esc } from '../util';
import {
  addDays, clashFixed, DAY, day0, dkey, everyName, fromKey, guessRepeat, hm, KIND_NAME, kindOf, layoutDay, looseTodos, minOf, moveToDay,
  newFixed, occurrences, plansIn, restore, setDateOnly, setTime, snap, stripEnd, timedSpan, WD, weekStart, type CalKind, type Occ,
} from './model';

export type CalKey = 'cap' | 'panel';
export interface CalHost {
  key: CalKey;
  /** 重画（胶囊：只换日历那块；面板：整页 render） */
  repaint(): void;
  /** 胶囊：收回 */
  close?(): void;
  /** 开个头（拆第一步）：走聊天 */
  startHead(title: string): void;
  /** 月视图当天清单里「去时间轴」 */
  openTimeline?(): void;
}

const H0 = 7, H1 = 23;                  // 时间格 7:00–23:00
const SLOT = { cap: 9, panel: 12 };     // 每 15 分钟多高（px）
const BAR_MAX = { cap: 2, panel: 3 };   // 当天栏放几张，多了 +N
const HIDEABLE: Array<Exclude<CalKind, 'loose'>> = ['fixed', 'timed', 'dated', 'deadline', 'plan'];

interface St {
  anchor: number;
  sel: { id: string; day: number; x: number; y: number } | null;
  add: { day: number; min: number | null; mode: 'fixed' | 'timed' | 'dated'; x: number; y: number } | null;
  dayOpen: number | null;
  expand: string;
  showMenu: boolean;
  clash: { id: string; s: number; e: number; before: ReturnType<typeof snap>; fx: Occ } | null;
  toast: { text: string; until: number; undo?: () => Promise<void> } | null;
  scroll: number | null;
  msg: string;
}
const ST: Record<CalKey, St> = {
  cap: { anchor: 0, sel: null, add: null, dayOpen: null, expand: '', showMenu: false, clash: null, toast: null, scroll: null, msg: '' },
  panel: { anchor: 0, sel: null, add: null, dayOpen: null, expand: '', showMenu: false, clash: null, toast: null, scroll: null, msg: '' },
};
const stOf = (k: CalKey) => { const s = ST[k]; if (!s.anchor) s.anchor = day0(nowMs()); return s; };

const viewOf = (d: StoreData) => d.settings.calView || 'week';
const hidden = (d: StoreData) => new Set(d.settings.calHide || []);
const sunday = (d: StoreData) => !!d.settings.calSunday;
const findTodo = (d: StoreData, id: string) => d.todos.find((t) => t.id === id) || (d.fixed || []).find((t) => t.id === id);
const md = (ms: number) => { const x = new Date(ms); return `${x.getMonth() + 1}/${x.getDate()}`; };
const wdName = (ms: number) => `周${WD[new Date(ms).getDay()]}`;
const isDone = (t: TodoItem) => t.status === '已完成';
/** 截止：前 3 天变橙，过了变红 */
function dlClass(t: TodoItem, now: number) {
  if (isDone(t)) return 'done';
  const left = day0(t.due!) - day0(now);
  return left < 0 ? 'late' : left <= 3 ? 'soon' : '';
}

/* ───────── 画 ───────── */

export function calHtml(key: CalKey, d: StoreData = getStore()): string {
  const st = stOf(key);
  const view = viewOf(d);
  const now = nowMs();
  const hid = hidden(d);
  const sun = sunday(d);
  let title = '', body = '';
  if (view === 'week') {
    const ws = weekStart(st.anchor, sun);
    const we = addDays(ws, 7);
    const a = new Date(ws), b = new Date(we - DAY);
    title = a.getMonth() === b.getMonth() ? `${a.getFullYear()}年${a.getMonth() + 1}月 ${a.getDate()}–${b.getDate()}日` : `${a.getMonth() + 1}/${a.getDate()} – ${b.getMonth() + 1}/${b.getDate()}`;
    body = weekBody(key, d, ws, now, hid);
  } else {
    const a = new Date(st.anchor);
    title = `${a.getFullYear()}年${a.getMonth() + 1}月`;
    body = monthBody(key, d, now, hid);
  }
  const miss = d.lastSync.calMissing?.length ? `<div class="cal-warn" title="设置 → 任务与节奏 → 日历">飞书「计划」表缺「${esc(d.lastSync.calMissing.join('」「'))}」列，固定日程先存在本机</div>` : '';
  const menu = st.showMenu ? `<div class="cal-menu" data-cal-stop>${HIDEABLE.map((k) => `<label><input type="checkbox" data-cal-hide="${k}" ${hid.has(k) ? '' : 'checked'}/> <i class="cal-dot k-${k}"></i>${KIND_NAME[k]}</label>`).join('')}<label><input type="checkbox" data-cal-sun ${sun ? 'checked' : ''}/> 周日开头</label></div>` : '';
  return `<div class="cal cal-${key} cal-v-${view}" data-cal-root="${key}">
    <div class="cal-top">
      <button class="cal-b" data-cal="prev" title="上一${view === 'week' ? '周' : '个月'}">‹</button><button class="cal-b" data-cal="next" title="下一${view === 'week' ? '周' : '个月'}">›</button>
      <button class="cal-b" data-cal="today">今天</button>
      <b class="cal-title">${esc(title)}</b>
      <span class="cal-seg"><button class="${view === 'week' ? 'on' : ''}" data-cal="v-week">周</button><button class="${view === 'month' ? 'on' : ''}" data-cal="v-month">月</button></span>
      <button class="cal-b" data-cal="add" title="新增：固定日程 / 定时间 / 只定日期">＋</button>
      <button class="cal-b ${hid.size ? 'on' : ''}" data-cal="menu" title="显示哪几类">👁</button>
      ${key === 'cap' ? '<button class="cal-b" data-cal="close" title="收回（Esc）">✕</button>' : ''}
    </div>
    ${menu}${miss}
    ${body}
    ${popHtml(key, d, now)}
    ${st.toast && st.toast.until > now ? `<div class="cal-toast" data-cal-stop><span>${esc(st.toast.text)}</span>${st.toast.undo ? '<button data-cal="undo">撤销</button>' : ''}</div>` : ''}
  </div>`;
}

function chip(o: Occ, now: number, extra = '') {
  const t = o.t;
  const k = o.kind;
  const ico = k === 'deadline' ? '🚩' : k === 'fixed' ? '' : isDone(t) ? '●' : '○';
  const tm = o.s != null ? `<em>${hm(o.s)}</em>` : '';
  const cls = `cal-chip k-${k} ${isDone(t) ? 'done' : ''} ${k === 'deadline' ? dlClass(t, now) : ''} ${extra}`;
  const drag = k !== 'fixed' && !isDone(t) ? `data-drag="${esc(t.id)}"` : '';
  return `<div class="${cls}" ${drag} data-cal-item="${esc(t.id)}" data-day="${dkey(o.day)}" title="${esc(t.title)}">${ico ? `<i>${ico}</i>` : ''}${tm}<span>${esc(t.title)}</span></div>`;
}

function plansStrip(d: StoreData, a: number, b: number, month: boolean, hid: Set<string>) {
  if (hid.has('plan')) return '';
  const ps = plansIn(d, a, b, month);
  return `<div class="cal-plans"><b>${month ? '本月计划' : '本周计划'}</b>${ps.length ? ps.map((t) => `<span class="cal-plan" data-cal-item="${esc(t.id)}" data-day="${dkey(a)}" title="${esc(t.title)}">${esc(t.title)}</span>`).join('') : '<span class="cal-muted">没有</span>'}</div>`;
}

function looseSide(key: CalKey, d: StoreData) {
  const xs = looseTodos(d);
  return `<aside class="cal-side" data-drop="side"><div class="cal-side-h">未排期 ${xs.length}</div>
    <div class="cal-side-list">${xs.length ? xs.map((t) => `<div class="cal-chip k-loose" data-drag="${esc(t.id)}" data-cal-item="${esc(t.id)}" data-day="" title="${esc(t.title)}"><span>${esc(t.title)}</span></div>`).join('') : '<p class="cal-muted">没有。拖到这里 = 清掉日期</p>'}</div>
    ${key === 'panel' ? '<p class="cal-muted cal-tip">拖进当天栏 = 定日期，拖进时间格 = 定时间</p>' : ''}</aside>`;
}

function weekBody(key: CalKey, d: StoreData, ws: number, now: number, hid: Set<string>) {
  const st = stOf(key);
  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const occ = occurrences(d, ws, addDays(ws, 7)).filter((o) => !hid.has(o.kind));
  const today = day0(now);
  const slot = SLOT[key];
  const H = ((H1 - H0) * 60 / 15) * slot;
  const y = (min: number) => ((Math.max(H0 * 60, Math.min(H1 * 60, min)) - H0 * 60) / 15) * slot;
  const head = days.map((dd) => `<div class="cal-dh ${dd === today ? 'today' : ''}" data-day="${dkey(dd)}"><b>${wdName(dd)}</b> ${md(dd)}</div>`).join('');
  const bar = days.map((dd) => {
    const k = dkey(dd);
    const xs = occ.filter((o) => o.day === dd && (o.kind === 'dated' || o.kind === 'deadline'));
    xs.sort((a, b) => (a.kind === 'deadline' ? -1 : 0) - (b.kind === 'deadline' ? -1 : 0) || Number(isDone(a.t)) - Number(isDone(b.t)));
    const max = st.expand === k ? 99 : BAR_MAX[key];
    const more = xs.length - max;
    return `<div class="cal-bar ${dd === today ? 'today' : ''}" data-drop="day" data-day="${k}">${xs.slice(0, Math.max(0, max)).map((o) => chip(o, now)).join('')}${more > 0 ? `<button class="cal-more" data-cal="expand" data-day="${k}">+${more}</button>` : st.expand === k && xs.length > BAR_MAX[key] ? `<button class="cal-more" data-cal="expand" data-day="">收起</button>` : ''}</div>`;
  }).join('');
  let hours = '';
  for (let h = H0; h <= H1; h++) hours += `<div class="cal-hr" style="top:${y(h * 60)}px"><span>${h}:00</span></div>`;
  const cols = days.map((dd) => {
    const xs = occ.filter((o) => o.day === dd && o.s != null);
    const lay = layoutDay(xs);
    const blocks = xs.map((o) => {
      const L = lay.get(o.key) || { lane: 0, lanes: 1, ovl: false };
      const top = y(minOf(o.s!));
      const endMin = day0(o.e!) > dd ? 24 * 60 : minOf(o.e!);
      const h = Math.max(slot * 1.4, y(endMin) - top);
      const t = o.t;
      const drag = o.kind !== 'fixed' && !isDone(t) ? `data-drag="${esc(t.id)}"` : '';
      return `<div class="cal-blk k-${o.kind} ${L.ovl ? 'ovl' : ''} ${isDone(t) ? 'done' : ''}" ${drag} data-cal-item="${esc(t.id)}" data-day="${dkey(dd)}" style="top:${top}px;height:${h}px;left:calc(${(L.lane / L.lanes) * 100}% + 1px);width:calc(${100 / L.lanes}% - 2px)" title="${esc(`${hm(o.s!)}–${hm(o.e!)} ${t.title}`)}"><em>${hm(o.s!)}</em> ${esc(t.title)}</div>`;
    }).join('');
    const nowLine = dd === today && minOf(now) >= H0 * 60 && minOf(now) <= H1 * 60 ? `<div class="cal-now" style="top:${y(minOf(now))}px"></div>` : '';
    return `<div class="cal-col ${dd === today ? 'today' : ''}" data-drop="time" data-day="${dkey(dd)}">${blocks}${nowLine}</div>`;
  }).join('');
  return `<div class="cal-body"><div class="cal-main">
    ${plansStrip(d, ws, addDays(ws, 7), false, hid)}
    <div class="cal-row cal-heads"><div class="cal-gut"></div>${head}</div>
    <div class="cal-row cal-bars"><div class="cal-gut">当天</div>${bar}</div>
    <div class="cal-grid" data-cal-scroll><div class="cal-grid-in" style="height:${H}px"><div class="cal-hours">${hours}</div><div class="cal-gut"></div>${cols}</div></div>
  </div>${looseSide(key, d)}</div>`;
}

function monthBody(key: CalKey, d: StoreData, now: number, hid: Set<string>) {
  const st = stOf(key);
  const a = new Date(st.anchor);
  const m0 = new Date(a.getFullYear(), a.getMonth(), 1).getTime();
  const m1 = new Date(a.getFullYear(), a.getMonth() + 1, 1).getTime();
  const gs = weekStart(m0, sunday(d));
  const occ = occurrences(d, gs, addDays(gs, 42)).filter((o) => !hid.has(o.kind));
  const today = day0(now);
  const heads = Array.from({ length: 7 }, (_, i) => `<div class="cal-mh">${wdName(addDays(gs, i))}</div>`).join('');
  const cells = Array.from({ length: 42 }, (_, i) => {
    const dd = addDays(gs, i);
    const xs = occ.filter((o) => o.day === dd);
    const mins = xs.filter((o) => o.s != null).reduce((s, o) => s + (o.e! - o.s!) / 60000, 0);
    const dl = xs.find((o) => o.kind === 'deadline' && !isDone(o.t));
    const list = xs.filter((o) => o.kind === 'fixed' || o.kind === 'timed' || o.kind === 'dated');
    const shown = list.slice(0, 2);
    const more = xs.filter((o) => o.kind !== 'deadline').length - shown.length + xs.filter((o) => o.kind === 'deadline').length - (dl ? 1 : 0);
    const lv = mins <= 0 ? 0 : mins < 90 ? 1 : mins < 210 ? 2 : mins < 360 ? 3 : 4;
    return `<div class="cal-mc lv${lv} ${dd < m0 || dd >= m1 ? 'out' : ''} ${dd === today ? 'today' : ''} ${st.dayOpen === dd ? 'sel' : ''}" data-drop="day" data-day="${dkey(dd)}" data-cal-mday="${dkey(dd)}">
      <div class="cal-mn"><span>${new Date(dd).getDate()}</span>${dl ? `<i class="cal-flag ${dlClass(dl.t, now)}" title="截止：${esc(dl.t.title)}">🚩</i>` : ''}</div>
      ${shown.map((o) => chip(o, now, 'mini')).join('')}${more > 0 ? `<span class="cal-mmore">+${more}</span>` : ''}</div>`;
  }).join('');
  const side = st.dayOpen != null ? dayList(key, d, st.dayOpen, now, hid) : looseSide(key, d);
  return `<div class="cal-body"><div class="cal-main">
    ${plansStrip(d, m0, m1, true, hid)}
    <div class="cal-mgrid">${heads}${cells}</div>
  </div>${side}</div>`;
}

function dayList(key: CalKey, d: StoreData, dd: number, now: number, hid: Set<string>) {
  const xs = occurrences(d, dd, dd + DAY).filter((o) => !hid.has(o.kind));
  return `<aside class="cal-side cal-dayl" data-drop="day" data-day="${dkey(dd)}"><div class="cal-side-h">${md(dd)} ${wdName(dd)} <button class="cal-x" data-cal="dayclose" title="收起">✕</button></div>
    <div class="cal-side-list">${xs.length ? xs.map((o) => chip(o, now)).join('') : '<p class="cal-muted">这天空着</p>'}</div>
    <div class="cal-side-btns"><button data-cal="toweek" data-day="${dkey(dd)}">看这一周</button><button data-cal="add" data-day="${dkey(dd)}">＋ 这天加一件</button>${key === 'panel' && dd === day0(now) ? '<button data-cal="timeline">🕒 去时间轴</button>' : ''}</div></aside>`;
}

/* ───────── 小卡片：点开一件 / 新增 / 撞上固定日程 ───────── */

const tIn = (ms: number | null | undefined) => (ms ? hm(ms) : '');
function popHtml(key: CalKey, d: StoreData, now: number): string {
  const st = stOf(key);
  const pos = (p: { x: number; y: number }) => `style="left:${Math.round(p.x)}px;top:${Math.round(p.y)}px"`;
  if (st.clash) {
    const c = st.clash;
    const canCut = c.fx.s! - c.s >= 15 * 60000;
    return `<div class="cal-pop cal-clash" data-cal-stop style="left:50%;top:40%;transform:translate(-50%,-50%)"><p>撞上了固定日程「${esc(c.fx.t.title)}」${hm(c.fx.s!)}–${hm(c.fx.e!)}</p>
      <div class="cal-pbtns"><button data-cal="cl-cut" ${canCut ? '' : 'disabled title="开始时间已经在它里面"'}>缩短到 ${hm(c.fx.s!)}</button><button data-cal="cl-after">挪到 ${hm(c.fx.e!)} 后</button><button data-cal="cl-keep">就重叠</button><button data-cal="cl-no">算了</button></div></div>`;
  }
  if (st.add) {
    const a = st.add;
    const s = a.min != null ? a.min : 9 * 60;
    const p2 = (n: number) => String(n).padStart(2, '0');
    const tv = (m: number) => `${p2(Math.floor(m / 60) % 24)}:${p2(m % 60)}`;
    const mode = a.mode;
    return `<form class="cal-pop cal-add" data-cal-stop data-cal-form="add" ${pos(a)}>
      <input class="cal-in" data-ca="text" placeholder="一句话也行：周五写完报告 / 每周二8点工程制图" autocomplete="off"/>
      <div class="cal-seg cal-seg3"><button type="button" class="${mode === 'fixed' ? 'on' : ''}" data-cal="am-fixed">固定日程</button><button type="button" class="${mode === 'timed' ? 'on' : ''}" data-cal="am-timed">定时间</button><button type="button" class="${mode === 'dated' ? 'on' : ''}" data-cal="am-dated">只定日期</button></div>
      <div class="cal-frow cal-when"><input type="date" data-ca="date" value="${dkey(a.day)}"/>${mode !== 'dated' ? `<input type="time" step="900" data-ca="s" value="${tv(s)}"/><span>–</span><input type="time" step="900" data-ca="e" value="${tv(s + 60)}"/>` : ''}</div>
      ${mode === 'fixed' ? `<div class="cal-frow"><select data-ca="rep"><option value="none">不重复</option><option value="week" selected>每周</option><option value="2week">双周</option><option value="month">每月</option></select><label>到 <input type="date" data-ca="until" title="结束日，比如学期末；空着 = 一直重复"/></label></div>` : ''}
      ${st.msg ? `<p class="cal-err">${esc(st.msg)}</p>` : ''}
      <div class="cal-pbtns"><button type="submit" class="pri">加上</button><button type="button" data-cal="pop-x">取消</button></div></form>`;
  }
  if (st.sel) {
    const t = findTodo(d, st.sel.id);
    if (!t) return '';
    const k = kindOf(t);
    if (k === 'fixed') {
      const r = t.repeat || { every: 'none' };
      const [s, e] = timedSpan(t);
      const rep = r.every !== 'none';
      return `<div class="cal-pop cal-card" data-cal-stop ${pos(st.sel)}>
        <div class="cal-ph"><i class="cal-dot k-fixed"></i>固定日程 · ${esc(everyName(r))}${r.until ? ` 至 ${md(r.until)}` : ''}</div>
        <input class="cal-in" data-cf="title" value="${esc(t.title)}"/>
        <div class="cal-frow cal-when"><input type="date" data-cf="date" value="${dkey(s)}" title="${rep ? '第一次是哪天' : '哪天'}"/><input type="time" step="900" data-cf="s" value="${tIn(s)}"/><span>–</span><input type="time" step="900" data-cf="e" value="${tIn(e)}"/></div>
        <div class="cal-frow"><select data-cf="rep">${(['none', 'week', '2week', 'month'] as const).map((v) => `<option value="${v}" ${r.every === v ? 'selected' : ''}>${everyName({ every: v })}</option>`).join('')}</select><label>到 <input type="date" data-cf="until" value="${r.until ? dkey(r.until) : ''}"/></label></div>
        <div class="cal-pbtns"><button class="pri" data-cal="f-save">保存</button>${rep ? `<button data-cal="f-skip">${md(st.sel.day)} 这次不上</button>` : ''}<button data-cal="f-del">删掉这个日程</button><button data-cal="pop-x">✕</button></div></div>`;
    }
    const [s, e] = k === 'timed' ? timedSpan(t) : [null, null];
    const when = t.due ?? t.planStart;
    return `<div class="cal-pop cal-card" data-cal-stop ${pos(st.sel)}>
      <div class="cal-ph"><i class="cal-dot k-${k}"></i>${k === 'loose' ? '未排期' : KIND_NAME[k as Exclude<CalKind, 'loose'>]}${t.cat ? ` · ${esc(t.cat)}` : ''}${isDone(t) ? ' · 已完成' : ''}</div>
      <input class="cal-in" data-cf="title" value="${esc(t.title)}"/>
      ${k === 'plan' ? '' : `<div class="cal-frow cal-when"><input type="date" data-cf="date" value="${when ? dkey(when) : ''}"/>${k === 'timed' || k === 'loose' || k === 'dated' ? `<input type="time" step="900" data-cf="s" value="${tIn(s)}" title="空着 = 只定日期"/><span>–</span><input type="time" step="900" data-cf="e" value="${tIn(e)}"/>` : ''}</div>`}
      <div class="cal-pbtns"><button class="pri" data-cal="t-save">保存</button>${isOpenTodo(t) ? `<button data-cal="t-done">✓ 完成</button><button data-cal="t-later">推迟</button><button data-cal="t-drop">不做了</button><button data-cal="t-head">开个头</button><button data-cal="t-pomo">🍅 开番茄</button>` : ''}<button data-cal="pop-x">✕</button></div></div>`;
  }
  return '';
}

/* ───────── 交互 ───────── */

let drag: null | { key: CalKey; id: string; el: HTMLElement; x0: number; y0: number; offMin: number; on: boolean; ghost?: HTMLElement; root: HTMLElement } = null;
let suppressClick = 0;
export const calDragging = () => !!drag?.on;

function toast(key: CalKey, host: CalHost, text: string, undo?: () => Promise<void>) {
  const st = stOf(key);
  st.toast = { text, until: nowMs() + 5000, undo };
  setTimeout(() => { if (st.toast && st.toast.until <= nowMs() + 50) { st.toast = null; host.repaint(); } }, 5100);
}

function whereText(t: TodoItem): string {
  const k = kindOf(t);
  if (k === 'loose') return '未排期';
  const v = t.planStart ?? t.due!;
  return `${wdName(v)}${k === 'timed' ? ` ${hm(v)}` : ''}`;
}

/** 改一件的安排并给 5 秒撤销 */
async function change(key: CalKey, host: CalHost, id: string, fn: (t: TodoItem) => void, before?: ReturnType<typeof snap>) {
  let b0 = before;
  let txt = '';
  await mutate((d) => {
    const t = d.todos.find((x) => x.id === id);
    if (!t) return;
    if (!b0) b0 = snap(t);
    fn(t);
    txt = whereText(t);
  });
  const keep = b0;
  toast(key, host, `已改到${txt}`, keep ? async () => { await mutate((d) => { const t = d.todos.find((x) => x.id === id); if (t) restore(t, keep); }); } : undefined);
  host.repaint();
}

async function dropOn(key: CalKey, host: CalHost, id: string, target: HTMLElement | null, clientY: number, offMin: number) {
  if (!target) return;
  const d = getStore();
  const t = d.todos.find((x) => x.id === id);
  if (!t) return;
  const kind = target.dataset.drop;
  const view = viewOf(d);
  if (kind === 'side') { if (kindOf(t) !== 'loose') await change(key, host, id, (x) => { x.due = null; x.planStart = null; x.planEnd = null; x.hasTime = false; x.isDeadline = false; x.noDate = true; x.feishuDirty = true; }); return; }
  const day = fromKey(target.dataset.day || '');
  if (!day) return;
  if (kind === 'day') {
    // 月视图换天保留几点；周视图拖回当天栏 = 去掉时间
    if (view === 'month') await change(key, host, id, (x) => moveToDay(x, day));
    else await change(key, host, id, (x) => setDateOnly(x, day));
    return;
  }
  if (kind === 'time') {
    const r = target.getBoundingClientRect();
    const slot = SLOT[key];
    let min = Math.round((((clientY - r.top) / slot) * 15 + H0 * 60 - offMin) / 15) * 15;
    min = Math.max(H0 * 60, Math.min(H1 * 60 - 15, min));
    const dur = kindOf(t) === 'timed' ? timedSpan(t)[1] - timedSpan(t)[0] : Math.max(15, t.estMinutes || 60) * 60000;
    const s = day + min * 60000;
    const e = s + dur;
    const fx = clashFixed(d, s, e);
    if (fx) { stOf(key).clash = { id, s, e, before: snap(t), fx }; host.repaint(); return; }
    await change(key, host, id, (x) => setTime(x, s, e));
  }
}

function popPos(root: HTMLElement, ev: MouseEvent, w = 280, h = 200) {
  const r = root.getBoundingClientRect();
  let x = ev.clientX - r.left + 6, y = ev.clientY - r.top + 6;
  x = Math.max(4, Math.min(r.width - w - 4, x));
  y = Math.max(40, Math.min(r.height - h - 4, y));
  return { x, y };
}

const val = (root: HTMLElement, sel: string) => (root.querySelector(sel) as HTMLInputElement | HTMLSelectElement | null)?.value || '';
const tmin = (v: string) => { const m = v.match(/^(\d{1,2}):(\d{2})/); return m ? +m[1] * 60 + +m[2] : null; };

export function bindCal(el: HTMLElement, host: CalHost): () => void {
  const key = host.key;
  const st = () => stOf(key);
  const rootOf = () => el.querySelector(`[data-cal-root="${key}"]`) as HTMLElement | null;

  const onClick = async (ev: MouseEvent) => {
    const tg = ev.target as HTMLElement;
    const root = tg.closest(`[data-cal-root="${key}"]`) as HTMLElement | null;
    if (!root) return;
    if (Date.now() < suppressClick) { ev.stopPropagation(); return; }
    const S = st();
    const b = tg.closest('[data-cal]') as HTMLElement | null;
    const a = b?.dataset.cal || '';
    const d = getStore();
    if (a) ev.stopPropagation();
    if (a === 'prev' || a === 'next') {
      const n = a === 'prev' ? -1 : 1;
      if (viewOf(d) === 'week') S.anchor = addDays(S.anchor, 7 * n); else { const x = new Date(S.anchor); S.anchor = new Date(x.getFullYear(), x.getMonth() + n, 1).getTime(); }
      S.sel = S.add = null; S.dayOpen = null; return host.repaint();
    }
    if (a === 'today') { S.anchor = day0(nowMs()); S.scroll = null; S.sel = S.add = null; return host.repaint(); }
    if (a === 'v-week' || a === 'v-month') { S.sel = S.add = null; await mutate((x) => { x.settings.calView = a === 'v-week' ? 'week' : 'month'; }); return host.repaint(); }
    if (a === 'menu') { S.showMenu = !S.showMenu; return host.repaint(); }
    if (a === 'close') return host.close?.();
    if (a === 'expand') { S.expand = b!.dataset.day || ''; return host.repaint(); }
    if (a === 'undo' && S.toast?.undo) { const u = S.toast.undo; S.toast = null; await u(); S.toast = { text: '撤销了', until: nowMs() + 1500 }; setTimeout(() => { S.toast = null; host.repaint(); }, 1600); return host.repaint(); }
    if (a === 'dayclose') { S.dayOpen = null; return host.repaint(); }
    if (a === 'toweek') { S.anchor = fromKey(b!.dataset.day!); S.dayOpen = null; await mutate((x) => { x.settings.calView = 'week'; }); return host.repaint(); }
    if (a === 'timeline') return host.openTimeline?.();
    if (a === 'pop-x') { S.sel = S.add = null; S.msg = ''; return host.repaint(); }
    if (a === 'add') { S.sel = null; S.msg = ''; S.add = { day: b!.dataset.day ? fromKey(b!.dataset.day) : viewOf(d) === 'week' && day0(nowMs()) >= weekStart(S.anchor, sunday(d)) && day0(nowMs()) < addDays(weekStart(S.anchor, sunday(d)), 7) ? day0(nowMs()) : S.anchor, min: null, mode: 'dated', ...popPos(root, ev, 320, 210) }; host.repaint(); focusAdd(); return; }
    if (a.startsWith('am-') && S.add) { const txt = val(root, '[data-ca=text]'); S.add.mode = a.slice(3) as 'fixed'; host.repaint(); const inp = rootOf()?.querySelector('[data-ca=text]') as HTMLInputElement | null; if (inp) { inp.value = txt; inp.focus(); } return; }
    // 撞上固定日程
    if (S.clash && a.startsWith('cl-')) {
      const c = S.clash; S.clash = null;
      if (a === 'cl-no') return host.repaint();
      const dur = c.e - c.s;
      const [s, e] = a === 'cl-cut' ? [c.s, c.fx.s!] : a === 'cl-after' ? [c.fx.e!, c.fx.e! + dur] : [c.s, c.e];
      await change(key, host, c.id, (x) => setTime(x, s, e), c.before);
      return;
    }
    // 小卡片上的按钮
    if (S.sel && (a.startsWith('t-') || a.startsWith('f-'))) {
      const id = S.sel.id;
      const t = findTodo(d, id);
      if (!t) { S.sel = null; return host.repaint(); }
      if (a === 't-done') { S.sel = null; await completeTodo(id); return host.repaint(); }
      if (a === 't-later') { S.sel = null; const base = Math.max(day0(nowMs()), day0(t.planStart ?? t.due ?? nowMs())); await postponeTodo(id, new Date(addDays(base, 1))); toast(key, host, `推迟到${wdName(addDays(base, 1))}`); return host.repaint(); }
      if (a === 't-drop') { S.sel = null; await cancelTodo(id); toast(key, host, `不做了：${t.title}`); return host.repaint(); }
      if (a === 't-head') { S.sel = null; host.repaint(); return host.startHead(t.title); }
      if (a === 't-pomo') { S.sel = null; const m = t.estMinutes && t.estMinutes >= 5 && t.estMinutes <= 60 ? t.estMinutes : null; await startPomo(m, t.title); toast(key, host, `开始专注：${t.title}`); return host.repaint(); }
      if (a === 't-save') return saveCard(root, t);
      if (a === 'f-save') return saveFixed(root, t);
      if (a === 'f-skip') { const k = dkey(S.sel.day); S.sel = null; await mutate((x) => { const f = (x.fixed || []).find((y) => y.id === id); if (f) { f.repeat = { ...(f.repeat || { every: 'none' }), skip: [...new Set([...(f.repeat?.skip || []), k])] }; f.feishuDirty = true; } }); toast(key, host, `${k.slice(5)} 这次不上`); return host.repaint(); }
      if (a === 'f-del') { S.sel = null; await mutate((x) => { const f = (x.fixed || []).find((y) => y.id === id); if (f?.feishuId) x.feishuDeleted.push(f.feishuId); x.fixed = (x.fixed || []).filter((y) => y.id !== id); }); toast(key, host, `删掉了：${t.title}`); return host.repaint(); }
    }
    if (a) return;
    if (tg.closest('[data-cal-stop]')) return;
    // 点一件 → 小卡片
    const it = tg.closest('[data-cal-item]') as HTMLElement | null;
    if (it) { ev.stopPropagation(); S.add = null; S.sel = { id: it.dataset.calItem!, day: it.dataset.day ? fromKey(it.dataset.day) : day0(nowMs()), ...popPos(root, ev, 320, 190) }; return host.repaint(); }
    if (S.sel || S.add || S.showMenu) { S.sel = S.add = null; S.showMenu = false; return host.repaint(); }
    // 月视图：单击某天 → 右侧当天清单
    const mc = tg.closest('[data-cal-mday]') as HTMLElement | null;
    if (mc) {
      // 第一下点击会重画月格，浏览器的 dblclick 跟着丢了，这里自己认「两下点同一天」
      const dk = mc.dataset.calMday!;
      const tNow = Date.now();
      if (lastMday && lastMday.day === dk && tNow - lastMday.t < 450) { lastMday = null; return toWeekOf(dk); }
      lastMday = { day: dk, t: tNow };
      S.dayOpen = fromKey(dk); return host.repaint();
    }
    // 点空白：当天栏默认只定日期，时间格默认定时间
    const drop = tg.closest('[data-drop]') as HTMLElement | null;
    if (drop && drop.dataset.day && (drop.dataset.drop === 'day' || drop.dataset.drop === 'time')) {
      let min: number | null = null;
      if (drop.dataset.drop === 'time') { const r = drop.getBoundingClientRect(); min = Math.floor((((ev.clientY - r.top) / SLOT[key]) * 15) / 15) * 15 + H0 * 60; }
      S.msg = '';
      S.add = { day: fromKey(drop.dataset.day), min, mode: min != null ? 'timed' : 'dated', ...popPos(root, ev, 320, 210) };
      host.repaint();
      focusAdd();
    }
  };
  const focusAdd = () => setTimeout(() => (rootOf()?.querySelector('[data-ca=text]') as HTMLInputElement | null)?.focus(), 30);

  const saveCard = async (root: HTMLElement, t: TodoItem) => {
    const title = val(root, '[data-cf=title]').trim() || t.title;
    const dv = val(root, '[data-cf=date]');
    const sm = tmin(val(root, '[data-cf=s]')), em = tmin(val(root, '[data-cf=e]'));
    const id = t.id;
    st().sel = null;
    await change(key, host, id, (x) => {
      x.title = title;
      if (kindOf(x) === 'plan') return;
      if (!dv) { if (kindOf(x) !== 'loose') { x.due = null; x.planStart = null; x.planEnd = null; x.hasTime = false; x.noDate = true; } return; }
      const day = fromKey(dv);
      if (sm != null) setTime(x, day + sm * 60000, day + (em != null && em > sm ? em : sm + Math.max(15, x.estMinutes || 60)) * 60000);
      else if (kindOf(x) === 'deadline') { x.due = day + (23 * 60 + 59) * 60000; x.feishuDirty = true; }
      else setDateOnly(x, day);
    });
  };
  const saveFixed = async (root: HTMLElement, t: TodoItem) => {
    const title = val(root, '[data-cf=title]').trim() || t.title;
    const dv = val(root, '[data-cf=date]');
    const sm = tmin(val(root, '[data-cf=s]')), em = tmin(val(root, '[data-cf=e]'));
    const every = (val(root, '[data-cf=rep]') || 'none') as CalRepeat['every'];
    const uv = val(root, '[data-cf=until]');
    st().sel = null;
    await mutate((x) => {
      const f = (x.fixed || []).find((y) => y.id === t.id);
      if (!f) return;
      f.title = title;
      const [s0, e0] = timedSpan(f);
      const day = dv ? fromKey(dv) : day0(s0);
      const s = day + (sm ?? minOf(s0)) * 60000;
      const e = day + (em != null && (sm == null || em > sm) ? em : minOf(s0) + (e0 - s0) / 60000) * 60000;
      f.planStart = s; f.due = s; f.planEnd = e > s ? e : s + 3600000; f.estMinutes = Math.round((f.planEnd - s) / 60000);
      f.repeat = { ...(f.repeat || {}), every, until: uv ? fromKey(uv) : null };
      f.feishuDirty = true;
    });
    toast(key, host, `改好了：${title}`);
    host.repaint();
  };

  const onSubmit = async (ev: Event) => {
    const f = (ev.target as HTMLElement).closest('[data-cal-form="add"]') as HTMLElement | null;
    if (!f || !f.closest(`[data-cal-root="${key}"]`)) return;
    ev.preventDefault();
    ev.stopPropagation();
    const S = st();
    if (!S.add) return;
    const text = val(f, '[data-ca=text]').trim();
    if (!text) { S.msg = '写点什么再加'; return host.repaint(); }
    const r = await addFromForm({
      text, mode: S.add.mode, date: val(f, '[data-ca=date]'), s: val(f, '[data-ca=s]'), e: val(f, '[data-ca=e]'), rep: val(f, '[data-ca=rep]'), until: val(f, '[data-ca=until]'),
    });
    if (!r.ok) { S.msg = r.msg; return host.repaint(); }
    S.add = null; S.msg = '';
    toast(key, host, r.msg);
    host.repaint();
  };

  const onChange = async (ev: Event) => {
    const tg = ev.target as HTMLInputElement;
    if (!tg.closest(`[data-cal-root="${key}"]`)) return;
    if (tg.dataset.calHide) {
      const k = tg.dataset.calHide;
      await mutate((x) => { const s = new Set(x.settings.calHide || []); if (tg.checked) s.delete(k); else s.add(k); x.settings.calHide = [...s]; });
      return host.repaint();
    }
    if ('calSun' in tg.dataset) { await mutate((x) => { x.settings.calSunday = tg.checked; }); return host.repaint(); }
  };

  let lastMday: { day: string; t: number } | null = null;
  const toWeekOf = async (dk: string) => {
    const S = st();
    S.anchor = fromKey(dk); S.dayOpen = null; S.scroll = null; S.sel = S.add = null;
    await mutate((x) => { x.settings.calView = 'week'; });
    host.repaint();
  };
  const onDbl = async (ev: MouseEvent) => {
    const mc = (ev.target as HTMLElement).closest('[data-cal-mday]') as HTMLElement | null;
    if (!mc || !mc.closest(`[data-cal-root="${key}"]`) || (ev.target as HTMLElement).closest('[data-cal-item]')) return;
    ev.stopPropagation();
    lastMday = null;
    await toWeekOf(mc.dataset.calMday!);
  };

  /* 拖动：按住一件挪 5px 以上才算拖；松手看落在哪 */
  const onDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    const it = (ev.target as HTMLElement).closest('[data-drag]') as HTMLElement | null;
    const root = it?.closest(`[data-cal-root="${key}"]`) as HTMLElement | null;
    if (!it || !root) return;
    let offMin = 0;
    if (it.classList.contains('cal-blk')) offMin = Math.floor(((ev.clientY - it.getBoundingClientRect().top) / SLOT[key]) * 15 / 15) * 15;
    drag = { key, id: it.dataset.drag!, el: it, x0: ev.clientX, y0: ev.clientY, offMin, on: false, root };
  };
  const onMove = (ev: PointerEvent) => {
    if (!drag || drag.key !== key) return;
    if (!drag.on) {
      if (Math.hypot(ev.clientX - drag.x0, ev.clientY - drag.y0) < 5) return;
      drag.on = true;
      const g = drag.el.cloneNode(true) as HTMLElement;
      const r = drag.el.getBoundingClientRect();
      g.className += ' cal-ghost';
      Object.assign(g.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${Math.max(80, r.width)}px`, height: `${Math.min(r.height, 60)}px`, pointerEvents: 'none', zIndex: '9999' });
      g.dataset.dx = String(drag.x0 - r.left); g.dataset.dy = String(drag.y0 - r.top);
      document.body.appendChild(g);
      drag.ghost = g;
      drag.root.classList.add('cal-dragging');
      drag.el.classList.add('cal-src');
    }
    const g = drag.ghost!;
    g.style.left = `${ev.clientX - Number(g.dataset.dx)}px`;
    g.style.top = `${ev.clientY - Number(g.dataset.dy)}px`;
    const tg = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
    const drop = tg?.closest('[data-drop]') as HTMLElement | null;
    drag.root.querySelectorAll('.cal-hot').forEach((x) => x.classList.remove('cal-hot'));
    if (drop && drag.root.contains(drop)) drop.classList.add('cal-hot');
    if (drop?.dataset.drop === 'time') {
      const r = drop.getBoundingClientRect();
      const m = Math.max(H0 * 60, Math.round((((ev.clientY - r.top) / SLOT[key]) * 15 + H0 * 60 - drag.offMin) / 15) * 15);
      g.dataset.tip = `${wdName(fromKey(drop.dataset.day!))} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    } else g.dataset.tip = drop?.dataset.drop === 'day' ? `${wdName(fromKey(drop.dataset.day!))} 只定日期` : drop?.dataset.drop === 'side' ? '未排期' : '';
  };
  const onUp = async (ev: PointerEvent) => {
    if (!drag || drag.key !== key) return;
    const dr = drag;
    drag = null;
    if (!dr.on) return;
    dr.ghost?.remove();
    dr.root.classList.remove('cal-dragging');
    suppressClick = Date.now() + 250;
    const tg = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
    const drop = tg?.closest('[data-drop]') as HTMLElement | null;
    await dropOn(key, host, dr.id, drop && dr.root.contains(drop) ? drop : null, ev.clientY, dr.offMin);
    host.repaint();
  };
  const onScroll = (ev: Event) => { const g = ev.target as HTMLElement; if (g?.dataset && 'calScroll' in g.dataset && g.closest(`[data-cal-root="${key}"]`)) st().scroll = g.scrollTop; };
  // 画完把时间格滚回上次的位置（第一次：滚到现在前一小时）
  const mo = new MutationObserver(() => restoreScroll(el, key));
  mo.observe(el, { childList: true, subtree: true });

  el.addEventListener('click', onClick, true);
  el.addEventListener('dblclick', onDbl, true);
  el.addEventListener('submit', onSubmit, true);
  el.addEventListener('change', onChange, true);
  el.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  el.addEventListener('scroll', onScroll, true);
  restoreScroll(el, key);
  return () => {
    mo.disconnect();
    el.removeEventListener('click', onClick, true);
    el.removeEventListener('dblclick', onDbl, true);
    el.removeEventListener('submit', onSubmit, true);
    el.removeEventListener('change', onChange, true);
    el.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    el.removeEventListener('scroll', onScroll, true);
  };
}

function restoreScroll(el: HTMLElement, key: CalKey) {
  const g = el.querySelector(`[data-cal-root="${key}"] [data-cal-scroll]`) as HTMLElement | null;
  if (!g || g.dataset.sc === '1') return;
  g.dataset.sc = '1';
  const S = stOf(key);
  if (S.scroll == null) S.scroll = Math.max(0, ((Math.min(H1, Math.max(H0, new Date(nowMs()).getHours() - 1)) - H0) * 4) * SLOT[key]);
  g.scrollTop = S.scroll;
}

/** Esc：先关小卡片 / 菜单，返回 true 表示吃掉了 */
export function calEsc(key: CalKey): boolean {
  const S = stOf(key);
  if (S.sel || S.add || S.clash || S.showMenu) { S.sel = S.add = S.clash = null; S.showMenu = false; return true; }
  return false;
}

/* ───────── 新增：表单 + 一句话 ───────── */
export async function addFromForm(f: { text: string; mode: 'fixed' | 'timed' | 'dated'; date: string; s?: string; e?: string; rep?: string; until?: string }): Promise<{ ok: boolean; msg: string }> {
  const d = getStore();
  const now = new Date(nowMs());
  const g = guessRepeat(f.text);
  const mode = g ? 'fixed' : f.mode;
  const body = g ? g.rest : f.text;
  const it = parseRules(`待办：${stripEnd(body)}`, { now, mode: d.settings.mode, defaultCat: d.settings.defaultCat });
  const draft = it.kind === 'todo' ? it.todo : null;
  const title = (draft?.title || body).trim();
  if (!title) return { ok: false, msg: '没认出要做什么' };
  const formDay = f.date ? fromKey(f.date) : day0(nowMs());
  const fs = tmin(f.s || ''), fe = tmin(f.e || '');
  const hasT = !!draft?.hasTime && draft.due != null;
  const tMin = hasT ? minOf(draft!.due!) : fs;
  if (mode === 'fixed') {
    let day = formDay;
    if (g?.wd != null) { const t0 = day0(nowMs()); day = addDays(t0, (g.wd - new Date(t0).getDay() + 7) % 7); }
    else if (g?.dom != null) { const x = new Date(nowMs()); let c = new Date(x.getFullYear(), x.getMonth(), g.dom).getTime(); if (c < day0(nowMs())) c = new Date(x.getFullYear(), x.getMonth() + 1, g.dom).getTime(); day = c; }
    else if (draft?.due != null) day = day0(draft.due);
    if (tMin == null) return { ok: false, msg: '固定日程要有开始时间（比如 8:00）' };
    const endMin = g?.endH != null ? g.endH * 60 + (g.endM || 0) : fe != null && fe > tMin && !hasT ? fe : tMin + (draft?.estMinutes || (fe != null && fe > tMin ? fe - tMin : 90));
    const every = (g ? g.every : (f.rep || 'week')) as CalRepeat['every'];
    const item = newFixed(title, day + tMin * 60000, day + Math.max(tMin + 15, endMin) * 60000, { every, until: f.until ? fromKey(f.until) : null, skip: [] }, draft?.cat || '工作');
    await mutate((x) => { x.fixed = [...(x.fixed || []), item]; });
    return { ok: true, msg: `加了固定日程：${everyName(item.repeat)} ${wdName(item.planStart!)} ${hm(item.planStart!)} ${title}` };
  }
  const t = await saveTodo(draft ? { ...draft, title } : { title, mode: d.settings.mode, cat: d.settings.defaultCat, due: null, hasTime: false, isDeadline: false, priority: '中', estMinutes: null, raw: f.text });
  const day = draft?.due != null ? day0(draft.due) : formDay;
  await mutate((x) => {
    const y = x.todos.find((z) => z.id === t.id);
    if (!y) return;
    if (draft?.isDeadline && !hasT) { y.due = day + (23 * 60 + 59) * 60000; y.hasTime = false; y.isDeadline = true; return; }
    // 句子里说了哪天、没说几点（「周五写完报告」）= 只定日期；没说哪天才用点的那个时间格
    if ((hasT || (mode === 'timed' && fs != null && draft?.due == null)) && tMin != null) {
      const end = !hasT && fe != null && fe > tMin ? fe : tMin + Math.max(15, draft?.estMinutes || 60);
      setTime(y, day + tMin * 60000, day + end * 60000);
    } else setDateOnly(y, day);
  });
  const y = getStore().todos.find((z) => z.id === t.id);
  return { ok: true, msg: `加上了：${title}${y ? ` · ${whereText(y)}` : ''}` };
}

/* ───────── 胶囊收起时那一行 + 固定日程开始前提醒 ───────── */

/** 「下一个：14:00 上课」「今天还剩 N 件」 */
export function capSummary(d: StoreData, now = nowMs()): { next: string; left: number } {
  const t0 = day0(now);
  const occ = occurrences(d, t0, t0 + DAY).filter((o) => o.t.status !== '已取消');
  const nx = occ.filter((o) => o.s != null && o.s > now && !isDone(o.t)).sort((a, b) => a.s! - b.s!)[0];
  const left = occ.filter((o) => (o.kind === 'fixed' ? o.e! > now : isOpenTodo(o.t))).length;
  return { next: nx ? `${hm(nx.s!)} ${nx.t.title}` : '', left };
}

/** 该提醒的固定日程（开始前 N 分钟，一次只出一条） */
export function fixedDue(d: StoreData, now = nowMs()): Occ | null {
  const n = d.settings.calRemind ?? 10;
  if (!n || n <= 0) return null;
  const done = new Set(d.calReminded || []);
  const t0 = day0(now);
  return occurrences(d, t0, t0 + 2 * DAY).find((o) => o.kind === 'fixed' && o.s! > now && o.s! - now <= n * 60000 && !done.has(o.key)) || null;
}

/* ───────── CI 自检用（window.__cal） ───────── */
export const calTest = { st: ST, dropOn, addFromForm, capSummary, change, occ: occurrences };
