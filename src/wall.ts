/**
 * 桌面壁纸（她 2026-12-15：把桌面换成图片或特定短视频）。存在 settings.wall，设置 → 通用与数据 → 桌面壁纸 里改。
 *  mode: 'off' 关闭 / 'image' 图片 / 'video' 视频（只 Windows）
 *  image / video: 复制进 数据目录/wall/ 之后的路径（src-tauri/src/wall.rs 的 wall_import）
 *  fit: 图片填充方式；vfit: 视频填充方式（fill 填充 / fit 适应 / stretch 拉伸 / center 居中）
 *  layout: 视频放哪：primary 只主屏 / each 每块屏一个（同一个视频）/ span 一个视频铺满所有屏
 *  pauseFull / pausePomo / pauseSaver: 全屏程序、番茄专注中、电池省电模式时暂停视频
 *  muted: 视频静音（默认静音）
 *  menu: 右键菜单加「桌面壁纸」开关
 *  last: 右键开关再打开时用哪种（上次用的）
 * 关闭 = 视频窗口销毁 + 换回原来的壁纸（第一次设图片前记下的）。
 */
import { getStore, mutate } from './store';
import { IS_TAURI, invoke } from './platform';

export type WallMode = 'off' | 'image' | 'video';
export type WallFit = 'fill' | 'fit' | 'stretch' | 'center';
export type WallLayout = 'primary' | 'each' | 'span';

export interface WallCfg {
  mode: WallMode;
  image: string;
  video: string;
  fit: WallFit;
  vfit: WallFit;
  layout: WallLayout;
  pauseFull: boolean;
  pausePomo: boolean;
  pauseSaver: boolean;
  muted: boolean;
  menu: boolean;
  last: 'image' | 'video';
}

export const WALL_DEFAULT: WallCfg = {
  mode: 'off', image: '', video: '', fit: 'fill', vfit: 'fill', layout: 'primary',
  pauseFull: true, pausePomo: false, pauseSaver: true, muted: true, menu: true, last: 'image',
};

export const FITS: Array<[WallFit, string]> = [['fill', '填充'], ['fit', '适应'], ['stretch', '拉伸'], ['center', '居中']];
export const LAYOUTS: Array<[WallLayout, string]> = [['primary', '只放主屏'], ['each', '每块屏各放一个'], ['span', '一个视频铺满所有屏']];
/** 视频页 object-fit */
export const OBJ_FIT: Record<WallFit, string> = { fill: 'cover', fit: 'contain', stretch: 'fill', center: 'none' };

const UA = typeof navigator !== 'undefined' ? navigator.userAgent : '';
/** 视频壁纸只做 Windows（浏览器预览也当 Windows，方便截设置页） */
export const WALL_VIDEO_OK = /Windows/i.test(UA) || !IS_TAURI;
/** Mac 只做图片，填充方式由系统决定 */
export const WALL_MAC = /Macintosh|Mac OS X/i.test(UA) && IS_TAURI;

export function wallCfg(): WallCfg {
  const w = (getStore().settings.wall || {}) as Partial<WallCfg>;
  const c: WallCfg = { ...WALL_DEFAULT, ...w };
  if (!['off', 'image', 'video'].includes(c.mode)) c.mode = 'off';
  if (c.mode === 'video' && !WALL_VIDEO_OK) c.mode = 'off';
  if (!FITS.some(([k]) => k === c.fit)) c.fit = 'fill';
  if (!FITS.some(([k]) => k === c.vfit)) c.vfit = 'fill';
  if (!LAYOUTS.some(([k]) => k === c.layout)) c.layout = 'primary';
  if (c.last !== 'video') c.last = 'image';
  return c;
}

export async function setWall(patch: Partial<WallCfg>) {
  await mutate((d) => {
    d.settings.wall = { ...(d.settings.wall || {}), ...patch };
  });
}

export interface WallInfo { os: string; current: string; original: string | null; video_on: boolean; layout: string }
export interface WallStat { label: string; hwnd: number; parent: number; parent_class: string; raised: boolean; above: string; x: number; y: number; w: number; h: number }
export interface WallEnv { fullscreen: boolean; saver: boolean; on_battery: boolean }

export async function wallInfo(): Promise<WallInfo | null> {
  if (!IS_TAURI) return { os: 'windows', current: 'C:\\Windows\\Web\\Wallpaper\\Windows\\img0.jpg', original: null, video_on: false, layout: '' };
  try { return await invoke<WallInfo>('wall_info'); } catch { return null; }
}

export async function wallStatus(): Promise<WallStat[]> {
  if (!IS_TAURI) return [];
  try { return await invoke<WallStat[]>('wall_video_status'); } catch { return []; }
}

export const IMAGE_ACCEPT = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';
export const VIDEO_ACCEPT = '.mp4,.webm,video/mp4,video/webm';
const IMG_MAX = 40 * 1024 * 1024;
const VID_MAX = 300 * 1024 * 1024;

const extOf = (name: string) => (name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();

/** webp 等系统设壁纸不一定认的格式：画到画布上转成 png */
async function toPng(f: File): Promise<Uint8Array> {
  const bmp = await createImageBitmap(f);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close?.();
  const blob: Blob = await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('转 png 失败'))), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** 把字节交给 Rust 复制进 wall/（原始字节走 IPC，不转 base64），返回新路径 */
export async function importBytes(bytes: Uint8Array, ext: string): Promise<string> {
  if (!IS_TAURI) return `C:\\demo\\wall\\demo-${Date.now()}.${ext}`;
  const core = await import('@tauri-apps/api/core');
  return core.invoke<string>('wall_import', bytes, { headers: { 'x-ext': ext } });
}

/** 选好的本地文件 → 复制进去。返回 [种类, 路径] */
export async function importWallFile(f: File): Promise<['image' | 'video', string]> {
  const ext = extOf(f.name) || (f.type.split('/')[1] || '');
  if (['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
    if (f.size > IMG_MAX) throw new Error('图片太大了（超过 40MB），换一张小一点的');
    if (ext === 'webp') return ['image', await importBytes(await toPng(f), 'png')];
    return ['image', await importBytes(new Uint8Array(await f.arrayBuffer()), ext === 'jpeg' ? 'jpg' : ext)];
  }
  if (['mp4', 'webm'].includes(ext)) {
    if (f.size > VID_MAX) throw new Error('视频太大了（超过 300MB）。建议剪成 1 分钟以内的循环片段');
    return ['video', await importBytes(new Uint8Array(await f.arrayBuffer()), ext)];
  }
  throw new Error(`不支持 .${ext || '?'} 文件：图片用 jpg/png/webp，视频用 mp4/webm`);
}

/** 读回 wall/ 里的文件做成 blob 地址（预览、视频窗口用；同一路径只读一次） */
const blobs = new Map<string, string>();
export async function wallBlobUrl(path: string, mime: string): Promise<string> {
  if (!path) return '';
  const hit = blobs.get(path);
  if (hit) return hit;
  if (!IS_TAURI) return '';
  const buf = await invoke<ArrayBuffer>('wall_read', { path });
  const url = URL.createObjectURL(new Blob([buf], { type: mime }));
  // 别攒太多（视频可能几十 MB）
  if (blobs.size >= 4) {
    const [k, v] = blobs.entries().next().value as [string, string];
    URL.revokeObjectURL(v);
    blobs.delete(k);
  }
  blobs.set(path, url);
  return url;
}
export const mimeOf = (path: string) => {
  const e = extOf(path);
  return e === 'webm' ? 'video/webm' : e === 'mp4' ? 'video/mp4' : e === 'png' ? 'image/png' : e === 'bmp' ? 'image/bmp' : 'image/jpeg';
};

/**
 * 按现在的设置生效：image → 关视频、设图片；video → 开视频窗口；off → 关视频、换回原壁纸。
 * 返回一句给人看的话；出错抛 Error（话已经是大白话）。
 */
export async function applyWall(): Promise<string> {
  const c = wallCfg();
  if (!IS_TAURI) return c.mode === 'off' ? '已关闭（预览）' : '已设好（预览）';
  if (c.mode === 'image') {
    if (!c.image) throw new Error('先选一张图片');
    await invoke('wall_video_stop').catch(() => {});
    await invoke<string>('wall_set_image', { path: c.image, fit: c.fit });
    return '图片壁纸设好了';
  }
  if (c.mode === 'video') {
    if (!c.video) throw new Error('先选一段视频');
    const st = await invoke<WallStat[]>('wall_video_start', { layout: c.layout });
    return `视频壁纸开始播放（${st.length} 块屏）`;
  }
  const back = await invoke<string>('wall_restore');
  return back ? '已关闭，换回原来的壁纸' : '已关闭';
}

/** 「恢复原壁纸」：视频关掉、换回原图、模式记成关闭 */
export async function restoreWall(): Promise<string> {
  await setWall({ mode: 'off' });
  if (!IS_TAURI) return '已恢复（预览）';
  const back = await invoke<string>('wall_restore');
  return back ? `换回原来的壁纸了` : '没有记下的原壁纸（还没用乐乐设过图片），视频已关';
}

/** 右键菜单的快捷开关：开着就关；关着就按上次用的那种再打开 */
export async function toggleWall(): Promise<string> {
  const c = wallCfg();
  if (c.mode !== 'off') {
    await setWall({ mode: 'off', last: c.mode });
    return applyWall();
  }
  const want = c.last === 'video' && WALL_VIDEO_OK && c.video ? 'video' : c.image ? 'image' : c.video && WALL_VIDEO_OK ? 'video' : null;
  if (!want) throw new Error('还没选壁纸：设置 → 通用与数据 → 桌面壁纸 里选一张图或一段视频');
  await setWall({ mode: want, last: want });
  return applyWall();
}

/** 桌宠启动时：上次开着视频壁纸就接着放（图片壁纸系统自己记着，不用管） */
export async function initWallOnBoot() {
  if (!IS_TAURI || !WALL_VIDEO_OK) return;
  const c = wallCfg();
  if (c.mode !== 'video' || !c.video) return;
  try { await invoke('wall_video_start', { layout: c.layout }); } catch (e) { console.warn('视频壁纸没开起来', e); }
}
