/**
 * 打开软件就开工 —— 桌宠窗口挂接（2026-12-15）。规则在 ./model.ts。
 * 每 5 秒拿前台进程名（monitor.ts onFgTick：专注监测关着也能用，总开关关着时不读）。
 * 触发后按软件的反应：先问一句（气泡卡：开始番茄 / 这次不用）/ 直接开番茄 / 只进陪伴（桌前陪你干活，离开软件回原来的样子）。
 * 离开软件：卡收起；勾了「离开后暂停」时，这里自动开的番茄离开满 N 分钟就暂停，回来说一句。
 */
import { getStore, mutate, nowMs } from '../store';
import { onFgTick } from '../monitor';
import { pausePomo } from '../actions';
import { esc } from '../util';
import { gateBusy, gateMark, gateOpen } from '../rhythm/gate';
import { askText, awCfgOf, freshAw, matchApp, REACT_NAME, step, type AwApp, type AwCfg, type AwState } from './model';

export interface AwHost {
  say(text: string, ms?: number): void;
  render(): void;
  canShow(): boolean;
  /** 直接开一轮番茄（task = 这轮做什么） */
  startPomo(task: string): Promise<void>;
  /** 进 / 出陪伴（桌前陪你干活） */
  company(on: boolean): void;
}

export const awCfg = (): AwCfg => awCfgOf(getStore().settings.appwatch);

let host: AwHost | null = null;
let st: AwState = freshAw();
let card: { app: AwApp; text: string; until: number } | null = null;
/** 这里自动开的番茄（轮次开始时间）；暂停过的话记下来，回来时提醒 */
let autoPomo: { startedAt: number; app: string; paused: boolean } | null = null;
let companyOn = '';
let lastProc = '';

function onTick(x: { t: number; app: string; idle: number }) {
  const c = awCfg();
  lastProc = x.app;
  const p = getStore().pomo;
  const r = step(st, { t: x.t, proc: x.app, idle: x.idle, pomoBusy: p.phase !== 'idle' }, c);
  st = r.s;
  const hit = x.idle > 180 ? null : matchApp(x.app, c.apps);
  // 回到触发过的软件：之前暂停的番茄提醒一句
  if (hit && autoPomo && autoPomo.paused && hit.id === autoPomo.app && p.phase === 'focus' && p.paused) {
    autoPomo.paused = false;
    host?.say(`回来啦～番茄还暂停着，点角标继续`, 5000);
  }
  if (!r.act) return;
  if (r.act.type === 'fire') return void fire(r.act.app, c);
  // 离开
  if (card && card.app.id === r.act.app) { card = null; host?.render(); }
  if (companyOn === r.act.app) { companyOn = ''; host?.company(false); }
  if (c.pauseLeave && autoPomo && autoPomo.app === r.act.app && !autoPomo.paused && r.act.ms >= c.leaveMin * 60_000) {
    const q = getStore().pomo;
    if (q.phase === 'focus' && !q.paused && q.startedAt === autoPomo.startedAt) {
      autoPomo.paused = true;
      void pausePomo(true);
      host?.say(`离开 ${nameOf(r.act.app, c)} ${c.leaveMin} 分钟了，番茄先帮你暂停`, 6000);
    }
  }
}

const nameOf = (id: string, c: AwCfg) => c.apps.find((a) => a.id === id)?.name || id;

async function fire(app: AwApp, c: AwCfg) {
  if (!host) return;
  if (app.react === 'company') {
    companyOn = app.id;
    host.company(true);
    host.say(`在用 ${app.name} 呀，我陪你～`, 3500);
    return;
  }
  if (app.react === 'pomo') {
    await host.startPomo(`用 ${app.name}`);
    const q = getStore().pomo;
    if (q.phase === 'focus') autoPomo = { startedAt: q.startedAt, app: app.id, paused: false };
    host.say(`在用 ${app.name}，番茄开始啦 🍅`, 4000);
    return;
  }
  // 先问一句：别的提醒挂着就等下一轮（把 fired 撤回，过 5 秒再试）
  if (!host.canShow() || !gateOpen('appwatch')) { st = { ...st, fired: false }; return; }
  gateMark();
  card = { app, text: askText(app.name, c.min), until: nowMs() + 3 * 60_000 };
  host.render();
}

/** 气泡里的卡（没有返回 ''） */
export function awCardHtml(): string {
  if (!card) return '';
  if (nowMs() > card.until) { card = null; return ''; }
  return `<div class="b-text">🎨 ${esc(card.text)}</div><div class="b-btns"><button data-act="aw-go" class="primary">开始番茄</button><button data-act="aw-company">陪我就好</button><button data-act="aw-no">这次不用</button></div>`;
}

/** 桌宠窗口里 aw- 开头的按钮；处理了返回 true */
export async function onAwAct(act: string | undefined): Promise<boolean> {
  if (!act || !act.startsWith('aw-') || !host) return false;
  const app = card?.app;
  card = null;
  if (!app) { host.render(); return true; }
  if (act === 'aw-go') {
    await host.startPomo(`用 ${app.name}`);
    const q = getStore().pomo;
    if (q.phase === 'focus') autoPomo = { startedAt: q.startedAt, app: app.id, paused: false };
  }
  if (act === 'aw-company') { companyOn = app.id; host.company(true); host.say('好，我在旁边陪你', 2500); }
  if (act === 'aw-no') { st.quietUntil[app.id] = nowMs() + awCfg().quiet * 60_000; host.say(`好，${awCfg().quiet} 分钟内不问 ${app.name} 了`, 2500); }
  host.render();
  return true;
}

export function installAppWatch(h: AwHost) {
  host = h;
  onFgTick((x) => onTick(x), () => awCfg().on);
  gateBusy('appwatch', () => !!card && nowMs() <= card.until);
  // 自检：喂假的前台进程（不用真开 Photoshop）
  (window as unknown as { __appwatch: unknown }).__appwatch = {
    state: () => ({ cfg: awCfg(), st, card: card ? card.text : '', autoPomo, companyOn, lastProc }),
    feed: (proc: string, t: number, idle = 0) => { onTick({ t, app: proc, idle }); return { st, card: card ? card.text : '', html: awCardHtml() }; },
    reset: () => { st = freshAw(); card = null; autoPomo = null; if (companyOn) { companyOn = ''; host?.company(false); } host?.render(); },
    act: (a: string) => onAwAct(a),
    reacts: REACT_NAME,
  };
}

/** 设置页「列出正在开的软件」后加进列表 */
export async function addApps(list: { app: string; name?: string }[]) {
  await mutate((d) => {
    const c = awCfgOf(d.settings.appwatch);
    for (const x of list) {
      const exists = c.apps.find((a) => a.match.toLowerCase().split(/[,，]/).map((s) => s.trim()).includes(x.app.toLowerCase()));
      if (exists) { exists.on = true; continue; }
      c.apps.push({ id: `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name: x.name || x.app.replace(/\.exe$/i, ''), match: x.app, on: true, react: 'ask' });
    }
    d.settings.appwatch = { ...(d.settings.appwatch || {}), apps: c.apps };
  });
}
