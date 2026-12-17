/**
 * 番茄钟手机和电脑共用（她 2026-11-29 15:16 确认，可在设置里关）。
 * 飞书「个人成长仪表盘」Base 的「设备状态」表，只用 键=番茄钟 那一行：
 *   状态(空闲/专注/休息/暂停) 开始时间ms 计划分钟 暂停前已用秒 待办 发起设备(电脑/手机) 轮次ID 当前角色 更新设备 更新时间ms
 * 剩余 = 计划分钟*60 - (暂停前已用秒 + (now-开始时间ms)/1000)；专注/休息时走，暂停时冻结。
 * 电脑：本地开始/停止/走完/换角色时写这一行；每 15 秒读一次，对方更新得更新就照着走。
 * 星琼：手机发起的一轮走完（读到它变成空闲且已走 ≥80%）按轮次 ID 记一次 +5；电脑发起的照旧电脑记、写时间片。
 */
import { getStore, mutate, nowMs, subscribe, type PomoState } from '../store';
import { creditPhoneRound } from '../actions';
import { tableId } from './feishu';

const API = 'https://open.feishu.cn/open-apis';
type Fields = Record<string, unknown>;

let recId = '';
let lastRemoteAt = 0;
let applying = false;
let lastSig = '';
let lastChar = '';
let busy = false;

const on = () => {
  const d = getStore();
  const f = d.settings.feishu;
  return d.settings.pomoSync !== false && !!(f.appId && f.appSecret && f.appToken);
};

async function hf(url: string, init: RequestInit = {}) {
  const m = await import('@tauri-apps/plugin-http').catch(() => null);
  return m ? m.fetch(url, { ...init, connectTimeout: 15000 } as RequestInit) : fetch(url, init);
}
let tok: { v: string; until: number } | null = null;
async function token() {
  const f = getStore().settings.feishu;
  if (tok && Date.now() < tok.until) return tok.v;
  const r = await hf(`${API}/auth/v3/tenant_access_token/internal`, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ app_id: f.appId.trim(), app_secret: f.appSecret.trim() }) });
  const j = await r.json();
  if (j.code !== 0) throw new Error(j.msg || String(j.code));
  tok = { v: j.tenant_access_token, until: Date.now() + (j.expire - 300) * 1000 };
  return tok.v;
}
async function api(method: string, path: string, body?: unknown) {
  const f = getStore().settings.feishu;
  // 「设备状态」表号在设置里（pomoTableId），空了按表名找
  const TABLE = await tableId('pomoTableId');
  if (!TABLE) throw new Error('没找到「设备状态」表');
  const r = await hf(`${API}/bitable/v1/apps/${f.appToken}/tables/${TABLE}${path}`, { method, headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json; charset=utf-8' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (j.code !== 0) throw new Error(`飞书 ${j.code}：${j.msg}`);
  return j.data;
}

/** 找「番茄钟」那一行：先用已知 record id，不行就按 键 搜，再没有就建一行 */
async function row(): Promise<{ id: string; f: Fields }> {
  if (!recId) recId = getStore().settings.feishu.pomoRowId || '';
  try {
    if (!recId) throw new Error('no row');
    const d = await api('GET', `/records/${recId}`);
    return { id: recId, f: d.record.fields };
  } catch {
    const d = await api('POST', '/records/search?page_size=5', { filter: { conjunction: 'and', conditions: [{ field_name: '键', operator: 'is', value: ['番茄钟'] }] } });
    const it = d.items?.[0];
    if (it) recId = it.record_id;
    else recId = (await api('POST', '/records', { fields: { 键: '番茄钟', 状态: '空闲' } })).record.record_id;
    // 找到 / 新建的行号记进设置，下次直接用
    if (recId !== getStore().settings.feishu.pomoRowId) { const id = recId; await mutate((s) => { s.settings.feishu.pomoRowId = id; }); }
    if (it) return { id: recId, f: it.fields };
    const g = await api('GET', `/records/${recId}`);
    return { id: recId, f: g.record.fields };
  }
}

const text = (v: unknown): string => (Array.isArray(v) ? v.map((x) => (typeof x === 'object' && x ? (x as { text?: string }).text ?? '' : String(x))).join('') : v == null ? '' : String(v));
const num = (v: unknown): number => Number(text(v)) || 0;
const PHASE_CN: Record<string, string> = { idle: '空闲', focus: '专注', break: '休息' };

function fieldsOf(p: PomoState): Fields {
  const d = getStore();
  const st = p.paused ? '暂停' : PHASE_CN[p.phase];
  const usedBefore = p.paused ? Math.max(0, p.totalSec - Math.round((p.endsAt - nowMs()) / 1000)) : 0;
  return {
    状态: st,
    开始时间ms: p.phase === 'idle' ? 0 : p.paused ? 0 : p.endsAt - p.totalSec * 1000,
    计划分钟: p.phase === 'idle' ? 0 : Math.round((p.totalSec / 60) * 100) / 100,
    暂停前已用秒: usedBefore,
    待办: p.task || '',
    发起设备: p.origin === 'phone' ? '手机' : '电脑',
    轮次ID: p.round || '',
    当前角色: d.settings.character,
    更新设备: '电脑',
    更新时间ms: nowMs(),
  };
}

async function push(p: PomoState) {
  if (!on()) return;
  try {
    const r = await row();
    const f = fieldsOf(p);
    await api('PUT', `/records/${r.id}`, { fields: f });
    lastRemoteAt = Math.max(lastRemoteAt, f.更新时间ms as number);
  } catch { /* 网络不好下次再说 */ }
}

/** 读那一行；对方（手机）更新得比我们新就照着走 */
async function pull() {
  if (!on() || busy) return;
  busy = true;
  try {
    const { f } = await row();
    const at = num(f['更新时间ms']);
    if (!at || at <= lastRemoteAt || text(f['更新设备']) === '电脑') { lastRemoteAt = Math.max(lastRemoteAt, at); return; }
    lastRemoteAt = at;
    const st = text(f['状态']);
    const plan = num(f['计划分钟']) * 60;
    const used = num(f['暂停前已用秒']) + (st === '暂停' ? 0 : Math.max(0, (nowMs() - num(f['开始时间ms'])) / 1000));
    const left = Math.max(0, plan - used);
    const round = text(f['轮次ID']);
    const origin = text(f['发起设备']) === '手机' ? 'phone' : 'pc';
    const cur = getStore().pomo;
    applying = true;
    if (st === '空闲') {
      // 手机那一轮走完（或走到 ≥80% 停下）：按轮次记一次 +5
      if (cur.phase === 'focus' && cur.origin === 'phone' && cur.round === round) {
        const done = cur.totalSec - Math.max(0, (cur.endsAt - nowMs()) / 1000);
        if (done >= cur.totalSec * 0.8) await creditPhoneRound(round, Math.round(cur.totalSec / 60));
        else await mutate((d) => { d.pomo = { phase: 'idle', startedAt: 0, endsAt: 0, totalSec: 0, task: '' }; });
      } else if (cur.phase !== 'idle') await mutate((d) => { d.pomo = { phase: 'idle', startedAt: 0, endsAt: 0, totalSec: 0, task: '' }; });
    } else if (st === '专注' || st === '休息' || st === '暂停') {
      const phase = st === '休息' ? 'break' : st === '暂停' ? (cur.phase === 'break' ? 'break' : 'focus') : 'focus';
      await mutate((d) => {
        d.pomo = { phase, startedAt: nowMs() - used * 1000, endsAt: nowMs() + left * 1000, totalSec: plan, task: text(f['待办']), round, origin, ...(st === '暂停' ? { paused: true } : {}) };
      });
    }
    lastSig = sig(getStore().pomo);
  } catch { /* 下次 */ } finally { applying = false; busy = false; }
}

const sig = (p: PomoState) => `${p.phase}|${p.round || ''}|${p.paused ? 1 : 0}`;

export function startPomoSync() {
  lastSig = sig(getStore().pomo);
  lastChar = getStore().settings.character;
  let prev = getStore().pomo;
  subscribe((d) => {
    const p = d.pomo;
    const s = sig(p);
    if (d.settings.character !== lastChar) { lastChar = d.settings.character; if (!applying) void push(p); }
    if (s === lastSig) { prev = p; return; }
    lastSig = s;
    // 手机发起的一轮自己走到点（专注→休息、休息→空闲）不回写，免得和手机抢
    const natural = p.origin === 'phone' || prev.origin === 'phone' ? nowMs() >= prev.endsAt - 2000 : false;
    prev = p;
    if (applying || natural) return;
    void push(p);
  });
  // 暂停中：时间冻住（结束时间往后推）
  let last = Date.now();
  setInterval(() => {
    const dt = Date.now() - last;
    last = Date.now();
    if (getStore().pomo.paused) void mutate((d) => { if (!d.pomo.paused || d.pomo.phase === 'idle') return; d.pomo.endsAt += dt; d.pomo.startedAt += dt; });
  }, 1000);
  setInterval(() => void pull(), 15000);
  setTimeout(() => void pull(), 3000);
}
