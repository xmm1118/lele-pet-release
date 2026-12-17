/**
 * 语音对话光球的设置（2026-12-12）：存在 settings.orb，设置 → 通用与数据 → 语音和生图 → 语音对话 里改。
 *  color: '' = 跟当前角色主题色；否则 #rrggbb
 *  handsFree: 免提（自动检测说完，静音约 1.2 秒结束；说完一句自动再听）
 *  captions: 字幕
 *  voices: 每个角色的 MiMo 音色；没配的沿用「朗读回复」里的通用音色
 *  rect: 光球小窗上次的位置（物理像素）和大小（逻辑像素）
 *  look: 光球外观 'strands' 流光丝（2026-12-15 起默认）/ 'halo' 光环 / 'iris' 虹彩液态（这三套 WebGL，orb/glOrb.ts）
 *        / 'classic' 原来的样式 / 'mesh' 网格光球（2026-12-12，Canvas）
 *  glVivid: WebGL 三套的配色 true 炫彩（默认）/ false 跟光球颜色
 *  （meshLite 现在是所有外观共用的「省电」：网格少画火花；WebGL 三套降分辨率、帧率最多 30）
 *  meshTheme: 网格光球主题色 'orange' 橙色 / 'blue' 蓝色
 *  meshBg: 网格光球后面衬一块圆形灰色渐变底（关了线条改浅灰）
 *  meshLite: 省电（火花、余烬减半，帧率 30）
 */
import { getStore, mutate } from '../store';
import { charOf } from '../chars';

export interface OrbCfg {
  color: string;
  handsFree: boolean;
  captions: boolean;
  voices: Record<string, string>;
  rect?: { x: number; y: number; w: number; h: number };
  look: OrbLook;
  meshTheme: 'orange' | 'blue';
  meshBg: boolean;
  meshLite: boolean;
  glVivid: boolean;
}

export type OrbLook = 'strands' | 'halo' | 'iris' | 'classic' | 'mesh';
export const ORB_LOOKS: Array<[OrbLook, string]> = [['strands', '流光丝'], ['halo', '光环'], ['iris', '虹彩液态'], ['classic', '原来的样式'], ['mesh', '网格光球']];
export const isGlLook = (l: string): l is 'strands' | 'halo' | 'iris' => l === 'strands' || l === 'halo' || l === 'iris';
export const normLook = (l: unknown): OrbLook => (ORB_LOOKS.some(([v]) => v === l) ? (l as OrbLook) : 'strands');
export const MESH_THEMES: Array<['orange' | 'blue', string, string]> = [['orange', '橙色', '#ff9a3c'], ['blue', '蓝色', '#3fc8ff']];

export const ORB_DEFAULT: OrbCfg = { color: '', handsFree: false, captions: true, voices: {}, look: 'strands', meshTheme: 'orange', meshBg: true, meshLite: false, glVivid: true };

/** 设置里给的几种光球颜色（空 = 跟角色） */
export const ORB_COLORS: Array<[string, string]> = [
  ['', '跟当前角色'], ['#4f8cff', '晴空蓝'], ['#8a5cf6', '星紫'], ['#22b8a7', '湖青'], ['#ff7a59', '暖橘'], ['#e85d9a', '樱粉'], ['#f2b632', '琥珀'],
];

export function orbCfg(): OrbCfg {
  const o = (getStore().settings as unknown as { orb?: Partial<OrbCfg> }).orb || {};
  const c = { ...ORB_DEFAULT, ...o, voices: { ...(o.voices || {}) } };
  c.look = normLook(c.look);
  c.glVivid = c.glVivid !== false;
  if (c.meshTheme !== 'blue') c.meshTheme = 'orange';
  return c;
}

export async function setOrb(patch: Partial<OrbCfg>) {
  await mutate((d) => {
    const s = d.settings as unknown as { orb?: Partial<OrbCfg> };
    s.orb = { ...(s.orb || {}), ...patch };
  });
}

/** 光球现在用的颜色 */
export function orbColor(): string {
  const c = orbCfg().color;
  return /^#[0-9a-f]{6}$/i.test(c) ? c : charOf(getStore().settings.character).color || '#4f8cff';
}
