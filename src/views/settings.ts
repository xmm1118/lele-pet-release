/**
 * 乐乐面板 → ⚙ 设置（2026-12-08 起挂在面板右边，左栏在 views/panel.ts）。新加一组「任务与节奏」（views/rhythmSet.ts）；
 * 底栏按钮自选和排序从「角色与装扮」挪到「通用」；每个小节标题旁「打开 ›」直达对应功能。
 * 以下是 2026-12-04 的分组说明：角色与配饰 · 玩法（玩法 + 跟着鼠标键盘 + 小玩法与音效）·
 * 番茄钟与专注（番茄钟与提醒 + 屏幕设置 + 专注监测 + 电脑通知）· 通用与数据（通用 + 数据同步 + 语音和生图）。
 * 旧的 tab 名（open-tab、lastTab、?tab=xxx、托盘「屏幕设置」）都映射到新面板里对应的小节并滚过去。
 */
import { chatqSec, chatqChange } from '../chatq/set';
import { vitalsChange, vitalsClick, vitalsSec } from '../vitals/set';
import { appwatchChange, appwatchClick, appwatchSec } from '../appwatch/set';
import { GIFT } from '../personal';
import { BAR_BTNS, BAR_DEFAULT } from '../petbar';
import { bindReorder, reordering } from '../reorder';
import { BUILD, canUpdate, checkUpdate, installUpdate, onUpdState, updProgressHtml, updState, type UpdateInfo } from '../update';
let updInfo: UpdateInfo | null = null;
let updMsg = '';
let updAuto = false;
import { PLAN_CATS } from '../assistant/modes';
import { aiCfg, speak, testAi } from '../ai';
import { ANCHORS, CHARS, CLOCKS, charOf, CHAR_ORDER, codexNames, spriteUrl, type CharId } from '../chars';
import { outfitFor, option, slotOptions, SLOTS, type Slot } from '../outfit';
import { importAccFiles, exportConfig, importConfig } from '../backup';
import { importFromFiles, scanCodexPets, type CodexPet } from '../codex';
import { getStore, jadeBalance, mutate, subscribe, type ScreenRole, type Settings, type StoreData } from '../store';
import { autostart, autostartDiag, type AutostartDiag, emit, invoke, listen, monitors, openWindow, QS, roleOf, monName, type MonitorInfo } from '../platform';
import { MODE_CN, type WorkMode } from '../assistant/modes';
import { buildWriteSnippet, importFromWorkbench, READ_SNIPPET } from '../sync/workbench';
import { IDEA_FIELDS, SLICE_FIELDS, TODO_FIELDS, feishuReady, syncFeishu, testFeishu } from '../sync/feishu';
import { $, $$, esc, preserveInputs } from '../util';
import { forget, monCfg, readScreen, teach, todaySummary, type FocusKind, type FocusRule } from '../monitor';
import { AWAY_MS, DOZE_MS, PHONE_MS, camDisable, camErrText } from '../camwatch';
import { camToday } from '../camstats';
import { pushCfg } from '../rhythm/nudge';
import { appList, diagText, notifyDiag, notifyStatus, notifyTest, SYS_NOTIFY_OK } from '../sysnotify';
import { bindPlayTab, playTab } from './playTab';
import { fxChange, fxClick, fxTab } from './settingsFx';
import { rhyChange, rhyClick, rhySecs } from './rhythmSet';
import { agentChange, agentClick, agentSec, loadAgentInfo } from './agentSet';
import { orbChange, orbClick, orbSec } from './orbSet';
import { fillWallPrev, wallChange, wallClick, wallSec } from './wallSet';

export type Tab = 'look' | 'play' | 'pomo' | 'rhy' | 'agent' | 'general';
/** 小节：每个小节是原来的一个面板（motion 是从「通用」挪到「玩法」的 4 个开关；rhy 那组是原「我的节奏 → 提醒」+ 待办分类） */
type Sec = 'look' | 'play' | 'chatq' | 'vitals' | 'appw' | 'motion' | 'fx' | 'pomo' | 'screens' | 'focus' | 'notify' | 'cats' | 'remind' | 'rtoday' | 'zone' | 'skin' | 'cal' | 'general' | 'wall' | 'sync' | 'ai' | 'agent';
export const TABS: Array<[Tab, string]> = [
  ['look', '角色与装扮'],
  ['play', '玩法'],
  ['pomo', '番茄钟与专注'],
  ['rhy', '任务与节奏'],
  ['agent', '派活'],
  ['general', '通用与数据'],
];
export const SECS: Record<Tab, Array<[Sec, string]>> = {
  look: [],
  play: [['play', '玩法'], ['vitals', '状态数值'], ['chatq', '聊天模式'], ['motion', '跟着鼠标和键盘'], ['fx', '小玩法与音效']],
  pomo: [['pomo', '番茄钟与提醒'], ['appw', '打开软件就开工'], ['screens', '屏幕设置'], ['focus', '专注监测'], ['notify', '电脑通知']],
  rhy: [['cats', '待办分类'], ['cal', '日历'], ['remind', '节奏提醒'], ['rtoday', '今天页和专注'], ['zone', '专注时段提醒'], ['skin', '面板皮肤']],
  agent: [['agent', '派活']],
  general: [['general', '通用'], ['wall', '桌面壁纸'], ['sync', '数据同步'], ['ai', '语音和生图']],
};
/** 小节标题旁「打开 ›」：去哪个功能（面板路由；@timer = 打开计时屏） */
const OPEN_LINK: Partial<Record<Sec, [string, string]>> = {
  pomo: ['今天 · 开始番茄', 'home'],
  screens: ['计时屏', '@timer'],
  focus: ['今天', 'home'],
  sync: ['时间轴', 'timeline'],
  cats: ['任务', 'tasks'],
  cal: ['日历', 'tasks'],
  remind: ['复盘', 'review'],
  rtoday: ['时间轴', 'timeline'],
};
/** 旧/新 tab 名 → [面板, 小节] */
export function resolveTab(t: string | null | undefined): [Tab, Sec | null] | null {
  if (!t) return null;
  if (TABS.some(([k]) => k === t)) return [t as Tab, null];
  for (const [k, list] of Object.entries(SECS) as Array<[Tab, Array<[Sec, string]>]>) if (list.some(([x]) => x === t)) return [k, t as Sec];
  return null;
}

let root: HTMLElement;
/** 不带小节打开（右键「⚙️ 设置」/底栏⚙️）：回到上次看的那一组 */
const LAST_TAB = 'lele.settings.lastTab';
export const lastTab = (): Tab | null => { try { return resolveTab(localStorage.getItem(LAST_TAB))?.[0] ?? null; } catch { return null; } };
const rememberTab = (t: Tab) => { try { localStorage.setItem(LAST_TAB, t); } catch { /* 无所谓 */ } };
let tab: Tab = lastTab() || 'look';
/** 打开后要滚到的小节（render 完滚过去） */
let pendingSec: Sec | null = null;
let alive = false;
let nav: (route: string, back?: boolean) => void = () => {};
let mons: MonitorInfo[] = [];
let lookChar: string | null = null;
let autostartOn = false;
/** 开机启动：开关出错的原文、检测结果 */
let asErr = '';
let asDiag: AutostartDiag | null = null;
let asBusy = false;
let asChecked = false;

/** 开关下面那行：现在的状态、登记的路径、有没有被 Windows 启动项禁用 */
function paintAutostart() {
  const el = root.querySelector('#asStatus');
  if (!el) return;
  const want = getStore().settings.autostart;
  const lines: string[] = [];
  if (asErr) lines.push(`<p class="note err">${esc(asErr)}</p>`);
  const d = asDiag;
  if (d) {
    if (d.by_autostart) lines.push('<p>✓ 这次就是开机自动启动拉起来的</p>');
    if (d.os === 'windows') {
      if (d.err) lines.push(`<p class="note err">${esc(d.err)}</p>`);
      if (!d.entries.length) lines.push(`<p>${autostartOn ? '系统说已登记，但' : ''}注册表「启动」里没有找到乐乐桌宠的登记${want ? '（打开一次开关就会登记）' : ''}</p>`);
      for (const e of d.entries) {
        lines.push(`<p>登记的程序：<span class="mono">${esc(e.data)}</span></p>`);
        if (e.approved === false) lines.push('<p class="note err">⚠ 被 Windows 启动项禁用了：按 Ctrl+Shift+Esc 打开任务管理器 →「启动应用」→ 找到乐乐桌宠 → 右键「启用」</p>');
        if (!e.same_exe) lines.push(`<p class="note err">⚠ 登记的不是现在这个程序（现在是 <span class="mono">${esc(d.exe)}</span>）。把开关关掉再打开一次就会改成现在这个；免安装版和安装版只能登记一个</p>`);
        else if (e.approved !== false) lines.push('<p class="note ok">✓ 登记的就是现在这个程序，Windows 里也是启用的</p>');
      }
    } else if (d.os === 'macos') {
      lines.push(`<p>${autostartOn ? '✓ 已加到「登录项」' : '没有加到登录项'}。要是没生效：系统设置 → 通用 → 登录项，看看乐乐桌宠是不是被关了</p>`);
    }
  } else if (asChecked) lines.push('<p>这个版本读不到系统里的登记情况</p>');
  el.innerHTML = lines.join('');
}
let note = '';

/** 挂到面板右边（el 就是 .set-body）；返回 go / unmount */
export async function mountSettings(el: HTMLElement, first: string | null, navFn: (route: string, back?: boolean) => void) {
  root = el;
  alive = true;
  nav = navFn;
  const r0 = resolveTab(first);
  tab = r0?.[0] || lastTab() || 'look';
  rememberTab(tab);
  pendingSec = r0?.[1] ?? null;
  el.innerHTML = '<p class="muted">读取中…</p>';
  mons = await monitors();
  await refreshCodex();
  try {
    autostartOn = await autostart();
  } catch (err) {
    autostartOn = false;
    asErr = `读开机启动状态出错：${String((err as Error)?.message || err)}`;
  }
  asDiag = await autostartDiag();
  await loadAgentInfo();
  el.addEventListener('click', onClick);
  // 底栏按钮顺序：按住 ⠿ 拖（列表每次重绘都是新的，所以挂在根上、按 #barOrder 找）
  bindReorder(el, {
    item: '#barOrder > li[data-barid]',
    handle: '.bo-grip',
    axis: 'y',
    key: (x) => x.dataset.barid!,
    onDone: (ids) => { void mutate((d) => { d.settings.petBarBtns = ids; }); },
  });
  const offUpd = onUpdState(() => paintUpd());
  el.addEventListener('change', onChange);
  bindPlayTab(el);
  const unsub = subscribe(() => render());
  render();
  return {
    go: (t: string | null) => { const r = resolveTab(t); goTab(r?.[0] || lastTab() || tab, r?.[1] ?? null); },
    unmount: () => { if (root === el) alive = false; unsub(); offUpd(); el.innerHTML = ''; },
  };
}

function render() {
  if (!alive || reordering()) return; // 正拖着排顺序：松手保存后会再画
  const d = getStore();
  const c = charOf(d.settings.character);
  document.documentElement.style.setProperty('--accent', c.color);
  const scroll = root.scrollTop;
  preserveInputs(root, () => paint(c));
  root.scrollTop = scroll;
  if (tab === 'general') { fillDataPath(); paintAutostart(); void fillWallPrev(root, render); }
  if (tab === 'pomo') void fillNotifyStatus();
  if (pendingSec) {
    const sec = pendingSec;
    pendingSec = null;
    jumpTo(sec);
  }
}

/** 点「打开 ›」时记下是从哪个小节走的，面板的「‹ 回到 设置 · X」回到这里 */
export let fromSec = '';
const rememberSec = (x: string) => { fromSec = x; };
function goTab(t: Tab, sec: Sec | null = null) {
  const changed = t !== tab;
  tab = t;
  rememberTab(tab);
  note = '';
  pendingSec = sec;
  if (changed) root.scrollTop = 0;
  render();
}

function jumpTo(sec: Sec) {
  const el = root.querySelector<HTMLElement>(`#sec-${sec}`);
  const body = root;
  if (!el) return;
  // 上面那条吸顶的小节跳转栏会盖住标题：多让出它的高度
  const bar = root.querySelector<HTMLElement>('.sec-jump');
  body.scrollTop = Math.max(0, el.offsetTop - body.offsetTop - (bar ? bar.offsetHeight : 0) - 8);
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

/** 合并面板：每个小节一块，原来的大标题（h1）变成小节标题；第一节的标题就是面板标题 */
function merged(title: string, parts: Array<[Sec, string, string]>): string {
  const jump = parts.length > 1 ? `<div class="sec-jump">${parts.map(([id, name]) => `<button data-jump="${id}">${name}</button>`).join('')}</div>` : '';
  // 只有一个小节、而且小节名和页标题一样（例：派活）：不再重复一个小标题（2026-12-12 backlog）
  const solo = parts.length === 1 && parts[0][1] === title && !OPEN_LINK[parts[0][0]];
  return `<h1>${title}</h1>${jump}${parts
    .map(([id, name, html], i) => {
      const h = html.replace(/^\s*<h1>[\s\S]*?<\/h1>/, '');
      const o = OPEN_LINK[id];
      if (solo) return `<section class="set-sec" id="sec-${id}">${h}</section>`;
      return `<section class="set-sec" id="sec-${id}"><h2 class="sec-h${i === 0 ? ' first' : ''}">${name}${o ? `<button class="sec-open" data-open="${o[1]}" data-sec="${id}" title="打开${o[0]}">打开${o[0]} ›</button>` : ''}</h2>${h}</section>`;
    })
    .join('')}`;
}

function paint(_c: (typeof CHARS)[CharId]) {
  root.innerHTML = body();
}

function body(): string {
  switch (tab) {
    case 'look':
      return lookTab();
    case 'play':
      return merged('玩法', [['play', '玩法', playTab()], ['vitals', '📊 状态数值', vitalsSec()], ['chatq', '💬 聊天模式', chatqSec()], ['motion', '跟着鼠标和键盘', motionSec()], ['fx', '小玩法与音效', fxTab()]]);
    case 'rhy':
      { const r = rhySecs() as Array<[Sec, string, string]>; return merged('任务与节奏', [r[0], ['cal', '日历', calSec()], ...r.slice(1)]); }
    case 'agent':
      return merged('派活', [['agent', '派活', agentSec()]]);
    case 'pomo':
      return merged('番茄钟与专注', [['pomo', '番茄钟与提醒', pomoTab()], ['appw', '🎨 打开软件就开工', appwatchSec()], ['screens', '屏幕设置', screensTab()], ['focus', '专注监测', focusTab()], ['notify', '电脑通知', notifyTab()]]);
    default:
      return merged('通用与数据', [['general', '通用', generalTab()], ['wall', '桌面壁纸', wallSec()], ['sync', '数据同步', syncTab()], ['ai', '语音和生图', aiTab()]]);
  }
}

/** 胶囊周/月日历（2026-12-12） */
function calSec(): string {
  const d = getStore();
  const s = d.settings;
  const miss = d.lastSync.calMissing || [];
  return `<div class="opts">
    ${toggle('calSunday', '一周从周日开始', '默认周一开始；周视图和月视图都跟着变')}
  </div>
  <div class="nums"><label class="num-row"><span>固定日程开始前提醒</span><input type="number" min="0" max="120" value="${s.calRemind ?? 10}" data-set="calRemind" data-num="1"/><em>分钟（0 = 不提醒）</em></label></div>
  ${miss.length ? `<div class="note-box"><p><b>飞书「计划」表还缺 ${miss.map((k) => `「${esc(k)}」`).join('')} 列</b>：固定日程现在只存在这台电脑上（不会丢），手机上看不到。在飞书「计划」表里加上这${miss.length === 1 ? '一' : '两'}列（类型用「文本」就行），下次同步会自动写过去。</p></div>` : ''}
  <div class="note-box">
    <p>胶囊单击展开日历（周 / 月，记住上次看的），Esc 或再点胶囊收回；底栏 📅、右键「本周安排」打开这里「任务」页的大日历。</p>
    <p>五类：<b>固定日程</b>（上课、例会，可每周 / 双周 / 每月重复，实心色块，点开才能改）、<b>定时待办</b>（浅色块，可拖）、<b>只定日期</b>（每天顶部的当天栏，不按点提醒，收工小结里问要不要顺延）、<b>截止</b>（🚩，前 3 天变橙）、<b>周/月计划</b>（最上面一条）。没日期的在右边「未排期」，拖进去就排上。</p>
    <p>固定日程在飞书「计划」表里只占一行（「类型」=固定日程，「重复」写规则），显示时展开；不接飞书时全存本机。</p>
  </div>`;
}

/** 从「通用」挪到「玩法」的 4 个开关（她 2026-12-04） */
function motionSec(): string {
  const s = getStore().settings;
  return `<div class="opts">
    ${toggle('followMouse', '头跟着鼠标转', '鼠标移到哪边，乐乐就往哪边看')}
    ${toggle('typingLink', '跟着打字动', '只数按了多少下；「手打键盘」姿势、以及站立/自由模式开着「陪你敲键盘」时会看是哪个键好敲对位置、认出空格，同样不记录、不保存、不上传')}
    ${toggle('keyLabels', '手打键盘时弹出按的字母', '只在桌宠上闪一下')}
    <label class="opt"><input type="checkbox" data-lefty="1" ${(s.lefty || []).includes(s.character) ? 'checked' : ''}/><span class="sw"></span><span class="opt-t"><b>现在这个角色是左撇子</b><small>手打键盘时鼠标放在它左手边；每个角色分开记</small></span></label>
  </div>`;
}

/* ───────── 电脑通知（2026-12-02，src/sysnotify.ts） ───────── */

/** 「检测」的结果文字（重绘时保留）、正在检测、「念一条」的回话 */
let nDiagOut = '';
let nDiagBusy = false;
let nTestMsg = '';

function notifyTab(): string {
  const d = getStore();
  const s = d.settings;
  if (!SYS_NOTIFY_OK) return `<h1>电脑通知</h1><p class="lead">读别的软件弹的系统通知目前只支持 Windows 版。</p>`;
  const mode = s.notifyFilter || 'all';
  const radio = (v: string, t: string) => `<label class="radio-row"><input type="radio" name="notifyFilter" value="${v}" data-set="notifyFilter" ${mode === v ? 'checked' : ''}/><span>${t}</span></label>`;
  const mine = appList(s).map((x) => x.toLowerCase());
  const seen = [...new Set((d.sysNotes || []).map((n) => n.app))].slice(0, 16);
  const chips = seen.map((a) => `<button class="${mine.includes(a.toLowerCase()) ? 'on' : ''}" data-notifyapp="${esc(a)}">${mine.includes(a.toLowerCase()) ? '✓ ' : '+ '}${esc(a)}</button>`).join(' ');
  const recent = (d.sysNotes || []).slice(0, 12).map((n) => {
    const t = new Date(n.ts);
    const hm = `${t.getMonth() + 1}/${t.getDate()} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    return `<div class="frule"><small class="muted">${hm}</small> <b>${esc(n.app)}</b> · ${esc(n.title)}${n.body ? ` <span class="muted">${esc(n.body)}</span>` : ''}</div>`;
  }).join('') || '<p class="muted">还没有收到。开着桌宠，等别的软件弹一条通知试试。</p>';
  return `<h1>电脑通知</h1>
  <p class="lead">微信、飞书、Codex、Claude、Trae、WorkBuddy 等软件弹出 Windows 通知时，乐乐冒个泡告诉你「哪个软件 · 标题：一行内容」。只在这台电脑上读，最近 50 条存在本机，不上传。</p>
  <p class="small" id="notifyStatus">检查中…</p>
  <div class="btns"><button data-ndiag="1" ${nDiagBusy ? 'disabled' : ''}>${nDiagBusy ? '检测中…' : '🔍 检测'}</button><button data-ntest="1">让桌宠念最近一条</button>${nDiagOut ? '<button data-ncopy="1">复制检测结果</button>' : ''}</div>
  ${nTestMsg ? `<p class="small">${esc(nTestMsg)}</p>` : ''}
  ${nDiagOut ? `<pre class="small mono notify-diag" style="white-space:pre-wrap;word-break:break-all;user-select:text;max-height:320px;overflow:auto;background:rgba(0,0,0,.04);padding:8px;border-radius:8px">${esc(nDiagOut)}</pre>` : '<p class="small muted">读不到通知时点「检测」，把结果复制给我看是卡在哪一步。只列时间和来源软件，不显示通知正文。</p>'}
  <div class="opts">
    ${toggle('notifyOn', '读电脑通知', '关掉后不读、不弹、不记')}
    ${toggle('notifyDnd', '番茄钟专注时只记不弹', '专注那一轮里来的通知先记下，右键 → 📨 电脑通知 里看')}
  </div>
  <h2>看哪些软件的</h2>
  <div class="clock-styles">
    ${radio('all', '全部软件')}
    ${radio('allow', '只看名单里的（白名单）')}
    ${radio('block', '名单里的不看（黑名单）')}
  </div>
  <label class="num-row"><span>名单</span><input type="text" data-set="notifyApps" value="${esc(s.notifyApps || '')}" placeholder="例：微信, 飞书, Codex" style="flex:1"/></label>
  <p class="small">写软件名或关键词，用逗号或空格分开。${mode === 'all' ? '现在是「全部软件」，名单不起作用。' : ''}</p>
  ${chips ? `<p class="small">最近来过通知的软件（点一下加进 / 移出名单）：</p><div class="btns notify-chips">${chips}</div>` : ''}
  <h2>最近收到的</h2>
  <div class="frules">${recent}</div>`;
}

async function fillNotifyStatus() {
  const el = root.querySelector('#notifyStatus');
  if (!el) return;
  const st = await notifyStatus();
  const s = getStore().settings;
  if (!st) { el.textContent = ''; return; }
  if (s.notifyOn === false) el.textContent = '现在关着。';
  else if (st.err) el.textContent = `读不到系统通知：${st.err}`;
  else if (st.last_ok) el.textContent = `正常：${new Date(st.last_ok).toLocaleTimeString()} 刚查过${st.mode ? `（${st.mode}）` : ''}，开机以来推给桌宠 ${st.emitted ?? 0} 条。`;
  else el.textContent = '刚打开，几秒后开始读。';
}

/* ───────── 专注监测 ───────── */

const KIND_CN: Record<string, string> = { work: '工作', agent: 'AI 助手', neutral: '中性', distract: '分心', away: '离开' };
let shotMsg = '';
function focusTab(): string {
  const m = monCfg();
  const sum = todaySummary();
  const mine = ((getStore() as unknown as { focusRules?: FocusRule[] }).focusRules || []);
  const mm = (x: number) => (x >= 60 ? `${Math.floor(x / 60)} 小时 ${Math.round(x % 60)} 分` : `${Math.round(x)} 分`);
  const kinds = ['work', 'agent', 'neutral', 'distract', 'away'].filter((k) => sum.byKind[k]).map((k) => `<span class="fk fk-${k}">${KIND_CN[k]} ${mm(sum.byKind[k])}</span>`).join('') || '<span class="muted">今天还没有记录</span>';
  const agents = Object.entries(sum.agents).map(([n, v]) => `${n} ${mm(v)}`).join(' · ');
  const kindSel = (k: string) => (['work', 'agent', 'neutral', 'distract'] as FocusKind[]).map((x) => `<option value="${x}" ${x === k ? 'selected' : ''}>${KIND_CN[x]}</option>`).join('');
  const rows = sum.rows.filter((r) => r.kind !== 'away').slice(0, 14).map((r, i) => {
    const s = r.sample;
    const kw = s.app.replace(/\.exe$/i, '');
    return `<div class="frow" data-fi="${i}"><div class="frow-h"><b>${esc(r.sample.label)}</b><span class="fk fk-${r.kind}">${KIND_CN[r.kind]}</span><em>${mm(r.min)}</em></div>
      <small class="muted">${esc(kw)} · ${esc((s.title || '').slice(0, 60))}${s.ai ? ` · 看图：${esc(s.ai)}` : ''}</small>
      <div class="frow-f">其实是在<input name="label" value="${esc(r.sample.label)}" placeholder="比如：备工程制图的课"/><select name="kind">${kindSel(r.kind)}</select>
      <span class="muted">认这个词</span><input name="match" value="${esc(kw)}" title="窗口标题或软件名里有这个词就这么算；可以改成标题里的关键词"/><button data-teach="${i}">教会它</button></div></div>`;
  }).join('');
  const ruleList = mine.map((r) => `<div class="frule"><code>${esc(r.match)}</code> → ${esc(r.label)}（${KIND_CN[r.kind] || r.kind}）<button data-forget="${esc(r.id)}">删</button></div>`).join('') || '<p class="muted">还没教过。在上面今天的记录里点「教会它」。</p>';
  return `<h1>专注监测</h1>
  <p class="lead">乐乐只看「前台是哪个软件、窗口标题、多久没动」，不读窗口内容、不录键盘。番茄钟专注时刷视频超过一分钟会提醒你。</p>
  ${optRow('monitor.on', m.on, '打开专注监测', '记录今天在哪些软件上花了多久')}
  ${optRow('monitor.nudge', m.nudge, '专注时分心提醒', '番茄钟专注中刷视频、打游戏超过 1 分钟，乐乐会说一句（5 分钟最多一次）')}
  ${optRow('monitor.shots', m.shots, '截屏读取（默认关）', `每 ${m.shotMin} 分钟截一张屏交给看图模型判断在做什么；用「语音和生图」里的硅基流动 Key，截图不保存`)}
  ${optRow('monitor.push', pushCfg().on, '主动问要不要专注', '没开番茄时：连续分心超过下面的分钟数、开机或离开回来 20 分钟还没进入工作、早上开工 30 分钟还没开始，乐乐会问一句，可以直接开番茄或开个头（同一种至少隔 30 分钟；点「今天先不」当天不再问；番茄中、全屏放映时不打扰；需要打开专注监测）')}
  ${optRow('monitor.cam', m.cam, '摄像头看我专心吗（默认关）', `只在番茄钟专注时打开摄像头，休息、暂停、没在专注时就关掉（摄像头灯随之灭）。在这台电脑上本地识别：离座超过 ${AWAY_MS / 60000} 分钟、低头看手机超过 ${PHONE_MS / 1000} 秒、打瞌睡（眼睛大多闭着）超过 ${DOZE_MS / 1000} 秒，乐乐会回应一句（和上面的分心提醒共用间隔）。画面不保存、不上传`)}
  ${!m.cam && m.camWhy ? `<p class="muted">⚠️ 摄像头已自动关掉：${esc(m.camWhy)}</p>` : ''}
  ${camMsg ? `<p class="muted">${esc(camMsg)}</p>` : ''}
  ${m.cam ? optRow('monitor.camFeishu', m.camFeishu, '识别次数写进飞书时间片备注', '番茄一轮走完时，在那条时间片的「备注」后面加一句，比如「摄像头：低头看手机1次」；不新建表') : ''}
  <label class="num-row"><span>分心几分钟后问</span><input type="number" min="1" max="120" value="${pushCfg().min}" data-mon="pushMin"/><em>分钟</em></label>
  ${m.shots ? `<p><button data-shotnow="1">现在截一张试试</button> <span class="muted">${esc(shotMsg)}</span></p>` : ''}
  <h2>今天</h2>
  <div class="fkinds">${kinds}</div>
  ${camLine()}
  ${agents ? `<p class="muted">用到的 AI 助手：${esc(agents)}</p>` : ''}
  <div class="frows">${rows || '<p class="muted">开着桌宠用一会儿电脑，这里就会有记录。</p>'}</div>
  <h2>你教过的</h2>
  <div class="frules">${ruleList}</div>`;
}
let camMsg = '';
function camLine(): string {
  const c = camToday();
  const n = c.away + c.phone + c.doze;
  return n ? `<p class="muted">摄像头今天：离座 ${c.away} 次 · 低头看手机 ${c.phone} 次 · 打瞌睡 ${c.doze} 次</p>` : '';
}
/** 打开摄像头开关时先试一下：这里会弹系统 / WebView 的权限框；没有摄像头或被拒绝就不打开，写上原因 */
async function camTry(): Promise<string> {
  if (!navigator.mediaDevices?.getUserMedia) return camErrText(null);
  try {
    const st = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 320 }, height: { ideal: 240 } }, audio: false });
    st.getTracks().forEach((t) => t.stop());
    return '';
  } catch (e) { return camErrText(e); }
}
function optRow(key: string, on: boolean, title: string, tip: string): string {
  return `<label class="opt"><input type="checkbox" data-mon="${key.split('.')[1]}" ${on ? 'checked' : ''}/><span class="sw"></span><span class="opt-t"><b>${title}</b><small>${tip}</small></span></label>`;
}

/* ───────── 角色与装扮 ───────── */

let codexList: CodexPet[] = [];
let codexMsg = '';

function headAcc(id: string, oSlots: string[], w: number, h: number): string {
  const an = ANCHORS[charOf(id).sprites.idle];
  if (!an) return '';
  return oSlots
    .map((oid, i) => option(i === 0 ? 'hat' : 'face', oid))
    .filter((o) => o.svg && o.place)
    .map((o) => {
      const hw = an.hw * w;
      const size = o.place!.size * hw;
      const cx = an.cx * w + o.place!.dx * hw;
      const top = an.top * h + o.place!.dy * hw;
      return `<div class="acc-item" style="left:${cx - size / 2}px;top:${top - size * 0.35}px;width:${size}px;transform:rotate(${o.place!.rot || 0}deg)">${o.svg}</div>`;
    })
    .join('');
}

function preview(id: string, h = 130) {
  const c = charOf(id);
  const name = c.sprites.idle;
  const an = ANCHORS[name];
  const ratio = an ? an.w / an.h : 0.8;
  const w = h * ratio;
  const o = outfitFor(getStore().settings.outfits, id);
  return `<div class="char-prev ${c.pixel ? 'pixel' : ''}" style="width:${w}px;height:${h}px;background-image:url(${spriteUrl(name)})">${headAcc(id, [o.hat, o.face], w, h)}</div>`;
}

let accMsg = '';
let backupMsg = '';
function lookTab() {
  const d = getStore();
  const cur = d.settings.character;
  const sel = lookChar || cur;
  const o = outfitFor(d.settings.outfits, sel);
  const cards = CHAR_ORDER.map((id) => {
    const c = CHARS[id];
    return `<button class="char-card ${id === cur ? 'on' : ''}" data-char="${id}" style="--accent:${c.color}">
      <div class="char-img">${preview(id)}</div>
      <b>${esc(c.name)}</b><span>${esc(c.sub)}</span>${id === cur ? '<em>正在用</em>' : ''}</button>`;
  }).join('');
  const codexCards = codexList
    .map((p) => {
      const id = `codex:${p.id}`;
      return `<button class="char-card ${id === cur ? 'on' : ''}" data-char="${esc(id)}"><div class="char-img"><div class="codex-prev" style="background-image:url(${p.sheet})"></div></div><b>${esc(p.name)}</b><span>Codex 宠物 · v${p.rows === 11 ? 2 : 1}</span>${id === cur ? '<em>正在用</em>' : ''}</button>`;
    })
    .join('');
  return `<h1>角色与装扮</h1>
  <div class="seg view-seg"><button class="${d.settings.view === 'stand' ? 'on' : ''}" data-view="stand">🧍 站立</button><button class="${d.settings.view === 'kbd' ? 'on' : ''}" data-view="kbd" title="你按哪个键，角色就拍画上哪个键">⌨ 手打键盘</button><button class="${d.settings.view === 'desk' ? 'on' : ''}" data-view="desk" title="角色在自己的小天地里陪着你：工位、沙发、王座…">🛋 陪伴场景</button><button class="${d.settings.view === 'free' ? 'on' : ''}" data-view="free" title="自己在屏幕底边走来走去，右键菜单里可以增殖分身">🏃 自由</button></div>
  <p class="lead">点一下就换。每个角色的装扮分开记。</p>${cur === 'orb' ? '<p class="small">现在是「光球」：桌面上只有一颗光球，单击就开语音对话。上面的模式、下面的装扮对它不起作用，换回别的角色照旧。光球外观在 设置 → 通用与数据 → 语音和生图 → 语音对话 里换。</p>' : ''}
  <div class="char-grid">${cards}${codexCards}</div>
  <h2>${esc(charOf(sel).name)} 的装扮</h2>
  <div class="slots">${SLOTS.map(
    (sl) => `<div class="slot-row"><span class="slot-name">${sl.name}</span><div class="slot-opts">${slotOptions(sl.slot)
      .map((op) => {
        const on = o[sl.slot] === op.id;
        const sw = op.svg
          ? `<span class="acc-ico">${op.svg}</span>`
          : op.colors
            ? `<span class="swatch" style="background:${op.colors.base || op.colors.body || op.colors.top};border-color:${op.colors.edge}"></span>`
            : '';
        const del = op.id.startsWith('my_') ? `<span class="acc-del" data-delacc="${op.id}" title="删除这个配饰">✕</span>` : '';
        return `<button class="toggle-chip ${on ? 'on' : ''}" data-slot="${sl.slot}" data-opt="${op.id}" data-for="${esc(sel)}">${sw}${esc(op.name)}${del}</button>`;
      })
      .join('')}</div></div>`,
  ).join('')}</div>
  <h2>上传配饰</h2>
  <p class="small">选透明背景的 PNG / WebP / SVG（可多选），没带说明文件时放进下面选的那一栏；带 <span class="mono">accessory.json</span> 说明文件时按文件里写的栏位和位置放。上传后在上面对应那一栏点一下就戴上。</p>
  <div class="btns"><select id="accSlot"><option value="hat">帽子/头饰</option><option value="face">眼镜/耳机/脸饰</option></select><label class="file-btn">🖼 选图片上传<input type="file" id="accFiles" accept=".png,.webp,.svg,.json,image/png,image/webp,image/svg+xml,application/json" multiple hidden /></label>${accMsg ? `<span class="note ok">${esc(accMsg)}</span>` : ''}</div>
  <h2>大小</h2>
  <p class="small">只改「当前这块屏幕上的这个角色」，换屏或换角色各记各的。也可以把鼠标停在桌宠身上，按住右上角的 ⤡ 拖动。</p>
  <div class="range-row"><input type="range" min="0.5" max="1.5" step="0.05" value="${curSize(d)}" data-petsize="1"/><b>${Math.round(curSize(d) * 100)}%</b></div>
  <h2>导入 Codex 宠物</h2>
  <p class="small">选一个宠物文件夹（里面有 pet.json 和 spritesheet.webp）。也会自动找 <span class="mono">%USERPROFILE%\\.codex\\pets\\</span> 里的宠物。</p>
  <div class="btns"><label class="file-btn">📁 选文件夹导入<input type="file" id="codexDir" webkitdirectory multiple hidden /></label><button data-act="codex-scan">重新扫描</button>${codexMsg ? `<span class="note ok">${esc(codexMsg)}</span>` : ''}</div>`;
}

/* ───────── 屏幕设置 ───────── */

const ROLE_CN: Record<ScreenRole, string> = { work: '工作屏', bgm: 'BGM屏', timer: '计时屏', none: '不用' };
const ROLE_TIP: Record<ScreenRole, string> = {
  work: '乐乐待在这里陪你',
  bgm: '放音乐/视频，乐乐不过去',
  timer: '全屏显示时钟和番茄钟',
  none: '乐乐不过去',
};

function screensTab() {
  const s = getStore().settings;
  const minX = Math.min(...mons.map((m) => m.x));
  const minY = Math.min(...mons.map((m) => m.y));
  const maxX = Math.max(...mons.map((m) => m.x + m.w));
  const maxY = Math.max(...mons.map((m) => m.y + m.h));
  const k = Math.min(540 / (maxX - minX), 190 / (maxY - minY));
  const role = (m: MonitorInfo): ScreenRole => roleOf(s.screens, m, (x) => (x.primary ? 'work' : 'none'));
  return `<h1>屏幕设置</h1>
  <p class="lead">一共找到 <b>${mons.length}</b> 块屏。给每块屏选一个用途，重启后也记得。</p>
  <div class="mon-map" style="width:${(maxX - minX) * k}px;height:${(maxY - minY) * k}px">${mons
    .map(
      (m, i) => `<div class="mon role-${role(m)}" style="left:${(m.x - minX) * k}px;top:${(m.y - minY) * k}px;width:${m.w * k - 6}px;height:${m.h * k - 6}px">
      <b>${i + 1}</b><span>${ROLE_CN[role(m)]}</span></div>`,
    )
    .join('')}</div>
  <div class="mon-list">${mons
    .map(
      (m, i) => `<div class="mon-row"><div class="mon-name"><b>屏幕 ${i + 1}${m.primary ? '（主屏）' : ''}</b><small>${m.w}×${m.h} · 缩放 ${Math.round(m.scale * 100)}%</small></div>
      <div class="seg">${(['work', 'bgm', 'timer', 'none'] as ScreenRole[])
        .map((r) => `<button class="${role(m) === r ? 'on' : ''}" data-role="${r}" data-mon="${esc(m.key)}" title="${ROLE_TIP[r]}">${ROLE_CN[r]}</button>`)
        .join('')}</div>
      <div class="mon-acts">${role(m) === 'timer' ? `<button data-open-timer="${i}">打开计时屏</button>` : ''}${role(m) === 'work' ? `<button data-move-pet="${i}">叫乐乐过来</button>` : ''}</div></div>`,
    )
    .join('')}</div>
  <div class="opts">
    ${toggle('followCursorScreen', '跟着鼠标换屏', '鼠标在另一块「工作屏」停留 1.5 秒，乐乐就跟过去（不去 BGM 屏和计时屏）')}
    ${toggle('autoTimerScreen', '开始专注时自动打开计时屏', '需要先把某块屏设成「计时屏」')}
    ${toggle('autoHideFullscreen', '全屏或放映时自动躲起来', '乐乐所在的屏上有全屏视频、游戏或 PPT 放映时自动隐藏，退出全屏再出来')}
  </div>`;
}

/** 底栏按钮：已放上的按顺序一列（按住 ⠿ 拖动、或点 ↑↓ 换位置，✕ 拿掉），没放的在下面点一下加到最后 */
function barOrderHtml(pick: string[]) {
  const on = pick.map((id) => BAR_BTNS.find((b) => b.id === id)).filter((b): b is (typeof BAR_BTNS)[number] => !!b);
  const off = BAR_BTNS.filter((b) => !pick.includes(b.id));
  return `<p class="small">底栏上从左到右的顺序（按住 ⠿ 上下拖，或点 ↑↓；桌宠底栏上也可以按住按钮左右拖）：</p>
  <ol class="bar-order" id="barOrder">${on
    .map((b, i) => `<li data-barid="${b.id}"><span class="bo-grip" title="按住拖动">⠿</span><span class="bo-name">${b.ico} ${b.name}</span><button data-barmove="${b.id}" data-d="-1" ${i === 0 ? 'disabled' : ''} title="往前（左）">↑</button><button data-barmove="${b.id}" data-d="1" ${i === on.length - 1 ? 'disabled' : ''} title="往后（右）">↓</button><button data-barbtn="${b.id}" title="拿掉">✕</button></li>`)
    .join('') || '<li class="bo-empty">还没放按钮</li>'}</ol>
  ${off.length ? `<p class="small">还可以放（点一下加到最后）：</p><div class="btns">${off.map((b) => `<button class="toggle-chip" data-barbtn="${b.id}">+ ${b.ico} ${b.name}</button>`).join('')}</div>` : ''}`;
}

function toggle(key: keyof Settings, title: string, tip: string) {
  const on = !!getStore().settings[key];
  return `<label class="opt"><input type="checkbox" data-set="${key}" ${on ? 'checked' : ''}/><span class="sw"></span><span class="opt-t"><b>${title}</b><small>${tip}</small></span></label>`;
}

/* ───────── 番茄钟与提醒 ───────── */
const CAT_POMO_IDS = ['bcat', 'bcr', 'mcat', 'mjr'];

function pomoTab() {
  const s = getStore().settings;
  const num = (key: keyof Settings, label: string, unit: string, min: number, max: number) =>
    `<label class="num-row"><span>${label}</span><input type="number" min="${min}" max="${max}" value="${s[key]}" data-set="${key}" data-num="1"/><em>${unit}</em></label>`;
  const cid = s.character;
  const cl = CLOCKS[cid];
  const cur = s.clockStyle?.[cid] ?? (cl ? cl.styles[0].id : 'simple');
  const opt = (id: string, name: string) =>
    `<label class="radio-row"><input type="radio" name="clockStyle" value="${id}" data-clock="${esc(cid)}" ${cur === id ? 'checked' : ''}/><span>${esc(name)}</span></label>`;
  return `<h1>番茄钟与提醒</h1>
  <h2>${esc(charOf(cid).name)}的番茄钟样式</h2>
  <div class="clock-styles">
    ${(cl?.styles ?? []).map((x) => opt(x.id, x.name)).join('')}
    ${opt('simple', '预设：主题色 + 角色（简洁圆环）')}
  </div>
  <p class="hint">点🍅（右键「开始番茄」、底栏、胶囊）先出「准备」：选 25+5 / 45+10 / 60+10 或自定义，点开始后桌宠身边和计时屏那一页一起走。下面的专注/休息时长就是上次选的。</p>
  <div class="nums">
    ${num('pomoFocus', '专注时长', '分钟', 5, 120)}
    ${num('pomoBreak', '休息时长', '分钟', 1, 30)}
    ${toggle('pomoRemember', '记住上次，点🍅直接开始', '不出「准备」画面，直接按上面的专注 + 休息时长开始')}
    ${CAT_POMO_IDS.includes(cid) ? toggle('catTap', '专注时可以点猫', '单击猫耳朵动、咕噜一下，不打断计时；30 秒内点太多它会睁一只眼说「专心哦」。关掉后专注时点猫没反应') : ''}
    ${toggle('pomoSync', '和手机同步番茄钟', GIFT && !getStore().settings.feishu.appToken ? '要先开通：请找送你桌宠的人帮你设置' : '手机上开始的一轮这里也显示倒计时、可以停；需要先在「数据同步」里连好飞书')}
    ${num('remindBefore', '待办提前提醒', '分钟', 0, 120)}
    ${toggle('sleepyOn', '深夜犯困', '关掉后夜里也不打瞌睡、不说困了')}
    ${num('sleepyHour', '几点以后犯困', '点', 20, 23)}
    ${toggle('briefOn', '开工 / 收工小结', '每天第一次开电脑说今天要做什么；到收工时间说今天做了多少，没做完的可以一键顺延到明天')}
    ${num('offHour', '几点收工', '点', 16, 23)}
  </div>
  <div class="note-box">
    <p>星琼规则和工作台一样：<b>番茄钟一轮 +5</b>（走完，或提前结束时已完成 80% 以上）；<b>完成一项待办 +10</b>。休息不计星琼。</p>
    <p>到点提醒：有具体时间的待办，提前 ${s.remindBefore} 分钟和到点各提醒一次；截止的当天 9 点后提醒一次；只定日期的不按点提醒（收工小结里问要不要顺延）。</p>
  </div>`;
}

/* ───────── 语音和生图 ───────── */

const aiMsg: Record<string, { t: string; ok: boolean }> = {};
const aiNote = (k: string) => (aiMsg[k] ? `<span class="note ${aiMsg[k].ok ? 'ok' : ''}">${esc(aiMsg[k].t)}</span>` : '');
/** 把语音和生图页上所有输入框的当前值一次存好（不用等失去焦点） */
async function saveAiInputs() {
  const els = [...document.querySelectorAll<HTMLInputElement>('[data-ai]')];
  await mutate((d) => {
    const ai = { ...(d.settings.ai || {}) } as Record<string, Record<string, unknown>>;
    for (const el of els) {
      const [grp, key] = (el.dataset.ai || '').split('.');
      ai[grp] = { ...(ai[grp] || {}), [key]: el.type === 'checkbox' ? el.checked : el.value.trim() };
    }
    d.settings.ai = ai;
  });
}
function aiTab() {
  const a = aiCfg();
  const f = (path: string, label: string, val: string, type = 'text', ph = '') =>
    `<label class="field"><span>${label}</span><input type="${type}" value="${esc(val)}" placeholder="${esc(ph)}" data-ai="${path}" autocomplete="off"/></label>`;
  return `<h1>语音和生图</h1>
  <p class="hint">Key 只存在这台电脑上。三项各自独立，填了哪项就能用哪项。</p>
  <h2>🎤 语音识别（说话转文字）</h2>
  ${f('asr.key', '硅基流动 API Key', a.asr.key, 'password', 'sk-…')}
  <div class="row2">${f('asr.baseUrl', '接口地址', a.asr.baseUrl)}${f('asr.model', '模型', a.asr.model)}</div>
  <div class="btns"><button class="primary" data-act="ai-test" data-kind="asr">保存并测试</button>${aiNote('asr')}</div>
  <h2>🔊 朗读回复</h2>
  <label class="check"><input type="checkbox" data-ai="tts.on" ${a.tts.on ? 'checked' : ''}/> 小助手的回复读出来</label>
  ${f('tts.key', 'MiMo API Key（不填就用 Windows 自带朗读）', a.tts.key, 'password')}
  <div class="row2">${f('tts.baseUrl', '接口地址', a.tts.baseUrl)}${f('tts.model', '模型', a.tts.model)}</div>
  <div class="row2">${f('tts.voice', '音色', a.tts.voice)}<label class="field"><span>协议</span><select data-ai="tts.protocol"><option value="mimo-chat" ${a.tts.protocol === 'mimo-chat' ? 'selected' : ''}>小米 MiMo</option><option value="openai-speech" ${a.tts.protocol === 'openai-speech' ? 'selected' : ''}>OpenAI 兼容（如硅基流动 CosyVoice）</option></select></label></div>
  <div class="btns"><button class="primary" data-act="test-tts">保存并试听一句</button>${aiNote('tts')}</div>
  ${orbSec()}
  <h2>🖼 发图生图</h2>
  ${f('image.key', '生图 API Key（默认 TeamoRouter 的 gpt-image-2）', a.image.key, 'password')}
  <div class="row2">${f('image.baseUrl', '接口地址', a.image.baseUrl)}${f('image.model', '模型', a.image.model)}</div>
  ${f('image.size', '尺寸', a.image.size, 'text', '1024x1024 / 1536x1024 / 1024x1536')}
  <div class="btns"><button class="primary" data-act="ai-test" data-kind="image">保存并测试</button>${aiNote('image')}</div>
  <div class="note-box"><p>用法：对话框里点 🖼 选一张图（或直接粘贴截图），再说一句要怎么改；不带图时说「画一只…」就是文字生图。画好的图可以一键存到「图片\\乐乐桌宠」。</p>
  <p>说话：对话框点 🎤 开始，说完再点一下；或者右键桌宠选「🎤 开口说」。转成文字后照常出确认卡。</p></div>`;
}

/* ───────── 数据同步 ───────── */

let fsNote = '';
/** 导出配置时连密钥一起（默认不勾，不记进存档） */
let exportKeys = false;
function syncTab() {
  const d = getStore();
  const f = d.settings.feishu;
  const field = (k: keyof Settings['feishu'], label: string, ph: string, type = 'text') =>
    `<label class="field"><span>${label}</span><input type="${type}" value="${esc(f[k])}" placeholder="${ph}" data-feishu="${k}"/></label>`;
  return `<h1>数据同步</h1>
  ${GIFT && !f.appToken ? '<div class="gift-note">📮 同步到飞书表格、和手机同步番茄钟、随手记账/打卡进表格，这几个要先开通：请找送你桌宠的人帮你设置好再用。不开通也能正常用，数据都存在这台电脑上。</div>' : ''}
  <div class="stat-row"><div><span>星琼</span><b>${jadeBalance(d)}</b></div><div><span>待办</span><b>${d.todos.filter((t) => !t.trial).length}</b></div><div><span>灵感</span><b>${d.ideas.filter((t) => !t.trial).length}</b></div></div>
  <h2>和网页版工作台同步（现在就能用）</h2>
  <ol class="steps">
    <li><b>桌宠 → 工作台：</b>点「生成同步代码」→「复制」。打开工作台网页，按 <kbd>F12</kbd> → 选「Console / 控制台」→ 粘贴 → 回车。星琼、番茄钟轮数、待办、灵感会加进工作台，重复同步不会重复加。</li>
    <li><b>工作台 → 桌宠：</b>在工作台的 Console 里粘贴下面这一行 → 回车（会自动复制数据），回到这里粘到「导入」框，点「导入」。</li>
  </ol>
  <div class="code-row"><code id="readSnip">${esc(READ_SNIPPET)}</code><button data-copy="readSnip">复制这一行</button></div>
  <div class="btns"><button class="primary" data-act="gen">生成同步代码</button>${note ? `<span class="note ok">${esc(note)}</span>` : ''}</div>
  <textarea id="writeSnip" class="code" rows="4" readonly placeholder="点「生成同步代码」后出现在这里"></textarea>
  <div class="btns"><button data-copy="writeSnip">复制同步代码</button></div>
  <textarea id="importBox" class="code" rows="3" placeholder="把工作台复制出来的内容粘到这里"></textarea>
  <div class="btns"><button class="primary" data-act="import">导入</button></div>
  <p class="small">第一次在 Console 粘贴时，浏览器可能要求先输入 <kbd>allow pasting</kbd> 再回车，这是浏览器的安全提示。</p>

  <h2>备份 / 换电脑</h2>
  <p class="small">导出一份配置文件（角色、装扮、上传的配饰、番茄钟样式、多屏设置、待办、灵感、星琼、飞书表号都在里面），到新电脑上「导入配置」就能接着用。默认不含飞书 App Secret 和语音/生图的 Key，换电脑后要重新填；勾上下面这项就连密钥一起导出，新电脑导入后直接能用。</p>
  <label class="check"><input type="checkbox" id="cfgWithKeys" ${exportKeys ? 'checked' : ''}/> 连密钥一起导出（文件要自己收好）</label>
  ${exportKeys ? '<p class="small warn">⚠️ 含密钥的文件谁拿到都能读写你的飞书表格、用你的语音/生图额度：别发群、别传网盘公开链接，导入完可以删掉。</p>' : ''}
  <div class="btns"><button class="primary" data-act="cfg-export">导出配置${exportKeys ? '（含密钥）' : ''}</button><label class="file-btn">📂 导入配置<input type="file" id="cfgFile" accept=".json,application/json" hidden /></label>${backupMsg ? `<span class="note ok">${esc(backupMsg)}</span>` : ''}</div>
  <h2>飞书多维表格（自动同步）</h2>
  <p class="small">接「个人成长仪表盘」：待办写进「计划」表（说了哪天做 → 日计划；「这周 / 本月」或只有截止日期 → 周计划 / 月计划，计划结束就是截止），每轮番茄记一条「时间片」，灵感写进「灵感表」。今天的日计划、本周和本月的计划每 2 分钟拉回桌宠。App Secret 只存在你这台电脑上。</p>
  <div class="fields">
    ${field('appId', 'App ID', 'cli_xxxxxxxx')}
    ${field('appSecret', 'App Secret', '粘贴飞书应用的 App Secret', 'password')}
    ${field('appToken', '多维表格 appToken', '地址栏 /base/ 后面那串')}
    ${field('todosTableId', '「计划」表 tableId', 'tbl…（地址栏 table= 后面）')}
    ${field('ideasTableId', '「灵感表」tableId', 'tbl…')}
    ${field('sliceTableId', '「时间片」表 tableId', 'tbl…（不填就不记番茄）')}
    ${field('mealsAppToken', '工作台三餐表所在 Base 的 app_token', 'TDSC…（工作台 Base，和上面不是同一个）')}
    ${field('mealsTableId', '「三餐」表 tableId（表 16）', 'tbl…（不填就只存在这台电脑）')}
    ${field('stashDoc', '暂存文档链接', '飞书文档或知识库链接（「暂存 + 链接」会追加到这里）')}
    ${field('galleryTableId', '照片库（画廊）表 tableId', 'tbl…（实拍三餐照片放进「🍽️ 三餐」分类；可不填）')}
    ${field('pomoTableId', '「设备状态」表 tableId', 'tbl…（和手机共用番茄钟）')}
    ${field('pomoRowId', '「设备状态」里 键=番茄钟 那一行', 'rec…（空着会自动找）')}
    ${field('expenseTableId', '「消费记录」表 tableId', 'tbl…（随手记账）')}
    ${field('habitTableId', '「习惯打卡」表 tableId', 'tbl…（喝水 / 运动打卡）')}
    ${field('habitCfgTableId', '「习惯配置表」tableId', 'tbl…（每个习惯的目标值）')}
  </div>
  ${f.stashDoc ? '' : '<p class="small warn">「暂存文档链接」还空着：粘贴一篇飞书文档或知识库的链接，「暂存 + 链接」才有地方存。</p>'}
  <p class="small">表号空着的，填好 App ID / App Secret / appToken 后会按表名自动找（计划、灵感表、时间片、照片库、设备状态、消费记录、习惯打卡、习惯配置表、三餐）。<button class="link" data-act="fs-find">现在按表名找一遍</button></p>
  <div class="btns"><button class="primary" data-act="fs-test">测试连接</button><button data-act="fs-sync" ${feishuReady(f) ? '' : 'disabled'}>立即同步</button><span class="note ${d.lastSync.feishuErr ? '' : 'ok'}">${esc(fsNote || d.lastSync.feishuErr || (d.lastSync.feishu ? `上次同步 ${new Date(d.lastSync.feishu).toLocaleString()}` : (feishuReady(f) ? '' : '填好 App Secret 就会开始同步')))}</span></div>
  <details class="map"><summary>写进飞书的字段</summary>
    <p><b>计划：</b>${Object.keys(TODO_FIELDS).join('、')}</p>
    <p><b>灵感表：</b>${Object.keys(IDEA_FIELDS).join('、')}</p>
    <p><b>时间片：</b>${Object.keys(SLICE_FIELDS).join('、')}</p>
  </details>`;
}

/* ───────── 通用 ───────── */

/** 检查更新 + 下载进度（她 2026-12-02：挪到「通用」最上面） */
function updBlock(): string {
  const dl = updState().phase === 'downloading' || updState().phase === 'done';
  const btns = canUpdate()
    ? `<button data-act="upd-check" ${dl ? 'disabled' : ''}>检查更新</button>${updInfo && !dl ? `<button data-act="upd-go" class="primary">立即更新${updInfo.notes ? '：' + esc(updInfo.notes) : ''}</button>` : ''}`
    : '';
  return `<div class="upd-box" id="updBox"><div class="btns"><span class="small mono">版本 ${esc(BUILD)}</span>${btns}${updMsg && !dl ? `<span class="note">${esc(updMsg)}</span>` : ''}</div>${updProgressHtml()}</div>`;
}
/** 进度一变只换这一块，不整页重画 */
function paintUpd() {
  const box = root?.querySelector('#updBox');
  if (box) box.outerHTML = updBlock();
}

function generalTab() {
  const s = getStore().settings;
  // 第一次打开「通用」：后台查一下有没有新版本，有就直接显示「立即更新」
  if (!updAuto && canUpdate()) {
    updAuto = true;
    void checkUpdate().then((i) => { if (i) { updInfo = i; updMsg = '有新版本'; paintUpd(); } }).catch(() => {});
  }
  return `<h1>通用</h1>
  ${updBlock()}
  <div class="opts">
    <label class="opt"><input type="checkbox" data-autostart="1" ${autostartOn ? 'checked' : ''}/><span class="sw"></span><span class="opt-t"><b>开机自动启动</b><small>开机后乐乐自己出来</small></span></label>
  </div>
  <div class="as-box"><div class="btns"><button data-asdiag="1" ${asBusy ? 'disabled' : ''}>${asBusy ? '检测中…' : '🔍 检测开机启动'}</button></div><div class="small" id="asStatus"></div></div>
  <h2>桌宠底栏</h2>
  <div class="btns">${(['show', 'hover', 'off'] as const).map((k) => `<button class="toggle-chip ${(s.petBar || 'show') === k ? 'on' : ''}" data-petbar="${k}">${{ show: '一直显示', hover: '鼠标停上去才显示', off: '关掉' }[k]}</button>`).join('')}</div>
  ${barOrderHtml(s.petBarBtns || BAR_DEFAULT)}
  <p class="small">「看不出是哪类时，归到」挪到了 <button class="link" data-nav="settings/rhy#cats">任务与节奏 → 待办分类</button>。</p>
  <h2>数据放在哪</h2>
  <p class="small mono" id="dataPath">读取中…</p>
  <div class="btns"><button data-act="trial">重新试玩一遍</button><button class="danger" data-act="quit">退出乐乐桌宠</button></div>`;
}

/* ───────── 事件 ───────── */

async function onClick(e: Event) {
  const t = e.target as HTMLElement;
  const ob = t.closest('[data-open],[data-nav],[data-nav-back]') as HTMLElement | null;
  if (ob) {
    const o = ob.dataset.open;
    if (o === '@timer') {
      const m = mons.find((x) => roleOf(getStore().settings.screens, x, () => 'none') === 'timer');
      if (m) return void openWindow('timer', { rect: { x: m.x, y: m.y, w: m.w, h: m.h } });
      note = '先把某块屏设成「计时屏」'; return render();
    }
    if (o) { rememberSec(ob.dataset.sec || ''); return nav(o, true); }
    if (ob.dataset.navBack) return nav(ob.dataset.navBack, true);
    if (ob.dataset.nav) return nav(ob.dataset.nav);
  }
  const vb = t.closest('[data-vitact]') as HTMLElement | null;
  if (vb && (await vitalsClick(vb))) return render();
  const awb = t.closest('[data-awact]') as HTMLElement | null;
  if (awb && (await appwatchClick(awb, render))) return;
  const agb = t.closest('[data-agset]') as HTMLElement | null;
  if (agb && (await agentClick(agb, render))) return;
  const wb = t.closest('[data-wallmode],[data-wall],[data-wallfit],[data-wallvfit]') as HTMLElement | null;
  if (wb && (await wallClick(wb, render))) return;
  const orbb = t.closest('[data-orbcolor],[data-orblook],[data-orbtheme],[data-orbvivid],[data-act=open-orb]') as HTMLElement | null;
  if (orbb && (await orbClick(orbb))) return render();
  const rb0 = t.closest('[data-skin]') as HTMLElement | null;
  if (rb0 && (await rhyClick(rb0))) return;
  const fxb = t.closest('[data-fxtry]') as HTMLElement | null;
  if (fxb && (await fxClick(fxb))) return;
  if (t.closest('[data-ndiag]')) {
    if (nDiagBusy) return;
    nDiagBusy = true; render();
    try { nDiagOut = diagText(await notifyDiag(), getStore().settings.notifyOn !== false); } catch (err) { nDiagOut = `检测本身出错：${String(err)}`; }
    nDiagBusy = false; return render();
  }
  if (t.closest('[data-ntest]')) {
    try { const who = await notifyTest(); nTestMsg = `已把「${who}」最近一条推给桌宠；桌宠没冒泡就是桌宠那边没接住（专注中只记不弹、名单过滤也会挡）。`; } catch (err) { nTestMsg = `没推成：${String(err)}`; }
    return render();
  }
  if (t.closest('[data-ncopy]')) {
    try { await navigator.clipboard.writeText(nDiagOut); nTestMsg = '检测结果已复制。'; } catch { nTestMsg = '复制没成功，可以直接选中上面的文字复制。'; }
    return render();
  }
  const na = (t.closest('[data-notifyapp]') as HTMLElement | null)?.dataset.notifyapp;
  if (na) {
    await mutate((d) => {
      const list = appList(d.settings);
      const i = list.findIndex((x) => x.toLowerCase() === na.toLowerCase());
      if (i >= 0) list.splice(i, 1); else list.push(na);
      d.settings.notifyApps = list.join(', ');
    });
    return;
  }
  if (t.dataset.delacc) {
    e.stopPropagation();
    const id = t.dataset.delacc;
    if (!confirm('删除这个上传的配饰？')) return;
    await mutate((d) => {
      d.settings.customAcc = (d.settings.customAcc || []).filter((c) => c.id !== id);
      for (const o of Object.values(d.settings.outfits)) for (const k of Object.keys(o || {}) as Slot[]) if (o && o[k] === id) delete o[k];
    });
    return render();
  }
  const b = t.closest('button') as HTMLButtonElement | null;
  if (!b) return;
  if (b.dataset.teach != null) {
    const row = b.closest('.frow') as HTMLElement;
    const q = (n: string) => (row.querySelector(`[name="${n}"]`) as HTMLInputElement | HTMLSelectElement).value;
    await teach(q('match'), q('kind') as FocusKind, q('label').trim() || q('match'));
    return render();
  }
  if (b.dataset.forget) {
    await forget(b.dataset.forget);
    return render();
  }
  if (b.dataset.shotnow) {
    shotMsg = '截图中…';
    render();
    try { shotMsg = (await readScreen()) || '没读出来（检查「语音和生图」里的 Key）'; } catch (err) { shotMsg = `失败：${String(err).slice(0, 60)}`; }
    return render();
  }
  if (b.dataset.act === 'test-tts' || b.dataset.act === 'ai-test') {
    const k = b.dataset.act === 'test-tts' ? 'tts' : (b.dataset.kind as 'asr' | 'image');
    await saveAiInputs();
    aiMsg[k] = { t: '已保存，正在测试…', ok: true };
    render();
    try {
      if (k === 'tts') {
        const r = await speak('你好，我是' + charOf(getStore().settings.character).name + '，今天也一起加油。', true);
        aiMsg[k] = r === 'ok' ? { t: '已保存，MiMo 朗读正常 ✓', ok: true } : r === 'system' ? { t: '已保存。没填 MiMo Key，用的是 Windows 自带朗读', ok: true } : { t: r, ok: false };
      } else {
        const r = await testAi(k);
        aiMsg[k] = { t: '已保存，' + r, ok: r.includes('✓') };
      }
    } catch (e) {
      aiMsg[k] = { t: '已保存，但测试没通过：' + String((e as Error)?.message || e), ok: false };
    }
    return render();
  }
  if (b.dataset.tab) {
    const r = resolveTab(b.dataset.tab);
    if (r) goTab(r[0], r[1]);
    return;
  }
  if (b.dataset.jump) {
    jumpTo(b.dataset.jump as Sec);
    return;
  }
  if (b.dataset.asdiag) {
    asBusy = true;
    render();
    try {
      try { autostartOn = await autostart(); asErr = ''; } catch (err) { asErr = `查开机启动出错：${String((err as Error)?.message || err)}`; }
      asDiag = await autostartDiag();
      asChecked = true;
    } finally { asBusy = false; }
    return render();
  }
  if (b.dataset.view) {
    await mutate((d) => {
      d.settings.view = b.dataset.view as 'desk' | 'stand' | 'kbd' | 'free';
    });
    return;
  }
  if (b.dataset.barbtn) {
    const id = b.dataset.barbtn;
    await mutate((d) => {
      const cur = d.settings.petBarBtns || [...BAR_DEFAULT];
      // 放上的按钮加到最后，不再按固定顺序插（她 2026-12-04 要能自己排顺序）
      d.settings.petBarBtns = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    });
    return render();
  }
  if (b.dataset.barmove) {
    const id = b.dataset.barmove;
    const dir = Number(b.dataset.d) || 0;
    await mutate((d) => {
      const cur = [...(d.settings.petBarBtns || BAR_DEFAULT)];
      const i = cur.indexOf(id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= cur.length) return;
      [cur[i], cur[j]] = [cur[j], cur[i]];
      d.settings.petBarBtns = cur;
    });
    return render();
  }
  if (b.dataset.petbar) {
    await mutate((d) => {
      d.settings.petBar = b.dataset.petbar as Settings['petBar'];
    });
    return render();
  }
  if (b.dataset.slot) {
    const id = b.dataset.for!;
    await mutate((d) => {
      d.settings.outfits[id] = { ...(d.settings.outfits[id] || {}), [b.dataset.slot as Slot]: b.dataset.opt };
    });
    return;
  }
  if (b.dataset.act === 'upd-check') {
    updMsg = '正在检查…';
    paintUpd();
    updInfo = await checkUpdate();
    updMsg = updInfo ? '有新版本' : '已经是最新版（或暂时连不上更新地址）';
    return paintUpd();
  }
  if (b.dataset.act === 'upd-go') {
    if (!updInfo) updInfo = await checkUpdate();
    if (!updInfo) { updMsg = '暂时连不上更新地址，过一会儿再试'; return paintUpd(); }
    updMsg = '';
    try {
      await installUpdate(updInfo); // 进度条由 upd-progress 事件刷新；失败时 updProgressHtml 显示原因和「重试」
    } catch {
      paintUpd();
    }
    return;
  }
  if (b.dataset.act === 'codex-scan') {
    await refreshCodex();
    codexMsg = `找到 ${codexList.length} 个 Codex 宠物`;
    return render();
  }
  if (b.dataset.char) {
    const id = b.dataset.char;
    lookChar = id;
    await mutate((d) => {
      d.settings.character = id;
    });
    emit('pet-say', { text: charOf(id).voice.hello, kind: 'say' });
    return;
  }
  if (b.dataset.role) {
    const key = b.dataset.mon!;
    const r = b.dataset.role as ScreenRole;
    await mutate((d) => {
      // 计时屏只能有一块
      if (r === 'timer') Object.keys(d.settings.screens).forEach((k) => d.settings.screens[k] === 'timer' && (d.settings.screens[k] = 'none'));
      // 同一块屏的旧记录（带旧坐标的 key）一起删掉，免得新旧打架
      Object.keys(d.settings.screens).forEach((k) => k !== key && monName(k) === monName(key) && delete d.settings.screens[k]);
      d.settings.screens[key] = r;
    });
    return;
  }
  if (b.dataset.openTimer) {
    const m = mons[Number(b.dataset.openTimer)];
    return openWindow('timer', { rect: { x: m.x, y: m.y, w: m.w, h: m.h } });
  }
  if (b.dataset.movePet) {
    const m = mons[Number(b.dataset.movePet)];
    return emit('move-pet', m.key);
  }
  if (b.dataset.copy) {
    const el = document.getElementById(b.dataset.copy) as HTMLTextAreaElement | HTMLElement;
    const text = 'value' in el ? (el as HTMLTextAreaElement).value : el.textContent || '';
    try {
      await navigator.clipboard.writeText(text);
      b.textContent = '已复制 ✓';
    } catch {
      if ('select' in el) (el as HTMLTextAreaElement).select();
      b.textContent = '请按 Ctrl+C 复制';
    }
    return;
  }
  switch (b.dataset.act) {
    case 'cfg-export': {
      b.textContent = '导出中…';
      backupMsg = await exportConfig(exportKeys);
      return render();
    }
    case 'fs-test': {
      b.textContent = '连接中…';
      // 先把输入框里现在的内容存下来再测（刚粘贴还没失焦时，存储可能还是旧的）
      const form: Record<string, string> = {};
      $$<HTMLInputElement>('[data-feishu]', root).forEach((i) => (form[i.dataset.feishu!] = i.value.replace(/\s+/g, '')));
      const d2 = await mutate((d) => {
        Object.assign(d.settings.feishu, form);
      });
      const r = await testFeishu(d2.settings.feishu);
      fsNote = (r.ok ? '✓ ' : '✗ ') + r.message;
      return render();
    }
    case 'fs-find': {
      b.textContent = '找表中…';
      const { fillMissingTables } = await import('../sync/feishu');
      try {
        const got = await fillMissingTables();
        fsNote = got ? `✓ 按表名找到：${got}` : '没有要补的表号（或飞书里没有对得上名字的表）';
      } catch (e) {
        fsNote = '✗ ' + String((e as Error).message || e);
      }
      return render();
    }
    case 'fs-sync': {
      b.textContent = '同步中…';
      fsNote = await syncFeishu(true);
      return render();
    }
    case 'gen': {
      const code = buildWriteSnippet(getStore());
      await mutate((d) => {
        d.lastSync.exported = new Date().toISOString();
      });
      note = '已生成，复制后去工作台 Console 粘贴';
      render();
      ($('#writeSnip', root) as HTMLTextAreaElement).value = code;
      return;
    }
    case 'import': {
      const v = ($('#importBox', root) as HTMLTextAreaElement).value;
      try {
        const r = await importFromWorkbench(v);
        note = `导入好了：星琼 ${r.jade}，新待办 ${r.todos} 条，新灵感 ${r.ideas} 条`;
      } catch (err) {
        note = `没导入：${(err as Error).message || '内容格式不对'}`;
      }
      return render();
    }
    case 'trial':
      await mutate((d) => {
        d.trial = { done: false, active: false, step: 0 };
      });
      return openWindow('guide');
    case 'quit':
      return invoke('quit_app');
  }
}

async function refreshCodex() {
  try {
    codexList = await scanCodexPets();
    codexList.forEach((p) => codexNames.set(p.id, p.name));
  } catch {
    codexList = [];
  }
}

async function onChange(e: Event) {
  const el = e.target as HTMLInputElement;
  if (rhyChange(e)) return;
  if (el.dataset?.agf && (await agentChange(el))) return;
  if ((el.dataset?.orb || el.dataset?.orbvoice !== undefined) && (await orbChange(el))) return render();
  if ((el.dataset?.wallfile !== undefined || el.dataset?.wallsel || el.dataset?.wallchk) && (await wallChange(el, render))) return;
  if ((el.dataset.fx || el.dataset.fxcat) && (await fxChange(el))) return render();
  if (el.id === 'accFiles' && el.files?.length) {
    const slot = ($<HTMLSelectElement>('#accSlot', root).value || 'hat') as Slot;
    accMsg = await importAccFiles(el.files, slot);
    return render();
  }
  if (el.id === 'cfgWithKeys') {
    exportKeys = el.checked;
    return render();
  }
  if (el.id === 'cfgFile' && el.files?.length) {
    if (!confirm('导入会用文件里的配置和数据替换这台电脑上现在的（文件里带了 App Secret / Key 就用文件的，没带就保留本机的）。继续吗？')) return;
    backupMsg = await importConfig(el.files[0]);
    return render();
  }
  if (el.id === 'codexDir' && el.files?.length) {
    try {
      const p = await importFromFiles(el.files);
      await refreshCodex();
      codexMsg = `导入好了：${p.name}`;
      await mutate((d) => {
        d.settings.character = `codex:${p.id}`;
      });
    } catch (err) {
      codexMsg = (err as Error).message;
    }
    return render();
  }
  if (el.dataset.ai) {
    const [grp, key] = el.dataset.ai.split('.');
    const val: unknown = el.type === 'checkbox' ? el.checked : el.value.trim();
    await mutate((d) => {
      const ai = { ...(d.settings.ai || {}) } as Record<string, Record<string, unknown>>;
      ai[grp] = { ...(ai[grp] || {}), [key]: val };
      d.settings.ai = ai;
    });
    return;
  }
  if (el.dataset.clock) {
    const id = el.dataset.clock;
    await mutate((d) => {
      d.settings.clockStyle = { ...(d.settings.clockStyle || {}), [id]: el.value };
    });
    return;
  }
  if (el.dataset.acc) {
    const id = el.dataset.for as CharId;
    const acc = el.dataset.acc;
    await mutate((d) => {
      const list = new Set(d.settings.accessories[id] || []);
      if (el.checked) list.add(acc);
      else list.delete(acc);
      d.settings.accessories[id] = [...list];
    });
    return;
  }
  if (el.dataset.lefty) {
    await mutate((d) => {
      const set = new Set(d.settings.lefty || []);
      if (el.checked) set.add(d.settings.character); else set.delete(d.settings.character);
      d.settings.lefty = [...set];
    });
    return;
  }
  if (el.dataset.autostart) {
    const want = el.checked;
    asErr = '';
    try {
      autostartOn = await autostart(want);
      if (want && !autostartOn) asErr = '登记完了，但系统里查回来还是没开（可能被 Windows 启动项禁用了，点「检测」看看）';
    } catch (err) {
      asErr = `${want ? '打开' : '关掉'}开机启动出错：${String((err as Error)?.message || err)}`;
      try { autostartOn = await autostart(); } catch { autostartOn = false; }
    }
    // 记下她想要的：每次启动桌宠会按这个重新登记一次（路径过期也能自己修好）
    await mutate((d) => { d.settings.autostart = want; });
    asDiag = await autostartDiag();
    return render();
  }
  if (el.dataset.feishu) {
    const k = el.dataset.feishu as keyof Settings['feishu'];
    await mutate((d) => {
      d.settings.feishu[k] = el.value.replace(/\s+/g, '');
    });
    return render();
  }
  if (el.dataset.petsize) {
    const v = Math.min(1.5, Math.max(0.5, Number(el.value)));
    await mutate((d) => {
      d.settings.petSizes = { ...(d.settings.petSizes || {}), [sizeKey(d)]: v };
    });
    return render();
  }
  if (el.dataset.mon === 'cam' && el instanceof HTMLInputElement) {
    if (el.checked) {
      camMsg = '正在试一下摄像头（灯会亮一下就灭）…';
      render();
      const why = await camTry();
      camMsg = why ? '' : '好了：之后每次番茄专注时才会打开摄像头。';
      if (why) await camDisable(why);
      else await mutate((d) => { const x = d.settings as unknown as { monitor?: Record<string, unknown> }; x.monitor = { ...(x.monitor || {}), cam: true, camWhy: '' }; });
    } else {
      camMsg = '';
      await mutate((d) => { const x = d.settings as unknown as { monitor?: Record<string, unknown> }; x.monitor = { ...(x.monitor || {}), cam: false, camWhy: '' }; });
    }
    return render();
  }
  if (el.dataset.mon) {
    const k = el.dataset.mon;
    await mutate((d) => {
      const x = d.settings as unknown as { monitor?: Record<string, unknown> };
      x.monitor = { ...(x.monitor || {}), [k]: el.type === 'checkbox' ? el.checked : el.value };
    });
    return render();
  }
  if (el.dataset.chatq && (await chatqChange(el))) return render();
  if (el.dataset.vit && (await vitalsChange(el))) return render();
  if (el.dataset.aw && (await appwatchChange(el))) return render();
  if (el.dataset.set) {
    const k = el.dataset.set as keyof Settings;
    const val = el.type === 'checkbox' ? el.checked : el.dataset.num ? Number(el.value) : el.value;
    await mutate((d) => {
      (d.settings as unknown as Record<string, unknown>)[k] = val;
    });
  }
}

async function fillDataPath() {
  const p = await invoke<string>('data_path');
  const el = $('#dataPath', root);
  if (el) el.textContent = p;
}

export function settingsReady() {
  if (tab === 'general') fillDataPath();
  void $$;
}


function sizeKey(d: StoreData) {
  return `${d.petPos?.monitor || 'default'}|${d.settings.character}`;
}
function curSize(d: StoreData) {
  return d.settings.petSizes?.[sizeKey(d)] ?? d.settings.petSizeDefault ?? 0.8;
}
