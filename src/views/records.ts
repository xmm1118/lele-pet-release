/**
 * 乐乐面板 · 📒 记录：今天记了什么——三餐、记账、打卡、灵感、心情。
 * 先读这台电脑上存的（聊天里记过的都在本机有一份，礼物版没飞书也能看）；「＋ 记一条」把这句话交给聊天窗口，走原来的确认卡。
 * 心情那块由 views/rhythm.ts 画（点脸直接记、写一句记），这里只排版。
 * 2026-12-15：上面加「时间去哪了」（views/activityView.ts）：日/周/月切换；周/月时下面的记录卡换成这段时间的一行小结。
 */
import { getStore, isoDay } from '../store';
import { esc } from '../util';
import { MEAL_ORDER, mealsOn } from '../meals';
import { sayInChat } from './home';
import { activityHtml } from './activityView';
import { nowMs } from '../store';
import type { Range } from '../activity';

type Exp = { id: string; amount: number; goods: string; merchant: string; category: string; date: number; currency?: string };
type Hab = { id: string; name: string; amount: number; unit: string; sub: string; date: number };
const KINDS = {
  meal: { ph: '午饭吃了番茄炒蛋和米饭', pre: '' },
  exp: { ph: '午饭 25 元 / 打车 18', pre: '记账 ' },
  habit: { ph: '喝水 300ml / 跑步 30 分钟 / 打卡 读书', pre: '' },
  idea: { ph: '剖面图可以做成翻翻书', pre: '灵感：' },
} as const;
type Kind = keyof typeof KINDS;
const drafts: Record<string, string> = {};
let days = 0; // 日视图：0 今天，1 昨天…；周/月视图：往前几周/几个月
let range: Range = 'day';
let year = 0;
let note = '';

const dayStart = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const hm = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

function addRow(k: Kind): string {
  return `<div class="rec-add"><input id="rec-in-${k}" data-rec-in="${k}" value="${esc(drafts[k] || '')}" placeholder="${esc(KINDS[k].ph)}" autocomplete="off"/><button class="primary" data-rec="${k}">＋ 记一条</button></div>`;
}

function rangeSpan(): [number, number] {
  const t = new Date(dayStart(nowMs()));
  if (range === 'day') { t.setDate(t.getDate() - days); const a = t.getTime(); t.setDate(t.getDate() + 1); return [a, t.getTime()]; }
  if (range === 'week') { const mon = !getStore().settings.calSunday; t.setDate(t.getDate() - ((t.getDay() + (mon ? 6 : 0)) % 7) - days * 7); const a = t.getTime(); t.setDate(t.getDate() + 7); return [a, t.getTime()]; }
  t.setDate(1); t.setMonth(t.getMonth() - days); const a = t.getTime(); t.setMonth(t.getMonth() + 1); return [a, t.getTime()];
}

export function recordsHtml(moodCard: string): string {
  const [d0, d1] = rangeSpan();
  const st = getStore() as ReturnType<typeof getStore> & { expenses?: Exp[]; habitLogs?: Hab[] };
  if (!year) year = new Date(nowMs()).getFullYear();
  const act = activityHtml(st, range, days, year);
  const head = (label: string) => `<h1 class="rec-h1">记录 <span class="rb-seg rec-range">${(['day', 'week', 'month'] as Range[]).map((r) => `<button data-recrange="${r}" class="${range === r ? 'on' : ''}">${r === 'day' ? '日' : r === 'week' ? '周' : '月'}</button>`).join('')}</span><span class="rb-seg rec-day"><button data-recday="1" title="往前">‹</button><b>${label}</b><button data-recday="-1" ${days === 0 ? 'disabled' : ''} title="往后">›</button></span></h1>`;
  if (range !== 'day') {
    const { label } = (() => { const a = new Date(d0), b = new Date(d1 - 1); return { label: range === 'week' ? (days === 0 ? '本周' : days === 1 ? '上周' : `${a.getMonth() + 1}/${a.getDate()}–${b.getMonth() + 1}/${b.getDate()}`) : (days === 0 ? '本月' : days === 1 ? '上个月' : `${a.getFullYear()}年${a.getMonth() + 1}月`) }; })();
    const nMeals = (st.meals || []).filter((m) => !m.deleted && m.at >= d0 && m.at < d1).length;
    const exps = (st.expenses || []).filter((x) => x.date >= d0 && x.date < d1);
    const sum = exps.reduce((a, x) => a + (x.currency && x.currency !== 'CNY' ? 0 : x.amount || 0), 0);
    const nHab = (st.habitLogs || []).filter((x) => x.date >= d0 && x.date < d1).length;
    const nIdea = st.ideas.filter((x) => !x.trial && x.createdAt >= d0 && x.createdAt < d1).length;
    return `${head(label)}
  <p class="lead">${label}的时间都花在哪了；三餐、账、打卡、灵感切到「日」看每一条。</p>
  ${act}
  <div class="rb-card rec-range-sum"><h3>📒 ${label}记了</h3><p>🍚 三餐 <b>${nMeals}</b> 顿 · 💰 记账 <b>${exps.length}</b> 笔${sum ? `（¥${Math.round(sum * 100) / 100}）` : ''} · ✅ 打卡 <b>${nHab}</b> 次 · 💡 灵感 <b>${nIdea}</b> 条</p></div>
  <p class="rb-muted">只显示这台电脑上记的；手机上记的在飞书表里看。</p>`;
  }
  const date = isoDay(new Date(d0));
  const meals = mealsOn(date).slice().sort((a, b) => MEAL_ORDER.indexOf(a.mealType) - MEAL_ORDER.indexOf(b.mealType) || a.at - b.at);
  const exps = (st.expenses || []).filter((x) => x.date >= d0 && x.date < d1);
  const sum = exps.reduce((a, x) => a + (x.currency && x.currency !== 'CNY' ? 0 : x.amount || 0), 0);
  const habs = (st.habitLogs || []).filter((x) => x.date >= d0 && x.date < d1);
  const byHab = new Map<string, { amount: number; unit: string; n: number }>();
  for (const h of habs) { const v = byHab.get(h.name) || { amount: 0, unit: h.unit, n: 0 }; v.amount += h.amount || 0; v.n++; byHab.set(h.name, v); }
  const ideas = st.ideas.filter((x) => !x.trial && x.createdAt >= d0 && x.createdAt < d1).sort((a, b) => b.createdAt - a.createdAt);
  const label = days === 0 ? '今天' : days === 1 ? '昨天' : `${new Date(d0).getMonth() + 1}月${new Date(d0).getDate()}日`;
  return `${head(label)}
  <p class="lead">今天的时间花在哪了，加上聊天里记过的三餐、账、打卡、灵感、心情。「＋ 记一条」会交给聊天窗口，确认后才存。</p>
  ${act}
  ${note ? `<p class="rb-msg">${esc(note)}</p>` : ''}
  <div class="rec-grid">
  <div class="rb-card" id="rec-meal"><h3>🍚 三餐 <span class="rb-tag">${meals.length} 顿</span></h3>
    ${meals.length ? `<ul class="rb-list">${meals.map((m) => `<li><span><b>${esc(m.mealType)}</b> ${esc(m.dishes.join('、') || m.raw)}</span><small class="rb-muted">${hm(m.at)}${m.source === '实拍' ? ' · 📷' : ''}</small></li>`).join('')}</ul>` : '<p class="rb-muted">还没记。</p>'}
    ${days === 0 ? addRow('meal') : ''}</div>
  <div class="rb-card" id="rec-exp"><h3>💰 记账 <span class="rb-tag">${exps.length} 笔${sum ? ` · ¥${Math.round(sum * 100) / 100}` : ''}</span></h3>
    ${exps.length ? `<ul class="rb-list">${exps.slice().reverse().map((x) => `<li><span><b>${x.currency && x.currency !== 'CNY' ? esc(x.currency) + ' ' : '¥'}${x.amount}</b> ${esc([x.goods, x.merchant].filter(Boolean).join(' · ') || '（没写买了什么）')}</span><small class="rb-muted">${esc(x.category || '')}</small></li>`).join('')}</ul>` : '<p class="rb-muted">还没记。</p>'}
    ${days === 0 ? addRow('exp') : ''}</div>
  <div class="rb-card" id="rec-habit"><h3>✅ 打卡 <span class="rb-tag">${byHab.size} 项</span></h3>
    ${byHab.size ? `<ul class="rb-list">${[...byHab].map(([n, v]) => `<li><span><b>${esc(n)}</b> ${v.amount ? `${v.amount}${esc(v.unit || '')}` : ''}</span><small class="rb-muted">${v.n} 次</small></li>`).join('')}</ul>` : '<p class="rb-muted">还没打卡。</p>'}
    ${days === 0 ? addRow('habit') : ''}</div>
  <div class="rb-card" id="rec-idea"><h3>💡 灵感 <span class="rb-tag">${ideas.length} 条</span></h3>
    ${ideas.length ? `<ul class="rb-list">${ideas.slice(0, 12).map((x) => `<li><span>${esc(x.content)}${x.tags.length ? ` <small class="rb-muted">${esc(x.tags.map((t) => '#' + t).join(' '))}</small>` : ''}</span><small class="rb-muted">${hm(x.createdAt)}</small></li>`).join('')}</ul>` : '<p class="rb-muted">还没记。</p>'}
    ${days === 0 ? addRow('idea') : ''}</div>
  </div>
  ${days === 0 ? moodCard : ''}
  <p class="rb-muted">只显示这台电脑上记的；手机上记的在飞书表里看。</p>`;
}

export async function recordsClick(b: HTMLElement, render: () => void): Promise<boolean> {
  if (b.dataset.recday) { days = Math.max(0, Math.min(range === 'day' ? 800 : range === 'week' ? 120 : 30, days + +b.dataset.recday)); note = ''; render(); return true; }
  if (b.dataset.recrange) { const r = b.dataset.recrange as Range; if (r !== range) { range = r; days = 0; } note = ''; render(); return true; }
  if (b.dataset.acty) { year = Math.min(new Date(nowMs()).getFullYear(), (year || new Date(nowMs()).getFullYear()) + -b.dataset.acty); render(); return true; }
  if (b.dataset.acthm) {
    // 热力图点格子：跳到那天的日视图
    const [y, m, dd] = b.dataset.acthm.split('-').map(Number);
    range = 'day';
    days = Math.max(0, Math.round((dayStart(nowMs()) - new Date(y, m - 1, dd).getTime()) / 86_400_000));
    note = '';
    render();
    document.getElementById('rec-act')?.scrollIntoView({ block: 'start' });
    return true;
  }
  const k = b.dataset.rec as Kind | undefined;
  if (!k || !(k in KINDS)) return false;
  const inp = document.getElementById(`rec-in-${k}`) as HTMLInputElement | null;
  const v = (inp?.value || drafts[k] || '').trim();
  if (!v) { inp?.focus(); return true; }
  const pre = KINDS[k].pre;
  drafts[k] = '';
  note = '交给聊天窗口了，在那边确认一下';
  render();
  await sayInChat(pre && !v.startsWith(pre.trim()) ? pre + v : v);
  return true;
}

export function recordsInput(e: Event): boolean {
  const t = e.target as HTMLInputElement;
  const k = t.dataset?.recIn;
  if (!k) return false;
  drafts[k] = t.value;
  if (e.type === 'input') return true;
  return true;
}

/** 输入框里按回车 = 点「＋ 记一条」 */
export function recordsKey(e: KeyboardEvent): boolean {
  const t = e.target as HTMLInputElement;
  const k = t.dataset?.recIn;
  if (!k || e.key !== 'Enter' || e.isComposing) return false;
  e.preventDefault();
  (document.querySelector(`[data-rec="${k}"]`) as HTMLButtonElement | null)?.click();
  return true;
}

