/**
 * 语音对话光球窗口（?w=orb，2026-12-12）：一颗单独的光球，仿 Claude / ChatGPT 语音模式。
 *  听 = 现有语音识别（硅基流动 SenseVoice，ai.ts transcribe）
 *  想 = 现有意图识别（「提醒我明天…」照样出确认卡，这里显示一张简卡）+ 聊天大模型（rhythm/llm.ts，同一个硅基流动 Key）
 *  说 = 现有 MiMo 朗读（每个角色可配不同音色；没 Key 用 Windows 自带朗读）
 * 交互：点光球 / 按住空格说话；免提（静音约 1.2 秒算说完，说完自动再听）；说话中点一下打断；⌨ 切打字；Esc / × 关闭。
 * 四态不写字，全靠光球动效：流光丝/光环/虹彩液态 src/orb/glOrb.ts（WebGL，2026-12-15），原来的样式 src/orb/orbDraw.ts，网格光球 src/orb/meshDraw.ts（设置里选，存本地，这里即时换）。
 * 窗口看不见时停止渲染；网格光球按 fpsCap 限帧。
 */
import '../orb/orb.css';
import { type OrbState } from '../orb/orbDraw';
import { MeshOrbRenderer } from '../orb/meshDraw';
import { orbCfg, setOrb, normLook, type OrbLook } from '../orb/orbCfg';
import { makeOrb, orbBroken, orbFps, type AnyOrb } from '../orb/orbMake';
import { aiCfg, transcribe, ttsAudio, ttsClean, voiceFor } from '../ai';
import { askMessages, llmReady } from '../rhythm/llm';
import { charOf } from '../chars';
import { getStore, isOpenTodo, now, nowMs, subscribe, type TodoItem } from '../store';
import { getAssistantParser, todoHead } from '../assistant/parser';
import type { AssistantIntent } from '../assistant/types';
import { completeTodo, fmtDue, saveIdea, saveTodo, startPomo, stopPomo } from '../actions';
import { saveExpense, saveHabit } from '../sync/life';
import { CURRENCY_CN } from '../assistant/life-parser';
import { $, esc } from '../util';
import { closeSelf, emit, IS_TAURI, monitors, onMoved, openWindow, setWinPos, setWinSize, startDrag, visibleFrac, winPos, currentWindow } from '../platform';

let root: HTMLElement;
let orb: AnyOrb;
let orbLook = '';
let state: OrbState = 'idle';
/** 每次打断 / 新一轮 +1，旧的异步结果对不上就丢掉 */
let gen = 0;
let history: { role: 'user' | 'assistant'; content: string }[] = [];

/* ───────── 音频 ───────── */
let actx: AudioContext | null = null;
const ac = () => (actx ||= new AudioContext());

let mic: { stream: MediaStream; rec: MediaRecorder; an: AnalyserNode; chunks: Blob[]; mode: 'tap' | 'ptt' | 'free'; t0: number; spoke: boolean; lastLoud: number; floor: number } | null = null;
let out: { el?: HTMLAudioElement; an?: AnalyserNode; synth?: boolean; t0: number; dur: number; sim?: OscillatorNode } | null = null;
const buf = new Float32Array(2048);

function rms(an: AnalyserNode): number {
  const n = Math.min(buf.length, an.fftSize);
  const b = buf.subarray(0, n);
  an.getFloatTimeDomainData(b);
  let s = 0;
  for (let i = 0; i < n; i++) s += b[i] * b[i];
  return Math.sqrt(s / n);
}

/** 麦克风打不开的大白话原因 */
export function micReason(e: unknown): string {
  const n = (e as Error)?.name || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return '麦克风被拦住了：打开 Windows「设置 → 隐私和安全性 → 麦克风」，把「允许桌面应用访问麦克风」打开，再点一下光球。';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return '没找到麦克风：插上耳机或麦克风再点一下光球。也可以点下面的 ⌨ 打字跟我说。';
  if (n === 'NotReadableError' || n === 'AbortError') return '麦克风被别的软件占着（比如会议软件、录屏软件），先关掉它再点一下光球。';
  return `麦克风没打开（${(e as Error)?.message || n || '不知道原因'}）。也可以点下面的 ⌨ 打字跟我说。`;
}

const VAD_SILENCE = 1200;

async function startListen(mode: 'tap' | 'ptt' | 'free') {
  if (mic) return;
  if (!aiCfg().asr.key) { setState('idle'); return showHint('noAsr'); }
  const my = ++gen;
  stopOut();
  setState('listen');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    if (my === gen) { setState('idle'); showHint('text', micReason(e)); }
    return;
  }
  if (my !== gen) { stream.getTracks().forEach((t) => t.stop()); return; }
  void ac().resume();
  const src = ac().createMediaStreamSource(stream);
  const an = ac().createAnalyser();
  an.fftSize = 1024;
  src.connect(an);
  const type = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(250);
  mic = { stream, rec, an, chunks, mode, t0: nowMs(), spoke: false, lastLoud: nowMs(), floor: 0.008 };
  setYou('');
}

/** 每帧：量音量、免提判断说完 */
function tickMic() {
  if (!mic) return;
  const r = rms(mic.an);
  const el = nowMs() - mic.t0;
  if (el < 400) mic.floor = Math.max(0.004, mic.floor * 0.8 + r * 0.2);
  const th = Math.max(0.018, mic.floor * 2.6);
  orb.level = Math.min(1, Math.max(0, (r - mic.floor) / 0.12));
  if (r > th) { mic.spoke = true; mic.lastLoud = nowMs(); }
  const vad = mic.mode === 'free' || orbCfg().handsFree;
  if (vad && mic.spoke && nowMs() - mic.lastLoud > VAD_SILENCE) void finishListen();
  else if (vad && !mic.spoke && el > 9000) { cancelListen(); setState('idle'); }
  else if (el > 60000) void finishListen();
}

function cancelListen() {
  if (!mic) return;
  try { mic.rec.stop(); } catch {}
  mic.stream.getTracks().forEach((t) => t.stop());
  mic = null;
  orb.level = 0;
}

async function finishListen() {
  if (!mic) return;
  const m = mic;
  mic = null;
  orb.level = 0;
  const my = ++gen;
  const blob = await new Promise<Blob>((res) => {
    m.rec.onstop = () => res(new Blob(m.chunks, { type: m.rec.mimeType || 'audio/webm' }));
    try { m.rec.stop(); } catch { res(new Blob(m.chunks)); }
  });
  m.stream.getTracks().forEach((t) => t.stop());
  if (!m.spoke && nowMs() - m.t0 < 700) { setState('idle'); return; }
  setState('think');
  let text = '';
  try {
    text = await transcribe(blob);
  } catch (e) {
    if (my === gen) { setState('idle'); showHint('text', (e as Error).message); }
    return;
  }
  if (my !== gen) return;
  if (!text) { setState('idle'); showHint('text', '没听清，再点一下光球说一次？'); return; }
  await handleText(text, my);
}

function stopOut() {
  if (!out) return;
  const o = out;
  out = null;
  try { o.el?.pause(); } catch {}
  try { o.sim?.stop(); } catch {}
  if (o.synth && !o.el) try { speechSynthesis.cancel(); } catch {}
  orb.level = 0;
}

/** 每帧：量朗读振幅 */
function tickOut() {
  if (!out) return;
  if (out.an) {
    const r = rms(out.an);
    orb.level = Math.min(1, r / 0.18);
  } else if (out.synth) {
    // Windows 自带朗读拿不到声音数据：按音节节奏模拟起伏
    const s = (nowMs() - out.t0) / 1000;
    orb.level = 0.35 + 0.3 * Math.abs(Math.sin(s * 8.3)) * (0.6 + 0.4 * Math.sin(s * 2.1));
  }
}

/** 朗读进度 0~1（字幕跟着走） */
function outProgress(): number {
  if (!out) return 1;
  if (out.el && out.el.duration && isFinite(out.el.duration)) return Math.min(1, out.el.currentTime / out.el.duration);
  return Math.min(1, (nowMs() - out.t0) / Math.max(800, out.dur));
}

/** 说一句：取声音（还在「想」），开始放就进「说」并出字幕 */
async function sayIt(text: string, my: number) {
  const clean = ttsClean(text).trim();
  if (!clean) return afterSpeak(my);
  let el: HTMLAudioElement | null = null;
  let ttsErr = '';
  try {
    el = await ttsAudio(clean, voiceFor());
  } catch (e) {
    ttsErr = (e as Error).message;
  }
  if (my !== gen) return;
  const est = Math.max(1200, clean.length * 230);
  if (el) {
    // 声音走 Web Audio 才量得到振幅；AudioContext 没跑起来（系统不让自动播放）时直接放，振幅用模拟的，免得没声音
    await Promise.race([ac().resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
    if (my !== gen) return;
    let an: AnalyserNode | undefined;
    if (ac().state === 'running') {
      const src = ac().createMediaElementSource(el);
      an = ac().createAnalyser();
      an.fftSize = 1024;
      src.connect(an); an.connect(ac().destination);
    }
    out = { el, an, synth: !an, t0: nowMs(), dur: est };
    el.onended = () => out?.el === el && afterSpeak(my);
    el.onerror = () => out?.el === el && afterSpeak(my);
    setState('speak');
    showReply(clean);
    try { await el.play(); } catch { if (out?.el === el) { out = null; afterSpeak(my); } }
    return;
  }
  if (ttsErr && !noTtsNoted) { noTtsNoted = true; console.warn('MiMo 朗读失败，改用系统朗读', ttsErr); }
  if (!aiCfg().tts.key && !noTtsNoted) { noTtsNoted = true; showTip('没填 MiMo Key，先用系统声音读'); }
  if ('speechSynthesis' in window) {
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = 'zh-CN';
    const zh = speechSynthesis.getVoices().find((v) => v.lang.startsWith('zh'));
    if (zh) u.voice = zh;
    const o = { synth: true, t0: nowMs(), dur: est };
    out = o;
    u.onend = () => out === o && afterSpeak(my);
    u.onerror = () => out === o && afterSpeak(my);
    setState('speak');
    showReply(clean);
    speechSynthesis.speak(u);
    // 有的电脑没有中文朗读：超过估计时长 3 秒还没结束也算说完
    setTimeout(() => out === o && afterSpeak(my), est + 3000);
    return;
  }
  // 连系统朗读都没有：只出字幕
  const o = { t0: nowMs(), dur: est };
  out = o;
  setState('speak');
  showReply(clean);
  setTimeout(() => out === o && afterSpeak(my), est);
}
let noTtsNoted = false;

function afterSpeak(my: number) {
  if (my !== gen) return;
  out = null;
  orb.level = 0;
  if (orbCfg().handsFree) void startListen('free');
  else setState('idle');
}

/* ───────── 想：意图 + 大模型 ───────── */

type OrbCard =
  | { k: 'todo'; intent: Extract<AssistantIntent, { kind: 'todo' }> }
  | { k: 'idea'; intent: Extract<AssistantIntent, { kind: 'idea' }> }
  | { k: 'expense'; intent: Extract<AssistantIntent, { kind: 'expense' }> }
  | { k: 'habit'; intent: Extract<AssistantIntent, { kind: 'habit' }> }
  | { k: 'done'; id: string; title: string };
let card: OrbCard | null = null;

const YES = /^(好|好的|好啊|对|对的|是|是的|嗯+|确认|可以|行|没问题|记吧|记下|保存|就这样|ok|OK)[啊吧呀的。！!，,\s]*$/;
const NO = /^(不|不要|不用|算了|取消|别|不对|错了|删掉)[了啊吧呀。！!，,\s]*/;

async function handleText(text: string, my: number) {
  setYou(text);
  setState('think');
  if (card && YES.test(text.trim())) { const r = await confirmCard(); return sayIt(r, my); }
  if (card && NO.test(text.trim())) { dropCard(); return sayIt('好，不记了。', my); }
  const reply = await think(text, my);
  if (my !== gen) return;
  history.push({ role: 'user', content: text }, { role: 'assistant', content: reply });
  history = history.slice(-10);
  await sayIt(reply, my);
}

function todoLine(t: TodoItem) { return t.title + (t.due ? `（${fmtDue(t.due, !!t.hasTime)}）` : ''); }

function queryReply(range: string): string {
  const d = getStore();
  const t0 = new Date(now()); t0.setHours(0, 0, 0, 0);
  const day = 86400000;
  const open = d.todos.filter((t) => isOpenTodo(t) && !t.trial);
  const end = range === 'today' ? +t0 + day : range === 'tomorrow' ? +t0 + 2 * day : range === 'week' ? +t0 + (8 - (t0.getDay() || 7)) * day : range === 'month' ? +new Date(t0.getFullYear(), t0.getMonth() + 1, 1) : nowMs();
  const start = range === 'tomorrow' ? +t0 + day : range === 'overdue' ? 0 : -Infinity;
  const list = open.filter((t) => t.due != null && t.due >= start && t.due < end).sort((a, b) => (a.due || 0) - (b.due || 0));
  const label = { today: '今天', tomorrow: '明天', week: '这周', month: '这个月', overdue: '过了时间还没做完的' }[range] || '';
  if (!list.length) return `${label}没有要做的，轻松一点。`;
  return `${label}有 ${list.length} 件：${list.slice(0, 3).map(todoLine).join('；')}${list.length > 3 ? '，还有几件在面板里' : ''}。`;
}

/** 带了日期又像要做的事（「我今天有点累」不算） */
const TODO_WORDS = /记得|别忘|要|得|需要|截止|之前|以前|交|提交|开会|上课|考试|安排|准备|完成|做完|写完|报名|预约|ddl/i;

/** 返回要说的话；需要确认的出简卡 */
async function think(text: string, my: number): Promise<string> {
  const d = getStore();
  const forceTodo = !!todoHead(text);
  const intent = await getAssistantParser(d.settings.provider).parse(text, { now: now(), mode: d.settings.mode, defaultCat: d.settings.defaultCat });
  switch (intent.kind) {
    case 'todo':
      // 规则版说不出别的都归待办：语音里只有明说「提醒我/待办」或带了日期时间的才记，其余当聊天
      if (forceTodo || intent.todo.hasTime || (intent.todo.due != null && TODO_WORDS.test(text))) {
        setCard({ k: 'todo', intent });
        return `要记下「${intent.todo.title}」${intent.todo.due ? '，' + fmtDue(intent.todo.due, intent.todo.hasTime) : ''}吗？`;
      }
      break;
    case 'idea':
      setCard({ k: 'idea', intent });
      return '记进灵感箱吗？';
    case 'expense':
      if (intent.expense.amount > 0) { setCard({ k: 'expense', intent }); return `记一笔 ${intent.expense.amount} ${CURRENCY_CN[intent.expense.currency || 'CNY'] || '元'}，${intent.expense.category}，对吗？`; }
      break;
    case 'habit':
      setCard({ k: 'habit', intent });
      return `${intent.habit.name}打卡，对吗？`;
    case 'done': {
      const kw = intent.keyword;
      const hit = d.todos.filter((t) => isOpenTodo(t) && (t.title.includes(kw) || kw.includes(t.title)))[0];
      if (hit) { setCard({ k: 'done', id: hit.id, title: hit.title }); return `是「${hit.title}」做完了吗？`; }
      break;
    }
    case 'query':
      return queryReply(intent.range);
    case 'pomo':
      if (intent.action === 'stop') {
        const r = await stopPomo();
        return r === 'counted' ? '停下啦，这一轮算数。' : r === 'not-counted' ? '停下啦，这一轮不到八成，不算星琼。' : '现在没有在计时哦。';
      }
      await startPomo(intent.minutes || d.settings.pomoFocus, intent.task);
      return `好，开始专注 ${intent.minutes || d.settings.pomoFocus} 分钟${intent.task ? '，' + intent.task : ''}。`;
    case 'plan_today':
      void openWindow('chat');
      return '排今天要看一张草案，我在聊天窗里给你排好了，点采用才算数。';
    case 'help':
      return '你可以直接跟我聊天，也可以说「提醒我明天下午三点交材料」「今天有什么」「开始番茄钟」。';
    default:
      break;
  }
  if (!llmReady()) return '我现在只会记待办和查待办。在设置里填好硅基流动的 Key，就能陪你聊天啦。';
  const c = charOf(d.settings.character);
  const open = d.todos.filter((t) => isOpenTodo(t) && !t.trial).slice(0, 5).map((t) => t.title).join('、');
  const dt = now();
  const sys = `你是「${c.name}」，住在用户电脑桌面上的小伙伴，正在和她语音聊天。用口语回答，简短自然，一般一到三句，不超过八十个字；不要用表情符号、markdown、列表、括号注释。现在是${dt.getMonth() + 1}月${dt.getDate()}日 ${dt.getHours()}点${dt.getMinutes()}分。${open ? '她手上还没做完的事：' + open + '。' : ''}`;
  const r = await askMessages([{ role: 'system', content: sys }, ...history, { role: 'user', content: text }], 220).catch(() => '');
  if (my !== gen) return '';
  return (r || '刚才没连上大模型，等一下再跟我说一次？').replace(/[*#`>]/g, '').trim();
}

async function confirmCard(): Promise<string> {
  const c = card;
  dropCard();
  if (!c) return '';
  try {
    if (c.k === 'todo') { const t = await saveTodo(c.intent.todo); return `记好了：${todoLine(t)}。`; }
    if (c.k === 'idea') { await saveIdea(c.intent.idea); return '放进灵感箱啦。'; }
    if (c.k === 'expense') { await saveExpense(c.intent.expense); return '记好这笔了。'; }
    if (c.k === 'habit') { const r = await saveHabit(c.intent.habit); return r.msg || '打卡好了。'; }
    if (c.k === 'done') { await completeTodo(c.id); return `「${c.title}」勾掉啦，辛苦了。`; }
  } catch (e) {
    return '没记上：' + (e as Error).message;
  }
  return '';
}

function setCard(c: OrbCard | null) { card = c; paintCard(); }
function dropCard() { setCard(null); }

function cardBody(c: OrbCard): [string, string] {
  if (c.k === 'todo') { const t = c.intent.todo; return ['📝 记待办', `${t.title}${t.due ? ' · ' + fmtDue(t.due, t.hasTime) : ''}`]; }
  if (c.k === 'idea') return ['💡 记灵感', c.intent.idea.content];
  if (c.k === 'expense') { const e = c.intent.expense; return ['💰 记一笔', `${e.amount} ${CURRENCY_CN[e.currency || 'CNY'] || '元'} · ${e.category}${e.goods ? ' · ' + e.goods : ''}`]; }
  if (c.k === 'habit') { const h = c.intent.habit; return ['✅ 打卡', `${h.name}${h.amount ? ' ' + h.amount + (h.unit || '') : ''}`]; }
  return ['✔ 勾掉', c.title];
}

function paintCard() {
  const el = $('#orbCard', root);
  if (!card) { el.classList.remove('on'); setTimeout(() => !card && (el.innerHTML = ''), 260); return; }
  const [h, b] = cardBody(card);
  el.innerHTML = `<div class="oc-h">${esc(h)}</div><div class="oc-b">${esc(b)}</div><div class="oc-btns"><button data-act="card-no">取消</button><button data-act="card-ok" class="primary">确认</button></div>`;
  requestAnimationFrame(() => el.classList.add('on'));
}

/* ───────── 字幕：她说的小号灰字在上；回答大字在下，逐字从模糊浮现，最多两行 ───────── */

let reply: { pages: string[][]; total: number; offs: number[]; page: number; shown: number } | null = null;

function setYou(t: string) {
  const el = $('#orbYou', root);
  el.textContent = t;
  el.classList.toggle('on', !!t && orbCfg().captions);
}

/** 按宽度把句子切成「每页两行」 */
function paginate(text: string): string[][] {
  const box = $('#orbReply', root);
  // 字幕框左右各有 12px 内边距（框是空的时候还没加上），按里面能放字的宽度算
  // 网格光球的回答前面有一根细横线小图标，少算 26px
  const w = Math.max(120, ((box.parentElement?.clientWidth || 300) - 24) * 0.97 - (orbLook === 'mesh' ? 26 : 0));
  const cs = getComputedStyle(box);
  const g = document.createElement('canvas').getContext('2d')!;
  g.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const lines: string[] = [];
  let cur = '';
  for (const ch of [...text]) {
    if (g.measureText(cur + ch).width > w - 4 && cur) { lines.push(cur); cur = ch.trim() ? ch : ''; }
    else cur += ch;
  }
  if (cur) lines.push(cur);
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += 2) pages.push(lines.slice(i, i + 2));
  return pages;
}

function showReply(text: string) {
  hideHint();
  const box = $('#orbReply', root);
  if (!orbCfg().captions) { box.innerHTML = ''; reply = null; return; }
  const pages = paginate(text);
  const offs: number[] = [];
  let n = 0;
  for (const p of pages) { offs.push(n); n += p.join('').length; }
  reply = { pages, total: n, offs, page: -1, shown: 0 };
  box.dataset.lines = '0';
}

function paintPage(i: number) {
  if (!reply) return;
  const box = $('#orbReply', root);
  const old = box.querySelector('.or-page');
  if (old) { old.classList.add('out'); setTimeout(() => old.remove(), 260); }
  const pg = document.createElement('div');
  pg.className = 'or-page';
  pg.innerHTML = reply.pages[i].map((ln) => `<div class="or-ln">${[...ln].map((ch) => `<span>${esc(ch)}</span>`).join('')}</div>`).join('');
  box.appendChild(pg);
  box.dataset.lines = String(reply.pages[i].length);
  reply.page = i;
  reply.shown = 0;
}

function tickReply() {
  if (!reply) return;
  const p = state === 'speak' ? outProgress() : 1;
  const want = Math.min(reply.total, Math.floor(p * reply.total * 1.04) + 1);
  let pi = reply.offs.findIndex((o, i) => want <= o + reply!.pages[i].join('').length);
  if (pi < 0) pi = reply.pages.length - 1;
  if (pi !== reply.page) paintPage(pi);
  const spans = $('#orbReply', root).querySelectorAll<HTMLElement>('.or-page:not(.out) span');
  const upto = want - reply.offs[pi];
  for (let i = reply.shown; i < Math.min(upto, spans.length); i++) spans[i].classList.add('on');
  reply.shown = Math.max(reply.shown, Math.min(upto, spans.length));
}

/* ───────── 提示（没 Key、麦克风打不开…）：大白话，放在字幕的位置 ───────── */

function showHint(kind: 'noAsr' | 'text', text = '') {
  const el = $('#orbHint', root);
  const body = kind === 'noAsr'
    ? `还没填语音识别的 Key，我听不见你说话。<br>右键桌宠 → ⚙️ 设置 → 通用与数据 → 语音和生图，填上硅基流动的 Key 就好；也可以点下面的 ⌨ 打字跟我说。<div class="oh-btns"><button data-act="open-ai">去填 Key</button></div>`
    : esc(text);
  el.innerHTML = body;
  el.classList.add('on');
  $('#orbReply', root).innerHTML = '';
  reply = null;
}
function hideHint() { $('#orbHint', root).classList.remove('on'); }
let tipTimer = 0;
function showTip(t: string) {
  const el = $('#orbTip', root);
  el.textContent = t; el.classList.add('on');
  clearTimeout(tipTimer);
  tipTimer = window.setTimeout(() => el.classList.remove('on'), 4000);
}

/* ───────── 状态 ───────── */

function setState(s: OrbState) {
  state = s;
  orb.state = s;
  tellPet();
  root.querySelector('.orb')!.setAttribute('data-state', s);
  if (s === 'listen') hideHint();
}

/** 桌宠里的「光球」角色跟着这边的听/想/说变（2026-12-13）：换态马上发，非待机时每 120ms 带一次音量（也当心跳） */
let lastTell = 0;
function tellPet() {
  lastTell = nowMs();
  void emit('orb-state', { s: state, lv: state === 'listen' || state === 'speak' ? Math.round((orb?.level || 0) * 100) / 100 : 0 }).catch(() => {});
}

/** 点光球 */
function tap() {
  void ac().resume();
  if (state === 'idle') return void startListen(orbCfg().handsFree ? 'free' : 'tap');
  if (state === 'listen') {
    // 免提里点一下 = 不聊了；平时点一下 = 说完了
    if (orbCfg().handsFree || mic?.mode === 'free') { gen++; cancelListen(); setState('idle'); return; }
    return void finishListen();
  }
  if (state === 'think') { gen++; setState('idle'); return; }
  if (state === 'speak') {
    // 打断：停下声音，马上听
    gen++;
    stopOut();
    reply = null;
    $('#orbReply', root).innerHTML = '';
    void startListen(orbCfg().handsFree ? 'free' : 'tap');
  }
}

/* ───────── 窗口：拖动、缩放、记住位置 ───────── */

let saveT = 0;
function saveRect() {
  clearTimeout(saveT);
  saveT = window.setTimeout(async () => {
    if (!IS_TAURI) return;
    const p = await winPos();
    await setOrb({ rect: { x: p.x, y: p.y, w: window.innerWidth, h: window.innerHeight } });
  }, 700);
}

async function restoreRect() {
  const r = orbCfg().rect;
  if (!r || !IS_TAURI) return;
  try {
    const mons = await monitors();
    const sf = (await currentWindow()?.scaleFactor()) || 1;
    if (visibleFrac(mons, { x: r.x, y: r.y, w: r.w * sf, h: r.h * sf }, true) < 0.5) return;
    if (r.w >= 200 && r.h >= 240) await setWinSize(r.w, r.h);
    await setWinPos(r.x, r.y);
  } catch {}
}

/* ───────── 挂载 ───────── */

export async function mountOrb(el: HTMLElement) {
  root = el;
  document.documentElement.classList.add('transparent', 'orb-win');
  el.innerHTML = `
  <div class="orb" data-state="idle">
    <div class="orb-top" data-drag>
      <button class="ob-x" data-act="close" title="关闭（Esc）">×</button>
    </div>
    <div class="orb-you" id="orbYou"></div>
    <div class="orb-stage" data-drag>
      <canvas id="orbCv"></canvas>
      <button class="orb-hit" id="orbHit" aria-label="点一下说话"></button>
    </div>
    <div class="orb-cap">
      <div class="orb-card" id="orbCard"></div>
      <div class="orb-reply" id="orbReply"></div>
      <div class="orb-hint" id="orbHint"></div>
    </div>
    <form class="orb-type" id="orbType" hidden><input id="orbIn" autocomplete="off" placeholder="打字跟我说，回车发送"/><button class="primary" type="submit">发送</button></form>
    <div class="orb-bot" data-drag>
      <button class="ob-kb" data-act="kb" title="切换打字">⌨</button>
      <button class="ob-free" data-act="free" title="免提：说完自动发，不用再点"></button>
      <span class="orb-tip" id="orbTip"></span>
      <span class="ob-grip" data-act="grip" title="拖这里改大小"></span>
    </div>
  </div>`;
  applyLook();
  paintFree();
  // 窗口看不见（最小化/隐藏/切走）就停掉渲染；回来再接上
  let raf = 0, lastDraw = 0;
  const loop = (t: number) => {
    raf = 0;
    if (document.hidden) return;
    tickMic(); tickOut(); tickReply();
    if (state !== 'idle' && nowMs() - lastTell > 120) tellPet();
    if (orbBroken(orb)) applyLook();
    const cap = orbFps(orb);
    if (t - lastDraw >= 1000 / cap - 2) { lastDraw = t; orb.draw(t); }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  // 看不见时不画，但正在听/说的话照样每 100ms 量音量、判断说完（免提不会卡住）
  let bgTick = 0;
  document.addEventListener('visibilitychange', () => {
    clearInterval(bgTick);
    if (document.hidden) bgTick = window.setInterval(() => { if (mic || out) { tickMic(); tickOut(); } if (state !== 'idle' && nowMs() - lastTell > 120) tellPet(); }, 100);
    else if (!raf) raf = requestAnimationFrame(loop);
  });

  subscribe(() => { applyLook(); paintFree(); if (!orbCfg().captions) { $('#orbReply', root).innerHTML = ''; setYou(''); } });

  el.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act], #orbHit');
    if (!b) return;
    if (b.id === 'orbHit') return tap();
    const a = b.dataset.act;
    if (a === 'close') return close();
    if (a === 'kb') {
      const f = $('#orbType', root);
      f.hidden = !f.hidden;
      if (!f.hidden) $<HTMLInputElement>('#orbIn', root).focus();
    }
    if (a === 'free') { await setOrb({ handsFree: !orbCfg().handsFree }); paintFree(); showTip(orbCfg().handsFree ? '免提开了：说完停一下就自动发' : '免提关了：点光球开始，再点一下发'); }
    if (a === 'card-ok') { const my = ++gen; setState('think'); const r = await confirmCard(); await sayIt(r, my); }
    if (a === 'card-no') { dropCard(); }
    if (a === 'open-ai') void openWindow('settings', { tab: 'ai' });
  });
  $('#orbType', el).addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $<HTMLInputElement>('#orbIn', root);
    const v = inp.value.trim();
    if (!v) return;
    inp.value = '';
    gen++; stopOut(); cancelListen();
    void handleText(v, gen);
  });
  // 拖动：顶部、光球四周空白、底栏都能拖；点光球本身是说话
  el.addEventListener('mousedown', (e) => {
    const t = e.target as HTMLElement;
    if (e.button !== 0) return;
    if (t.closest('[data-act=grip]')) { e.preventDefault(); void (currentWindow() as unknown as { startResizeDragging?: (d: string) => Promise<void> })?.startResizeDragging?.('SouthEast'); return; }
    if (t.closest('button, input, .orb-card, #orbHit')) return;
    if (t.closest('[data-drag]')) void startDrag();
  });
  // 按住空格说话；Esc 关闭
  let spaceAt = 0;
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); return close(); }
    if (e.code !== 'Space' || e.repeat || (e.target as HTMLElement).closest('input, textarea')) return;
    e.preventDefault();
    spaceAt = nowMs();
    if (state === 'speak' || state === 'think') { gen++; stopOut(); setState('idle'); }
    if (state === 'idle') void startListen('ptt');
  });
  window.addEventListener('keyup', (e) => {
    if (e.code !== 'Space' || (e.target as HTMLElement).closest('input, textarea')) return;
    e.preventDefault();
    if (mic?.mode === 'ptt') {
      // 很短地按一下 = 和点光球一样（开始听，再按一下结束）
      if (nowMs() - spaceAt < 300) { mic.mode = 'tap'; return; }
      void finishListen();
    }
  });
  // 第一次点到窗口就把 AudioContext 建好（有用户操作才允许出声）
  el.addEventListener('pointerdown', () => void ac().resume().catch(() => {}), { capture: true });
  window.addEventListener('resize', saveRect);
  await onMoved(saveRect);
  await restoreRect();
  if (!aiCfg().asr.key) showHint('noAsr');
  exposeTest();
}

/** 按设置换外观：原来的样式 / 网格光球（橙/蓝），换的时候保留当前状态和音量（画法在 orb/orbMake.ts，桌宠里的光球角色共用） */
function applyLook() {
  const cv = $<HTMLCanvasElement>('#orbCv', root);
  const r = makeOrb(cv, orb || null, orbLook, { rad: 0.34 });
  if (r.orb !== orb || r.look !== orbLook) root.querySelector('.orb')!.setAttribute('data-look', r.look);
  orb = r.orb;
  orbLook = r.look;
  const o = orbCfg();
  root.querySelector('.orb')!.setAttribute('data-theme', o.look === 'mesh' ? o.meshTheme : '');
}

function paintFree() {
  const b = root.querySelector<HTMLElement>('[data-act=free]');
  if (!b) return;
  const on = orbCfg().handsFree;
  b.textContent = on ? '免提 开' : '免提 关';
  b.classList.toggle('on', on);
}

function close() {
  gen++;
  stopOut();
  cancelListen();
  state = 'idle';
  tellPet();
  void closeSelf();
}

/* ───────── 自检钩子（ci/smoke.mjs 用；不接麦克风也能看四态） ───────── */

function exposeTest() {
  let fake = 0;
  const w = window as unknown as Record<string, unknown>;
  w.__orb = {
    state: () => state,
    /** 强行进某个状态，level 由 fakeLevel 驱动 */
    force: (s: OrbState) => { gen++; stopOut(); cancelListen(); setState(s); return state; },
    fakeLevel: (on: boolean) => {
      cancelAnimationFrame(fake);
      if (!on) return;
      const t0 = performance.now();
      const f = (t: number) => { const s = (t - t0) / 1000; orb.level = Math.max(0, 0.45 + 0.4 * Math.sin(s * 5.1) * Math.sin(s * 1.3 + 1) + 0.15 * Math.sin(s * 13)); fake = requestAnimationFrame(f); };
      fake = requestAnimationFrame(f);
    },
    /** 模拟说一句：用振荡器出一段真声音走 Web Audio，字幕跟着进度 */
    simSpeak: (text: string, ms = 4000) => {
      const my = ++gen;
      stopOut();
      void ac().resume();
      const osc = ac().createOscillator();
      const gain = ac().createGain();
      const an = ac().createAnalyser();
      an.fftSize = 1024;
      osc.frequency.value = 220;
      const t = ac().currentTime;
      for (let i = 0; i < ms / 120; i++) gain.gain.setValueAtTime(0.05 + 0.5 * Math.abs(Math.sin(i * 0.9)), t + i * 0.12);
      osc.connect(gain); gain.connect(an);
      osc.start(); osc.stop(t + ms / 1000);
      const o = { an, sim: osc, t0: nowMs(), dur: ms };
      out = o;
      osc.onended = () => out === o && afterSpeak(my);
      setState('speak');
      showReply(text);
      return state;
    },
    you: (t: string) => setYou(t),
    tap: () => { tap(); return state; },
    hint: () => ($('#orbHint', root).classList.contains('on') ? $('#orbHint', root).innerText : ''),
    lines: () => [...$('#orbReply', root).querySelectorAll('.or-page:not(.out) .or-ln')].map((x) => (x as HTMLElement).innerText),
    pages: () => reply?.pages.length || 0,
    /** 已经浮现出来的字 */
    revealed: () => [...$('#orbReply', root).querySelectorAll('.or-page:not(.out) span.on')].map((x) => (x as HTMLElement).textContent).join(''),
    speaking: () => !!out,
    micTest: async () => { try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); return 'ok'; } catch (e) { return micReason(e); } },
    card: (text: string) => { const my = ++gen; return think(text, my).then((r) => ({ say: r, card: card ? cardBody(card) : null })); },
    level: () => orb.level,
    /** 换外观（自检用，跟设置里点一样会存下来） */
    look: async (look: OrbLook, theme?: 'orange' | 'blue') => { await setOrb({ look: normLook(look), ...(theme ? { meshTheme: theme } : {}) }); applyLook(); return { look: orbLook, theme: orb instanceof MeshOrbRenderer ? orb.theme : '', cls: orb.constructor.name }; },
    meshStats: () => (orb instanceof MeshOrbRenderer ? orb.stats() : null),
  };
}
