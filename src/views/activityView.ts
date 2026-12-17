/**
 * 记录页上半截「时间去哪了」（2026-12-15）：分类占比环、每小时活动柱、最常用应用、当日时间线（周/月换成每天柱）、年度热力图。
 * 版式参考 Patina（MIT）的今天/数据页，画法是自己写的（SVG + CSS，不引图表库）。数据见 src/activity.ts。
 */
import { esc } from '../util';
import { isoDay, nowMs, type StoreData } from '../store';
import { aggregate, catColor, fmtMin, pomoOf, rangeDays, rollOf, yearDays, AWAY, type Range, type RangeAgg } from '../activity';

const p2 = (n: number) => String(n).padStart(2, '0');
const hmOf = (m: number) => `${p2(Math.floor(m / 60) % 24)}:${p2(Math.floor(m % 60))}`;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

function donut(agg: RangeAgg): string {
  const R = 46, C = 2 * Math.PI * R;
  const gap = agg.cats.length > 1 ? 1.6 : 0;
  let off = 0;
  const arcs = agg.cats.map((c) => {
    const len = (c.min / agg.total) * C;
    const s = `<circle r="${R}" cx="60" cy="60" fill="none" stroke="${c.color}" stroke-width="15" stroke-dasharray="${Math.max(0.01, len - gap).toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-off).toFixed(2)}" transform="rotate(-90 60 60)"><title>${esc(c.cat)} ${fmtMin(c.min)}</title></circle>`;
    off += len;
    return s;
  }).join('');
  const top = agg.cats.slice(0, 6);
  const rest = agg.cats.slice(6).reduce((a, c) => a + c.min, 0);
  return `<div class="act-donut">
    <svg viewBox="0 0 120 120" role="img" aria-label="分类占比"><circle r="${R}" cx="60" cy="60" fill="none" class="act-ring" stroke-width="15"/>${arcs}
      <text x="60" y="58" text-anchor="middle" class="act-dn-v" style="font-size:${fmtMin(agg.total, true).length > 6 ? 14 : 17}px">${esc(fmtMin(agg.total, true))}</text><text x="60" y="75" text-anchor="middle" class="act-dn-l">活跃</text></svg>
    <ul class="act-legend">${top.map((c) => `<li><i style="background:${c.color}"></i><span>${esc(c.cat)}</span><b>${esc(fmtMin(c.min, true))}</b><small>${pct(c.min, agg.total)}%</small></li>`).join('')}${rest ? `<li><i style="background:#bbb"></i><span>其他</span><b>${esc(fmtMin(rest, true))}</b><small>${pct(rest, agg.total)}%</small></li>` : ''}</ul>
  </div>`;
}

function hoursChart(agg: RangeAgg, n: number): string {
  const tot = agg.hours.map((h) => h.reduce((a, x) => a + x.v, 0));
  const max = Math.max(...tot, 1);
  const cols = agg.hours.map((h, i) => {
    const t = tot[i];
    const tip = `${p2(i)}:00–${p2(i + 1)}:00 · ${n > 1 ? '共 ' : ''}${fmtMin(t)}${h.length ? '\n' + h.map((x) => `${x.cat} ${fmtMin(x.v)}`).join('\n') : ''}`;
    return `<div class="act-hc" title="${esc(tip)}"><div class="act-hbar" style="height:${((t / max) * 100).toFixed(1)}%">${h.map((x) => `<i style="flex:${x.v.toFixed(2)};background:${x.color}"></i>`).join('')}</div></div>`;
  }).join('');
  const peak = tot.indexOf(Math.max(...tot));
  return `<div class="act-hours">${cols}</div><div class="act-axis"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
    <p class="act-note">${tot[peak] > 0 ? `最忙在 <b>${peak}:00–${peak + 1}:00</b>${n > 1 ? `，平均每天 ${fmtMin(tot[peak] / n)}` : `，${fmtMin(tot[peak])}`}` : '这段时间没有活动'}</p>`;
}

function appsList(agg: RangeAgg): string {
  const list = agg.apps.slice(0, 6);
  if (!list.length) return '<p class="rb-muted">还没有。</p>';
  const max = list[0].min;
  return `<ul class="act-apps">${list.map((a) => `<li title="${esc(a.app)} · ${esc(a.cat)}"><span class="act-ico" style="--c:${a.color}">${esc(a.app.slice(0, 1).toUpperCase())}</span>
    <span class="act-an"><b>${esc(a.app)}</b><small>${esc(a.cat)}</small></span>
    <span class="act-av"><b>${esc(fmtMin(a.min, true))}</b><small>${pct(a.min, agg.total)}%</small></span>
    <i class="act-ab"><i style="width:${((a.min / max) * 100).toFixed(1)}%;background:${a.color}"></i></i></li>`).join('')}</ul>`;
}

/** 当日时间线：只画有活动的那几个小时（今天画到现在），下面一行是番茄 */
function timeline(d: StoreData, key: string, isToday: boolean): string {
  const r = rollOf(d, key);
  const t = (r?.t || []).filter(([s, e]) => e - s > 0.2);
  const pomo = pomoOf(d, key);
  const d0 = new Date(key + 'T00:00:00').getTime();
  const pl = pomo.list.map(([a, b]) => [(a - d0) / 60000, (b - d0) / 60000] as [number, number]);
  if (!t.length && !pl.length) return '<p class="rb-muted">这天还没有记下活动。</p>';
  const nowM = isToday ? (nowMs() - d0) / 60000 : 0;
  const first = Math.min(...t.map((x) => x[0]), ...pl.map((x) => x[0]));
  const last = Math.max(...t.map((x) => x[1]), ...pl.map((x) => x[1]), nowM);
  let a = Math.floor(first / 60) * 60, b = Math.ceil(last / 60) * 60;
  if (b - a < 360) { const pad = 360 - (b - a); a = Math.max(0, a - Math.floor(pad / 120) * 60); b = Math.min(1440, a + 360); a = Math.max(0, b - 360); }
  const span = b - a;
  const X = (m: number) => (((Math.max(a, Math.min(b, m)) - a) / span) * 100).toFixed(2);
  const W = (s: number, e: number) => Math.max(0.25, ((Math.min(b, e) - Math.max(a, s)) / span) * 100).toFixed(2);
  const step = span <= 480 ? 60 : span <= 900 ? 120 : 180;
  const ticks: string[] = [];
  for (let m = a; m <= b; m += step) ticks.push(`<span style="left:${X(m)}%">${m / 60}</span>`);
  const kinds = r?.k || {};
  const segs = t.map(([s, e, c]) => `<i class="${c === AWAY ? 'away' : ''}" style="left:${X(s)}%;width:${W(s, e)}%;background:${c === AWAY ? '' : catColor(c, kinds[c])}" title="${esc(c)} ${hmOf(s)}–${hmOf(e)}（${esc(fmtMin(e - s))}）"></i>`).join('');
  const toms = pl.map(([s, e]) => `<i style="left:${X(s)}%;width:${W(s, e)}%" title="🍅 ${hmOf(s)}–${hmOf(e)}（${esc(fmtMin(e - s))}）"></i>`).join('');
  // 最长一段、切换次数
  const act = t.filter((x) => x[2] !== AWAY);
  const long = act.slice().sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]))[0];
  const sw = Math.max(0, act.length - 1);
  // 「整块时间」：连续 15 分钟以上的，挑最长的 5 段按时间排
  const blocks = act.filter((x) => x[1] - x[0] >= 15).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0])).slice(0, 5).sort((p, q) => p[0] - q[0]);
  return `<div class="act-tlw">
    <div class="act-tl">${segs}${isToday && nowM > a && nowM < b ? `<b class="act-now" style="left:${X(nowM)}%" title="现在"></b>` : ''}</div>
    ${pl.length ? `<div class="act-tl tom">${toms}</div>` : ''}
    <div class="act-ticks">${ticks.join('')}</div>
  </div>
  <p class="act-note">切换 ${sw} 次${pl.length ? ` · 🍅 ${pl.length} 轮 ${esc(fmtMin(pomo.min))}` : ''}${long ? ` · 最长一段 ${esc(fmtMin(long[1] - long[0]))}` : ''}</p>
  ${blocks.length ? `<h4 class="act-sub">整块时间</h4><ul class="act-blocks">${blocks.map(([s, e, c]) => `<li><i style="background:${catColor(c, kinds[c])}"></i><span>${hmOf(s)}–${hmOf(e)}</span><b>${esc(c)}</b><small>${esc(fmtMin(e - s))}</small></li>`).join('')}</ul>` : ''}`;
}

/** 周/月：每天一根柱（活跃），番茄分钟画成柱里的深色底 */
function daysChart(agg: RangeAgg, range: Range): string {
  const max = Math.max(...agg.days.map((x) => Math.max(x.min, x.pomo)), 1);
  const today = isoDay(new Date(nowMs()));
  const wk = '日一二三四五六';
  const cols = agg.days.map((x, i) => {
    const dt = new Date(x.key + 'T00:00:00');
    const lab = range === 'week' ? wk[dt.getDay()] : dt.getDate() === 1 || (i + 1) % 5 === 0 ? String(dt.getDate()) : '';
    return `<div class="act-dc ${x.key === today ? 'today' : ''} ${x.key > today ? 'future' : ''}" title="${dt.getMonth() + 1}月${dt.getDate()}日 · 活跃 ${esc(fmtMin(x.min))}${x.pomo ? ` · 🍅 ${esc(fmtMin(x.pomo))}` : ''}">
      <div class="act-dbar"><i style="height:${((x.min / max) * 100).toFixed(1)}%"></i><em style="height:${((x.pomo / max) * 100).toFixed(1)}%"></em></div><small>${lab}</small></div>`;
  }).join('');
  const avg = agg.activeDays ? agg.total / agg.activeDays : 0;
  const best = agg.days.slice().sort((p, q) => q.min - p.min)[0];
  return `<div class="act-days ${range}">${cols}</div>
    <p class="act-note"><i class="act-k1"></i>活跃 <i class="act-k2"></i>番茄 · 有记录 ${agg.activeDays} 天，日均 ${esc(fmtMin(avg))}${best && best.min > 0 ? ` · 最多 ${new Date(best.key + 'T00:00:00').getMonth() + 1}/${new Date(best.key + 'T00:00:00').getDate()}（${esc(fmtMin(best.min))}）` : ''}</p>`;
}

/** 年度热力图：一列一周（周一在上），点格子跳到那天 */
function heatmap(d: StoreData, year: number): string {
  const data = yearDays(d, year);
  const today = isoDay(new Date(nowMs()));
  const j1 = new Date(year, 0, 1);
  const lead = (j1.getDay() + 6) % 7;
  const cells: string[] = [];
  for (let i = 0; i < lead; i++) cells.push('<i class="hm-x"></i>');
  const months: string[] = [];
  const dt = new Date(j1);
  let total = 0, n = 0, streak = 0, best = 0;
  while (dt.getFullYear() === year) {
    const k = isoDay(dt);
    const v = data.get(k);
    const m = v ? Math.max(v.min, v.pomo) : 0;
    if (m > 0) { total += m; n++; streak++; best = Math.max(best, streak); } else if (k <= today) streak = 0;
    const lv = m <= 0 ? 0 : m < 60 ? 1 : m < 180 ? 2 : m < 300 ? 3 : m < 420 ? 4 : 5;
    const col = Math.floor((lead + (dt.getTime() - j1.getTime()) / 86_400_000 + 0.01) / 7);
    if (dt.getDate() === 1) months.push(`<span style="grid-column:${col + 1}">${dt.getMonth() + 1}月</span>`);
    const tip = `${dt.getMonth() + 1}月${dt.getDate()}日${v ? ` · 活跃 ${fmtMin(v.min)}${v.rounds ? ` · 🍅 ${v.rounds} 轮 ${fmtMin(v.pomo)}` : ''}` : k > today ? '' : ' · 没有记录'}`;
    cells.push(k > today ? `<i class="hm-c fut" title="${esc(tip)}"></i>` : `<button class="hm-c l${lv} ${k === today ? 'today' : ''}" data-acthm="${k}" title="${esc(tip)}"></button>`);
    dt.setDate(dt.getDate() + 1);
  }
  const cols = Math.ceil(cells.length / 7);
  return `<div class="act-hm-wrap"><div class="act-hm" style="--cols:${cols}">
    <div class="hm-months">${months.join('')}</div>
    <div class="hm-days"><span>一</span><span></span><span>三</span><span></span><span>五</span><span></span><span>日</span></div>
    <div class="hm-grid">${cells.join('')}</div>
  </div></div>
  <div class="hm-foot"><span>${n ? `有记录 ${n} 天 · 共 ${esc(fmtMin(total))} · 最长连续 ${best} 天` : '这一年还没有记录'}</span><span class="hm-leg">少 <i class="hm-c l0"></i><i class="hm-c l1"></i><i class="hm-c l2"></i><i class="hm-c l3"></i><i class="hm-c l4"></i><i class="hm-c l5"></i> 多</span></div>`;
}

export function activityHtml(d: StoreData, range: Range, off: number, year: number): string {
  const mon = !d.settings.calSunday;
  const R = rangeDays(range, off, mon);
  const prev = rangeDays(range, off + 1, mon);
  const agg = aggregate(d, R.keys);
  const pagg = aggregate(d, prev.keys);
  const n = range === 'day' ? 1 : Math.max(1, agg.activeDays);
  const diff = agg.total - pagg.total;
  const cmpName = range === 'day' ? (off === 0 ? '昨天' : '前一天') : range === 'week' ? '上一周' : '上个月';
  const empty = agg.total < 0.5 && agg.pomoMin <= 0;
  const sum = `<div class="act-sum">
    <div><small>活跃</small><b>${esc(fmtMin(agg.total))}</b>${pagg.total > 0.5 || agg.total > 0.5 ? `<em class="${diff >= 0 ? 'up' : 'down'}">${diff >= 0 ? '↑' : '↓'} 比${cmpName}${diff >= 0 ? '多' : '少'} ${esc(fmtMin(Math.abs(diff)))}</em>` : ''}</div>
    <div><small>🍅 番茄</small><b>${agg.rounds} 轮</b><em>${esc(fmtMin(agg.pomoMin))}</em></div>
    ${range === 'day' ? `<div><small>用了</small><b>${agg.apps.length} 个软件</b><em>${agg.cats.length} 类</em></div>` : `<div><small>日均</small><b>${esc(fmtMin(agg.activeDays ? agg.total / agg.activeDays : 0))}</b><em>${agg.activeDays} 天有记录</em></div>`}
  </div>`;
  const body = empty
    ? `<div class="rb-card act-empty"><div class="act-empty-ico">🕰️</div><b>${esc(R.label)}还没有时间记录</b>
       <p class="rb-muted">打开「设置 → 专注监测」后，乐乐会记下你在用哪个软件、用了多久（只存在这台电脑上）；番茄钟每走完一轮也会记在这里。</p></div>`
    : `<div class="act-grid">
      <div class="rb-card act-card"><h3>🧭 分类占比</h3>${agg.total > 0.5 ? donut(agg) : '<p class="rb-muted">只有番茄记录，没有软件活动。</p>'}</div>
      <div class="rb-card act-card"><h3>📊 每小时活动 <span class="rb-tag">${range === 'day' ? '' : `${R.keys.length} 天合计`}</span></h3>${hoursChart(agg, n)}</div>
      <div class="rb-card act-card"><h3>🏆 最常用 <span class="rb-tag">Top ${Math.min(6, agg.apps.length)}</span></h3>${appsList(agg)}</div>
      <div class="rb-card act-card"><h3>${range === 'day' ? '🕘 时间线' : '📅 每天'}</h3>${range === 'day' ? timeline(d, R.keys[0], off === 0) : daysChart(agg, range)}</div>
    </div>`;
  return `<section class="act" id="rec-act">${empty ? '' : sum}${body}
    <div class="rb-card act-card act-year"><h3>🗓️ 年度热力图 <span class="rb-seg act-yr"><button data-acty="1" title="前一年">‹</button><b>${year}</b><button data-acty="-1" ${year >= new Date(nowMs()).getFullYear() ? 'disabled' : ''} title="后一年">›</button></span></h3>${heatmap(d, year)}</div>
  </section>`;
}
