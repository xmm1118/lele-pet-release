/**
 * 设置 →「小玩法与音效」：陪你敲键盘、小跟班捣乱频率、音效总开关/总音量/每类开关（带试听）。
 * 数据在 settings.fx（src/fxcfg.ts），settings.ts 只负责把这页挂上、把事件转过来。
 */
import { fxOf, setFx, SFX_CATS, type SfxCat } from '../fxcfg';
import { helperName } from '../helpers';
import { play, type SfxName } from '../sfx';
import { getStore, mutate } from '../store';

const PRANK: Array<[number, string]> = [[0, '不来'], [10, '偶尔（打字时约 10 分钟一次）'], [5, '常常（约 5 分钟一次）'], [2, '很闹（约 2 分钟一次）']];
/** 试听时每类放哪个声音 */
const DEMO: Record<SfxCat, SfxName> = { key: 'key', fly: 'wing', slap: 'slap', stretch: 'stretch', lift: 'lift', drop: 'drop', cry: 'cry', hand: 'boing', sing: 'sing', hole: 'pop' };

export function fxTab(): string {
  const d = getStore();
  const f = fxOf(d);
  const helper = helperName(d.settings.character);
  const sw = (on: boolean, attr: string, title: string, tip: string) =>
    `<label class="opt"><input type="checkbox" ${attr} ${on ? 'checked' : ''}/><span class="sw"></span><span class="opt-t"><b>${title}</b><small>${tip}</small></span></label>`;
  return `<h1>小玩法与音效</h1>
  <h2>陪你敲键盘</h2>
  <div class="opts">
    ${sw(f.typeAlong, 'data-fx="typeAlong"', '打字时搬来小键盘陪你敲', '站立、自由模式下生效：跟着你按的键位置轻敲、摇头（「手打键盘」「陪伴场景」还是原来的样子）。需要上面「跟着鼠标和键盘 → 跟着打字动」开着')}
  </div>
  <label class="num-row"><span>${helper}来捣乱</span><select data-fx="prankMin">${PRANK.map(([v, t]) => `<option value="${v}" ${v === f.prankMin ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
  <p class="small">小跟班跑上键盘踩来踩去、或者扯着键盘不放时，按一下<b>空格</b>就一巴掌把它拍飞。</p>
  <h2>动作</h2>
  <p class="small">右键桌宠 → 🎬 动作：列出这个角色自己会的动作（挥手、跳一跳、想事情、打个盹、走两步……只列有图的），点了马上放一遍，放完回到平时。只有站立图的角色给「跳一下 / 转个圈 / 摇一摇」。</p>
  <p class="small">小黑专属：🪽 变出翅膀（跟着鼠标飞 20–40 秒；鼠标停下它会凑近看你，在它身边快速晃鼠标它会躲；点它一下翅膀就碎了、掉回桌面）、🎤 唱歌、🕳️ 钻个洞；小黑「先藏起来」和「叫过来」也会钻洞进出。</p>
  <p class="small">其他角色右键 🎬 动作 里各有一个专属本领：白厄 🔥 逐火展翼、蜜果羹 🪽 羡慕的小翅膀、丹恒 🌊 踏浪、万敌 ⚔️ 天谴之矛、真理医生 🛁 浴缸漂流、小青 ☁️ 腾云、乐乐 🚁 发夹竹蜻蜓 / 🚀 像素火箭、迷迷 🫧 记忆泡泡、糯米团 🎈 年糕热气球，猫咪们 🔴 追小红点。飞着的时候点一下就会掉下来。</p>
  <h2>音效</h2>
  <div class="opts">
    ${sw(f.sfxOn, 'data-fx="sfxOn"', '打开音效', '默认关着，上课、开会前记得关掉')}
  </div>
  <div class="range-row"><span>总音量</span><input type="range" min="0" max="1" step="0.05" value="${f.vol}" data-fx="vol"/><b>${Math.round(f.vol * 100)}%</b></div>
  <div class="fx-cats">${SFX_CATS.map(([k, t, tip]) => `<div class="fx-cat"><label class="opt"><input type="checkbox" data-fxcat="${k}" ${f.sfx[k] !== false ? 'checked' : ''} ${f.sfxOn ? '' : 'disabled'}/><span class="sw"></span><span class="opt-t"><b>${t}</b><small>${tip}</small></span></label><button data-fxtry="${k}" title="试听（不受开关影响）">▶ 试听</button></div>`).join('')}</div>
  <p class="small">声音全部是现场合成的，没有下载任何音效文件。第一次出声前要先点一下桌宠（系统要求先有一次点击）。</p>
  <style>.fx-cat{display:flex;align-items:center;gap:8px}.fx-cat .opt{flex:1}.fx-cat button{flex:none;padding:4px 10px;border-radius:8px;border:1px solid #ddd;background:#fff;cursor:pointer}.fx-cat input:disabled+.sw{opacity:.45}</style>`;
}

/** 设置页的 click：是这页的按钮就处理并返回 true */
export async function fxClick(b: HTMLElement): Promise<boolean> {
  const k = b.dataset.fxtry as SfxCat | undefined;
  if (!k) return false;
  play(DEMO[k], { force: true });
  return true;
}

/** 设置页的 change：是这页的控件就保存并返回 true */
export async function fxChange(el: HTMLInputElement): Promise<boolean> {
  const key = el.dataset.fx;
  const cat = el.dataset.fxcat as SfxCat | undefined;
  if (!key && !cat) return false;
  await mutate((d) => {
    if (cat) {
      const f = fxOf(d);
      setFx(d, { sfx: { ...f.sfx, [cat]: el.checked } });
    } else if (key === 'typeAlong' || key === 'sfxOn') setFx(d, { [key]: el.checked });
    else if (key === 'prankMin') setFx(d, { prankMin: Number(el.value) || 0 });
    else if (key === 'vol') setFx(d, { vol: Math.max(0, Math.min(1, Number(el.value))) });
  });
  if (key === 'sfxOn' && el.checked) play('pop', { force: true });
  return true;
}
