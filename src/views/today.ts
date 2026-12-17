/**
 * 乐乐面板「🕒 时间轴」页 + 「☀️ 今天」「✅ 任务」共用的卡片（2026-12-08 拆出 nowCardHtml/topCardHtml/pendCardHtml/modalsHtml；原「我的节奏 → 今天」页，2026-12-04 照手机 LeleHome 今天页 + LeleDayGrid.kt 搬来；2026-12-06 再照 android 67c300e/e276df4/864e09e 补）：
 *  - 计划时间轴：鼠标按住计划块拖动改开始（15 分对齐），拖块底边改时长；右侧吸顶栏「没定时间 / 未排期」拖进时间轴就排进去；重叠并排。
 *  - 实际时间轴（飞书「时间片」）：计划 / 实际 / 对比 三种看法。
 *      空白处按住往下拖选一段 → 右侧吸顶栏点一个类别就记上（也可「详细…」）；单击空白补一段；
 *      点块改，按住块拖动，拖底边改长短；右侧「今日待办」拖到实际轴上 = 记一段并关联这件计划（可勾做完）；
 *      手机/电脑猜的「待确认」时间片画成虚线半透明，不算进统计，点开可确认或删除（同手机 LeleAxis.confirm）。
 *  - 拖到窗口上下边会自动滚（同手机 LeleDragKit.LeleAutoScroll）。
 *  - 松手和别的块重叠：弹窗四选一；固定时间不挪。
 *  - 精力 x/上限、现在做这件、今天最重要的一件（能点开改/换/拆分）、收工挪到明天、估时对照、总在往后推、红色扇形倒计时。
 *  - 待安排：最近 14 天延期没做完 + 未排期的日计划，放到今天/明天/不做了（同手机 LeleBench.pending/reschedule）。
 *  - 点任何一件任务打开编辑框（rhythm/taskedit.ts）：改内容/日期/状态、标已完成/不做了、拆分子任务。
 * 计划数据改在本机待办上（rhythm/today.ts），桌宠窗口 20 秒内同步进飞书「计划」表；时间片、待安排直接读写飞书。
 */
import { petSay } from '../actions';
import { getStore, mutate, newId, nowMs, type TodoItem } from '../store';
import { esc } from '../util';
import { day0 } from '../rhythm/base';
import { sectorOn } from '../rhythm/base';
import { sectorSvg } from '../rhythm/sector';
import {
  blkLen, carryToTomorrow, ENERGY, energyCap, energyUsed, estimate, firstOverlap, focusOn, hm, lanes, MIN_LEN, movePlan, nowPick, snap,
  SNAP, stuck, tag, today, unfinishedToday, type Blk,
} from '../rhythm/today';
import { CATS, catColor, confirmSlice, coverage, deleteSlice, loadSlices, moveSlice, saveSlice, type Slice } from '../rhythm/slices';
import { pending, reschedule, setPendCat, type PendRow } from '../rhythm/pending';
import { PLAN_CATS } from '../assistant/modes';
import { completeTodo } from '../actions';
import { dropProjCache, projects as pickProjects, type Proj as PickProj } from '../rhythm/pick';
import { setNext, weekFocus } from '../rhythm/review';
import { rbMut } from '../rhythm/base';
import { notReadyMsg } from '../rhythm/base';
import { closeEdit, editHtml, editing, onEditClick, onEditInput, openEdit, setTopOne, takeEditReq } from '../rhythm/taskedit';
import { topToday } from '../rhythm/pick';
import { fsOn, local, setLocal } from '../rhythm/fs';

const PPM = 1.2; // 每分钟多少像素（手机 1.2dp）
const GUTTER = 56;
const ASNAP = 5; // 实际轴 5 分对齐（同手机 LeleAxis.SNAP）
const asnap = (m: number) => Math.round(m / ASNAP) * ASNAP;

type Mode = 'plan' | 'actual' | 'compare';
const mode = (): Mode => (local() as { axisMode?: Mode }).axisMode || 'plan';

let clash: { id: string; key: string; title: string; start: number; len: number; other: Blk } | null = null;
let bye = false;
let addAt: number | null = null;
let focusMin: number | null = null;
let note = '';
let topOpen = false;
let drag: {
  kind: 'move' | 'resize' | 'inbox' | 'smove' | 'sresize' | 'sel' | 'lift'; id: string; key: string; title: string; s: number; len: number; y0: number; moved: boolean; el: HTMLElement;
  ns: number; nl: number; ghost?: HTMLElement;
} | null = null;
let range = { a: 7 * 60, b: 24 * 60 };
let lastPt: { x: number; y: number } | null = null;

/* 实际时间轴 / 待安排：直接读飞书 */
let slices: Slice[] | null = null;
let sliceErr = '';
let sliceAt = 0;
let sliceBusy = false;
let pick: [number, number] | null = null; // 拖选好的一段，等右边点类别
let sdlg: null | { id: string; start: number; end: number; cat: string; title: string; unplanned: boolean; planId?: string; planTitle?: string; planDone?: boolean; err?: string } = null;
let cand: Slice | null = null;
let pend: { late: PendRow[]; loose: PendRow[] } | null = null;
let pendErr = '';
let pendBusy = false;
let pendTab = 0;
let pendAll = false;
let rer: () => void = () => {};
/** 「✓ 这件已经做完了」（照手机 23bbe72 MorningGuide）：填或清空项目的「下次番茄做什么」 */
let topDone: null | { proj: string; next: string; projs: PickProj[] | null; busy: boolean } = null;
/** 任务卡类别标签点一下换类别：本机待办（todo）或飞书待安排那一行（pend） */
let catPick: null | { kind: 'todo' | 'pend'; id: string; name: string; cur: string } = null;

export const todayDragging = () => !!drag;

function rangeOf(blocks: Blk[], nowMin: number, sl: Slice[]) {
  const plan = blocks.filter((b) => !b.fixed || b.start > 0);
  const first = Math.min(8 * 60, ...plan.map((b) => b.start), ...sl.map((s) => s.start), Math.max(0, nowMin - 60));
  const a = Math.floor(Math.min(first, 7 * 60) / 60) * 60;
  const last = Math.max(23 * 60, ...plan.map((b) => b.end), ...sl.map((s) => s.end));
  const b = Math.min(1440, Math.ceil(last / 60) * 60);
  return { a, b };
}

const y = (m: number) => (m - range.a) * PPM;
/** 列：计划在左、实际在右（对比）；只看一种时占满 */
function col(kind: 'plan' | 'actual', lane = 0, n = 1): string {
  const m = mode();
  const f = m === 'compare' ? 0.5 : 1;
  const off = kind === 'actual' && m === 'compare' ? 0.5 : 0;
  const W = `(100% - ${GUTTER + 6}px)`;
  return `left:calc(${GUTTER}px + ${W} * ${off + (f * lane) / n});width:calc(${W} * ${f / n} - 3px)`;
}

async function loadSl(force = false) {
  if (sliceBusy || (!force && slices && Date.now() - sliceAt < 120_000)) return;
  if (!fsOn()) { slices = []; sliceErr = '连上飞书后，这里显示今天记的时间片'; return; }
  sliceBusy = true;
  try { slices = await loadSlices(); sliceErr = ''; } catch (e) { sliceErr = `读不到时间片：${(e as Error).message}`; slices ||= []; }
  sliceAt = Date.now();
  sliceBusy = false;
  if (!drag) rer();
}
async function loadPend(force = false) {
  if (pendBusy || (!force && pend)) return;
  if (!fsOn()) { pend = { late: [], loose: [] }; return; }
  pendBusy = true;
  try { pend = await pending(); pendErr = ''; } catch (e) { pendErr = `读不到待安排：${(e as Error).message}`; pend ||= { late: [], loose: [] }; }
  pendBusy = false;
  if (!drag) rer();
}

/** 时间轴页和「今天」首页共用：今天的数据 */
function ctx() {
  const now = nowMs();
  const nowMin = Math.round((now - day0(now)) / 60000);
  const t = today(getStore(), now);
  return { now, nowMin, t, left: unfinishedToday(t), used: energyUsed(t.plans), cap: energyCap() };
}

/** 🕒 时间轴页：顶部「计划｜实际｜对比」大切换，左边时间轴，右边待安排（窗口窄时放下面） */
export function todayHtml(): string {
  const { now, nowMin, t, left, used, cap } = ctx();
  const m = mode();
  const showPlan = m !== 'actual', showAct = m !== 'plan';
  if (showAct) void loadSl();
  void loadPend();
  if (!editing() && takeEditReq()) { /* 桌宠那边点过来的：下面 editHtml 会画出来 */ }
  const sl = showAct ? slices || [] : [];
  range = rangeOf(showPlan ? t.blocks : [], nowMin, sl);
  const vis = t.blocks.map((b) => ({ ...b, start: Math.max(range.a, b.start), end: Math.min(range.b, b.end) })).filter((b) => b.end > b.start);
  const ln = lanes(vis);
  const H = y(range.b) + 8;

  let grid = '';
  for (let h = range.a / 60; h <= range.b / 60; h++) grid += `<div class="tl-hr" style="top:${y(h * 60)}px"><span>${String(h).padStart(2, '0')}:00</span></div>`;
  if (m === 'compare') grid += `<div class="tl-colh" style="${col('plan')}">计划</div><div class="tl-colh" style="${col('actual')}">实际</div><div class="tl-mid" style="left:calc(${GUTTER}px + (100% - ${GUTTER + 6}px) * 0.5 - 2px)"></div>`;
  if (nowMin >= range.a && nowMin <= range.b) grid += `<div class="tl-now" style="top:${y(nowMin)}px"></div>`;
  if (showPlan) for (const b of vis) {
    const [lane, n] = ln.get(b.key) || [0, 1];
    const len = blkLen(b);
    const tdo = b.todo;
    const isDone = tdo?.status === '已完成';
    const cls = `tl-b${b.fixed ? ' fixed' : ''}${isDone ? ' done' : ''}${tdo && editing()?.id === tdo.id ? ' sel' : ''}${(tdo?.pushed || 0) >= 3 && !isDone ? ' stuck' : ''}`;
    const title = tdo ? tag(tdo) : b.title;
    grid += `<div class="${cls}" data-key="${esc(b.key)}" ${tdo ? `data-id="${esc(tdo.id)}"` : ''} data-s="${b.start}" data-e="${b.end}"
      style="top:${y(b.start)}px;height:${Math.max(22, len * PPM)}px;${col('plan', lane, n)}" title="${esc(title)}">
      <b>${esc(title)}</b>${len >= 30 ? `<small class="tl-tm">${hm(b.start)}–${hm(b.end)}</small>` : ''}${tdo && !b.fixed && !isDone ? '<i class="tl-h" title="拖这里改时长"></i>' : ''}</div>`;
  }
  if (showAct) {
    const sv = sl.map((s) => ({ key: `s:${s.id}`, start: Math.max(range.a, s.start), end: Math.min(range.b, s.end), s })).filter((x) => x.end > x.start);
    const sln = lanes(sv.map((x) => ({ key: x.key, start: x.start, end: x.end, title: '', todo: null, fixed: false })));
    for (const x of sv) {
      const s = x.s, [lane, n] = sln.get(x.key) || [0, 1], len = x.end - x.start, c = catColor(s.cat);
      grid += `<div class="ax-b${s.cand ? ' cand' : ''}" data-sid="${esc(s.id)}" data-s="${x.start}" data-e="${x.end}" style="top:${y(x.start)}px;height:${Math.max(18, len * PPM)}px;${col('actual', lane, n)};--c:${c}" title="${esc(`${hm(s.start)}–${hm(s.end)} ${s.cat} ${s.title}${s.cand ? '（待确认）' : ''}`)}">
        <b>${s.cand ? '？' : ''}${s.unplanned ? '↯ ' : ''}${esc(s.title || s.cat)}</b>${len >= 30 ? `<small class="tl-tm">${hm(s.start)}–${hm(s.end)} · ${esc(s.cat)}</small>` : ''}${s.cand ? '' : '<i class="tl-h" title="拖这里改长短"></i>'}</div>`;
    }
    // 正在专注的这一轮：实际那一栏里从开始长到现在（一分钟重画一次）
    const pm = getStore().pomo;
    if (pm.phase === 'focus' && pm.startedAt > 0) {
      const ls = Math.max(range.a, Math.round((pm.startedAt - day0(now)) / 60000)), le = Math.min(range.b, Math.max(ls + 1, nowMin));
      if (le > ls) grid += `<div class="ax-b ax-live" style="top:${y(ls)}px;height:${Math.max(18, (le - ls) * PPM)}px;${col('actual')};--c:var(--accent)" title="正在做"><b>▶ 正在做：${esc(pm.task || '专注')}</b><small class="tl-tm">${hm(ls)} 开始 · 已 ${le - ls} 分</small></div>`;
    }
    if (pick) grid += `<div class="ax-sel" style="top:${y(pick[0])}px;height:${Math.max(4, (pick[1] - pick[0]) * PPM)}px;${col('actual')}"><small>${hm(pick[0])}–${hm(pick[1])}</small></div>`;
  }

  const chip = (x: TodoItem, cls = '') =>
    `<button class="tl-chip ${cls}" data-chip="${esc(x.id)}" data-len="${x.estMinutes && x.estMinutes > 0 ? x.estMinutes : 30}" title="单击编辑，按住拖进时间轴"><span>${esc(x.title)}</span>${x.estMinutes || x.energy ? `<small>${x.estMinutes ? `${x.estMinutes} 分` : ''}${x.energy ? ` ${ENERGY[x.energy - 1]}` : ''}</small>` : ''}</button>`;

  // 右侧吸顶栏
  let side = '';
  if (showAct && pick) {
    side = `<p class="tl-sh">${hm(pick[0])}–${hm(pick[1])}<br/>记成…</p>${CATS.map((k) => `<button class="tl-cat" data-axcat="${k}" style="--c:${catColor(k)}">${k}</button>`).join('')}
      <button class="link" data-ax="detail">详细…</button><button class="link" data-ax="pick-x">取消</button>`;
  } else if (showAct) {
    const todo = t.plans.filter((x) => x.status === '待办');
    side = `<p class="tl-sh">今日待办<br/><small>按住拖到实际轴上记一段</small></p>${todo.length ? todo.map((x) => chip(x)).join('') : '<p class="rb-muted tl-sh">没有</p>'}`;
  } else {
    const loose = t.loose.filter((x) => x.status !== '已完成');
    side = `${loose.length ? `<p class="tl-sh">没定时间<br/><small>拖进时间轴</small></p>${loose.map((x) => chip(x)).join('')}` : ''}
      ${t.undated.length ? `<p class="tl-sh">未排期<br/><small>拖下去就排到今天</small></p>${t.undated.slice(0, 30).map((x) => chip(x, 'und')).join('')}` : ''}
      ${!loose.length && !t.undated.length ? '<p class="rb-muted tl-sh">没有待排的事</p>' : ''}`;
  }

  const addForm = addAt != null ? `<div class="td-sel"><b>${hm(addAt)} 排一件事</b><div class="td-row"><input id="tdAddT" placeholder="做什么" autocomplete="off"/>
      <select id="tdAddM">${[15, 30, 45, 60, 90, 120].map((v) => `<option value="${v}" ${v === 30 ? 'selected' : ''}>${v} 分</option>`).join('')}</select>
      <button class="primary" data-td="add">排上</button><button data-td="add-x">算了</button></div></div>` : '';

  const est = estimate(t.plans);
  const st = stuck(t.plans);
  const sum = est || st.length ? `<div class="rb-card"><h3>今天的小结</h3>${est ? `<p>${esc(est.text)} <small class="rb-muted">（${est.n} 件有预计和实际用时）</small></p>` : ''}
    ${st.length ? `<p class="td-warn">总在往后推：${st.map((x) => `${esc(x.title)}（${x.pushed} 次）`).join('、')}。拆小一点，还是干脆不做了？</p>` : ''}</div>` : '';


  const cov = showAct && slices ? coverage(slices, nowMin) : null;
  const covTxt = cov ? ` · 已记 ${Math.floor(cov.recorded / 60)} 小时 ${cov.recorded % 60} 分 · 7 点后还空着 ${cov.gap} 分${cov.cands ? ` · <span class="td-cand">待确认 ${cov.cands} 段（虚线，不算进统计）</span>` : ''}` : '';
  const hint = m === 'plan' ? '拖动改时间，拖底边改时长，点空白处排一件事，点一件就能改' : '空白处按住往下拖选一段，再点右边的类别就记上；单击空白补一段；点块改，按住块拖动，拖底边改长短，拖到窗口边会自动滚。↯ 是插进来的事；▶ 是正在专注的这一轮，跟着时间往下长';
  const p = getStore().pomo;
  return `<h1>时间轴</h1>
  <div class="tl-modes">${(['plan', 'actual', 'compare'] as Mode[]).map((k) => `<button class="${m === k ? 'on' : ''}" data-axmode="${k}">${{ plan: '计划', actual: '实际', compare: '对比' }[k]}</button>`).join('')}</div>
  <p class="lead">还有 ${left.length} 件计划${used > 0 ? ` · <span class="${used > cap ? 'td-over' : ''}">精力 ${used} / ${cap}${used > cap ? '，今天排得太满了，挑一件挪到明天吧' : ''}</span>` : ''}${covTxt}</p>
  ${p.phase !== 'idle' ? `<div class="rb-card td-now td-run" id="tdPomo">${pomoInner()}</div>` : ''}
  <div class="tl-page"><div class="tl-main">
  <div class="rb-card td-axis"><h3>今天 <span class="rb-tag">${{ plan: '计划', actual: '实际', compare: '计划 vs 实际' }[m]}</span>${left.length ? '<button class="td-bye" data-td="bye">收工</button>' : ''}</h3>
    <p class="rb-muted td-hint">${hint}</p>
    ${addForm}${note ? `<p class="rb-msg">${esc(note)}</p>` : ''}${showAct && sliceErr ? `<p class="rb-err">${esc(sliceErr)}</p>` : ''}
    <div class="tl-wrap"><div class="tl" id="tdGrid" data-mode="${m}" style="height:${H}px">${grid}</div><aside class="tl-side">${side}</aside></div>
  </div>${sum}</div><aside class="tl-pend">${pendCardHtml()}</aside></div>${modalsHtml(left)}`;
}

/** 正在做 / 现在做这件 */
export function nowCardHtml(): string {
  const { now, t } = ctx();
  const p = getStore().pomo;
  const pk = nowPick(t, now);
  if (p.phase !== 'idle') return `<div class="rb-card td-now td-run" id="tdPomo">${pomoInner()}</div>`;
  if (!pk) return '';
  const mm = focusMin ?? pk.minutes;
  return `<div class="rb-card td-now"><div class="td-now-l"><small class="rb-muted">现在做这件 · ${esc(pk.why)}</small><button class="td-tt" data-edit="${esc(pk.todo.id)}">${esc(pk.todo.title)}</button></div>
      <label class="td-min">专注 <select data-td-min>${[5, 10, 15, 20, 25].map((v) => `<option value="${v}" ${v === mm ? 'selected' : ''}>${v}</option>`).join('')}</select> 分</label>
      <button class="primary" data-td="focus" data-id="${esc(pk.todo.id)}">专注 ${mm} 分</button></div>`;
}

/** 这件对应哪个项目：项目的「下次番茄做什么」就是它，或早上挑的那条待办写着项目名 */
function projOf(title: string, raw: string, list: { id: string; name: string; next: string }[]): string {
  const t = title.trim();
  return list.find((x) => x.next.trim() && x.next.trim() === t)?.id || list.find((x) => raw.includes(`（${x.name}）`))?.id || '';
}

/** ☀️ 今天最重要的一件：点开改 / 拆分 / 换一件 / ✓ 这件已经做完了 */
export function topCardHtml(): string {
  const { t } = ctx();
  const topT = topToday();
  const open = getStore().todos.filter((x) => x.status === '待办' && !x.trial);
  const topItem = topT ? open.find((x) => x.title === topT) : undefined;
  const todayOpen = t.plans.filter((x) => x.status === '待办');
  let done = '';
  if (topDone && topT) {
    const list: { id: string; name: string }[] = topDone.projs || weekFocus().map((x) => ({ id: x.id, name: x.name }));
    done = `<div class="td-done"><b>✓ 「${esc(topT)}」做完了</b>
      ${fsOn() ? `<label class="rb-field"><span>更新哪个项目的「下次番茄做什么」</span><select data-topdone="proj"><option value="">不改项目</option>${list.map((x) => `<option value="${esc(x.id)}" ${x.id === topDone!.proj ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      ${topDone.proj ? `<label class="rb-field"><span>下次番茄做什么（可以先空着）</span><input data-topdone="next" value="${esc(topDone.next)}" placeholder="比如：改第 3 节的图"/></label>` : ''}` : ''}
      <div class="td-row"><button class="primary" data-td="top-done-go" ${topDone.busy ? 'disabled' : ''}>${topDone.busy ? '正在写…' : '划掉'}</button><button data-td="top-done-x">取消</button></div></div>`;
  }
  return `<div class="rb-card td-top"><div class="td-now-l"><small class="rb-muted">☀️ 今天最重要的一件</small>${topItem ? `<button class="td-tt" data-edit="${esc(topItem.id)}">${esc(topItem.title)}</button>` : topT ? `<b>${esc(topT)}</b>` : '<span class="rb-muted">还没挑</span>'}</div>
      <div class="td-row">${topT && !topDone ? '<button data-td="top-done">✓ 这件已经做完了</button>' : ''}${topItem ? `<button data-edit="${esc(topItem.id)}">改</button><button data-edit="${esc(topItem.id)}" data-split="1">拆分</button>` : ''}<button data-td="top-open">${topOpen ? '收起' : '换一件'}</button></div>
      ${done}
      ${topOpen ? `<div class="tl-chips td-toplist">${(todayOpen.length ? todayOpen : open.slice(0, 20)).map((x) => `<button class="rb-chip ${x.title === topT ? 'on' : ''}" data-td="top-set" data-id="${esc(x.id)}">${esc(x.title)}</button>`).join('') || '<span class="rb-muted">没有待办</span>'}</div>` : ''}</div>`;
}

/** 待安排（延期 + 未排期）：放到今天 / 放到明天 / 已完成 / 不做了；类别点一下能换 */
export function pendCardHtml(): string {
  if (!fsOn()) return `<div class="rb-card td-pend"><h3>待安排</h3><p class="rb-muted">${esc(notReadyMsg())}。连上后这里列出最近两周延期没做完的和没排日期的计划。</p></div>`;
  void loadPend();
  const rows = pend ? (pendTab === 0 ? pend.late : pend.loose) : [];
  const md = (ms: number) => { const d = new Date(ms); return `${d.getMonth() + 1}月${d.getDate()}日`; };
  return `<div class="rb-card td-pend"><h3>待安排 <span class="rb-tag">${pend ? `延期 ${pend.late.length} · 未排期 ${pend.loose.length}` : '读取中…'}</span><button class="link td-bye" data-pd="reload">刷新</button></h3>
    <div class="rb-chips"><button class="rb-chip ${pendTab === 0 ? 'on' : ''}" data-pd="tab" data-v="0">延期 ${pend?.late.length ?? ''}</button><button class="rb-chip ${pendTab === 1 ? 'on' : ''}" data-pd="tab" data-v="1">未排期 ${pend?.loose.length ?? ''}</button></div>
    ${pendErr ? `<p class="rb-err">${esc(pendErr)}</p>` : ''}
    ${pend && !rows.length ? `<p class="rb-muted">${pendTab === 0 ? '最近两周没有拖下来的事。' : '没有没排日期的计划。'}</p>` : ''}
    <ul class="rb-list td-pl">${(pendAll ? rows : rows.slice(0, 8)).map((r) => `<li><span><b class="${r.pushed >= 3 ? 'td-over' : ''}">${esc(r.name)}</b><br/><small class="rb-muted"><button class="cat-tag" data-catpick="pend" data-id="${esc(r.id)}" title="点一下换类别">${esc(r.cat || '未分类')}</button> ${[r.day > 0 ? md(r.day) : '', r.pushed > 0 ? `推迟 ${r.pushed} 次` : '', r.minutes > 0 ? `${r.minutes} 分` : ''].filter(Boolean).join(' · ')}</small>
      ${r.pushed >= 3 ? '<br/><small class="td-warn">拖了好几次了：拆小一点、开个头，或者干脆不做了</small>' : ''}</span>
      <span class="td-row"><button data-pd="go" data-id="${esc(r.id)}" data-v="0">放到今天</button><button data-pd="go" data-id="${esc(r.id)}" data-v="1">放到明天</button><button data-pd="go" data-id="${esc(r.id)}" data-v="done">已完成</button><button data-pd="go" data-id="${esc(r.id)}" data-v="x">不做了</button></span></li>`).join('')}</ul>
    ${!pendAll && rows.length > 8 ? `<button class="link" data-pd="all">展开全部 ${rows.length} 件</button>` : ''}
    <p class="rb-muted">放到今天的会出现在时间轴右边的「没定时间」里，再拖进时间里。</p></div>`;
}

/** 弹窗：重叠 / 收工 / 待确认时间片 / 记一段 / 换类别 / 任务编辑框 */
export function modalsHtml(left: TodoItem[] = unfinishedToday(today(getStore(), nowMs()))): string {
  let modal = '';
  if (clash) {
    const k = clash, o = k.other, end = k.start + k.len;
    const ov = Math.min(end, o.end) - Math.max(k.start, o.start);
    const canShrink = o.start > k.start && o.start - k.start >= MIN_LEN;
    const oName = o.todo ? o.todo.title : o.title;
    modal = `<div class="td-modal"><div class="td-dlg"><h3>和「${esc(oName)}」重叠了 ${ov} 分</h3>
      <p class="rb-muted">「${esc(k.title)}」${hm(k.start)}–${hm(end)}，「${esc(oName)}」${hm(o.start)}–${hm(o.end)}。怎么调？</p>
      ${canShrink ? `<button data-cl="shrink">缩短「${esc(k.title)}」到 ${o.start - k.start} 分</button>` : ''}
      <button data-cl="after">把「${esc(k.title)}」挪到 ${hm(Math.min(o.end, 1440 - k.len))}</button>
      ${!o.fixed && o.todo ? `<button data-cl="push">把「${esc(oName)}」挪到 ${hm(Math.min(end, 1440 - blkLen(o)))}</button>` : ''}
      ${o.fixed ? `<p class="rb-muted">「${esc(oName)}」是固定时间，不挪它。</p>` : ''}
      <button class="ghost" data-cl="allow">就这样，允许重叠</button><button class="ghost" data-cl="cancel">取消</button></div></div>`;
  } else if (bye) {
    modal = `<div class="td-modal"><div class="td-dlg"><h3>今天就到这儿？</h3><p>没做完的 ${left.length} 件挪到明天同一时间：${left.map((x) => esc(x.title)).join('、')}</p>
      <div class="td-row"><button class="primary" data-td="bye-go">挪到明天</button><button data-td="bye-x">再做一会</button></div></div></div>`;
  } else if (cand) {
    const s = cand;
    modal = `<div class="td-modal"><div class="td-dlg"><h3>${hm(s.start)}–${hm(s.end)} 小乐猜你在：${esc(s.title || s.cat)}（${esc(s.cat)}）</h3>
      <p class="rb-muted">这是按手机和电脑的使用情况猜的，还没算进统计。对就确认，不对就删掉或改一下。${s.note ? `<br/><small>${esc(s.note)}</small>` : ''}</p>
      <button class="primary" data-cd="ok">对，确认</button><button data-cd="edit">改一下</button><button data-cd="del">不对，删掉</button><button class="ghost" data-cd="x">先放着</button></div></div>`;
  } else if (sdlg) {
    const s = sdlg;
    modal = `<div class="td-modal"><div class="td-dlg te-dlg"><h3>${s.id ? '改这段时间' : '记一段时间'}</h3>
      <div class="te-row"><label class="te-f"><span>开始</span><input type="time" data-sd="start" value="${hm(s.start)}"/></label><label class="te-f"><span>结束</span><input type="time" data-sd="end" value="${hm(Math.min(s.end, 1439))}"/></label></div>
      <label class="te-f"><span>做了什么</span><input data-sd="title" value="${esc(s.title)}" placeholder="比如：改论文第三节"/></label>
      <div class="rb-chips">${CATS.map((k) => `<button class="rb-chip ${s.cat === k ? 'on' : ''}" data-sdcat="${k}" style="--c:${catColor(k)}">${k}</button>`).join('')}</div>
      <label class="te-ck"><input type="checkbox" data-sd="unplanned" ${s.unplanned ? 'checked' : ''}/> 插进来的事（偏离计划）</label>
      ${s.planId ? `<label class="te-ck"><input type="checkbox" data-sd="planDone" ${s.planDone ? 'checked' : ''}/> 「${esc(s.planTitle || '')}」做完了</label>` : ''}
      ${s.err ? `<p class="rb-err">${esc(s.err)}</p>` : ''}
      <div class="td-row"><button class="primary" data-sdb="save">保存</button>${s.id ? '<button data-sdb="del">删除这段</button>' : ''}<button class="ghost" data-sdb="x">取消</button></div></div></div>`;
  }
  if (!modal && catPick) {
    const c = catPick;
    modal = `<div class="td-modal"><div class="td-dlg"><h3>「${esc(c.name)}」换成哪一类？</h3><div class="rb-chips">${PLAN_CATS.map((k) => `<button class="rb-chip ${c.cur === k ? 'on' : ''}" data-catset="${k}">${k}</button>`).join('')}</div>
      <div class="td-row"><button class="ghost" data-catset="">取消</button></div></div></div>`;
  }
  return modal + editHtml();
}

function pomoInner(): string {
  const p = getStore().pomo;
  const left = Math.max(0, Math.round((p.endsAt - nowMs()) / 1000));
  const mmss = `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`;
  const sec = sectorOn() ? sectorSvg(p.phase === 'focus' ? left : 0, p.totalSec, { size: 120 }) : '';
  return `${sec}<div class="td-now-l"><small class="rb-muted">${p.phase === 'focus' ? '专注中' : '休息一下'}${p.paused ? ' · 暂停中' : ''}</small><b>${esc(p.task || '专注')}</b><span class="td-mmss">${mmss}</span></div>`;
}

/** 每秒：只刷番茄那一块（不整页重画） */
export function todayTick(root: HTMLElement) {
  const el = root.querySelector('#tdPomo');
  if (el && getStore().pomo.phase !== 'idle') el.innerHTML = pomoInner();
}

/* ───────── 交互 ───────── */
export function bindToday(root: HTMLElement, rerender: () => void): () => void {
  rer = rerender;
  const grid = () => root.querySelector('#tdGrid') as HTMLElement | null;
  const minAt = (clientY: number) => { const g = grid()!; return range.a + (clientY - g.getBoundingClientRect().top) / PPM; };
  /** 鼠标在时间轴里的纵坐标（滚动了也对得上） */
  const gy = (clientY: number) => clientY - (grid()?.getBoundingClientRect().top ?? 0);
  /** 鼠标在哪一列 */
  const colAt = (clientX: number): 'plan' | 'actual' | null => {
    const g = grid(); if (!g) return null;
    const r = g.getBoundingClientRect();
    const x = clientX - r.left - GUTTER;
    if (x < 0) return null;
    const m = mode();
    if (m === 'plan') return 'plan';
    if (m === 'actual') return 'actual';
    return x < (r.width - GUTTER - 6) / 2 ? 'plan' : 'actual';
  };
  const full = (el: HTMLElement, kind: 'plan' | 'actual') => { const s = col(kind).split(';'); el.style.left = s[0].slice(5); el.style.width = s[1].slice(6); };

  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const tgt = e.target as HTMLElement;
    if (tgt.closest('.td-modal')) return;
    const b = tgt.closest('.tl-b') as HTMLElement | null;
    const sb = tgt.closest('.ax-b') as HTMLElement | null;
    const ch = tgt.closest('[data-chip]') as HTMLElement | null;
    lastPt = { x: e.clientX, y: e.clientY };
    if (b && b.dataset.id && !b.classList.contains('fixed')) {
      const t = getStore().todos.find((x) => x.id === b.dataset.id);
      if (!t) return;
      const s = +b.dataset.s!, len = +b.dataset.e! - s;
      const resize = !!tgt.closest('.tl-h') && t.status !== '已完成';
      drag = { kind: resize ? 'resize' : 'move', id: t.id, key: b.dataset.key!, title: t.title, s, len, y0: gy(e.clientY), moved: false, el: b, ns: s, nl: len };
    } else if (sb) {
      const sl = slices?.find((x) => x.id === sb.dataset.sid);
      if (!sl) return;
      const s = +sb.dataset.s!, len = +sb.dataset.e! - s;
      const resize = !!tgt.closest('.tl-h') && !sl.cand;
      drag = { kind: resize ? 'sresize' : 'smove', id: sl.id, key: `s:${sl.id}`, title: sl.title, s, len, y0: gy(e.clientY), moved: false, el: sb, ns: s, nl: len };
    } else if (ch) {
      const t = getStore().todos.find((x) => x.id === ch.dataset.chip);
      if (!t) return;
      const len = +(ch.dataset.len || 30);
      drag = { kind: mode() === 'plan' ? 'inbox' : 'lift', id: t.id, key: `p:${t.id}`, title: t.title, s: 0, len, y0: e.clientY, moved: false, el: ch, ns: -1, nl: len };
    } else if (tgt.closest('#tdGrid') && !tgt.closest('.tl-colh')) {
      const c = colAt(e.clientX);
      if (c === 'actual') {
        // 实际列空白：按住往下拖选一段；不动就是单击补一段
        const m0 = Math.max(range.a, Math.min(range.b - ASNAP, asnap(minAt(e.clientY))));
        pick = null;
        drag = { kind: 'sel', id: '', key: '', title: '', s: m0, len: 0, y0: gy(e.clientY), moved: false, el: grid()!, ns: m0, nl: 0 };
      } else if (c === 'plan') {
        // 计划列空白：在那个时间排一件事
        const m0 = Math.max(range.a, Math.min(range.b - SNAP, snap(minAt(e.clientY))));
        addAt = m0;
        rerender();
        setTimeout(() => (root.querySelector('#tdAddT') as HTMLInputElement | null)?.focus(), 30);
        return;
      } else return;
    } else return;
    try { (drag.el as HTMLElement).setPointerCapture(e.pointerId); } catch { /* 预览里偶尔拿不到 */ }
    e.preventDefault();
    startAuto();
  });

  /** 拖到窗口上下边：页面跟着滚（每帧滚一点，块跟着鼠标走） */
  let raf = 0;
  function startAuto() {
    cancelAnimationFrame(raf);
    const step = () => {
      if (!drag) return;
      const body = root.querySelector('.set-body') as HTMLElement | null;
      if (body && lastPt && drag.moved) {
        const r = body.getBoundingClientRect();
        const edge = 70, max = 16;
        const dy = lastPt.y < r.top + edge ? -max * Math.min(1, Math.max(0.15, (r.top + edge - lastPt.y) / edge)) : lastPt.y > r.bottom - edge ? max * Math.min(1, Math.max(0.15, (lastPt.y - (r.bottom - edge)) / edge)) : 0;
        if (dy) { const before = body.scrollTop; body.scrollTop += dy; if (body.scrollTop !== before) move(lastPt.x, lastPt.y); }
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }

  function move(cx: number, cy: number) {
    const d = drag;
    if (!d) return;
    const dy = d.kind === 'inbox' || d.kind === 'lift' ? cy - d.y0 : gy(cy) - d.y0;
    if (!d.moved && Math.abs(dy) < 4) return;
    d.moved = true;
    d.el.classList.add('dragging');
    const g = grid();
    if (!g) return;
    if (d.kind === 'move') {
      d.ns = Math.max(range.a, Math.min(range.b - d.len, snap(d.s + dy / PPM)));
      d.el.style.top = `${y(d.ns)}px`;
      full(d.el, 'plan');
      label(d.el, d.ns, d.len);
    } else if (d.kind === 'resize') {
      d.nl = Math.max(SNAP, Math.min(range.b - d.s, snap(d.len + dy / PPM)));
      d.el.style.height = `${Math.max(22, d.nl * PPM)}px`;
      label(d.el, d.s, d.nl);
    } else if (d.kind === 'smove') {
      d.ns = Math.max(range.a, Math.min(range.b - d.len, asnap(d.s + dy / PPM)));
      d.el.style.top = `${y(d.ns)}px`;
      full(d.el, 'actual');
      label(d.el, d.ns, d.len);
    } else if (d.kind === 'sresize') {
      d.nl = Math.max(ASNAP, Math.min(range.b - d.s, asnap(d.len + dy / PPM)));
      d.el.style.height = `${Math.max(18, d.nl * PPM)}px`;
      label(d.el, d.s, d.nl);
    } else if (d.kind === 'sel') {
      const m2 = Math.max(range.a, Math.min(range.b, asnap(minAt(cy))));
      d.ns = Math.min(d.s, m2); d.nl = Math.max(d.s, m2) - d.ns;
      if (!d.ghost) { d.ghost = document.createElement('div'); d.ghost.className = 'ax-sel'; g.appendChild(d.ghost); }
      d.ghost.setAttribute('style', `top:${y(d.ns)}px;height:${Math.max(4, d.nl * PPM)}px;${col('actual')}`);
      d.ghost.innerHTML = `<small>${hm(d.ns)}–${hm(d.ns + d.nl)}</small>`;
    } else {
      const r = g.getBoundingClientRect();
      const c = colAt(cx);
      const inside = cy >= r.top && cy <= r.bottom && cx >= r.left && cx <= r.right && (d.kind === 'inbox' ? c === 'plan' : c === 'actual');
      if (!d.ghost) { d.ghost = document.createElement('div'); d.ghost.className = 'tl-b tl-ghost'; g.appendChild(d.ghost); }
      if (!inside) { d.ghost.hidden = true; d.ns = -1; return; }
      const sn = d.kind === 'inbox' ? snap : asnap;
      d.ns = Math.max(range.a, Math.min(range.b - d.len, sn(minAt(cy) - d.len / 2)));
      d.ghost.hidden = false;
      d.ghost.setAttribute('style', `top:${y(d.ns)}px;height:${d.len * PPM}px;${col(d.kind === 'inbox' ? 'plan' : 'actual')}`);
      d.ghost.innerHTML = `<b>${esc(d.title)}  ${hm(d.ns)}–${hm(d.ns + d.len)}</b>`;
    }
  }
  root.addEventListener('pointermove', (e) => { if (!drag) return; lastPt = { x: e.clientX, y: e.clientY }; move(e.clientX, e.clientY); });

  const end = (cancel: boolean) => {
    const d = drag;
    if (!d) return;
    drag = null;
    cancelAnimationFrame(raf);
    d.ghost?.remove();
    if (cancel) return rerender();
    if (!d.moved) {
      // 单击：计划块/小条 → 编辑框；时间片 → 改（待确认的先问确认）；实际列空白 → 补一段 30 分
      if (d.kind === 'move' || d.kind === 'resize' || d.kind === 'inbox' || d.kind === 'lift') { addAt = null; openEdit(d.id); return rerender(); }
      if (d.kind === 'smove' || d.kind === 'sresize') {
        const s = slices?.find((x) => x.id === d.id);
        if (s?.cand) cand = s;
        else if (s) sdlg = { id: s.id, start: s.start, end: s.end, cat: s.cat, title: s.title, unplanned: s.unplanned };
        return rerender();
      }
      if (d.kind === 'sel') { sdlg = { id: '', start: d.s, end: Math.min(1440, d.s + 30), cat: '其他', title: '', unplanned: false }; return rerender(); }
      return rerender();
    }
    if (d.kind === 'move' && d.ns !== d.s) return void drop(d.id, d.key, d.title, d.ns, d.len);
    if (d.kind === 'resize' && d.nl !== d.len) return void drop(d.id, d.key, d.title, d.s, d.nl);
    if (d.kind === 'inbox' && d.ns >= 0) return void drop(d.id, d.key, d.title, d.ns, d.len);
    if ((d.kind === 'smove' && d.ns !== d.s) || (d.kind === 'sresize' && d.nl !== d.len)) {
      const s0 = d.kind === 'smove' ? d.ns : d.s, l0 = d.kind === 'smove' ? d.len : d.nl;
      const s = slices?.find((x) => x.id === d.id);
      if (s) { s.start = s0; s.end = s0 + l0; }
      rerender();
      return void moveSlice(d.id, s0, s0 + l0).then(() => loadSl(true)).catch((er) => { note = `没改上：${(er as Error).message}`; void loadSl(true); });
    }
    if (d.kind === 'sel') {
      let a = d.ns, b = d.ns + d.nl;
      if (b - a < 15) b = a + 15;
      a = Math.max(0, Math.min(1435, a)); b = Math.max(a + 5, Math.min(1440, b));
      pick = [a, b]; // 右边点一个类别就记上
      return rerender();
    }
    if (d.kind === 'lift' && d.ns >= 0) {
      const t = getStore().todos.find((x) => x.id === d.id);
      sdlg = { id: '', start: d.ns, end: Math.min(1440, d.ns + d.len), cat: t?.cat && (CATS as readonly string[]).includes(t.cat) ? t.cat : '工作', title: d.title, unplanned: false, planId: t?.feishuId || d.id, planTitle: d.title, planDone: false };
      return rerender();
    }
    rerender();
  };
  root.addEventListener('pointerup', () => end(false));
  root.addEventListener('pointercancel', () => end(true));
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (drag) return end(true);
      if (clash || bye || cand || sdlg || pick || editing()) { clash = null; bye = false; cand = null; sdlg = null; pick = null; closeEdit(); rerender(); }
    }
    if (e.key === 'Enter' && (e.target as HTMLElement).id === 'tdAddT' && !e.isComposing) { e.preventDefault(); (root.querySelector('[data-td="add"]') as HTMLButtonElement | null)?.click(); }
  });
  root.addEventListener('change', (e) => {
    const tdp = (e.target as HTMLElement).dataset?.topdone;
    if (tdp === 'proj' && topDone) { topDone.proj = (e.target as HTMLSelectElement).value; rer(); return; }
    const t = e.target as HTMLSelectElement;
    if (t.matches('[data-td-min]')) { focusMin = +t.value; rerender(); }
  });
  root.addEventListener('input', (e) => {
    const tdn = (e.target as HTMLElement).dataset?.topdone;
    if (tdn === 'next' && topDone) { topDone.next = (e.target as HTMLInputElement).value; return; }
    const t = e.target as HTMLInputElement;
    if (onEditInput(t)) return;
    const k = t.dataset.sd;
    if (k && sdlg) {
      if (k === 'title') sdlg.title = t.value;
      else if (k === 'unplanned') sdlg.unplanned = t.checked;
      else if (k === 'planDone') sdlg.planDone = t.checked;
      else if (k === 'start' || k === 'end') { const m = /^(\d{1,2}):(\d{2})/.exec(t.value); if (m) sdlg[k] = +m[1] * 60 + +m[2]; }
    }
  });

  async function drop(id: string, key: string, title: string, s: number, len: number) {
    const o = firstOverlap(today().blocks, key, s, s + len);
    if (o) { clash = { id, key, title, start: s, len, other: o }; return rerender(); }
    await save(id, s, len);
  }
  async function save(id: string, s: number, len: number) {
    note = '';
    await movePlan(id, s, len);
    rerender();
  }
  async function writeSlice(o: Parameters<typeof saveSlice>[0], optimistic: Slice) {
    slices = [...(slices || []).filter((x) => x.id !== optimistic.id), optimistic].sort((a, b) => a.start - b.start);
    rerender();
    try { await saveSlice(o); note = ''; } catch (er) { note = `没记上：${(er as Error).message}`; }
    await loadSl(true);
  }
  const focusTodo = async (x: TodoItem) => {
    const m = focusMin ?? (x.estMinutes && x.estMinutes >= 5 && x.estMinutes <= 25 ? x.estMinutes : 25);
    await focusOn(x.title, m);
    void petSay(`陪你专注 ${m} 分钟：${x.title}`);
    focusMin = null;
  };

  root.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!b) return;
    if (b.dataset.te) { await onEditClick(b, rerender, focusTodo); return; }
    if (b.dataset.edit) {
      openEdit(b.dataset.edit);
      rerender();
      if (b.dataset.split) (root.querySelector('[data-te="split"]') as HTMLButtonElement | null)?.click();
      return;
    }
    if (b.dataset.axmode) { pick = null; await setLocal((r) => { (r as { axisMode?: Mode }).axisMode = b.dataset.axmode as Mode; }); return rerender(); }
    if (b.dataset.axcat && pick) {
      const [a, z] = pick; pick = null;
      const k = b.dataset.axcat;
      return writeSlice({ start: a, end: z, cat: k, title: k }, { id: 'tmp', start: a, end: z, cat: k, title: k, unplanned: false, source: '', planName: '', cand: false, note: '' });
    }
    if (b.dataset.ax === 'detail' && pick) { sdlg = { id: '', start: pick[0], end: pick[1], cat: '其他', title: '', unplanned: false }; pick = null; return rerender(); }
    if (b.dataset.ax === 'pick-x') { pick = null; return rerender(); }
    if (b.dataset.cd && cand) {
      const s = cand; cand = null;
      if (b.dataset.cd === 'edit') { sdlg = { id: s.id, start: s.start, end: s.end, cat: s.cat, title: s.title, unplanned: s.unplanned }; return rerender(); }
      if (b.dataset.cd === 'ok') { s.cand = false; rerender(); try { await confirmSlice(s.id); note = '确认了，算进今天的统计'; } catch (er) { note = `没确认上：${(er as Error).message}`; } await loadSl(true); return; }
      if (b.dataset.cd === 'del') { slices = (slices || []).filter((x) => x.id !== s.id); rerender(); try { await deleteSlice(s.id); note = '删掉了'; } catch (er) { note = `没删掉：${(er as Error).message}`; } await loadSl(true); return; }
      return rerender();
    }
    if (b.dataset.sdcat && sdlg) { sdlg.cat = b.dataset.sdcat; return rerender(); }
    if (b.dataset.sdb && sdlg) {
      const s = sdlg;
      if (b.dataset.sdb === 'x') { sdlg = null; return rerender(); }
      if (b.dataset.sdb === 'del' && s.id) { sdlg = null; slices = (slices || []).filter((x) => x.id !== s.id); rerender(); try { await deleteSlice(s.id); } catch (er) { note = `没删掉：${(er as Error).message}`; } await loadSl(true); return; }
      if (b.dataset.sdb === 'save') {
        if (s.end <= s.start) { s.err = '结束要晚于开始'; return rerender(); }
        sdlg = null;
        return writeSlice({ id: s.id || undefined, start: s.start, end: s.end, cat: s.cat, title: s.title || s.cat, unplanned: s.unplanned, planTitle: s.planTitle, planId: s.planId, planDone: s.planDone },
          { id: s.id || 'tmp', start: s.start, end: s.end, cat: s.cat, title: s.title || s.cat, unplanned: s.unplanned, source: '', planName: s.planTitle || '', cand: false, note: '' });
      }
    }
    if (b.dataset.pd) {
      const a = b.dataset.pd;
      if (a === 'tab') { pendTab = +(b.dataset.v || 0); pendAll = false; return rerender(); }
      if (a === 'all') { pendAll = true; return rerender(); }
      if (a === 'reload') { pend = null; rerender(); return loadPend(true); }
      if (a === 'go' && pend) {
        const r = [...pend.late, ...pend.loose].find((x) => x.id === b.dataset.id);
        if (!r) return;
        const v = b.dataset.v;
        pend = { late: pend.late.filter((x) => x.id !== r.id), loose: pend.loose.filter((x) => x.id !== r.id) };
        rerender();
        try {
          await reschedule(r, v === 'x' ? null : v === 'done' ? -1 : +(v || 0));
          note = v === 'x' ? `「${r.name}」不做了（已取消）` : v === 'done' ? `「${r.name}」标成${r.day > 0 && r.day < day0(nowMs()) ? '延期已完成' : '已完成'}了` : `「${r.name}」放到${v === '0' ? '今天' : '明天'}了`;
        } catch (er) { note = `没改上：${(er as Error).message}`; }
        return loadPend(true);
      }
    }
    if (b.dataset.catpick) {
      const id = b.dataset.id || '';
      if (b.dataset.catpick === 'pend') { const r = pend && [...pend.late, ...pend.loose].find((x) => x.id === id); if (r) catPick = { kind: 'pend', id, name: r.name, cur: r.cat }; }
      else { const x = getStore().todos.find((y) => y.id === id); if (x) catPick = { kind: 'todo', id, name: x.title, cur: x.cat || '' }; }
      return rerender();
    }
    if (b.dataset.catset !== undefined && catPick) {
      const c = catPick, k = b.dataset.catset;
      catPick = null;
      if (!k || k === c.cur) return rerender();
      if (c.kind === 'todo') { await mutate((d) => { const x = d.todos.find((y) => y.id === c.id); if (x) { x.cat = k; x.feishuDirty = true; } }); note = `「${c.name}」换成${k}了`; return rerender(); }
      if (pend) for (const r of [...pend.late, ...pend.loose]) if (r.id === c.id) r.cat = k;
      rerender();
      try { await setPendCat(c.id, k); note = `「${c.name}」换成${k}了`; } catch (er) { note = `没改上：${(er as Error).message}`; }
      return rerender();
    }
    const cl = b.dataset.cl;
    if (cl && clash) {
      const k = clash; clash = null;
      const o = k.other;
      if (cl === 'shrink') await save(k.id, k.start, o.start - k.start);
      else if (cl === 'after') await drop(k.id, k.key, k.title, Math.min(o.end, 1440 - k.len), k.len);
      else if (cl === 'push' && o.todo) { await movePlan(k.id, k.start, k.len); await save(o.todo.id, Math.min(k.start + k.len, 1440 - blkLen(o)), blkLen(o)); }
      else if (cl === 'allow') await save(k.id, k.start, k.len);
      else rerender();
      return;
    }
    const a = b.dataset.td;
    if (!a) return;
    if (a === 'focus') {
      const x = getStore().todos.find((y) => y.id === b.dataset.id);
      if (!x) return;
      await focusTodo(x);
      return rerender();
    }
    if (a === 'top-open') { topOpen = !topOpen; return rerender(); }
    if (a === 'top-done') {
      const topT = topToday();
      const tdo = getStore().todos.find((x) => x.title === topT);
      const wf = weekFocus().map((x) => ({ id: x.id, name: x.name, next: x.next }));
      topDone = { proj: projOf(topT, tdo?.raw || '', wf), next: '', projs: null, busy: false };
      rerender();
      if (fsOn()) {
        try {
          const all = await pickProjects();
          if (!topDone) return;
          const focusIds = new Set(wf.map((x) => x.id));
          topDone.projs = [...all.filter((x) => focusIds.has(x.id)), ...all.filter((x) => !focusIds.has(x.id) && !/完成|暂停/.test(x.status))];
          if (!topDone.proj) topDone.proj = projOf(topT, tdo?.raw || '', all);
        } catch { /* 读不到项目表：只列本周重点 */ }
        rerender();
      }
      return;
    }
    if (a === 'top-done-x') { topDone = null; return rerender(); }
    if (a === 'top-done-go' && topDone) {
      const dn = topDone, topT = topToday();
      dn.busy = true; rerender();
      try {
        if (dn.proj && fsOn()) {
          await setNext(dn.proj, dn.next.trim());
          await rbMut((r) => { for (const x of r.focus?.items || []) if (x.id === dn.proj) x.next = dn.next.trim(); });
          dropProjCache();
        }
        const tdo = getStore().todos.find((x) => x.title === topT && x.status === '待办');
        if (tdo) await completeTodo(tdo.id);
        await setLocal((x) => { if (x.pickedWhat === topT) x.pickedWhat = ''; });
        note = `划掉了「${topT}」${dn.proj ? (dn.next.trim() ? `，下次番茄：${dn.next.trim()}` : '，项目的「下次番茄做什么」清空了') : ''}`;
        topDone = null;
      } catch (er) { dn.busy = false; note = `没写进去：${(er as Error).message}`; }
      return rerender();
    }
    if (a === 'top-set') { const x = getStore().todos.find((y) => y.id === b.dataset.id); if (x) { await setTopOne(x.title); topOpen = false; note = `今天最重要的一件换成「${x.title}」了`; } return rerender(); }
    if (a === 'bye') { bye = true; return rerender(); }
    if (a === 'bye-x') { bye = false; return rerender(); }
    if (a === 'bye-go') {
      bye = false;
      const ids = unfinishedToday().map((x) => x.id);
      const n = await carryToTomorrow(ids);
      note = `收工！${n} 件挪到明天同一时间了`;
      void petSay(`收工啦，${n} 件挪到明天`);
      return rerender();
    }
    if (a === 'add-x') { addAt = null; return rerender(); }
    if (a === 'add' && addAt != null) {
      const title = (root.querySelector('#tdAddT') as HTMLInputElement | null)?.value.trim() || '';
      const m = +((root.querySelector('#tdAddM') as HTMLSelectElement | null)?.value || 30);
      if (!title) return;
      const st = day0(nowMs()) + addAt * 60000;
      addAt = null;
      await mutate((d) => {
        d.todos.push({
          id: newId('pet'), title, mode: null, due: st, hasTime: true, isDeadline: false, priority: '中', status: '待办', estMinutes: m,
          planStart: st, planEnd: st + m * 60000, doneAt: null, raw: title, createdAt: nowMs(), kind: '日计划', ...(d.trial.active ? { trial: true } : {}),
        });
      });
      return rerender();
    }
  });
  // 时间片每分钟看一次要不要重读（手机那边记的、确认的也能看到）；离开这一页时卸掉
  const iv = window.setInterval(() => { if (!drag && mode() !== 'plan' && root.querySelector('#tdGrid')) void loadSl(); }, 60_000);
  return () => { clearInterval(iv); drag = null; };
}

function label(el: HTMLElement, s: number, len: number) {
  let tm = el.querySelector('.tl-tm') as HTMLElement | null;
  if (!tm) { tm = document.createElement('small'); tm.className = 'tl-tm'; el.querySelector('b')?.after(tm); }
  tm.textContent = `${hm(s)}–${hm(s + len)}`;
  el.style.minHeight = '36px';
}
