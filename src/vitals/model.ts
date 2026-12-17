/**
 * 桌宠状态机四数值（她 2026-12-12 定、2026-12-15 做轻量版）：饱腹 / 心情 / 精力 / 好感 + 等级。
 * 默认关 = 和以前一样；设置 → 玩法 → 状态数值 里总开关打开后，每个数值还能单独开关（关掉的那个冻住、不提醒、不影响动作）。
 * 这里只有纯函数（有 node 测试 tests/misc.test.ts），桌宠窗口里的挂接在 ./index.ts。
 *
 * 规则（她截图里的思路，数字是我定的，可调）：
 *  - 随时间慢慢掉（每小时）：饱腹 -6、心情 -4、精力 -5（番茄专注时 -8）、好感 不掉；离开电脑时 饱腹 -3、心情 -2、精力 +12（在休息）。
 *    一次最多按 12 小时算（关机一夜不至于饿到 0）。
 *  - 会回升：摸摸/单击 心情+4 好感+1（2 分钟内只算一次）；记一餐 饱腹+35 心情+5 精力+8；零食 饱腹+15；
 *    喝水 心情+3 精力+4；完成一轮番茄 心情+6 好感+3 精力-6 饱腹-4；聊天模式回答 心情+3 好感+1。
 *  - 等级看经验（每次正向互动都加经验），升一级要 20×当前等级。
 *  - 低于 25 冒泡提醒（同一个数值 45 分钟最多一次）；精力低时更快犯困、心情低时少挥手多发呆、心情和好感都高时多挥手。
 */

export type VKey = 'hunger' | 'mood' | 'energy' | 'favor';
export const VKEYS: VKey[] = ['hunger', 'mood', 'energy', 'favor'];
export const VNAME: Record<VKey, string> = { hunger: '饱腹', mood: '心情', energy: '精力', favor: '好感' };
export const VICO: Record<VKey, string> = { hunger: '🍙', mood: '😊', energy: '⚡', favor: '💗' };

export interface VCfg { on: boolean; hunger: boolean; mood: boolean; energy: boolean; favor: boolean; /** 低了冒泡提醒 */ nag: boolean; /** 影响待机动作 */ idle: boolean }
export const DEFAULT_VCFG: VCfg = { on: false, hunger: true, mood: true, energy: true, favor: true, nag: true, idle: true };
export const vcfgOf = (x?: Partial<VCfg> | null): VCfg => ({ ...DEFAULT_VCFG, ...(x || {}) });

export interface VState {
  hunger: number; mood: number; energy: number; favor: number;
  xp: number;
  /** 上次结算的时间 */
  at: number;
  /** 已经算过的记录：吃饭 / 喝水按记录时间、番茄按「日期:轮数」 */
  mealAt: number; waterAt: number; roundKey: string;
  /** 上次摸摸算分的时间 */
  petAt: number;
  /** 聊天模式回答算到哪一条 */
  chatAt?: number;
  /** 每个数值上次冒泡提醒的时间 */
  warned: Partial<Record<VKey, number>>;
}

export const freshState = (now: number): VState => ({ hunger: 80, mood: 80, energy: 80, favor: 50, xp: 0, at: now, mealAt: now, waterAt: now, roundKey: '', petAt: 0, chatAt: now, warned: {} });

export const LOW = 25;
export const NAG_GAP = 45 * 60_000;
const H = 3_600_000;
const MAX_GAP = 12 * H;
const clamp = (v: number) => Math.max(0, Math.min(100, v));

/** 每小时变化 */
export function ratePerHour(k: VKey, ctx: { away: boolean; focus: boolean }): number {
  if (ctx.away) return { hunger: -3, mood: -2, energy: 12, favor: 0 }[k];
  return { hunger: -6, mood: -4, energy: ctx.focus ? -8 : -5, favor: 0 }[k];
}

/** 时间流逝：只动打开了的数值 */
export function decay(s: VState, now: number, cfg: VCfg, ctx: { away: boolean; focus: boolean }): VState {
  const dt = Math.max(0, Math.min(MAX_GAP, now - s.at));
  const o: VState = { ...s, warned: { ...s.warned }, at: now };
  if (!cfg.on || dt <= 0) return o;
  for (const k of VKEYS) if (cfg[k]) o[k] = clamp(o[k] + ratePerHour(k, ctx) * (dt / H));
  return o;
}

export type VEvent = 'pet' | 'meal' | 'snack' | 'water' | 'pomo' | 'chat';
export const EFFECT: Record<VEvent, Partial<Record<VKey | 'xp', number>>> = {
  pet: { mood: 4, favor: 1, xp: 1 },
  meal: { hunger: 35, mood: 5, energy: 8, favor: 1, xp: 3 },
  snack: { hunger: 15, mood: 4, xp: 1 },
  water: { mood: 3, energy: 4, favor: 1, xp: 1 },
  pomo: { mood: 6, favor: 3, energy: -6, hunger: -4, xp: 5 },
  chat: { mood: 3, favor: 1, xp: 1 },
};
export const PET_GAP = 2 * 60_000;

/** 一件事带来的变化（摸摸 2 分钟内只算一次；关掉的数值不动；经验总是加） */
export function applyEvent(s: VState, ev: VEvent, cfg: VCfg, now: number): VState {
  const o: VState = { ...s, warned: { ...s.warned } };
  if (!cfg.on) return o;
  if (ev === 'pet') { if (now - s.petAt < PET_GAP) return o; o.petAt = now; }
  const e = EFFECT[ev];
  for (const k of VKEYS) if (cfg[k] && e[k]) o[k] = clamp(o[k] + (e[k] as number));
  o.xp = Math.max(0, o.xp + (e.xp || 0));
  // 回到 25 以上：下次再低时可以马上提醒
  for (const k of VKEYS) if (o[k] >= LOW + 10) delete o.warned[k];
  return o;
}

/** 等级：升一级要 20×当前等级的经验 */
export function level(xp: number): { lv: number; cur: number; need: number } {
  let lv = 1;
  let left = Math.max(0, Math.floor(xp));
  while (left >= 20 * lv) { left -= 20 * lv; lv++; }
  return { lv, cur: left, need: 20 * lv };
}

/** 该冒泡提醒哪一个（最低的那个；45 分钟内提醒过的跳过） */
export function nagKey(s: VState, cfg: VCfg, now: number): VKey | null {
  if (!cfg.on || !cfg.nag) return null;
  const low = VKEYS.filter((k) => cfg[k] && s[k] < LOW && now - (s.warned[k] || 0) >= NAG_GAP).sort((a, b) => s[a] - s[b]);
  return low[0] || null;
}

export function nagText(k: VKey, name: string): string {
  switch (k) {
    case 'hunger': return `${name}肚子咕咕叫了……你吃饭了吗？在对话框说一句「午饭吃了…」就算喂我啦`;
    case 'mood': return `${name}有点闷闷的，摸摸我（单击一下）好不好？`;
    case 'energy': return `${name}没电了，眼皮在打架……你也歇一会儿、喝口水吧`;
    default: return `${name}觉得你好久没理我了～完成一个番茄或者说说话，好感就回来啦`;
  }
}

/** 对待机动作的影响：犯困快几倍、小动作权重 */
export function idleBias(s: VState, cfg: VCfg): { sleepyMul: number; w: { think: number; wave: number; look: number; stretch: number } } {
  const w = { think: 3, wave: 3, look: 3, stretch: 1 };
  if (!cfg.on || !cfg.idle) return { sleepyMul: 1, w };
  let sleepyMul = 1;
  if (cfg.energy && s.energy < LOW) { sleepyMul = 2.5; w.stretch = 3; }
  else if (cfg.energy && s.energy < 45) sleepyMul = 1.5;
  if (cfg.mood && s.mood < LOW) { w.wave = 0; w.think = 6; w.look = 4; }
  else if (cfg.mood && s.mood >= 75 && (!cfg.favor || s.favor >= 60)) w.wave = 7;
  if (cfg.hunger && s.hunger < LOW) w.wave = Math.min(w.wave, 1);
  return { sleepyMul, w };
}

/** 一行小结（右键菜单 / 设置里显示） */
export function summaryLine(s: VState, cfg: VCfg): string {
  const parts = VKEYS.filter((k) => cfg[k]).map((k) => `${VICO[k]}${Math.round(s[k])}`);
  return `Lv${level(s.xp).lv} ${parts.join(' ')}`;
}
