/**
 * 专注监测（她 2026-11-29）：轻量版先只看「前台是哪个软件 + 窗口标题 + 多久没动」，
 * 按规则判断在工作 / 分心 / 沟通；她在设置里纠正一次，就记成她自己的规则（越用越懂她）。
 * 截屏读取默认关；打开后每隔几分钟截一张图交给看图模型说「在做什么」，截图不保存。
 * 用到的 agent 软件（Codex、Claude、Trae、WorkBuddy）单独记一笔。
 */
import { invoke, IS_TAURI } from './platform';
import { getStore, mutate, nowMs, isoDay } from './store';
import { archiveSegs } from './activity';
import { aiCfg, hfetch } from './ai';
import { charOf } from './chars';
import { JW_SENSITIVE, JW_SENSITIVE_MSG, JW_RULES } from './jiaowuWin';

export type FocusKind = 'work' | 'distract' | 'neutral' | 'agent' | 'away';
export interface FocusRule { id: string; match: string; kind: FocusKind; label: string; mine?: boolean }
export interface FocusSeg { s: number; e: number; app: string; title: string; kind: FocusKind; label: string; ai?: string }
/** cam：摄像头专注识别（默认关，src/camwatch.ts）；camWhy：打不开时自动关掉的原因；camFeishu：一轮的识别次数写进飞书时间片备注 */
export interface MonitorSettings { on: boolean; shots: boolean; shotMin: number; nudge: boolean; model: string; cam: boolean; camWhy: string; camFeishu: boolean }

export const DEFAULT_MONITOR: MonitorSettings = { on: true, shots: false, shotMin: 3, nudge: true, model: 'Qwen/Qwen2.5-VL-32B-Instruct', cam: false, camWhy: '', camFeishu: true };

/** 内置规则（她自己的规则排在前面，先命中先算） */
/** 敏感窗口：算工作且不截图（礼物版没有这类规则）。最近 10 分钟在前台出现过，截屏读取也停 */
export const SENSITIVE = JW_SENSITIVE;
let lastSensitive = 0;
export const sensitiveRecent = () => nowMs() - lastSensitive < 10 * 60_000;
export const BUILTIN_RULES: FocusRule[] = [
  ...JW_RULES,
  { id: 'b-agent', match: 'codex|claude|trae|workbuddy|cursor|codebuddy', kind: 'agent', label: 'AI 助手 / agent' },
  { id: 'b-code', match: 'code.exe|visual studio|pycharm|idea64|terminal|powershell|cmd.exe', kind: 'work', label: '写代码' },
  { id: 'b-doc', match: 'winword|excel|powerpnt|wps|wpp.exe|et.exe|acrobat|pdf|zotero|知网|cnki|endnote', kind: 'work', label: '文档 / 文献' },
  { id: 'b-cad', match: 'acad|revit|sketchup|rhino|3dsmax|blender|photoshop|illustrator|ps.exe', kind: 'work', label: '设计 / 画图' },
  { id: 'b-office', match: '飞书|lark|feishu|notion|obsidian|雨课堂|学习通|超星', kind: 'work', label: '办公 / 教学' },
  { id: 'b-chat', match: 'wechat|weixin|微信|qq.exe|dingtalk|钉钉|wxwork|企业微信', kind: 'neutral', label: '聊天沟通' },
  { id: 'b-fun', match: 'bilibili|哔哩哔哩|douyin|抖音|weibo|微博|小红书|xiaohongshu|youtube|netflix|taobao|淘宝|爱奇艺|腾讯视频|优酷|steam|genshin|原神|starrail|星穹铁道|游戏', kind: 'distract', label: '刷视频 / 娱乐' },
];
export const AGENTS: [string, RegExp][] = [
  ['Codex', /codex/i],
  ['Claude', /claude/i],
  ['Trae', /trae/i],
  ['WorkBuddy', /workbuddy|codebuddy/i],
];

export const monCfg = (): MonitorSettings => ({ ...DEFAULT_MONITOR, ...((getStore().settings as unknown as { monitor?: Partial<MonitorSettings> }).monitor || {}) });
const rules = (): FocusRule[] => [...(((getStore() as unknown as { focusRules?: FocusRule[] }).focusRules) || []), ...BUILTIN_RULES];

export function classify(app: string, title: string): { kind: FocusKind; label: string } {
  const hay = `${app} ${title}`.toLowerCase();
  for (const r of rules()) {
    const parts = r.match.toLowerCase().split('|').map((x) => x.trim()).filter(Boolean);
    if (parts.some((p) => hay.includes(p))) return { kind: r.kind, label: r.label };
  }
  return { kind: 'neutral', label: app ? app.replace(/\.exe$/i, '') : '其他' };
}

/** 本地日期（2026-12-15 前用的是 UTC 日期，东八区早上 8 点才换天；换天时旧片段会按每段自己的本地日期存进 focusDays） */
const dayKey = (t = nowMs()) => isoDay(new Date(t));
let cur: FocusSeg | null = null;
let pending: FocusSeg[] = [];
let distractSince = 0;
let lastNudge = 0;
let lastShot = 0;
let started = false;
/** 每 5 秒看一次前台后交给这里（rhythm/nudge.ts 的「主动问要不要专注」用）；两种提醒共用 lastNudge，不会一起弹 */
export interface MonTick { t: number; kind: FocusKind; label: string; idle: number; app: string; title: string }
const tickHooks: ((x: MonTick) => void)[] = [];
/** 可以挂多个（节奏推送 nudge.ts、猫猫番茄钟睁眼瞥你 catpomo） */
export function onMonitorTick(fn: (x: MonTick) => void) { tickHooks.push(fn); }
/**
 * 只要前台进程名的挂接（打开软件就开工 appwatch，2026-12-15）：专注监测关着时也照样每 5 秒读一次前台，
 * 但只有 want() 为真时才读；专注监测开着时和上面那些一起调用。不记专注片段、不提醒。
 */
const rawHooks: { fn: (x: MonTick) => void; want: () => boolean }[] = [];
export function onFgTick(fn: (x: MonTick) => void, want: () => boolean) { rawHooks.push({ fn, want }); }
const callRaw = (x: MonTick) => { for (const h of rawHooks) { try { if (h.want()) h.fn(x); } catch { /* 不影响 */ } } };
export const lastNudgeAt = () => lastNudge;
/** 胶囊用：现在这一段（还没写进存档）和攒着没写的；只有桌宠窗口里有 */
export const liveSegs = (): { cur: FocusSeg | null; pending: FocusSeg[] } => ({ cur: cur ? { ...cur } : null, pending: pending.slice() });
export const markNudge = () => { lastNudge = nowMs(); };

export function startMonitor(say: (text: string, ms?: number) => void) {
  if (started || !IS_TAURI) return;
  started = true;
  setInterval(async () => {
    const cfg = monCfg();
    if (!cfg.on) {
      cur = null;
      if (!rawHooks.some((h) => h.want())) return;
      try { const f = await invoke<{ app: string; title: string; idle: number }>('fg_window'); const k = classify(f.app, f.title); callRaw({ t: nowMs(), kind: f.idle > 180 ? 'away' : k.kind, label: k.label, idle: f.idle, app: f.app, title: f.title }); } catch { /* 读不到前台就算了 */ }
      return;
    }
    let fg: { app: string; title: string; idle: number };
    try { fg = await invoke('fg_window'); } catch { return; }
    callRaw({ t: nowMs(), kind: fg.idle > 180 ? 'away' : classify(fg.app, fg.title).kind, label: '', idle: fg.idle, app: fg.app, title: fg.title });
    if (/lele-pet|乐乐/i.test(fg.app) && cur) { cur.e = nowMs(); return; } // 点自己不算切走
    const t = nowMs();
    if (SENSITIVE && SENSITIVE.test(`${fg.app} ${fg.title}`)) lastSensitive = t;
    const c = fg.idle > 180 ? { kind: 'away' as FocusKind, label: '离开电脑' } : classify(fg.app, fg.title);
    const sameTitle = cur && cur.app === fg.app && cur.kind === c.kind && cur.label === c.label;
    if (cur && sameTitle && t - cur.e < 20000) {
      cur.e = t;
      cur.title = fg.title || cur.title;
    } else {
      if (cur && cur.e - cur.s >= 8000) pending.push(cur);
      cur = { s: t, e: t, app: fg.app, title: fg.title, kind: c.kind, label: c.label };
    }
    // 番茄钟专注时刷了一分钟以上：桌宠提醒一句（5 分钟最多一次）
    const p = getStore().pomo;
    if (c.kind === 'distract') distractSince = distractSince || t; else distractSince = 0;
    for (const h of tickHooks) { try { h({ t, kind: c.kind, label: c.label, idle: fg.idle, app: fg.app, title: fg.title }); } catch { /* 不影响记录 */ } }
    if (cfg.nudge && p.phase === 'focus' && distractSince && t - distractSince > 60000 && t - lastNudge > 300000) {
      lastNudge = t;
      { const v = charOf(getStore().settings.character).voice; say(v.nudge ? v.nudge(c.label) : `番茄钟还在走哦，${c.label}先放一放？`, 6000); }
    }
    // 截屏读取（默认关）
    if (cfg.shots && fg.idle < 120 && t - lastShot > cfg.shotMin * 60000 && !sensitiveRecent()) {
      lastShot = t;
      readScreen(cfg).then((txt) => { if (txt && cur) cur.ai = txt; }).catch(() => {});
    }
  }, 5000);
  // 每 30 秒把攒下的片段写进本机数据
  setInterval(() => flush(), 30000);
}

async function flush() {
  const segs = pending.splice(0);
  if (cur && cur.e - cur.s >= 8000) segs.push({ ...cur });
  if (!segs.length) return;
  await mutate((d) => {
    const x = d as unknown as { focus?: { day: string; segs: FocusSeg[] } };
    const day = dayKey();
    if (!x.focus || x.focus.day !== day) {
      // 换天：昨天的片段压成一天一份存起来（记录页的周/月/年度热力图用），再清空
      if (x.focus?.segs?.length) archiveSegs(d, x.focus.segs);
      x.focus = { day, segs: [] };
    }
    for (const s of segs) {
      const last = x.focus.segs[x.focus.segs.length - 1];
      if (last && last.s === s.s) Object.assign(last, s);
      else if (last && last.app === s.app && last.kind === s.kind && last.label === s.label && s.s - last.e < 60000) { last.e = s.e; if (s.ai) last.ai = s.ai; }
      else x.focus.segs.push(s);
    }
    if (x.focus.segs.length > 600) x.focus.segs.splice(0, x.focus.segs.length - 600);
  });
}

/** 截一张屏交给看图模型；图只在内存里，发完就丢 */
export async function readScreen(cfg = monCfg()): Promise<string> {
  if (sensitiveRecent()) return JW_SENSITIVE_MSG;
  const a = aiCfg().asr; // 硅基流动的 Key 和语音识别共用
  if (!a.key) return '';
  const shot = await invoke<{ w: number; h: number; data: string }>('grab_screen', { maxW: 1280 });
  const bin = atob(shot.data);
  const px = new Uint8ClampedArray(bin.length);
  for (let i = 0; i < bin.length; i += 4) { px[i] = bin.charCodeAt(i + 2); px[i + 1] = bin.charCodeAt(i + 1); px[i + 2] = bin.charCodeAt(i); px[i + 3] = 255; }
  const cv = document.createElement('canvas');
  cv.width = shot.w; cv.height = shot.h;
  cv.getContext('2d')!.putImageData(new ImageData(px, shot.w, shot.h), 0, 0);
  const url = cv.toDataURL('image/jpeg', 0.6);
  const mine = (((getStore() as unknown as { focusRules?: FocusRule[] }).focusRules) || []).slice(0, 20).map((r) => `「${r.match}」=${r.label}`).join('；');
  const task = getStore().pomo.phase === 'focus' ? `她现在番茄钟专注中。` : '';
  const body = {
    model: cfg.model,
    messages: [{ role: 'user', content: [
      { type: 'image_url', image_url: { url } },
      { type: 'text', text: `这是一位大学老师（教建筑/智能建造，也做科研）的电脑屏幕。${task}她教过你的习惯：${mine || '暂无'}。用不超过 20 个字说她现在在做什么，再判断属于 工作/分心/中性 哪一类。只回 JSON：{"doing":"…","kind":"work|distract|neutral"}` },
    ] }],
    max_tokens: 120,
    temperature: 0.2,
  };
  const r = await hfetch(`${a.baseUrl.replace(/\/+$/, '')}/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${a.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), timeoutMs: 60000 });
  if (!r.ok) return '';
  const j = (await r.json()) as { choices?: { message?: { content?: string } }[] };
  const txt = j.choices?.[0]?.message?.content || '';
  const m = txt.match(/\{[\s\S]*\}/);
  try { const o = JSON.parse(m ? m[0] : txt) as { doing?: string; kind?: string }; return `${o.doing || ''}${o.kind ? `（${o.kind === 'work' ? '工作' : o.kind === 'distract' ? '分心' : '中性'}）` : ''}`; } catch { return txt.slice(0, 40); }
}

/** 她纠正一次 → 记成她的规则（同一个关键词覆盖旧的） */
export async function teach(match: string, kind: FocusKind, label: string) {
  match = match.trim();
  if (!match) return;
  await mutate((d) => {
    const x = d as unknown as { focusRules?: FocusRule[]; focus?: { segs: FocusSeg[] } };
    const list = (x.focusRules ||= []);
    const i = list.findIndex((r) => r.match.toLowerCase() === match.toLowerCase());
    const r: FocusRule = { id: `r${Date.now().toString(36)}`, match, kind, label, mine: true };
    if (i >= 0) list[i] = r; else list.unshift(r);
    // 今天已经记下的片段也按新规则改过来
    for (const s of x.focus?.segs || []) {
      if (`${s.app} ${s.title}`.toLowerCase().includes(match.toLowerCase())) { s.kind = kind; s.label = label; }
    }
  });
}

export async function forget(id: string) {
  await mutate((d) => {
    const x = d as unknown as { focusRules?: FocusRule[] };
    x.focusRules = (x.focusRules || []).filter((r) => r.id !== id);
  });
}

/** 今天的汇总：每类多少分钟、每个标签多少分钟、用了哪些 agent */
export function todaySummary() {
  const x = getStore() as unknown as { focus?: { day: string; segs: FocusSeg[] } };
  const segs = x.focus && x.focus.day === dayKey() ? x.focus.segs : [];
  const byKind: Record<string, number> = {};
  const byLabel = new Map<string, { min: number; kind: FocusKind; sample: FocusSeg }>();
  const agents: Record<string, number> = {};
  for (const s of segs) {
    const m = (s.e - s.s) / 60000;
    byKind[s.kind] = (byKind[s.kind] || 0) + m;
    const k = `${s.label}|${s.app}`;
    const o = byLabel.get(k) || { min: 0, kind: s.kind, sample: s };
    o.min += m; o.sample = s; byLabel.set(k, o);
    for (const [name, re] of AGENTS) if (re.test(`${s.app} ${s.title}`)) agents[name] = (agents[name] || 0) + m;
  }
  return { segs, byKind, rows: [...byLabel.values()].sort((a, b) => b.min - a.min), agents };
}
