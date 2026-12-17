/**
 * 各角色的「小跟班」（对应小黑桌宠的嘿咻；只借玩法，图全是这里代码画的 SVG，不用对方的素材）。
 * 两处共用这份 API（play.ts 手模式/上窗/送回家，fun/index.ts 陪敲键盘拍飞）：
 *   helperSvg(charId, size) → 一段 <svg>（宽高 = size 像素，脚底贴着 svg 底边）
 *   HELPER_NAME[charId]     → 小跟班的名字
 * 没列出来的角色（导入的 Codex 宠物 'codex:xxx' 等）用小星星。
 * 2026-12-16：无限的跟宠 = 小黑猫（直接用 xh 正面图第 0 格缩小）；小黑的跟宠 = 嘿咻（原作里有脸的小黑团），
 * 先用代码画占位：圆滚滚黑毛团 + 两只白色小眼睛、轻轻弹跳，以后有生图再换。
 * 2026-12-16 她定名字：万敌的跟宠叫「蜜果狮」（原小金狮），小黑的叫「嘿咻」（原黑修），无限的小黑猫显示名就叫「小黑」。
 * 白厄的跟宠 = 小鱼（代码画占位）：身体前半黄、后半紫，脸朝右，身子轻摆、尾巴摆动、上下浮一点。
 */

type Kind = 'tomato' | 'frog' | 'drop' | 'lion' | 'bust' | 'mouse' | 'fish' | 'yarn' | 'kitten' | 'heixiu' | 'koi' | 'star';

const KIND: Record<string, Kind> = {
  lele: 'tomato',
  lelepx: 'tomato',
  snake: 'frog',
  dh: 'drop',
  mydei: 'lion',
  ratio: 'bust',
  rcat: 'mouse',
  mgg: 'mouse',
  bcat: 'fish',
  bcr: 'fish',
  nmt: 'fish',
  mcat: 'yarn',
  mjr: 'yarn',
  phn: 'koi',
  wx: 'kitten',
  xh: 'heixiu',
  mimi: 'star',
};

const NAME_OF: Record<Kind, string> = {
  tomato: '小番茄',
  frog: '小青蛙',
  drop: '小水珠',
  lion: '蜜果狮',
  bust: '迷你石膏头',
  mouse: '小老鼠',
  fish: '小鱼干',
  yarn: '毛线球',
  kitten: '小黑',
  heixiu: '嘿咻',
  koi: '小鱼',
  star: '小星星',
};

/** 名字表：列出来的角色都有；别的 id 用 helperName() 取（默认小星星） */
export const HELPER_NAME: Record<string, string> = Object.fromEntries(Object.entries(KIND).map(([id, k]) => [id, NAME_OF[k]]));

export function helperName(charId: string): string {
  return NAME_OF[helperKind(charId)];
}

export function helperKind(charId: string): Kind {
  return KIND[charId] ?? 'star';
}

/** 一对会眨眼的小眼睛（cx 为两眼中点） */
const eyes = (cx: number, cy: number, gap: number, r = 2.3) =>
  `<g class="h-eyes"><ellipse cx="${cx - gap}" cy="${cy}" rx="${r}" ry="${r * 1.25}" fill="#2b2320"/><ellipse cx="${cx + gap}" cy="${cy}" rx="${r}" ry="${r * 1.25}" fill="#2b2320"/>` +
  `<circle cx="${cx - gap + 0.8}" cy="${cy - 1}" r="${r * 0.38}" fill="#fff"/><circle cx="${cx + gap + 0.8}" cy="${cy - 1}" r="${r * 0.38}" fill="#fff"/></g>`;
const blush = (cx: number, cy: number, gap: number) =>
  `<ellipse cx="${cx - gap}" cy="${cy}" rx="2.6" ry="1.5" fill="#ff8a8a" opacity=".55"/><ellipse cx="${cx + gap}" cy="${cy}" rx="2.6" ry="1.5" fill="#ff8a8a" opacity=".55"/>`;
// hp-feet/hp-fl/hp-fr：fun/play.css 用来做跑步摆腿
const feet = (c: string) => `<g class="hp-feet"><ellipse class="hp-fl" cx="15" cy="38.6" rx="3.6" ry="1.6" fill="${c}"/><ellipse class="hp-fr" cx="25" cy="38.6" rx="3.6" ry="1.6" fill="${c}"/></g>`;

/** 毛团轮廓：半径 r 的圆，n 个小尖毛，毛长 h */
function fuzz(cx: number, cy: number, r: number, n: number, h: number): string {
  let d = '';
  for (let i = 0; i <= n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
    const rr = i % 2 ? r + h * (0.7 + 0.3 * Math.sin(i * 1.7)) : r;
    d += `${i ? 'L' : 'M'}${(cx + Math.cos(a) * rr).toFixed(2)} ${(cy + Math.sin(a) * rr * 0.96).toFixed(2)} `;
  }
  return d + 'Z';
}

const BODY: Record<Kind, string> = {
  tomato:
    feet('#7a1f14') +
    `<circle cx="20" cy="24" r="14" fill="#e8402c" stroke="#9e2416" stroke-width="1.4"/>` +
    `<ellipse cx="14" cy="18" rx="4" ry="2.4" fill="#ff9b86" opacity=".7" transform="rotate(-30 14 18)"/>` +
    `<path d="M20 11 l-6 -2 l4 3.5 l-6 1.5 l7 0.5 l1 4 l1-4 l7-0.5 l-6-1.5 l4-3.5z" fill="#3f9b3a" stroke="#256b22" stroke-width=".8"/>` +
    `<path d="M20 9.5 q1 -4 3.5 -5" stroke="#256b22" stroke-width="1.6" fill="none" stroke-linecap="round"/>` +
    eyes(20, 25, 5) + blush(20, 29, 8.5),
  frog:
    feet('#2f7a2a') +
    `<ellipse cx="20" cy="27" rx="14" ry="11" fill="#6cc04a" stroke="#3a7f2a" stroke-width="1.4"/>` +
    `<circle cx="13.5" cy="17" r="5.2" fill="#6cc04a" stroke="#3a7f2a" stroke-width="1.4"/><circle cx="26.5" cy="17" r="5.2" fill="#6cc04a" stroke="#3a7f2a" stroke-width="1.4"/>` +
    `<ellipse cx="20" cy="31" rx="8" ry="5" fill="#d9f2b4"/>` +
    eyes(20, 17, 6.5, 2.6) + `<path d="M15 25 q5 3.5 10 0" stroke="#2f6a22" stroke-width="1.3" fill="none" stroke-linecap="round"/>` + blush(20, 24, 9),
  drop:
    feet('#2a6fa8') +
    `<path d="M20 3 C 26 12, 34 19, 34 26 A 14 13 0 0 1 6 26 C 6 19, 14 12, 20 3 z" fill="#7cc8f2" stroke="#2f7fc0" stroke-width="1.4"/>` +
    `<path d="M12 22 q1 -5 5 -9" stroke="#e6f7ff" stroke-width="2.4" fill="none" stroke-linecap="round" opacity=".9"/>` +
    eyes(20, 26, 5) + blush(20, 30, 8.5),
  lion:
    feet('#8a5a10') +
    `<g fill="#d99a1e" stroke="#9c6a0c" stroke-width="1">${Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      const x = 20 + Math.cos(a) * 13, y = 24 + Math.sin(a) * 13;
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.6"/>`;
    }).join('')}</g>` +
    `<circle cx="20" cy="24" r="11" fill="#f6cf5a" stroke="#c08a16" stroke-width="1.2"/>` +
    `<circle cx="12.5" cy="15.5" r="2.6" fill="#f6cf5a" stroke="#c08a16" stroke-width="1"/><circle cx="27.5" cy="15.5" r="2.6" fill="#f6cf5a" stroke="#c08a16" stroke-width="1"/>` +
    eyes(20, 23, 4.6) + `<path d="M18.2 27 h3.6 l-1.8 2z" fill="#7a4a10"/>` + blush(20, 28, 7.5),
  // 2026-12-16 重画：她说「看着好窄」——不是被压扁（svg 是正方形、按 viewBox 等比画），是原来画得太瘦（宽 19 高 33，约 0.58）。
  // 现在是正经的石膏胸像：宽肩 + 脖子 + 头（头宽高比 0.9），整体宽 28 高 34（约 0.82）
  bust:
    `<rect x="8" y="34" width="24" height="4.6" rx="1.2" fill="#d9d4c8" stroke="#a49d8c" stroke-width="1"/>` +
    `<rect x="12.5" y="31.6" width="15" height="2.8" rx=".8" fill="#e4dfd3" stroke="#a49d8c" stroke-width=".9"/>` +
    `<path d="M6.5 31.8 Q7.5 24.6 14.5 23.4 L25.5 23.4 Q32.5 24.6 33.5 31.8 Z" fill="#eeeae0" stroke="#a49d8c" stroke-width="1" stroke-linejoin="round"/>` +
    `<path d="M14 26 q6 3 12 0" stroke="#cfc9bb" stroke-width=".9" fill="none"/>` +
    `<path d="M16.6 18.5 h6.8 v6 q-3.4 1.6 -6.8 0z" fill="#ebe7dc" stroke="#a49d8c" stroke-width=".9"/>` +
    `<ellipse cx="20" cy="14.2" rx="9.6" ry="10.4" fill="#f4f1ea" stroke="#a49d8c" stroke-width="1.2"/>` +
    `<path d="M10.6 13 q1 -9.2 9.4 -9.4 q8.4 .2 9.4 9.4 q-1.6 -2.6 -3.4 -3 q-1.4 1.6 -3 .4 q-1.6 1.6 -3 0 q-1.6 1.4 -3 -.2 q-1.8 1 -3 -.4 q-2 .8 -3.4 3.2z" fill="#e2ddd0" stroke="#a49d8c" stroke-width=".8" stroke-linejoin="round"/>` +
    `<path d="M14.8 15.4 q2.1 1.6 4.2 0 M21 15.4 q2.1 1.6 4.2 0" stroke="#8e8778" stroke-width="1.2" fill="none" stroke-linecap="round"/>` +
    `<path d="M20 16.2 v3.4 h1.4" stroke="#b9b2a2" stroke-width="1" fill="none"/>` +
    `<path d="M18.2 21.4 q1.8 .8 3.6 0" stroke="#b9b2a2" stroke-width=".9" fill="none" stroke-linecap="round"/>`,
  mouse:
    feet('#8d8d96') +
    `<path d="M33 31 q6 -1 5 -7" stroke="#c98c9b" stroke-width="1.6" fill="none" stroke-linecap="round"/>` +
    `<circle cx="11" cy="15" r="5.5" fill="#b9bac4" stroke="#7d7e89" stroke-width="1.2"/><circle cx="29" cy="15" r="5.5" fill="#b9bac4" stroke="#7d7e89" stroke-width="1.2"/>` +
    `<circle cx="11" cy="15" r="3" fill="#f2b9c6"/><circle cx="29" cy="15" r="3" fill="#f2b9c6"/>` +
    `<ellipse cx="20" cy="27" rx="13" ry="11" fill="#c9cad3" stroke="#7d7e89" stroke-width="1.3"/>` +
    eyes(20, 25, 5) + `<circle cx="20" cy="29.5" r="1.5" fill="#e57d97"/>` + blush(20, 30, 8.5),
  fish:
    `<path d="M5 24 q6 -11 20 -9 l6 -6 l1 9 q4 3 0 6 l-1 9 l-6 -6 q-14 2 -20 -3z" fill="#e0a25a" stroke="#9c6526" stroke-width="1.3" stroke-linejoin="round"/>` +
    `<path d="M14 18 q2 6 0 12 M19 17 q2 7 0 14" stroke="#b77b36" stroke-width="1" fill="none"/>` +
    eyes(10.5, 22, 0.01, 2.2) + `<path d="M6.5 26.5 q2 1.3 3.6 0" stroke="#7a4a1a" stroke-width="1" fill="none"/>` +
    `<ellipse cx="13" cy="37.8" rx="3" ry="1.3" fill="#9c6526"/><ellipse cx="23" cy="37.8" rx="3" ry="1.3" fill="#9c6526"/>`,
  yarn:
    feet('#a8456c') +
    `<circle cx="20" cy="24" r="14" fill="#f08bb0" stroke="#b44d77" stroke-width="1.4"/>` +
    `<path d="M8 19 q12 -6 24 6 M7 26 q14 -8 26 4 M11 33 q10 -10 20 -16 M17 10.5 q-6 12 2 27" stroke="#c9577f" stroke-width="1.2" fill="none"/>` +
    `<path d="M33 30 q5 3 3 8" stroke="#c9577f" stroke-width="1.4" fill="none" stroke-linecap="round"/>` +
    eyes(20, 24, 5) + blush(20, 28.5, 8.5),
  // 小黑猫：xh 全套图第 0 行第 0 格（正面坐着），裁成正方形、脚贴底边
  kitten:
    `<svg x="0" y="0" width="40" height="40" viewBox="6 27 180 180" preserveAspectRatio="xMidYMax meet" overflow="hidden">` +
    `<image href="${import.meta.env.BASE_URL}chars/xh_sheet.webp" x="0" y="0" width="1536" height="2288"/></svg>`,
  // 嘿咻（占位）：一团毛茸茸的黑球，两只白色小眼睛，原地轻轻弹（SMIL，两处小跟班都能用）
  heixiu:
    `<ellipse cx="20" cy="38.6" rx="11" ry="1.6" fill="#000" opacity=".18"/>` +
    `<g class="hx-body"><animateTransform attributeName="transform" type="translate" values="0 0;0 -2.2;0 0;0 0" keyTimes="0;.35;.7;1" dur="1.1s" repeatCount="indefinite" calcMode="spline" keySplines=".3 0 .4 1;.6 0 .8 1;0 0 1 1"/>` +
    `<path d="${fuzz(20, 25, 13, 34, 1.7)}" fill="#141416" stroke="#000" stroke-width=".6" stroke-linejoin="round"/>` +
    `<ellipse cx="16" cy="20" rx="5" ry="3.2" fill="#fff" opacity=".07"/>` +
    `<g class="h-eyes"><ellipse cx="15.6" cy="25" rx="2.3" ry="2.9" fill="#fff"/><ellipse cx="24.4" cy="25" rx="2.3" ry="2.9" fill="#fff"/></g></g>`,
  // 小鱼（白厄）：前半黄、后半紫，脸朝右；SMIL 游动（整条上下浮 + 身子轻摆 + 尾巴摆）
  koi:
    `<ellipse cx="20" cy="38.6" rx="9" ry="1.3" fill="#000" opacity=".12"/>` +
    `<g><animateTransform attributeName="transform" type="translate" values="0 0;0 -1.6;0 0" dur="1.6s" repeatCount="indefinite"/>` +
    `<g><animateTransform attributeName="transform" type="rotate" values="-4 20 25;4 20 25;-4 20 25" dur="1.2s" repeatCount="indefinite"/>` +
    `<g><animateTransform attributeName="transform" type="rotate" values="-14 9 25;14 9 25;-14 9 25" dur=".6s" repeatCount="indefinite"/>` +
    `<path d="M10 25 L2 17.5 Q4.6 25 2 32.5 Z" fill="#9b6ad8" stroke="#5e3a99" stroke-width="1" stroke-linejoin="round"/></g>` +
    `<path d="M15 18 Q19 11 25 17.6 Z" fill="#9b6ad8" stroke="#5e3a99" stroke-width=".9" stroke-linejoin="round"/>` +
    `<path d="M20 16.5 A13 8.5 0 0 0 20 33.5 Z" fill="#9b6ad8"/>` +
    `<path d="M20 16.5 A13 8.5 0 0 1 20 33.5 Z" fill="#f7cd3f"/>` +
    `<path d="M14 21 q2 4 0 8 M17 19.5 q2 5.5 0 11" stroke="#7a4fbf" stroke-width=".9" fill="none" opacity=".8"/>` +
    `<path d="M21 31.5 q3 4.5 6 2.6 q-1.5 -2 -2.4 -3.6z" fill="#f2b42c" stroke="#b07d12" stroke-width=".7"/>` +
    `<ellipse cx="20" cy="25" rx="13" ry="8.5" fill="none" stroke="#6b4a8c" stroke-width="1.2"/>` +
    `<g class="h-eyes"><circle cx="27" cy="23" r="2.4" fill="#2b2320"/><circle cx="27.8" cy="22.2" r=".8" fill="#fff"/></g>` +
    `<path d="M30.6 26.8 q1.3 .9 2.4 0" stroke="#7a4a10" stroke-width="1" fill="none" stroke-linecap="round"/>` +
    `<ellipse cx="25.5" cy="27.4" rx="2" ry="1.2" fill="#ff8a8a" opacity=".5"/></g>` +
    `<circle cx="35" cy="14" r="1.6" fill="none" stroke="#8cc8ee" stroke-width=".8"><animate attributeName="cy" values="18;8;18" dur="2.4s" repeatCount="indefinite"/><animate attributeName="opacity" values="0;1;0" dur="2.4s" repeatCount="indefinite"/></circle></g>`,
  star:
    feet('#b08a14') +
    `<path d="M20 5 l4.4 9.6 l10.4 1.2 l-7.7 7.1 l2.1 10.3 l-9.2 -5.2 l-9.2 5.2 l2.1 -10.3 l-7.7 -7.1 l10.4 -1.2z" fill="#ffd84a" stroke="#c9a017" stroke-width="1.4" stroke-linejoin="round"/>` +
    eyes(20, 19.5, 3.8, 2) + blush(20, 23, 6.5),
};

/** 小跟班的 SVG：宽高 = size 像素，脚底在 svg 底边 */
export function helperSvg(charId: string, size: number): string {
  const k = helperKind(charId);
  return `<svg class="helper-svg h-${k}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="${size}" height="${size}" aria-label="${NAME_OF[k]}">${BODY[k]}</svg>`;
}
