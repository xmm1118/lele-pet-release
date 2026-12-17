/**
 * 派活窗口（2026-12-12）：说一句 / 打几个字 → 确认卡（大字号，目标和内容都能改）→ 点「确认发送」才发。
 * 下面是任务列表：Claude Code / Codex hooks 发来的、我们自己跑的命令行任务、派给 TRAE 宝的记录。
 */
import { esc } from '../util';
import { invoke, listen, openWindow, QS } from '../platform';
import { recording, startRecording, stopRecording, transcribe } from '../ai';
import {
  agentCfg, saveAgentCfg, sendTo, srcName, EV_ICO, EV_TEXT, hm, migrateAgentCfg, isGui, workbuddyHooks, dshHooks, dshPatch, cliTarget,
  parseRoute, cliBase, RESUME_OK, guiText, reportNote, autoPick, taskCat, CAT_NAME,
  type AgentCfg, type AgentInfo, type AgentKind, type AgentTask, type AgentTarget,
} from '../agent';
import { subscribe } from '../store';

let root: HTMLElement;
let stage: 'compose' | 'confirm' = 'compose';
let draft = '';
let target = '';
let msg: { t: string; ok: boolean } | null = null;
let sending = false;
let tasks: AgentTask[] = [];
const open = new Set<string>();
let micBusy = false;
/** 「↩ 接着做」：接的是哪条任务（目标锁定、发回同一段对话） */
let resumeOf: AgentTask | null = null;
/** 一句话里点名后，卡上的小提示 */
let routeNote = '';
/** 没点名时自动选的（卡上显示「自动选了 X，原因…」+ 一键改） */
let auto: { id: string; reason: string; alts: string[] } | null = null;

/** 任务来源 → 类型（老任务没记 kind/target 时用） */
const SRC_KIND: Record<string, AgentKind> = { claude: 'claude-cli', codex: 'codex-cli', workbuddy: 'workbuddy-cli', codebuddy: 'workbuddy-cli', dsh: 'dsh-cli', trae: 'trae-gui', 'workbuddy-gui': 'workbuddy-gui' };
/** 这条任务是派给哪个目标的（先按记下的目标 id，删了/没记就按类型找第一个） */
function taskTarget(t: AgentTask): AgentTarget | undefined {
  const c = agentCfg();
  const byId = t.target ? c.targets.find((x) => x.id === t.target) : undefined;
  if (byId) return byId;
  const k = t.kind || (t.source in KIND_SET ? (t.source as AgentKind) : SRC_KIND[t.source]);
  return k ? c.targets.find((x) => x.kind === k) : undefined;
}
const KIND_SET: Record<string, 1> = { 'trae-gui': 1, 'claude-cli': 1, 'codex-cli': 1, 'workbuddy-cli': 1, 'dsh-cli': 1, 'workbuddy-gui': 1 };
/** 「接着做」按钮的说明（空 = 能接上同一段对话） */
function resumeHint(t: AgentTask, tg: AgentTarget): string {
  if (isGui(tg.kind)) return `只是贴到 ${tg.name} 当前打开的对话${t.wtitle ? `（窗口「${t.wtitle}」）` : ''}`;
  if (!RESUME_OK[cliBase(tg.kind)]) return '这个 agent 不支持续接，会开新对话';
  if (!t.session) return '这次没拿到会话号，会开新对话';
  return '';
}
/** 进确认卡：一句话里点名了就自动选目标、去掉点名的字（接着做时不认） */
function enterConfirm() {
  routeNote = '';
  auto = null;
  if (!resumeOf) {
    const c = agentCfg();
    const r = parseRoute(draft, c.targets, c.lastByKind || {}, c.last || '');
    if (r) {
      target = r.id;
      draft = r.text;
      const name = c.targets.find((x) => x.id === r.id)?.name || r.id;
      routeNote = `🎯 你说了「${r.said}」，已选 ${name}${r.note ? '。' + r.note : ''}`;
    } else {
      // 没点名：按活的类型、上次用过、能不能直接用 自动挑（2026-12-15）
      const a = autoPick(draft, c.targets, c.hist || [], c.lastByKind || {}, c.last || '');
      if (a) { target = a.id; auto = { id: a.id, reason: a.reason, alts: a.alts }; }
    }
  }
  stage = 'confirm';
}

const curTarget = () => {
  const c = agentCfg();
  return c.targets.find((t) => t.id === target) || c.targets.find((t) => t.id === c.last) || c.targets[0];
};

export async function mountAgent(el: HTMLElement) {
  root = el;
  document.title = '乐乐 · 派活';
  target = agentCfg().last || agentCfg().targets[0]?.id || '';
  const want = QS.get('tab');
  if (want) open.add(want);
  tasks = (await invoke<AgentTask[] | null>('agent_tasks').catch(() => [])) || [];   // 浏览器预览（mock）返回 null
  await listen<AgentTask & { cleared?: boolean }>('agent-status', async () => {
    tasks = await invoke<AgentTask[]>('agent_tasks').catch(() => tasks);
    paintTasks();
  });
  await listen<string>('open-tab', (id) => { if (id) { open.add(id); paintTasks(); document.getElementById(`t-${id}`)?.scrollIntoView({ block: 'center' }); } });
  subscribe(() => { if (document.activeElement?.id !== 'agText' && !sending) paintTop(); });
  el.innerHTML = `<div class="ag-win"><section id="agTop"></section><h2 class="ag-h">任务 <button data-ag="clear-done" class="ag-small">清除已结束的</button></h2><section id="agTasks"></section></div>`;
  el.addEventListener('click', onClick);
  el.addEventListener('change', onChange);
  el.addEventListener('input', (e) => { const t = e.target as HTMLTextAreaElement; if (t.id === 'agText') draft = t.value; });
  bindMic();
  paintTop();
  paintTasks();
  (window as unknown as { __agentWin: unknown }).__agentWin = {
    stage: () => stage,
    setDraft: (s: string) => { resumeOf = null; draft = s; enterConfirm(); paintTop(); return !!root.querySelector('[data-ag=send]'); },
    /** 自检：点名解析（给一组目标，不动她的设置） */
    route: (s: string, targets: AgentTarget[], lastByKind: Record<string, string> = {}, last = '') => parseRoute(s, targets, lastByKind as never, last),
    /** 自检：没点名时自动选（给一组目标和记录，不动她的设置） */
    auto: (s: string, targets: AgentTarget[], hist: { id: string; at: number; cat: 'code' | 'doc' | 'other' }[] = [], lastByKind: Record<string, string> = {}, last = '') => ({ ...autoPick(s, targets, hist, lastByKind as never, last), catName: CAT_NAME[taskCat(s)] }),
    /** 自检：卡上自动选的提示和一键改按钮 */
    autoCard: () => ({ text: root.querySelector('.ag-auto')?.textContent || '', alts: [...root.querySelectorAll<HTMLButtonElement>('[data-ag=alt]')].map((x) => x.dataset.id || '') }),
    clickAlt: (id: string) => { const b = root.querySelector<HTMLButtonElement>(`[data-ag=alt][data-id="${CSS.escape(id)}"]`); if (!b) return null; b.click(); return root.querySelector<HTMLSelectElement>('#agTarget')?.value || ''; },
    /** 自检：确认卡上现在是什么 */
    card: () => { const sel = root.querySelector<HTMLSelectElement>('#agTarget'); return { stage, target: sel?.value || '', locked: !!sel?.disabled, text: root.querySelector<HTMLTextAreaElement>('#agText')?.value || '', note: routeNote, resume: resumeOf?.id || '', hint: root.querySelector('.ag-resume-hint')?.textContent || '' }; },
    /** 自检：点任务卡上的「接着做」 */
    resumeTask: (id: string) => { const b = root.querySelector<HTMLButtonElement>(`[data-ag=resume][data-id="${CSS.escape(id)}"]`); if (!b) return false; b.click(); return true; },
    /** 自检：任务卡上的「接着做」按钮和说明 */
    resumeBtn: (id: string) => { const el = document.getElementById(`t-${id}`); return el ? { has: !!el.querySelector('[data-ag=resume]'), hint: el.querySelector('.ag-rh')?.textContent || '' } : null; },
    /** 自检：粘贴派活时末尾加的回报说明 */
    guiText: (t: AgentTarget, body: string, i: AgentInfo, tid: string) => guiText(t, body, i, tid),
    reportNote: (i: AgentInfo, source: string, tid: string) => reportNote(i, source, tid),
    tasks: () => tasks.length,
    /** 自检：拿一个不存在的命令试发，看提示 */
    trySend: async (kind: AgentKind, cwd: string) => { try { return await sendTo({ id: 'smoke', kind, name: kind, cwd, cmd: '' }, '冒烟测试'); } catch (e) { return 'ERR ' + String((e as Error)?.message || e); } },
    /** 自检：列表里的目标 / 确认卡选到某个目标 */
    targets: () => agentCfg().targets.map((t) => ({ id: t.id, kind: t.kind, name: t.name })),
    pick: (id: string) => { target = id; resumeOf = null; routeNote = ''; stage = 'confirm'; if (!draft) draft = '冒烟测试：只选目标不发送'; paintTop(); const sel = root.querySelector<HTMLSelectElement>('#agTarget'); return { value: sel?.value || '', text: sel?.selectedOptions[0]?.textContent || '', options: [...(sel?.options || [])].map((o) => o.textContent) }; },
    /** 自检：真正会跑的命令（Rust 拼的） */
    preview: (kind: AgentKind, cwd: string, cmd = '', extra = '', resume = '') => invoke<string[]>('agent_cli_preview', { target: cliTarget({ id: 'smoke', kind, name: kind, cwd, cmd, extra }, resume) }),
    /** 自检：hooks 配置生成的内容 */
    hooks: async () => { const i = await invoke<AgentInfo>('agent_info'); return { workbuddy: workbuddyHooks(i), dsh: dshHooks(i), patch: dshPatch('C:\\proj\\.dsh\\lele-hooks.json'), port: i.port }; },
    /** 自检：老存档（只有前三个、Claude 改过文件夹）升级后补上两个新的；她删掉的不再补 */
    migrateTest: () => {
      const old: AgentCfg = { targets: [{ id: 'trae', kind: 'trae-gui', name: 'TRAE 宝', cwd: '' }, { id: 'claude', kind: 'claude-cli', name: '我的 Claude', cwd: 'D:\\p' }, { id: 'codex', kind: 'codex-cli', name: 'Codex', cwd: '' }] };
      const a = migrateAgentCfg(old);
      const deleted: AgentCfg = { targets: [{ id: 'claude', kind: 'claude-cli', name: 'Claude Code', cwd: '' }], seeded: ['trae', 'claude', 'codex', 'workbuddy', 'dsh'] };
      const b = migrateAgentCfg(deleted);
      return { changed: a, ids: old.targets.map((t) => t.id), claude: old.targets[1], again: b, deletedIds: deleted.targets.map((t) => t.id) };
    },
  };
}

function paintTop() {
  const box = root.querySelector('#agTop');
  if (!box) return;
  const c = agentCfg();
  const t = curTarget();
  const opts = c.targets.map((x) => `<option value="${esc(x.id)}" ${x.id === t?.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
  const warn = !t ? '先在 设置 → 派活 里加一个目标'
    : isGui(t.kind) ? (t.calib ? '' : `⚠ 还没校准 ${t.name} 的输入框位置（设置 → 派活）`)
    : !t.cwd ? `⚠ 还没设 ${t.name} 的项目文件夹（设置 → 派活）` : '';
  const m = msg ? `<p class="ag-msg ${msg.ok ? 'ok' : 'err'}">${esc(msg.t)}</p>` : '';
  if (stage === 'compose') {
    box.innerHTML = `<h1>🤖 派活</h1>
      <p class="ag-lead">按住 🎤 说，或者直接打字。下一步会先给你看确认卡，点「确认发送」才会发出去。</p>
      <textarea id="agText" class="ag-text" rows="4" placeholder="想让它做什么？">${esc(draft)}</textarea>
      <div class="ag-row"><button id="agMic" class="ag-mic ${recording() ? 'rec' : ''}" ${micBusy ? 'disabled' : ''}>🎤 按住说话</button><button data-ag="next" class="primary ag-big">下一步：确认 ›</button></div>
      ${m}`;
    return;
  }
  if (resumeOf) {
    const tg = t;
    const hint = tg ? resumeHint(resumeOf, tg) : '';
    box.innerHTML = `<h1>↩ 接着做</h1>
    <div class="ag-card">
      <label class="ag-lab">派给（接着做时不能换）</label>
      <select id="agTarget" class="ag-sel" disabled><option value="${esc(tg?.id || '')}" selected>${esc(tg?.name || '目标已删除')}</option></select>
      <p class="ag-tm">接着：${esc(resumeOf.title || resumeOf.prompt || srcName(resumeOf))}</p>
      <p class="ag-msg ${hint ? 'err' : 'ok'} ag-resume-hint">${esc(hint ? '⚠ ' + hint : '✓ 发回同一段对话，它记得前面做过什么')}</p>
      ${warn ? `<p class="ag-msg err">${esc(warn)}</p>` : ''}
      <label class="ag-lab">新要求</label>
      <textarea id="agText" class="ag-text big" rows="6" placeholder="比如：表头再加粗一点；顺便把第四章也改了">${esc(draft)}</textarea>
      <div class="ag-row"><button data-ag="back">‹ 返回</button><button data-ag="send" class="primary ag-big" ${sending || !tg ? 'disabled' : ''}>${sending ? '发送中…' : '✓ 确认发送'}</button></div>
    </div>${m}`;
    return;
  }
  box.innerHTML = `<h1>确认派活</h1>
    <div class="ag-card">
      <label class="ag-lab">派给</label>
      <select id="agTarget" class="ag-sel">${opts}</select>
      ${routeNote ? `<p class="ag-msg ok ag-route">${esc(routeNote)}</p>` : ''}
      ${auto && auto.id === t?.id ? `<div class="ag-auto"><p class="ag-msg ok ag-route">🤖 自动选了 <b>${esc(t.name)}</b>，原因：${esc(auto.reason)}</p>${auto.alts.length ? `<div class="ag-alts"><span>一键改：</span>${auto.alts.map((id) => c.targets.find((x) => x.id === id)).filter(Boolean).map((x) => `<button data-ag="alt" data-id="${esc(x!.id)}">${esc(x!.name)}</button>`).join('')}</div>` : ''}</div>` : ''}
      ${warn ? `<p class="ag-msg err">${esc(warn)}</p>` : ''}
      <label class="ag-lab">内容（可以直接改）</label>
      <textarea id="agText" class="ag-text big" rows="6">${esc(draft)}</textarea>
      <div class="ag-row"><button data-ag="back">‹ 返回</button><button data-ag="send" class="primary ag-big" ${sending ? 'disabled' : ''}>${sending ? '发送中…' : '✓ 确认发送'}</button></div>
    </div>${m}`;
}

function taskHtml(t: AgentTask): string {
  const on = open.has(t.id);
  const out = t.output || '';
  const short = out.length > 600 && !on ? out.slice(0, 600) + '…' : out;
  const running = t.event === 'start' || t.event === 'thinking' || t.event === 'approval';
  const tg = running ? undefined : taskTarget(t);
  const rh = tg ? resumeHint(t, tg) : '';
  const resumeBtn = tg && (t.ours || t.session || KIND_SET[t.source]) ? `<button data-ag="resume" data-id="${esc(t.id)}" title="${esc(rh || '发回同一段对话')}">↩ 接着做</button>${rh ? `<small class="ag-rh muted">${esc(rh)}</small>` : ''}` : '';
  const body = [
    t.message && t.message !== out ? `<p class="ag-tm">${esc(t.message)}</p>` : '',
    out ? `<pre class="ag-out">${esc(short)}</pre>${out.length > 600 ? `<button data-ag="toggle" data-id="${esc(t.id)}" class="ag-small">${on ? '收起' : '展开全部'}</button>` : ''}` : '',
    t.stderr && t.event === 'error' ? `<pre class="ag-out err">${esc(on ? t.stderr : t.stderr.slice(-800))}</pre>` : '',
  ].join('');
  return `<div class="ag-task ev-${t.event}" id="t-${esc(t.id)}">
    <div class="ag-th"><span class="ag-ico">${EV_ICO[t.event] || '•'}</span><b>${esc(srcName(t))}</b><span class="ag-st">${EV_TEXT[t.event] || t.event}${t.code != null ? ` · 退出码 ${t.code}` : ''}</span><small>${hm(t.at)}</small></div>
    ${t.title ? `<div class="ag-tt">${esc(t.title)}</div>` : ''}
    ${body}
    <div class="ag-tb">${t.cwd ? `<button data-ag="folder" data-path="${esc(t.cwd)}">📂 打开文件夹</button>` : ''}${running && t.ours ? `<button data-ag="stop" data-id="${esc(t.task_id)}">⏹ 停止</button>` : ''}${resumeBtn}<button data-ag="del" data-id="${esc(t.id)}">清除</button></div>
  </div>`;
}

function paintTasks() {
  const box = root.querySelector('#agTasks');
  if (!box) return;
  box.innerHTML = tasks.length ? tasks.map(taskHtml).join('') : '<p class="muted ag-lead">还没有任务。派个活，或者在 设置 → 派活 里给 Claude Code / Codex / WorkBuddy / DeepSeek Harness 配好提醒。</p>';
}

async function onClick(e: Event) {
  const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
  if (!b) return;
  const a = b.dataset.ag;
  if (a === 'next') {
    draft = (root.querySelector<HTMLTextAreaElement>('#agText')?.value || draft).trim();
    if (!draft) { msg = { t: '先说一句或打几个字', ok: false }; return paintTop(); }
    msg = null; resumeOf = null; enterConfirm(); return paintTop();
  }
  if (a === 'alt' && b.dataset.id) { target = b.dataset.id; msg = null; auto = null; routeNote = `✓ 已改成 ${agentCfg().targets.find((x) => x.id === target)?.name || target}`; return paintTop(); }
  if (a === 'back') { stage = 'compose'; msg = null; auto = null; if (resumeOf) { resumeOf = null; draft = ''; } routeNote = ''; return paintTop(); }
  if (a === 'resume' && b.dataset.id) {
    const tk = tasks.find((x) => x.id === b.dataset.id);
    const tg = tk && taskTarget(tk);
    if (!tk || !tg) return;
    resumeOf = tk; target = tg.id; draft = ''; msg = null; routeNote = ''; stage = 'confirm';
    paintTop();
    window.scrollTo({ top: 0 });
    root.querySelector<HTMLTextAreaElement>('#agText')?.focus();
    return;
  }
  if (a === 'send') {
    if (sending) return;
    draft = (root.querySelector<HTMLTextAreaElement>('#agText')?.value || draft).trim();
    const t = curTarget();
    if (!t) return;
    if (!draft) { msg = { t: resumeOf ? '写一句要它接着做什么' : '内容是空的', ok: false }; return paintTop(); }
    const ro = resumeOf;
    const sentText = draft;
    sending = true; msg = null; paintTop();
    try {
      const r = await sendTo(t, draft, ro ? { resume: isGui(t.kind) ? '' : ro.session || '', wtitle: isGui(t.kind) ? ro.wtitle || '' : '' } : {});
      msg = { t: r, ok: true };
      draft = '';
      stage = 'compose';
      resumeOf = null; routeNote = '';
      const cat = taskCat(sentText);
      void saveAgentCfg((c) => { c.last = t.id; c.lastByKind = { ...(c.lastByKind || {}), [t.kind]: t.id }; c.hist = [...(c.hist || []), { id: t.id, at: Date.now(), cat }].slice(-60); });
      auto = null;
    } catch (err) {
      msg = { t: String((err as Error)?.message || err), ok: false };
    }
    sending = false;
    return paintTop();
  }
  if (a === 'toggle' && b.dataset.id) { if (open.has(b.dataset.id)) open.delete(b.dataset.id); else open.add(b.dataset.id); return paintTasks(); }
  if (a === 'folder' && b.dataset.path) { await invoke('open_folder', { path: b.dataset.path }).catch((err) => { msg = { t: String(err), ok: false }; paintTop(); }); return; }
  if (a === 'stop' && b.dataset.id) { await invoke('agent_stop', { id: b.dataset.id }).catch(() => {}); return; }
  if (a === 'del' && b.dataset.id) { await invoke('agent_clear', { id: b.dataset.id }).catch(() => {}); return; }
  if (a === 'clear-done') { await invoke('agent_clear', { id: null }).catch(() => {}); return; }
  if (a === 'settings') void openWindow('settings', { tab: 'agent' });
}

function onChange(e: Event) {
  const el = e.target as HTMLSelectElement;
  if (el.id === 'agTarget') { target = el.value; msg = null; routeNote = ''; auto = null; paintTop(); }
}

/** 按住说话（和桌宠底栏一样走 SenseVoice）：松开后文字填进框里，不会自己发 */
function bindMic() {
  root.addEventListener('pointerdown', async (e) => {
    const mic = (e.target as HTMLElement).closest('#agMic') as HTMLButtonElement | null;
    if (!mic || micBusy) return;
    e.preventDefault();
    try { await startRecording(); mic.classList.add('rec'); mic.textContent = '🎤 在听，说完松开'; } catch (err) { msg = { t: `麦克风打不开：${(err as Error).message || '没有权限'}`, ok: false }; paintTop(); }
  });
  const up = async () => {
    if (!recording()) return;
    micBusy = true; msg = { t: '转成文字…', ok: true }; paintTop();
    try {
      const text = await transcribe(await stopRecording());
      if (!text) throw new Error('没听清，再说一次？');
      draft = (draft ? draft + ' ' : '') + text;
      msg = null;
      enterConfirm();   // 说的话里点名了也一样自动选目标
    } catch (err) {
      msg = { t: String((err as Error)?.message || err), ok: false };
    }
    micBusy = false;
    paintTop();
  };
  root.addEventListener('pointerup', up);
  root.addEventListener('pointercancel', up);
}
