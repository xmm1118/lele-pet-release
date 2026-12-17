/**
 * 节奏提醒共用的一道闸（合并 rhythmA + rhythmB 时加，2026-12-03）：
 * 开工/收工小结（含挑一件、日复盘）、主动专注推送、周/月/季度复盘提醒、实验打卡提醒、番茄里分心提醒
 * 都走 monitor.ts 的 lastNudge：任意两个之间至少隔 5 分钟；有一个还挂着时别的不弹（到下一轮检查再弹）。
 */
import { lastNudgeAt, markNudge } from '../monitor';
import { nowMs } from '../store';

export const GATE_GAP = 5 * 60_000;
const busy = new Map<string, () => boolean>();

/** 登记一种提醒「现在正挂着」的判断 */
export function gateBusy(name: string, fn: () => boolean) { busy.set(name, fn); }

/** 现在能弹一个新的节奏提醒吗（self：自己那种，不算挂着） */
export function gateOpen(self = ''): boolean {
  if (nowMs() - lastNudgeAt() < GATE_GAP) return false;
  for (const [k, f] of busy) if (k !== self && f()) return false;
  return true;
}

/** 弹出了：记时间 */
export const gateMark = markNudge;
