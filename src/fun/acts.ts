/**
 * 右键 → 🎬 动作 的清单（她 2026-12-02）：
 *  - 通用动作：照 Shimeji 那类桌宠的「动作」菜单，把角色自己图里已有的动作列出来，点了立刻放一遍，放完回到平时。
 *    只列这个角色真有图的行（按 codex.ts 读出的每行帧数自动判断，少于 2 帧的行当没有）。
 *  - 没有全套图的角色（白厄 phn、迷迷 mimi 只有站立单图）：只给三个代码做的小位移（跳一下 / 转个圈 / 摇一摇）。
 *  - 专属动作：按角色注册（registerCharActs）。小黑 xh 的飞 / 唱歌 / 钻洞就是这样挂上去的，别的角色看不到。
 */

import { onceMs } from '../clip';
import { SKILLS } from './skills';

/** 现在这只角色「站立 / 自由」时用的那张套图 */
export interface ActSheet {
  /** std = 我们自己的 8×11 正面图；free = 自由模式专属套图；codex = 导入的 Codex 宠物 */
  kind: 'std' | 'free' | 'codex';
  id: string;
  rows: number;
  frames: number[];
}

export interface ActItem {
  key: string;
  label: string;
  /** 放套图的哪一行（通用动作） */
  row?: number;
  /** 代码做的位移（没有套图的角色） */
  move?: 'hop' | 'spin' | 'wiggle' | 'walk';
  /** 放多久（毫秒）；不填按帧数算 */
  ms?: number;
}

/** 角色专属动作模块 */
export interface CharActs {
  items: ActItem[];
  /** true = 只显示专属动作，不要通用那组 */
  only?: boolean;
}

const SPECIAL = new Map<string, CharActs>();
/** 给某个角色挂专属动作（key 由 Play.act 认领） */
export function registerCharActs(id: string, acts: CharActs) { SPECIAL.set(id, acts); }
export function specialActs(id: string): CharActs | undefined { return SPECIAL.get(id); }
export function isSpecialKey(id: string, key: string) { return !!SPECIAL.get(id)?.items.some((i) => i.key === key); }

// 小黑专属：飞一会儿 / 唱歌 / 钻个洞（翅膀、话筒、黑洞都是照小黑桌宠做的，放在别的角色身上很怪）
registerCharActs('xh', { items: [
  { key: 'fly', label: '🪽 变出翅膀' },
  { key: 'sing', label: '🎤 唱歌' },
  { key: 'hole', label: '🕳️ 钻个洞' },
] });
// 其余角色：各自的专属本领（她 2026-12-12，src/fun/skills.ts），菜单里显示各自的名字和图标
for (const [id, d] of Object.entries(SKILLS)) registerCharActs(id, { items: [{ key: 'skill', label: d.label }] });

/** 我们自己的 8×11 正面图：行 → 菜单名（walk 行另算） */
const STD_ROWS: Array<[number, string]> = [
  [3, '👋 挥挥手'], [4, '🦘 跳一跳'], [8, '💭 想事情'], [7, '💻 认真干活'], [6, '😪 打个盹'], [5, '😣 垂头丧气'],
];
/** 导入的 Codex 宠物：按 Codex 规范的行义 */
const CODEX_ROWS: Array<[number, string]> = [
  [3, '👋 挥手'], [4, '🦘 跳一跳'], [8, '🔍 检查一下'], [7, '🏃 跑起来'], [6, '⏳ 等一等'], [5, '😣 失落'],
];
/** 自由模式专属套图（四脚动物）：每个角色行义不太一样，单独写；没写的角色按正面图的行义（丹恒的自由套图就是正面图的排法） */
const FREE_ROWS: Record<string, Array<[number, string]>> = {
  mgg: [[3, '💕 冒心心'], [4, '🦘 跳一跳'], [8, '📣 嗷一声'], [6, '🐾 坐下'], [7, '😴 趴垫子打盹']],
  nmt: [[3, '👋 挥挥爪'], [4, '🦘 跳一跳'], [8, '💭 想事情'], [6, '😪 打个盹'], [7, '😴 趴红垫子']],
};
/** 没套图的角色：代码做的小位移 */
const MOVES: ActItem[] = [
  { key: 'mv-hop', label: '🦘 跳一下', move: 'hop', ms: 900 },
  { key: 'mv-spin', label: '🌀 转个圈', move: 'spin', ms: 900 },
  { key: 'mv-wiggle', label: '🎶 摇一摇', move: 'wiggle', ms: 1600 },
];

/** 某一行放一遍要多久：按 clip.ts 的每帧时长表算（进入 + 循环到够长 + 退出），至少 1.2 秒（2026-12-11 改；以前是固定 0.15/0.38 秒一帧） */
export function rowMs(row: number, frames: number, charId = '', kind: ActSheet['kind'] = 'std') {
  return Math.max(1200, onceMs(row, frames, charId, kind));
}

/** 这个角色的动作清单 */
export function actionsFor(charId: string, sheet: ActSheet | null): ActItem[] {
  const sp = SPECIAL.get(charId);
  const out: ActItem[] = [];
  if (!sp?.only) {
    if (sheet) {
      const table = sheet.kind === 'codex' ? CODEX_ROWS : sheet.kind === 'free' ? FREE_ROWS[sheet.id] || STD_ROWS : STD_ROWS;
      const has = (r: number) => r < sheet.rows && (sheet.frames[r] || 0) >= 2;
      for (const [r, label] of table) if (has(r)) out.push({ key: `row-${r}`, label, row: r, ms: rowMs(r, sheet.frames[r], sheet.id, sheet.kind) });
      // 走两步：左右两行都有才给（原地朝右走一会儿再朝左走回来）
      if (has(1) && has(2)) out.push({ key: 'mv-walk', label: '🚶 走两步', move: 'walk', ms: 2600 });
    } else out.push(...MOVES);
  }
  if (sp) out.push(...sp.items);
  return out;
}
