/**
 * 设置页「玩法」分组（她 2026-12-02，照小黑桌宠 1.0.45 的设置改版）：开关 + 带数值的滑块。
 * 存在 settings.play（src/playcfg.ts）。另一路的「陪敲键盘 / 拍飞 / 音效」可以往 PLAY_EXTRA 里加自己的区块。
 */
import '../play.css';
import { HELPER_NAME } from '../helpers';
import { playCfg, type PlayCfg } from '../playcfg';
import { getStore, mutate } from '../store';
import { esc } from '../util';

/** 别的玩法往这里追加 HTML 区块（返回字符串的函数），会排在本页最后 */
export const PLAY_EXTRA: Array<() => string> = [];

const isWin = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);

function sw(key: keyof PlayCfg, on: boolean, title: string, tip: string) {
  return `<label class="opt"><input type="checkbox" data-play="${key}" ${on ? 'checked' : ''}/><span class="sw"></span><span class="opt-t"><b>${title}</b><small>${tip}</small></span></label>`;
}
function slider(key: keyof PlayCfg, val: number, label: string, min: number, max: number, step: number, unit: string) {
  return `<div class="play-slider"><span>${label}</span><div class="range-row"><input type="range" min="${min}" max="${max}" step="${step}" value="${val}" data-play="${key}" data-unit="${esc(unit)}"/><b>${val}${esc(unit)}</b></div></div>`;
}

export function playTab(): string {
  const p = playCfg(getStore().settings);
  const name = HELPER_NAME[getStore().settings.character] || '小跟班';
  return `<h1>玩法</h1>
  <h2>手模式</h2>
  <div class="opts">
    ${sw('handMode', p.handMode, '中键点桌宠打开手模式', '光标变成小手：点一下摸摸头；按住往下压会 Q 弹、压久了挤出一只小跟班；左右推像不倒翁一样晃；往上提能拎起来换地方。再按一次中键收起来')}
  </div>
  <h2>上窗与摔哭</h2>
  <div class="opts">
    ${sw('perchOn', p.perchOn, '新窗口出来时跳上去趴着', `${isWin ? '' : '（只在 Windows 上有）'}站立模式时，打开新窗口他可能跳到窗口顶上，跟着窗口走；把窗口关掉或最小化，他会从高处摔下来哭，小跟班跑过来安慰`)}
  </div>
  ${slider('perchChance', p.perchChance, '跳上去的机会', 0, 100, 5, '%')}
  ${slider('perchGapMin', p.perchGapMin, '两次之间至少隔', 0, 30, 1, ' 分钟')}
  <h2>动作节奏</h2>
  <div class="opts">
    ${sw('smoothAnim', p.smoothAnim, '动作更顺', '每个动作有自己的节奏：关键姿势停一下、动作有起有收、换动作时淡入；自由模式走路一步一步挪、脚不打滑；拖起来松手落地会压扁再弹回。关掉 = 以前的固定速度')}
    ${sw('idleTiers', p.idleTiers, '闲久了会犯困', '你约 1 分钟没碰键盘鼠标他开始发呆，2 分半打盹，5 分半睡着；你一动他就慢慢醒。站立、自由、桌前模式有；手打键盘模式不犯困。平时的微动、单击放一遍动作、闲 45 秒自己放一遍照旧')}
  </div>
  <h2>睡觉</h2>
  <div class="opts">
    ${sw('clickWake', p.clickWake, '睡着后点他才醒', '打开后，深夜犯困睡着时你打字干活不会吵醒他；点他一下才伸个懒腰醒过来（10 分钟没动静又会睡着）。关掉 = 和原来一样，一打字就醒')}
  </div>
  <h2>小跟班（现在的角色：${esc(name)}）</h2>
  <div class="radio-col">
    <label class="radio-row"><input type="radio" name="helperMode" value="idle" data-play="helperMode" ${p.helperMode === 'idle' ? 'checked' : ''}/><span>闲着才出来（桌宠闲了 20 秒才跑出来，一干活就回家）</span></label>
    <label class="radio-row"><input type="radio" name="helperMode" value="stay" data-play="helperMode" ${p.helperMode === 'stay' ? 'checked' : ''}/><span>一直常驻</span></label>
  </div>
  ${slider('helperCount', p.helperCount, '几只', 0, 5, 1, ' 只')}
  <p class="hint">双击屏幕上的某一只，就单独送它回家（常驻的 3 分钟后再回来）。</p>
  ${PLAY_EXTRA.map((f) => f()).join('')}`;
}

/** 设置窗口挂一次：滑块拖动时数值跟着变，松手/切换时存 */
export function bindPlayTab(root: HTMLElement) {
  root.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (!el.dataset?.play || el.type !== 'range') return;
    const b = el.parentElement?.querySelector('b');
    if (b) b.textContent = `${el.value}${el.dataset.unit || ''}`;
  });
  root.addEventListener('change', async (e) => {
    const el = e.target as HTMLInputElement;
    const k = el.dataset?.play as keyof PlayCfg | undefined;
    if (!k) return;
    const val: unknown = el.type === 'checkbox' ? el.checked : el.type === 'range' ? Number(el.value) : el.value;
    await mutate((d) => {
      d.settings.play = { ...(d.settings.play || {}), [k]: val };
    });
  });
}
