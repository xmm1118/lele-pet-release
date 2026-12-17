/**
 * 流程（一步一计时）：飞书「流程库」，同手机端 LeleBenchData.kt（步骤一行一条「标题|分钟|说明」，dedup_key = lele-flow|{id}）。
 * 跑流程的状态放在存档里（rhythmB.run），桌宠窗口和「我的节奏」窗口都能看、都能点下一步。
 */
import { createRec, day0, findOne, listAll, num, rb, rbMut, txt, updateRec, ME, type Flow, type FlowRun, type FlowStep } from './base';

export type { Flow, FlowStep, FlowRun };

export const stepsText = (steps: FlowStep[]) => steps.map((s) => `${s.title}|${s.minutes}|${s.detail}`).join('\n');
export function parseSteps(t: string): FlowStep[] {
  return t.split(/\n/).map((l) => {
    const p = l.split(/[|｜]/);
    const title = (p[0] || '').trim();
    if (!title) return null;
    const m = parseInt((p[1] || '').trim(), 10);
    return { title, minutes: Number.isFinite(m) ? Math.max(1, Math.min(180, m)) : 5, detail: (p[2] || '').trim() };
  }).filter((x): x is FlowStep => !!x);
}
const total = (f: { steps: FlowStep[] }) => f.steps.reduce((a, s) => a + s.minutes, 0);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);

/** 飞书里的流程（手机上建的也算）合进本机：同一个 id 以飞书为准，停用的去掉 */
export async function pullFlows(): Promise<Flow[]> {
  const rows = await listAll('flowTableId', 3);
  const local = new Map((rb().flows || []).map((f) => [f.id, f]));
  for (const { id: rid, f } of rows) {
    const key = txt(f['dedup_key']);
    const id = key.startsWith('lele-flow|') ? key.slice('lele-flow|'.length) : `fs-${rid}`;
    if (txt(f['状态']) === '停用') { local.delete(id); continue; }
    const steps = parseSteps(txt(f['步骤']));
    if (!steps.length) continue;
    local.set(id, { id, name: txt(f['流程名']).trim() || '流程', steps, uses: num(f['使用次数']), recId: rid, source: txt(f['来源']) });
  }
  const out = [...local.values()];
  await rbMut((r) => { r.flows = out; r.flowsAt = Date.now(); });
  return out;
}

export function flowsCached(): Flow[] {
  return rb().flows || [];
}

async function push(f: Flow, source: string, used = false) {
  const key = `lele-flow|${f.id}`;
  const fields = {
    流程名: f.name, 步骤: stepsText(f.steps), 总时长: total(f), 使用次数: f.uses, 来源: source,
    上次使用: used ? day0() : undefined, source: ME, dedup_key: key,
  };
  const hit = f.recId ? { id: f.recId } : await findOne('flowTableId', 'dedup_key', key).catch(() => null);
  if (hit) { await updateRec('flowTableId', hit.id, fields); return hit.id; }
  return createRec('flowTableId', { ...fields, 状态: '试用' });
}

/**
 * 存成流程（给「开个头」用：好用的拆法一键存下）。写飞书流程库 + 本机缓存，返回存好的流程。
 * steps 里 minutes 没给按 5 分钟；source 写进「来源」列（默认「开个头」）。
 */
export async function saveFlow(
  name: string,
  steps: { title: string; minutes?: number; detail?: string }[],
  opts: { source?: string; id?: string } = {},
): Promise<Flow> {
  const clean = steps.map((s) => ({ title: s.title.trim(), minutes: Math.max(1, Math.min(180, Math.round(s.minutes || 5))), detail: (s.detail || '').trim() })).filter((s) => s.title);
  if (!name.trim() || !clean.length) throw new Error('流程要有名字和至少一步');
  const old = opts.id ? flowsCached().find((f) => f.id === opts.id) : undefined;
  const f: Flow = { id: opts.id || uid(), name: name.trim(), steps: clean, uses: old?.uses || 0, recId: old?.recId, source: opts.source || old?.source || '开个头' };
  f.recId = (await push(f, f.source!)) || f.recId;
  await rbMut((r) => { r.flows = [...(r.flows || []).filter((x) => x.id !== f.id), f]; });
  return f;
}

export async function removeFlow(f: Flow) {
  const hit = f.recId ? { id: f.recId } : await findOne('flowTableId', 'dedup_key', `lele-flow|${f.id}`).catch(() => null);
  if (hit) await updateRec('flowTableId', hit.id, { 状态: '停用' });
  await rbMut((r) => { r.flows = (r.flows || []).filter((x) => x.id !== f.id); if (r.run?.flowId === f.id) r.run = null; });
}

/* ───────── 跑流程 ───────── */
export const running = (): FlowRun | null => rb().run || null;

export async function startFlow(f: Flow) {
  const now = Date.now();
  await rbMut((r) => { r.run = { flowId: f.id, name: f.name, steps: f.steps, i: 0, stepAt: now, pausedAt: 0, pauseAcc: 0, startedAt: now, spent: [] }; });
}

/** 这一步用了多少毫秒 */
export function stepElapsed(run: FlowRun, now = Date.now()): number {
  return (run.pausedAt || now) - run.stepAt - run.pauseAcc;
}

export async function pauseFlow() {
  await rbMut((r) => {
    const x = r.run; if (!x) return;
    const now = Date.now();
    if (x.pausedAt) { x.pauseAcc += now - x.pausedAt; x.pausedAt = 0; } else x.pausedAt = now;
  });
}

/** 下一步（最后一步点了就是走完）。返回：'next' | 'done' */
export async function nextStep(back = false): Promise<'next' | 'done' | ''> {
  let res: 'next' | 'done' | '' = '';
  let fin: FlowRun | null = null;
  await rbMut((r) => {
    const x = r.run; if (!x) return;
    const now = Date.now();
    if (back) { if (x.i > 0) { x.i--; x.spent.pop(); x.stepAt = now; x.pausedAt = 0; x.pauseAcc = 0; res = 'next'; } return; }
    x.spent.push(Math.max(0, stepElapsed(x, now)));
    if (x.i + 1 >= x.steps.length) { fin = x; r.run = null; res = 'done'; return; }
    x.i++; x.stepAt = now; x.pausedAt = 0; x.pauseAcc = 0; res = 'next';
  });
  if (fin) void finished(fin);
  return res;
}

export async function stopFlow() {
  await rbMut((r) => { r.run = null; });
}

/** 走完一遍：使用次数 +1、上次使用 = 今天 */
async function finished(run: FlowRun) {
  const f = flowsCached().find((x) => x.id === run.flowId);
  if (!f) return;
  const g = { ...f, uses: f.uses + 1 };
  await rbMut((r) => { r.flows = (r.flows || []).map((x) => (x.id === g.id ? g : x)); });
  try { await push(g, g.source || '自建', true); } catch { /* 下次再同步 */ }
}

export const fmtMs = (ms: number) => { const s = Math.round(Math.abs(ms) / 1000); return `${ms < 0 ? '-' : ''}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
