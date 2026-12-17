/**
 * 开个头（照手机 LeleStart）：做不起来时，把想做的事拆成 3–6 步（第一步 1 分钟内能做完），一次只看一步，
 * 开个头的一步按它自己的分钟开番茄（桌宠自己的番茄钟，先出准备画面），番茄里可以点「卡住了」再拆小。做前、做后各打一次难度，写飞书「开个头记录」。
 * 字段同手机 LeleBench.pushStart：想做的事、日期、开始时间、拆出的步骤（标题|分钟|做法）、完成步数、总步数、专注分钟、困难类型、卡住的地方、执行状态、关联计划、source、dedup_key=lele-start|{开始毫秒}|{6位}。
 * 做前难度：表里有「做前难度」「做后难度」字段就写进去；没有就把对照写进「卡住的地方」开头。
 */
import { GIFT } from '../personal';
import { getStore } from '../store';
import { charOf } from '../chars';
import { createRow, day0, fieldNames, fsOn, ME, NO_FS, setLocal } from './fs';
import { askText, jsonOf } from './llm';

export interface Step { t: string; d: string; m: number }
export const HARD_TYPES = ['不知道从哪开始', '太大太难', '怕做不好', '没兴趣', '被打断', '累了没精力', '环境不对', '缺资料', '其他'];
/** 难度 1–5，和手机「执行状态」同一把尺子（1 很难 … 5 很顺） */
export const LEVELS = ['很难', '有点难', '还行', '顺', '很顺'];

/**
 * 拆解提示词（2026-12-06 她说「拆得有时不对」后重写）。原来的问题：只把一句标题给模型（没有待办的备注/原话、预计时长、截止、分类），
 * 又硬性要求第一步是「身体动作」、后面一律 10–25 分钟，模型只好给出「站起来喝口水 / 打开文件」这类和任务无关的通用步骤；
 * 700 token 上限碰上 6 步带做法时 JSON 可能被截断，解析失败就悄悄换成「通用拆法」。
 * 现在：带上任务上下文和她的补充说明；步骤必须用任务里的具体对象；总时长贴近预计时长；第一步是和这件事直接相关的 1–2 分钟小动作。
 */
const splitPrompt = (name: string) =>
  `你是${name}，在陪一位常常开不了头的${GIFT ? '朋友' : '大学老师（备课、上课、科研、写材料都有）'}起步。` +
  '把她想做的这件事拆成 3 到 6 个按先后顺序的步骤，只输出 JSON 数组，每项 {"t":"12 个字以内、动词开头的步骤","d":"一句具体做法","m":分钟数}。\n' +
  '要求：\n' +
  '1. 每一步都要贴着这件事本身：用任务里的具体对象（哪份文件、哪一节、哪个班、哪张表、给谁），不要写「站起来喝水」「深呼吸」「整理桌面」这类和任务无关的步骤；\n' +
  '2. 第一步是这件事里 1 到 2 分钟就能做完的最小动作（比如打开那份具体的文件并找到要改的地方），让她马上能动手；\n' +
  '3. 后面的步骤按这件事真实的做法排，每步 3 到 30 分钟；给了预计时长就让各步分钟数加起来接近它，没给就按事情大小估；\n' +
  '4. 有「补充说明」时以补充说明为准（她说不对的地方一定要改掉）；有备注/原话时从里面找具体要做的内容；\n' +
  '5. 不要输出数组以外的任何文字，不要用代码块。';

const clamp = (n: number) => Math.min(120, Math.max(1, Math.round(n) || 1));
const clean = (a: unknown): Step[] =>
  (Array.isArray(a) ? a : []).map((o) => o as Record<string, unknown>).map((o) => ({ t: String(o.t ?? o.title ?? '').trim(), d: String(o.d ?? o.detail ?? '').trim(), m: clamp(Number(o.m ?? o.minutes ?? 1)) })).filter((s) => s.t);

/** 模型输出被截断或夹了别的字：先整段解析，不行就一项一项捞 {...} */
export function parseSteps(text: string): Step[] {
  const whole = clean(jsonOf(text, '['));
  if (whole.length) return whole;
  const out: unknown[] = [];
  for (const m of text.match(/\{[^{}]*\}/g) || []) { try { out.push(JSON.parse(m)); } catch { /* 这一项坏了 */ } }
  return clean(out);
}

/** 没有模型时的兜底拆法 */
function ruleSteps(goal: string, est = 0): Step[] {
  const main = est >= 15 ? Math.max(10, est - 6) : 10;
  return [
    { t: '打开要用的东西', d: `把做「${goal}」要用的文件、软件或资料打开，放在眼前`, m: 1 },
    { t: '写下第一句', d: '随便写一句开头、一个小标题，或列三个要点，不求好', m: 3 },
    { t: `专注 ${main} 分钟`, d: `只做「${goal}」里最小的一块，计时到了就停`, m: main },
    { t: '记下下一步', d: '写一句下次接着做什么，留个线头', m: 2 },
  ];
}

/** 拆的时候带给模型的上下文：从待办里找（备注/原话、预计时长、截止、分类、父任务、已拆的子任务） */
export interface StartCtx { note?: string; est?: number; due?: string; cat?: string; parent?: string; kids?: string[]; doing?: string }

const p2_ = (n: number) => String(n).padStart(2, '0');
export function ctxOf(goal: string): StartCtx {
  const g = goal.trim();
  if (!g) return {};
  const todos = getStore().todos.filter((t) => t.status === '待办');
  const t = todos.find((x) => x.title.trim() === g) || todos.find((x) => g.length >= 4 && (x.title.includes(g) || g.includes(x.title)) && x.title.length >= 4);
  if (!t) return {};
  const c: StartCtx = {};
  if (t.raw && t.raw.trim() && t.raw.trim() !== t.title.trim()) c.note = t.raw.trim().slice(0, 300);
  if (t.estMinutes) c.est = t.estMinutes;
  if (t.due) { const d = new Date(t.due); c.due = `${d.getMonth() + 1}月${d.getDate()}日${t.hasTime ? ` ${p2_(d.getHours())}:${p2_(d.getMinutes())}` : ''}${t.isDeadline ? '（截止）' : ''}`; }
  if (t.cat) c.cat = t.cat;
  if (t.parentTitle) c.parent = t.parentTitle;
  const kids = getStore().todos.filter((x) => x.parentId && (x.parentId === t.feishuId || x.parentId === t.id)).map((x) => x.title);
  if (kids.length) c.kids = kids.slice(0, 8);
  return c;
}

function ctxText(goal: string, c: StartCtx, extra = ''): string {
  const L = [`她想做：${goal}`];
  if (c.note) L.push(`备注/原话：${c.note}`);
  if (c.est) L.push(`她预计要 ${c.est} 分钟`);
  if (c.due) L.push(`日期：${c.due}`);
  if (c.cat) L.push(`分类：${c.cat}`);
  if (c.parent) L.push(`属于大任务：${c.parent}`);
  if (c.kids?.length) L.push(`已经拆出的子任务：${c.kids.join('；')}`);
  if (c.doing) L.push(`她现在的状态：${c.doing}`);
  const h = new Date(); L.push(`现在是 ${p2_(h.getHours())}:${p2_(h.getMinutes())}`);
  if (extra.trim()) L.push(`补充说明（以这个为准）：${extra.trim()}`);
  return L.join('\n');
}

export async function splitGoal(goal: string, c: StartCtx = {}, extra = '', prev: Step[] = []): Promise<{ steps: Step[]; ai: boolean }> {
  const name = charOf(getStore().settings.character).name;
  let user = ctxText(goal, c, extra);
  if (prev.length) user += `\n上一次拆成了：${prev.map((s, k) => `${k + 1}.${s.t}(${s.m}分)`).join(' ')}。她觉得不合适，请按补充说明重新拆。`;
  const t = await askText(splitPrompt(name), user, 1400).catch(() => '');
  const s = t ? parseSteps(t) : [];
  return s.length >= 2 ? { steps: s.slice(0, 6), ai: true } : { steps: ruleSteps(goal, c.est), ai: false };
}

/** 卡在某一步：再拆成 2–4 个更小的步骤 */
export async function splitSmaller(goal: string, step: Step, hards: string[], stuck: string): Promise<Step[]> {
  const name = charOf(getStore().settings.character).name;
  const t = await askText(splitPrompt(name), `${ctxText(goal, ctxOf(goal))}\n卡在这一步：${step.t}（${step.d}，${step.m} 分钟）\n困难：${hards.join('、') || '说不清'}。${stuck}\n只把这一步再拆成 2 到 4 个更小的步骤，第一步 1 分钟内能做。`, 900).catch(() => '');
  const s = t ? parseSteps(t) : [];
  if (s.length) return s.slice(0, 4);
  return [
    { t: '只做 1 分钟', d: `把「${step.t}」缩到 1 分钟能做的样子，先做这 1 分钟`, m: 1 },
    { t: '换个入口', d: hards.includes('缺资料') ? '先列出缺的资料，找一份就算数' : '先做这一步里最容易的那一小块', m: 5 },
  ];
}

export const stepsText = (steps: Step[]) => steps.map((s) => `${s.t}|${s.m}|${s.d}`).join('\n');
const p2 = (n: number) => String(n).padStart(2, '0');

export interface StartRecord {
  goal: string; startedAt: number; steps: Step[]; done: number; focusMin: number;
  hards: string[]; stuck: string; before: number; after: number; plan: string;
}

export async function pushStart(r: StartRecord): Promise<string> {
  await setLocal((x) => { (x.starts ||= []).push({ at: r.startedAt, goal: r.goal, before: r.before, after: r.after, done: r.done, total: r.steps.length }); if (x.starts.length > 200) x.starts.splice(0, x.starts.length - 200); });
  if (!fsOn()) return `记在这台电脑上了（${NO_FS}）`;
  const names = await fieldNames('start').catch(() => [] as string[]);
  const has = (n: string) => names.includes(n);
  const cmp = r.before && r.after ? `做前觉得${LEVELS[r.before - 1]}，做完${LEVELS[r.after - 1]}` : '';
  const d = new Date(r.startedAt);
  const f: Record<string, unknown> = {
    想做的事: r.goal, 日期: day0(r.startedAt), 开始时间: `${p2(d.getHours())}:${p2(d.getMinutes())}`,
    拆出的步骤: stepsText(r.steps), 完成步数: r.done, 总步数: r.steps.length, 专注分钟: r.focusMin,
    source: ME, dedup_key: `lele-start|${r.startedAt}|${Math.random().toString(36).slice(2, 8)}`,
  };
  if (r.hards.length) f.困难类型 = r.hards;
  if (r.after > 0) f.执行状态 = r.after;
  if (r.plan) f.关联计划 = r.plan;
  let stuck = r.stuck.trim();
  if (has('做前难度') || has('做后难度')) {
    if (r.before && has('做前难度')) f.做前难度 = r.before;
    if (r.after && has('做后难度')) f.做后难度 = r.after;
  } else if (cmp) stuck = `[${cmp}] ${stuck}`.trim();
  if (stuck) f.卡住的地方 = stuck;
  await createRow('start', f);
  return '写进「开个头记录」了';
}
