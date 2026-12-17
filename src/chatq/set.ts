/** 设置 → 玩法 → 💬 聊天模式（2026-12-15）：开关、多久问一次、想被问哪些话题 */
import { getStore, mutate } from '../store';
import { TOPIC_LABELS } from './topics';

export function chatqSec(): string {
  const c = { on: true, freq: 'mid', off: [] as string[], ...(getStore().settings.chatq || {}) };
  const fq = (v: string, t: string) => `<label class="radio-row"><input type="radio" name="cqFreq" value="${v}" data-chatq="freq" ${c.freq === v ? 'checked' : ''}/><span>${t}</span></label>`;
  return `<p class="lead">桌宠时不时弹一张小问题卡（一次 1–3 道，每道 3 个选项，可以多选或自己说，也可以跳过），比如心情、喝水、晚饭吃什么、今天最想做的一件。回答会写进聊天记录，角色回你一句；要记心情、待办、喝水、记账的，点卡上的按钮才记。</p>
  <div class="opts">
    <label class="opt"><input type="checkbox" data-chatq="on" ${c.on !== false ? 'checked' : ''}/><span class="sw"></span><span class="opt-t"><b>聊天模式</b><small>番茄钟/流程进行中、全屏、勿扰、刚在对话框说过话、离开电脑、早 8 点前和晚 11 点后都不弹</small></span></label>
  </div>
  <div class="clock-styles">${fq('low', '少：1.5–2.5 小时一次')}${fq('mid', '中：45–90 分钟一次（默认）')}${fq('high', '多：25–45 分钟一次')}</div>
  <p class="small">想被问的话题：</p>
  <div class="btns">${TOPIC_LABELS.map(([id, name]) => `<label class="check"><input type="checkbox" data-chatq="topic" value="${id}" ${(c.off || []).includes(id) ? '' : 'checked'}/> ${name}</label>`).join('')}</div>
  <p class="hint">卡片最后一页可以点「1 小时内别问」「今天别问了」。</p>`;
}

/** settings.ts 的 change 里转过来：处理了返回 true */
export async function chatqChange(el: HTMLInputElement): Promise<boolean> {
  const k = el.dataset.chatq;
  if (!k) return false;
  await mutate((d) => {
    const c = { ...(d.settings.chatq || {}) };
    if (k === 'on') c.on = el.checked;
    if (k === 'freq') c.freq = el.value as 'low' | 'mid' | 'high';
    if (k === 'topic') { const off = new Set(c.off || []); if (el.checked) off.delete(el.value); else off.add(el.value); c.off = [...off]; }
    d.settings.chatq = c;
    // 改了频率：下次按新频率重新排
    if (k === 'freq' || k === 'on') d.chatq = { ...(d.chatq || {}), nextAt: 0 };
  });
  return true;
}
