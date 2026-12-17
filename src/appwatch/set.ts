/** 设置 → 番茄钟与专注 → 打开软件就开工（2026-12-15） */
import { getStore, mutate } from '../store';
import { invoke } from '../platform';
import { esc } from '../util';
import { awCfgOf, REACT_NAME, type AwCfg, type AwReact } from './model';
import { addApps } from './index';

/** 「列出正在开的软件」的结果（设置窗口里临时放着） */
let running: { app: string; title: string }[] | null = null;
let runMsg = '';

export function appwatchSec(): string {
  const c = awCfgOf(getStore().settings.appwatch);
  const dis = c.on ? '' : 'disabled';
  const rows = c.apps.map((a) => `<div class="aw-row" data-awid="${esc(a.id)}">
      <label class="check"><input type="checkbox" data-aw="app-on" ${a.on ? 'checked' : ''} ${dis}/> <b>${esc(a.name)}</b></label>
      <input class="aw-match" data-aw="app-match" value="${esc(a.match)}" title="进程名，逗号分开" ${dis}/>
      <select data-aw="app-react" ${dis}>${(Object.keys(REACT_NAME) as AwReact[]).map((r) => `<option value="${r}" ${a.react === r ? 'selected' : ''}>${REACT_NAME[r]}</option>`).join('')}</select>
      <button class="aw-del" data-awact="del" title="从列表里去掉" ${dis}>✕</button>
    </div>`).join('');
  const have = new Set(c.apps.flatMap((a) => a.match.toLowerCase().split(/[,，]/).map((s) => s.trim())));
  const run = running ? (running.length ? `<div class="aw-run"><p class="small">现在开着的软件（点一下加进上面的列表并勾上）：</p><div class="btns">${running.map((r) => `<button data-awact="add" data-app="${esc(r.app)}" title="${esc(r.title)}" ${have.has(r.app.toLowerCase()) ? 'class="on"' : ''}>${have.has(r.app.toLowerCase()) ? '✓ ' : '＋ '}${esc(r.app.replace(/\.exe$/i, ''))}</button>`).join('')}</div></div>` : '<p class="small muted">没读到开着的软件（只有 Windows 上能列）。</p>') : '';
  return `<p class="lead">前台切到勾选的软件、连续用满几分钟，桌宠就问你要不要开始番茄（也可以设成直接开始，或者只是坐到桌前陪你）。切走 20 秒内回来不算离开；离开后弹着的卡会收起，不再追着问。</p>
  <div class="opts">
    <label class="opt"><input type="checkbox" data-aw="on" ${c.on ? 'checked' : ''}/><span class="sw"></span><span class="opt-t"><b>打开软件就开工</b><small>默认关。不用开「专注监测」也能用；番茄进行中、离开电脑时不问</small></span></label>
  </div>
  <div class="nums">
    <label class="num-row"><span>连续用满</span><input type="number" min="0.5" max="30" step="0.5" value="${c.min}" data-aw="min" ${dis}/><em>分钟才触发（默认 2）</em></label>
    <label class="num-row"><span>点「这次不用」后</span><input type="number" min="5" max="480" value="${c.quiet}" data-aw="quiet" ${dis}/><em>分钟内不再问同一个软件</em></label>
  </div>
  <div class="opts">
    <label class="opt"><input type="checkbox" data-aw="pauseLeave" ${c.pauseLeave ? 'checked' : ''} ${dis}/><span class="sw"></span><span class="opt-t"><b>离开软件后暂停番茄</b><small>只管这里自动开的那轮：离开满下面的分钟数就暂停，回来提醒你继续</small></span></label>
  </div>
  <div class="nums"><label class="num-row"><span>离开满</span><input type="number" min="1" max="60" value="${c.leaveMin}" data-aw="leaveMin" ${dis || (c.pauseLeave ? '' : 'disabled')}/><em>分钟暂停</em></label></div>
  <p class="small">软件列表（勾上才算；每个可以选反应）：</p>
  <div class="aw-list">${rows}</div>
  <div class="btns">
    <button data-awact="list" ${dis}>📋 列出正在开的软件</button>
  </div>
  <div class="aw-new"><input id="awNewMatch" placeholder="自己加：进程名，例 Photoshop.exe" ${dis}/><input id="awNewName" placeholder="显示名（可不填）" ${dis}/><button data-awact="new" ${dis}>＋ 加</button></div>
  ${runMsg ? `<p class="small">${esc(runMsg)}</p>` : ''}
  ${run}
  <p class="hint">进程名在任务管理器 →「详细信息」里看（例：Photoshop.exe）。Procreate 只有 iPad 版，电脑上没有，所以没放。</p>`;
}

async function saveCfg(fn: (c: AwCfg) => void) {
  await mutate((d) => {
    const raw = (d.settings.appwatch || {}) as Partial<AwCfg>;
    const c = awCfgOf(raw);
    c.removed = raw.removed || [];
    fn(c);
    d.settings.appwatch = c;
  });
}

/** settings.ts 的 change 里转过来：处理了返回 true */
export async function appwatchChange(el: HTMLInputElement | HTMLSelectElement): Promise<boolean> {
  const k = el.dataset.aw;
  if (!k) return false;
  const id = el.closest<HTMLElement>('[data-awid]')?.dataset.awid || '';
  await saveCfg((c) => {
    if (k === 'on' || k === 'pauseLeave') c[k] = (el as HTMLInputElement).checked;
    if (k === 'min' || k === 'leaveMin' || k === 'quiet') c[k] = Number(el.value);
    const a = c.apps.find((x) => x.id === id);
    if (a && k === 'app-on') a.on = (el as HTMLInputElement).checked;
    if (a && k === 'app-match') a.match = el.value.trim() || a.match;
    if (a && k === 'app-react') a.react = el.value as AwReact;
  });
  return true;
}

export async function appwatchClick(b: HTMLElement, rerender: () => void): Promise<boolean> {
  const a = b.dataset.awact;
  if (!a) return false;
  if (a === 'list') {
    runMsg = '读取中…'; rerender();
    running = (await invoke<{ app: string; title: string }[] | null>('running_apps').catch(() => [])) || [];
    runMsg = '';
    rerender();
    return true;
  }
  if (a === 'add' && b.dataset.app) { await addApps([{ app: b.dataset.app }]); rerender(); return true; }
  if (a === 'new') {
    const box = b.closest('section') || document;
    const v = (box.querySelector<HTMLInputElement>('#awNewMatch')?.value || '').trim();
    if (!v) { runMsg = '先填进程名（任务管理器 → 详细信息 里看）'; rerender(); return true; }
    const name = (box.querySelector<HTMLInputElement>('#awNewName')?.value || '').trim() || v.split(/[,，]/)[0].replace(/\.exe$/i, '').trim();
    runMsg = '';
    await saveCfg((c) => { c.apps.push({ id: `u${Date.now().toString(36)}`, name: name || v, match: v, on: true, react: 'ask' }); });
    rerender();
    return true;
  }
  if (a === 'del') {
    const id = b.closest<HTMLElement>('[data-awid]')?.dataset.awid || '';
    await saveCfg((c) => { const x = c.apps.find((y) => y.id === id); c.apps = c.apps.filter((y) => y.id !== id); if (x?.preset) c.removed = [...new Set([...(c.removed || []), id])]; });
    rerender();
    return true;
  }
  return false;
}
