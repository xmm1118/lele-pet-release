/**
 * 乐乐面板（2026-12-08）：原「设置」窗口和「我的节奏」窗口合成一个窗口（窗口 label 仍是 settings，不改 Rust 的窗口种类）。
 * 左栏常驻：☀️ 今天 · 🕒 时间轴 · ✅ 任务 · 📒 记录 · 🌙 复盘 · 🧰 工具箱 · ⚙ 设置（当前那组展开小项）。
 * 路由：'home' | 'timeline' | 'tasks' | 'records' | 'review[/week|month|quarter]' | 'tools/flows|free|tips' | 'settings[/look|play|pomo|rhy|general][#小节]'。
 *  - 页内切换，不再 location.replace 整页重载；换到另一种页（设置 ↔ 其它）时先 unmount 卸掉事件、定时器、订阅。
 *  - 记住上次在哪页（lele.panel.last），不带页打开就回到那里；入口指定了页（🕒 时间轴、托盘「屏幕设置」…）就去那页。
 *  - 从功能页去设置、从设置「打开 ›」去功能页：顶部一条「‹ 回到 XX」，只记一步；点左栏换页就清掉。
 *  - 窗口标题跟着页变：「乐乐面板 · 时间轴」。
 *  - 老入口：open-tab / ?tab= 的旧名字（rhythm、rhythm-today、rhythm-week…、look、screens、pomo…、last）全部映射到新页。
 */
import { currentWindow, listen, QS } from '../platform';
import { getStore, subscribe } from '../store';
import { esc } from '../util';
import { charOf, spriteUrl } from '../chars';
import { cfgOf } from '../rhythm/base';
import type { RTab } from '../rhythm/hooks';
import { mountRhythm } from './rhythm';
import { fromSec, lastTab, mountSettings, resolveTab, SECS, TABS as SET_TABS, type Tab as SetTab } from './settings';

type Page = 'home' | 'timeline' | 'tasks' | 'records' | 'review' | 'tools' | 'settings';
const NAV: Array<[Page, string, string, Array<[string, string]>?]> = [
  ['home', '☀️', '今天'],
  ['timeline', '🕒', '时间轴'],
  ['tasks', '✅', '任务'],
  ['records', '📒', '记录'],
  ['review', '🌙', '复盘', [['', '概览'], ['week', '周复盘'], ['month', '生命之花 · 月复盘'], ['quarter', '季度目标']]],
  ['tools', '🧰', '工具箱', [['flows', '流程'], ['free', '空闲时间'], ['tips', '锦囊 · 改进实验']]],
  ['settings', '⚙', '设置', SET_TABS.map(([k, n]) => [k, n])],
];
const PAGES = NAV.map((x) => x[0]);
const LAST = 'lele.panel.last';

/** 面板路由 → 我的节奏那套页 */
const RTAB: Record<string, RTab> = {
  home: 'rhythm-home', timeline: 'rhythm-today', tasks: 'rhythm-tasks', records: 'rhythm-records',
  review: 'rhythm-review', 'review/week': 'rhythm-week', 'review/month': 'rhythm-month', 'review/quarter': 'rhythm-quarter',
  tools: 'rhythm-flows', 'tools/flows': 'rhythm-flows', 'tools/free': 'rhythm-free', 'tools/tips': 'rhythm-tips',
};
/** 旧名字 → 新路由（open-tab、?tab=、提醒卡「去填」用的 rhythm-week 之类） */
const LEGACY: Record<string, string> = {
  rhythm: 'home', 'rhythm-home': 'home', today: 'home', 'rhythm-today': 'timeline', 'rhythm-tasks': 'tasks', pending: 'tasks', 待安排: 'tasks',
  'rhythm-records': 'records', 'rhythm-mood': 'records', mood: 'records', 'rhythm-review': 'review',
  'rhythm-week': 'review/week', 'rhythm-month': 'review/month', 'rhythm-quarter': 'review/quarter',
  'rhythm-flows': 'tools/flows', 'rhythm-free': 'tools/free', 'rhythm-tips': 'tools/tips', 'rhythm-set': 'settings/rhy#remind',
};

function lastRoute(): string {
  try { return localStorage.getItem(LAST) || 'home'; } catch { return 'home'; }
}
/** 任何名字 → 规范路由；认不出返回 null */
export function toRoute(t: string | null | undefined): string | null {
  if (!t) return null;
  t = decodeURIComponent(t).trim();
  if (t === 'last' || t === 'panel') return lastRoute();
  if (LEGACY[t]) return LEGACY[t];
  const [path, sec] = t.split('#');
  const [pg, sub] = path.split('/');
  if (PAGES.includes(pg as Page)) {
    if (pg === 'settings') { const r = resolveTab(sub || sec || ''); return r ? `settings/${r[0]}${r[1] ? '#' + r[1] : sec ? '#' + sec : ''}` : `settings/${lastTab() || 'look'}`; }
    if (pg === 'review' && sub && !['week', 'month', 'quarter'].includes(sub)) return 'review';
    if (pg === 'tools') return `tools/${['flows', 'free', 'tips'].includes(sub) ? sub : 'flows'}`;
    return sub ? `${pg}/${sub}` : pg;
  }
  // 设置的旧 tab / 小节名：look、screens、pomo、sync…
  const r = resolveTab(t);
  if (r) return `settings/${r[0]}${r[1] ? '#' + r[1] : ''}`;
  return null;
}

function labelOf(route: string): string {
  const [path, sec] = route.split('#');
  const [pg, sub] = path.split('/');
  const n = NAV.find((x) => x[0] === pg);
  if (!n) return '乐乐面板';
  if (pg === 'settings') {
    const g = SET_TABS.find((x) => x[0] === sub)?.[1];
    const sn = sec ? SECS[(sub || 'look') as SetTab]?.find((x) => x[0] === sec)?.[1] : '';
    return ['设置', g, sn && sn !== g ? sn : ''].filter(Boolean).join(' · ');
  }
  const sn = n[3]?.find((x) => x[0] === (sub || ''))?.[1];
  return sn && sub ? sn : n[2];
}

let root: HTMLElement;
let route = '';
let back: { route: string; label: string } | null = null;
let kind: '' | 'settings' | 'rhythm' = '';
type Ctl = { go: (x: string) => void; unmount: () => void };
let ctl: Ctl | null = null;
let seq = 0;

export async function mountPanel(el: HTMLElement) {
  root = el;
  root.innerHTML = `<div class="settings panel-win"><nav class="set-nav" id="pvNav"></nav><div class="pv-main"><div class="pv-back" id="pvBack" hidden></div><section class="set-body" id="pvBody"></section></div></div>`;
  root.querySelector('#pvNav')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button[data-pv]') as HTMLElement | null;
    if (b) void go(b.dataset.pv!);
  });
  root.querySelector('#pvBack')!.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('button') && back) { const r = back.route; back = null; void go(r); }
  });
  await listen<string>('open-tab', (t) => { const r = toRoute(t); if (r) void go(r); });
  subscribe(() => paintNav());
  await go(toRoute(QS.get('tab')) || lastRoute());
}

/** 换页。withBack：顶部留一条「‹ 回到 现在这页」 */
export async function go(r: string, withBack = false) {
  const to = toRoute(r) || 'home';
  const from = route;
  if (withBack && from) {
    const fr = from.startsWith('settings/') && fromSec ? `${from.split('#')[0]}#${fromSec}` : from;
    back = to.split('#')[0] === from.split('#')[0] ? back : { route: fr, label: labelOf(fr) };
  } else back = null;
  route = to;
  try { localStorage.setItem(LAST, to.startsWith('settings') ? `settings/${to.split('/')[1]?.split('#')[0] || ''}` : to); } catch { /* 无所谓 */ }
  const [path, sec] = to.split('#');
  const [pg, sub] = path.split('/');
  const want = pg === 'settings' ? 'settings' : 'rhythm';
  const my = ++seq;
  if (want !== kind || !ctl) {
    ctl?.unmount();
    ctl = null;
    kind = want;
    // 换一个新的内容区：上一种页挂的事件跟着旧节点一起扔掉
    const old = root.querySelector('#pvBody')!;
    const body = document.createElement('section');
    body.className = 'set-body';
    body.id = 'pvBody';
    old.replaceWith(body);
    paintNav();
    if (want === 'settings') {
      const c = await mountSettings(body, sec || sub || null, (x, b) => void go(x, b));
      if (my !== seq) { c.unmount(); return; }
      ctl = c as unknown as Ctl;
    } else {
      ctl = mountRhythm(body, RTAB[path] || RTAB[pg] || 'rhythm-home', (x, b) => void go(x, b)) as unknown as Ctl;
    }
  } else if (want === 'settings') {
    ctl.go(sec || sub || '');
  } else {
    ctl.go(RTAB[path] || RTAB[pg] || 'rhythm-home');
  }
  paintNav();
  paintBack();
  const title = `乐乐面板 · ${labelOf(to)}`;
  document.title = title;
  try { await currentWindow()?.setTitle(title); } catch { /* 没有改标题的权限：任务栏上还是旧标题 */ }
}

function paintBack() {
  const el = root.querySelector('#pvBack') as HTMLElement;
  el.hidden = !back;
  el.innerHTML = back ? `<button class="pv-back-btn">‹ 回到 ${esc(back.label)}</button>` : '';
}

function paintNav() {
  if (!root) return;
  const c = charOf(getStore().settings.character);
  document.documentElement.style.setProperty('--accent', c.color);
  // 面板皮肤只管功能页，设置页保持原样
  const sk = kind === 'rhythm' ? cfgOf().skin : '';
  if (sk) document.documentElement.dataset.rskin = sk; else delete document.documentElement.dataset.rskin;
  root.querySelector('.panel-win')?.classList.toggle('rb-win', kind === 'rhythm');
  const [path] = route.split('#');
  const [pg, sub] = path.split('/');
  const html = `<div class="set-brand"><div class="ava ${c.pixel ? 'pixel' : ''}" style="background-image:url(${spriteUrl(c.sprites.idle)})"></div><b>乐乐面板</b></div>
    ${NAV.map(([k, ico, n, subs]) => `${k === 'settings' ? '<div class="pv-sep"></div>' : ''}<button class="${k === pg ? 'on' : ''}" data-pv="${k}${k === 'tools' ? '/flows' : k === 'settings' ? '/' + (lastTab() || 'look') : ''}">${ico} ${n}</button>${k === pg && subs && subs.length > 1 ? `<div class="set-subnav">${subs.map(([id, sn]) => `<button class="${(sub || '') === id || (k === 'settings' && !sub && id === 'look') ? 'on' : ''}" data-pv="${k}${id ? '/' + id : ''}">${sn}</button>`).join('')}</div>` : ''}`).join('')}`;
  const nav = root.querySelector('#pvNav') as HTMLElement;
  if (nav.dataset.h !== html) { nav.innerHTML = html; nav.dataset.h = html; }
}
