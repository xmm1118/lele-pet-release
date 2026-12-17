/**
 * 对话窗里的节奏卡片：「复盘今天」三句日复盘、「挑一件」早上挑一件、「开个头」拆步骤 + 每步按它的分钟数开番茄。
 * 开个头（2026-12-06 改）：拆完先进「改步骤」（改文字/分钟/做法、删、加、上下挪、写一句补充重拆），确认后一步一步走；
 * 「开始这步」先出番茄钟准备画面（预填这一步的分钟，点开始即可；勾了「记住上次」直接开始），之后每步时间到会提示下一步，可延长 5 分钟或跳过。
 * chat.ts 只做挂接：handle 前先问 rhythmText，卡片用 { t: 'rh', id } 交给 rhCardHtml，data-act 以 rh- 开头的按钮交给 rhClick。
 */
import './rhythm.css';
import { getStore, nowMs, subscribe } from '../store';
import { startPomo, stopPomo } from '../actions';
import { emit } from '../platform';
import { beginPomo, bindPrep, prepHTML, skipPrep } from '../pomoPrep';
import { esc } from '../util';
import { DAY_FIELDS, dayToday, draftDay, factsText, saveDay, todayFacts, type DayReview } from './daily';
import { candidates, pickedToday, pickToday, topToday, type Candidate } from './pick';
import { ctxOf, HARD_TYPES, LEVELS, pushStart, splitGoal, splitSmaller, type StartCtx, type Step } from './start';
import { fsOn, hm, local, NO_FS } from './fs';
import { llmReady } from './llm';
import { saveFlow } from './flows';
import { pickTip, SCENES, STARS } from './tips';

export interface ChatHost {
  push(text: string, cardId?: string): void;
  render(): void;
}
let host: ChatHost | null = null;
export function initRhythmChat(h: ChatHost) { host = h; subscribe(() => checkRuns()); }

/** 对话窗里开个头卡片的准备画面：点「开始」= 按这一步的分钟开番茄（不改默认时长） */
export function bindStartPrep(el: HTMLElement) {
  const cardOf = (box: HTMLElement) => cards.get(box.dataset.ppCard || '') as StartCard | undefined;
  bindPrep(el, (r, box) => {
    const c = cardOf(box);
    if (!c) return;
    c.prep = false; c.prepped = true;
    markRun(c, r.focus);
    void emit('pomo-began', { from: 'start' });
    rerender();
  }, (box) => { const c = cardOf(box); if (c) { c.prep = false; rerender(); } }, (r, box) => { const c = cardOf(box); if (c) { c.prepF = r.focus; c.prepB = r.brk; c.prepRem = r.remember; } });
}

/** 一步的番茄开始了：记下轮次，之后看它什么时候结束 */
function markRun(c: StartCard, min: number) {
  const p = getStore().pomo;
  c.runRound = p.round || `t${p.startedAt}`;
  c.runIdx = c.idx; c.runMin = min; c.runEnds = p.endsAt; c.timeUp = false;
  c.focusMin += min;
  const s = c.steps[c.idx];
  c.msg = `第 ${c.idx + 1} 步开始了：${s?.t || c.goal}，${min} 分钟。做不下去就点「卡住了」。`;
}
const runRoundOf = () => { const p = getStore().pomo; return p.round || `t${p.startedAt}`; };
const running = (c: StartCard) => !!c.runRound && getStore().pomo.phase === 'focus' && runRoundOf() === c.runRound;

/** 直接开始这一步（不出准备画面）：用这一步的分钟数（或 min），这次时长不改默认 */
async function goStep(c: StartCard, min?: number) {
  const s = c.steps[c.idx];
  if (!s) return;
  const m = Math.max(1, Math.min(180, Math.round(min || s.m || 1)));
  await beginPomo(m, c.prepB || getStore().settings.pomoBreak, undefined, `开个头·${s.t}`, true);
  markRun(c, m);
  void emit('pomo-began', { from: 'start' });
}

/** 每次数据变了看一眼：开个头那一轮走完（进休息/空闲）就提示下一步 */
function checkRuns() {
  let changed = false;
  for (const [, c] of cards) {
    if (c.k !== 'start' || !c.runRound || running(c)) continue;
    const p = getStore().pomo;
    const natural = p.phase === 'break' || nowMs() >= c.runEnds - 3000;
    const s = c.steps[c.runIdx];
    c.runRound = '';
    changed = true;
    if (!natural || c.stage !== 'steps' || c.idx !== c.runIdx) continue;
    c.timeUp = true;
    c.msg = '';
    const nx = c.steps[c.idx + 1];
    host?.push(`⏰ 第 ${c.idx + 1} 步「${s?.t || ''}」的 ${c.runMin} 分钟到了。${nx ? `做完了就开始下一步「${nx.t}」（${nx.m} 分钟）；` : '做完了就收个尾；'}还差一点可以再来 5 分钟。`);
  }
  if (changed) rerender();
}

type DayCard = { k: 'day'; stage: 'load' | 'ask' | 'busy' | 'draft' | 'saved' | 'dropped'; had: DayReview; draft: DayReview; mood: number; msg: string };
type PickCard = { k: 'pick'; stage: 'load' | 'list' | 'busy' | 'placed' | 'empty'; list: Candidate[]; sel: number; min: number; msg: string; what: string; already: string };
type StartCard = {
  k: 'start'; stage: 'goal' | 'busy' | 'edit' | 'steps' | 'hard' | 'end' | 'saved' | 'dropped'; goal: string; before: number; after: number;
  steps: Step[]; idx: number; done: number; focusMin: number; hards: string[]; stuck: string; startedAt: number; plan: string; msg: string; ai: boolean; flowSaved?: boolean;
  /** 改步骤：输入框名字带版本号，挪动/删/加后换号，免得重画时把旧位置的字填回来 */
  ver: number; extra: string; ctx: StartCtx;
  /** 准备画面开着；选的时长（重画时保留）；这张卡点过一次「开始」后，后面的步骤直接开始 */
  prep: boolean; prepF?: number; prepB?: number; prepRem?: boolean; prepped: boolean;
  /** 正在走的那一轮（番茄轮次 ID）、哪一步、几分钟、预计结束；timeUp = 这一步的时间到了 */
  runRound: string; runIdx: number; runMin: number; runEnds: number; timeUp: boolean;
};
type C = DayCard | PickCard | StartCard;
const cards = new Map<string, C>();
let seq = 0;
let lastStart = '';
const add = (c: C, text: string) => { const id = `rh${++seq}`; cards.set(id, c); if (c.k === 'start') lastStart = id; host?.push(text, id); return id; };
const rerender = () => host?.render();

const DAY_RE = /复盘(一下)?今天|今天的?复盘|日复盘|三句(话)?复盘|晚间复盘/;
const PICK_RE = /^(早上)?挑一件|今天(最重要的?一件|先做(哪|什么)|做什么好)|^排一件/;
const START_RE = /^(帮我|陪我)?开个头[:：\s]*([\s\S]*)$|开不了头|做不起来|动不起来|不想开始/;

const STUCK_RE = /^(我)?(有点|好|又|还是)?(卡住|卡壳)/;
/** 有正在做的开个头（拆好了步骤还没收尾） */
function startActive(): boolean {
  const c = cards.get(lastStart) as StartCard | undefined;
  return !!c && (c.stage === 'steps' || c.stage === 'hard');
}
/**
 * 「卡住了」分流（合并 rhythmA/rhythmB 时定）：番茄专注中或有正在做的开个头 → 开个头的「卡在哪儿」（那里也能递锦囊）；
 * 否则交给 rhythmB 递一条锦囊（hooks.ts rhythmChat）。chat.ts 先问这里，true 就跳过 rhythmChat。
 */
export function stuckGoesToStart(text: string): boolean {
  return STUCK_RE.test(text.trim()) && (getStore().pomo.phase === 'focus' || startActive());
}

/** 对话里认出这三种话就接手，返回 true */
export async function rhythmText(text: string): Promise<boolean> {
  const t = text.trim();
  if (!t) return false;
  if (STUCK_RE.test(t)) { stuckNow(t.replace(/^(我)?(有点|好|又|还是)?(卡住|卡壳)了?[:：，,\s]*/, '')); return true; }
  if (DAY_RE.test(t)) { void openDay(); return true; }
  if (PICK_RE.test(t)) { void openPick(); return true; }
  const m = t.match(START_RE);
  if (m) { openStart((m[2] || '').trim()); return true; }
  return false;
}

/* ───────── 三句日复盘 ───────── */
async function openDay() {
  const c: DayCard = { k: 'day', stage: 'load', had: {}, draft: {}, mood: 0, msg: '' };
  add(c, '来，三句话复盘今天。我先看看今天做了什么…');
  rerender();
  try { c.had = await dayToday(true); } catch (e) { c.msg = `读不到飞书的日复盘：${(e as Error).message}`; }
  c.mood = Number(c.had.情绪均分 || 0);
  c.stage = 'ask';
  rerender();
}

function dayHtml(c: DayCard, i: number): string {
  if (c.stage === 'saved') return `<div class="card done-card">✓ ${esc(c.msg || '写好了')}</div>`;
  if (c.stage === 'dropped') return '<div class="card done-card">先不写了</div>';
  if (c.stage === 'load') return '<div class="card"><div class="hint">正在读今天的番茄、待办和飞书里已经写的…</div></div>';
  const had = c.had.今日小确幸 || c.had.今日最大收获 || c.had.今日最大卡点;
  const facts = `<div class="hint rh-facts">今天：${esc(factsText())}</div>`;
  const moods = ['😣', '😕', '😐', '🙂', '😄'].map((e, k) => `<button class="mini ${c.mood === k + 1 ? 'on' : ''}" data-act="rh-mood" data-id="${idOf(c)}" data-v="${k + 1}">${e}</button>`).join('');
  if (c.stage === 'ask' || c.stage === 'busy') {
    return `<div class="card rh-card" data-i="${i}">
      <div class="card-title">🌙 三句日复盘</div>${facts}
      ${had ? `<div class="hint">飞书里今天已经写过一些了（${esc([c.had.今日小确幸, c.had.今日最大收获, c.had.今日最大卡点].filter(Boolean).join(' / ').slice(0, 60))}），我在它基础上改。</div>` : ''}
      <label>今天哪件事让你顺心、松了口气？<input name="good" placeholder="一句就好，可以不写"/></label>
      <label>哪里最卡、没推动？<input name="stuck" placeholder="可以不写"/></label>
      <div class="rh-row"><span>心情</span>${moods}</div>
      ${c.msg ? `<div class="hint">${esc(c.msg)}</div>` : ''}
      <div class="btns"><button class="primary" data-act="rh-day-draft" data-id="${idOf(c)}" ${c.stage === 'busy' ? 'disabled' : ''}>${c.stage === 'busy' ? '正在写草稿…' : '给我三句草稿'}</button>${had ? `<button data-act="rh-day-edit" data-id="${idOf(c)}">直接改已写的</button>` : ''}<button data-act="rh-drop" data-id="${idOf(c)}">先不写</button></div>
    </div>`;
  }
  const f = (k: (typeof DAY_FIELDS)[number], label: string, ph: string) => `<label>${label}<textarea name="${k}" rows="2" placeholder="${ph}">${esc(c.draft[k] || '')}</textarea></label>`;
  return `<div class="card rh-card" data-i="${i}">
    <div class="card-title">🌙 三句草稿（改好再写进飞书）</div>
    ${f('今日小确幸', '今天的小确幸', '一件让你嘴角上扬的小事')}
    ${f('今日最大收获', '最大的收获', '做成了什么，或想明白了什么')}
    ${f('今日最大卡点', '最大的卡点', '哪里没推动，为什么')}
    ${f('明日计划', '明天最想做的一件（可不填）', '')}
    <div class="rh-row"><span>心情</span>${moods}</div>
    ${c.msg ? `<div class="hint">${esc(c.msg)}</div>` : ''}
    <div class="btns"><button class="primary" data-act="rh-day-save" data-id="${idOf(c)}">好，写进日复盘</button><button data-act="rh-day-back" data-id="${idOf(c)}">重新问</button><button data-act="rh-drop" data-id="${idOf(c)}">不要了</button></div>
  </div>`;
}

/* ───────── 早上挑一件 ───────── */
async function openPick() {
  const c: PickCard = { k: 'pick', stage: 'load', list: [], sel: -1, min: 25, msg: '', what: '', already: '' };
  add(c, '不用从零想。从这周的重点里挑一件，我排进今天第一段空闲。');
  rerender();
  if (!fsOn()) { c.stage = 'empty'; c.msg = `${NO_FS}（项目和计划都在飞书里）。`; return rerender(); }
  try {
    const p = await pickedToday();
    if (p) c.already = p.what + (p.at ? `（${hm(new Date(p.at).getHours() * 60 + new Date(p.at).getMinutes())}）` : '');
    c.list = await candidates();
    c.stage = c.list.length ? 'list' : 'empty';
    if (!c.list.length) c.msg = '项目表里还没有写「下次番茄做什么」的项目。周日复盘时定三个重点，或者直接说一件要做的事。';
  } catch (e) {
    c.stage = 'empty';
    c.msg = `读不到飞书：${(e as Error).message}`;
  }
  rerender();
}

function pickHtml(c: PickCard, i: number): string {
  if (c.stage === 'load') return '<div class="card"><div class="hint">正在读本周重点…</div></div>';
  if (c.stage === 'empty') return `<div class="card"><div class="hint">${esc(c.msg)}</div></div>`;
  if (c.stage === 'placed') {
    return `<div class="card rh-card" data-i="${i}"><div class="card-title">☀️ ${esc(c.msg)}</div>
      <div class="btns"><button class="primary" data-act="rh-go" data-id="${idOf(c)}">现在就开始</button><button data-act="rh-pick-start" data-id="${idOf(c)}">卡住了，陪我开个头</button></div></div>`;
  }
  const focus = c.list.some((x) => x.focus);
  const rows = c.list.map((x, k) => `<button class="rh-opt ${c.sel === k ? 'on' : ''}" data-act="rh-pick-sel" data-id="${idOf(c)}" data-v="${k}"><b>${esc(x.what || '（还没写下次番茄做什么）')}</b><small>${esc(x.proj.name)}${x.proj.block ? ` · 卡点：${esc(x.proj.block.slice(0, 30))}` : ''}</small></button>`).join('');
  const sel = c.list[c.sel];
  return `<div class="card rh-card" data-i="${i}">
    <div class="card-title">☀️ 今天最重要的一件${focus ? '（本周重点）' : '（在推的项目）'}</div>
    ${c.already ? `<div class="hint">今天已经挑过：${esc(c.already)}。还想再排一件也可以。</div>` : ''}
    <div class="rh-opts">${rows}</div>
    ${sel ? `<label>具体做什么<input name="what${c.sel}" value="${esc(sel.what)}" placeholder="一句话，第一步越小越好"/></label>
    <div class="rh-row"><span>大概多久</span>${[25, 50, 90].map((m) => `<button class="mini ${c.min === m ? 'on' : ''}" data-act="rh-pick-min" data-id="${idOf(c)}" data-v="${m}">${m} 分</button>`).join('')}</div>` : ''}
    ${c.msg ? `<div class="hint">${esc(c.msg)}</div>` : ''}
    <div class="btns"><button class="primary" data-act="rh-pick-go" data-id="${idOf(c)}" ${!sel || c.stage === 'busy' ? 'disabled' : ''}>${c.stage === 'busy' ? '正在排…' : '排进第一段空闲'}</button><button data-act="rh-drop" data-id="${idOf(c)}">先不排</button></div>
  </div>`;
}

/* ───────── 开个头 ───────── */
function openStart(goal: string, plan = '') {
  const g = goal || topToday();
  const c: StartCard = { k: 'start', stage: 'goal', goal: g, before: 0, after: 0, steps: [], idx: 0, done: 0, focusMin: 0, hards: [], stuck: '', startedAt: nowMs(), plan, msg: '', ai: false,
    ver: 0, extra: '', ctx: {}, prep: false, prepped: false, runRound: '', runIdx: -1, runMin: 0, runEnds: 0, timeUp: false };
  add(c, '开不了头很正常。先说想做什么，我帮你拆出第一步。');
  rerender();
}

/** 番茄里点「卡住了」：有正在开的头就转到「遇到困难」；没有就用番茄的任务新开一个 */
function stuckNow(note: string) {
  const c = cards.get(lastStart) as StartCard | undefined;
  if (c && (c.stage === 'steps' || c.stage === 'hard')) {
    c.stage = 'hard';
    if (note) c.stuck = note;
    host?.push('没关系，卡住很正常。卡在哪儿了？');
    return rerender();
  }
  const task = getStore().pomo.task.replace(/^开个头·/, '');
  openStart(task || topToday());
}

const lv = (c: StartCard, key: 'before' | 'after') => LEVELS.map((l, k) => `<button class="mini ${c[key] === k + 1 ? 'on' : ''}" data-act="rh-lv" data-f="${key}" data-id="${idOf(c)}" data-v="${k + 1}">${l}</button>`).join('');

function startHtml(c: StartCard, i: number): string {
  const id = idOf(c);
  if (c.stage === 'saved') return `<div class="card done-card">✓ ${esc(c.msg)}${c.steps.length && !c.flowSaved ? ` <button class="mini" data-act="rh-flow" data-id="${id}">💾 好用的做法存成流程</button>` : ''}</div>`;
  if (c.stage === 'dropped') return '<div class="card done-card">先放下了</div>';
  if (c.stage === 'goal' || (c.stage === 'busy' && !c.steps.length)) {
    return `<div class="card rh-card" data-i="${i}">
      <div class="card-title">🧱 开个头</div>
      <label>想做的事<input name="goal" value="${esc(c.goal)}" placeholder="比如：改论文第三节"/></label>
      <label>补充一句（可不填）<input name="extra0" value="${esc(c.extra)}" placeholder="比如：只有 30 分钟；先改图不查文献；已经写了一半"/></label>
      <div class="rh-row"><span>现在觉得会</span>${lv(c, 'before')}</div>
      ${!llmReady() ? '<div class="hint">没填硅基流动的 Key，先用通用拆法（设置 → 语音和生图 填上就能按事情拆）。</div>' : ''}
      ${c.msg ? `<div class="hint">${esc(c.msg)}</div>` : ''}
      <div class="btns"><button class="primary" data-act="rh-split" data-id="${id}" ${c.stage === 'busy' ? 'disabled' : ''}>${c.stage === 'busy' ? '正在拆…' : '帮我拆第一步'}</button><button data-act="rh-drop" data-id="${id}">算了</button></div>
    </div>`;
  }
  if (c.stage === 'edit' || (c.stage === 'busy' && c.steps.length)) return editHtml(c, i, id);
  const list = c.steps.map((s, k) => `<li class="${k < c.idx ? 'is-done' : k === c.idx ? 'rh-cur' : ''}"><b>${k + 1}. ${esc(s.t)}</b> <small>${s.m} 分</small>${k === c.idx && s.d ? `<div class="hint">${esc(s.d)}</div>` : ''}</li>`).join('');
  const p = getStore().pomo;
  const pomoOn = p.phase === 'focus';
  if (c.stage === 'hard') {
    return `<div class="card rh-card" data-i="${i}">
      <div class="card-title">🧱 卡在「${esc(c.steps[c.idx]?.t || c.goal)}」</div>
      <div class="rh-row rh-wrap">${HARD_TYPES.map((h) => `<button class="mini ${c.hards.includes(h) ? 'on' : ''}" data-act="rh-hard" data-id="${id}" data-v="${esc(h)}">${h}</button>`).join('')}</div>
      <label>卡在哪儿（可以不写）<input name="stuck" value="${esc(c.stuck)}" placeholder="说说卡住的地方"/></label>
      ${c.msg ? `<div class="hint">${esc(c.msg)}</div>` : ''}
      <div class="btns"><button class="primary" data-act="rh-smaller" data-id="${id}">再拆小一点</button><button data-act="rh-skip" data-id="${id}">跳过这步</button><button data-act="rh-back" data-id="${id}">接着做</button><button data-act="rh-tip" data-id="${id}">🎒 递条锦囊</button></div>
    </div>`;
  }
  if (c.stage === 'end') {
    const cmp = c.before ? `<div class="hint">做前你觉得「${LEVELS[c.before - 1]}」${c.after ? `，做完是「${LEVELS[c.after - 1]}」${c.after > c.before ? ' —— 比想的容易 🎉' : c.after < c.before ? ' —— 确实不容易，开了头就算数' : ''}` : ''}</div>` : '';
    const hist = (local().starts || []).filter((x) => x.before && x.after);
    const better = hist.filter((x) => x.after > x.before).length;
    return `<div class="card rh-card" data-i="${i}">
      <div class="card-title">🧱 收个尾：完成 ${c.done} / ${c.steps.length} 步${c.focusMin ? `，专注 ${c.focusMin} 分钟` : ''}</div>
      <div class="rh-row"><span>做完觉得</span>${lv(c, 'after')}</div>${cmp}
      ${hist.length >= 3 ? `<div class="hint">之前 ${hist.length} 次开个头里，有 ${better} 次做完比做前觉得容易。</div>` : ''}
      ${c.msg ? `<div class="hint">${esc(c.msg)}</div>` : ''}
      <div class="btns"><button class="primary" data-act="rh-start-save" data-id="${id}">记下</button>${c.steps.length && !c.flowSaved ? `<button data-act="rh-flow" data-id="${id}" title="这次的拆法好用，存进流程库，下次在「乐乐面板 → 工具箱 → 流程」一步一计时">💾 存成流程</button>` : ''}<button data-act="rh-back" data-id="${id}">还要接着做</button></div>
    </div>`;
  }
  const cur = c.steps[c.idx];
  const nx = c.steps[c.idx + 1];
  let btns = '';
  let prep = '';
  if (!cur) btns = `<button data-act="rh-edit" data-id="${id}">✏️ 改步骤 / 加一步</button><button class="primary" data-act="rh-end" data-id="${id}">收尾</button>`;
  else if (running(c)) btns = `<button class="primary" data-act="rh-step-done" data-id="${id}">这步做完了</button><button data-act="rh-stuck" data-id="${id}">卡住了</button><button data-act="rh-skip-step" data-id="${id}">跳过这步</button>`;
  else if (c.timeUp) btns = `<button class="primary" data-act="rh-next-go" data-id="${id}">${nx ? `✓ 做完了，开始下一步（${nx.m} 分）` : '✓ 做完了，收尾'}</button><button data-act="rh-more" data-id="${id}">再来 5 分钟</button>${nx ? `<button data-act="rh-step-done" data-id="${id}">做完了，先歇会</button>` : ''}<button data-act="rh-skip-step" data-id="${id}">跳过这步</button><button data-act="rh-stuck" data-id="${id}">卡住了</button>`;
  else if (c.prep) prep = prepHTML('pp-chat', `🍅 第 ${c.idx + 1} 步：${cur.t}`, { focus: c.prepF || cur.m, brk: c.prepB, rem: c.prepRem, task: `开个头·${cur.t}`, keep: true, card: id, go: '开始这一步' });
  else btns = `${pomoOn ? '' : `<button class="primary" data-act="rh-pomo" data-id="${id}">▶ 开始这步（${cur.m} 分钟）</button>`}<button data-act="rh-step-done" data-id="${id}">这步做完了</button><button data-act="rh-stuck" data-id="${id}">卡住了</button><button data-act="rh-edit" data-id="${id}">✏️ 改步骤</button><button data-act="rh-end" data-id="${id}">收尾</button>`;
  const head = running(c) ? `<div class="hint">第 ${c.idx + 1} 步专注中（${c.runMin} 分钟，倒计时看下面的番茄条）</div>` : c.timeUp ? `<div class="hint">⏰ 第 ${c.idx + 1} 步的时间到了</div>` : pomoOn && cur ? `<div class="hint">现在有一轮番茄在走（${esc(p.task || '专注')}），这一步可以直接做，做完点「这步做完了」。</div>` : '';
  return `<div class="card rh-card" data-i="${i}">
    <div class="card-title">🧱 ${esc(c.goal)}${c.ai ? '' : '（通用拆法）'}</div>
    <ol class="rh-steps">${list}</ol>${head}
    ${c.msg ? `<div class="hint">${esc(c.msg)}</div>` : ''}
    ${prep}${btns ? `<div class="btns">${btns}</div>` : ''}
  </div>`;
}

/** 改步骤：每步的文字、分钟、做法都能改，删 / 加 / 上下挪；写一句补充可以让模型重拆 */
function editHtml(c: StartCard, i: number, id: string): string {
  const v = c.ver;
  const busy = c.stage === 'busy';
  const n = c.steps.length;
  const total = c.steps.reduce((a, s) => a + (s.m || 0), 0);
  const rows = c.steps.map((s, k) => `<li class="rh-ei${k < c.done ? ' is-done' : ''}">
      <div class="rh-er"><span class="rh-en">${k + 1}</span><input class="rh-et" name="s${v}t${k}" value="${esc(s.t)}" placeholder="这一步做什么"/><input class="rh-em" type="number" min="1" max="120" name="s${v}m${k}" value="${s.m}"/><small>分</small>
      <button class="mini" data-act="rh-up" data-id="${id}" data-k="${k}" ${k === 0 ? 'disabled' : ''} title="上移">↑</button><button class="mini" data-act="rh-down" data-id="${id}" data-k="${k}" ${k === n - 1 ? 'disabled' : ''} title="下移">↓</button><button class="mini" data-act="rh-del" data-id="${id}" data-k="${k}" ${n <= 1 ? 'disabled' : ''} title="删掉这步">✕</button></div>
      <input class="rh-ed" name="s${v}d${k}" value="${esc(s.d)}" placeholder="具体怎么做（可不填）"/></li>`).join('');
  return `<div class="card rh-card rh-editcard" data-i="${i}">
    <div class="card-title">🧱 ${esc(c.goal)}${c.ai ? '' : '（通用拆法）'} · 先看看拆得对不对</div>
    <div class="hint">每一步的文字、分钟、做法都能改，也能删、加、上下挪。共 ${n} 步，约 ${total} 分钟。</div>
    <ol class="rh-edit">${rows}</ol>
    <div class="btns"><button data-act="rh-add" data-id="${id}">＋ 加一步</button></div>
    <label>不对的话补充一句，我按它重新拆<input name="x${v}" value="${esc(c.extra)}" placeholder="比如：不用查文献，先改第 3 张图；只有 30 分钟"/></label>
    ${c.msg ? `<div class="hint">${esc(c.msg)}</div>` : ''}
    <div class="btns"><button class="primary" data-act="rh-edit-ok" data-id="${id}" ${busy ? 'disabled' : ''}>就这样，${c.done || c.idx ? '接着做' : '开始第一步'}</button><button data-act="rh-resplit" data-id="${id}" ${busy ? 'disabled' : ''}>${busy ? '正在重拆…' : '整个重新拆'}</button><button data-act="rh-drop" data-id="${id}">算了</button></div>
  </div>`;
}

/** 把改步骤里输入框的字读回卡片（每次点按钮前先读，免得重画丢字） */
function syncEdit(c: StartCard, box: Element | null) {
  if (!box || c.stage !== 'edit') return;
  const v = c.ver;
  c.steps = c.steps.map((s, k) => {
    const t = (box.querySelector(`[name="s${v}t${k}"]`) as HTMLInputElement | null)?.value;
    const m = (box.querySelector(`[name="s${v}m${k}"]`) as HTMLInputElement | null)?.value;
    const d = (box.querySelector(`[name="s${v}d${k}"]`) as HTMLInputElement | null)?.value;
    return { t: t == null ? s.t : t.trim(), m: m == null ? s.m : Math.max(1, Math.min(120, Math.round(Number(m)) || s.m || 1)), d: d == null ? s.d : d.trim() };
  });
  const x = (box.querySelector(`[name="x${v}"]`) as HTMLInputElement | null)?.value;
  if (x != null) c.extra = x.trim();
}

function idOf(c: C): string {
  for (const [k, v] of cards) if (v === c) return k;
  return '';
}

export function rhCardHtml(id: string, i: number): string {
  const c = cards.get(id);
  if (!c) return '';
  return c.k === 'day' ? dayHtml(c, i) : c.k === 'pick' ? pickHtml(c, i) : startHtml(c, i);
}

const val = (box: Element | null, name: string) => ((box?.querySelector(`[name="${name}"]`) as HTMLInputElement | null)?.value || '').trim();

/** rh- 开头的按钮；处理了返回 true */
export async function rhClick(b: HTMLButtonElement): Promise<boolean> {
  const act = b.dataset.act || '';
  if (!act.startsWith('rh-')) return false;
  if (act === 'rh-stuck' && !b.dataset.id) { stuckNow(''); return true; }
  if (act === 'rh-start-todo') { openStart(b.dataset.title || ''); return true; }
  const c = cards.get(b.dataset.id || '');
  if (!c) return true;
  const box = b.closest('.card');
  if (act === 'rh-drop') { if (c.k === 'pick') { c.stage = 'empty'; c.msg = '先不排了，想排的时候说「挑一件」。'; } else c.stage = 'dropped'; rerender(); return true; }

  if (c.k === 'day') {
    if (act === 'rh-mood') c.mood = Number(b.dataset.v);
    if (act === 'rh-day-edit') { c.draft = { ...c.had }; c.stage = 'draft'; }
    if (act === 'rh-day-back') c.stage = 'ask';
    if (act === 'rh-day-draft') {
      const ans = { good: val(box, 'good'), stuck: val(box, 'stuck') };
      c.stage = 'busy';
      rerender();
      c.draft = await draftDay(ans, c.had);
      c.msg = '';
      c.stage = 'draft';
    }
    if (act === 'rh-day-save') {
      const r: DayReview = {};
      for (const k of DAY_FIELDS) if (k !== '情绪均分') r[k] = val(box, k);
      if (c.mood) r.情绪均分 = String(c.mood);
      if (!r.今日小确幸 && !r.今日最大收获 && !r.今日最大卡点) { c.msg = '三句里至少写一句～'; rerender(); return true; }
      c.draft = r;
      try {
        c.msg = await saveDay(r);
        c.stage = 'saved';
        host?.push('今天就到这儿，辛苦啦。');
      } catch (e) {
        c.msg = `没写进去：${(e as Error).message}`;
      }
    }
    rerender();
    return true;
  }

  if (c.k === 'pick') {
    if (act === 'rh-pick-sel') c.sel = Number(b.dataset.v);
    if (act === 'rh-pick-min') c.min = Number(b.dataset.v);
    if (act === 'rh-pick-go') {
      const x = c.list[c.sel];
      const what = val(box, `what${c.sel}`) || x?.what || '';
      if (!x || !what) { c.msg = '写一句具体做什么'; rerender(); return true; }
      c.stage = 'busy';
      rerender();
      try {
        const r = await pickToday(x.proj, what, c.min);
        c.what = what;
        c.msg = r.msg;
        c.stage = 'placed';
      } catch (e) {
        c.msg = (e as Error).message;
        c.stage = 'list';
      }
    }
    if (act === 'rh-go') {
      await startPomo(c.min, c.what);
      host?.push(`开始专注「${c.what}」${c.min} 分钟，加油～`);
    }
    if (act === 'rh-pick-start') openStart(c.what, c.what);
    rerender();
    return true;
  }

  // 开个头
  syncEdit(c, box);
  if (act === 'rh-lv') { c[b.dataset.f === 'after' ? 'after' : 'before'] = Number(b.dataset.v); }
  if (act === 'rh-split') {
    c.goal = val(box, 'goal') || c.goal;
    c.extra = val(box, 'extra0') || c.extra;
    if (!c.goal) { c.msg = '先写一句想做什么'; rerender(); return true; }
    c.stage = 'busy';
    c.startedAt = nowMs();
    c.ctx = ctxOf(c.goal);
    rerender();
    const r = await splitGoal(c.goal, c.ctx, c.extra);
    c.steps = r.steps; c.ai = r.ai; c.idx = 0; c.done = 0; c.ver++; c.stage = 'edit';
    c.msg = r.ai ? '' : (llmReady() ? '模型这次没给出能用的拆法，先给你通用的几步，可以自己改，或写一句补充再拆。' : '');
  }
  // 改步骤
  const k = Number(b.dataset.k);
  if (act === 'rh-up' && k > 0) { [c.steps[k - 1], c.steps[k]] = [c.steps[k], c.steps[k - 1]]; c.ver++; }
  if (act === 'rh-down' && k < c.steps.length - 1) { [c.steps[k + 1], c.steps[k]] = [c.steps[k], c.steps[k + 1]]; c.ver++; }
  if (act === 'rh-del' && c.steps.length > 1) { c.steps.splice(k, 1); if (k < c.idx) c.idx--; if (k < c.done) c.done--; c.ver++; }
  if (act === 'rh-add') { c.steps.push({ t: '', d: '', m: 10 }); c.ver++; }
  if (act === 'rh-edit') { c.stage = 'edit'; c.prep = false; c.msg = ''; c.ver++; }
  if (act === 'rh-resplit') {
    c.stage = 'busy';
    c.msg = '';
    rerender();
    const r = await splitGoal(c.goal, c.ctx, c.extra, c.steps.filter((x) => x.t));
    c.steps = r.steps; c.ai = r.ai; c.idx = 0; c.done = 0; c.ver++; c.stage = 'edit';
    c.msg = r.ai ? '重新拆好了，再看看。' : '模型这次没拆出来，先给你通用的几步，可以自己改。';
  }
  if (act === 'rh-edit-ok') {
    const kept = c.steps.filter((x) => x.t);
    if (!kept.length) { c.msg = '至少留一步～'; rerender(); return true; }
    c.steps = kept;
    c.idx = Math.min(c.idx, c.steps.length); c.done = Math.min(c.done, c.steps.length);
    c.stage = c.idx >= c.steps.length ? 'end' : 'steps'; c.msg = ''; c.ver++;
  }
  // 一步一步走
  if (act === 'rh-pomo') {
    const s = c.steps[c.idx];
    if (s) {
      // 第一次：先出准备画面（预填这一步的分钟）；勾了「记住上次」或这张卡已经开始过，直接开始
      if (skipPrep() || c.prepped) await goStep(c);
      else { c.prep = true; c.prepF = s.m; c.msg = ''; }
    }
  }
  const advance = (didIt: boolean) => {
    if (didIt) c.done = Math.min(c.steps.length, c.done + 1);
    c.idx = Math.min(c.steps.length, c.idx + 1);
    c.timeUp = false; c.prep = false;
    c.msg = c.idx >= c.steps.length ? '都做完了！收个尾吧。' : `好，下一步：${c.steps[c.idx].t}（${c.steps[c.idx].m} 分钟）。`;
    if (c.idx >= c.steps.length) c.stage = 'end';
  };
  if (act === 'rh-step-done') {
    if (running(c)) { c.runRound = ''; await stopPomo(); }
    advance(true);
  }
  if (act === 'rh-next-go') {
    advance(true);
    if (c.stage === 'steps') await goStep(c);
  }
  if (act === 'rh-more') { c.timeUp = false; await goStep(c, 5); }
  if (act === 'rh-skip-step') {
    if (running(c)) { c.runRound = ''; await stopPomo(); }
    advance(false);
  }
  if (act === 'rh-stuck') { c.stage = 'hard'; c.msg = ''; }
  if (act === 'rh-hard') { const h = b.dataset.v || ''; c.hards = c.hards.includes(h) ? c.hards.filter((x) => x !== h) : [...c.hards, h]; }
  if (act === 'rh-smaller') {
    c.stuck = val(box, 'stuck');
    const s = c.steps[c.idx];
    if (s) {
      c.msg = '正在拆小…';
      rerender();
      const smaller = await splitSmaller(c.goal, s, c.hards, c.stuck);
      c.steps.splice(c.idx, 1, ...smaller);
    }
    c.msg = '拆小了，先做第一小步。';
    c.stage = 'steps';
  }
  if (act === 'rh-skip') { c.stuck = val(box, 'stuck') || c.stuck; c.idx = Math.min(c.steps.length, c.idx + 1); c.stage = c.idx >= c.steps.length ? 'end' : 'steps'; c.msg = ''; }
  if (act === 'rh-back') { if (c.stage === 'hard') c.stuck = val(box, 'stuck') || c.stuck; c.stage = 'steps'; c.msg = ''; }
  if (act === 'rh-end') { c.stage = 'end'; c.msg = ''; }
  if (act === 'rh-tip') {
    // 卡住时递一条锦囊（rhythmB 锦囊库，场景「卡住了钻牛角尖时」）；用完在对话里说「好用」「没用」调星
    c.stuck = val(box, 'stuck') || c.stuck;
    try {
      const tip = await pickTip(SCENES[2]);
      host?.push(tip ? `🎒 试试这个锦囊「${tip.name}」${tip.stars ? ' ' + STARS[tip.stars - 1] : ''}\n${tip.how}${tip.minutes ? `（约 ${tip.minutes} 分钟）` : ''}\n用完跟我说「好用」或「没用」。` : '锦囊库里还没有锦囊，去「乐乐面板 → 工具箱 → 锦囊」加一个？');
    } catch (e) {
      host?.push(`拿不到锦囊：${(e as Error).message}`);
    }
  }
  if (act === 'rh-flow') {
    // 好用的拆法存成流程（rhythmB flows.ts saveFlow）
    try {
      const f = await saveFlow(c.goal, c.steps.map((x) => ({ title: x.t, minutes: x.m, detail: x.d })), { source: '开个头' });
      c.flowSaved = true;
      host?.push(`存进流程库了：「${f.name}」${f.steps.length} 步。下次右键 → 📋 打开面板 → 🧰 工具箱 → 流程，一步一计时。`);
    } catch (e) {
      host?.push(`没存成流程：${(e as Error).message}`);
    }
  }
  if (act === 'rh-start-save') {
    try {
      c.msg = await pushStart({ goal: c.goal, startedAt: c.startedAt, steps: c.steps, done: c.done, focusMin: c.focusMin, hards: c.hards, stuck: c.stuck, before: c.before, after: c.after, plan: c.plan });
      c.stage = 'saved';
    } catch (e) {
      c.msg = `没写进去：${(e as Error).message}`;
    }
  }
  rerender();
  return true;
}

/** 对话窗底部番茄条上的「卡住了」 */
export const pomoStuckBtn = () => (getStore().pomo.phase === 'focus' ? '<button data-act="rh-stuck">卡住了</button>' : '');
/** 待办列表每行旁边的「开个头」 */
export const startTodoBtn = (title: string) => `<button class="mini" data-act="rh-start-todo" data-title="${esc(title)}">开个头</button>`;
export const RHYTHM_HELP: Array<[string, string]> = [
  ['复盘今天', '读今天的番茄和完成的待办，问两句，给三句草稿，点好才写进飞书日复盘'],
  ['挑一件', '从本周重点项目的「下次番茄做什么」挑一件，排进今天第一段空闲'],
  ['开个头：改论文第三节', '做不起来时拆成几步（能改、删、加、挪、重拆），每步按它的分钟开番茄，时间到提示下一步，卡住了再拆小'],
];
export { todayFacts };
