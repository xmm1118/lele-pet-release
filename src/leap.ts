/**
 * 「奔向师父」(leap) 的几何：纯函数，buddy.ts 里真演和 ?w=leapdemo 预览共用（她 2026-12-16：小黑 × 无限）。
 * 盒子 = 身体那块元素（正面图一格 192×208 的框），单位随调用方（物理像素或 CSS 像素都行）。
 * 猫的位置一律用「不缩放时盒子的脚底中心」表示：缩放（CSS scale）以脚底中心为轴，这个点不动。
 */
import { LEAP_ART, type LeapCatcher, type LeapJumper } from './duo';

export interface Box { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }

export const catcherOf = (id: string): LeapCatcher | undefined => LEAP_ART.catcher[id];
export const jumperOf = (id: string): LeapJumper | undefined => LEAP_ART.jumper[id];

/** 抱在怀里 / 趴头顶时猫缩到多大（相对它自己不缩放时） */
export function leapScale(cat: { w: number }, catcher: { w: number }, J: LeapJumper): number {
  return Math.max(0.12, Math.min(1, (J.armsW * catcher.w) / (J.visW * cat.w)));
}

export const chestPt = (b: Box, C: LeapCatcher): Pt => ({ x: b.x + C.chest[0] * b.w, y: b.y + C.chest[1] * b.h });
export const headPt = (b: Box, C: LeapCatcher): Pt => ({ x: b.x + C.head[0] * b.w, y: b.y + C.head[1] * b.h });
/** side = 猫从哪边来（1 = 右边） */
export const shoulderPt = (b: Box, C: LeapCatcher, side: number): Pt => ({ x: b.x + b.w * (0.5 + side * C.shoulder[0]), y: b.y + C.shoulder[1] * b.h });

export const easeIO = (k: number) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
export const easeOut = (k: number) => 1 - Math.pow(1 - k, 2);

/** 抛物线：从 p0 到 p1，中间最高抬 lift */
export function arc(p0: Pt, p1: Pt, lift: number, k: number): Pt {
  return { x: p0.x + (p1.x - p0.x) * k, y: p0.y + (p1.y - p0.y) * k - Math.sin(k * Math.PI) * lift };
}
/** 二次贝塞尔（爬头顶：怀里 → 肩膀外侧 → 头顶） */
export function bez(p0: Pt, c: Pt, p1: Pt, k: number): Pt {
  const u = 1 - k;
  return { x: u * u * p0.x + 2 * u * k * c.x + k * k * p1.x, y: u * u * p0.y + 2 * u * k * c.y + k * k * p1.y };
}

/** 跳的格子：起跳蹲 → 腾空 → 伸展 → 落地 */
export function jumpCell(J: LeapJumper, k: number): [number, number] {
  const n = J.jump.length;
  const i = k < 0.12 ? 0 : k > 0.9 ? n - 1 : 1 + Math.min(n - 3, Math.floor(((k - 0.12) / 0.78) * (n - 2)));
  return J.jump[Math.max(0, Math.min(n - 1, i))];
}
export const loopPick = <T,>(list: T[], ms: number, frameMs: number): T => list[Math.floor(ms / frameMs) % list.length];

/** 趴头顶阶段：前 3.2 秒坐起来说话，再趴下 */
export function perchCell(J: LeapJumper, ms: number): [number, number] {
  if (ms < 3200) return J.perchSit;
  if (ms < 3700) return J.perchLie[0];
  return J.perchLie[J.perchLie.length - 1];
}

/** 各段时长（毫秒） */
export const LEAP_T = { jump: 720, arms: 2600, climb: 1300, down: 780, catchFlash: 380 };
