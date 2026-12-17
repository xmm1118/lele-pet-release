/**
 * 乐乐面板 · ☀️ 今天（首页）：正在做 / 现在做这件、今天最重要的一件（✓ 这件已经做完了）、精力、快捷按钮、今天的计划。
 * 卡片和点击都复用时间轴页（views/today.ts，bindToday 绑在同一个内容区上）。
 */
import { emit, openWindow } from '../platform';
import { getStore, mutate, nowMs } from '../store';
import { esc } from '../util';
import { day0 } from '../rhythm/base';
import { energyCap, energyUsed, hm, today, unfinishedToday } from '../rhythm/today';
import { topToday } from '../rhythm/pick';
import { modalsHtml, nowCardHtml, topCardHtml } from './today';
import type { Nav } from './rhythm';

const WD = ['日', '一', '二', '三', '四', '五', '六'];

/** 把一句话交给聊天窗口（和桌宠底栏打字一样：走确认卡，保存前可改） */
export async function sayInChat(text: string) {
  await mutate((d) => { d.inbox = { text, ts: Date.now() }; });
  await openWindow('chat');
}

export function homeHtml(): string {
  const now = nowMs();
  const d = new Date(now);
  const t = today(getStore(), now);
  const left = unfinishedToday(t);
  const used = energyUsed(t.plans), cap = energyCap();
  const p = getStore().pomo;
  const plans = t.plans.slice().sort((a, b) => (a.planStart ?? a.due ?? 9e15) - (b.planStart ?? b.due ?? 9e15));
  const minOf = (ms?: number | null) => (ms ? Math.round((ms - day0(now)) / 60000) : -1);
  const row = (x: (typeof plans)[number]) => {
    const s = minOf(x.planStart ?? (x.hasTime ? x.due : null));
    const done = x.status === '已完成';
    return `<li class="${done ? 'hm-done' : ''}"><span><small class="rb-muted">${s >= 0 ? hm(s) : '没定时间'}</small> <button class="td-tt" data-edit="${esc(x.id)}">${esc(x.title)}</button></span>${done ? '<span class="rb-ok">✓</span>' : ''}</li>`;
  };
  return `<h1>今天 <small class="rb-muted hm-date">${d.getMonth() + 1}月${d.getDate()}日 周${WD[d.getDay()]}</small></h1>
  <p class="lead">还有 ${left.length} 件计划${used > 0 ? ` · <span class="${used > cap ? 'td-over' : ''}">精力 ${used} / ${cap}${used > cap ? '，排得太满了，挑一件挪到明天吧' : ''}</span>` : ''}</p>
  ${nowCardHtml()}
  ${topCardHtml()}
  <div class="rb-card hm-quick"><button class="primary" data-hm="pomo">${p.phase === 'focus' ? '⏹ 停止番茄' : '🍅 开始番茄'}</button><button data-hm="start">🧱 开个头</button><button data-nav="records">😊 记心情</button><button data-hm="day">🌙 复盘今天</button><button data-hm="chat">💬 聊天</button></div>
  <div class="rb-card"><h3>今天的计划 <span class="rb-tag">${plans.length} 件</span><button class="link td-bye" data-nav="timeline">看整天 ›</button></h3>
    ${plans.length ? `<ul class="rb-list hm-plans">${plans.slice(0, 10).map(row).join('')}</ul>${plans.length > 10 ? `<button class="link" data-nav="timeline">还有 ${plans.length - 10} 件，去时间轴看</button>` : ''}` : '<p class="rb-muted">今天还没有计划。去 <button class="link" data-nav="tasks">任务 → 待安排</button> 放一件到今天，或在时间轴上点空白处排一件。</p>'}</div>
  ${modalsHtml(left)}`;
}

export async function homeClick(b: HTMLElement, _render: () => void, _nav: Nav): Promise<boolean> {
  const a = b.dataset.hm;
  if (!a) return false;
  if (a === 'pomo') await emit('tray', 'pomo'); // 桌宠窗口管番茄钟（出准备画面）
  if (a === 'start') await sayInChat(`开个头：${topToday()}`.replace(/：$/, ''));
  if (a === 'day') await sayInChat('复盘今天');
  if (a === 'chat') await openWindow('chat');
  return true;
}

export function homeInput(_e: Event): boolean {
  return false;
}
