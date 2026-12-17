/**
 * 番茄钟「准备」画面（她 2026-12-03）：所有角色点🍅先出这一张——
 * 预设 25+5 / 45+10 / 60+10 / 自定义（专注分钟 + 休息分钟），点「开始」才开始。
 * 只在一处启动：beginPomo 写进本机数据（settings.pomoFocus/pomoBreak + pomo），
 * 其它窗口（计时屏那一页、桌宠身边的小场景）和手机（pomoSync）都跟着这份数据走。
 * 勾了「记住上次，下次直接开始」：下次点🍅不出这张，直接按上次的时长开始；去设置「番茄钟与提醒」里可以取消。
 */
import './pomoPrep.css';
import { saveTodo, startPomo } from './actions';
import { getStore, isOpenTodo, isoDay, mutate, now } from './store';
import { esc } from './util';
import { topToday } from './rhythm/pick';

export const PRESETS: [number, number][] = [[25, 5], [45, 10], [60, 10]];

const clamp = (v: number, lo: number, hi: number, dft: number) => (Number.isFinite(v) && v > 0 ? Math.max(lo, Math.min(hi, Math.round(v))) : dft);

/**
 * 别的地方带着时长来开番茄（开个头的一步，2026-12-06）：focus 预填进准备画面，task 作为这一轮的任务名；
 * keep=true 时这次的时长不写成下次的默认（开个头一步可能只有 2 分钟）。
 */
export interface PrepOpts {
  focus?: number; brk?: number; rem?: boolean; task?: string; keep?: boolean; card?: string; go?: string;
  /** 先选这轮做什么（2026-12-09）：今天最重要的一件排第一、今天的计划/待办里没做完的，可以「＋ 新增任务」；task 有值时默认选它 */
  pick?: boolean;
  /** 只出任务选择 + 开始（勾了「记住上次」时不再出时长那几个按钮，按上次的时长） */
  compact?: boolean;
}

/** 选任务的候选：已有的任务上下文 > 今天最重要的一件 > 今天（含过期）没做完的计划/待办 > 没定日期的待办，最多 12 条 */
export function taskChoices(cur = ''): { list: string[]; top: string } {
  let top = '';
  try { top = topToday(); } catch { /* 节奏数据还没好 */ }
  const day = isoDay(now());
  const when = (t: { planStart?: number | null; due?: number | null }) => t.planStart ?? t.due ?? null;
  const open = getStore().todos.filter((t) => isOpenTodo(t) && !t.trial);
  const today = open.filter((t) => { const v = when(t); return v != null && isoDay(new Date(v)) <= day; }).sort((a, b) => (when(a) ?? 0) - (when(b) ?? 0));
  const undated = open.filter((t) => when(t) == null).sort((a, b) => b.createdAt - a.createdAt);
  const seen = new Set<string>();
  const list: string[] = [];
  for (const t of [cur, top, ...today.map((x) => x.title), ...undated.map((x) => x.title)]) {
    const v = (t || '').trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    list.push(v);
    if (list.length >= 12) break;
  }
  return { list, top };
}

let pickSeq = 0;
const taskRow = (name: string, t: string, on: boolean, star: boolean) => `<label class="pp-ti${on ? ' on' : ''}"><input type="radio" name="${name}" value="${esc(t)}"${on ? ' checked' : ''}/><span>${star ? '<b class="pp-star">最重要</b>' : ''}${t ? esc(t) : '<i>先不定，专注一会儿再说</i>'}</span></label>`;
function pickHTML(cur: string) {
  const { list, top } = taskChoices(cur);
  const sel = cur.trim() || top || list[0] || '';
  const name = `pp-task-${++pickSeq}`; // 一张卡一组（每次画都是新的一组，不和别的卡串）
  return `<div class="pp-task" data-pp-pick="${name}"><div class="pp-tl">这一轮做什么</div>
    <div class="pp-tlist">${list.map((t) => taskRow(name, t, t === sel, !!top && t === top)).join('')}${taskRow(name, '', !sel, false)}</div>
    <button type="button" class="pp-add" data-pp="add">＋ 新增任务</button>
    <div class="pp-addrow" hidden><input type="text" maxlength="80" data-pp-in="new" name="pp-new" placeholder="一句话写下要做的事，回车加上"/><button type="button" data-pp="add-ok">加上</button></div>
  </div>`;
}

/** 准备画面里现在选的任务；没有任务选择区返回 null */
export function readTask(box: HTMLElement): string | null {
  const pk = box.querySelector<HTMLElement>('[data-pp-pick]');
  if (!pk) return null;
  return pk.querySelector<HTMLInputElement>('input[type=radio]:checked')?.value ?? '';
}

/** 「＋ 新增任务」：和待办新增一样存进本机待办（今天、没具体时间、中优先级），有飞书就照常同步上去；加到列表最上面并选中 */
async function addTask(box: HTMLElement) {
  const pk = box.querySelector<HTMLElement>('[data-pp-pick]');
  const inp = box.querySelector<HTMLInputElement>('[data-pp-in="new"]');
  const v = inp?.value.trim() || '';
  if (!pk || !inp) return;
  if (!v) { inp.focus(); return; }
  const s = getStore().settings;
  const d = new Date(now()); d.setHours(23, 59, 0, 0);
  const it = await saveTodo({ title: v, mode: s.mode, cat: s.defaultCat || undefined, due: d.getTime(), hasTime: false, isDeadline: false, priority: '中', estMinutes: null, raw: `开始专注时新增：${v}` });
  // 马上就要做它：今天不再弹「今天截止：…」
  await mutate((x) => { const t = x.todos.find((y) => y.id === it.id); if (t) t.reminded = [...(t.reminded || []), 'day']; });
  const list = pk.querySelector<HTMLElement>('.pp-tlist')!;
  list.querySelectorAll('.pp-ti').forEach((x) => x.classList.remove('on'));
  const old = [...list.querySelectorAll<HTMLInputElement>('input[type=radio]')].find((x) => x.value === v);
  if (old) { old.checked = true; old.closest('.pp-ti')?.classList.add('on'); }
  else { list.insertAdjacentHTML('afterbegin', taskRow(pk.dataset.ppPick || 'pp-task', v, true, false)); list.scrollTop = 0; }
  inp.value = '';
  (box.querySelector('.pp-addrow') as HTMLElement).hidden = true;
  (box.querySelector('.pp-add') as HTMLElement).hidden = false;
}

/** 准备画面的内容（桌宠小卡片、计时屏、对话窗里开个头都用这一份）；cls 加在最外层 */
export function prepHTML(cls = '', title = '🍅 准备开始番茄钟', o: PrepOpts = {}) {
  const s = getStore().settings;
  const f = o.focus || s.pomoFocus || 25, b = o.brk || s.pomoBreak || 5;
  const preset = PRESETS.findIndex(([x, y]) => x === f && y === b);
  const btn = (i: number, [x, y]: [number, number]) => `<button type="button" class="pp-opt${preset === i ? ' on' : ''}" data-pp="preset" data-f="${x}" data-b="${y}"><b>${x}</b><small>+${y} 休息</small></button>`;
  const data = `${o.task ? ` data-pp-task="${esc(o.task)}"` : ''}${o.keep ? ' data-pp-keep="1"' : ''}${o.card ? ` data-pp-card="${esc(o.card)}"` : ''}`;
  const pick = o.pick ? pickHTML(o.task || '') : '';
  if (o.compact) return `<div class="pp pp-compact ${esc(cls)}" data-pp-box="1"${data} data-pp-f="${f}" data-pp-b="${b}">
    <div class="pp-h"><span>${esc(title)}</span><button type="button" class="pp-x" data-pp="cancel" title="不开始">✕</button></div>
    ${pick}
    <button type="button" class="pp-go" data-pp="go">${esc(o.go || '开始专注')} <span class="pp-sum">${f} 分钟</span></button>
  </div>`;
  return `<div class="pp ${esc(cls)}" data-pp-box="1"${data}>
    <div class="pp-h"><span>${esc(title)}</span><button type="button" class="pp-x" data-pp="cancel" title="不开始">✕</button></div>
    ${pick}
    <div class="pp-opts">${PRESETS.map((p, i) => btn(i, p)).join('')}<button type="button" class="pp-opt${preset < 0 ? ' on' : ''}" data-pp="custom"><b>自定义</b><small>${preset < 0 ? `${f}+${b}` : '自己填'}</small></button></div>
    <div class="pp-custom"${preset < 0 ? '' : ' hidden'}><label>专注 <input type="number" min="1" max="180" value="${f}" data-pp-in="f" name="pp-f"/> 分钟</label><label>休息 <input type="number" min="1" max="60" value="${b}" data-pp-in="b" name="pp-b"/> 分钟</label></div>
    <label class="pp-rem"><input type="checkbox" data-pp-in="rem" name="pp-rem"${(o.rem ?? s.pomoRemember) ? ' checked' : ''}/> 记住上次，下次直接开始</label>
    <button type="button" class="pp-go" data-pp="go">${esc(o.go || '开始专注')} <span class="pp-sum">${f} 分钟</span></button>
  </div>`;
}

/** 读准备画面现在选的时长 */
export function readPrep(box: HTMLElement): { focus: number; brk: number; remember: boolean } {
  const on = box.querySelector<HTMLElement>('.pp-opt.on');
  const s = getStore().settings;
  let focus = s.pomoFocus || 25, brk = s.pomoBreak || 5;
  if (box.classList.contains('pp-compact')) return { focus: Number(box.dataset.ppF) || focus, brk: Number(box.dataset.ppB) || brk, remember: !!s.pomoRemember };
  if (on?.dataset.pp === 'preset') { focus = Number(on.dataset.f); brk = Number(on.dataset.b); }
  else {
    focus = clamp(Number(box.querySelector<HTMLInputElement>('[data-pp-in="f"]')?.value), 1, 180, focus);
    brk = clamp(Number(box.querySelector<HTMLInputElement>('[data-pp-in="b"]')?.value), 1, 60, brk);
  }
  const remember = !!box.querySelector<HTMLInputElement>('[data-pp-in="rem"]')?.checked;
  return { focus, brk, remember };
}

/**
 * 给装着准备画面的容器挂事件（委托，容器里内容可以随时重画）。
 * onGo 在数据写好、番茄钟已经开始之后调用；onCancel 点 ✕。
 */
export function bindPrep(host: HTMLElement, onGo: (r: { focus: number; brk: number }, box: HTMLElement) => void, onCancel: (box: HTMLElement) => void, onChange?: (r: { focus: number; brk: number; remember: boolean }, box: HTMLElement) => void) {
  const sum = (box: HTMLElement) => { const r = readPrep(box); const el = box.querySelector('.pp-sum'); if (el) el.textContent = `${r.focus} 分钟`; onChange?.(r, box); };
  host.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pp]');
    const box = b?.closest<HTMLElement>('[data-pp-box]');
    if (!b || !box) return;
    e.stopPropagation();
    const k = b.dataset.pp;
    if (k === 'preset' || k === 'custom') {
      box.querySelectorAll('.pp-opt').forEach((x) => x.classList.toggle('on', x === b));
      (box.querySelector('.pp-custom') as HTMLElement).hidden = k !== 'custom';
      if (k === 'custom') box.querySelector<HTMLInputElement>('[data-pp-in="f"]')?.focus();
      sum(box);
    }
    if (k === 'cancel') onCancel(box);
    if (k === 'add') {
      b.hidden = true;
      const row = box.querySelector<HTMLElement>('.pp-addrow');
      if (row) { row.hidden = false; row.querySelector<HTMLInputElement>('input')?.focus(); }
      onChange?.(readPrep(box), box);
    }
    if (k === 'add-ok') { await addTask(box); onChange?.(readPrep(box), box); }
    if (k === 'go') {
      const r = readPrep(box);
      const picked = readTask(box);
      await beginPomo(r.focus, r.brk, r.remember, picked ?? (box.dataset.ppTask || ''), box.dataset.ppKeep === '1', picked !== null);
      onGo(r, box);
    }
  });
  host.addEventListener('input', (e) => { const box = (e.target as HTMLElement).closest<HTMLElement>('[data-pp-box]'); if (box) sum(box); });
  host.addEventListener('change', (e) => {
    const r = e.target as HTMLInputElement;
    if (r.type !== 'radio' || !r.closest('[data-pp-pick]')) return;
    r.closest('.pp-tlist')?.querySelectorAll('.pp-ti').forEach((x) => x.classList.toggle('on', x.contains(r)));
  });
  host.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (e.key === 'Enter' && t.dataset?.ppIn === 'new') { e.preventDefault(); e.stopPropagation(); if (!e.isComposing) t.closest('[data-pp-box]')?.querySelector<HTMLButtonElement>('[data-pp="add-ok"]')?.click(); return; }
    if (e.key === 'Enter' && (e.target as HTMLElement).closest('[data-pp-box]')) { e.preventDefault(); (e.target as HTMLElement).closest('[data-pp-box]')?.querySelector<HTMLButtonElement>('.pp-go')?.click(); }
  });
}

/**
 * 唯一的开始入口：记下这次的时长（下次准备画面默认选它），再开始一轮。
 * keep=true（开个头一步）：时长只用这一轮，不改默认；休息时长照记。
 * 一定从「专注」开始：startPomo 把 phase 直接写成 focus（之前的休息/残留状态一并覆盖），计时屏那一页的残留休息由 timer.ts bridgeClock 跳过。
 */
export async function beginPomo(focus: number, brk: number, remember?: boolean, task = '', keep = false, exact = false) {
  const f = clamp(focus, 1, 180, getStore().settings.pomoFocus || 25);
  await mutate((d) => {
    if (!keep) d.settings.pomoFocus = f;
    d.settings.pomoBreak = clamp(brk, 1, 60, 5);
    if (remember !== undefined) d.settings.pomoRemember = remember;
  });
  // exact：准备画面里明确选了（包括「先不定」），就用选的，不再拿上一轮的任务名兜底
  await startPomo(f, exact ? task : task || getStore().pomo.task || '');
}

/** 点🍅时要不要跳过准备画面 */
export const skipPrep = () => !!getStore().settings.pomoRemember;
