/**
 * 「帮我安排今天」：按截止先后把待办塞进今天的空档（避开课表/会议/专注时段）。
 * 纯函数，方便测试；用户在卡片上点「采用」才会写入。
 */

export interface PlanTodo {
  id: string;
  title: string;
  due: number | null;
  priority: string;
  estMinutes: number | null;
}

export interface BusyBlock {
  title: string;
  start: number;
  end: number;
}

export interface PlanSlot {
  todoId: string;
  title: string;
  start: number;
  end: number;
  due: number | null;
  /** 排到的时间已经晚于截止 */
  late: boolean;
}

export interface PlanResult {
  slots: PlanSlot[];
  busy: BusyBlock[];
  unplaced: PlanTodo[];
}

export interface PlanOptions {
  dayStart?: string; // 'HH:mm'
  dayEnd?: string;
  defaultMinutes?: number;
  gapMinutes?: number;
  /** 今天最多排几件 */
  maxItems?: number;
}

const MIN = 60_000;
const PRI: Record<string, number> = { 高: 0, 中: 1, 低: 2 };

function at(day: Date, hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(day);
  d.setHours(h, m || 0, 0, 0);
  return d.getTime();
}

export function planToday(todos: PlanTodo[], busy: BusyBlock[], now: Date, opts: PlanOptions = {}): PlanResult {
  const { dayStart = '08:30', dayEnd = '21:30', defaultMinutes = 45, gapMinutes = 10, maxItems = 8 } = opts;
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  const endOfToday = day.getTime() + 86_400_000;
  const endOfTomorrow = endOfToday + 86_400_000;
  const dayEndMs = at(day, dayEnd);
  // 从「现在」向上取整到 15 分钟开始排
  const nowRounded = Math.ceil(now.getTime() / (15 * MIN)) * 15 * MIN;
  let cursor = Math.max(at(day, dayStart), nowRounded);

  // 候选：逾期 / 今天截止 / 明天截止 / 没有截止；按 截止→优先级 排
  const cands = todos
    .filter((t) => t.due == null || t.due < endOfTomorrow)
    .sort((a, b) => {
      const da = a.due ?? Number.MAX_SAFE_INTEGER;
      const db = b.due ?? Number.MAX_SAFE_INTEGER;
      if (da !== db) return da - db;
      return (PRI[a.priority] ?? 1) - (PRI[b.priority] ?? 1);
    });

  const blocks = busy
    .filter((b) => b.end > cursor && b.start < dayEndMs)
    .sort((a, b) => a.start - b.start);

  const slots: PlanSlot[] = [];
  const unplaced: PlanTodo[] = [];
  for (const t of cands) {
    if (slots.length >= maxItems) {
      unplaced.push(t);
      continue;
    }
    const len = (t.estMinutes && t.estMinutes > 0 ? t.estMinutes : defaultMinutes) * MIN;
    let start = cursor;
    // 跳过与忙碌时段冲突的位置
    for (let guard = 0; guard < 50; guard++) {
      const hit = blocks.find((b) => start < b.end && start + len > b.start);
      if (!hit) break;
      start = hit.end + gapMinutes * MIN;
    }
    if (start + len > dayEndMs) {
      unplaced.push(t);
      continue;
    }
    slots.push({ todoId: t.id, title: t.title, start, end: start + len, due: t.due, late: t.due != null && start + len > t.due });
    cursor = start + len + gapMinutes * MIN;
  }
  return { slots, busy: blocks, unplaced };
}
