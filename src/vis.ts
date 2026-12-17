/**
 * 量一张图里角色实际占多高（透明边不算），伙伴按身高和主桌宠对齐用（她 2026-12-02：叫来的伙伴和主角色大小差太多）。
 * cell = 只量套图左上第一格（待机第 0 帧，192×208）；contain = 图按 contain 放进正方形框时，角色占框高的比例。
 */
import { CELL_H, CELL_W } from './codex';

const cache = new Map<string, Promise<number>>();

export function visFrac(url: string, mode: 'cell' | 'full' | 'contain' = 'full'): Promise<number> {
  const key = `${mode}|${url}`;
  if (!cache.has(key)) {
    cache.set(key, new Promise<number>((res) => {
      const img = new Image();
      img.onload = () => {
        try {
          const sw = mode === 'cell' ? CELL_W : img.naturalWidth, sh = mode === 'cell' ? CELL_H : img.naturalHeight;
          const k = Math.min(1, 256 / Math.max(sw, sh));
          const w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          const g = c.getContext('2d', { willReadFrequently: true })!;
          g.drawImage(img, 0, 0, sw, sh, 0, 0, w, h);
          const d = g.getImageData(0, 0, w, h).data;
          let top = -1, bot = -1;
          for (let y = 0; y < h && top < 0; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 40) { top = y; break; }
          for (let y = h - 1; y >= 0 && bot < 0; y--) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 40) { bot = y; break; }
          let f = top < 0 ? 1 : (bot - top + 1) / h;
          // contain 进正方形：横图只占框高的 h/w
          if (mode === 'contain' && sw > sh) f *= sh / sw;
          res(Math.min(1, Math.max(0.2, f)));
        } catch { res(1); }   // 跨域等读不了像素：当作占满
      };
      img.onerror = () => res(1);
      img.src = url;
    }));
  }
  return cache.get(key)!;
}

/** 伙伴大小档：小 / 中 / 大 */
export const BUDDY_SIZES: Array<[number, string]> = [[0.8, '小'], [1, '中'], [1.25, '大']];
