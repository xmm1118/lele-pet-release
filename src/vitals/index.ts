/**
 * 状态机四数值的桌宠窗口挂接（2026-12-15）。规则和纯函数在 ./model.ts。
 * 每分钟结算一次：时间流逝 + 这期间新记的饭（d.meals）、喝水（d.habitLogs 里的「喝水」）、完成的番茄（今天的轮数）、
 * 聊天模式回答（d.chatLog）；单击摸摸由 pet.ts 调 vitalsPet()。低了冒泡（走节奏提醒那道闸，不和别的提醒叠）。
 * 总开关关着时什么都不做（数值冻住），和以前完全一样。
 */
import { getStore, isoDay, mutate, nowMs, todayStats } from '../store';
import { onFgTick } from '../monitor';
import { gateBusy, gateMark, gateOpen } from '../rhythm/gate';
import { applyEvent, decay, freshState, idleBias, level, nagKey, nagText, summaryLine, vcfgOf, VKEYS, type VCfg, type VEvent, type VState } from './model';

export interface VitalsHost {
  say(text: string, ms?: number): void;
  canShow(): boolean;
  charName(): string;
}

let host: VitalsHost | null = null;
let idleSec = 0;
let nagUntil = 0;

export const vitalsCfg = (): VCfg => vcfgOf(getStore().settings.vitals);
/** 当前值（没存过就是初始值；不结算时间） */
export const vitalsNow = (): VState => getStore().vitals || freshState(nowMs());

/** 这期间新发生的事（只看记录，不改记录） */
export function pendingEvents(d: ReturnType<typeof getStore>, s: VState): { evs: VEvent[]; mealAt: number; waterAt: number; roundKey: string; chatAt: number } {
  const evs: VEvent[] = [];
  let mealAt = s.mealAt;
  for (const m of d.meals || []) {
    const t = m.createdAt || m.at || 0;
    if (t > s.mealAt && !m.deleted) { evs.push(m.mealType === '零食' ? 'snack' : 'meal'); mealAt = Math.max(mealAt, t); }
  }
  let waterAt = s.waterAt;
  for (const h of ((d as unknown as { habitLogs?: { name: string; id?: string; date: number }[] }).habitLogs || [])) {
    const t = Number(String(h.id || '').replace(/^hb_/, '')) || h.date || 0;
    if (h.name === '喝水' && t > s.waterAt) { evs.push('water'); waterAt = Math.max(waterAt, t); }
  }
  // 番茄：按「今天:轮数」比，换天了从 0 算
  const day = isoDay();
  const rounds = (d.stats?.[day]?.rounds) || 0;
  const [pd, pr] = (s.roundKey || '').split(':');
  const before = pd === day ? Number(pr) || 0 : 0;
  if (s.roundKey && rounds > before) for (let i = before; i < Math.min(rounds, before + 4); i++) evs.push('pomo');
  const roundKey = `${day}:${rounds}`;
  const sx = s;
  let chatAt = sx.chatAt || s.at;
  for (const c of d.chatLog || []) if (c.who === 'me' && c.ts > (sx.chatAt || s.at)) { evs.push('chat'); chatAt = Math.max(chatAt, c.ts); }
  return { evs: evs.slice(0, 12), mealAt, waterAt, roundKey, chatAt };
}

/** 结算一次（总开关关着时什么都不做）。返回结算后的值 */
export async function settle(): Promise<VState | null> {
  const cfg = vitalsCfg();
  if (!cfg.on) return null;
  let out: VState | null = null;
  await mutate((d) => {
    const t = nowMs();
    let s: VState = d.vitals ? { ...freshState(t), ...d.vitals } : freshState(t);
    const away = idleSec > 180;
    s = decay(s, t, cfg, { away, focus: d.pomo.phase === 'focus' });
    const p = pendingEvents(d, s);
    for (const e of p.evs) s = applyEvent(s, e, cfg, t);
    s.mealAt = p.mealAt; s.waterAt = p.waterAt; s.roundKey = p.roundKey;
    s.chatAt = p.chatAt;
    d.vitals = s;
    out = s;
  });
  return out;
}

/** 单击摸摸（2 分钟内只算一次） */
export async function vitalsPet() {
  const cfg = vitalsCfg();
  if (!cfg.on) return;
  const s = vitalsNow();
  if (nowMs() - s.petAt < 2 * 60_000) return;
  await mutate((d) => { d.vitals = applyEvent(d.vitals || freshState(nowMs()), 'pet', cfg, nowMs()); });
}

/** 打开总开关 / 某个数值时：从现在开始算（不补关着那段时间的掉落），已有的记录不重复加 */
export function restartState(d: ReturnType<typeof getStore>) {
  const t = nowMs();
  const old = d.vitals;
  const s: VState = old ? { ...old, at: t } : freshState(t);
  s.mealAt = Math.max(s.mealAt || 0, ...((d.meals || []).map((m) => m.createdAt || m.at || 0)), t - 1);
  s.waterAt = t;
  const day = isoDay();
  s.roundKey = `${day}:${d.stats?.[day]?.rounds || 0}`;
  s.chatAt = t;
  d.vitals = s;
}

/** 待机动作的偏向（pet.ts 用）：关着时 = 原样 */
export function vitalsBias() { return idleBias(vitalsNow(), vitalsCfg()); }

/** 右键菜单那一行（关着返回 ''） */
export function vitalsMenuLine(): string {
  const cfg = vitalsCfg();
  if (!cfg.on || !VKEYS.some((k) => cfg[k])) return '';
  return summaryLine(vitalsNow(), cfg);
}

async function tick() {
  const cfg = vitalsCfg();
  if (!cfg.on) return;
  const s = await settle();
  if (!s || !host) return;
  const t = nowMs();
  const k = nagKey(s, cfg, t);
  if (!k || !host.canShow() || !gateOpen('vitals')) return;
  host.say(nagText(k, host.charName()), 8000);
  nagUntil = t + 8000;
  gateMark();
  await mutate((d) => { if (d.vitals) d.vitals.warned = { ...(d.vitals.warned || {}), [k]: t }; });
}

export function installVitals(h: VitalsHost) {
  host = h;
  onFgTick((x) => { idleSec = x.idle; }, () => vitalsCfg().on);
  gateBusy('vitals', () => nowMs() < nagUntil);
  setTimeout(() => void tick(), 8000);
  setInterval(() => void tick(), 60_000);
  // 自检用：看值、模拟一件事、立刻结算、强制冒泡
  (window as unknown as { __vitals: unknown }).__vitals = {
    state: () => ({ cfg: vitalsCfg(), s: vitalsNow(), lv: level(vitalsNow().xp), bias: vitalsBias(), line: vitalsMenuLine() }),
    settle: () => settle(),
    event: async (e: VEvent) => { await mutate((d) => { d.vitals = applyEvent(d.vitals || freshState(nowMs()), e, vitalsCfg(), nowMs()); }); return vitalsNow(); },
    set: async (v: Partial<VState>) => { await mutate((d) => { d.vitals = { ...(d.vitals || freshState(nowMs())), ...v, warned: {} }; }); return vitalsNow(); },
    nag: async () => { const k = nagKey(vitalsNow(), vitalsCfg(), nowMs()); if (k && host) host.say(nagText(k, host.charName()), 8000); return k; },
    stats: () => todayStats(structuredClone(getStore())),
  };
}
