/**
 * 乐乐面板 · ✅ 任务：待安排（延期 + 未排期，放到今天/明天/已完成/不做了）、本周安排（原桌宠底栏 📅 那个面板）、
 * 本周重点项目和「下次番茄做什么」（能改、能「✓ 这件已经做完了」）。右上 ⚙ 去 设置 → 任务与节奏 → 待办分类。
 * 待安排卡、换类别、任务编辑框的点击在 views/today.ts（bindToday 绑在同一个内容区上）。
 */
import { completeTodo } from '../actions';
import { getStore, nowMs } from '../store';
import { esc } from '../util';
import { calHtml } from '../cal/view';
import { notReadyMsg, rbMut, rhythmReady } from '../rhythm/base';
import { projects, setNext, weekFocus, type Proj } from '../rhythm/review';
import { dropProjCache } from '../rhythm/pick';
import { openEdit } from '../rhythm/taskedit';
import { modalsHtml, pendCardHtml } from './today';
import type { Nav } from './rhythm';

let projs: Proj[] | null = null;
let projErr = '';
let loading = false;
/** 正在改哪个项目的「下次番茄做什么」：done=从「这件已经做完了」点进来的 */
let edit: null | { id: string; next: string; done: boolean; busy: boolean } = null;
let msg = '';
let showAll = false;

export async function tasksLoad(render: () => void, force = false) {
  if (!rhythmReady() || loading || (projs && !force)) return;
  loading = true;
  try { projs = await projects(); projErr = ''; } catch (e) { projErr = `读不到项目表：${(e as Error).message}`; }
  loading = false;
  render();
}

function focusList(): { id: string; name: string; what: string; next: string; block: string; focus: boolean }[] {
  const wf = weekFocus();
  const byId = new Map((projs || []).map((p) => [p.id, p]));
  const out = wf.map((x) => ({ id: x.id, name: x.name, what: x.what, next: byId.get(x.id)?.next ?? x.next, block: byId.get(x.id)?.block || '', focus: true }));
  if (showAll || !out.length) for (const p of projs || []) if (p.active && !out.some((x) => x.id === p.id)) out.push({ id: p.id, name: p.name, what: '', next: p.next, block: p.block, focus: false });
  return out;
}

export function tasksHtml(_nav: Nav): string {
  const list = focusList();
  const proj = !rhythmReady()
    ? `<p class="rb-muted">${esc(notReadyMsg())}。连上后这里列出本周重点项目和每个项目的「下次番茄做什么」。</p>`
    : `${projErr ? `<p class="rb-err">${esc(projErr)}</p>` : ''}${!projs && loading ? '<p class="rb-muted">正在读飞书…</p>' : ''}
      ${list.length ? `<ul class="rb-list tk-proj">${list.map((p) => {
        const ed = edit && edit.id === p.id ? edit : null;
        return `<li><span><b>${p.focus ? '⭐ ' : ''}${esc(p.name)}</b>${p.what ? `<small class="rb-muted"> · 这周：${esc(p.what)}</small>` : ''}<br/>
          ${ed ? `<label class="rb-field"><span>${ed.done ? '做完了，下次番茄做什么（可以先空着）' : '下次番茄做什么'}</span><input data-tk="next" value="${esc(ed.next)}" placeholder="25 分钟内能开始的一个具体动作"/></label>
            <span class="td-row"><button class="primary" data-tk="save" ${ed.busy ? 'disabled' : ''}>${ed.busy ? '正在写…' : ed.done ? '划掉' : '保存'}</button><button data-tk="cancel">取消</button></span>`
          : `<small>下次番茄：${p.next ? esc(p.next) : '<span class="rb-muted">（没写）</span>'}</small>${p.block ? `<br/><small class="rb-muted">卡点：${esc(p.block.slice(0, 60))}</small>` : ''}`}</span>
          ${ed ? '' : `<span class="td-row">${p.next ? `<button data-tk="done" data-id="${esc(p.id)}">✓ 这件已经做完了</button>` : ''}<button data-tk="edit" data-id="${esc(p.id)}">改</button></span>`}</li>`;
      }).join('')}</ul>` : projs ? '<p class="rb-muted">还没定本周重点（周日周复盘时挑最多 3 个项目）。</p>' : ''}
      <div class="rb-actions">${weekFocus().length ? `<button class="link" data-tk="all">${showAll ? '只看本周重点' : '看全部在推的项目'}</button>` : ''}<button class="link" data-tk="reload">从飞书刷新</button><button class="link" data-nav="review/week">去写周复盘 ›</button></div>`;
  return `<h1>任务 <button class="tk-gear" data-nav-back="settings/rhy#cats" title="设置 → 任务与节奏 → 待办分类">⚙</button></h1>
  <p class="lead">待安排 → 放到哪天；日历（周/月，能拖）；本周重点项目的下一步。日历里点一件能改名、改日期时间、完成、推迟；点空白或 ＋ 新增，一句话也行。</p>
  ${msg ? `<p class="rb-msg">${esc(msg)}</p>` : ''}
  ${pendCardHtml()}
  <div class="rb-card tk-cal"><h3>日历 <span class="rb-tag">固定日程 · 定时 · 只定日期 · 截止 · 周/月计划</span></h3>${calHtml('panel', getStore())}</div>
  <div class="rb-card"><h3>本周重点项目 <span class="rb-tag">下次番茄做什么</span></h3>${proj}</div>
  ${modalsHtml()}`;
}

export async function tasksClick(b: HTMLElement, render: () => void, _nav: Nav): Promise<boolean> {
  const w = b.dataset.wk;
  if (w === 'done' && b.dataset.id) { await completeTodo(b.dataset.id); render(); return true; }
  if (w === 'edit' && b.dataset.id) { openEdit(b.dataset.id); render(); return true; }
  const a = b.dataset.tk;
  if (!a) return false;
  msg = '';
  if (a === 'all') showAll = !showAll;
  if (a === 'reload') { projs = null; dropProjCache(); void tasksLoad(render, true); }
  if (a === 'edit' || a === 'done') {
    const p = focusList().find((x) => x.id === b.dataset.id);
    if (p) edit = { id: p.id, next: a === 'done' ? '' : p.next, done: a === 'done', busy: false };
  }
  if (a === 'cancel') edit = null;
  if (a === 'save' && edit) {
    const e = edit, nx = e.next.trim();
    const p = focusList().find((x) => x.id === e.id);
    e.busy = true; render();
    try {
      await setNext(e.id, nx);
      await rbMut((r) => { for (const x of r.focus?.items || []) if (x.id === e.id) x.next = nx; });
      if (projs) projs = projs.map((x) => (x.id === e.id ? { ...x, next: nx } : x));
      dropProjCache();
      msg = `${e.done ? `划掉了「${p?.next || ''}」，` : ''}「${p?.name || ''}」下次番茄：${nx || '（空着）'}`;
      edit = null;
    } catch (er) { e.busy = false; msg = `没写进去：${(er as Error).message}`; }
  }
  render();
  return true;
}

/** 输入框：改「下次番茄做什么」 */
export function tasksInput(e: Event): boolean {
  const t = e.target as HTMLInputElement;
  if (t.dataset?.tk !== 'next' || !edit) return false;
  edit.next = t.value;
  return true;
}
