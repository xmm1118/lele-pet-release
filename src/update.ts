/**
 * 自动更新（礼物版不检查，UPDATE_URLS 为空）：
 *  - 仓库里 version.json = { build: "提交号前7位", url: "安装包地址", notes: "这版改了什么" }
 *  - 本机版本号 = 打包时的提交号（vite 注入 VITE_BUILD）。不一样就提示有新版本。
 *  - 「立即更新」：Rust 边下边报进度（事件 upd-progress：已下载/总字节），下完打开安装包，然后桌宠自己退出（数据在本机，不会丢）。
 *    设置页「通用」最上面和桌宠🔔面板里都显示进度条；失败显示原因和「重试」。
 *  - 礼物版和本地预览（dev）不检查。
 */
import { GIFT, UPDATE_URLS } from './personal';
import { hfetch } from './ai';
import { invoke, IS_TAURI, listen } from './platform';
import { esc } from './util';

export const BUILD: string = import.meta.env.VITE_BUILD || 'dev';
/** version.json 地址在 personal.ts（礼物版 personal.gift.ts 里是空的，安装包里不带她的仓库名） */
const URLS: string[] = UPDATE_URLS;

export interface UpdateInfo { build: string; url: string; notes?: string }

export function canUpdate() {
  return !GIFT && BUILD !== 'dev' && IS_TAURI;
}

export async function checkUpdate(): Promise<UpdateInfo | null> {
  if (!canUpdate()) return null;
  for (const u of URLS) {
    try {
      const r = await hfetch(`${u}?t=${Date.now()}`, { timeoutMs: 15000 });
      if (!r.ok) continue;
      const j = (await r.json()) as UpdateInfo;
      if (!j?.build || !j.url) continue;
      return j.build.slice(0, 7) !== BUILD ? j : null;
    } catch {
      /* 换下一个地址 */
    }
  }
  return null;
}

/** 读 version.json（不管是不是比本机新）：更新后头顶气泡点开看「这版更新了什么」用 */
export async function latestVersion(): Promise<UpdateInfo | null> {
  if (GIFT || BUILD === 'dev' || !IS_TAURI) return null;
  for (const u of URLS) {
    try {
      const r = await hfetch(`${u}?t=${Date.now()}`, { timeoutMs: 15000 });
      if (!r.ok) continue;
      const j = (await r.json()) as UpdateInfo;
      if (j?.build) return j;
    } catch {
      /* 换下一个地址 */
    }
  }
  return null;
}

/* ───────── 下载进度（每个窗口各有一份，都听 Rust 的 upd-progress 事件） ───────── */

export type UpdPhase = 'idle' | 'downloading' | 'done' | 'error';
export interface UpdState { phase: UpdPhase; got: number; total: number; err?: string; at: number }
interface UpdEvent { gen: number; got: number; total: number; done: boolean; err?: string | null }

let st: UpdState = { phase: 'idle', got: 0, total: 0, at: 0 };
const subs = new Set<(s: UpdState) => void>();
let listening = false;
/** 超过这么久没有新进度就当卡住了，让她点重试（Rust 那边重试会让旧的下载自己停掉） */
const STALL_MS = 45_000;

export function updState(): UpdState {
  return st;
}
function setSt(p: Partial<UpdState>) {
  st = { ...st, ...p };
  for (const f of subs) f(st);
}
/** 订阅进度（设置页、桌宠各自调一次）；返回取消订阅 */
export function onUpdState(cb: (s: UpdState) => void): () => void {
  void watchUpd();
  subs.add(cb);
  return () => subs.delete(cb);
}
async function watchUpd() {
  if (listening || !IS_TAURI) return;
  listening = true;
  await listen<UpdEvent>('upd-progress', (e) => {
    if (e.err) setSt({ phase: 'error', err: e.err, at: Date.now() });
    else if (e.done) setSt({ phase: 'done', got: e.got, total: e.total || e.got, at: Date.now() });
    else setSt({ phase: 'downloading', got: e.got, total: e.total, err: undefined, at: Date.now() });
  });
  setInterval(() => {
    if (st.phase === 'downloading' && Date.now() - st.at > STALL_MS) setSt({ phase: 'error', err: `下载卡住了（${STALL_MS / 1000} 秒没有进度），网络好一点再点重试` });
  }, 3000);
}

let callId = 0;
export async function installUpdate(info: UpdateInfo) {
  await watchUpd();
  const my = ++callId;
  setSt({ phase: 'downloading', got: 0, total: 0, err: undefined, at: Date.now() });
  try {
    await invoke('run_installer', { url: info.url });
  } catch (e) {
    // 只认最近一次点的；旧的那次（被重试顶掉）报的错不管
    if (my === callId && st.phase !== 'error') setSt({ phase: 'error', err: String(e).slice(0, 160), at: Date.now() });
    if (my === callId) throw e;
  }
}

/** 进度百分比；不知道总大小时返回 -1 */
export function updPct(s: UpdState = st): number {
  return s.total > 0 ? Math.min(100, Math.floor((s.got * 100) / s.total)) : -1;
}
const mb = (n: number) => (n / 1048576).toFixed(1);

/** 进度条 + 百分比 + 失败原因/重试按钮（设置页和桌宠面板共用；按钮 data-act="upd-go"） */
export function updProgressHtml(s: UpdState = st): string {
  if (s.phase === 'idle') return '';
  const p = updPct(s);
  const w = s.phase === 'done' ? 100 : Math.max(0, p);
  const label =
    s.phase === 'done'
      ? '下载完成，正在打开安装程序，桌宠先退出，装好再打开就是新版'
      : s.phase === 'error'
        ? `下载失败：${s.err || '未知原因'}`
        : p >= 0
          ? `正在下载 ${p}%（${mb(s.got)} / ${mb(s.total)} MB）`
          : `正在下载… 已下 ${mb(s.got)} MB`;
  return `<div class="upd-prog ${s.phase}${p < 0 && s.phase === 'downloading' ? ' indet' : ''}">
    <div class="upd-bar"><i style="width:${w}%"></i></div>
    <div class="upd-row"><span>${esc(label)}</span>${s.phase === 'error' ? '<button data-act="upd-go" class="primary">重试</button>' : ''}</div>
  </div>`;
}
