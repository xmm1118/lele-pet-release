/**
 * 派活 / Agent 状态提醒（2026-12-12 第一版）—— 共用的数据和动作（Rust 那边见 src-tauri/src/agent.rs）。
 * 目标默认五个：TRAE 宝（粘贴发送）、Claude Code（claude -p）、Codex（codex exec）、WorkBuddy（codebuddy -p，2026-12-12 加）、
 * DeepSeek Harness（dsh --profile headless，2026-12-12 加）；WorkBuddy 桌面版可另加（找窗口粘贴，和 TRAE 宝一样）。设置 → 派活 里可增删改。
 * 绝不自动发：只有确认卡上点「确认发送」才调 sendTo。
 */
import { getStore, mutate, newId } from './store';
import { emit, invoke } from './platform';

export type AgentKind = 'trae-gui' | 'claude-cli' | 'codex-cli' | 'workbuddy-cli' | 'dsh-cli' | 'workbuddy-gui';
/** 找窗口 + 粘贴发送的那几种 */
export const isGui = (k: AgentKind) => k === 'trae-gui' || k === 'workbuddy-gui';
export interface AgentTarget {
  id: string;
  kind: AgentKind;
  name: string;
  /** 项目文件夹（命令行在这里跑；hooks 配置写到这里） */
  cwd: string;
  /** 命令路径（可选；空 = 用 where 找） */
  cmd?: string;
  /** 额外参数（可选，空格分开；例：--skip-git-repo-check、--model xxx）。不建议加跳过审批的参数 */
  extra?: string;
  /** TRAE：进程名（逗号分开）、窗口标题里要有的字、输入框校准点（相对窗口的比例） */
  proc?: string;
  title?: string;
  calib?: { fx: number; fy: number } | null;
  /** DeepSeek Harness：派活时带上项目里的实验性 hooks 桥接配置（.dsh/lele-hooks.patch.yml 存在才带）。默认带 */
  nohooks?: boolean;
  /** 窗口粘贴的目标：不在内容末尾加「做完回报」说明（默认加，2026-12-13） */
  noreport?: boolean;
}
export interface AgentCfg {
  targets: AgentTarget[];
  last?: string;
  /** 每种类型上次用的目标（一句话里点名「让 TRAE …」而有好几个 TRAE 目标时用，2026-12-13） */
  lastByKind?: Partial<Record<AgentKind, string>>;
  /** 自动补过的默认目标 id（补过一次就不再补：她删掉的不会又冒出来） */
  seeded?: string[];
  /** 派活记录（最近 60 条：目标、时间、活的类型），没点名时自动选目标用（2026-12-15） */
  hist?: AgentHist[];
}
export interface AgentHist { id: string; at: number; cat: import('./agentPick').TaskCat }
export interface AgentTask {
  id: string;
  source: string;
  task_id: string;
  name?: string;
  /** sent = 粘贴发出去了、等它做完回报（2026-12-13） */
  event: 'start' | 'thinking' | 'approval' | 'done' | 'error' | 'sent';
  title?: string;
  message?: string;
  cwd?: string;
  output?: string;
  stderr?: string;
  code?: number;
  prompt?: string;
  ours?: boolean;
  /** 找窗口粘贴发的（TRAE 宝 / WorkBuddy 桌面版）：没有进度回传 */
  gui?: boolean;
  /** 会话号（接着做用）：Claude/WorkBuddy 的 session_id、Codex 的 thread_id、DeepSeek Harness 的 sessionId */
  session?: string;
  /** 派给的目标 id / 类型（接着做找回同一个目标） */
  target?: string;
  kind?: AgentKind;
  /** 窗口粘贴：当时贴进去的窗口标题 */
  wtitle?: string;
  /** 窗口粘贴：带了回报说明，在等它回报 */
  wait?: boolean;
  /** 对方 POST 回来的 done/error（不是 hooks） */
  reported?: boolean;
  resumed?: boolean;
  started?: number;
  at: number;
}
export interface AgentInfo { port: number; token: string; err: string; default_port: number }

export const KIND_NAME: Record<AgentKind, string> = {
  'trae-gui': 'TRAE 宝（窗口粘贴）',
  'claude-cli': 'Claude Code（命令行）',
  'codex-cli': 'Codex（命令行）',
  'workbuddy-cli': 'WorkBuddy（命令行）',
  'dsh-cli': 'DeepSeek Harness（命令行）',
  'workbuddy-gui': 'WorkBuddy 桌面版（窗口粘贴）',
};
/** WorkBuddy 桌面版的进程名：按常见名先猜的，要在她电脑上用任务管理器核对（2026-12-12） */
export const WB_PROCS = 'WorkBuddy.exe, CodeBuddy.exe, CodeBuddy CN.exe';
export const DEFAULT_TARGETS: AgentTarget[] = [
  { id: 'trae', kind: 'trae-gui', name: 'TRAE 宝', cwd: '', proc: 'Trae.exe, Trae CN.exe', title: '', calib: null },
  { id: 'claude', kind: 'claude-cli', name: 'Claude Code', cwd: '', cmd: '', extra: '' },
  { id: 'codex', kind: 'codex-cli', name: 'Codex', cwd: '', cmd: '', extra: '' },
  { id: 'workbuddy', kind: 'workbuddy-cli', name: 'WorkBuddy', cwd: '', cmd: '', extra: '' },
  { id: 'dsh', kind: 'dsh-cli', name: 'DeepSeek Harness', cwd: '', cmd: '', extra: '' },
];
/** 不在默认列表里、但「＋」能加的模板 */
const EXTRA_TEMPLATES: AgentTarget[] = [
  { id: 'workbuddy-gui', kind: 'workbuddy-gui', name: 'WorkBuddy 桌面版', cwd: '', proc: WB_PROCS, title: '', calib: null },
];
/** 第一版（985ae95）就有的三个：老存档没有 seeded 字段时当作补过了 */
const V1_IDS = ['trae', 'claude', 'codex'];

/** 老用户升级：把后来新增的默认目标补到末尾（只补没补过的；已有的、改过的一律不动）。返回是否改了 */
export function migrateAgentCfg(c: AgentCfg): boolean {
  const seeded = Array.isArray(c.seeded) ? c.seeded : [...V1_IDS];
  let changed = !Array.isArray(c.seeded);
  for (const d of DEFAULT_TARGETS) {
    if (seeded.includes(d.id)) continue;
    seeded.push(d.id);
    changed = true;
    if (!c.targets.some((t) => t.id === d.id)) c.targets.push({ ...d });
  }
  c.seeded = seeded;
  return changed;
}
const freshCfg = (): AgentCfg => ({ targets: DEFAULT_TARGETS.map((t) => ({ ...t })), seeded: DEFAULT_TARGETS.map((t) => t.id) });

export function agentCfg(): AgentCfg {
  const a = (getStore().settings as unknown as { agent?: AgentCfg }).agent;
  if (!(a && Array.isArray(a.targets) && a.targets.length)) return freshCfg();
  const c: AgentCfg = { ...a, targets: a.targets.map((t) => ({ ...t })), seeded: a.seeded ? [...a.seeded] : undefined };
  migrateAgentCfg(c);
  return c;
}
export async function saveAgentCfg(fn: (c: AgentCfg) => void) {
  await mutate((d) => {
    const s = d.settings as unknown as { agent?: AgentCfg };
    const c = s.agent && Array.isArray(s.agent.targets) && s.agent.targets.length ? s.agent : freshCfg();
    migrateAgentCfg(c);
    fn(c);
    s.agent = c;
  });
}
export const newTarget = (kind: AgentKind): AgentTarget => ({ ...([...DEFAULT_TARGETS, ...EXTRA_TEMPLATES].find((t) => t.kind === kind) || DEFAULT_TARGETS[1]), id: newId('ag'), name: KIND_NAME[kind].replace(/（.*）/, '') + (kind === 'workbuddy-gui' ? '' : ' 2') });

/** 任务来源 → 显示名 */
export function srcName(t: Pick<AgentTask, 'source' | 'name'>): string {
  if (t.name) return t.name;
  const s = t.source;
  if (/claude/i.test(s)) return 'Claude Code';
  if (/codex/i.test(s)) return 'Codex';
  if (/trae/i.test(s)) return 'TRAE 宝';
  if (/workbuddy-gui/i.test(s)) return 'WorkBuddy 桌面版';
  if (/workbuddy|codebuddy/i.test(s)) return 'WorkBuddy';
  if (/^dsh|deepseek/i.test(s)) return 'DeepSeek Harness';
  return s || 'Agent';
}
export const EV_TEXT: Record<AgentTask['event'], string> = { start: '开始了', thinking: '思考中', approval: '等你审批', done: '做完了', error: '出错了', sent: '已发送' };
export const EV_ICO: Record<AgentTask['event'], string> = { start: '▶', thinking: '💭', approval: '🔔', done: '✅', error: '😣', sent: '📨' };
export const hm = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

export type CliBase = 'claude' | 'codex' | 'workbuddy' | 'dsh';
export const cliBase = (k: AgentKind): CliBase => (k === 'codex-cli' ? 'codex' : k === 'workbuddy-cli' ? 'workbuddy' : k === 'dsh-cli' ? 'dsh' : 'claude');
export const INSTALL_HINT: Record<CliBase, string> = {
  claude: '没找到 claude 命令。安装方法（任选一种，装好后重开桌宠）：① PowerShell 里运行 irm https://claude.ai/install.ps1 | iex ② 装了 Node.js 的话：npm install -g @anthropic-ai/claude-code。装在别处的话，在 设置 → 派活 里填「命令路径」（例：C:\\Users\\你\\.local\\bin\\claude.exe）。',
  codex: '没找到 codex 命令。安装方法：装好 Node.js 后在 PowerShell 里运行 npm install -g @openai/codex，再运行一次 codex 登录。装在别处的话，在 设置 → 派活 里填「命令路径」（例：C:\\Users\\你\\AppData\\Roaming\\npm\\codex.cmd）。',
  workbuddy: '没找到 codebuddy / cbc 命令（WorkBuddy 命令行版）。安装方法：装好 Node.js 后在 PowerShell 里运行 npm install -g @tencent-ai/codebuddy-code，再运行一次 codebuddy 登录。只装了 WorkBuddy 桌面版的话，在 设置 → 派活 里加一个「WorkBuddy 桌面版（窗口粘贴）」。装在别处的话，填「命令路径」（例：C:\\Users\\你\\AppData\\Roaming\\npm\\codebuddy.cmd）。',
  dsh: '没找到 dsh 命令（DeepSeek Harness 命令行）。安装方法：装好 Node.js 24 或更新版本后，在 PowerShell 里运行 npm install -g @deepseek-ai/dsh；或者不装、用 npx：先在 PowerShell 里自己运行一次 npx @deepseek-ai/dsh --version（会下载），再把「命令路径」填成 npx。DeepSeek 的 Key 放在环境变量 DEEPSEEK_API_KEY 或项目文件夹的 .env 里（乐乐不碰 Key）。乐乐不会替你安装。',
};

/** 交给 Rust 的那几个字段（agent_run_cli / agent_cli_preview 共用）。resume = 接着做时上一次的会话号 */
export const cliTarget = (t: AgentTarget, resume = '') => ({ kind: t.kind, name: t.name, cwd: t.cwd || '', cmd: t.cmd || '', extra: t.extra || '', nohooks: !!t.nohooks, id: t.id, resume });

/** 各命令行能不能接着同一段对话做（2026-12-13 按官方文档核对）：
 *  Claude Code `claude -p --resume <session_id>`（--output-format json 里取 session_id）；
 *  Codex `codex exec resume <SESSION_ID>`（--json 的 thread.started 里取 thread_id）；
 *  WorkBuddy `codebuddy -p --resume <session-id>`（json 里取 session_id）；
 *  DeepSeek Harness headless `--session-id <id>`（--json 的 session 事件里取 sessionId；没有 --resume）。 */
export const RESUME_OK: Record<CliBase, boolean> = { claude: true, codex: true, workbuddy: true, dsh: true };

/** 窗口粘贴的「来源」：回报命令里的 source 也用它（任务卡 id = 来源:任务号） */
export const guiSource = (k: AgentKind) => (k === 'trae-gui' ? 'trae' : 'workbuddy-gui');

/** 粘贴派活时加在末尾的回报说明：让对方做完在终端跑一条命令通知桌宠（PowerShell 用 UTF-8 字节发，中文不乱码） */
export function reportNote(i: Pick<AgentInfo, 'port' | 'token'>, source: string, tid: string): string {
  const u = `http://127.0.0.1:${i.port}/agent-event`;
  const body = (ev: string) => `{"source":"${source}","task_id":"${tid}","event":"${ev}","message":"一句话总结"}`;
  return `

---
【做完后通知乐乐桌宠】全部做完（或做不下去）后，请在终端运行下面这条 PowerShell 命令：做完 event 用 done，出错/做不下去用 error；把「一句话总结」换成一句话（不要带英文单引号）。
Invoke-RestMethod -Method Post -Uri "${u}" -Headers @{ "X-Lele-Token" = "${i.token}" } -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes('${body('done')}'))
终端是 Git Bash 的话用下面这几行（内容从标准输入给，中文不会被 curl.exe 按系统编码弄乱）：
curl -s -X POST "${u}?token=${i.token}" -H "Content-Type: application/json; charset=utf-8" --data-binary @- <<'LELE'
${body('done')}
LELE`;
}

/** 粘贴的完整内容（要回报就在末尾加说明） */
export function guiText(t: AgentTarget, body: string, i: Pick<AgentInfo, 'port' | 'token'> | null, tid: string): string {
  if (t.noreport || !i || !i.port || !i.token) return body;
  return body + reportNote(i, guiSource(t.kind), tid);
}

export interface SendOpts {
  /** 接着做：命令行的会话号 */
  resume?: string;
  /** 接着做（窗口粘贴）：当时贴进去的窗口标题，先找它，找不到再按目标设置找 */
  wtitle?: string;
}

/** 点「确认发送」后才调用。返回给桌宠/卡片显示的一句话；失败抛错（文字给她看） */
export async function sendTo(t: AgentTarget, text: string, opts: SendOpts = {}): Promise<string> {
  const body = text.trim();
  if (!body) throw new Error('内容是空的');
  if (isGui(t.kind)) {
    const app = t.kind === 'trae-gui' ? 'TRAE 宝' : 'WorkBuddy 桌面版';
    const procs = t.proc || (t.kind === 'trae-gui' ? 'Trae.exe' : WB_PROCS);
    if (!t.calib) throw new Error(`还没校准 ${app} 的输入框位置：设置 → 派活 → 「校准输入框位置」`);
    let title = t.title || '';
    let moved = '';
    if (opts.wtitle) {
      const same = await invoke<unknown>('trae_find', { procs, title: opts.wtitle }).catch(() => null);
      if (same) title = opts.wtitle;
      else moved = `（原来那个窗口「${opts.wtitle}」没找到，贴到了 ${t.name} 现在的窗口）`;
    }
    const w = await invoke<unknown>('trae_find', { procs, title });
    if (!w) throw new Error(`没找到 ${app} 窗口（先把 ${app} 打开；进程名不对的话在 设置 → 派活 里改）`);
    const info = t.noreport ? null : await invoke<AgentInfo>('agent_info').catch(() => null);
    const tid = `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const full = guiText(t, body, info, tid);
    const wait = full !== body;
    await invoke<string>('trae_send', { procs, title, fx: t.calib.fx, fy: t.calib.fy, text: full, name: t.name, source: guiSource(t.kind), tid, target: t.id, wait, what: body });
    void emit('pet-say', { text: `已派给 ${t.name}`, kind: 'say' });
    return `已派给 ${t.name}${wait ? '，做完它会回报' : ''}${moved}`;
  }
  try {
    await invoke<string>('agent_run_cli', { target: cliTarget(t, opts.resume || ''), prompt: body });
  } catch (e) {
    const m = String((e as Error)?.message || e);
    if (m.startsWith('NOTFOUND:')) throw new Error(INSTALL_HINT[(m.slice(9) as CliBase) in INSTALL_HINT ? (m.slice(9) as CliBase) : 'claude']);
    throw new Error(m);
  }
  void emit('pet-say', { text: `派给 ${t.name} 了，我盯着`, kind: 'say' });
  return `已派给 ${t.name}，在后台跑`;
}

/* ───────── 一句话里点名（2026-12-13）：「让 Codex …」「@Claude …」「交给 WorkBuddy …」「给 TRAE 宝 …」 ───────── */

/** 类型别名 → 能对上的类型（名字完全匹配优先，别名其次） */
const KIND_ALIAS: [string, AgentKind[]][] = [
  ['claude code', ['claude-cli']], ['claude', ['claude-cli']], ['cc', ['claude-cli']], ['克劳德', ['claude-cli']],
  ['codex', ['codex-cli']],
  ['workbuddy', ['workbuddy-cli', 'workbuddy-gui']], ['codebuddy', ['workbuddy-cli', 'workbuddy-gui']], ['cbc', ['workbuddy-cli']],
  ['deepseek harness', ['dsh-cli']], ['deepseek', ['dsh-cli']], ['dsh', ['dsh-cli']],
  ['trae 宝', ['trae-gui']], ['trae', ['trae-gui']],
];
export interface RouteHit { id: string; text: string; note: string; said: string }
const escRe = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 名字 → 正则片段：忽略大小写和中间空格；以字母数字结尾的后面不能紧跟字母数字（cc 不会吃掉 ccache） */
function nameRe(name: string): string | null {
  const ch = [...name.replace(/\s+/g, '')];
  if (!ch.length) return null;
  const tail = /[A-Za-z0-9]$/.test(ch[ch.length - 1]) ? '(?![A-Za-z0-9_])' : '';
  return ch.map(escRe).join('\\s*') + tail;
}
/**
 * 认点名：只认三种位置，免得把正文里提到的名字当成点名——
 * ① 开头：「(请|麻烦)? 让/叫/请/用/交给/派给/给/@ 名字 (来|去)?」；② 任意位置的「@名字」；③ 结尾：「…，交给/派给/让 名字 (来做|做|处理)?」。
 * 返回选中的目标和去掉点名后的内容；没认出来返回 null
 */
export function parseRoute(text: string, targets: Pick<AgentTarget, 'id' | 'kind' | 'name'>[], lastByKind: Partial<Record<AgentKind, string>> = {}, last = ''): RouteHit | null {
  const src = text || '';
  type Cand = { re: string; len: number; id?: string; kinds?: AgentKind[] };
  const cands: Cand[] = [];
  for (const t of targets) { const r = nameRe(t.name || ''); if (r) cands.push({ re: r, len: t.name.replace(/\s+/g, '').length, id: t.id }); }
  for (const [a, kinds] of KIND_ALIAS) { const r = nameRe(a); if (r) cands.push({ re: r, len: a.replace(/\s+/g, '').length, kinds }); }
  cands.sort((x, y) => y.len - x.len || (x.id ? -1 : 0) - (y.id ? -1 : 0));
  const SEP = '[\\s,，:：、。.]*';
  const forms: ((n: string) => RegExp)[] = [
    (n) => new RegExp(`^\\s*(?:请|麻烦)?\\s*(?:让|叫|请|用|交给|派给|给|[@＠])\\s*(${n})(?:\\s*(?:来|去))?${SEP}`, 'i'),
    (n) => new RegExp(`[@＠]\\s*(${n})${SEP}`, 'i'),
    (n) => new RegExp(`[\\s,，、。.]*(?:请)?(?:交给|派给|让)\\s*(${n})\\s*(?:来做|去做|来处理|处理|做)?\\s*[。.!！]?\\s*$`, 'i'),
  ];
  for (const f of forms) {
    for (const c of cands) {
      const m = f(c.re).exec(src);
      if (!m) continue;
      let pick: Pick<AgentTarget, 'id' | 'kind' | 'name'> | undefined;
      let note = '';
      if (c.id) pick = targets.find((t) => t.id === c.id);
      else {
        const pool = targets.filter((t) => c.kinds!.includes(t.kind));
        if (!pool.length) continue;
        if (pool.length === 1) pick = pool[0];
        else {
          const lk = c.kinds!.map((k) => lastByKind[k]).find((id) => id && pool.some((t) => t.id === id));
          pick = pool.find((t) => t.id === lk) || pool.find((t) => t.id === last) || pool[0];
          note = `有 ${pool.length} 个这类目标（${pool.map((t) => t.name).join('、')}），按上次用的选了「${pick.name}」，不对就在上面改`;
        }
      }
      if (!pick) continue;
      const rest = (src.slice(0, m.index) + ' ' + src.slice(m.index + m[0].length)).replace(/^[\s,，:：、。.]+/, '').replace(/[\s,，、]+$/, '').replace(/\s{2,}/g, ' ').trim();
      return { id: pick.id, text: rest || src.trim(), note, said: m[0].trim() };
    }
  }
  return null;
}

/* 没点名时自动选目标（2026-12-15）：纯函数在 ./agentPick.ts（有 node 测试） */
export { autoPick, taskCat, targetReady, CAT_NAME, type AutoPick, type TaskCat } from './agentPick';

/* ───────── hooks 配置片段（格式按官方文档核对过，2026-12-12） ───────── */

const evUrl = (i: AgentInfo, source: string) => `http://127.0.0.1:${i.port}/agent-event?source=${source}&token=${i.token}`;

/** Claude Code：HTTP hook（官方 hooks 文档 type:"http"，把事件 JSON 原样 POST 过来）。
 *  UserPromptSubmit→开始，PreToolUse→思考中，Notification(permission_prompt)→等你审批，Stop→做完了，StopFailure→出错 */
export function claudeHooks(i: AgentInfo) {
  const h = (matcher?: string) => [{ ...(matcher ? { matcher } : {}), hooks: [{ type: 'http', url: evUrl(i, 'claude'), timeout: 5 }] }];
  return {
    hooks: {
      UserPromptSubmit: h(),
      PreToolUse: h(),
      Notification: h('permission_prompt|elicitation_dialog'),
      Stop: h(),
      StopFailure: h(),
    },
  };
}
/** 命令行版（curl.exe，Windows 10 起自带）：用来自己测一下，或者给不支持 http hook 的旧版本用 */
export function curlTest(i: AgentInfo): string {
  return `curl.exe -s -X POST "http://127.0.0.1:${i.port}/agent-event" -H "X-Lele-Token: ${i.token}" -H "Content-Type: application/json" -d "{\\"source\\":\\"test\\",\\"task_id\\":\\"t1\\",\\"event\\":\\"approval\\",\\"title\\":\\"测试\\",\\"message\\":\\"这是一条测试提醒\\"}"`;
}
export function psTest(i: AgentInfo): string {
  return `Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:${i.port}/agent-event" -Headers @{ "X-Lele-Token" = "${i.token}" } -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes('{"source":"test","task_id":"t1","event":"approval","title":"测试","message":"这是一条测试提醒"}'))`;
}
/** Codex：项目级 .codex/hooks.json（官方 hooks 文档；只认 command，事件 JSON 从标准输入给）。
 *  curl 把标准输入原样 POST 过来，我们回 {}（Stop hook 要求标准输出是 JSON）。项目要被 Codex 信任，第一次要在 /hooks 里点信任 */
export function codexHooks(i: AgentInfo) {
  const cmd = `curl -s -X POST -H "Content-Type: application/json" --data-binary @- "${evUrl(i, 'codex')}"`;
  const one = [{ hooks: [{ type: 'command', command: cmd, commandWindows: cmd.replace(/^curl /, 'curl.exe '), timeout: 5 }] }];
  return { description: '乐乐桌宠：Codex 状态提醒', hooks: { UserPromptSubmit: one, PermissionRequest: one, Stop: one } };
}
/** Codex notify（只能写在全局 ~/.codex/config.toml 顶部，项目里的会被忽略）：只给片段，不替她写 */
export function codexNotify(i: AgentInfo): string {
  return `# 放在 %USERPROFILE%\\.codex\\config.toml 的最上面（任何 [表头] 之前）
# Codex 每做完一轮，会把结果 JSON 作为最后一个参数交给下面这条命令
notify = ["curl.exe", "-s", "-X", "POST", "-H", "Content-Type: application/json", "${evUrl(i, 'codex')}", "--data-binary"]`;
}

/** WorkBuddy（CodeBuddy Code）：hooks 兼容 Claude Code 写法（官方 /docs/cli/hooks，2026-12-12 核对）。
 *  只认 command（文档没写 settings 里能用 http），Windows 上强制用 Git Bash 跑，所以用 bash 写法；事件 JSON 从标准输入给，curl 原样转发。
 *  我们回 {}（是 JSON，不会被当成上下文塞给它）。项目本地文件 .codebuddy/settings.local.json；外部改过要在 /hooks 面板里审核一次才生效 */
export function workbuddyHooks(i: AgentInfo) {
  const cmd = `curl -s -m 4 -X POST -H "Content-Type: application/json" --data-binary "@-" "${evUrl(i, 'workbuddy')}"`;
  const h = (matcher?: string) => [{ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: cmd, timeout: 5 }] }];
  return {
    hooks: {
      UserPromptSubmit: h(),
      PreToolUse: h(),
      Notification: h('permission_prompt'),
      Stop: h(),
      StopFailure: h(),
    },
  };
}
/** DeepSeek Harness：实验性桥接 @deepseek-ai/dsh-hooks-claude-code 读 Claude Code 写法的 hooks.json（只跑 command，http 会被跳过）。
 *  它支持 SessionStart / UserPromptSubmit / PreToolUse / PostToolUse / Stop / SubagentStart / SubagentStop，没有审批事件。
 *  shell 不确定是哪个，用 curl.exe + 加引号的 "@-"，bash / cmd / PowerShell 都认 */
export function dshHooks(i: AgentInfo) {
  const cmd = `curl.exe -s -m 4 -X POST -H "Content-Type: application/json" --data-binary "@-" "${evUrl(i, 'dsh')}"`;
  const one = [{ hooks: [{ type: 'command', command: cmd, timeout: 5 }] }];
  return { description: '乐乐桌宠：DeepSeek Harness 状态提醒（实验性桥接）', hooks: { UserPromptSubmit: one, PreToolUse: one, Stop: one } };
}
/** 挂桥接插件的 patch 覆盖层（派活时用 --patch 带上；只对这次运行生效，不改她的 dsh profile） */
export function dshPatch(hooksFile: string): string {
  return `# 乐乐桌宠：DeepSeek Harness 状态提醒（实验性）
# 要先装桥接插件（只要一次）：dsh plugin --profile headless add @deepseek-ai/dsh-hooks-claude-code
# 乐乐派活时会自动加 --patch 这个文件；自己在终端用的话：dsh --profile headless --patch "这个文件" "任务"
- insert:
    - id: lele-pet-hooks
      name: '@deepseek-ai/dsh-hooks-claude-code'
      config:
        configPath: '${hooksFile.replace(/'/g, "''")}'
`;
}
export const DSH_PLUGIN_CMD = 'dsh plugin --profile headless add @deepseek-ai/dsh-hooks-claude-code';

const sep = (dir: string) => (dir.includes('\\') ? '\\' : '/');
export const claudeFile = (dir: string) => `${dir.replace(/[\\/]+$/, '')}${sep(dir)}.claude${sep(dir)}settings.local.json`;
export const codexFile = (dir: string) => `${dir.replace(/[\\/]+$/, '')}${sep(dir)}.codex${sep(dir)}hooks.json`;
export const workbuddyFile = (dir: string) => `${dir.replace(/[\\/]+$/, '')}${sep(dir)}.codebuddy${sep(dir)}settings.local.json`;
export const dshHooksFile = (dir: string) => `${dir.replace(/[\\/]+$/, '')}${sep(dir)}.dsh${sep(dir)}lele-hooks.json`;
export const dshPatchFile = (dir: string) => `${dir.replace(/[\\/]+$/, '')}${sep(dir)}.dsh${sep(dir)}lele-hooks.patch.yml`;

/** 把我们的几条 hook 并进已有配置：同一事件里以前指向 /agent-event 的那条换成新的，她自己的别的 hook 不动 */
export function mergeHooks(oldText: string | null, ours: { hooks: Record<string, unknown[]> } & Record<string, unknown>): string {
  let base: Record<string, unknown> = {};
  if (oldText && oldText.trim()) {
    base = JSON.parse(oldText) as Record<string, unknown>;   // 解析不了就抛错，不覆盖
  }
  const hk = (base.hooks && typeof base.hooks === 'object' ? base.hooks : {}) as Record<string, unknown[]>;
  const mine = (g: unknown) => JSON.stringify(g).includes('/agent-event');
  for (const [ev, groups] of Object.entries(ours.hooks)) {
    const keep = (Array.isArray(hk[ev]) ? hk[ev] : []).filter((g) => !mine(g));
    hk[ev] = [...keep, ...groups];
  }
  base.hooks = hk;
  if (ours.description && !base.description) base.description = ours.description;
  return JSON.stringify(base, null, 2) + '\n';
}
