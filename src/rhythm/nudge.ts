/**
 * 桌宠窗口这边的节奏挂接（她 2026-12-03）：
 *  - 主动问「要不要专注今天的工作？」：接在专注监测（monitor.ts）每 5 秒那一下后面。
 *    触发：连续分心超过 N 分钟（默认 10）；开机或离开回来 20 分钟还没进入工作状态；早上开工 30 分钟还没开始番茄。
 *    节流：同一种触发至少隔 30 分钟、任意两次至少隔 15 分钟；「今天先不」当天不再问；番茄中 / 全屏放映 / 别的气泡在时不打扰；
 *    和番茄里刷视频的那句提醒共用 lastNudge，5 分钟内只弹一种。
 *  - 开工小结里提醒挑一件、收工小结改成三句日复盘：提醒前先查飞书（手机上做过就不催）。
 *  - 右键菜单「🧱 开个头」，番茄中变「🧱 卡住了」：都转到对话窗。
 */
import './rhythm.css';
import { getStore, isoDay, now, nowMs, todayStats } from '../store';
import { monCfg, onMonitorTick, lastNudgeAt, markNudge, type MonTick } from '../monitor';
import { listen } from '../platform';
import { esc } from '../util';
import { dayOf, local, setLocal } from './fs';
import { candidates, pickedToday, topToday } from './pick';
import { dayDone, todayFacts } from './daily';
import { gateBusy, gateOpen } from './gate';
import { zoneTick } from './focuszone';

export interface PetHost {
  say(text: string, ms?: number): void;
  render(): void;
  /** 现在能冒气泡吗（没有提醒/小结/菜单、没缩成胶囊、没在拖） */
  canShow(): boolean;
  /** 交给对话窗处理一句话（打开对话窗） */
  toChat(text: string): Promise<void>;
  /** 开一个专注番茄，标好这件事 */
  focus(task: string): Promise<void>;
}

export interface PushCfg { on: boolean; min: number }
export function pushCfg(): PushCfg {
  const m = monCfg() as unknown as { push?: boolean | string; pushMin?: number | string };
  const min = Number(m.pushMin);
  return { on: m.push !== false && m.push !== 'false', min: Number.isFinite(min) && min >= 1 ? Math.min(120, min) : 10 };
}

let host: PetHost | null = null;
let card: { text: string; task: string; until: number } | null = null;
let fullscreen = false;
let distractSince = 0;
let arriveAt = 0;
let arriveAsked = false;
let workMs = 0;
let lastT = 0;
let away = true;
let firstDay = '';
let firstSeen = 0;
let pomoSeenDay = '';
let lastPushAny = 0;
const SLIDE = /幻灯片放映|slide ?show|presenter view|演示者视图|放映/i;
const MIN = 60_000;

export function initRhythmPet(h: PetHost) {
  host = h;
  void listen<boolean>('autohide', (v) => { fullscreen = !!v; if (fullscreen) card = null; });
  onMonitorTick(onTick);
  gateBusy('focus-push', () => !!card && nowMs() <= card.until);
}

function onTick(x: MonTick) {
  // 专注时段（番茄 / 睡觉 / 自定时段里刷太久）：同手机 LeleFocus，默认关
  if (host && zoneTick(x, (s) => host!.say(s, 9000), () => host!.canShow())) return;
  const t = x.t;
  const dt = lastT ? Math.min(15_000, t - lastT) : 0;
  lastT = t;
  const today = dayOf(t);
  if (firstDay !== today && x.kind !== 'away') { firstDay = today; firstSeen = t; }
  const p = getStore().pomo;
  if (p.phase !== 'idle') { pomoSeenDay = today; distractSince = 0; card = null; return; }
  if (x.kind === 'away') { away = true; distractSince = 0; return; }
  if (away) { away = false; arriveAt = t; arriveAsked = false; workMs = 0; }
  if (x.kind === 'work' || x.kind === 'agent') workMs += dt;
  distractSince = x.kind === 'distract' ? distractSince || t : 0;
  if (card && t > card.until) { card = null; host?.render(); }

  const cfg = pushCfg();
  if (!cfg.on || !host || card) return;
  const L = local();
  if (L.pushOff === today) return;
  const h = new Date(t).getHours();
  if (h < 7 || h >= (getStore().settings.offHour ?? 22)) return;
  if (fullscreen || SLIDE.test(x.title)) return;
  if (!host.canShow()) return;
  const at = L.pushAt || {};
  const ok = (k: string) => t - (at[k] || 0) >= 30 * MIN;
  const working = x.kind === 'work' || x.kind === 'agent';

  let why = '';
  let text = '';
  if (L.snooze && t >= L.snooze) {
    // 「再玩 10 分钟」到点：已经回去工作了就不问
    if (working) { void setLocal((r) => { delete r.snooze; }); return; }
    if (!gateOpen('focus-push')) return; // 别的提醒刚弹过/还挂着：等下一轮
    why = 'snooze';
    text = '10 分钟到啦～';
  } else {
    if (!gateOpen('focus-push') || t - lastNudgeAt() < 5 * MIN || t - lastPushAny < 15 * MIN) return;
    if (L.snooze) return;
    if (distractSince && t - distractSince >= cfg.min * MIN && ok('distract')) {
      why = 'distract';
      text = `${x.label}看了 ${Math.round((t - distractSince) / MIN)} 分钟啦。`;
    } else if (firstSeen && t - firstSeen >= 30 * MIN && t - firstSeen < 3 * 60 * MIN && pomoSeenDay !== today && todayStats(structuredClone(getStore())).rounds === 0 && workMs < 10 * MIN && (at.morning || 0) < firstSeen) {
      why = 'morning';
      text = '开工半小时了，还没开始哦。';
    } else if (arriveAt && !arriveAsked && t - arriveAt >= 20 * MIN && workMs < 5 * MIN && ok('arrive')) {
      why = 'arrive';
      text = arriveAt === firstSeen ? '开机 20 分钟了，还没进入状态？' : '回来 20 分钟了，还没进入状态？';
      arriveAsked = true;
    }
  }
  if (!why) return;
  void ask(why, text);
}

async function ask(why: string, lead: string) {
  const t = nowMs();
  lastPushAny = t;
  markNudge();
  await setLocal((r) => { r.pushAt = { ...(r.pushAt || {}), [why === 'snooze' ? 'distract' : why]: t }; if (why === 'snooze') delete r.snooze; });
  // 手机上挑过的那件也算（先看飞书）
  const p = await pickedToday().catch(() => null);
  const task = p?.what || topToday();
  card = { text: `${lead}要不要专注今天的工作？${task ? `\n最重要的一件：${task}` : ''}`, task, until: nowMs() + 3 * MIN };
  host?.render();
}

/** 气泡里的那张卡（没有返回 ''） */
export function petCardHtml(): string {
  if (!card || nowMs() > card.until) return '';
  return `<div class="b-text">🎯 ${esc(card.text).replace(/\n/g, '<br/>')}</div><div class="b-btns rh-pbtns"><button data-act="rh-p-go" class="primary">开始专注</button><button data-act="rh-p-start">开个头</button><button data-act="rh-p-snooze">再玩 10 分钟</button><button data-act="rh-p-off">今天先不</button></div>`;
}

/** 右键菜单里的按钮 */
export function rhMenuBtn(): string {
  return getStore().pomo.phase === 'focus' ? '<button data-act="rh-m-stuck" class="m-2">🧱 卡住了</button>' : '<button data-act="rh-m-start" class="m-2">🧱 开个头</button>';
}

/** 桌宠窗口里 rh- 开头的按钮；处理了返回 true */
export async function onPetAct(act: string | undefined, b?: HTMLElement): Promise<boolean> {
  if (!act || !act.startsWith('rh-') || !host) return false;
  const task = card?.task || '';
  if (act.startsWith('rh-p-')) card = null;
  if (act === 'rh-p-go') { await host.focus(task); }
  if (act === 'rh-p-start') await host.toChat(`开个头：${task}`);
  if (act === 'rh-p-snooze') { await setLocal((r) => { r.snooze = nowMs() + 10 * MIN; }); host.say('好，10 分钟后我再来问～', 2500); }
  if (act === 'rh-p-off') { await setLocal((r) => { r.pushOff = dayOf(); delete r.snooze; }); host.say('好，今天不催你了', 2500); }
  if (act === 'rh-m-start') await host.toChat(`开个头：${topToday()}`);
  if (act === 'rh-m-stuck') await host.toChat('卡住了');
  if (act === 'rh-start') await host.toChat(`开个头：${b?.dataset.title || ''}`);
  if (act === 'rh-pick') await host.toChat('挑一件');
  if (act === 'rh-review') await host.toChat('复盘今天');
  host.render();
  return true;
}

/** 开工小结后面接一句：今天挑了没（手机挑过就不催）。pick=true 时小结里出「挑一件」按钮 */
const within = <T,>(p: Promise<T>, ms: number, fb: T) => Promise.race([p.catch(() => fb), new Promise<T>((r) => setTimeout(() => r(fb), ms))]);

export function morningHint(): Promise<{ text: string; pick: boolean }> {
  return within(morningHint0(), 8000, { text: '', pick: false });
}
async function morningHint0(): Promise<{ text: string; pick: boolean }> {
  const p = await pickedToday().catch(() => null);
  if (p) return { text: `今天挑的一件：${p.what}。`, pick: false };
  const c = await candidates().catch(() => []);
  if (!c.length) return { text: '', pick: false };
  return { text: `今天最重要的一件还没挑，比如「${c[0].what || c[0].proj.name}」？`, pick: true };
}

/** 收工小结改成三句日复盘：今天已经写过（手机或飞书里）就不催 */
export async function eveningBrief(): Promise<{ text: string; review: boolean }> {
  const f = todayFacts();
  const done = await within(dayDone(), 8000, false);
  const base = `收工啦：今天完成 ${f.done.length} 件，番茄 ${f.rounds} 轮（专注 ${f.focusMin} 分钟）${f.left.length ? `，还剩 ${f.left.length} 件` : ''}。`;
  return done ? { text: `${base}今天的复盘已经写好了，早点休息～`, review: false } : { text: `${base}用三句话复盘一下今天？`, review: true };
}

export const _dbg = { get card() { return card; }, force: (why: string) => ask(why, '（测试）'), day: () => isoDay(now()) };
