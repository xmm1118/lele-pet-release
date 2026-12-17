/**
 * 聊天模式（2026-12-15）：桌宠窗口里不定时弹的小问题卡。样式照 Claude Code 的 ask_user_question：
 * 顶上一排题目标签（☐ 心情 ☐ 晚饭 ✔ 提交），每题 3 个选项（可多选的题打 [✓]）+「自己说…」输入框，回车选、↑↓ 移动、Tab 换题、Esc 跳过。
 * 提交后角色回一句（有大模型用大模型，没有用模板），问答写进聊天记录（store.chatLog，对话窗打开时接在前面）；
 * 涉及心情 / 喝水 / 待办 / 记一餐 / 记账的，只给按钮，她点了才走现有识别（交给对话窗出确认卡，或心情日记）。
 * pet.ts 只调一次 installChatq(root, host)。话题和规则在 topics.ts（纯函数，有测试）。
 */
import './chatq.css';
import { getStore, mutate, nowMs, type ChatLogItem } from '../store';
import { esc } from '../util';
import { listen } from '../platform';
import { onMonitorTick } from '../monitor';
import { gateBusy, gateMark, gateOpen } from '../rhythm/gate';
import { rb } from '../rhythm/base';
import { llmReady, askText } from '../rhythm/llm';
import { addMood, parseMood, FACES } from '../rhythm/mood';
import { parseRules } from '../assistant/parser';
import { answerLine, blockReason, makeTopic, moodOf, nextDelay, pickQuestions, templateReply, type Answer, type Question } from './topics';

export interface ChatqHost {
  say(text: string, ms?: number): void;
  /** 桌宠现在能弹东西吗（没菜单、没拖、没别的卡、没缩成胶囊） */
  canShow(): boolean;
  toChat(text: string): Promise<void>;
  focus(task: string): Promise<void>;
  charId(): string;
  charName(): string;
}

type Act = { label: string; run: () => Promise<string | void> | string | void };

let host: ChatqHost;
let box: HTMLDivElement;
let phase: '' | 'ask' | 'reply' = '';
let qs: Question[] = [];
let ans: { picked: Set<number>; free: string }[] = [];
let tab = 0;
let cur = 0;
let replyText = '';
let acts: Act[] = [];
let lastTouch = 0;
let fullscreen = false;
let idleSec = 0;

const cfg = () => ({ on: true, freq: 'mid' as const, off: [] as string[], ...(getStore().settings.chatq || {}) });
const st = () => getStore().chatq || {};

export function installChatq(el: HTMLElement, h: ChatqHost) {
  host = h;
  box = document.createElement('div');
  box.className = 'rb-pop cq';
  box.hidden = true;
  (el.querySelector('#petRoot') || el).appendChild(box);
  box.addEventListener('click', onClick);
  box.addEventListener('input', onInput);
  box.addEventListener('keydown', onKey);
  void listen<boolean>('autohide', (v) => { fullscreen = !!v; if (v && phase) close(); });
  onMonitorTick((x) => { idleSec = x.idle; });
  gateBusy('chatq', () => phase !== '');
  setInterval(() => void tick(), 30_000);
  setTimeout(() => void tick(), 15_000);
  // 本地预览 / 自检：__chatq.force() 立刻弹一张；force(n) 指定题数
  (window as unknown as { __chatq: unknown }).__chatq = {
    force: (n?: number, topics?: string[]) => show(n, topics),
    state: () => ({ phase, tab, qs, replyText, acts: acts.map((a) => a.label), block: block() }),
    submit: () => submit(),
  };
}

function block(): string {
  const d = getStore();
  const n = new Date();
  return blockReason({
    on: cfg().on !== false, now: n.getTime(), hour: n.getHours() + n.getMinutes() / 60, snooze: st().snooze,
    pomoPhase: d.pomo.phase, flowRunning: !!rb(d).run, fullscreen, chatAt: d.chatAt, idleSec,
  });
}

async function tick() {
  if (phase === 'ask' && nowMs() - lastTouch > 3 * 60_000) { close(); return; } // 3 分钟没理就收起来，当没问
  if (phase === 'reply' && nowMs() - lastTouch > 25_000) { close(); return; }
  if (phase) return;
  const s = st();
  if (!s.nextAt) { await mutate((d) => { d.chatq = { ...(d.chatq || {}), nextAt: nowMs() + nextDelay(cfg().freq) }; }); return; }
  if (nowMs() < s.nextAt || block() || !host.canShow() || !gateOpen('chatq')) return;
  if (!show()) await mutate((d) => { d.chatq = { ...(d.chatq || {}), nextAt: nowMs() + nextDelay(cfg().freq) }; });
}

function show(n?: number, topics?: string[]): boolean {
  const d = getStore();
  const c = cfg();
  const ctx = {
    now: new Date(), charId: host.charId(), off: c.off || [], recent: st().recent || [],
    todos: d.todos.filter((t) => t.status === '待办' && !t.trial).sort((a, b) => (a.due ?? 9e15) - (b.due ?? 9e15)).map((t) => ({ id: t.id, title: t.title })),
  };
  // 自检 / 预览：force(n, ['mood','dinner']) 直接出这几个话题
  const list = topics ? topics.map((id) => makeTopic(id, ctx)).filter((q): q is Question => !!q).slice(0, n || 3) : pickQuestions(ctx);
  if (!list.length) return false;
  qs = list.slice(0, 3);
  ans = qs.map(() => ({ picked: new Set<number>(), free: '' }));
  tab = 0;
  cur = 0;
  phase = 'ask';
  lastTouch = nowMs();
  gateMark();
  const at = nowMs();
  void mutate((dd) => {
    const r = [...(dd.chatq?.recent || []), ...qs.map((q) => ({ id: q.topic, at }))].filter((x) => at - x.at < 2 * 86400_000).slice(-40);
    dd.chatq = { ...(dd.chatq || {}), recent: r, nextAt: at + nextDelay(cfg().freq) };
  });
  paint();
  return true;
}

function close() {
  phase = '';
  acts = [];
  box.hidden = true;
  box.innerHTML = '';
}

const label = (q: Question) => ({ mood: '心情', water: '喝水', lunch: '午饭', ate: '吃饭', dinner: '晚饭', one: '一件事', rest: '休息', joy: '小确幸', sleep: '睡觉', chat: '闲聊' } as Record<string, string>)[q.topic] || '小问题';
const answered = (i: number) => ans[i].picked.size > 0 || !!ans[i].free.trim();

function paint() {
  if (!phase) { box.hidden = true; return; }
  box.hidden = false;
  if (phase === 'reply') {
    box.innerHTML = `<div class="cq-reply"><b>${esc(host.charName())}</b><span>${esc(replyText || '…')}</span></div>
      <div class="cq-acts">${acts.map((a, i) => `<button data-cq="act" data-i="${i}">${esc(a.label)}</button>`).join('')}<button class="primary" data-cq="ok">好的</button></div>`;
    return;
  }
  const n = qs.length;
  const tabs = qs.map((q, i) => `<button class="cq-tab ${i === tab ? 'on' : ''} ${answered(i) ? 'done' : ''}" data-cq="tab" data-i="${i}">${answered(i) ? '☒' : '☐'} ${esc(label(q))}</button>`).join('')
    + `<button class="cq-tab ${tab === n ? 'on' : ''}" data-cq="tab" data-i="${n}">✔ 提交</button>`;
  let main = '';
  if (tab < n) {
    const q = qs[tab];
    const a = ans[tab];
    const rows = q.opts.map((o, k) => {
      const on = a.picked.has(k);
      return `<li><button class="cq-opt ${cur === k ? 'cur' : ''} ${on ? 'on' : ''}" data-cq="opt" data-k="${k}"><span class="cq-c">${cur === k ? '❯' : ''}</span><span class="cq-n">${k + 1}.</span>${q.multi ? `<span class="cq-box">[${on ? '✓' : ' '}]</span>` : ''}<span class="cq-t">${esc(o)}</span></button></li>`;
    }).join('');
    main = `<div class="cq-q">${esc(q.q)}${q.multi ? '<small>（可多选）</small>' : ''}</div>
      <ol class="cq-opts">${rows}<li><div class="cq-opt cq-freerow ${cur === 3 ? 'cur' : ''}"><span class="cq-c">${cur === 3 ? '❯' : ''}</span><span class="cq-n">4.</span><input class="cq-free" data-cq="free" value="${esc(a.free)}" placeholder="自己说…" autocomplete="off"/></div></li></ol>
      <div class="cq-hint">回车选择 · ↑↓ 移动 · Tab 换题 · Esc 跳过</div>
      <div class="cq-btns"><button data-cq="skipq">跳过这题</button><button class="primary" data-cq="next">${n === 1 ? '提交' : tab === n - 1 ? '看一眼再提交' : '下一题'}</button></div>`;
  } else {
    const list = qs.map((q, i) => `<li><span>${esc(q.q)}</span><b>${answered(i) ? esc([...ans[i].picked].sort().map((k) => q.opts[k]).concat(ans[i].free.trim() ? [ans[i].free.trim()] : []).join('、')) : '<i>跳过</i>'}</b></li>`).join('');
    main = `<div class="cq-q">就这样回答？</div><ul class="cq-review">${list}</ul>
      <div class="cq-btns"><button data-cq="skip">都跳过</button><button class="primary" data-cq="submit">提交</button></div>
      <div class="cq-snooze"><button data-cq="snooze" data-m="60">1 小时内别问</button><button data-cq="snooze" data-m="today">今天别问了</button></div>`;
  }
  box.innerHTML = `<div class="cq-tabs">${tabs}<button class="cq-x" data-cq="skip" title="跳过（Esc）">✕</button></div>${main}`;
}

function pick(k: number) {
  const q = qs[tab];
  const a = ans[tab];
  if (q.multi) { if (a.picked.has(k)) a.picked.delete(k); else a.picked.add(k); cur = k; paint(); return; }
  a.picked = new Set([k]);
  cur = k;
  goTab(tab + 1); // 单选：选了直接下一题
}

function goTab(i: number) {
  tab = Math.max(0, Math.min(qs.length, i));
  cur = tab < qs.length && ans[tab].picked.size ? Math.min(...ans[tab].picked) : 0;
  // 只有一道题时选完直接提交，不用再看一眼
  if (qs.length === 1 && tab === 1 && answered(0)) { void submit(); return; }
  paint();
  if (tab < qs.length && cur === 3) focusFree();
}

const focusFree = () => setTimeout(() => (box.querySelector('.cq-free') as HTMLInputElement | null)?.focus(), 0);

async function snooze(m: string) {
  const until = m === 'today' ? (() => { const d = new Date(); d.setHours(23, 59, 0, 0); return d.getTime(); })() : nowMs() + Number(m) * 60_000;
  await mutate((d) => { d.chatq = { ...(d.chatq || {}), snooze: until }; });
  close();
  host.say(m === 'today' ? '好，今天不打扰你啦' : '好，一小时内不问你', 2500);
}

function onClick(e: MouseEvent) {
  const b = (e.target as HTMLElement).closest('[data-cq]') as HTMLElement | null;
  if (!b) return;
  e.stopPropagation();
  lastTouch = nowMs();
  const k = b.dataset.cq;
  const i = Number(b.dataset.i);
  if (k === 'tab') goTab(i);
  else if (k === 'opt') pick(Number(b.dataset.k));
  else if (k === 'free') { cur = 3; }
  else if (k === 'next') goTab(tab + 1);
  else if (k === 'skipq') { ans[tab] = { picked: new Set(), free: '' }; goTab(tab + 1); }
  else if (k === 'skip') close();
  else if (k === 'submit') void submit();
  else if (k === 'snooze') void snooze(b.dataset.m || '60');
  else if (k === 'ok') close();
  else if (k === 'act') void runAct(i);
}

function onInput(e: Event) {
  const t = e.target as HTMLInputElement;
  if (t.dataset.cq !== 'free' || tab >= qs.length) return;
  lastTouch = nowMs();
  ans[tab].free = t.value;
  cur = 3;
  const tb = box.querySelectorAll<HTMLElement>('.cq-tab')[tab];
  if (tb) { tb.classList.toggle('done', answered(tab)); tb.textContent = `${answered(tab) ? '☒' : '☐'} ${label(qs[tab])}`; }
}

function onKey(e: KeyboardEvent) {
  if (phase !== 'ask' || e.isComposing) return;
  lastTouch = nowMs();
  const inFree = (e.target as HTMLElement).classList?.contains('cq-free');
  if (e.key === 'Escape') { e.preventDefault(); close(); return; }
  if (e.key === 'Tab') { e.preventDefault(); goTab(tab + (e.shiftKey ? -1 : 1)); return; }
  if (tab >= qs.length) { if (e.key === 'Enter') { e.preventDefault(); void submit(); } return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    cur = (cur + (e.key === 'ArrowDown' ? 1 : 3)) % 4;
    paint();
    if (cur === 3) focusFree();
    return;
  }
  if (e.key === 'Enter') {
    e.preventDefault();
    if (inFree || cur === 3) goTab(tab + 1);
    else pick(cur);
    return;
  }
  if (!inFree && /^[1-3]$/.test(e.key)) { e.preventDefault(); pick(Number(e.key) - 1); }
  if (!inFree && e.key === '4') { e.preventDefault(); cur = 3; paint(); focusFree(); }
}

/* ───────── 提交：写聊天记录、角色回一句、给按钮 ───────── */

async function logChat(items: Omit<ChatLogItem, 'ts' | 'src'>[]) {
  const ts = nowMs();
  await mutate((d) => { d.chatLog = [...(d.chatLog || []), ...items.map((x, i) => ({ ...x, ts: ts + i, src: 'chatq' as const }))].slice(-80); });
}

const PERSONA: Record<string, string> = {
  phn: '白厄：开朗热血、真诚温柔，总想守护身边的人',
  mydei: '万敌：骄傲直率的战士，话不多但很护短，关心别人吃没吃饱',
  dh: '丹恒：冷静寡言、可靠，偶尔流露温柔',
  ratio: '真理医生：嘴上毒舌、爱讲理性，但其实很关心人，会给务实的建议',
  lele: '乐乐：温柔活泼的Q版小老师',
  lelepx: '乐乐：像素风小老师，元气满满',
  snake: '小青：俏皮的小青蛇',
  mimi: '迷迷：软萌的粉色小兔',
};

async function llmReply(list: Answer[], fallback: string): Promise<string> {
  if (!llmReady()) return fallback;
  const id = host.charId();
  const persona = PERSONA[id] || `${host.charName()}：陪在她电脑桌面上的可爱伙伴`;
  const sys = `你是桌宠角色。${persona}。她刚回答了你随口问的几个小问题。用角色的口吻回她一句话（不超过 40 字，口语、温暖、不说教，不要加引号，不要提自己是 AI）。`;
  const user = list.map((a) => answerLine(a)).join('\n');
  const t = await Promise.race([askText(sys, user, 120).catch(() => ''), new Promise<string>((r) => setTimeout(() => r(''), 9000))]);
  const s = t.replace(/^["“「]|["”」]$/g, '').split('\n')[0].trim();
  return s && s.length <= 80 ? s : fallback;
}

async function submit() {
  const list: Answer[] = qs.map((q, i) => ({ q, picked: [...ans[i].picked].sort().map((k) => q.opts[k]), free: ans[i].free.trim() })).filter((a) => a.picked.length || a.free);
  if (!list.length) { close(); return; }
  const id = host.charId();
  const tpl = list.map((a) => templateReply(a, id)).find(Boolean) || '收到～'; // 模板只回第一句，免得两句拼起来驴唇不对马嘴；有大模型时看全部回答
  acts = buildActs(list);
  phase = 'reply';
  replyText = tpl;
  lastTouch = nowMs();
  paint();
  const final = await llmReply(list, tpl);
  if (final !== replyText && phase === 'reply') { replyText = final; paint(); }
  await logChat([...list.map((a) => ({ who: 'me' as const, text: answerLine(a) })), { who: 'pet', text: final }]);
}

function buildActs(list: Answer[]): Act[] {
  const out: Act[] = [];
  const meal = new Date().getHours() < 16 ? '午饭' : '晚饭';
  for (const a of list) {
    const q = a.q;
    if (q.intent === 'mood') {
      const fromFree = a.free ? parseMood(/^(心情|情绪)/.test(a.free) ? a.free : `心情 ${a.free}`) : null;
      const m = a.picked.length ? moodOf(a) : fromFree ? { level: fromFree.level, feels: fromFree.feels, note: fromFree.note } : null;
      if (m && !out.some((x) => x.label.includes('心情日记'))) out.push({ label: `${FACES[m.level - 1]} 记进心情日记`, run: async () => { const r = await addMood(m.level, m.feels, m.note, answerLine(a)); return r.ok ? '记进心情日记了' : r.msg; } });
    } else if (q.intent === 'water' && a.picked.some((p) => /刚喝/.test(p))) {
      out.push({ label: '💧 记一杯水', run: () => host.toChat('喝了一杯水') });
    } else if (q.intent === 'todo') {
      const k = a.free ? -1 : q.opts.indexOf(a.picked[0]);
      const tid = k >= 0 ? q.todoIds?.[k] : null;
      const title = a.free || a.picked[0];
      if (tid) out.push({ label: '🍅 陪你专注这件', run: () => host.focus(title) });
      else out.push({ label: '📝 记成待办', run: () => host.toChat(`待办：${title}`) });
    } else if (q.intent === 'meal' && q.topic === 'ate' && a.free && !a.picked.some((p) => /还没|不太想/.test(p))) {
      out.push({ label: '🍚 记一餐', run: () => host.toChat(`${meal}吃了${a.free}`) });
    } else if (q.intent === 'rest' && a.picked.some((p) => /歇 5/.test(p))) {
      out.push({ label: '⏱ 5 分钟后叫我', run: () => { setTimeout(() => host.say('休息好啦，回来继续吧～', 5000), 5 * 60_000); return '好，5 分钟后叫你'; } });
    }
    // 「自己说」里像待办 / 记账 / 打卡 / 记一餐 / 灵感的：交给对话窗出确认卡
    if (a.free && q.intent !== 'todo' && !(q.topic === 'ate')) {
      const r = parseRules(a.free, { now: new Date(), mode: getStore().settings.mode });
      const lb: Record<string, string> = { todo: '📝 记成待办', expense: '💰 记一笔账', habit: '✅ 记打卡', meal: '🍚 记一餐', idea: '💡 记成灵感' };
      if (lb[r.kind] && !(r.kind === 'todo' && q.intent === 'mood')) out.push({ label: lb[r.kind], run: () => host.toChat(a.free) });
    }
  }
  return out.slice(0, 3);
}

async function runAct(i: number) {
  const a = acts[i];
  if (!a) return;
  acts = acts.filter((_, k) => k !== i);
  const msg = await a.run();
  if (msg) host.say(msg, 3000);
  if (!acts.length) close(); else paint();
}
