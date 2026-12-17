/**
 * Time Timer 式红色扇形倒计时（同手机 LeleFocusAids.kt SectorTimer）：
 * 表盘 60 分（超过 60 分按总时长画满一圈），剩多少时间留多大一块红扇形，从 12 点逆时针画；每分钟一小格、每 5 分一长格。
 * 纯 SVG 字符串，节奏窗口今天页和计时屏都用它。
 */
import './sector.css';

export function sectorSvg(remainSec: number, totalSec: number, opts: { size?: number | string; red?: string; dial?: string; ink?: string } = {}): string {
  const red = opts.red || '#D7312B', dial = opts.dial || '#FFFDF8', ink = opts.ink || '#3A3430';
  const full = Math.max(3600, totalSec || 0);
  const frac = Math.max(0, Math.min(1, Math.max(0, remainSec) / full));
  const R = 100, C = 100, face = 80;
  const size = typeof opts.size === 'number' ? `${opts.size}px` : opts.size || '100%';
  let wedge = '';
  if (frac >= 0.9999) wedge = `<circle cx="${C}" cy="${C}" r="${face}" fill="${red}"/>`;
  else if (frac > 0) {
    // 逆时针：从 12 点往左转 frac 圈
    const a = -Math.PI / 2 - frac * 2 * Math.PI;
    const x = C + face * Math.cos(a), y = C + face * Math.sin(a);
    wedge = `<path d="M${C} ${C} L${C} ${C - face} A${face} ${face} 0 ${frac > 0.5 ? 1 : 0} 0 ${x.toFixed(2)} ${y.toFixed(2)} Z" fill="${red}"/>`;
  }
  let ticks = '';
  for (let i = 0; i < 60; i++) {
    const a = ((-90 - i * 6) * Math.PI) / 180;
    const long = i % 5 === 0;
    const r1 = R * 0.84, r2 = long ? R * 0.96 : R * 0.91;
    ticks += `<line x1="${(C + Math.cos(a) * r1).toFixed(2)}" y1="${(C + Math.sin(a) * r1).toFixed(2)}" x2="${(C + Math.cos(a) * r2).toFixed(2)}" y2="${(C + Math.sin(a) * r2).toFixed(2)}" stroke="${ink}" stroke-opacity="${long ? 0.8 : 0.4}" stroke-width="${long ? 2.5 : 1.2}" stroke-linecap="round"/>`;
  }
  return `<svg class="sector-timer" viewBox="0 0 200 200" width="${size}" height="${size}" aria-label="剩 ${Math.ceil(Math.max(0, remainSec) / 60)} 分">
    <circle cx="${C}" cy="${C}" r="${R - 1}" fill="${dial}" stroke="${ink}" stroke-opacity="0.25" stroke-width="3"/>
    ${wedge}${ticks}
    <circle cx="${C}" cy="${C}" r="10" fill="${dial}" stroke="${ink}" stroke-opacity="0.5" stroke-width="2"/>
  </svg>`;
}
