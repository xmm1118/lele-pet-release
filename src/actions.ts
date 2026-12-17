/**
 * 所有「会改数据」的动作都在这里：记待办 / 灵感、勾完成、番茄钟、星琼。
 * 星琼规则与工作台一致：完成一项待办 +10；番茄钟一轮 +5（自然结束，或提前结束时已完成 ≥80%）。
 */
import { emit } from './platform';
import { getStore, mutate, newId, nowMs, now, todayStats, type StoreData, type TodoItem } from './store';
import { camNoteBetween } from './camstats';
import { charOf } from './chars';
import type { DraftIdea, DraftTodo } from './assistant/types';

export const SQ = { todo: 10, pomo: 5 } as const;

function awardOnce(d: StoreData, key: string, amt: number, reason: string, extra: Partial<{ pomoMin: number }> = {}) {
  if (d.ledger.some((e) => e.key === key) || d.baseKeys.includes(key)) return false;
  d.ledger.push({ key, amt, reason, at: new Date(nowMs()).toISOString(), ...extra, ...(d.trial.active ? { trial: true } : {}) });
  return true;
}

/** 桌宠要做的「表情」：撒花、气泡 */
export function petSay(text: string, kind: 'remind' | 'celebrate' | 'say' = 'say') {
  return emit('pet-say', { text, kind });
}

export async function saveTodo(t: DraftTodo): Promise<TodoItem> {
  let item!: TodoItem;
  await mutate((d) => {
    item = {
      id: newId('pet'),
      title: t.title,
      mode: t.mode,
      cat: t.cat,
      due: t.due,
      hasTime: t.hasTime,
      isDeadline: t.isDeadline,
      priority: t.priority,
      status: '待办',
      estMinutes: t.estMinutes,
      planStart: null,
      planEnd: null,
      doneAt: null,
      raw: t.raw,
      createdAt: nowMs(),
      ...(d.trial.active ? { trial: true } : {}),
    };
    d.todos.push(item);
  });
  return item;
}

export async function saveIdea(i: DraftIdea) {
  await mutate((d) => {
    d.ideas.push({
      id: newId('idea'),
      content: i.content,
      mode: i.mode,
      ...(i.cat ? { cat: i.cat } : {}),
      tags: i.tags,
      createdAt: nowMs(),
      raw: i.raw,
      ...(d.trial.active ? { trial: true } : {}),
    });
  });
}

export async function completeTodo(id: string): Promise<boolean> {
  let got = false;
  let title = '';
  await mutate((d) => {
    const t = d.todos.find((x) => x.id === id);
    if (!t || t.status !== '待办') return;
    t.status = '已完成';
    t.doneAt = nowMs();
    t.feishuDirty = true;
    title = t.title;
    got = awardOnce(d, `todo:${t.id}`, SQ.todo, `完成「${t.title}」`);
  });
  if (title) await emit('pet-celebrate', { text: title, jade: got ? SQ.todo : 0 });
  return !!title;
}

export async function reopenTodo(id: string) {
  await mutate((d) => {
    const t = d.todos.find((x) => x.id === id);
    if (t) {
      t.status = '待办';
      t.doneAt = null;
      t.feishuDirty = true;
    }
  });
}

export async function cancelTodo(id: string) {
  await mutate((d) => {
    const t = d.todos.find((x) => x.id === id);
    if (t) {
      t.status = '已取消';
      t.feishuDirty = true;
    }
  });
}

/** 推迟到某天：有具体时间的保留几点几分 */
export async function postponeTodo(id: string, day: Date) {
  await mutate((d) => {
    const t = d.todos.find((x) => x.id === id);
    if (!t) return;
    const base = t.planStart ?? t.due;
    const nd = new Date(day);
    if (base && t.hasTime) {
      const o = new Date(base);
      nd.setHours(o.getHours(), o.getMinutes(), 0, 0);
    } else nd.setHours(23, 59, 0, 0);
    const shift = base ? nd.getTime() - base : 0;
    t.due = t.due != null ? t.due + shift : nd.getTime();
    if (t.planStart != null) t.planStart += shift;
    if (t.planEnd != null) t.planEnd += shift;
    if (t.due == null) t.due = nd.getTime();
    t.delayed = true;
    t.pushed = (t.pushed || 0) + 1; // 飞书「推迟次数」（同手机收工挪明天 +1）
    t.status = '待办';
    t.reminded = [];
    t.feishuDirty = true;
  });
}

export async function deleteTodo(id: string) {
  await mutate((d) => {
    const t = d.todos.find((x) => x.id === id);
    if (t?.feishuId) d.feishuDeleted.push(t.feishuId);
    d.todos = d.todos.filter((x) => x.id !== id);
  });
}

export async function applyPlan(slots: Array<{ id: string; start: number; end: number }>) {
  await mutate((d) => {
    slots.forEach((s) => {
      const t = d.todos.find((x) => x.id === s.id);
      if (t) {
        t.planStart = s.start;
        t.planEnd = s.end;
        t.feishuDirty = true;
      }
    });
  });
}

/* ───────── 番茄钟 ───────── */

export async function startPomo(minutes?: number | null, task = '', opts: { seconds?: number } = {}) {
  await mutate((d) => {
    const m = minutes && minutes > 0 ? minutes : d.settings.pomoFocus;
    const total = opts.seconds ?? m * 60;
    d.pomo = { phase: 'focus', startedAt: nowMs(), endsAt: nowMs() + total * 1000, totalSec: total, task, round: `pc-${Math.random().toString(36).slice(2, 10)}`, origin: 'pc', ...(d.trial.active ? { trial: true } : {}) };
  });
}

/**
 * 停止 / 终止：已完成 ≥80% 也算一轮（与工作台同规则），不到就不算（未完成）；不进休息、不开下一轮、不庆祝。
 * 2026-12-09：空闲状态带上 stoppedAt，并广播 pomo-stopped，计时屏收到后把那一页也停到空闲（不按那页的「结束」，那个会算一轮、进休息）。
 * 休息中调用 = 直接结束休息。
 */
export async function stopPomo(): Promise<'counted' | 'not-counted' | 'none'> {
  let r: 'counted' | 'not-counted' | 'none' = 'none';
  let min = 0;
  await mutate((d) => {
    const p = d.pomo;
    if (p.phase === 'focus') {
      const elapsed = Math.max(0, (nowMs() - p.startedAt) / 1000);
      min = Math.round(elapsed / 60);
      if (elapsed >= p.totalSec * 0.8) {
        finishRound(d, min);
        r = 'counted';
      } else r = 'not-counted';
    }
    d.pomo = { phase: 'idle', startedAt: 0, endsAt: 0, totalSec: 0, task: '', stoppedAt: nowMs() };
  });
  void emit('pomo-stopped', { result: r, min });
  return r;
}

/** 这一轮已经走了几分钟（暂停的时间不算：暂停时开始/结束时间一起往后推） */
export function pomoElapsedMin(): number {
  const p = getStore().pomo;
  if (p.phase === 'idle') return 0;
  return Math.max(0, Math.floor((nowMs() - p.startedAt) / 60000));
}

/** 暂停 / 继续（2026-12-09）：暂停时时间冻住（pomoSync 每秒把开始/结束时间往后推），计时屏那页跟着按暂停 */
export async function pausePomo(on: boolean) {
  await mutate((d) => { if (d.pomo.phase !== 'idle') d.pomo.paused = on; });
}

function finishRound(d: StoreData, min: number) {
  // 试玩里的迷你番茄不进统计
  if (!d.trial.active) {
    const s = todayStats(d);
    s.rounds += 1;
    s.focusMin += Math.max(1, min);
    const m = Math.max(1, min);
    const end = nowMs();
    // 手机发起的一轮由手机写时间片，电脑只记统计和星琼
    // 猫猫番茄钟：每完成一轮得一根小鱼干（2026-12-03）
    { const f = d.settings.catFish || { have: 0, fed: 0 }; d.settings.catFish = { have: Math.min(99, f.have + 1), fed: f.fed }; }
    if (d.pomo.origin !== 'phone') {
      // 摄像头专注识别：这一轮的次数写进时间片备注（设置里可关；不新建表）
      const mc = (d.settings as unknown as { monitor?: { camFeishu?: boolean } }).monitor;
      const note = mc?.camFeishu === false ? '' : camNoteBetween(d, end - m * 60000 - 60000, end);
      d.feishuSlices.push({ id: `sl_${end}`, start: end - m * 60000, end, min: m, task: d.pomo.task || '', mode: d.settings.mode ?? null, cat: d.todos.find((x) => x.title === d.pomo.task)?.cat, ...(note ? { note } : {}) });
    }
  }
  const key = d.pomo.origin === 'phone' && d.pomo.round ? `pomo:phone:${d.pomo.round}` : d.pomo.round ? `pomo:${d.pomo.round}` : `pomo:pet:${Math.floor(nowMs() / 60000)}`;
  awardOnce(d, key, SQ.pomo, d.pomo.origin === 'phone' ? '完成一轮番茄钟（手机）' : '完成一轮番茄钟', { pomoMin: Math.max(1, min) });
}

/** 手机那边一轮走完（读到它改成空闲）：按轮次 ID 只记一次 */
export async function creditPhoneRound(round: string, min: number) {
  await mutate((d) => {
    const prev = d.pomo;
    d.pomo = { ...prev, origin: 'phone', round };
    finishRound(d, min);
    d.pomo = { phase: 'idle', startedAt: 0, endsAt: 0, totalSec: 0, task: '' };
  });
}

/** 工作台那几套番茄钟（嵌在计时屏里）走完一轮：记一轮、+5 星琼（它们自己按 80% 规则判定） */
export async function recordClockRound(min: number) {
  await mutate((d) => {
    finishRound(d, min);
    // 桌宠这边也跟着进休息
    const brk = d.settings.pomoBreak * 60;
    d.pomo = { phase: 'break', startedAt: nowMs(), endsAt: nowMs() + brk * 1000, totalSec: brk, task: d.pomo.task, clock: true };
  });
  petSay(charOf(getStore().settings.character).voice.pomoEnd, 'celebrate');
}

/** 桌宠窗口每秒调用：到点了就结算 */
export async function tickPomo(): Promise<'focus-done' | 'break-done' | null> {
  const { getStore } = await import('./store');
  const p = getStore().pomo;
  if (p.phase === 'idle' || p.paused || nowMs() < p.endsAt) return null;
  let r: 'focus-done' | 'break-done' | null = null;
  await mutate((d) => {
    const q = d.pomo;
    if (q.phase === 'focus' && nowMs() >= q.endsAt) {
      // 计时屏那页在走的话由它发「完成一轮」来结算，这里不重复加
      if (!q.clock) finishRound(d, Math.round(q.totalSec / 60));
      const brk = q.trial ? 5 : d.settings.pomoBreak * 60;
      d.pomo = { phase: 'break', startedAt: nowMs(), endsAt: nowMs() + brk * 1000, totalSec: brk, task: q.task, ...(q.trial ? { trial: true } : {}) };
      r = 'focus-done';
    } else if (q.phase === 'break' && nowMs() >= q.endsAt) {
      d.pomo = { phase: 'idle', startedAt: 0, endsAt: 0, totalSec: 0, task: '' };
      r = 'break-done';
    }
  });
  return r;
}

export function fmtMMSS(sec: number) {
  const s = Math.max(0, Math.ceil(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function fmtDue(ms: number | null, hasTime = true): string {
  if (ms == null) return '没有日期';
  const d = new Date(ms);
  const t0 = new Date(now());
  t0.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - t0.getTime()) / 86_400_000);
  const day = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : diff === -1 ? '昨天' : `${d.getMonth() + 1}月${d.getDate()}日`;
  const wk = '日一二三四五六'[d.getDay()];
  const tm = hasTime ? ` ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '';
  return `${day}（周${wk}）${tm}`;
}

/** 试玩结束：清掉试玩里产生的一切（待办、灵感、星琼、番茄）；试玩时本来就不记统计 */
export async function clearTrialData() {
  await mutate((d) => {
    d.todos = d.todos.filter((t) => !t.trial);
    d.ideas = d.ideas.filter((t) => !t.trial);
    d.ledger = d.ledger.filter((e) => !e.trial);
    if (d.pomo.trial) d.pomo = { phase: 'idle', startedAt: 0, endsAt: 0, totalSec: 0, task: '' };
    d.trial = { done: true, active: false, step: 0 };
  });
}
