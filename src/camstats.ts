/**
 * 摄像头专注识别的当天统计（她 2026-12-04）：只记「几点、哪一种」，不存画面。
 * 存在本机数据的 camLog 里（只留当天），番茄一轮走完时可以把这一轮的次数写进飞书时间片的备注。
 */
import { getStore, mutate, nowMs, type StoreData } from './store';

export type CamKind = 'away' | 'phone' | 'doze';
export interface CamEvt { t: number; k: CamKind }
interface CamLog { day: string; evts: CamEvt[] }

export const CAM_CN: Record<CamKind, string> = { away: '离座', phone: '低头看手机', doze: '打瞌睡' };

const dayKey = (t = nowMs()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const logOf = (d: StoreData): CamLog | undefined => (d as unknown as { camLog?: CamLog }).camLog;

export async function recordCam(k: CamKind, t = nowMs()) {
  await mutate((d) => {
    const x = d as unknown as { camLog?: CamLog };
    const day = dayKey(t);
    if (!x.camLog || x.camLog.day !== day) x.camLog = { day, evts: [] };
    x.camLog.evts.push({ t, k });
    if (x.camLog.evts.length > 300) x.camLog.evts.splice(0, x.camLog.evts.length - 300);
  });
}

/** 今天每种几次 */
export function camToday(d: StoreData = getStore()): Record<CamKind, number> {
  const out: Record<CamKind, number> = { away: 0, phone: 0, doze: 0 };
  const l = logOf(d);
  if (!l || l.day !== dayKey()) return out;
  for (const e of l.evts) out[e.k] = (out[e.k] || 0) + 1;
  return out;
}

/** 一段时间里（一轮番茄）的次数，写成一句备注；没有就返回 '' */
export function camNoteBetween(d: StoreData, s: number, e: number): string {
  const l = logOf(d);
  if (!l) return '';
  const n: Record<string, number> = {};
  for (const x of l.evts) if (x.t >= s && x.t <= e) n[x.k] = (n[x.k] || 0) + 1;
  const parts = (Object.keys(CAM_CN) as CamKind[]).filter((k) => n[k]).map((k) => `${CAM_CN[k]}${n[k]}次`);
  return parts.length ? `摄像头：${parts.join('、')}` : '';
}
