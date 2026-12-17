/** 设置 → 通用与数据 → 「桌面壁纸」一组（她 2026-12-15）：图片 / 视频 / 关闭、选文件、填充方式、预览、暂停条件、恢复原壁纸、右键菜单开关 */
import { esc } from '../util';
import {
  FITS, IMAGE_ACCEPT, LAYOUTS, VIDEO_ACCEPT, WALL_MAC, WALL_VIDEO_OK,
  applyWall, importWallFile, mimeOf, restoreWall, setWall, wallBlobUrl, wallCfg, wallInfo, wallStatus,
  type WallFit, type WallInfo, type WallLayout, type WallMode, type WallStat,
} from '../wall';

let msg = '';
let msgErr = false;
let busy = false;
let info: WallInfo | null = null;
let stat: WallStat[] = [];
/** 刚选的视频多长（秒），超过 1 分钟提醒一句 */
let vidDur = 0;

const fileName = (p: string) => p.split(/[\\/]/).pop() || p;

function statLine(): string {
  if (!stat.length) return '';
  const s = stat.map((x, i) => {
    const where = !x.parent ? '没挂上桌面' : x.raised ? `挂在新版桌面（Progman），${x.above === 'SHELLDLL_DefView' ? '图标在它上面 ✓' : `上面是 ${esc(x.above || '?')}`}` : `挂在 ${esc(x.parent_class)}（图标后面）`;
    return `第 ${i + 1} 块：${x.w}×${x.h}，${where}`;
  });
  return `<p class="hint">${s.join('<br/>')}</p>`;
}

export function wallSec(): string {
  const c = wallCfg();
  const modes: Array<[WallMode, string]> = [['off', '关闭'], ['image', '图片'], ...(WALL_VIDEO_OK ? [['video', '视频']] as Array<[WallMode, string]> : [])];
  const fitSeg = (attr: string, cur: WallFit) => `<div class="seg wall-seg">${FITS.map(([k, n]) => `<button type="button" data-${attr}="${k}" class="${cur === k ? 'on' : ''}">${n}</button>`).join('')}</div>`;
  const chk = (k: 'pauseFull' | 'pausePomo' | 'pauseSaver' | 'muted' | 'menu', t: string) => `<div><label class="check"><input type="checkbox" data-wallchk="${k}" ${c[k] ? 'checked' : ''}/> ${t}</label></div>`;
  const orig = info?.original;
  return `<p class="hint">把桌面换成一张图${WALL_VIDEO_OK ? '，或者一段循环播放的短视频（放在桌面图标后面，不挡图标）' : '（Mac 上只能用图片）'}。第一次设之前会记住原来的壁纸，随时能换回去。</p>
  <div class="field"><span>桌面壁纸</span><div class="seg wall-seg" id="wallModes">${modes.map(([k, n]) => `<button type="button" data-wallmode="${k}" class="${c.mode === k ? 'on' : ''}"${busy ? ' disabled' : ''}>${n}</button>`).join('')}</div></div>

  <div class="wall-card ${c.mode === 'image' ? 'on' : ''}">
    <div class="wall-prev">${c.image ? '<img data-wallprev="image" alt="" style="visibility:hidden"/>' : '<em>还没选图片</em>'}</div>
    <div class="wall-side">
      <b>🖼 图片</b>
      <p class="hint">${c.image ? esc(fileName(c.image)) : 'jpg / png / webp'}</p>
      <div class="btns"><label class="file-btn wall-pick">选图片…<input type="file" hidden accept="${IMAGE_ACCEPT}" data-wallfile="image"/></label>${c.image ? `<button class="primary" data-wall="use-image"${busy ? ' disabled' : ''}>设为壁纸</button>` : ''}</div>
      ${WALL_MAC ? '<p class="hint">Mac 的填充方式跟系统设置走；第一次会问要不要允许控制「系统事件」，点允许。</p>' : `<div class="field"><span>填充方式</span>${fitSeg('wallfit', c.fit)}</div>`}
    </div>
  </div>

  ${WALL_VIDEO_OK ? `<div class="wall-card ${c.mode === 'video' ? 'on' : ''}">
    <div class="wall-prev">${c.video ? '<video data-wallprev="video" muted loop autoplay playsinline></video>' : '<em>还没选视频</em>'}</div>
    <div class="wall-side">
      <b>🎬 视频（Windows）</b>
      <p class="hint">${c.video ? esc(fileName(c.video)) : 'mp4 / webm，建议 1 分钟以内、能首尾接上的循环片段'}${vidDur > 60 ? `<br/><span class="note err">这段有 ${Math.round(vidDur)} 秒，建议剪到 1 分钟以内（更省内存）</span>` : ''}</p>
      <div class="btns"><label class="file-btn wall-pick">选视频…<input type="file" hidden accept="${VIDEO_ACCEPT}" data-wallfile="video"/></label>${c.video ? `<button class="primary" data-wall="use-video"${busy ? ' disabled' : ''}>${c.mode === 'video' ? '重新挂一次' : '开始播放'}</button>` : ''}</div>
      <label class="field"><span>放哪</span><select data-wallsel="layout">${LAYOUTS.map(([k, n]) => `<option value="${k}" ${c.layout === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <div class="field"><span>填充方式</span>${fitSeg('wallvfit', c.vfit)}</div>
      ${chk('muted', '静音')}
      <p class="hint" style="margin-top:6px">这些时候先暂停（省电、不抢性能）：</p>
      ${chk('pauseFull', '前台有全屏程序（游戏、全屏视频、放 PPT）')}
      ${chk('pausePomo', '番茄钟专注中')}
      ${chk('pauseSaver', 'Windows 开了省电模式')}
      ${c.mode === 'video' ? statLine() : ''}
    </div>
  </div>` : ''}

  <div class="btns"><button data-wall="restore"${busy ? ' disabled' : ''}>↩ 恢复原壁纸</button></div>
  <p class="hint">${orig ? `记下的原壁纸：<span class="mono">${esc(orig)}</span>` : orig === '' ? '原来是纯色背景（恢复 = 去掉图片）' : '还没用乐乐设过图片，系统壁纸还是原来的'}</p>
  ${chk('menu', '右键菜单加「🖼 桌面壁纸」开关（一点开 / 关）')}
  ${msg ? `<p class="note ${msgErr ? 'err' : 'ok'}">${esc(msg)}</p>` : ''}`;
}

/** 渲染完：把预览图 / 预览视频填上（文件从数据目录读，缓存过就不再读） */
let infoAsked = false;
export async function fillWallPrev(root: HTMLElement, rerender: () => void) {
  // 第一次打开：读一下系统现在的壁纸和记下的原壁纸，读到再画一次
  if (!infoAsked) {
    infoAsked = true;
    info = await wallInfo();
    if (wallCfg().mode === 'video') stat = await wallStatus();
    return rerender();
  }
  const c = wallCfg();
  for (const el of Array.from(root.querySelectorAll<HTMLImageElement | HTMLVideoElement>('[data-wallprev]'))) {
    const path = el.dataset.wallprev === 'video' ? c.video : c.image;
    if (!path) continue;
    try {
      const url = await wallBlobUrl(path, mimeOf(path));
      if (url && el.getAttribute('src') !== url) el.src = url;
      if (url) el.style.visibility = 'visible';
      if (el instanceof HTMLVideoElement) {
        el.style.objectFit = c.vfit === 'fit' ? 'contain' : c.vfit === 'stretch' ? 'fill' : c.vfit === 'center' ? 'none' : 'cover';
        void el.play().catch(() => {});
      } else {
        el.style.objectFit = c.fit === 'fit' ? 'contain' : c.fit === 'stretch' ? 'fill' : c.fit === 'center' ? 'none' : 'cover';
      }
    } catch { /* 文件没了：预览空着 */ }
  }
}

async function run(rerender: () => void, fn: () => Promise<string>) {
  busy = true; msg = '处理中…'; msgErr = false; rerender();
  try {
    msg = await fn();
    msgErr = false;
  } catch (e) {
    msg = String((e as Error)?.message || e).replace(/^Error:\s*/, '');
    msgErr = true;
  }
  busy = false;
  info = await wallInfo();
  stat = wallCfg().mode === 'video' ? await wallStatus() : [];
  rerender();
}

/** 返回 true = 处理了 */
export async function wallClick(b: HTMLElement, rerender: () => void): Promise<boolean> {
  if (busy) return true;
  const c = wallCfg();
  const m = b.dataset.wallmode as WallMode | undefined;
  if (m) {
    if (m === c.mode) return true;
    if (m === 'image' && !c.image) { (b.closest('.set-sec') || document).querySelector<HTMLInputElement>('[data-wallfile=image]')?.click(); return true; }
    if (m === 'video' && !c.video) { (b.closest('.set-sec') || document).querySelector<HTMLInputElement>('[data-wallfile=video]')?.click(); return true; }
    await run(rerender, async () => {
      await setWall(m === 'off' ? { mode: 'off', last: c.mode === 'video' ? 'video' : 'image' } : { mode: m, last: m });
      return applyWall();
    });
    return true;
  }
  if (b.dataset.wall === 'use-image') { await run(rerender, async () => { await setWall({ mode: 'image', last: 'image' }); return applyWall(); }); return true; }
  if (b.dataset.wall === 'use-video') { await run(rerender, async () => { await setWall({ mode: 'video', last: 'video' }); return applyWall(); }); return true; }
  if (b.dataset.wall === 'restore') { await run(rerender, restoreWall); return true; }
  if (b.dataset.wallfit) {
    const fit = b.dataset.wallfit as WallFit;
    await setWall({ fit });
    if (c.mode === 'image') await run(rerender, applyWall); else rerender();
    return true;
  }
  if (b.dataset.wallvfit) { await setWall({ vfit: b.dataset.wallvfit as WallFit }); rerender(); return true; }
  return false;
}

/** 返回 true = 处理了 */
export async function wallChange(el: HTMLInputElement | HTMLSelectElement, rerender: () => void): Promise<boolean> {
  if (el.dataset.wallfile !== undefined) {
    const f = (el as HTMLInputElement).files?.[0];
    if (!f) return true;
    vidDur = 0;
    if (/^video\//.test(f.type) || /\.(mp4|webm)$/i.test(f.name)) vidDur = await durationOf(f);
    await run(rerender, async () => {
      const [kind, path] = await importWallFile(f);
      await setWall(kind === 'image' ? { image: path, mode: 'image', last: 'image' } : { video: path, mode: 'video', last: 'video' });
      return applyWall();
    });
    return true;
  }
  if (el.dataset.wallsel === 'layout') {
    await setWall({ layout: el.value as WallLayout });
    if (wallCfg().mode === 'video') await run(rerender, applyWall); else rerender();
    return true;
  }
  const k = el.dataset.wallchk as 'pauseFull' | 'pausePomo' | 'pauseSaver' | 'muted' | 'menu' | undefined;
  if (k) { await setWall({ [k]: (el as HTMLInputElement).checked }); rerender(); return true; }
  return false;
}

/** 本地视频多长（读元数据，读不到算 0） */
function durationOf(f: File): Promise<number> {
  return new Promise((res) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(f);
    const done = (n: number) => { URL.revokeObjectURL(url); res(Number.isFinite(n) ? n : 0); };
    v.preload = 'metadata';
    v.onloadedmetadata = () => done(v.duration);
    v.onerror = () => done(0);
    setTimeout(() => done(0), 4000);
    v.src = url;
  });
}
