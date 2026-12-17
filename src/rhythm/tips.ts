/**
 * 锦囊库（飞书「个人锦囊库」）和改进实验（飞书「改进实验」），同手机端 LeleSnowball.kt。
 * 卡住时按场景递一条锦囊；用后点好用/没用把星级 ±1；改进实验每天打卡，有效的沉淀成锦囊。
 */
import { createRec, day0, dayKey, listAll, list, num, rb, rbMut, txt, updateRec, ME } from './base';

export const SCENES = ['⏳等AI回复时', '📱想刷手机时', '🧱卡住了钻牛角尖时', '😮\u200d💨累了精力不足时', '😰焦虑紧张时', '😴无聊想摸鱼时', '🔄任务切换间隙', '其他'];
export const STARS = ['⭐', '⭐⭐', '⭐⭐⭐', '⭐⭐⭐⭐', '⭐⭐⭐⭐⭐'];

export interface Tip { id: string; name: string; how: string; scenes: string[]; type: string; minutes: number; stars: number; uses: number }
export interface Exp { id: string; no: string; name: string; problem: string; plan: string; status: string; days: number; checkedToday: boolean }

/** 一句话 → 场景（聊天「卡住了」「想刷手机」之类） */
export function sceneOf(text: string): string {
  if (/AI|模型|等回复|等它/.test(text)) return SCENES[0];
  if (/刷手机|手机|刷视频|刷抖音|小红书|微博/.test(text)) return SCENES[1];
  if (/卡住|卡壳|钻牛角尖|想不通|写不下去|不知道怎么/.test(text)) return SCENES[2];
  if (/累|困|没精力|没劲|疲/.test(text)) return SCENES[3];
  if (/焦虑|紧张|慌|压力/.test(text)) return SCENES[4];
  if (/无聊|摸鱼|不想干|不想做|拖延/.test(text)) return SCENES[5];
  if (/切换|换个事|下一件/.test(text)) return SCENES[6];
  return '';
}

let tipCache: { at: number; list: Tip[] } | null = null;
export async function loadTips(force = false): Promise<Tip[]> {
  if (!force && tipCache && Date.now() - tipCache.at < 10 * 60_000) return tipCache.list;
  const l = (await listAll('tipTableId')).map(({ id, f }) => ({
    id, name: txt(f['锦囊名称']).trim(), how: txt(f['具体做法']).trim(), scenes: list(f['触发场景']), type: txt(f['类型']),
    minutes: num(f['预计时长分钟']), stars: STARS.indexOf(txt(f['有效程度'])) + 1, uses: num(f['使用次数']),
  })).filter((t) => t.name);
  tipCache = { at: Date.now(), list: l };
  return l;
}

/** 按场景挑一条：星级高的、最近没递过的优先，带一点随机 */
export async function pickTip(scene = ''): Promise<Tip | null> {
  const all = await loadTips();
  const pool = scene ? all.filter((t) => t.scenes.includes(scene)) : all;
  const cand = (pool.length ? pool : all).filter((t) => t.id !== rb().tipLast?.id || all.length === 1);
  if (!cand.length) return null;
  const w = cand.map((t) => (t.stars > 0 ? t.stars : 3) ** 2);
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  const t = cand.find((_, i) => (r -= w[i]) <= 0) || cand[0];
  await rbMut((x) => { x.tipLast = { id: t.id, name: t.name, stars: t.stars, at: Date.now() }; });
  return t;
}

/** 用了一次：次数 +1 */
export async function useTip(t: Pick<Tip, 'id' | 'uses'>) {
  await updateRec('tipTableId', t.id, { 使用次数: t.uses + 1 });
  if (tipCache) tipCache.list = tipCache.list.map((x) => (x.id === t.id ? { ...x, uses: x.uses + 1 } : x));
}

/** 好用 +1 / 没用 -1 星（1–5） */
export async function rateTip(t: Pick<Tip, 'id' | 'stars'> & { uses?: number }, d: 1 | -1): Promise<number> {
  const s = Math.max(1, Math.min(5, (t.stars > 0 ? t.stars : 3) + d));
  // 带了 uses 就顺手把使用次数 +1（聊天里用完说「好用/没用」= 用了一次）
  await updateRec('tipTableId', t.id, { 有效程度: STARS[s - 1], 使用次数: t.uses != null ? t.uses + 1 : undefined });
  if (tipCache) tipCache.list = tipCache.list.map((x) => (x.id === t.id ? { ...x, stars: s, uses: t.uses != null ? t.uses + 1 : x.uses } : x));
  return s;
}

export async function newTip(name: string, how: string, scenes: string[], minutes: number) {
  await createRec('tipTableId', { 锦囊名称: name.trim(), 具体做法: how.trim() || name.trim(), 触发场景: scenes.length ? scenes : undefined, 预计时长分钟: minutes > 0 ? minutes : undefined, 使用次数: 0, source: ME });
  tipCache = null;
}

/* ───────── 改进实验 ───────── */
export async function loadExps(): Promise<Exp[]> {
  const today = day0();
  const chk = rb().expChk || {};
  return (await listAll('expTableId', 10, true)).map(({ id, f, mtime }) => ({
    id, no: txt(f['ID']), name: txt(f['实验名称']).trim(), problem: txt(f['针对问题']), plan: txt(f['具体方案']), status: txt(f['实验状态']), days: num(f['实验天数']),
    // 本机打过，或者飞书上「每日打卡」勾着且今天改过（手机上打的也算）
    checkedToday: chk[id] === dayKey() || (f['每日打卡'] === true && !!mtime && mtime >= today),
  })).filter((e) => e.name);
}

export async function checkIn(e: Exp) {
  if (e.checkedToday) return;
  await updateRec('expTableId', e.id, { 实验天数: e.days + 1, 每日打卡: true });
  await rbMut((r) => { (r.expChk ||= {})[e.id] = dayKey(); });
}

export async function newExp(name: string, problem: string, plan: string, start = true) {
  await createRec('expTableId', { 实验名称: name.trim(), 针对问题: problem.trim(), 具体方案: plan.trim(), 实验状态: start ? '🧪 试验中' : '💡 想法', 开始日期: start ? day0() : undefined, 实验天数: 0, source: ME });
}

export async function setExpStatus(e: Exp, status: string) {
  await updateRec('expTableId', e.id, { 实验状态: status, 结束日期: status !== '🧪 试验中' && status !== '💡 想法' ? day0() : undefined, 开始日期: status === '🧪 试验中' ? day0() : undefined });
}

/** 实验沉淀成锦囊：新建一条锦囊，实验标成「沉淀为锦囊」 */
export async function toTip(e: Exp, scenes: string[], minutes: number) {
  await createRec('tipTableId', {
    锦囊名称: e.name, 具体做法: e.plan || e.name, 来源实验: [e.no, e.name].filter(Boolean).join(' '),
    触发场景: scenes.length ? scenes : undefined, 预计时长分钟: minutes > 0 ? minutes : undefined, 使用次数: 0, source: ME,
  });
  tipCache = null;
  await setExpStatus(e, '🧘 沉淀为锦囊');
}
