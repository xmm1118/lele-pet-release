/**
 * 装扮（参考 Bit Buddy 的分槽装扮）：帽子 · 眼镜/耳机 · 键盘皮肤 · 鼠标皮肤 · 桌子/桌垫。
 * 全部用代码画（SVG），每个角色各记一套。
 */
import type { CharId } from './chars';
import { getStore } from './store';

export type Slot = 'hat' | 'face' | 'kbd' | 'mouse' | 'desk';
export type Outfit = Record<Slot, string>;

export interface Option {
  id: string;
  name: string;
  /** 头饰用：相对头顶的位置/大小（头宽的倍数） */
  place?: { dx: number; dy: number; size: number; rot?: number };
  svg?: string;
  /** 键盘/鼠标/桌子用的颜色 */
  colors?: Record<string, string>;
}

const laurel = `<svg viewBox="0 0 120 50">${Array.from({ length: 7 })
  .map((_, i) => {
    const a = -60 + i * 20;
    const x = 60 + Math.sin((a * Math.PI) / 180) * 50;
    const y = 40 - Math.cos((a * Math.PI) / 180) * 28;
    return `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="11" ry="5" transform="rotate(${a + 90} ${x.toFixed(1)} ${y.toFixed(1)})" fill="#e8c14a" stroke="#9a7417" stroke-width="2"/>`;
  })
  .join('')}</svg>`;

export const SLOTS: Array<{ slot: Slot; name: string; options: Option[] }> = [
  {
    slot: 'hat',
    name: '帽子',
    options: [
      { id: 'none', name: '不戴' },
      {
        id: 'beret',
        name: '小绿帽',
        place: { dx: 0, dy: -0.12, size: 0.72, rot: -6 },
        svg: `<svg viewBox="0 0 120 70"><ellipse cx="60" cy="56" rx="58" ry="12" fill="#3f6e3a" stroke="#22421f" stroke-width="3"/><path d="M26 56 Q24 12 60 10 Q96 12 94 56 Z" fill="#5a9a4e" stroke="#22421f" stroke-width="3"/><rect x="26" y="40" width="68" height="9" fill="#f2d36b"/><circle cx="60" cy="9" r="6" fill="#f2d36b" stroke="#22421f" stroke-width="2"/></svg>`,
      },
      { id: 'laurel', name: '月桂冠', place: { dx: 0, dy: 0.02, size: 0.86 }, svg: laurel },
      {
        id: 'bow',
        name: '蝴蝶结',
        place: { dx: 0.3, dy: 0.2, size: 0.3, rot: 20 },
        svg: `<svg viewBox="0 0 64 40"><path d="M32 20 L6 4 Q0 20 6 36 Z" fill="#ff8fb3" stroke="#c9547e" stroke-width="3"/><path d="M32 20 L58 4 Q64 20 58 36 Z" fill="#ff8fb3" stroke="#c9547e" stroke-width="3"/><circle cx="32" cy="20" r="7" fill="#ffd34d" stroke="#c9547e" stroke-width="3"/></svg>`,
      },
      {
        id: 'sprout',
        name: '小嫩芽',
        place: { dx: 0.05, dy: -0.2, size: 0.34 },
        svg: `<svg viewBox="0 0 60 60"><path d="M30 58 Q30 40 30 30" stroke="#4f8f3a" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M30 32 Q8 30 6 10 Q26 10 30 32 Z" fill="#8cc97a" stroke="#4f8f3a" stroke-width="3"/><path d="M30 28 Q50 24 54 6 Q34 6 30 28 Z" fill="#a8d98f" stroke="#4f8f3a" stroke-width="3"/></svg>`,
      },
    ],
  },
  {
    slot: 'face',
    name: '眼镜/耳机',
    options: [
      { id: 'none', name: '不戴' },
      {
        id: 'glasses',
        name: '圆眼镜',
        place: { dx: 0, dy: 0.46, size: 0.78 },
        svg: `<svg viewBox="0 0 120 44"><circle cx="32" cy="22" r="18" fill="rgba(255,255,255,.25)" stroke="#3b2a22" stroke-width="5"/><circle cx="88" cy="22" r="18" fill="rgba(255,255,255,.25)" stroke="#3b2a22" stroke-width="5"/><path d="M50 20 Q60 14 70 20" stroke="#3b2a22" stroke-width="4" fill="none"/></svg>`,
      },
      {
        id: 'headphones',
        name: '耳机',
        place: { dx: 0, dy: 0.18, size: 1.12 },
        svg: `<svg viewBox="0 0 140 100"><path d="M18 70 Q14 6 70 6 Q126 6 122 70" fill="none" stroke="#33333d" stroke-width="9" stroke-linecap="round"/><rect x="2" y="56" width="26" height="40" rx="10" fill="#ff8fb3" stroke="#33333d" stroke-width="4"/><rect x="112" y="56" width="26" height="40" rx="10" fill="#ff8fb3" stroke="#33333d" stroke-width="4"/></svg>`,
      },
      {
        id: 'greenphones',
        name: '绿耳机',
        place: { dx: 0, dy: 0.18, size: 1.12 },
        svg: `<svg viewBox="0 0 140 100"><path d="M18 70 Q14 6 70 6 Q126 6 122 70" fill="none" stroke="#2f5d2a" stroke-width="9" stroke-linecap="round"/><rect x="2" y="56" width="26" height="40" rx="10" fill="#8cc97a" stroke="#2f5d2a" stroke-width="4"/><rect x="112" y="56" width="26" height="40" rx="10" fill="#8cc97a" stroke="#2f5d2a" stroke-width="4"/></svg>`,
      },
    ],
  },
  {
    slot: 'kbd',
    name: '键盘皮肤',
    options: [
      { id: 'cream', name: '奶白', colors: { base: '#fdfaf3', key: '#ece4d2', edge: '#7a6a58', flash: '#8cc97a' } },
      { id: 'mint', name: '薄荷绿', colors: { base: '#d9f0d0', key: '#f6fff1', edge: '#4f8f3a', flash: '#ffd34d' } },
      { id: 'sakura', name: '樱花粉', colors: { base: '#ffe1ea', key: '#fff6f9', edge: '#c9547e', flash: '#ff8fb3' } },
      { id: 'night', name: '星空紫', colors: { base: '#3d3566', key: '#5b4f93', edge: '#221c3d', flash: '#ffd34d' } },
    ],
  },
  {
    slot: 'mouse',
    name: '鼠标皮肤',
    options: [
      { id: 'white', name: '白色', colors: { body: '#ffffff', btn: '#ece4d2', edge: '#7a6a58', pad: '#cfe3c4' } },
      { id: 'mint', name: '绿色', colors: { body: '#a8d98f', btn: '#d9f0d0', edge: '#4f8f3a', pad: '#f4e7c4' } },
      { id: 'sakura', name: '粉色', colors: { body: '#ffc2d4', btn: '#ffe1ea', edge: '#c9547e', pad: '#fff0d6' } },
      { id: 'night', name: '紫色', colors: { body: '#7653b8', btn: '#9b80d6', edge: '#2f2450', pad: '#d8d0f0' } },
    ],
  },
  {
    slot: 'desk',
    name: '桌子/桌垫',
    options: [
      { id: 'wood', name: '原木桌', colors: { top: '#e6c79a', front: '#c9a06a', edge: '#8a6a3f', mat: 'none' } },
      { id: 'white', name: '白桌', colors: { top: '#fbf8f0', front: '#e3ddcd', edge: '#9a917c', mat: 'none' } },
      { id: 'greenmat', name: '原木+绿桌垫', colors: { top: '#e6c79a', front: '#c9a06a', edge: '#8a6a3f', mat: '#8cc97a' } },
      { id: 'plaid', name: '白桌+格子垫', colors: { top: '#fbf8f0', front: '#e3ddcd', edge: '#9a917c', mat: 'plaid' } },
    ],
  },
];

export const DEFAULT_OUTFIT: Outfit = { hat: 'none', face: 'none', kbd: 'cream', mouse: 'white', desk: 'wood' };

const CHAR_DEFAULT: Partial<Record<CharId, Partial<Outfit>>> = {
  snake: { hat: 'none', kbd: 'mint', mouse: 'mint', desk: 'greenmat' },
  lele: { kbd: 'mint', desk: 'greenmat' },
  mimi: { kbd: 'sakura', mouse: 'sakura', desk: 'white' },
  rcat: { kbd: 'night', mouse: 'night', desk: 'plaid' },
};

export function outfitFor(all: Partial<Record<string, Partial<Outfit>>> | undefined, id: string): Outfit {
  return { ...DEFAULT_OUTFIT, ...(CHAR_DEFAULT[id as CharId] || {}), ...((all && all[id]) || {}) };
}

/** 上传的配饰。头饰/脸饰：一张透明 PNG/WebP/SVG + 位置；键盘/鼠标/桌子：一组颜色 */
export interface CustomAcc {
  id: string;
  name: string;
  slot: Slot;
  img?: string;
  place?: { dx: number; dy: number; size: number; rot?: number };
  colors?: Record<string, string>;
}

export const DEFAULT_PLACE: Record<'hat' | 'face', { dx: number; dy: number; size: number; rot: number }> = {
  hat: { dx: 0, dy: -0.1, size: 0.8, rot: 0 },
  face: { dx: 0, dy: 0.46, size: 0.78, rot: 0 },
};

/** 自带的 + 上传的 */
export function slotOptions(slot: Slot): Option[] {
  const base = SLOTS.find((x) => x.slot === slot)!.options;
  const mine = (getStore().settings.customAcc || [])
    .filter((c) => c.slot === slot)
    .map((c): Option => {
      if (c.img) {
        const place = c.place || DEFAULT_PLACE[slot as 'hat' | 'face'] || DEFAULT_PLACE.hat;
        return { id: c.id, name: c.name, place, svg: `<img src="${c.img}" alt="" draggable="false" style="width:100%;display:block"/>` };
      }
      const def = base.find((o) => o.colors)?.colors || {};
      return { id: c.id, name: c.name, colors: { ...def, ...(c.colors || {}) } };
    });
  return [...base, ...mine];
}

export function option(slot: Slot, id: string): Option {
  const all = slotOptions(slot);
  return all.find((o) => o.id === id) || all[0];
}
