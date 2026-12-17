/** 设置 → 通用与数据 → 语音和生图 → 「🔮 语音对话」一组（2026-12-12）：光球外观（流光丝/光环/虹彩液态 新，原来的样式/网格光球+主题色）、光球颜色、免提、字幕、每个角色的音色 */
import { aiCfg, MIMO_VOICES } from '../ai';
import { CHAR_ORDER, charOf } from '../chars';
import { getStore } from '../store';
import { openWindow } from '../platform';
import { esc } from '../util';
import { MESH_THEMES, ORB_COLORS, ORB_LOOKS, isGlLook, normLook, orbCfg, orbColor, setOrb } from '../orb/orbCfg';
import { webglBroken } from '../orb/orbMake';

function voiceSelect(id: string, cur: string) {
  const base = aiCfg().tts.voice || 'mimo_default';
  const opts = [['', `沿用通用音色（${base}）`] as [string, string], ...MIMO_VOICES];
  const known = opts.some(([v]) => v === cur);
  return `<select data-orbvoice="${esc(id)}">${opts.map(([v, n]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(n)}</option>`).join('')}${!known && cur ? `<option value="${esc(cur)}" selected>${esc(cur)}</option>` : ''}</select>`;
}

export function orbSec(): string {
  const o = orbCfg();
  const me = getStore().settings.character;
  const c = charOf(me);
  const sw = ORB_COLORS.map(([v, n]) => {
    const col = v || c.color;
    return `<button type="button" class="orb-sw ${o.color === v ? 'on' : ''}" data-orbcolor="${esc(v)}" title="${esc(n)}" style="--c:${esc(col)}">${v ? '' : '跟角色'}</button>`;
  }).join('');
  const others = CHAR_ORDER.filter((id) => id !== me).map((id) => `<label class="field orb-vrow"><span>${esc(charOf(id).name)}${charOf(id).sub ? ' · ' + esc(charOf(id).sub) : ''}</span>${voiceSelect(id, o.voices[id] || '')}</label>`).join('');
  return `<h2>🔮 语音对话（光球）</h2>
  <p class="hint">右键桌宠选「🔮 语音对话」，或聊天窗顶上点 🔮：点光球说话、按住空格说话，说话中点一下能打断。听和想用上面的硅基流动 Key，说用 MiMo（没填就用 Windows 自带的声音）。</p>
  <div class="field"><span>光球外观</span><div class="orb-looks">${ORB_LOOKS.map(([v, n]) => `<button type="button" class="orb-look ${o.look === v ? 'on' : ''}" data-orblook="${v}"><i class="ol-ic ol-${v}"></i>${esc(n)}${isGlLook(v) ? '<small class="ol-new">新</small>' : ''}</button>`).join('')}</div></div>
  ${isGlLook(o.look) && webglBroken() ? '<p class="hint">这台电脑的显卡画不了这套动效，先用「原来的样式」顶着。</p>' : ''}
  ${isGlLook(o.look) ? `<div class="field"><span>配色</span><div class="orb-looks"><button type="button" class="orb-look ${o.glVivid ? 'on' : ''}" data-orbvivid="1"><i class="ol-ic ol-vivid"></i>炫彩</button><button type="button" class="orb-look ${o.glVivid ? '' : 'on'}" data-orbvivid="0"><i class="ol-dot" style="--c:${esc(orbColor())}"></i>跟光球颜色</button></div></div>` : ''}
  ${o.look === 'mesh' ? `<div class="field"><span>网格光球主题色</span><div class="orb-looks">${MESH_THEMES.map(([v, n, c]) => `<button type="button" class="orb-look ${o.meshTheme === v ? 'on' : ''}" data-orbtheme="${v}" style="--c:${c}"><i class="ol-dot"></i>${esc(n)}</button>`).join('')}</div></div>
  <div><label class="check"><input type="checkbox" data-orb="meshBg" ${o.meshBg ? 'checked' : ''}/> 球后面衬一块圆形灰色渐变（关掉就只有网格和火花，线条改浅灰）</label></div>` : ''}
  ${o.look === 'mesh' || isGlLook(o.look) ? `<div><label class="check"><input type="checkbox" data-orb="meshLite" ${o.meshLite ? 'checked' : ''}/> 省电：${o.look === 'mesh' ? '少画一点火花' : '画得粗一点、帧率最多 30'}（电脑比较卡时打开；平时待机和窗口不在前面时已经自动降帧）</label></div>` : ''}
  ${o.look === 'mesh' || (isGlLook(o.look) && o.glVivid) ? '' : `  <div class="field"><span>光球颜色</span><div class="orb-sws">${sw}<label class="orb-sw orb-custom ${o.color && !ORB_COLORS.some(([v]) => v === o.color) ? 'on' : ''}" title="自己挑" style="--c:${esc(orbColor())}"><input type="color" data-orb="color" value="${esc(orbColor())}"/></label></div></div>`}
  <div><label class="check"><input type="checkbox" data-orb="handsFree" ${o.handsFree ? 'checked' : ''}/> 免提：说完停一下（约 1.2 秒）自动发出去，回答完接着听</label></div>
  <div><label class="check"><input type="checkbox" data-orb="captions" ${o.captions ? 'checked' : ''}/> 显示字幕（你说的话在上面，回答在光球下面）</label></div>
  <label class="field"><span>${esc(c.name)}（现在的角色）的音色</span>${voiceSelect(me, o.voices[me] || '')}</label>
  <details class="orb-more"><summary>其他角色的音色</summary>${others}</details>
  <div class="btns"><button class="primary" data-act="open-orb">🔮 打开光球</button></div>`;
}

/** 返回 true = 处理了 */
export async function orbChange(el: HTMLInputElement | HTMLSelectElement): Promise<boolean> {
  if (el.dataset.orbvoice !== undefined) {
    const id = el.dataset.orbvoice;
    const voices = { ...orbCfg().voices };
    if (el.value) voices[id] = el.value; else delete voices[id];
    await setOrb({ voices });
    return true;
  }
  const k = el.dataset.orb;
  if (!k) return false;
  if (k === 'color') await setOrb({ color: el.value });
  else await setOrb({ [k]: (el as HTMLInputElement).checked });
  return true;
}

export async function orbClick(b: HTMLElement): Promise<boolean> {
  if (b.dataset.orbcolor !== undefined) { await setOrb({ color: b.dataset.orbcolor }); return true; }
  if (b.dataset.orblook) { await setOrb({ look: normLook(b.dataset.orblook) }); return true; }
  if (b.dataset.orbvivid) { await setOrb({ glVivid: b.dataset.orbvivid === '1' }); return true; }
  if (b.dataset.orbtheme) { await setOrb({ meshTheme: b.dataset.orbtheme === 'blue' ? 'blue' : 'orange' }); return true; }
  if (b.dataset.act === 'open-orb') { await openWindow('orb'); return true; }
  return false;
}
