/**
 * 设置 → 派活（2026-12-12）：目标增删改、TRAE 输入框校准、命令检查、状态提醒服务（端口/token）、
 * Claude Code / Codex / WorkBuddy / DeepSeek Harness（实验性桥接）hooks 配置片段（复制 / 写入项目级配置：先确认、先备份，只写项目目录，不碰全局配置）。
 */
import { esc } from '../util';
import { invoke } from '../platform';
import {
  agentCfg, saveAgentCfg, newTarget, KIND_NAME, INSTALL_HINT, claudeHooks, codexHooks, codexNotify, curlTest, psTest,
  claudeFile, codexFile, mergeHooks, workbuddyHooks, workbuddyFile, dshHooks, dshHooksFile, dshPatch, dshPatchFile, DSH_PLUGIN_CMD,
  isGui, cliBase, cliTarget, WB_PROCS, type AgentInfo, type AgentKind, type AgentTarget, type CliBase,
} from '../agent';

let info: AgentInfo | null = null;
let showTok = false;
const notes: Record<string, { t: string; ok: boolean }> = {};
/** 等她点「确定写入」的那一个：`${targetId}:claude|codex|workbuddy|dsh` */
let askWrite = '';
let calibLeft: Record<string, number> = {};
/** 「列出当前 TRAE 窗口」的结果：目标 id → 窗口标题 */
const winList: Record<string, string[] | null> = {};
/** 窗口标题 → 建议填的关键字：去掉末尾「 - Trae CN」这类程序名（去完是空就用整条） */
export function titleKeyword(title: string): string {
  const k = title.replace(/\s*[-—–|]\s*(Trae|TRAE|WorkBuddy|CodeBuddy)[^-—–|]*$/i, '').trim();
  return k || title.trim();
}
let repaint: () => void = () => {};

export async function loadAgentInfo() {
  info = await invoke<AgentInfo>('agent_info').catch(() => null);
}

const note = (k: string) => (notes[k] ? `<p class="note ${notes[k].ok ? 'ok' : 'err'} ag-note" style="white-space:pre-line">${esc(notes[k].t)}</p>` : '');
const inp = (t: AgentTarget, f: keyof AgentTarget, label: string, ph = '') => `<label class="ag-f"><span>${label}</span><input data-agf="${f}" data-tid="${esc(t.id)}" value="${esc(String(t[f] ?? ''))}" placeholder="${esc(ph)}"/></label>`;
const pre = (id: string, text: string) => `<pre class="ag-pre" id="${id}">${esc(text)}</pre>`;

function targetCard(t: AgentTarget): string {
  const kinds = (Object.keys(KIND_NAME) as AgentKind[]).map((k) => `<option value="${k}" ${k === t.kind ? 'selected' : ''}>${KIND_NAME[k]}</option>`).join('');
  const head = `<div class="ag-tc-h">${inp(t, 'name', '名称')}<label class="ag-f"><span>类型</span><select data-agf="kind" data-tid="${esc(t.id)}">${kinds}</select></label><button data-agset="del" data-tid="${esc(t.id)}" class="ag-del" title="删除这个目标">删除</button></div>`;
  if (isGui(t.kind)) {
    const app = t.kind === 'trae-gui' ? 'TRAE 宝' : 'WorkBuddy 桌面版';
    const short = t.kind === 'trae-gui' ? 'TRAE' : 'WorkBuddy';
    const cal = calibLeft[t.id] != null ? `<b>${calibLeft[t.id]} 秒内把鼠标移到 ${app} 的输入框上…</b>` : t.calib ? `✓ 已校准（窗口左起 ${Math.round(t.calib.fx * 100)}%、上起 ${Math.round(t.calib.fy * 100)}%）` : '⚠ 还没校准';
    return `<div class="ag-tc">${head}
      ${inp(t, 'proc', '进程名（逗号分开）', t.kind === 'trae-gui' ? 'Trae.exe, Trae CN.exe' : WB_PROCS)}
      ${inp(t, 'title', '窗口标题里要有的字（可空）', '')}
      <p class="small muted">开了好几个 ${short} 窗口时，这里填某个窗口标题里才有的字（一般是项目名），就只往那个窗口贴；空着就贴到最大的那个。想给不同窗口派活，就多建几个目标、各填各的（比如「TRAE 宝」填 lele-pet、「TRAE 2」填 课件）。</p>
      <div class="btns"><button data-agset="listwin" data-tid="${esc(t.id)}">📋 列出当前 ${short} 窗口</button></div>
      ${winList[t.id] === undefined ? '' : winList[t.id] && winList[t.id]!.length ? `<p class="small">点一个就填进上面（会去掉末尾的程序名）：</p><div class="btns ag-wins">${winList[t.id]!.map((w) => `<button data-agset="pickwin" data-tid="${esc(t.id)}" data-title="${esc(titleKeyword(w))}" title="${esc(w)}">${esc(w)}</button>`).join('')}</div>` : `<p class="note err ag-note">没找到 ${short} 窗口：先把它打开；还找不到的话核对上面的进程名</p>`}
      ${inp(t, 'cwd', '项目文件夹（可空，只用来打开文件夹）', 'D:\\projects\\xxx')}
      <div class="btns"><button data-agset="find" data-tid="${esc(t.id)}">🔍 找 ${short} 窗口</button><button data-agset="calib" data-tid="${esc(t.id)}" class="primary" ${calibLeft[t.id] != null ? 'disabled' : ''}>🎯 校准输入框位置</button></div>
      <p class="small">${cal}</p>${note(t.id)}
      ${t.kind === 'workbuddy-gui' ? '<p class="small">⚠ WorkBuddy 桌面版的进程名是按常见名先填的，第一次用请点「找 WorkBuddy 窗口」；找不到就打开任务管理器看它的进程名，改到上面。</p>' : ''}
      <label class="ag-f ag-chk"><input type="checkbox" data-agf="noreport" data-tid="${esc(t.id)}" ${t.noreport ? '' : 'checked'}/> <span>让它做完回报（派活内容末尾会加一小段说明，让 ${short} 做完后在终端运行一条命令通知桌宠：任务卡从「已发送」变成「做完了/出错了」并显示它的一句话总结）</span></label>
      <p class="small">⚠ 要在 ${short} 里允许它运行终端命令（它第一次运行时会问你，点允许；或在它的设置里把终端命令设成自动运行），不然它做完也通知不到。说明里带着本机口令，只能发到这台电脑上的桌宠。</p>
      <p class="small muted">发送时：先备份剪贴板 → 写入内容 → 把 ${short} 切到前台 → 点一下校准的输入框 → Ctrl+V → 回车 → 1 秒后把剪贴板换回来（只备份文字；剪贴板里原来是图片的话会丢）。前台不是 ${short} 就中止。${app}没有进度回传：开了「让它做完回报」就等它回报，没开只显示「已派给 ${esc(t.name)}」。窗口挪动、改大小没关系（按比例记的）；它改了界面布局要重新校准。</p>
    </div>`;
  }
  const base = cliBase(t.kind);
  const C: Record<CliBase, { line: string; cmdPh: string; extraPh: string; perm: string }> = {
    claude: { line: 'claude -p [额外参数]（内容从标准输入给）', cmdPh: 'C:\\Users\\你\\.local\\bin\\claude.exe', extraPh: '例：--model sonnet', perm: 'Claude Code 遇到要审批的操作会直接跳过' },
    codex: { line: 'codex exec [额外参数] -（内容从标准输入给）', cmdPh: 'C:\\Users\\你\\AppData\\Roaming\\npm\\codex.cmd', extraPh: '例：--skip-git-repo-check', perm: 'Codex 默认是只读沙箱，可能只给方案不动手' },
    workbuddy: { line: 'codebuddy -p --output-format json --permission-mode acceptEdits [额外参数]（内容从标准输入给；没有 codebuddy 就用 cbc）', cmdPh: 'C:\\Users\\你\\AppData\\Roaming\\npm\\codebuddy.cmd', extraPh: '例：--permission-mode plan、--model xxx', perm: 'WorkBuddy 用 acceptEdits：能改项目里的文件，跑命令、联网这类要审批的操作会被挡住（不会自己批）；只想要方案就在额外参数写 --permission-mode plan' },
    dsh: { line: 'dsh --profile headless --permission-mode workspace-write [额外参数] -（内容从标准输入给；写入了状态提醒配置的话会多一个 --patch）', cmdPh: '空着找 dsh；用 npx 方式就填 npx', extraPh: '例：--permission-mode read-only', perm: 'DeepSeek Harness 用 workspace-write：只能写项目文件夹里面；无头模式没有审批窗口，要审批的操作会被拒' },
  };
  const c = C[base];
  return `<div class="ag-tc">${head}
    ${inp(t, 'cwd', '项目文件夹（必填，命令在这里跑）', 'D:\\projects\\xxx')}
    ${inp(t, 'cmd', '命令路径（可空，空着就自动找）', c.cmdPh)}
    ${inp(t, 'extra', '额外参数（可空）', c.extraPh)}
    <div class="btns"><button data-agset="which" data-tid="${esc(t.id)}">🔍 检查命令</button></div>${note(t.id)}
    <p class="small muted">会在后台运行：${esc(c.line)}。不加任何跳过审批的参数（-y、--dangerously-skip-permissions 这类乐乐一律不加），所以${esc(c.perm)}；要放宽权限，自己在额外参数或它自己的设置里改（自己决定）。</p>
    ${hookBlock(t)}
  </div>`;
}

const writeBtns = (k: string, file: string, dir: string, extra = '') => `<div class="btns"><button data-agset="copy" data-src="${esc(k.replace(':', '-'))}">📋 复制</button>${dir ? (askWrite === k ? `<span class="ag-ask">写入 ${esc(file)}？原来有的会先备份成 .lele-bak-时间，你自己的别的 hook 不动。${extra}</span><button data-agset="write-yes" data-k="${esc(k)}" class="primary">确定写入</button><button data-agset="write-no">取消</button>` : `<button data-agset="write" data-k="${esc(k)}">写入项目级配置…</button>`) : ''}</div>${note(k)}`;

function hookBlock(t: AgentTarget): string {
  if (!info || !info.port) return '<p class="note err">状态提醒服务没起来，生成不了配置</p>';
  const dir = t.cwd.trim();
  if (t.kind === 'workbuddy-cli') {
    const k = `${t.id}:workbuddy`;
    const file = dir ? workbuddyFile(dir) : '（先填项目文件夹）';
    return `<details class="ag-hk"><summary>📮 WorkBuddy 状态提醒（hooks）</summary>
      <p class="small">写到项目里的 <span class="mono">${esc(file)}</span>（项目本地配置，不改全局 ~/.codebuddy/settings.json）。WorkBuddy 的 hooks 和 Claude Code 写法一样：开始一轮→「开始了」，用工具→「思考中」，要你点同意→「等你审批」，做完→「做完了」，出错→「出错了」。WorkBuddy 在 Windows 上用 Git Bash 跑 hook，所以要装 Git for Windows（自带 curl）。改完要在 WorkBuddy 里打一次 <span class="mono">/hooks</span> 审核通过才生效。拿不到 hooks 的话，桌宠只显示「已派出」和命令结束时的结果。</p>
      ${pre(`${t.id}-workbuddy`, JSON.stringify(workbuddyHooks(info), null, 2))}
      ${writeBtns(k, file, dir)}
    </details>`;
  }
  if (t.kind === 'dsh-cli') {
    const k = `${t.id}:dsh`;
    const hf = dir ? dshHooksFile(dir) : '（先填项目文件夹）';
    const pf = dir ? dshPatchFile(dir) : '（先填项目文件夹）';
    return `<details class="ag-hk"><summary>📮 DeepSeek Harness 状态提醒（实验性）</summary>
      <p class="small"><b>⚠ 实验性</b>：DeepSeek Harness 还是开发者预览版，状态提醒靠它的实验性桥接插件 <span class="mono">@deepseek-ai/dsh-hooks-claude-code</span>（读 Claude Code 写法的 hooks 配置），以后可能会变。它只有「开始了 / 思考中 / 做完了」，<b>没有「等你审批」</b>；出错看命令结束时的退出码。</p>
      <p class="small">① 先在 PowerShell 里装一次桥接插件（要有 pnpm）：</p>${pre(`${t.id}-dshplug`, DSH_PLUGIN_CMD)}<div class="btns"><button data-agset="copy" data-src="${esc(t.id)}-dshplug">📋 复制</button></div>
      <p class="small">② 写入两个文件：<span class="mono">${esc(hf)}</span>（hooks）和 <span class="mono">${esc(pf)}</span>（挂插件的覆盖层）。乐乐派活时看到覆盖层就自动加 <span class="mono">--patch</span>，只对这次运行生效，不改你的 dsh 配置。</p>
      ${pre(`${t.id}-dsh`, JSON.stringify(dshHooks(info), null, 2))}
      ${writeBtns(k, hf, dir, ' 会同时写覆盖层。')}
      <label class="ag-f ag-chk"><input type="checkbox" data-agf="nohooks" data-tid="${esc(t.id)}" ${t.nohooks ? '' : 'checked'}/> <span>派活时带上覆盖层（还没装桥接插件、dsh 起不来的话先取消勾选）</span></label>
    </details>`;
  }
  if (t.kind === 'claude-cli') {
    const k = `${t.id}:claude`;
    const file = dir ? claudeFile(dir) : '（先填项目文件夹）';
    return `<details class="ag-hk"><summary>📮 Claude Code 状态提醒（hooks）</summary>
      <p class="small">写到项目里的 <span class="mono">${esc(file)}</span>（只对这个项目生效，不改全局 ~/.claude/settings.json）。用的是 Claude Code 的 HTTP hook：开始一轮→「开始了」，用工具→「思考中」，要你点同意→「等你审批」，做完→「做完了」，出错→「出错了」。改完重开一次 Claude Code（或在里面打 /hooks 看一眼）生效。在终端里直接用 claude 也会提醒。</p>
      ${pre(`hk-${t.id}-c`, JSON.stringify(claudeHooks(info), null, 2))}
      <div class="btns"><button data-agset="copy" data-src="hk-${esc(t.id)}-c">📋 复制</button>${dir ? (askWrite === k ? `<span class="ag-ask">写入 ${esc(file)}？原来有的会先备份成 .lele-bak-时间，你自己的别的 hook 不动。</span><button data-agset="write-yes" data-k="${esc(k)}" class="primary">确定写入</button><button data-agset="write-no">取消</button>` : `<button data-agset="write" data-k="${esc(k)}">写入项目级配置…</button>`) : ''}</div>${note(k)}
    </details>`;
  }
  const k = `${t.id}:codex`;
  const file = dir ? codexFile(dir) : '（先填项目文件夹）';
  return `<details class="ag-hk"><summary>📮 Codex 状态提醒（hooks / notify）</summary>
    <p class="small"><b>做法一（推荐）：项目级 hooks</b> → <span class="mono">${esc(file)}</span>。开始一轮→「开始了」，要审批→「等你审批」，做完→「做完了」。Codex 只在「信任」的项目里读项目 hooks；第一次在 Codex 里打 <span class="mono">/hooks</span> 把这几条点成信任。需要系统里有 curl（Windows 10 起自带 curl.exe）。</p>
    ${pre(`hk-${t.id}-x`, JSON.stringify(codexHooks(info), null, 2))}
    <div class="btns"><button data-agset="copy" data-src="hk-${esc(t.id)}-x">📋 复制</button>${dir ? (askWrite === k ? `<span class="ag-ask">写入 ${esc(file)}？原来有的会先备份，你自己的别的 hook 不动。</span><button data-agset="write-yes" data-k="${esc(k)}" class="primary">确定写入</button><button data-agset="write-no">取消</button>` : `<button data-agset="write" data-k="${esc(k)}">写入项目级配置…</button>`) : ''}</div>${note(k)}
    <p class="small"><b>做法二：notify（只有「做完了」）</b>。它只能写在全局 <span class="mono">%USERPROFILE%\\.codex\\config.toml</span>，乐乐不替你改，复制下面这段自己贴到文件最上面：</p>
    ${pre(`hk-${t.id}-n`, codexNotify(info))}
    <div class="btns"><button data-agset="copy" data-src="hk-${esc(t.id)}-n">📋 复制</button></div>
  </details>`;
}

export function agentSec(): string {
  const c = agentCfg();
  const srv = !info ? '<p class="note err">读不到状态提醒服务</p>'
    : info.port ? `<p>✓ 在运行：<span class="mono">http://127.0.0.1:${info.port}</span>（只在这台电脑上能连）${info.port !== info.default_port ? `　⚠ 默认端口 ${info.default_port} 被占了，换成了 ${info.port}；以前生成的配置要重新复制/写入` : ''}</p>`
    : `<p class="note err">没起来：${esc(info.err)}</p>`;
  const tok = info?.token || '';
  return `<p class="lead">桌宠右键或底栏「🤖 派活」：按住说话或打字 → 确认卡 → 点「确认发送」才发。下面设置派给谁，以及让 Claude Code / Codex / WorkBuddy / DeepSeek Harness 做事时桌宠跟着提醒（思考中 / 等你审批 / 做完了 / 出错）。</p>
  <h3 class="ag-h3">派给谁</h3>
  ${c.targets.map(targetCard).join('')}
  <div class="btns"><button data-agset="add" data-kind="trae-gui">＋ TRAE 宝</button><button data-agset="add" data-kind="claude-cli">＋ Claude Code</button><button data-agset="add" data-kind="codex-cli">＋ Codex</button><button data-agset="add" data-kind="workbuddy-cli">＋ WorkBuddy</button><button data-agset="add" data-kind="workbuddy-gui">＋ WorkBuddy 桌面版</button><button data-agset="add" data-kind="dsh-cli">＋ DeepSeek Harness</button></div>
  <h3 class="ag-h3">状态提醒服务</h3>
  ${srv}
  <div class="ag-tok"><span>口令（token）：</span><span class="mono">${esc(showTok ? tok : tok ? tok.slice(0, 4) + '••••••••' + tok.slice(-4) : '')}</span>
    <button data-agset="tok-show">${showTok ? '藏起来' : '显示'}</button><button data-agset="tok-copy">📋 复制</button><button data-agset="tok-reset">重新生成</button></div>
  ${note('tok')}
  <p class="small muted">别的程序要带上这个口令才能给桌宠发状态（请求头 X-Lele-Token，或网址里 ?token=）。重新生成后，以前复制/写入的 hooks 配置要重新弄一次。</p>
  ${info?.port ? `<details class="ag-hk"><summary>🧪 自己测一下</summary>
    <p class="small">在 PowerShell 里粘贴运行，桌宠应该跳起来提醒「等你审批」：</p>${pre('ag-ps', psTest(info))}<div class="btns"><button data-agset="copy" data-src="ag-ps">📋 复制</button></div>
    <p class="small">或者用 curl.exe：</p>${pre('ag-curl', curlTest(info))}<div class="btns"><button data-agset="copy" data-src="ag-curl">📋 复制</button><button data-agset="fake">直接让桌宠演示一次</button></div>${note('fake')}
  </details>` : ''}`;
}

type CliCheck = { path: string | null; via: string; npx: string | null; node: string | null };
const nodeMajor = (v: string | null) => (v ? parseInt(v.replace(/^v/, ''), 10) || 0 : 0);
/** 「检查命令」：claude / codex / codebuddy·cbc / dsh·npx；找到了顺便给出真正会跑的那条命令 */
export async function checkCmd(t: AgentTarget): Promise<{ t: string; ok: boolean }> {
  const base = cliBase(t.kind);
  const r = await invoke<CliCheck>('agent_check', { kind: t.kind, cmd: t.cmd || null }).catch(() => null);
  const pv = await invoke<string[]>('agent_cli_preview', { target: cliTarget(t) }).catch(() => null);
  const line = pv ? `\n会跑：${pv.map((x) => (/\s/.test(x) ? `"${x}"` : x)).join(' ')}` : '';
  if (!r) return { t: '检查不了（读不到系统命令）', ok: false };
  const nodeT = r.node ? `Node.js ${r.node}` : '没找到 Node.js';
  if (r.path) {
    let warn = '';
    if (base === 'dsh' && nodeMajor(r.node) && nodeMajor(r.node) < 24) warn = `\n⚠ ${nodeT}：DeepSeek Harness 要 Node.js 24 或更新，先升级`;
    const via = base === 'workbuddy' && r.via ? `（${r.via}）` : base === 'dsh' && r.via === 'npx' ? '（npx 方式：没下载过会直接报错，不会自动装）' : '';
    return { t: `✓ 找到了${via}：${r.path}${base === 'dsh' || base === 'workbuddy' ? ` · ${nodeT}` : ''}${warn}${line}`, ok: !warn };
  }
  if (t.cmd) return { t: `设置里填的命令找不到：${t.cmd}`, ok: false };
  if (base === 'dsh' && r.npx) {
    return { t: `没装 dsh 命令，但有 npx（${r.npx}，${nodeT}）。可以把上面的「命令路径」填成 npx 用 npx 方式跑（先自己在 PowerShell 运行一次 npx @deepseek-ai/dsh --version 下载；需 Node.js 24+），或者 npm install -g @deepseek-ai/dsh 装上。乐乐不会替你安装。`, ok: false };
  }
  return { t: INSTALL_HINT[base], ok: false };
}

/** 处理了返回 true；rerender = 设置页重画 */
export async function agentClick(b: HTMLElement, rerender: () => void): Promise<boolean> {
  const a = b.dataset.agset;
  if (!a) return false;
  repaint = rerender;
  const tid = b.dataset.tid || '';
  const t = agentCfg().targets.find((x) => x.id === tid);
  if (a === 'add') { await saveAgentCfg((c) => { c.targets.push(newTarget(b.dataset.kind as AgentKind)); }); return true; }
  if (a === 'del' && t) { await saveAgentCfg((c) => { c.targets = c.targets.filter((x) => x.id !== tid); }); return true; }
  if (a === 'which' && t) {
    notes[t.id] = await checkCmd(t);
    rerender(); return true;
  }
  if (a === 'listwin' && t) {
    const ws = await invoke<{ title: string }[]>('trae_list', { procs: t.proc || (t.kind === 'trae-gui' ? 'Trae.exe' : WB_PROCS) }).catch(() => []);
    winList[t.id] = (ws || []).map((w) => w.title).filter(Boolean);
    rerender(); return true;
  }
  if (a === 'pickwin' && t) {
    const kw = b.dataset.title || '';
    await saveAgentCfg((c) => { const x = c.targets.find((y) => y.id === tid); if (x) x.title = kw; });
    delete winList[t.id];
    notes[t.id] = { t: `✓ 窗口标题关键字填成「${kw}」。可以点「找 ${t.kind === 'trae-gui' ? 'TRAE' : 'WorkBuddy'} 窗口」确认一下`, ok: true };
    rerender(); return true;
  }
  if (a === 'find' && t) {
    const w = await invoke<{ title: string; app: string; w: number; h: number } | null>('trae_find', { procs: t.proc || (t.kind === 'trae-gui' ? 'Trae.exe' : WB_PROCS), title: t.title || '' }).catch(() => null);
    const app = t.kind === 'trae-gui' ? 'TRAE 宝' : 'WorkBuddy 桌面版';
    notes[t.id] = w ? { t: `✓ 找到了：${w.app} ·「${w.title}」(${w.w}×${w.h})`, ok: true } : { t: `没找到 ${app} 窗口：先把 ${app} 打开；还找不到的话，打开任务管理器看它的进程名，填到上面`, ok: false };
    rerender(); return true;
  }
  if (a === 'calib' && t) {
    calibLeft[t.id] = 5; rerender();
    for (let i = 4; i >= 0; i--) { await new Promise((r) => setTimeout(r, 1000)); calibLeft[t.id] = i; repaint(); }
    delete calibLeft[t.id];
    try {
      const [fx, fy] = await invoke<[number, number]>('trae_calib', { procs: t.proc || (t.kind === 'trae-gui' ? 'Trae.exe' : WB_PROCS), title: t.title || '' });
      await saveAgentCfg((c) => { const x = c.targets.find((y) => y.id === tid); if (x) x.calib = { fx, fy }; });
      notes[t.id] = { t: '✓ 记住了输入框位置。可以去「🤖 派活」发一句试试', ok: true };
    } catch (err) {
      notes[t.id] = { t: String((err as Error)?.message || err), ok: false };
    }
    rerender(); return true;
  }
  if (a === 'copy') {
    const el = document.getElementById(b.dataset.src || '');
    try { await navigator.clipboard.writeText(el?.textContent || ''); b.textContent = '✓ 已复制'; } catch { b.textContent = '复制失败，手动选中复制'; }
    return true;
  }
  if (a === 'write') { askWrite = b.dataset.k || ''; rerender(); return true; }
  if (a === 'write-no') { askWrite = ''; rerender(); return true; }
  if (a === 'write-yes') {
    const k = b.dataset.k || '';
    askWrite = '';
    const [id, which] = k.split(':');
    const tt = agentCfg().targets.find((x) => x.id === id);
    if (!tt || !tt.cwd.trim() || !info) return true;
    const dir = tt.cwd.trim();
    const file = which === 'claude' ? claudeFile(dir) : which === 'workbuddy' ? workbuddyFile(dir) : which === 'dsh' ? dshHooksFile(dir) : codexFile(dir);
    const ours = which === 'claude' ? claudeHooks(info) : which === 'workbuddy' ? workbuddyHooks(info) : which === 'dsh' ? dshHooks(info) : codexHooks(info);
    try {
      const old = await invoke<string | null>('agent_read_text', { path: file });
      let text: string;
      try { text = mergeHooks(old, ours as never); } catch { throw new Error('原来的文件不是正确的 JSON，没改它。先手动修好或用「复制」自己贴'); }
      const bak = await invoke<string>('agent_write_text', { path: file, content: text });
      let more = '';
      if (which === 'dsh') {
        const pf = dshPatchFile(dir);
        const bak2 = await invoke<string>('agent_write_text', { path: pf, content: dshPatch(file) });
        more = `；覆盖层：${pf}${bak2 ? `（原来的备份在 ${bak2}）` : ''}。记得先装桥接插件（上面第 ① 步）`;
      }
      notes[k] = { t: `✓ 写好了：${file}${bak ? `（原文件备份在 ${bak}）` : '（原来没有这个文件，新建的）'}${more}${which === 'workbuddy' ? '。去 WorkBuddy 里打 /hooks 审核一次' : ''}`, ok: true };
    } catch (err) {
      notes[k] = { t: `没写成：${String((err as Error)?.message || err)}`, ok: false };
    }
    rerender(); return true;
  }
  if (a === 'tok-show') { showTok = !showTok; rerender(); return true; }
  if (a === 'tok-copy') { try { await navigator.clipboard.writeText(info?.token || ''); notes.tok = { t: '✓ 已复制口令', ok: true }; } catch { notes.tok = { t: '复制失败', ok: false }; } rerender(); return true; }
  if (a === 'tok-reset') { await invoke('agent_token_reset').catch(() => {}); await loadAgentInfo(); notes.tok = { t: '✓ 换了新口令。以前的 hooks 配置要重新复制/写入', ok: true }; rerender(); return true; }
  if (a === 'fake') {
    await invoke('agent_fake_event', { ev: { source: 'test', task_id: 'demo', event: 'approval', title: '演示', message: '这是一条演示提醒（不是真的审批）' } }).catch(() => {});
    notes.fake = { t: '已发，去看桌宠', ok: true }; rerender(); return true;
  }
  return true;
}

/** 输入框改了就存（处理了返回 true） */
export async function agentChange(el: HTMLInputElement | HTMLSelectElement): Promise<boolean> {
  const f = el.dataset.agf as keyof AgentTarget | undefined;
  const tid = el.dataset.tid;
  if (!f || !tid) return false;
  const v = el.value;
  const checked = (el as HTMLInputElement).type === 'checkbox' ? (el as HTMLInputElement).checked : null;
  await saveAgentCfg((c) => {
    const t = c.targets.find((x) => x.id === tid);
    if (!t) return;
    if (f === 'kind') {
      const was = t.kind;
      t.kind = v as AgentKind;
      if (t.kind === 'trae-gui' && (!t.proc || was === 'workbuddy-gui')) t.proc = 'Trae.exe, Trae CN.exe';
      if (t.kind === 'workbuddy-gui' && (!t.proc || was === 'trae-gui')) t.proc = WB_PROCS;
      if (isGui(t.kind) && !isGui(was)) t.calib = null;
    } else if (f === 'nohooks') t.nohooks = checked === false;
    else if (f === 'noreport') t.noreport = checked === false;
    else (t as unknown as Record<string, unknown>)[f] = v.trim();
  });
  return true;
}
