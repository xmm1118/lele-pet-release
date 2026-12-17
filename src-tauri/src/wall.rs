//! 桌面壁纸（她 2026-12-15：把桌面换成图片或一段短视频）。
//!
//! 图片：选的文件先复制进 数据目录/wall/，再用系统接口设成壁纸。
//!   Windows：SystemParametersInfoW(SPI_SETDESKWALLPAPER)，填充方式写 HKCU\Control Panel\Desktop 的 WallpaperStyle/TileWallpaper；
//!   Mac（礼物版）：osascript 让「系统事件」给每个桌面设图片（Mac 只做图片，不做视频）。
//!   第一次设之前把原来的壁纸（路径 + 填充方式；Windows 再备份一份 TranscodedWallpaper）记到 wall/original.json，「恢复原壁纸」用它。
//! 视频（只 Windows）：每块屏开一个无边框窗口（index.html?w=wall&i=N）播放，挂到桌面图标后面。
//!   做法照 Lively Wallpaper（src/Lively/Lively/Core/WinDesktopCore.cs，SetupDesktopLayer / TryAttachToDesktop / EnsureWorkerWZOrder）：
//!   FindWindow(Progman) → SendMessageTimeout(0x052C, 0xD, 0x1) 让它生成 WorkerW →
//!   · 旧结构：EnumWindows 找带 SHELLDLL_DefView 的顶层窗口，取它后面那个 WorkerW，SetParent 到它；
//!   · 新版 Win11 24H2（Progman 带 WS_EX_NOREDIRECTIONBITMAP，「raised desktop」）：WorkerW 和 DefView 都是 Progman 的子窗口。
//!     这时把我们的窗口改成 WS_CHILD + WS_EX_LAYERED(alpha 255)，SetParent 到 Progman，Z 序插在 DefView 下面，
//!     再确认 WorkerW 还是 Progman 最后一个子窗口（不是就压到最底）；
//!   · 没有 NOREDIRECTIONBITMAP、但 WorkerW 只在 Progman 里面（26002 之后的预览版）：SetParent 到 Progman 里那个 WorkerW。
//!   全屏程序 / 番茄专注 / 电池省电时由页面自己暂停（wall_env 告诉它全屏和省电）。
//!   关掉或退出：窗口销毁，再把当前壁纸重新设一次刷新桌面（不然旧结构的 WorkerW 上会留着最后一帧）。
//!   有个看门的线程：资源管理器重启（窗口跟着旧 Progman 没了）或者屏幕插拔，就重新建一次。

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

/// 视频壁纸开着（看门线程据此决定要不要重建）
static VIDEO_ON: AtomicBool = AtomicBool::new(false);
/// 每次开/关加一：看门线程看到变了就不再按旧的那次重建
static VIDEO_GEN: AtomicU64 = AtomicU64::new(0);
/// 现在的视频窗口：(label, hwnd, 所在屏的物理矩形 x,y,w,h)
static WINS: Mutex<Vec<(String, isize, (i32, i32, i32, i32))>> = Mutex::new(Vec::new());
/// 上次开视频用的排布（primary / each / span）
static LAYOUT: Mutex<String> = Mutex::new(String::new());
/// 开/关视频排队，别两次同时建窗
static START_LOCK: Mutex<()> = Mutex::new(());

const IMAGE_EXT: [&str; 4] = ["jpg", "jpeg", "png", "bmp"];
const VIDEO_EXT: [&str; 2] = ["mp4", "webm"];

fn wall_dir(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("lele-pet"))
        .join("wall");
    let _ = fs::create_dir_all(&dir);
    dir
}

/// 只认 wall/ 目录里我们自己复制进去的文件（防止页面拿这个命令读别的文件）
fn inside_wall(app: &AppHandle, p: &str) -> Result<PathBuf, String> {
    let dir = fs::canonicalize(wall_dir(app)).map_err(|e| e.to_string())?;
    let f = fs::canonicalize(p).map_err(|_| "文件不见了，请重新选一次".to_string())?;
    if !f.starts_with(&dir) {
        return Err("只能用在设置里选进来的文件".into());
    }
    Ok(f)
}

/// 去掉 Windows canonicalize 加的 \\?\ 前缀（系统设壁纸不认）
fn plain(p: &Path) -> String {
    let s = p.to_string_lossy().to_string();
    match s.strip_prefix(r"\\?\") {
        Some(r) if !r.starts_with("UNC\\") => r.to_string(),
        _ => s,
    }
}

fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/* ───────── 原来的壁纸 ───────── */

#[derive(Serialize, Deserialize, Clone, Default)]
struct Original {
    path: String,
    #[serde(default)]
    style: Option<String>,
    #[serde(default)]
    tile: Option<String>,
    /// Windows：TranscodedWallpaper 的备份（原图被删/挪走/本来就是它时用）
    #[serde(default)]
    copy: Option<String>,
}

fn original_file(app: &AppHandle) -> PathBuf {
    wall_dir(app).join("original.json")
}

fn read_original(app: &AppHandle) -> Option<Original> {
    let s = fs::read_to_string(original_file(app)).ok()?;
    serde_json::from_str(&s).ok()
}

/// 第一次设之前记住原壁纸（已经记过就不动；现在的壁纸已经是我们设的也不记）
fn remember_original(app: &AppHandle) {
    if read_original(app).is_some() {
        return;
    }
    let cur = os::current();
    let dir = wall_dir(app);
    if !cur.is_empty() {
        if let (Ok(a), Ok(b)) = (fs::canonicalize(&cur), fs::canonicalize(&dir)) {
            if a.starts_with(&b) {
                return;
            }
        }
    }
    let mut o = Original { path: cur, ..Default::default() };
    #[cfg(windows)]
    {
        o.style = os::reg_get("WallpaperStyle");
        o.tile = os::reg_get("TileWallpaper");
        if let Ok(ad) = std::env::var("APPDATA") {
            let tw = PathBuf::from(ad).join("Microsoft").join("Windows").join("Themes").join("TranscodedWallpaper");
            let dst = dir.join("original-copy.jpg");
            if tw.is_file() && fs::copy(&tw, &dst).is_ok() {
                o.copy = Some(plain(&dst));
            }
        }
    }
    if let Ok(s) = serde_json::to_string_pretty(&o) {
        let _ = fs::write(original_file(app), s);
    }
}

/* ───────── 命令 ───────── */

#[derive(Serialize)]
pub struct WallInfo {
    os: String,
    /// 系统现在的壁纸路径（纯色时是空的）
    current: String,
    /// 记下的原壁纸（没记过 = None）
    original: Option<String>,
    video_on: bool,
    layout: String,
}

#[tauri::command]
pub async fn wall_info(app: AppHandle) -> WallInfo {
    WallInfo {
        os: std::env::consts::OS.to_string(),
        current: os::current(),
        original: read_original(&app).map(|o| o.path),
        video_on: VIDEO_ON.load(Ordering::Relaxed),
        layout: LAYOUT.lock().map(|l| l.clone()).unwrap_or_default(),
    }
}

/// 把页面选的文件（原始字节，请求头 x-ext 是扩展名）复制进 wall/，返回新路径。
/// 同一类只留最近 3 个（正在当壁纸的图 Windows 有时还会回头读原文件，所以不马上删上一张）
#[tauri::command]
pub async fn wall_import(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("没收到文件内容".into());
    };
    let ext = request
        .headers()
        .get("x-ext")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .trim_start_matches('.')
        .to_ascii_lowercase();
    let kind = if IMAGE_EXT.contains(&ext.as_str()) {
        "image"
    } else if VIDEO_EXT.contains(&ext.as_str()) {
        "video"
    } else {
        return Err(format!("不支持 .{} 文件（图片用 jpg/png/webp，视频用 mp4/webm）", ext));
    };
    if data.is_empty() {
        return Err("文件是空的".into());
    }
    let dir = wall_dir(&app);
    let dst = dir.join(format!("{}-{}.{}", kind, now_ms(), ext));
    fs::write(&dst, data).map_err(|e| format!("复制文件失败：{}", e))?;
    // 清旧的：同类按文件名（带时间）排序，留最新 3 个
    if let Ok(rd) = fs::read_dir(&dir) {
        let mut olds: Vec<PathBuf> = rd
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.file_name().and_then(|n| n.to_str()).map(|n| n.starts_with(&format!("{}-", kind))).unwrap_or(false))
            .collect();
        olds.sort();
        if olds.len() > 3 {
            for p in &olds[..olds.len() - 3] {
                let _ = fs::remove_file(p);
            }
        }
    }
    Ok(plain(&dst))
}

/// 读回 wall/ 里的文件（预览、视频窗口播放用；返回原始字节，页面拿到 ArrayBuffer 做 blob）
#[tauri::command]
pub async fn wall_read(app: AppHandle, path: String) -> Result<tauri::ipc::Response, String> {
    let f = inside_wall(&app, &path)?;
    let data = fs::read(&f).map_err(|e| format!("读文件失败：{}", e))?;
    Ok(tauri::ipc::Response::new(data))
}

/// 设图片壁纸。fit：fill 填充 / fit 适应 / stretch 拉伸 / center 居中（Mac 忽略）。返回系统读回来的壁纸路径
#[tauri::command]
pub async fn wall_set_image(app: AppHandle, path: String, fit: String) -> Result<String, String> {
    let f = inside_wall(&app, &path)?;
    remember_original(&app);
    let p = plain(&f);
    #[cfg(windows)]
    {
        let (style, tile) = match fit.as_str() {
            "fit" => ("6", "0"),
            "stretch" => ("2", "0"),
            "center" => ("0", "0"),
            _ => ("10", "0"),
        };
        os::reg_set("WallpaperStyle", style);
        os::reg_set("TileWallpaper", tile);
    }
    #[cfg(not(windows))]
    let _ = &fit;
    os::set(&p)?;
    Ok(os::current())
}

/// 恢复原壁纸（视频也一起关掉）。返回恢复成了什么
#[tauri::command]
pub async fn wall_restore(app: AppHandle) -> Result<String, String> {
    stop_impl(&app, true);
    let Some(o) = read_original(&app) else {
        return Ok(String::new());
    };
    #[cfg(windows)]
    {
        if let Some(s) = &o.style {
            os::reg_set("WallpaperStyle", s);
        }
        if let Some(t) = &o.tile {
            os::reg_set("TileWallpaper", t);
        }
    }
    let usable = !o.path.is_empty() && Path::new(&o.path).is_file() && !o.path.contains("TranscodedWallpaper");
    let target = if o.path.is_empty() {
        String::new() // 原来是纯色：设空 = 去掉图片
    } else if usable {
        o.path.clone()
    } else {
        o.copy.clone().filter(|c| Path::new(c).is_file()).unwrap_or_else(|| o.path.clone())
    };
    os::set(&target)?;
    let _ = fs::remove_file(original_file(&app));
    Ok(target)
}

#[derive(Serialize, Clone)]
pub struct WallStat {
    label: String,
    hwnd: i64,
    /// 真正的父窗口（GetAncestor GA_PARENT）；0 = 没挂上
    parent: i64,
    parent_class: String,
    /// 新版桌面结构（挂在 Progman 下、DefView 下面）
    raised: bool,
    /// 紧挨在我们上面的兄弟窗口的类名（新版应是 SHELLDLL_DefView：图标在我们上面）
    above: String,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}

/// 开视频壁纸。layout：primary 只主屏 / each 每块屏一个（同一个视频）/ span 一个窗口铺满所有屏
#[tauri::command]
pub async fn wall_video_start(app: AppHandle, layout: String) -> Result<Vec<WallStat>, String> {
    if !cfg!(windows) {
        return Err("视频壁纸只支持 Windows".into());
    }
    let r = start_impl(&app, &layout);
    if r.is_ok() {
        spawn_watch(app.clone());
    }
    r
}

#[tauri::command]
pub async fn wall_video_stop(app: AppHandle) {
    stop_impl(&app, true);
}

#[tauri::command]
pub fn wall_video_status() -> Vec<WallStat> {
    stats()
}

/// 视频页每 2 秒问一次：要不要暂停
#[derive(Serialize)]
pub struct WallEnv {
    /// 前台是别的程序的全屏窗口（或演示模式）
    fullscreen: bool,
    /// Windows 省电模式开着
    saver: bool,
    on_battery: bool,
}

#[tauri::command]
pub fn wall_env() -> WallEnv {
    #[cfg(windows)]
    {
        let (saver, on_battery) = os::power();
        return WallEnv { fullscreen: crate::winhooks::foreground_fullscreen().is_some(), saver, on_battery };
    }
    #[allow(unreachable_code)]
    WallEnv { fullscreen: false, saver: false, on_battery: false }
}

/// 退出程序时（RunEvent::Exit，主线程）：藏掉视频窗口、刷新一次桌面
pub fn on_exit(_app: &AppHandle) {
    if !VIDEO_ON.swap(false, Ordering::Relaxed) {
        return;
    }
    VIDEO_GEN.fetch_add(1, Ordering::Relaxed);
    let wins: Vec<(String, isize, (i32, i32, i32, i32))> = WINS.lock().map(|mut w| std::mem::take(&mut *w)).unwrap_or_default();
    #[cfg(windows)]
    {
        for (_, h, _) in &wins {
            os::hide(*h);
        }
        os::refresh();
    }
    let _ = wins;
}

/* ───────── 视频窗口 ───────── */

fn rects_for(app: &AppHandle, layout: &str) -> Result<Vec<(i32, i32, i32, i32)>, String> {
    let mons = app.available_monitors().map_err(|e| e.to_string())?;
    if mons.is_empty() {
        return Err("没找到屏幕".into());
    }
    let r = |m: &tauri::Monitor| (m.position().x, m.position().y, m.size().width as i32, m.size().height as i32);
    Ok(match layout {
        "each" => mons.iter().map(r).collect(),
        "span" => {
            let (mut l, mut t, mut rr, mut b) = (i32::MAX, i32::MAX, i32::MIN, i32::MIN);
            for m in &mons {
                let (x, y, w, h) = r(m);
                l = l.min(x);
                t = t.min(y);
                rr = rr.max(x + w);
                b = b.max(y + h);
            }
            vec![(l, t, rr - l, b - t)]
        }
        _ => {
            let p = app.primary_monitor().ok().flatten();
            match p {
                Some(m) => vec![r(&m)],
                None => vec![r(&mons[0])],
            }
        }
    })
}

/// 屏幕排布的指纹（插拔/改分辨率后变了就重建）
fn mon_sig(app: &AppHandle) -> String {
    app.available_monitors()
        .map(|v| v.iter().map(|m| format!("{},{},{},{}", m.position().x, m.position().y, m.size().width, m.size().height)).collect::<Vec<_>>().join(";"))
        .unwrap_or_default()
}

fn start_impl(app: &AppHandle, layout: &str) -> Result<Vec<WallStat>, String> {
    let _g = START_LOCK.lock().map_err(|_| "忙".to_string())?;
    close_windows(app);
    let layout = match layout {
        "each" | "span" => layout,
        _ => "primary",
    };
    if let Ok(mut l) = LAYOUT.lock() {
        *l = layout.to_string();
    }
    let rects = rects_for(app, layout)?;
    let mut made: Vec<(String, isize, (i32, i32, i32, i32))> = Vec::new();
    let mut err: Option<String> = None;
    for (i, rc) in rects.iter().enumerate() {
        let label = format!("wall-{}", i);
        let url = format!("index.html?w=wall&i={}", i);
        let built = crate::with_args(WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into())))
            .title("乐乐 · 桌面壁纸")
            .inner_size(320.0, 200.0)
            .decorations(false)
            .resizable(false)
            .skip_taskbar(true)
            .shadow(false)
            .visible(false)
            .focused(false)
            .maximizable(false)
            .minimizable(false)
            .disable_drag_drop_handler()
            .background_color(tauri::window::Color(0, 0, 0, 255))
            .build();
        let w = match built {
            Ok(w) => w,
            Err(e) => {
                err = Some(format!("建视频窗口失败：{}", e));
                break;
            }
        };
        #[cfg(windows)]
        {
            let raw = match w.hwnd() {
                Ok(h) => h.0 as isize,
                Err(e) => {
                    let _ = w.destroy();
                    err = Some(format!("拿不到窗口句柄：{}", e));
                    break;
                }
            };
            // 挂桌面放到主线程做（窗口是主线程建的）；我们在异步命令/看门线程里，等它做完
            let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
            let rc2 = *rc;
            let posted = app.run_on_main_thread(move || {
                let _ = tx.send(os::attach(raw, rc2.0, rc2.1, rc2.2, rc2.3));
            });
            let res = match posted {
                Ok(()) => rx.recv_timeout(Duration::from_secs(6)).unwrap_or_else(|_| Err("挂到桌面超时".into())),
                Err(e) => Err(e.to_string()),
            };
            if let Err(e) = res {
                let _ = w.destroy();
                err = Some(e);
                break;
            }
            made.push((label, raw, *rc));
        }
        #[cfg(not(windows))]
        {
            let _ = w.destroy();
            err = Some("视频壁纸只支持 Windows".into());
            break;
        }
    }
    if let Some(e) = err {
        if let Ok(mut g) = WINS.lock() {
            *g = made;
        }
        close_windows(app);
        VIDEO_ON.store(false, Ordering::Relaxed);
        return Err(e);
    }
    if let Ok(mut g) = WINS.lock() {
        *g = made;
    }
    VIDEO_ON.store(true, Ordering::Relaxed);
    VIDEO_GEN.fetch_add(1, Ordering::Relaxed);
    Ok(stats())
}

/// 销毁现有的视频窗口（不刷新桌面）
fn close_windows(app: &AppHandle) {
    let wins: Vec<(String, isize, (i32, i32, i32, i32))> = WINS.lock().map(|mut w| std::mem::take(&mut *w)).unwrap_or_default();
    for (label, _, _) in &wins {
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.destroy();
        }
    }
    // 万一有漏记的（上次异常退出前建的）
    for (label, w) in app.webview_windows() {
        if label.starts_with("wall-") {
            let _ = w.destroy();
        }
    }
}

fn stop_impl(app: &AppHandle, refresh: bool) {
    let was = VIDEO_ON.swap(false, Ordering::Relaxed);
    VIDEO_GEN.fetch_add(1, Ordering::Relaxed);
    {
        let _g = START_LOCK.lock();
        close_windows(app);
    }
    if was && refresh {
        // 等窗口真没了再刷新桌面（旧结构的 WorkerW 上会留最后一帧）
        thread::sleep(Duration::from_millis(300));
        #[cfg(windows)]
        os::refresh();
    }
}

fn stats() -> Vec<WallStat> {
    let wins = WINS.lock().map(|w| w.clone()).unwrap_or_default();
    wins.into_iter()
        .map(|(label, h, (x, y, w, hh))| {
            #[cfg(windows)]
            let (parent, parent_class, raised, above) = os::describe(h);
            #[cfg(not(windows))]
            let (parent, parent_class, raised, above) = (0i64, String::new(), false, String::new());
            WallStat { label, hwnd: h as i64, parent, parent_class, raised, above, x, y, w, h: hh }
        })
        .collect()
}

/// 看门：视频开着时每 3 秒看一次窗口还在不在、还挂在桌面上没、屏幕变没变；不对就重建（10 秒内最多一次）
fn spawn_watch(app: AppHandle) {
    let gen0 = VIDEO_GEN.load(Ordering::Relaxed);
    thread::spawn(move || {
        let mut sig = mon_sig(&app);
        let mut gen = gen0;
        let mut last_fix = std::time::Instant::now();
        loop {
            thread::sleep(Duration::from_secs(3));
            if !VIDEO_ON.load(Ordering::Relaxed) || VIDEO_GEN.load(Ordering::Relaxed) != gen {
                return; // 关了，或者别处重开了（那边有自己的看门线程）
            }
            let wins = WINS.lock().map(|w| w.clone()).unwrap_or_default();
            let mut bad = wins.is_empty();
            for (label, h, _) in &wins {
                if app.get_webview_window(label).is_none() {
                    bad = true;
                }
                #[cfg(windows)]
                {
                    if !os::attached(*h) {
                        bad = true;
                    }
                }
                #[cfg(not(windows))]
                let _ = h;
            }
            let s = mon_sig(&app);
            if s != sig {
                bad = true;
            }
            if !bad || last_fix.elapsed() < Duration::from_secs(10) {
                continue;
            }
            last_fix = std::time::Instant::now();
            sig = s;
            let layout = LAYOUT.lock().map(|l| l.clone()).unwrap_or_default();
            if start_impl(&app, &layout).is_err() {
                // 这次没成，下一轮（10 秒后）再试；start_impl 失败会把 VIDEO_ON 关掉，这里再打开让看门继续（期间没人关过才开）
                if VIDEO_GEN.load(Ordering::Relaxed) == gen {
                    VIDEO_ON.store(true, Ordering::Relaxed);
                }
                continue;
            }
            gen = VIDEO_GEN.load(Ordering::Relaxed);
        }
    });
}

/* ───────── 各平台 ───────── */

#[cfg(windows)]
mod os {
    use core::ffi::c_void;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, POINT};
    use windows_sys::Win32::Graphics::Gdi::ScreenToClient;
    use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SZ,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, FindWindowExW, FindWindowW, GetAncestor, GetClassNameW, GetWindow, GetWindowLongPtrW, IsWindow, SendMessageTimeoutW,
        SetLayeredWindowAttributes, SetParent, SetWindowLongPtrW, SetWindowPos, ShowWindow, SystemParametersInfoW, GA_PARENT, GWL_EXSTYLE,
        GWL_STYLE, GW_CHILD, GW_HWNDLAST, GW_HWNDPREV, HWND_BOTTOM, LWA_ALPHA, SMTO_NORMAL, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE,
        SPI_GETDESKWALLPAPER, SPI_SETDESKWALLPAPER, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE, SW_SHOWNOACTIVATE,
        WS_CAPTION, WS_CHILD, WS_EX_LAYERED, WS_EX_NOREDIRECTIONBITMAP, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
    };

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn class_of(h: HWND) -> String {
        if h.is_null() {
            return String::new();
        }
        let mut buf = [0u16; 128];
        let n = unsafe { GetClassNameW(h, buf.as_mut_ptr(), buf.len() as i32) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    /// 系统现在的壁纸路径
    pub fn current() -> String {
        let mut buf = [0u16; 1024];
        let ok = unsafe { SystemParametersInfoW(SPI_GETDESKWALLPAPER, buf.len() as u32, buf.as_mut_ptr() as *mut c_void, 0) };
        if ok == 0 {
            return String::new();
        }
        let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..n])
    }

    /// 设壁纸（写进用户配置并通知各程序）；空字符串 = 去掉图片（纯色）
    pub fn set(path: &str) -> Result<(), String> {
        let mut w = wide(path);
        let ok = unsafe { SystemParametersInfoW(SPI_SETDESKWALLPAPER, 0, w.as_mut_ptr() as *mut c_void, SPIF_UPDATEINIFILE | SPIF_SENDCHANGE) };
        if ok == 0 {
            return Err(format!("系统没接受这张壁纸（{}）", std::io::Error::last_os_error()));
        }
        Ok(())
    }

    /// 把现在的壁纸原样再设一次 = 让桌面重画（视频窗口撤掉后清掉残留的最后一帧）
    pub fn refresh() {
        let mut w = wide(&current());
        unsafe {
            SystemParametersInfoW(SPI_SETDESKWALLPAPER, 0, w.as_mut_ptr() as *mut c_void, SPIF_UPDATEINIFILE);
        }
    }

    const DESK_KEY: &str = "Control Panel\\Desktop";

    pub fn reg_get(name: &str) -> Option<String> {
        unsafe {
            let sub = wide(DESK_KEY);
            let mut hk: HKEY = null_mut();
            if RegOpenKeyExW(HKEY_CURRENT_USER, sub.as_ptr(), 0, KEY_QUERY_VALUE, &mut hk) != 0 {
                return None;
            }
            let nm = wide(name);
            let mut buf = [0u16; 256];
            let mut cb: u32 = (buf.len() * 2) as u32;
            let mut ty: u32 = 0;
            let r = RegQueryValueExW(hk, nm.as_ptr(), null(), &mut ty, buf.as_mut_ptr() as *mut u8, &mut cb);
            RegCloseKey(hk);
            if r != 0 || ty != REG_SZ {
                return None;
            }
            let n = ((cb as usize) / 2).min(buf.len());
            Some(String::from_utf16_lossy(&buf[..n]).trim_end_matches('\0').to_string())
        }
    }

    pub fn reg_set(name: &str, val: &str) -> bool {
        unsafe {
            let sub = wide(DESK_KEY);
            let mut hk: HKEY = null_mut();
            if RegOpenKeyExW(HKEY_CURRENT_USER, sub.as_ptr(), 0, KEY_SET_VALUE, &mut hk) != 0 {
                return false;
            }
            let nm = wide(name);
            let v = wide(val);
            let r = RegSetValueExW(hk, nm.as_ptr(), 0, REG_SZ, v.as_ptr() as *const u8, (v.len() * 2) as u32);
            RegCloseKey(hk);
            r == 0
        }
    }

    /// (省电模式开着, 在用电池)
    pub fn power() -> (bool, bool) {
        unsafe {
            let mut s: SYSTEM_POWER_STATUS = std::mem::zeroed();
            if GetSystemPowerStatus(&mut s) == 0 {
                return (false, false);
            }
            (s.SystemStatusFlag == 1, s.ACLineStatus == 0)
        }
    }

    pub fn hide(h: isize) {
        unsafe {
            if IsWindow(h as HWND) != 0 {
                ShowWindow(h as HWND, SW_HIDE);
            }
        }
    }

    struct Layer {
        progman: HWND,
        defview: HWND,
        workerw: HWND,
        /// Progman 带 WS_EX_NOREDIRECTIONBITMAP：Win11 24H2 起的「raised desktop」
        raised: bool,
    }

    /// EnumWindows 回调：找到带 SHELLDLL_DefView 的顶层窗口，记下 DefView 和它后面那个 WorkerW
    unsafe extern "system" fn enum_cb(top: HWND, lp: LPARAM) -> BOOL {
        let out = &mut *(lp as *mut (isize, isize));
        let dv = wide("SHELLDLL_DefView");
        let p = FindWindowExW(top, null_mut(), dv.as_ptr(), null());
        if !p.is_null() {
            let ww = wide("WorkerW");
            let w = FindWindowExW(null_mut(), top, ww.as_ptr(), null());
            out.0 = p as isize;
            out.1 = w as isize;
        }
        1
    }

    fn layer() -> Option<Layer> {
        unsafe {
            let pm = wide("Progman");
            let progman = FindWindowW(pm.as_ptr(), null());
            if progman.is_null() {
                return None;
            }
            let ex = GetWindowLongPtrW(progman, GWL_EXSTYLE) as u32;
            let raised = ex & WS_EX_NOREDIRECTIONBITMAP != 0;
            // 让 Progman 在图标后面生成 WorkerW（已经有了就什么都不做）
            let mut res: usize = 0;
            SendMessageTimeoutW(progman, 0x052C, 0xD, 0x1, SMTO_NORMAL, 1000, &mut res);
            let mut found: (isize, isize) = (0, 0);
            EnumWindows(Some(enum_cb), &mut found as *mut (isize, isize) as LPARAM);
            let ww = wide("WorkerW");
            let dv = wide("SHELLDLL_DefView");
            let mut defview = found.0 as HWND;
            let mut workerw = found.1 as HWND;
            let inner = FindWindowExW(progman, null_mut(), ww.as_ptr(), null());
            // 新结构：WorkerW 在 Progman 里面（24H2 raised；或者 26002 之后的预览版，顶层那个找不到时退到这里）
            if raised || (workerw.is_null() && !inner.is_null()) {
                workerw = inner;
            }
            if defview.is_null() {
                defview = FindWindowExW(progman, null_mut(), dv.as_ptr(), null());
            }
            Some(Layer { progman, defview, workerw, raised })
        }
    }

    /// 新结构下 WorkerW（系统画壁纸的那层）必须是 Progman 的最后一个子窗口（最底下），不是就压下去
    unsafe fn ensure_workerw_bottom(l: &Layer) {
        if l.workerw.is_null() {
            return;
        }
        let first = GetWindow(l.progman, GW_CHILD);
        let last = if first.is_null() { null_mut() } else { GetWindow(first, GW_HWNDLAST) };
        if last != l.workerw {
            SetWindowPos(l.workerw, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
    }

    /// 把窗口挂到桌面图标后面，铺满屏幕矩形 (x,y,w,h)（物理像素、屏幕坐标）。在主线程调
    pub fn attach(h: isize, x: i32, y: i32, w: i32, hh: i32) -> Result<(), String> {
        let l = layer().ok_or_else(|| "找不到桌面窗口（Progman），资源管理器可能没在运行".to_string())?;
        unsafe {
            let me = h as HWND;
            // 新结构，或者旧结构里没找到 WorkerW：挂 Progman、插在 DefView 下面
            let under_progman = l.raised || l.workerw.is_null();
            let parent = if under_progman { l.progman } else { l.workerw };
            if under_progman {
                // 先改样式再 SetParent（Lively 注释：先挂再加 WS_EX_LAYERED 有的程序不生效）
                let st = GetWindowLongPtrW(me, GWL_STYLE) as u32;
                let st2 = (st & !(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MAXIMIZEBOX | WS_MINIMIZEBOX)) | WS_CHILD;
                SetWindowLongPtrW(me, GWL_STYLE, st2 as isize);
                let ex = GetWindowLongPtrW(me, GWL_EXSTYLE) as u32;
                SetWindowLongPtrW(me, GWL_EXSTYLE, (ex | WS_EX_LAYERED) as isize);
                SetLayeredWindowAttributes(me, 0, 255, LWA_ALPHA);
            }
            SetParent(me, parent);
            if GetAncestor(me, GA_PARENT) != parent {
                return Err(format!("没挂上桌面（{}）", std::io::Error::last_os_error()));
            }
            // 屏幕坐标 → 父窗口坐标（Progman / WorkerW 一般从虚拟屏左上角开始，多屏时可能是负数）
            let mut pt = POINT { x, y };
            ScreenToClient(parent, &mut pt);
            if under_progman {
                let after = if l.defview.is_null() { HWND_BOTTOM } else { l.defview };
                SetWindowPos(me, after, pt.x, pt.y, w, hh, SWP_NOACTIVATE);
                ensure_workerw_bottom(&l);
            } else {
                SetWindowPos(me, null_mut(), pt.x, pt.y, w, hh, SWP_NOACTIVATE | SWP_NOZORDER);
            }
            ShowWindow(me, SW_SHOWNOACTIVATE);
            Ok(())
        }
    }

    /// 还挂在桌面上（窗口在、父窗口在、父窗口是 Progman/WorkerW）
    pub fn attached(h: isize) -> bool {
        unsafe {
            let me = h as HWND;
            if IsWindow(me) == 0 {
                return false;
            }
            let p = GetAncestor(me, GA_PARENT);
            if p.is_null() || IsWindow(p) == 0 {
                return false;
            }
            matches!(class_of(p).as_str(), "Progman" | "WorkerW")
        }
    }

    /// (父窗口, 父窗口类名, 是不是新结构, 紧挨在上面的兄弟窗口类名)
    pub fn describe(h: isize) -> (i64, String, bool, String) {
        unsafe {
            let me = h as HWND;
            if IsWindow(me) == 0 {
                return (0, String::new(), false, String::new());
            }
            let p = GetAncestor(me, GA_PARENT);
            let pm = wide("Progman");
            let progman = FindWindowW(pm.as_ptr(), null());
            let raised = !progman.is_null() && (GetWindowLongPtrW(progman, GWL_EXSTYLE) as u32) & WS_EX_NOREDIRECTIONBITMAP != 0;
            let prev = GetWindow(me, GW_HWNDPREV);
            (p as i64, class_of(p), raised, class_of(prev))
        }
    }
}

#[cfg(target_os = "macos")]
mod os {
    use std::process::Command;

    fn esc(s: &str) -> String {
        s.replace('\\', "\\\\").replace('"', "\\\"")
    }

    fn osa(script: &str) -> Result<String, String> {
        let out = Command::new("osascript").arg("-e").arg(script).output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            let e = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if e.contains("-1743") || e.contains("not allowed") {
                "Mac 没允许乐乐桌宠控制「系统事件」：系统设置 → 隐私与安全性 → 自动化 里打开".into()
            } else {
                format!("设壁纸失败：{}", e)
            });
        }
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    }

    pub fn current() -> String {
        osa("tell application \"System Events\" to get picture of current desktop").unwrap_or_default()
    }

    pub fn set(path: &str) -> Result<(), String> {
        if path.is_empty() {
            return Ok(()); // Mac 上没有「纯色 = 空路径」这回事，原来没记到就不动
        }
        osa(&format!("tell application \"System Events\" to tell every desktop to set picture to \"{}\"", esc(path))).map(|_| ())
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod os {
    pub fn current() -> String {
        String::new()
    }
    pub fn set(_path: &str) -> Result<(), String> {
        Err("这台电脑不支持设壁纸".into())
    }
}
