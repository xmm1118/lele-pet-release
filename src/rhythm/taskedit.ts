/**
 * 点一件任务就能改（她 2026-12-06）：今天页时间轴上的块、没定时间/未排期的小条、「今天最重要的一件」、
 * 桌宠胶囊的待办、本周安排里点名字都打开这个编辑框（桌宠那边点了会打开「我的节奏 → 今天」再弹框）。
 *  - 改内容 / 日期 / 时间 / 预计分钟 / 精力 / 状态；「标已完成」「不做了」（= 已取消）。改的是本机待办，桌宠同步循环 20 秒内写回飞书「计划」表。
 *  - 「拆分」：还没拆过的，用桌宠接的大模型（设置 → 语音和生图 的硅基流动）出一组子任务建议，每条能改、删、加、调顺序、改估时；
 *    点「确认录入」才写飞书：每条子任务在计划表新建一行，关联到原任务（表里有指向计划表自己的关联字段就用它，
 *    没有的话找「父任务」之类的文本列，再没有就只在备注里写「父项目：…」）。没点确认之前什么都不写。
 */
import { cancelTodo, completeTodo, reopenTodo } from '../actions';
import { getStore, mutate, newId, nowMs, type TodoItem } from '../store';
import { esc } from '../util';
import { ENERGY } from '../sync/feishu';
import { createRow, day0, fieldInfo, fsOn, local, ME, NO_FS, rtable, setLocal, dayOf } from './fs';
import { askText, jsonOf, llmReady } from './llm';
import { openRhythm } from './hooks';

export interface SubItem { t: string; m: number }
interface EditState {
  id: string;
  title: string; date: string; time: string; minutes: number; energy: number;
  msg: string;
  split: null | { stage: 'busy' | 'edit' | 'saving' | 'done'; items: SubItem[]; msg: string };
}

let ed: EditState | null = null;
export const editing = () => ed;

const p2 = (n: number) => String(n).padStart(2, '0');
const ymd = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const hhmm = (ms: number) => { const d = new Date(ms); return `${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const find = (id: string) => getStore().todos.find((x) => x.id === id || x.feishuId === id) || null;

/** 这件的子任务（本机能看到的） */
export const childrenOf = (t: TodoItem) => getStore().todos.filter((x) => x.parentId && (x.parentId === t.id || (t.feishuId && x.parentId === t.feishuId)));

export function openEdit(id: string): boolean {
  const t = find(id);
  if (!t) return false;
  const when = t.planStart ?? t.due;
  ed = {
    id: t.id, title: t.title, date: when ? ymd(when) : '', time: when && t.hasTime ? hhmm(when) : '',
    minutes: t.estMinutes || 0, energy: t.energy || 0, msg: '', split: null,
  };
  return true;
}
export function closeEdit() { ed = null; }

/** 桌宠窗口：点了任务 → 记下要编辑哪件，打开今天页（今天页看到就弹框） */
export async function requestEdit(id: string) {
  await setLocal((r) => { r.editReq = { id, at: nowMs() }; });
  await openRhythm('rhythm-today');
}
/** 今天页画之前看一眼有没有桌宠那边点过来的 */
export function takeEditReq(): boolean {
  const r = local().editReq;
  if (!r || nowMs() - r.at > 120_000) return false;
  void setLocal((x) => { delete x.editReq; });
  return openEdit(r.id);
}

/* ───────── 画 ───────── */
export function editHtml(): string {
  if (!ed) return '';
  const t = find(ed.id);
  if (!t) { ed = null; return ''; }
  const done = t.status === '已完成', gone = t.status === '已取消';
  const kids = childrenOf(t);
  const sp = ed.split;
  let split = '';
  if (sp) {
    if (sp.stage === 'busy') split = '<p class="rb-muted">正在拆…</p>';
    else if (sp.stage === 'done') split = `<p class="rb-ok">${esc(sp.msg)}</p>`;
    else {
      const total = sp.items.reduce((a, x) => a + (x.m || 0), 0);
      split = `<div class="te-split"><p class="rb-muted">这是建议，每条都能改；点「确认录入」才会写进飞书。${sp.items.length ? `共 ${sp.items.length} 件、约 ${total} 分钟。` : ''}</p>
        <ol class="te-subs">${sp.items.map((x, i) => `<li data-sub="${i}"><input data-te-s="t" data-i="${i}" value="${esc(x.t)}" placeholder="子任务"/>
          <label class="te-m"><input type="number" min="5" step="5" data-te-s="m" data-i="${i}" value="${x.m || ''}"/>分</label>
          <button class="mini" data-te="up" data-i="${i}" ${i === 0 ? 'disabled' : ''} title="上移">↑</button><button class="mini" data-te="down" data-i="${i}" ${i === sp.items.length - 1 ? 'disabled' : ''} title="下移">↓</button><button class="mini" data-te="del" data-i="${i}" title="删掉这条">✕</button></li>`).join('')}</ol>
        <div class="td-row"><button data-te="add-sub">＋ 加一条</button><button data-te="resplit">重新拆</button></div>
        ${sp.msg ? `<p class="td-warn">${esc(sp.msg)}</p>` : ''}
        <div class="td-row"><button class="primary" data-te="commit" ${sp.stage === 'saving' || !sp.items.some((x) => x.t.trim()) ? 'disabled' : ''}>${sp.stage === 'saving' ? '正在写进飞书…' : '确认录入'}</button><button data-te="split-x">不拆了</button></div></div>`;
    }
  }
  const status = gone ? '已取消（不做了）' : done ? '已完成' : '待办';
  return `<div class="td-modal" data-te-modal><div class="td-dlg te-dlg">
    <h3>${done ? '✓ ' : gone ? '✕ ' : ''}编辑任务</h3>
    <label class="te-f"><span>内容</span><input data-te-f="title" value="${esc(ed.title)}"/></label>
    <div class="te-row"><label class="te-f"><span>日期</span><input type="date" data-te-f="date" value="${ed.date}"/></label>
      <label class="te-f"><span>时间（可空）</span><input type="time" data-te-f="time" value="${ed.time}"/></label>
      <label class="te-f"><span>预计分钟</span><input type="number" min="0" step="5" data-te-f="minutes" value="${ed.minutes || ''}"/></label></div>
    <div class="td-row"><span class="rb-muted">耗精力</span>${ENERGY.map((n, i) => `<button class="rb-chip ${ed!.energy === i + 1 ? 'on' : ''}" data-te="energy" data-v="${i + 1}">${n}</button>`).join('')}
      <span class="rb-muted te-st">状态：<b>${status}</b>${t.parentTitle ? ` · 属于「${esc(t.parentTitle)}」` : ''}</span></div>
    ${(t.pushed || 0) >= 3 && !done && !gone ? `<p class="td-warn">这件已经往后推了 ${t.pushed} 次。拆小一点，或者干脆不做了？</p>` : ''}
    <div class="td-row">
      <button class="primary" data-te="save">保存修改</button>
      ${!done && !gone ? '<button data-te="done">标已完成</button><button data-te="cancel">不做了</button><button data-te="focus">专注这件</button>' : '<button data-te="reopen">改回待办</button>'}
      ${!kids.length && !t.parentId && !sp && !done && !gone ? '<button data-te="split">拆分</button>' : ''}
      <button class="ghost" data-te="close">关闭</button>
    </div>
    ${kids.length ? `<p class="rb-muted">已经拆成 ${kids.length} 件：${kids.map((k) => `<button class="link" data-te="open" data-id="${esc(k.id)}">${esc(k.title)}${k.status === '已完成' ? ' ✓' : ''}</button>`).join('、')}</p>` : ''}
    ${ed.msg ? `<p class="rb-msg">${esc(ed.msg)}</p>` : ''}
    ${split}
  </div></div>`;
}

/* ───────── 交互 ───────── */
/** 输入框改动记进状态（不重画，免得打字时丢焦点） */
export function onEditInput(el: HTMLElement): boolean {
  if (!ed) return false;
  const f = el.dataset.teF;
  const v = (el as HTMLInputElement).value;
  if (f === 'title') ed.title = v;
  else if (f === 'date') ed.date = v;
  else if (f === 'time') ed.time = v;
  else if (f === 'minutes') ed.minutes = Math.max(0, Math.round(+v || 0));
  else if (el.dataset.teS && ed.split) {
    const i = +(el.dataset.i || -1), it = ed.split.items[i];
    if (!it) return false;
    if (el.dataset.teS === 't') it.t = v; else it.m = Math.max(0, Math.round(+v || 0));
  } else return false;
  return true;
}

/** 按钮；返回 true = 处理了（调用方重画） */
export async function onEditClick(b: HTMLElement, rerender: () => void, focus: (t: TodoItem) => Promise<void>): Promise<boolean> {
  const a = b.dataset.te;
  if (!a || !ed) return false;
  const t = find(ed.id);
  if (!t) { ed = null; return true; }
  const sp = ed.split;
  const i = +(b.dataset.i || -1);
  switch (a) {
    case 'close': ed = null; break;
    case 'open': openEdit(b.dataset.id || ''); break;
    case 'energy': ed.energy = ed.energy === +(b.dataset.v || 0) ? 0 : +(b.dataset.v || 0); break;
    case 'save': await saveFields(t); ed.msg = '改好了，20 秒内写回飞书'; break;
    case 'done': await saveFields(t); await completeTodo(t.id); ed.msg = '标成已完成了'; break;
    case 'cancel': await saveFields(t); await cancelTodo(t.id); ed.msg = '好，这件不做了（飞书里记成「已取消」）'; break;
    case 'reopen': await reopenTodo(t.id); ed.msg = '改回待办了'; break;
    case 'focus': await saveFields(t); ed = null; await focus(find(t.id) || t); break;
    case 'split': case 'resplit': ed.split = { stage: 'busy', items: [], msg: '' }; rerender(); await suggest(t); break;
    case 'split-x': ed.split = null; break;
    case 'add-sub': sp?.items.push({ t: '', m: 25 }); break;
    case 'del': sp?.items.splice(i, 1); break;
    case 'up': if (sp && i > 0) [sp.items[i - 1], sp.items[i]] = [sp.items[i], sp.items[i - 1]]; break;
    case 'down': if (sp && i < sp.items.length - 1) [sp.items[i + 1], sp.items[i]] = [sp.items[i], sp.items[i + 1]]; break;
    case 'commit': if (sp) { sp.stage = 'saving'; sp.msg = ''; rerender(); await commit(t); } break;
    default: return false;
  }
  rerender();
  return true;
}

/** 编辑框里填的写回本机待办 */
async function saveFields(t: TodoItem) {
  const e = ed!;
  await mutate((d) => {
    const x = d.todos.find((y) => y.id === t.id);
    if (!x) return;
    const title = e.title.trim();
    if (title) x.title = title;
    const min = e.minutes > 0 ? e.minutes : null;
    x.estMinutes = min;
    x.energy = e.energy >= 1 && e.energy <= 3 ? e.energy : undefined;
    if (!e.date) {
      // 清掉日期 = 未排期
      x.due = x.isDeadline ? x.due : null; x.planStart = null; x.planEnd = null; x.hasTime = false; x.noDate = true;
    } else {
      const st = new Date(`${e.date}T${e.time || '00:00'}`).getTime();
      if (e.time) {
        x.planStart = st; x.planEnd = st + (min || 30) * 60_000; x.due = st; x.hasTime = true; x.isDeadline = false;
      } else {
        x.planStart = null; x.planEnd = null; x.hasTime = false; x.due = st;
        if (!x.kind || x.kind === '日计划') x.isDeadline = false;
      }
      if (!x.kind) x.kind = '日计划';
      delete x.noDate;
    }
    x.reminded = [];
    x.feishuDirty = true;
  });
}

/* ───────── 拆分 ───────── */
async function suggest(t: TodoItem) {
  const sp = ed?.split;
  if (!sp) return;
  if (!llmReady()) {
    sp.stage = 'edit';
    sp.items = [{ t: '', m: 25 }];
    sp.msg = '没接大模型（设置 → 语音和生图 填硅基流动 Key 就能自动拆），可以先自己写几条。';
    return;
  }
  const sys = '你帮一位大学老师把一件拖着没动的事拆成能直接开工的小任务。3 到 7 条，按先后顺序；每条一句话、动词开头、具体到打开电脑就能做；每条 10 到 90 分钟，给出估时（分钟）。只输出 JSON 数组：[{"t":"子任务","m":30}]';
  const user = `要拆的事：${t.title}${t.estMinutes ? `（她原来估 ${t.estMinutes} 分钟）` : ''}${t.cat ? `；分类：${t.cat}` : ''}${t.raw && t.raw !== t.title ? `；原话：${t.raw}` : ''}`;
  const txt = await askText(sys, user, 700).catch(() => '');
  const arr = txt ? jsonOf<{ t?: string; title?: string; m?: number; minutes?: number }[]>(txt, '[') : null;
  const items = (arr || []).map((x) => ({ t: String(x.t || x.title || '').trim(), m: Math.max(5, Math.min(240, Math.round(Number(x.m ?? x.minutes) || 25))) })).filter((x) => x.t).slice(0, 10);
  if (!ed?.split) return; // 等的时候关掉了
  ed.split.stage = 'edit';
  ed.split.items = items.length ? items : [{ t: '', m: 25 }];
  ed.split.msg = items.length ? '' : '模型没给出能用的建议，自己写几条也行。';
}

/** 计划表里用来挂父任务的字段：指向计划表自己的关联列 > 「父任务」之类的文本列 > 没有（只写备注） */
export async function parentField(): Promise<{ name: string; kind: 'link' | 'text' } | null> {
  const list = await fieldInfo('plan');
  const plan = await rtable('plan');
  const PAR = /父|上级|母任务|所属|parent/i;
  const links = list.filter((f) => (f.type === 18 || f.type === 21) && f.linkTable === plan);
  const l = links.find((f) => PAR.test(f.name)) || links[0];
  if (l) return { name: l.name, kind: 'link' };
  const tx = list.find((f) => f.type === 1 && /^(父任务|父计划|父项目|上级任务|上级计划|所属计划|所属任务)$/.test(f.name));
  return tx ? { name: tx.name, kind: 'text' } : null;
}

async function commit(parent: TodoItem) {
  const sp = ed!.split!;
  const items = sp.items.map((x) => ({ t: x.t.trim(), m: x.m || 0 })).filter((x) => x.t);
  const when = parent.planStart ?? parent.due;
  const dayMs = when && !parent.isDeadline ? day0(when) : null;
  const rows: { title: string; m: number; rid: string }[] = [];
  let how = '';
  try {
    if (fsOn()) {
      if (!parent.feishuId) throw new Error('这件刚记、还没同步进飞书（大约 20 秒），等一下再点「确认录入」');
      const pf = await parentField().catch(() => null);
      how = pf ? (pf.kind === 'link' ? `子任务用「${pf.name}」关联到原任务` : `子任务的「${pf.name}」写了原任务名`) : '计划表里没有父子关联的列，只在每条子任务的备注里写了「父项目：…」';
      for (let k = 0; k < items.length; k++) {
        const x = items[k];
        const f: Record<string, unknown> = {
          计划名称: x.t, 计划类型: '日计划', 状态: '未开始', 分类: parent.cat || '工作', 优先级: parent.priority === '高' ? 'P0 必须做' : parent.priority === '低' ? 'P2 可以放放' : 'P1 想做',
          备注: `父项目：${parent.title}\n来自乐乐桌宠 · 拆分`, source: ME, dedup_key: `lele-split|${parent.feishuId}|${k + 1}|${x.t}`,
        };
        if (x.m) f['预计时长'] = x.m;
        if (dayMs) f['日期'] = dayMs;
        if (pf?.kind === 'link') f[pf.name] = [parent.feishuId];
        if (pf?.kind === 'text') f[pf.name] = parent.title;
        rows.push({ title: x.t, m: x.m, rid: await createRow('plan', f) });
      }
    } else {
      how = `${NO_FS}，先记在这台电脑上`;
      for (const x of items) rows.push({ title: x.t, m: x.m, rid: '' });
    }
  } catch (e) {
    sp.stage = 'edit';
    sp.msg = rows.length ? `写到第 ${rows.length + 1} 条出错了（前 ${rows.length} 条已写进飞书）：${(e as Error).message}` : `没写进去：${(e as Error).message}`;
    if (rows.length) await addLocal(parent, rows, dayMs);
    if (rows.length) sp.items = sp.items.filter((x) => !rows.some((r) => r.title === x.t.trim()));
    return;
  }
  await addLocal(parent, rows, dayMs);
  sp.stage = 'done';
  sp.msg = `拆好了，写进 ${rows.length} 件子任务。${how}。`;
}

/** 本机待办里也放一份（带 feishuId，同步不会再推一遍；下次拉取对上同一行） */
async function addLocal(parent: TodoItem, rows: { title: string; m: number; rid: string }[], dayMs: number | null) {
  await mutate((d) => {
    for (const r of rows) {
      const t: TodoItem = {
        id: r.rid ? `fs_${r.rid}` : newId('pet'), title: r.title, mode: parent.mode, due: dayMs, hasTime: false, isDeadline: false, priority: parent.priority,
        status: '待办', estMinutes: r.m || null, planStart: null, planEnd: null, doneAt: null, raw: `拆自「${parent.title}」`, createdAt: nowMs(),
        kind: '日计划', cat: parent.cat, parentId: parent.feishuId || parent.id, parentTitle: parent.title, ...(r.rid ? { feishuId: r.rid } : {}),
      };
      d.todos.push(t);
    }
  });
}

/* ───────── 今天最重要的一件：换一件 ───────── */
export async function setTopOne(title: string) {
  await setLocal((x) => { x.picked = dayOf(); x.pickedWhat = title; });
}
