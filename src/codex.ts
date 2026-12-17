/**
 * Codex / petdex 宠物包兼容：文件夹里有 pet.json + spritesheet.webp(或 .png)。
 * 精灵图 8 列，每格 192×208：v1 9 行（1536×1872），v2 11 行（1536×2288）。
 * 行：0 idle · 1 running-right · 2 running-left · 3 waving · 4 jumping · 5 failed · 6 waiting · 7 running · 8 review
 * v2 第 9–10 行：16 个视线方向，从正上方开始顺时针，每格 22.5°。
 */
import { invoke, IS_TAURI } from './platform';

export const CELL_W = 192;
export const CELL_H = 208;
export const ROW = { idle: 0, runRight: 1, runLeft: 2, waving: 3, jumping: 4, failed: 5, waiting: 6, running: 7, review: 8 } as const;

export interface CodexPet {
  id: string;
  name: string;
  sheet: string; // data URL / blob URL
  rows: number; // 9 或 11
  frames: number[]; // 每行有几帧（自动数非空格子）
}

interface RawPet {
  id: string;
  dir?: string;
  json: string;
  sheet: string;
}

const cache = new Map<string, CodexPet>();
const MOCK_KEY = 'lele-pet-mock-codex';

export function codexName(json: string, fallback: string): string {
  try {
    const j = JSON.parse(json);
    return String(j.name || j.displayName || j.title || fallback);
  } catch {
    return fallback;
  }
}

/** 读图、判断 v1/v2、数每行有几帧 */
export function analyze(raw: RawPet): Promise<CodexPet> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const n = Math.round(img.naturalHeight / CELL_H);
      const rows = n >= 11 ? 11 : n >= 9 ? 9 : Math.max(1, n);
      const c = document.createElement('canvas');
      const s = 0.125; // 缩小 8 倍来数格子
      c.width = Math.round(img.naturalWidth * s);
      c.height = Math.round(img.naturalHeight * s);
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img, 0, 0, c.width, c.height);
      const data = g.getImageData(0, 0, c.width, c.height).data;
      const cw = CELL_W * s;
      const ch = CELL_H * s;
      const frames: number[] = [];
      for (let r = 0; r < rows; r++) {
        let n = 0;
        for (let col = 0; col < 8; col++) {
          let hit = 0;
          for (let y = Math.floor(r * ch); y < Math.floor((r + 1) * ch); y++)
            for (let x = Math.floor(col * cw); x < Math.floor((col + 1) * cw); x++) if (data[(y * c.width + x) * 4 + 3] > 30) hit++;
          if (hit > 4) n = col + 1;
        }
        frames.push(Math.max(1, n));
      }
      resolve({ id: raw.id, name: codexName(raw.json, raw.id), sheet: raw.sheet, rows, frames });
    };
    img.onerror = () => reject(new Error('精灵图读不出来'));
    img.src = raw.sheet;
  });
}

/** 列出可用的 Codex 宠物：桌宠里导入过的 + %USERPROFILE%\.codex\pets\ 里的 */
export async function scanCodexPets(): Promise<CodexPet[]> {
  let raws: RawPet[] = [];
  if (IS_TAURI) raws = await invoke<RawPet[]>('codex_scan');
  else {
    try {
      raws = JSON.parse(localStorage.getItem(MOCK_KEY) || '[]');
    } catch {
      raws = [];
    }
  }
  const out: CodexPet[] = [];
  for (const r of raws) {
    try {
      const p = cache.get(r.id) || (await analyze(r));
      cache.set(r.id, p);
      out.push(p);
    } catch {
      /* 坏的包跳过 */
    }
  }
  return out;
}

/** 自带角色的全套动作图（Codex v2 格式，放在 public/chars/<id>_sheet.webp） */
export const BUILTIN_SHEETS = new Set<string>(['rcat', 'mydei', 'snake', 'lele', 'lelepx', 'mgg', 'bcat', 'ratio', 'nmt', 'mjr', 'mcat', 'bcr', 'dh', 'xh', 'phn', 'wx']);
/** 自由模式单独一套（四脚走路、坐、趴垫子、冒心心、跳、掉、被拎）：<id>_free_sheet.webp（9 行）+ <id>_free_drag.webp。她 2026-11-29：蜜果羹在自由模式别两脚走 */
export const FREE_SHEETS = new Set<string>(['mgg', 'dh', 'nmt']);
/** 自由模式各状态用哪一行；有 free 套图的角色专用 */
export function freeRow(mode: string, t: number, id = 'mgg'): number {
  if (mode === 'walk') return -1;
  const mgg = id === 'mgg' || id === 'nmt';   // 糯米团同蜜果羹的行：5 掉下来、7 趴红垫子打盹（2026-12-01）
  if (mode === 'fall' || mode === 'held') return mgg ? 5 : 4;      // 蜜果羹有专门的掉落行；人形用跳的那行
  if (mode === 'sit') return mgg && Math.floor(t / 15000) % 2 ? 7 : 6;   // 坐一会儿 / （蜜果羹）趴在红垫子上
  const k = t % 30000;
  if (k > 27600) return 4;                                        // 偶尔原地蹦一下
  if (k % 12000 > 9600) return 3;                                 // 冒红色小心心
  return 0;
}

export async function getCodexPet(id: string): Promise<CodexPet | null> {
  if (cache.has(id)) return cache.get(id)!;
  if (id.startsWith('kb:')) {
    const cid = id.slice(3);
    const p = await analyze({ id, json: JSON.stringify({ name: cid }), sheet: `${import.meta.env.BASE_URL}chars/${cid}_kb.webp` });
    cache.set(id, p);
    return p;
  }
  if (id.startsWith('builtin:')) {
    const cid = id.slice(8);
    const p = await analyze({ id, json: JSON.stringify({ name: cid }), sheet: `${import.meta.env.BASE_URL}chars/${cid}_sheet.webp` });
    cache.set(id, p);
    return p;
  }
  const all = await scanCodexPets();
  return all.find((p) => p.id === id) || null;
}

function fileToDataURL(f: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = rej;
    r.readAsDataURL(f);
  });
}

/** 「导入 Codex 宠物」：用户选了一个文件夹（<input webkitdirectory>） */
export async function importFromFiles(files: FileList): Promise<CodexPet> {
  const list = Array.from(files);
  const json = list.find((f) => /(^|\/)pet\.json$/i.test(f.webkitRelativePath || f.name));
  const sheet = list.find((f) => /(^|\/)spritesheet\.(webp|png)$/i.test(f.webkitRelativePath || f.name));
  if (!json || !sheet) throw new Error('这个文件夹里要有 pet.json 和 spritesheet.webp（或 .png）');
  const jsonText = await json.text();
  const folder = (json.webkitRelativePath || 'pet').split('/')[0];
  const dataUrl = await fileToDataURL(sheet);
  const ext = /\.png$/i.test(sheet.name) ? 'png' : 'webp';
  let id = folder.replace(/[^\w-]/g, '') || `pet${Date.now().toString(36)}`;
  if (IS_TAURI) {
    id = await invoke<string>('codex_save', { id, json: jsonText, sheetB64: dataUrl.split(',')[1], ext });
  } else {
    const raws: RawPet[] = JSON.parse(localStorage.getItem(MOCK_KEY) || '[]').filter((x: RawPet) => x.id !== id);
    raws.push({ id, json: jsonText, sheet: dataUrl });
    localStorage.setItem(MOCK_KEY, JSON.stringify(raws));
  }
  const p = await analyze({ id, json: jsonText, sheet: dataUrl });
  cache.set(id, p);
  return p;
}

/** 桌宠状态 → 精灵图行 */
export function rowFor(state: string, opts: { dragDir?: number }): number {
  if (opts.dragDir && opts.dragDir > 0) return ROW.runRight;
  if (opts.dragDir && opts.dragDir < 0) return ROW.runLeft;
  switch (state) {
    case 'focus':
    case 'typing':
      return ROW.running;
    case 'remind':
      return ROW.waving;
    case 'celebrate':
      return ROW.jumping;
    case 'sleepy':
      return ROW.waiting;
    case 'think':
      return ROW.review;
    default:
      return ROW.idle;
  }
}

/** 视线（v2）：角度从正上方顺时针，返回 [行, 列] */
export function gazeCell(dx: number, dy: number): [number, number] {
  let a = (Math.atan2(dx, -dy) * 180) / Math.PI;
  if (a < 0) a += 360;
  const i = Math.round(a / 22.5) % 16;
  return [9 + Math.floor(i / 8), i % 8];
}
