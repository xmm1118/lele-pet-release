/**
 * 胶囊里的「现在在做什么」（2026-12-15，学 Patina 迷你窗：当前活动 + 过去一小时时间线 + 小计时器；MIT，代码自己写的）：
 *  - 当前活动：番茄专注中 = 这轮的任务 + 已专注；不然 = 专注监测看到的前台软件（类 · 软件 · 连续用了多久）
 *  - 过去一小时：胶囊底边一条 3px 的彩色细条，按类上色（离开电脑不画）
 *  - 计时器：番茄没在走时，胶囊左边的时间变成秒表（点一下开始/暂停，菜单里清零），只存这台电脑的 localStorage
 */
import { liveSegs } from './monitor';
import { getStore, nowMs } from './store';
import { esc } from './util';
import { fmtMin, recentPieces, AWAY } from './activity';

const SW_KEY = 'lele-cap-sw';
type Sw = { start: number; acc: number };
function swGet(): Sw {
  try { const o = JSON.parse(localStorage.getItem(SW_KEY) || '{}') as Partial<Sw>; return { start: +(o.start || 0), acc: +(o.acc || 0) }; } catch { return { start: 0, acc: 0 }; }
}
const swSet = (s: Sw) => { try { localStorage.setItem(SW_KEY, JSON.stringify(s)); } catch { /* 存不下就只在这次 */ } };
export const swMs = (s = swGet()) => s.acc + (s.start ? Math.max(0, nowMs() - s.start) : 0);
export const swRunning = () => !!swGet().start;
export const swUsed = () => swMs() > 0;
export function swToggle() {
  const s = swGet();
  if (s.start) swSet({ start: 0, acc: s.acc + Math.max(0, nowMs() - s.start) });
  else swSet({ start: nowMs(), acc: s.acc });
}
export function swReset() { swSet({ start: 0, acc: 0 }); }

/** 秒表显示：不到一小时 mm:ss，过了 h:mm:ss */
function fmtSw(ms: number) {
  const t = Math.floor(ms / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}
/** 番茄没在走时胶囊左边那块：秒表按钮 */
export function swHtml(): string {
  const run = swRunning(), ms = swMs();
  return `<button class="cap-time cap-sw ${run ? 'run' : ms ? 'paused' : 'muted'}" data-cap="sw" title="${run ? '秒表在走，点一下暂停' : ms ? '点一下继续；右键菜单里可以清零' : '点一下开始计时'}">⏱ ${fmtSw(ms)}</button>`;
}

/** 当前活动那一小行和过去一小时那条细线 */
export function capActHtml(): { now: string; strip: string } {
  const d = getStore();
  const t = nowMs();
  const { cur, pending } = liveSegs();
  const extra = [...pending, ...(cur ? [cur] : [])];
  const pieces = recentPieces(d, t - 3_600_000, t, extra);
  const strip = pieces.filter((p) => p.cat !== AWAY).map((p) => `<i style="left:${(((p.s - (t - 3_600_000)) / 3_600_000) * 100).toFixed(2)}%;width:${Math.max(0.6, ((p.e - p.s) / 3_600_000) * 100).toFixed(2)}%;background:${p.color}"></i>`).join('');
  let now = '';
  const p = d.pomo;
  if (p.phase === 'focus') {
    const el = Math.max(0, (t - p.startedAt) / 60000);
    now = `<span class="cap-now"><i style="background:#e0573f"></i><b>${esc(p.task || '专注中')}</b><em>已专注 ${esc(fmtMin(el))}</em></span>`;
  } else {
    // 最后一段还「新鲜」（30 秒内看到过；浏览器预览没有 cur，用存档里 2 分钟内的）才算现在在做
    const last = pieces[pieces.length - 1];
    const fresh = last && t - last.e < (cur ? 30_000 : 120_000);
    if (fresh && last.cat !== AWAY) {
      const app = cur && cur.kind !== 'away' ? cur.app.replace(/\.exe$/i, '') : last.app;
      const run = (last.e - last.s) / 60000;
      now = `<span class="cap-now"><i style="background:${last.color}"></i><b>${esc(last.cat === '未分类' ? app : last.cat)}</b>${last.cat !== '未分类' && app ? `<small>${esc(app)}</small>` : ''}<em>${esc(fmtMin(run))}</em></span>`;
    } else if (fresh && last.cat === AWAY) now = '<span class="cap-now idle"><i></i><b>离开电脑</b></span>';
  }
  return { now, strip: strip ? `<span class="cap-hour" title="过去一小时">${strip}</span>` : '' };
}
