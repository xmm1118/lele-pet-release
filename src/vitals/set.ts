/** 设置 → 玩法 → 状态数值（2026-12-15）：总开关（默认关）+ 四个数值各自开关 + 提醒/影响动作两个小开关 + 现在的值 */
import { getStore, mutate } from '../store';
import { esc } from '../util';
import { freshState, level, LOW, vcfgOf, VICO, VKEYS, VNAME, type VCfg } from './model';
import { restartState } from './index';

const TIP: Record<string, string> = {
  hunger: '慢慢变饿（每小时 -6）；在对话框记一餐 +35、零食 +15',
  mood: '慢慢变闷（每小时 -4）；单击摸摸 +4、喝水 +3、完成番茄 +6、回答聊天卡 +3',
  energy: '干活时掉（每小时 -5，番茄专注 -8），离开电脑休息时回升；吃饭 +8、喝水 +4',
  favor: '不会自己掉；摸摸、完成番茄、喝水、吃饭都会加一点',
};

export function vitalsSec(): string {
  const c = vcfgOf(getStore().settings.vitals);
  const s = getStore().vitals || freshState(Date.now());
  const lv = level(s.xp);
  const sw = (k: keyof VCfg, title: string, tip: string, dis = false) => `<label class="opt${dis ? ' dim' : ''}"><input type="checkbox" data-vit="${k}" ${c[k] ? 'checked' : ''} ${dis ? 'disabled' : ''}/><span class="sw"></span><span class="opt-t"><b>${title}</b><small>${tip}</small></span></label>`;
  const bars = c.on ? `<div class="vit-bars">${VKEYS.filter((k) => c[k]).map((k) => { const v = Math.round(s[k]); return `<div class="vit-row${v < LOW ? ' low' : ''}"><span>${VICO[k]} ${VNAME[k]}</span><i><b style="width:${v}%"></b></i><em>${v}</em></div>`; }).join('')}<p class="small">等级 Lv${lv.lv}（经验 ${lv.cur}/${lv.need}）</p></div>` : '';
  return `<p class="lead">给桌宠加四个会慢慢变化的数值：饱腹、心情、精力、好感，再加一个等级。关着 = 和以前一模一样。</p>
  <div class="opts">
    ${sw('on', '状态数值', '打开后数值随时间慢慢掉，你摸摸他、记饭、喝水、完成番茄会回升；右键菜单顶上能看到现在的值')}
  </div>
  ${bars}
  <div class="opts vit-keys">
    ${VKEYS.map((k) => sw(k, `${VICO[k]} ${VNAME[k]}`, esc(TIP[k]), !c.on)).join('')}
    ${sw('nag', '低了冒泡提醒', `哪个数值低于 ${LOW} 时冒一句（同一个 45 分钟最多一次，和别的提醒错开）`, !c.on)}
    ${sw('idle', '影响待机动作', '精力低更快犯困、多伸懒腰；心情低少挥手多发呆；心情和好感都高时多挥手', !c.on)}
  </div>
  ${c.on ? '<div class="btns"><button data-vitact="reset">数值重置成初始值</button></div>' : ''}`;
}

/** settings.ts 的 change 里转过来：处理了返回 true */
export async function vitalsChange(el: HTMLInputElement): Promise<boolean> {
  const k = el.dataset.vit as keyof VCfg | undefined;
  if (!k) return false;
  await mutate((d) => {
    const was = vcfgOf(d.settings.vitals);
    d.settings.vitals = { ...(d.settings.vitals || {}), [k]: el.checked };
    // 刚打开（总开关或某个数值）：从现在算起，不补关着那段
    if (el.checked && (k === 'on' || (was.on && !was[k]))) restartState(d);
  });
  return true;
}

export async function vitalsClick(b: HTMLElement): Promise<boolean> {
  if (b.dataset.vitact !== 'reset') return false;
  await mutate((d) => { d.vitals = undefined; restartState(d); });
  return true;
}
