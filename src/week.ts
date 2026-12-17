/**
 * 本周安排（她 2026-12-01 要的）：桌宠模式和胶囊模式都能看。
 * 固定 = 本周内有日期的待办/日程，按星期几分组；未排期 = 没日期的，加上本周的「周计划」。
 * 本周以前没做完的单独列在最上面。
 */
import { isOpenTodo, type StoreData, type TodoItem } from './store';
import { weekRange, dayStart } from './sync/feishu';
import { esc } from './util';

const WD = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const p2 = (n: number) => String(n).padStart(2, '0');

export interface WeekData {
  overdue: TodoItem[];
  days: { label: string; today: boolean; items: TodoItem[] }[];
  loose: TodoItem[];
}

export function weekData(d: StoreData, nowMs: number): WeekData {
  const [ws, we] = weekRange(nowMs);
  const today = dayStart(nowMs);
  const open = d.todos.filter((t) => isOpenTodo(t) && !t.trial);
  const when = (t: TodoItem) => t.planStart ?? t.due;
  const days = WD.map((label, i) => ({ label, today: ws + i * 86400000 === today, items: [] as TodoItem[] }));
  const overdue: TodoItem[] = [];
  const loose: TodoItem[] = [];
  for (const t of open) {
    const w = when(t);
    if (t.kind === '周计划' || t.kind === '月计划') { if (w == null || (w >= ws && w <= we) || t.kind === '月计划') loose.push(t); else if (w > we) continue; else overdue.push(t); continue; }
    if (w == null) { loose.push(t); continue; }
    if (w < ws) { overdue.push(t); continue; }
    if (w > we) continue;
    const i = Math.min(6, Math.floor((dayStart(w) - ws) / 86400000));
    days[i].items.push(t);
  }
  days.forEach((x) => x.items.sort((a, b) => (when(a) ?? 0) - (when(b) ?? 0)));
  overdue.sort((a, b) => (when(a) ?? 0) - (when(b) ?? 0));
  return { overdue, days, loose };
}

/** doneAttr：勾掉按钮上的属性（胶囊用 data-cap="done"，桌宠用 data-act="wk-done"，面板任务页 data-wk="done"）；cats：显示能点的类别标签（面板任务页） */
export function weekHtml(d: StoreData, nowMs: number, doneAttr: string, cats = false): string {
  const w = weekData(d, nowMs);
  const tm = (t: TodoItem) => {
    const v = t.planStart ?? t.due;
    if (!v || !t.hasTime) return '';
    const x = new Date(v);
    return `${p2(x.getHours())}:${p2(x.getMinutes())}`;
  };
  const md = (t: TodoItem) => { const v = t.planStart ?? t.due; if (!v) return ''; const x = new Date(v); return `${x.getMonth() + 1}/${x.getDate()}`; };
  const li = (t: TodoItem, extra: string) =>
    `<li><button class="wk-check" ${doneAttr} data-id="${esc(t.id)}" title="完成">○</button><button class="wk-t" ${doneAttr.replace('done', 'edit')} data-id="${esc(t.id)}" title="点开改：内容、日期、状态、拆分">${esc(t.title)}</button>${cats ? `<button class="cat-tag" data-catpick="todo" data-id="${esc(t.id)}" title="点一下换类别">${esc(t.cat || '未分类')}</button>` : ''}${extra ? `<small>${esc(extra)}</small>` : ''}${doneAttr.includes('wk-done') ? `<button class="wk-start" data-act="rh-start" data-title="${esc(t.title)}" title="做不起来？拆出第一步">开个头</button>` : ''}</li>`;
  const sec = (title: string, items: string, cls = '') => `<div class="wk-sec ${cls}"><div class="wk-h">${title}</div><ul>${items}</ul></div>`;
  let out = '';
  if (w.overdue.length) out += sec(`没做完的 ${w.overdue.length}`, w.overdue.map((t) => li(t, md(t))).join(''), 'wk-late');
  const fixed = w.days.filter((x) => x.items.length || x.today);
  out += `<div class="wk-sec"><div class="wk-h">本周固定</div>${
    fixed.some((x) => x.items.length)
      ? fixed.map((x) => `<div class="wk-day ${x.today ? 'today' : ''}"><b>${x.label}${x.today ? ' · 今天' : ''}</b><ul>${x.items.length ? x.items.map((t) => li(t, tm(t))).join('') : '<li class="wk-empty">空着</li>'}</ul></div>`).join('')
      : '<p class="wk-empty">这周还没有定了日子的事</p>'
  }</div>`;
  out += sec(`未排期 ${w.loose.length}`, w.loose.length ? w.loose.map((t) => li(t, t.kind === '周计划' ? '周计划' : t.kind === '月计划' ? '月计划' : '')).join('') : '<li class="wk-empty">没有</li>');
  return `<div class="wk">${out}</div>`;
}
