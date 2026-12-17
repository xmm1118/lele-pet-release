/**
 * 白厄的三只奇美拉（伙伴用，2026-12-02 定妆；2026-12-16 重画成帧动画）。四脚小生物，只会说「嗷呜」，任何帧都不画两脚站立走路。
 * 单图（回退用）：public/chars/chimera/<id>.webp（透明底，正面四脚站）。
 * 帧动画：public/chars/chimera/<id>_sheet.webp，8 列 × 10 行，每格 240×208、脚底 y=204（codexgen/chimera2/build.py 生成）。
 *   行号和帧数见 CHIM_ROWS；walkL 是 walkR 的镜像；climb 行（贴墙爬）先存着，没有墙时看着像两脚站，暂不在地面上用。
 */
export interface Chimera { id: string; name: string; of: string; url: string; sheet: string; say: string[]; calm?: boolean }
const u = (id: string) => `${import.meta.env.BASE_URL}chars/chimera/${id}.webp`;
const s = (id: string) => `${import.meta.env.BASE_URL}chars/chimera/${id}_sheet.webp`;
export const CHIMERAS: Chimera[] = [
  { id: 'byeye', name: '比格椰', of: '白厄', url: u('byeye'), sheet: s('byeye'), say: ['嗷呜！', '嗷呜～', '嗷呜嗷呜！'] },
  // 冷淡、犯困、半睁眼（她 2026-12-02：比格夜不该那么开心）：calm = 被拎时只轻轻晃、换帧慢
  { id: 'bynight', name: '比格夜', of: '黑厄', url: u('bynight'), sheet: s('bynight'), say: ['嗷呜。', '嗷……呜。', '……嗷。'], calm: true },
  { id: 'byfire', name: '比格燚', of: '卡厄斯兰那', url: u('byfire'), sheet: s('byfire'), say: ['嗷呜！！', '嗷呜——', '嗷呜嗷呜！'] },
];
export const chimeraOf = (id: string) => CHIMERAS.find((c) => c.id === id);

/** 奇美拉帧图：格子大小、列数、每行 [行号, 帧数] */
export const CHIM_CELL = { w: 240, h: 208, cols: 8, rows: 10, foot: 204, standH: 168 };
export const CHIM_ROWS = {
  idle: [0, 2],    // 站 / 眨眼
  walkR: [1, 8],   // 侧面朝右四脚走
  walkL: [2, 8],   // 镜像
  sit: [3, 2],     // 坐 / 坐着眨眼
  sleep: [4, 2],   // 趴着睡（带 z）
  pet: [5, 2],     // 被摸眯眼（夜：闭眼、不笑）
  howl: [6, 2],    // 嗷呜
  held: [7, 2],    // 被拎后颈（椰/燚挣扎，夜不情愿）
  fall: [8, 2],    // 0 掉落 / 1 落地压扁弹一下
  climb: [9, 2],   // 贴墙爬（暂未用）
} as const;
export type ChimRow = keyof typeof CHIM_ROWS;
