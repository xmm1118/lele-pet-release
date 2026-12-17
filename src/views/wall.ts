/**
 * 视频壁纸窗口（index.html?w=wall&i=N，她 2026-12-15）。Rust 那边（src-tauri/src/wall.rs）建好后挂到桌面图标后面，这页只管播放：
 * 视频从数据目录读成 blob 循环播放（默认静音）；每 2 秒看一次要不要暂停：前台全屏程序、番茄专注中、电池省电模式（各自有开关）。
 * 换了视频 / 填充方式 / 静音，设置里一改这里就跟着变（store-changed）。
 */
import { getStore, subscribe } from '../store';
import { invoke, IS_TAURI } from '../platform';
import { OBJ_FIT, mimeOf, wallBlobUrl, wallCfg, type WallEnv } from '../wall';

let video: HTMLVideoElement;
let src = '';
let reasons: string[] = [];
let lastErr = '';
let env: WallEnv = { fullscreen: false, saver: false, on_battery: false };

export async function mountWall(el: HTMLElement) {
  document.documentElement.style.background = '#000';
  document.body.style.background = '#000';
  document.body.style.margin = '0';
  document.body.style.overflow = 'hidden';
  el.innerHTML = '<video id="wallVideo" autoplay loop muted playsinline disablepictureinpicture style="position:fixed;inset:0;width:100vw;height:100vh;background:#000;display:block"></video>';
  video = el.querySelector('#wallVideo') as HTMLVideoElement;
  video.addEventListener('error', () => { lastErr = `播放出错（${video.error?.code ?? '?'}）`; });
  subscribe(() => void apply());
  await apply();
  setInterval(() => void tick(), 2000);
  void tick();
  // 自检用：smoke 的 WALLPAPER CHECK 读这里
  (window as unknown as { __wall: unknown }).__wall = {
    state: () => ({
      src: !!src,
      ready: video.readyState,
      vw: video.videoWidth,
      vh: video.videoHeight,
      paused: video.paused,
      t: Math.round(video.currentTime * 100) / 100,
      reasons,
      err: lastErr,
      iw: innerWidth,
      ih: innerHeight,
    }),
  };
}

async function apply() {
  const c = wallCfg();
  video.style.objectFit = OBJ_FIT[c.vfit] || 'cover';
  video.muted = c.muted;
  if (!c.video || c.video === src) return void decide();
  src = c.video;
  try {
    const url = await wallBlobUrl(c.video, mimeOf(c.video));
    if (src !== c.video) return; // 读的时候又换了
    video.src = url;
    lastErr = url ? '' : '没读到视频';
  } catch (e) {
    lastErr = String((e as Error)?.message || e);
  }
  decide();
}

async function tick() {
  if (IS_TAURI) {
    try { env = await invoke<WallEnv>('wall_env'); } catch { /* 读不到就当没事 */ }
  }
  decide();
}

function decide() {
  const c = wallCfg();
  const r: string[] = [];
  if (c.pauseFull && env.fullscreen) r.push('全屏程序');
  if (c.pausePomo && getStore().pomo.phase === 'focus') r.push('番茄专注');
  if (c.pauseSaver && env.saver) r.push('省电模式');
  reasons = r;
  if (r.length) {
    if (!video.paused) video.pause();
    return;
  }
  if (video.paused && video.src) {
    video.play().catch(() => {
      // 有声自动播放被拦：退回静音再放
      if (!video.muted) { video.muted = true; void video.play().catch(() => {}); }
    });
  }
}
