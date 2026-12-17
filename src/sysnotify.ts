/**
 * 电脑通知（她 2026-12-02：「电脑端监控 agent」改成「监控电脑通知即可」）。
 * Rust 端（src-tauri/src/notify.rs）每 3 秒只读查一次 Windows 系统通知库，有新通知就发 `sys-notify` 事件；
 * 这里按设置过滤（全部 / 只看名单 / 名单里的不看），记进本机最近 50 条，番茄钟专注中只记不弹。
 * 只在本机读、只存在本机，不上传。Mac（礼物版）读不到系统通知，整个功能藏起来。
 */
import { invoke, IS_TAURI, listen } from './platform';
import { getStore, mutate, type Settings, type SysNoteItem } from './store';

/** Rust 发过来的一条 */
interface RawNote { id: number; app_id: string; app: string; title: string; body: string; at: number }
export interface NotifyStatus { supported: boolean; on: boolean; err: string; last_ok: number; mode?: string; polls?: number; emitted?: number }
/** 设置页「检测」的结果（Rust notify_diag） */
export interface NotifyDiag {
  supported: boolean; now: number; path: string; exists: boolean; size: number; wal: number; shm: number; modified: number;
  dir_files: string[]; open_ok: boolean; mode: string; errors: string[]; tables: string[]; columns: string; handler_columns: string;
  total: number; toasts: number; max_order: number;
  recent: { at: number; kind: string; app_id: string; app: string; texts: number }[];
  on: boolean; last_ok: number; last_err: string; polls: number; emitted: number;
}

/** 只有 Windows 版能读系统通知 */
export const SYS_NOTIFY_OK = IS_TAURI && typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);

/** 常见软件：AUMID / exe 名里的关键词 → 显示名（注册表里读不到显示名时用） */
const KNOWN: [RegExp, string][] = [
  [/wxwork|wecom/i, '企业微信'],
  [/wechat|weixin/i, '微信'],
  [/feishu|lark|bytedance\.lark/i, '飞书'],
  [/dingtalk/i, '钉钉'],
  [/codex/i, 'Codex'],
  [/claude/i, 'Claude'],
  [/trae/i, 'Trae'],
  [/workbuddy|codebuddy/i, 'WorkBuddy'],
  [/cursor/i, 'Cursor'],
  [/tencent\.qq|\\qq\.exe|^qq$/i, 'QQ'],
  [/teams/i, 'Teams'],
  [/outlook/i, 'Outlook'],
  [/slack/i, 'Slack'],
  [/chrome/i, 'Chrome'],
  [/msedge|microsoftedge/i, 'Edge'],
  [/firefox/i, 'Firefox'],
  [/vscode|visual ?studio ?code/i, 'VS Code'],
  [/windows\.explorer|explorer/i, '资源管理器'],
  [/securityandmaintenance|windows\.defender|sechealth/i, 'Windows 安全'],
  [/windows\.systemtoast|windows\.immersivecontrolpanel|windows\.settings/i, 'Windows 设置'],
];

/** 通知来自哪个软件：注册表里的显示名优先，否则按 AUMID 猜 */
export function appNameOf(app: string, appId: string): string {
  if (app) return app;
  for (const [re, n] of KNOWN) if (re.test(appId)) return n;
  // 「{GUID}\路径\xxx.exe」→ xxx；「公司.产品」→ 产品；「包名_签名!App」→ 包名
  let s = appId.split('!')[0];
  if (s.includes('\\')) s = s.split('\\').pop() || s;
  s = s.replace(/\.exe$/i, '').replace(/_[a-z0-9]{13}$/i, '');
  if (s.includes('.')) s = s.split('.').filter(Boolean).pop() || s;
  return s || '某个软件';
}

/** 名单：逗号、顿号、空格、换行都能分 */
export const appList = (s: Settings): string[] => (s.notifyApps || '').split(/[,，、;；\s]+/).map((x) => x.trim()).filter(Boolean);

/** 按设置决定这条要不要（不要的连记都不记） */
export function wanted(s: Settings, name: string, appId: string): boolean {
  const mode = s.notifyFilter || 'all';
  if (mode === 'all') return true;
  const hay = `${name} ${appId}`.toLowerCase();
  const hit = appList(s).some((k) => hay.includes(k.toLowerCase()));
  return mode === 'allow' ? hit : !hit;
}

/** 弹在桌宠嘴上的那一句：来源 App · 标题：一行内容 */
export function popText(n: SysNoteItem): string {
  const body = n.body ? `：${n.body.length > 60 ? n.body.slice(0, 60) + '…' : n.body}` : '';
  return `📨 ${n.app} · ${n.title}${body}`;
}

let watchSent: boolean | null = null;
/** 设置改了就告诉 Rust 开 / 关轮询（没变不重复发） */
export function syncNotifyWatch() {
  if (!SYS_NOTIFY_OK) return;
  const on = getStore().settings.notifyOn !== false;
  if (watchSent === on) return;
  watchSent = on;
  void invoke('set_notify_watch', { on }).catch(() => { watchSent = null; });
}

export async function notifyStatus(): Promise<NotifyStatus | null> {
  if (!SYS_NOTIFY_OK) return null;
  try {
    return (await invoke<NotifyStatus>('notify_status')) || null;
  } catch {
    return null;
  }
}

/** 设置页「检测」：路径、在不在、能不能打开、最近 5 条的时间和来源、具体错误 */
export async function notifyDiag(): Promise<NotifyDiag> {
  return invoke<NotifyDiag>('notify_diag');
}

/** 设置页「让桌宠念最近一条」：Rust 把库里最新一条有字的通知照常推给桌宠，测桌宠这一段；返回来源 */
export async function notifyTest(): Promise<string> {
  return invoke<string>('notify_test');
}

const fmtSize = (n: number) => (n < 0 ? '没有' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const fmtTime = (ms: number) => {
  if (!ms) return '时间不明';
  const t = new Date(ms);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${t.getMonth() + 1}/${t.getDate()} ${p(t.getHours())}:${p(t.getMinutes())}:${p(t.getSeconds())}`;
};

/** 检测结果 → 纯文字（设置页显示，也能一键复制发给别人看） */
export function diagText(d: NotifyDiag, watchOnInSettings: boolean): string {
  if (!d.supported) return '这台电脑不是 Windows，读不了系统通知。';
  const L: string[] = [];
  const verdict = !d.exists ? '❌ 没找到系统通知库'
    : !d.open_ok ? '❌ 找到了通知库，但打不开'
    : d.errors.length ? '⚠️ 打开了，但读的时候出错'
    : d.toasts === 0 ? '⚠️ 通知库能读，但里面没有一条横幅通知（toast）'
    : !d.on ? '⚠️ 通知库能读，但后台没在读（开关没开 / 桌宠窗口没告诉后台）'
    : '✅ 通知库能读';
  L.push(`结论：${verdict}`);
  L.push(`数据库：${d.path || '（路径不明）'}`);
  L.push(`存在：${d.exists ? '是' : '否'}　大小：${fmtSize(d.size)}　-wal：${fmtSize(d.wal)}　-shm：${fmtSize(d.shm)}　修改：${fmtTime(d.modified)}`);
  if (!d.exists && d.dir_files.length) L.push(`通知文件夹里有：${d.dir_files.join('、')}`);
  L.push(`能否打开：${d.open_ok ? `能（${d.mode}）` : '不能'}`);
  if (d.open_ok) {
    L.push(`通知总数：${d.total}　其中横幅通知：${d.toasts < 0 ? '数不出' : d.toasts}　最大行号：${d.max_order}`);
    if (d.columns) L.push(`Notification 列：${d.columns}`);
    if (d.handler_columns) L.push(`NotificationHandler 列：${d.handler_columns}`);
    if (!d.columns && d.tables.length) L.push(`库里的表：${d.tables.join(', ')}`);
  }
  if (d.recent.length) {
    L.push('最近 5 条（不显示正文）：');
    for (const r of d.recent) {
      const name = appNameOf(r.app || '', r.app_id || '');
      L.push(`  · ${fmtTime(r.at)}　${name}　${r.kind || ''}${r.texts ? `　${r.texts} 段字` : '　没字（不会弹）'}　[${r.app_id || '无来源'}]`);
    }
  } else if (d.open_ok) L.push('最近 5 条：一条都没有');
  if (d.errors.length) {
    L.push('具体错误：');
    for (const e of d.errors) L.push(`  · ${e}`);
  }
  L.push(`后台轮询：${d.on ? '开着' : '没开'}${watchOnInSettings && !d.on ? '（设置里是开的，但后台没收到，重启一次桌宠试试）' : ''}　读过 ${d.polls} 次　推给桌宠 ${d.emitted} 条　上次读成功：${d.last_ok ? fmtTime(d.last_ok) : '还没有'}`);
  if (d.last_err) L.push(`后台上次出错：${d.last_err}`);
  L.push(`检测时间：${fmtTime(d.now)}`);
  return L.join('\n');
}

/**
 * 桌宠窗口里调一次：听 Rust 的 sys-notify。
 * pop(n) = 该弹的时候怎么弹（桌宠嘴上冒泡 / 胶囊里闪一下）；专注中只记不弹。
 */
export async function startSysNotify(pop: (n: SysNoteItem) => void) {
  if (!SYS_NOTIFY_OK) return;
  syncNotifyWatch();
  await listen<RawNote[]>('sys-notify', async (list) => {
    const d = getStore();
    const s = d.settings;
    if (s.notifyOn === false || !Array.isArray(list)) return;
    const add: SysNoteItem[] = [];
    for (const r of list) {
      const app = appNameOf(r.app || '', r.app_id || '');
      if (!wanted(s, app, r.app_id || '')) continue;
      add.push({ id: `s_${r.id}_${r.at}`, app, appId: r.app_id || '', title: r.title || '', body: r.body || '', ts: r.at || Date.now(), read: false });
    }
    if (!add.length) return;
    add.sort((a, b) => b.ts - a.ts);
    await mutate((x) => {
      const old = (x.sysNotes || []).filter((o) => !add.some((n) => n.id === o.id));
      x.sysNotes = [...add, ...old].slice(0, 50);
    });
    const quiet = s.notifyDnd !== false && getStore().pomo.phase === 'focus';
    if (!quiet) pop(add[0]);
  });
}
