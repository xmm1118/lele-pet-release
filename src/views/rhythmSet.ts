/**
 * 设置 → 任务与节奏（2026-12-08 合成乐乐面板时新加的一组）：
 * 待办分类（原「通用」里的「看不出是哪类时，归到」）、节奏提醒、今天页和专注、专注时段提醒、窗口皮肤
 * （后四块原来在「我的节奏 → 提醒」页）。设置页的 onChange / onClick 先交给这里。
 */
import '../rhythm/rb.css';
import { PLAN_CATS } from '../assistant/modes';
import { getStore } from '../store';
import { esc } from '../util';
import { cfgOf, rbMut, RSKINS } from '../rhythm/base';
import { zoneCfg } from '../rhythm/focuszone';

const chk = (k: string, on: boolean, label: string) => `<label class="toggle-chip ${on ? 'on' : ''}"><input type="checkbox" data-cfg="${k}" ${on ? 'checked' : ''}/>${label}</label>`;
const tm = (k: string, v: string, label: string) => `<label class="rb-field"><span>${label}</span><input type="time" data-cfg="${k}" value="${esc(v)}"/></label>`;

/** [小节 id, 小节名, html] */
export function rhySecs(): Array<['cats' | 'remind' | 'rtoday' | 'zone' | 'skin', string, string]> {
  const s = getStore().settings;
  const c = cfgOf();
  const z = zoneCfg();
  return [
    ['cats', '待办分类', `<p class="lead">待办先按关键词分成九类（${PLAN_CATS.join(' / ')}），话里有论文、上课这类字眼就归科研或工作；都看不出来才用下面的默认值。任务卡上的类别标签点一下也能换。</p>
      <label class="num-row"><span>看不出是哪类时，归到</span><select data-set="defaultCat">${PLAN_CATS.map((k) => `<option ${k === (s.defaultCat || '日常') ? 'selected' : ''}>${k}</option>`).join('')}</select></label>`],
    ['remind', '节奏提醒', `<p class="lead">提醒前先查飞书：已经填了就不催；一天只提一次，点「晚点」一小时后再说。</p>
      <div class="rb-card"><div class="acc-row">${chk('on', c.on, '节奏提醒')}${chk('expOn', c.expOn, '改进实验打卡提醒')}</div>
      ${tm('weekAt', c.weekAt, '周日晚提醒周复盘')}${tm('monthAt', c.monthAt, '月底最后一天提醒生命之花 + 月复盘')}${tm('quarterAt', c.quarterAt, '季初三周内每天提醒季度目标（从几点起）')}${tm('expAt', c.expAt, '改进实验打卡提醒')}
      <p class="rb-muted">周一、周二白天会补提上周的周复盘；1–5 号白天补提上个月的月复盘。</p></div>`],
    ['rtoday', '今天页和专注', `<div class="rb-card"><div class="acc-row">${chk('checkIn', c.checkIn, '专注过半问一句')}${chk('voice', c.voice, '流程语音报步')}${chk('sector', c.sector || c.skin === 'stone', '红色扇形倒计时')}</div>
      <label class="rb-field"><span>每天精力上限（轻 1 / 中 2 / 重 3 点，超了「今天」和时间轴上红字提示）</span><input type="number" min="3" max="30" data-cfg="energyCap" value="${c.energyCap}"/></label>
      <p class="rb-muted">专注 15 分钟以上的一轮过半时，桌宠问一句「还在做吗」，一轮只问一次。流程语音报步：跑流程时念「第 N 步，标题，M 分钟」。扇形倒计时显示在「今天」页和计时屏（预设样式）上，石头记皮肤默认就有。「主动问要不要专注」在 番茄钟与专注 → 专注监测 里。</p></div>`],
    ['zone', '专注时段提醒', `<div class="rb-card"><div class="acc-row">${chk('fzOn', z.fzOn, '开')}${chk('fzPomo', z.fzPomo, '番茄进行中')}${chk('fzSleep', z.fzSleep, '睡觉时间')}</div>
      <label class="rb-field"><span>睡觉时间（空着就用「空闲时间」里带「睡」的固定时间）</span><input data-cfg="fzSleepRange" value="${esc(z.fzSleepRange)}" placeholder="23:30-07:00"/></label>
      <label class="rb-field"><span>自己定的专注时段（逗号隔开）</span><input data-cfg="fzCustom" value="${esc(z.fzCustom)}" placeholder="09:00-11:30, 14:00-17:00"/></label>
      <div class="acc-row"><label class="rb-field"><span>连续刷多少分钟提醒</span><input type="number" min="5" max="180" data-cfg="fzCont" value="${z.fzCont}"/></label><label class="rb-field"><span>最近一小时累计多少分钟提醒</span><input type="number" min="5" max="180" data-cfg="fzWin" value="${z.fzWin}"/></label></div>
      <p class="rb-muted">只在这些时段里管：前台是「刷视频 / 娱乐」类软件，连续刷够了或者一小时里累计够了，桌宠说一句；同一时段至少隔 20 分钟才再说。和「番茄里刷视频」「连续分心问要不要专注」两种提醒共用 5 分钟的间隔，不会一起弹。</p></div>`],
    ['skin', '面板皮肤', `<div class="rb-chips">${RSKINS.map(([k, n]) => `<button class="rb-chip ${c.skin === k ? 'on' : ''}" data-skin="${k}">${n}</button>`).join('')}</div>
      <p class="rb-muted">换乐乐面板里 今天 / 时间轴 / 任务 / 记录 / 复盘 / 工具箱 这几页的颜色（设置页不变）。翁法罗斯·昼是白天用的亮色，翁法罗斯·夜是暗色。</p>`],
  ];
}

/** 处理了返回 true */
export function rhyChange(e: Event): boolean {
  const t = e.target as HTMLInputElement;
  const key = t.dataset?.cfg;
  if (!key) return false;
  const v: boolean | string | number = t.type === 'checkbox' ? t.checked : t.type === 'number' ? (key.startsWith('fz') ? Math.max(5, Math.min(180, Math.round(+t.value || 40))) : Math.max(3, Math.min(30, Math.round(+t.value || 10)))) : t.value;
  if (e.type === 'change') void rbMut((r) => { r.cfg = { ...(r.cfg || {}), [key]: v }; });
  return true;
}

export async function rhyClick(b: HTMLElement): Promise<boolean> {
  if (b.dataset.skin === undefined) return false;
  const v = b.dataset.skin as (typeof RSKINS)[number][0];
  await rbMut((r) => { r.cfg = { ...(r.cfg || {}), skin: v }; });
  return true;
}
