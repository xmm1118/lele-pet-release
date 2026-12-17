/**
 * 飞一会儿的翅膀（代码画 SVG）。颜色按角色：默认黑；猫用同毛色；乐乐绿色。
 * 毛色是从各自正面图第一格取的主色（2026-12-02 量的）。
 */

const COLOR: Record<string, string> = {
  lele: '#5a9a4e', lelepx: '#4f8f3a',
  rcat: '#6c5c90', bcat: '#8f929a', bcr: '#6e6e70', mcat: '#f3f1ec', mjr: '#e2ddd3', nmt: '#2c2c30', mgg: '#e8955a',
};

export function wingColor(charId: string): string {
  return COLOR[charId] || '#26262b';
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k);
  const r = f((n >> 16) & 255), g = f((n >> 8) & 255), b = f(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/** 一只翅膀；肩膀在视图框 (56,28)，左翅往左展开，右翅用 CSS 镜像 */
export function wingSvg(color: string, side: 'l' | 'r'): string {
  const light = parseInt(color.slice(1, 3), 16) + parseInt(color.slice(3, 5), 16) + parseInt(color.slice(5, 7), 16) > 560;
  const line = shade(color, light ? -0.45 : 0.28);
  const under = shade(color, light ? -0.12 : -0.25);
  return `<svg class="fx-wing ${side}" viewBox="0 0 60 50" xmlns="http://www.w3.org/2000/svg">
<path d="M56 28 C 48 9, 30 1, 5 6 Q 8 16, 14 15.5 Q 14 24, 22.5 22.5 Q 22.5 32, 32.5 29.5 Q 34.5 38.5, 44.5 33.5 Q 51 36, 56 28 Z" fill="${color}" stroke="${line}" stroke-width="1.3" stroke-linejoin="round"/>
<path d="M54 25 C 46 13, 32 7, 12 8.5 Q 30 14, 44 26 Z" fill="${under}" opacity=".55"/>
<path d="M50 22 Q 36 13.5 17 11.5 M48 27 Q 38 21.5 25.5 20 M46 30.5 Q 40 27.5 34 27" stroke="${line}" stroke-width=".9" fill="none" stroke-linecap="round" opacity=".8"/>
</svg>`;
}
