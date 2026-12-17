//! 乐乐桌宠 · Rust 端
//! - 透明置顶的桌宠窗口：按「点击遮罩」在透明处穿透鼠标（约 30Hz 轮询光标位置）
//! - 全局光标位置推给前端（眼睛/头跟着鼠标）
//! - 全局按键「次数」统计（只数次数，不读、不存、不发任何按键内容）
//! - 前台全屏 / 演示模式时自动隐藏
//! - 托盘菜单、开机自启、本地 JSON 数据
//!
//! 借用的开源代码（许可见 THIRD_PARTY_NOTICES.md）：
//! - ayangweb/BongoCat v1.1.0（Apache-2.0）：rdev 全局键鼠监听（core/device.rs 的做法，这里只数次数）、
//!   Windows 置顶加固（plugins/window commands/windows.rs 的 SetWindowPos(HWND_TOPMOST) 循环）、
//!   single-instance / autostart 插件接法、关窗改隐藏、依赖版本（Cargo.lock）与 NSIS 配置。
//! - SeakMengs/WindowPet（MIT）：「轮询光标 → 逐像素命中 → 切换 set_ignore_cursor_events」的点击穿透思路，
//!   以及「变成穿透前稍等 50ms」防抖（scenes/manager.ts InputManager）；宠物站在任务栏上方（用工作区高度）。

mod agent;
mod notify;
mod wall;
mod winlist;
mod procs;

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

/// 全局按键次数（只是一个数字）
static KEY_COUNT: AtomicU64 = AtomicU64::new(0);
/// 全局鼠标点击次数（只是一个数字）
static CLICK_COUNT: AtomicU64 = AtomicU64::new(0);
static TYPING_ON: AtomicBool = AtomicBool::new(true);
/// 「手打键盘」姿势打开时才看是哪个键，只用来让角色拍对应位置，不存、不写盘
static KEYMAP_ON: AtomicBool = AtomicBool::new(false);
static PRESSED: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());
static AUTOHIDE_ON: AtomicBool = AtomicBool::new(true);
/// 用户在托盘里手动隐藏了桌宠
static USER_HIDDEN: AtomicBool = AtomicBool::new(false);
/// 因为全屏而自动隐藏中
static AUTO_HIDDEN: AtomicBool = AtomicBool::new(false);

/// 点击遮罩：把桌宠窗口分成 cols×rows 的格子，1 = 这里有角色/气泡（可点），0 = 透明（穿透）
#[derive(Default, Clone, Deserialize)]
pub struct HitMask {
    cols: u32,
    rows: u32,
    bits: Vec<u8>,
    /// 菜单/拖动/按住/带按钮的卡片：已经可点就保持可点，不切回穿透
    #[serde(default)]
    lock: bool,
}

#[derive(Default)]
struct AppState {
    mask: Mutex<HitMask>,
    store_lock: Mutex<()>,
}

#[derive(Serialize, Clone)]
struct CursorPayload {
    x: f64,
    y: f64,
    wx: i32,
    wy: i32,
    ww: u32,
    wh: u32,
    sf: f64,
}

fn data_file(app: &AppHandle) -> PathBuf {
    let dir = app
        .path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("lele-pet"));
    let _ = fs::create_dir_all(&dir);
    dir.join("lele-pet-data.json")
}

/* ───────── 命令 ───────── */

#[tauri::command]
fn store_load(app: AppHandle, state: tauri::State<'_, Arc<AppState>>) -> String {
    let _g = state.store_lock.lock().unwrap();
    fs::read_to_string(data_file(&app)).unwrap_or_else(|_| "{}".into())
}

#[tauri::command]
fn store_save(app: AppHandle, state: tauri::State<'_, Arc<AppState>>, data: String, source: String) -> Result<(), String> {
    {
        let _g = state.store_lock.lock().unwrap();
        let path = data_file(&app);
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, data.as_bytes()).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    }
    let _ = app.emit("store-changed", source);
    Ok(())
}

/// 自动更新：边下边往前端报进度（事件 upd-progress），下完打开安装程序，然后桌宠退出（数据文件不动）
/// 每点一次「立即更新/重试」gen 加一；旧的那次下载看到 gen 变了就自己停（前端判断卡住后可以重试）
static UPD_GEN: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Serialize)]
struct UpdProgress {
    gen: u64,
    got: u64,
    total: u64,
    done: bool,
    err: Option<String>,
}

async fn download_installer(app: &AppHandle, url: &str, gen: u64) -> Result<PathBuf, String> {
    use std::io::Write;
    let mut resp = tauri_plugin_http::reqwest::get(url).await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let total = resp.content_length().unwrap_or(0);
    let dir = std::env::temp_dir();
    let part = dir.join(format!("lele-pet-setup-{}.part", gen));
    let path = dir.join("lele-pet-setup.exe");
    let mut file = fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut got: u64 = 0;
    let mut last = std::time::Instant::now();
    let _ = app.emit("upd-progress", UpdProgress { gen, got: 0, total, done: false, err: None });
    loop {
        let chunk = match resp.chunk().await {
            Ok(Some(c)) => c,
            Ok(None) => break,
            Err(e) => {
                drop(file);
                let _ = fs::remove_file(&part);
                return Err(format!("下载中断：{}", e));
            }
        };
        if UPD_GEN.load(Ordering::SeqCst) != gen {
            drop(file);
            let _ = fs::remove_file(&part);
            return Err("已经重新开始下载".into());
        }
        if let Err(e) = file.write_all(&chunk) {
            drop(file);
            let _ = fs::remove_file(&part);
            return Err(format!("写入临时文件失败：{}", e));
        }
        got += chunk.len() as u64;
        if last.elapsed() >= Duration::from_millis(150) {
            last = std::time::Instant::now();
            let _ = app.emit("upd-progress", UpdProgress { gen, got, total, done: false, err: None });
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    if got < 1_000_000 || (total > 0 && got < total) {
        let _ = fs::remove_file(&part);
        return Err(format!("安装包不完整（{} / {} 字节）", got, total));
    }
    let _ = fs::remove_file(&path);
    fs::rename(&part, &path).map_err(|e| e.to_string())?;
    let _ = app.emit("upd-progress", UpdProgress { gen, got, total: if total > 0 { total } else { got }, done: true, err: None });
    Ok(path)
}

#[tauri::command]
async fn run_installer(app: AppHandle, url: String) -> Result<(), String> {
    let gen = UPD_GEN.fetch_add(1, Ordering::SeqCst) + 1;
    let path = match download_installer(&app, &url, gen).await {
        Ok(p) => p,
        Err(e) => {
            // 被新的一次顶掉的不报错给界面（新的那次正在下）
            if UPD_GEN.load(Ordering::SeqCst) == gen {
                let _ = app.emit("upd-progress", UpdProgress { gen, got: 0, total: 0, done: false, err: Some(e.clone()) });
            }
            return Err(e);
        }
    };
    if let Err(e) = std::process::Command::new(&path).spawn() {
        let msg = format!("打不开安装程序：{}", e);
        let _ = app.emit("upd-progress", UpdProgress { gen, got: 0, total: 0, done: false, err: Some(msg.clone()) });
        return Err(msg);
    }
    // 给前端一点时间显示「下载完成」再退出
    std::thread::sleep(Duration::from_millis(600));
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn data_path(app: AppHandle) -> String {
    data_file(&app).to_string_lossy().to_string()
}

#[tauri::command]
fn set_hit_mask(state: tauri::State<'_, Arc<AppState>>, mask: HitMask) {
    *state.mask.lock().unwrap() = mask;
}

#[tauri::command]
fn set_flags(typing: bool, autohide: bool) {
    TYPING_ON.store(typing, Ordering::Relaxed);
    AUTOHIDE_ON.store(autohide, Ordering::Relaxed);
}

#[tauri::command]
fn set_keymap(on: bool) {
    KEYMAP_ON.store(on, Ordering::Relaxed);
    if !on {
        PRESSED.lock().unwrap().clear();
    }
}

#[tauri::command]
fn key_count() -> u64 {
    KEY_COUNT.load(Ordering::Relaxed)
}

/// 开机自启排查（她 2026-12-04「开机启动还是用不了」）：
/// 现在这个 exe 在哪、这次是不是开机自启拉起来的（带 --autostart）、
/// HKCU\...\Run 里指向 lele-pet 的登记项（路径对不对）、任务管理器「启动应用」里有没有被禁用（StartupApproved\Run）
#[derive(Serialize, Default)]
struct RunEntry {
    name: String,
    data: String,
    /// None = StartupApproved 里没这项（按启用算）；Some(false) = 在任务管理器里被禁用
    approved: Option<bool>,
    /// 登记的路径就是现在这个 exe
    same_exe: bool,
}

#[derive(Serialize, Default)]
struct AutostartDiag {
    exe: String,
    by_autostart: bool,
    os: String,
    entries: Vec<RunEntry>,
    err: String,
}

#[cfg(windows)]
mod runkey {
    use windows_sys::Win32::System::Registry::{RegCloseKey, RegEnumValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_READ};

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// 读一个键下面全部值：(名字, 原始字节, 类型)
    pub fn values(sub: &str) -> Result<Vec<(String, Vec<u8>, u32)>, String> {
        let mut out = Vec::new();
        unsafe {
            let mut hk: HKEY = std::mem::zeroed();
            let k = wide(sub);
            let rc = RegOpenKeyExW(HKEY_CURRENT_USER, k.as_ptr(), 0, KEY_READ, &mut hk);
            if rc != 0 {
                // 2 = 键不存在（StartupApproved\Run 没人写过时就是这样）
                return if rc == 2 { Ok(out) } else { Err(format!("打不开注册表 {sub}（错误 {rc}）")) };
            }
            let mut i: u32 = 0;
            loop {
                let mut name = vec![0u16; 512];
                let mut nlen: u32 = name.len() as u32;
                let mut data = vec![0u8; 4096];
                let mut dlen: u32 = data.len() as u32;
                let mut ty: u32 = 0;
                let rc = RegEnumValueW(hk, i, name.as_mut_ptr(), &mut nlen, std::ptr::null_mut(), &mut ty, data.as_mut_ptr(), &mut dlen);
                if rc != 0 {
                    break; // 259 = 没有更多了；其它错误也停
                }
                let n = String::from_utf16_lossy(&name[..(nlen as usize).min(name.len())]);
                data.truncate((dlen as usize).min(4096));
                out.push((n, data, ty));
                i += 1;
                if i > 500 {
                    break;
                }
            }
            RegCloseKey(hk);
        }
        Ok(out)
    }

    pub fn utf16(b: &[u8]) -> String {
        let u: Vec<u16> = b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        String::from_utf16_lossy(&u).trim_end_matches('\0').to_string()
    }
}

#[tauri::command]
fn autostart_diag() -> AutostartDiag {
    let mut d = AutostartDiag::default();
    d.exe = std::env::current_exe().map(|p| p.to_string_lossy().to_string()).unwrap_or_default();
    d.by_autostart = std::env::args().any(|a| a == "--autostart");
    d.os = std::env::consts::OS.to_string();
    #[cfg(windows)]
    {
        const RUN: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        const APPROVED: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";
        match runkey::values(RUN) {
            Ok(list) => {
                let approved = runkey::values(APPROVED).unwrap_or_default();
                let exe_l = d.exe.to_lowercase();
                for (name, data, _ty) in list {
                    let text = runkey::utf16(&data);
                    let tl = text.to_lowercase();
                    if !(tl.contains("lele-pet") || name.contains("乐乐桌宠") || name.to_lowercase().contains("lele")) {
                        continue;
                    }
                    // StartupApproved 的值：12 字节，第一个字节偶数（02/06）= 启用，奇数（03/07）= 在任务管理器里被禁用
                    let ap = approved.iter().find(|(n, _, _)| n == &name).and_then(|(_, b, _)| b.first().map(|x| x % 2 == 0));
                    let same = !exe_l.is_empty() && tl.contains(&exe_l);
                    d.entries.push(RunEntry { name, data: text, approved: ap, same_exe: same });
                }
            }
            Err(e) => d.err = e,
        }
    }
    d
}

#[tauri::command]
fn pet_show(app: AppHandle, show: bool) {
    set_pet_visible(&app, show);
}

fn set_pet_visible(app: &AppHandle, show: bool) {
    USER_HIDDEN.store(!show, Ordering::Relaxed);
    if let Some(w) = app.get_webview_window("pet") {
        if show {
            if !AUTO_HIDDEN.load(Ordering::Relaxed) {
                let _ = w.show();
            }
        } else {
            let _ = w.hide();
        }
    }
}

#[derive(Deserialize)]
pub struct Rect {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

/// 打开小窗口：chat（对话）、settings（设置）、guide（试玩引导）、timer（计时屏，需给出显示器的物理坐标）
/// 注意：Windows 上在同步命令/菜单回调里建窗口会和 WebView2 互相等死（wry#583），
/// 所以命令一律 async，托盘里也丢到异步线程去开。
#[tauri::command]
async fn open_window(app: AppHandle, kind: String, tab: Option<String>, rect: Option<Rect>) -> Result<(), String> {
    open_window_impl(app, kind, tab, rect)
}

/// 生图结果存到「图片\乐乐桌宠」，返回完整路径
#[tauri::command]
fn save_image(app: AppHandle, b64: String, name: String) -> Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64.trim()).map_err(|e| e.to_string())?;
    let base = app
        .path()
        .picture_dir()
        .or_else(|_| app.path().download_dir())
        .map_err(|e| e.to_string())?;
    let dir = base.join("乐乐桌宠");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let safe: String = name.chars().filter(|c| !"\\/:*?\"<>|".contains(*c)).collect();
    let path = dir.join(if safe.is_empty() { "image.png".to_string() } else { safe });
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

fn spawn_open(app: &AppHandle, kind: &str, tab: Option<String>) {
    let app = app.clone();
    let kind = kind.to_string();
    tauri::async_runtime::spawn(async move {
        let _ = open_window_impl(app, kind, tab, None);
    });
}

/// 所有窗口必须用同一套 WebView2 启动参数（不一致会建窗失败）。
/// 自检时设环境变量 LELE_CDP=1，打开调试端口给自动化测试用；平时不开。
fn with_args<'a, R: tauri::Runtime, M: Manager<R>>(b: WebviewWindowBuilder<'a, R, M>) -> WebviewWindowBuilder<'a, R, M> {
    #[cfg(windows)]
    {
        let mut args = String::from("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection");
        if std::env::var("LELE_CDP").is_ok() {
            args.push_str(" --remote-debugging-port=9222");
        }
        return b.additional_browser_args(&args);
    }
    #[allow(unreachable_code)]
    b
}

/// 透明窗口（桌宠、分身、伙伴）在 Mac 上的灰框（她 2026-12-03 礼物版 Mac 反馈：移动时出现灰色的框）：
/// 系统窗口阴影本来就关了（shadow(false)），剩下的嫌疑是 WKWebView 默认的 underPageBackgroundColor（灰色），
/// 窗口移动/页面回弹时露出来。Mac 上把窗口和网页底色都设成全透明（wry 会把它写进 underPageBackgroundColor）。
/// Windows 不设：窗口层会忽略透明度，可能变成黑底。
fn clear_bg<'a, R: tauri::Runtime, M: Manager<R>>(b: WebviewWindowBuilder<'a, R, M>) -> WebviewWindowBuilder<'a, R, M> {
    #[cfg(target_os = "macos")]
    {
        return b.background_color(tauri::window::Color(0, 0, 0, 0));
    }
    #[allow(unreachable_code)]
    b
}

/// Mac：建好后再明确关一次窗口阴影，并让系统丢掉缓存的阴影形状
fn no_shadow<R: tauri::Runtime>(w: &tauri::WebviewWindow<R>) {
    #[cfg(target_os = "macos")]
    {
        let _ = w.set_shadow(false);
    }
    let _ = w;
}

fn create_pet_window(app: &AppHandle) -> tauri::Result<()> {
    let w = clear_bg(with_args(WebviewWindowBuilder::new(app, "pet", WebviewUrl::App("index.html?w=pet".into()))))
        .title("乐乐")
        .inner_size(300.0, 440.0)
        .disable_drag_drop_handler()
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .focused(false)
        .maximizable(false)
        .build()?;
    no_shadow(&w);
    Ok(())
}

fn open_window_impl(app: AppHandle, kind: String, tab: Option<String>, rect: Option<Rect>) -> Result<(), String> {
    let label = kind.as_str();
    if let Some(w) = app.get_webview_window(label) {
        if let Some(t) = &tab {
            let _ = w.emit("open-tab", t.clone());
        }
        if let (Some(r), "timer") = (&rect, label) {
            let _ = w.set_position(PhysicalPosition::new(r.x, r.y));
            let _ = w.set_size(PhysicalSize::new(r.w, r.h));
        }
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        return Ok(());
    }
    let url = match &tab {
        Some(t) => format!("index.html?w={}&tab={}", label, t),
        None => format!("index.html?w={}", label),
    };
    let b = with_args(WebviewWindowBuilder::new(&app, label, WebviewUrl::App(url.into())));
    let w = match label {
        "chat" => b
            .title("乐乐小助手")
            .inner_size(460.0, 720.0)
            .min_inner_size(400.0, 520.0)
            .always_on_top(true)
            .build(),
        // 乐乐面板（2026-12-08：设置 + 我的节奏合成一个窗口；标题由页面按当前页改）
        "settings" => b.title("乐乐面板").inner_size(1200.0, 780.0).min_inner_size(680.0, 520.0).build(),
        // 派活（2026-12-12）：确认卡 + 任务列表
        "agent" => b
            .title("乐乐 · 派活")
            .inner_size(600.0, 780.0)
            .min_inner_size(460.0, 520.0)
            .always_on_top(true)
            .build(),
        // 语音对话光球（2026-12-12）：透明、置顶、无边框，可拖动可缩放；位置大小由页面记住并恢复
        "orb" => {
            let w = clear_bg(b)
                .title("乐乐 · 语音对话")
                .inner_size(340.0, 440.0)
                .min_inner_size(220.0, 280.0)
                .transparent(true)
                .decorations(false)
                .always_on_top(true)
                .shadow(false)
                .resizable(true)
                .disable_drag_drop_handler()
                .center()
                .build()
                .map_err(|e| e.to_string())?;
            no_shadow(&w);
            Ok(w)
        }
        "guide" => b
            .title("乐乐桌宠 · 试玩")
            .inner_size(640.0, 720.0)
            .always_on_top(true)
            .center()
            .build(),
        "timer" => {
            let w = b
                .title("乐乐计时屏")
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .visible(false)
                .build()
                .map_err(|e| e.to_string())?;
            if let Some(r) = rect {
                let _ = w.set_position(PhysicalPosition::new(r.x, r.y));
                let _ = w.set_size(PhysicalSize::new(r.w, r.h));
            }
            let _ = w.show();
            Ok(w)
        }
        _ => return Err("unknown window".into()),
    }
    .map_err(|e| e.to_string())?;
    let _ = w.set_focus();
    Ok(())
}

#[tauri::command]
async fn close_window(app: AppHandle, label: String) {
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.close();
    }
}

/* ───────── 专注监测（她 2026-11-29）：前台软件 + 窗口标题 + 多久没动；截屏读取默认关 ───────── */

#[derive(Serialize, Default)]
struct FgWin {
    app: String,
    title: String,
    idle: u64,
}

/// 现在前台是哪个软件、窗口标题是什么、键鼠多少秒没动（只读这三样，不读窗口内容）
#[tauri::command]
fn fg_window() -> FgWin {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::SystemInformation::GetTickCount;
        use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId};
        let mut out = FgWin::default();
        let h = GetForegroundWindow();
        if !h.is_null() {
            let mut buf = [0u16; 512];
            let n = GetWindowTextW(h, buf.as_mut_ptr(), 512);
            out.title = String::from_utf16_lossy(&buf[..n.max(0) as usize]);
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, &mut pid);
            let ph = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if !ph.is_null() {
                let mut b = [0u16; 1024];
                let mut len = 1024u32;
                if QueryFullProcessImageNameW(ph, PROCESS_NAME_WIN32, b.as_mut_ptr(), &mut len) != 0 {
                    let full = String::from_utf16_lossy(&b[..len as usize]);
                    out.app = full.rsplit('\\').next().unwrap_or("").to_string();
                }
                CloseHandle(ph);
            }
        }
        let mut li = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        if GetLastInputInfo(&mut li) != 0 {
            out.idle = (GetTickCount().wrapping_sub(li.dwTime) / 1000) as u64;
        }
        out
    }
    #[cfg(not(windows))]
    FgWin::default()
}

#[derive(Serialize)]
struct Shot {
    w: u32,
    h: u32,
    /// BGRA 像素，base64；前端自己转成 JPEG，截图不落盘
    data: String,
}

/// 截一张主屏（缩到最宽 max_w），只在她打开「截屏读取」后才会被调用
#[tauri::command]
async fn grab_screen(max_w: u32) -> Result<Shot, String> {
    #[cfg(windows)]
    unsafe {
        use base64::Engine;
        use windows_sys::Win32::Graphics::Gdi::{
            CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, ReleaseDC, SelectObject, SetStretchBltMode,
            StretchBlt, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HALFTONE, SRCCOPY,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN};
        let sw = GetSystemMetrics(SM_CXSCREEN);
        let sh = GetSystemMetrics(SM_CYSCREEN);
        if sw <= 0 || sh <= 0 {
            return Err("读不到屏幕大小".into());
        }
        let k = (max_w.max(320) as f64 / sw as f64).min(1.0);
        let (w, h) = (((sw as f64) * k) as i32, ((sh as f64) * k) as i32);
        let sdc = GetDC(std::ptr::null_mut());
        let mdc = CreateCompatibleDC(sdc);
        let bmp = CreateCompatibleBitmap(sdc, w, h);
        let old = SelectObject(mdc, bmp as _);
        SetStretchBltMode(mdc, HALFTONE);
        StretchBlt(mdc, 0, 0, w, h, sdc, 0, 0, sw, sh, SRCCOPY);
        let mut bi: BITMAPINFO = std::mem::zeroed();
        bi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        bi.bmiHeader.biWidth = w;
        bi.bmiHeader.biHeight = -h;
        bi.bmiHeader.biPlanes = 1;
        bi.bmiHeader.biBitCount = 32;
        bi.bmiHeader.biCompression = BI_RGB;
        let mut px = vec![0u8; (w * h * 4) as usize];
        let got = GetDIBits(mdc, bmp, 0, h as u32, px.as_mut_ptr() as _, &mut bi, DIB_RGB_COLORS);
        SelectObject(mdc, old);
        DeleteObject(bmp as _);
        DeleteDC(mdc);
        ReleaseDC(std::ptr::null_mut(), sdc);
        if got == 0 {
            return Err("截屏失败".into());
        }
        Ok(Shot { w: w as u32, h: h as u32, data: base64::engine::general_purpose::STANDARD.encode(px) })
    }
    #[cfg(not(windows))]
    {
        let _ = max_w;
        Err("只支持 Windows".into())
    }
}

/* ───────── 自由模式的分身（她 2026-11-29）：只会走来走去，不能对话 ─────────
   伙伴（她 2026-12-02「叫个伙伴来」）：同一套窗口，但固定是另一个角色（?char=<id>），
   窗口叫 clone-b<n>（还是 clone- 开头，权限文件里的 clone-* 照样管用），最多 5 个（她 2026-12-02 放宽）。 */

static CLONE_SEQ: AtomicU64 = AtomicU64::new(0);

/// 角色 id 只许字母数字和 _ - :（导入的 Codex 宠物是 codex:<id>），要放进网址
fn safe_buddy(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == ':')
}

/// 再生一只分身（buddy 为空）或叫一个伙伴（buddy = 角色 id）；返回现在一共有几只分身 / 几个伙伴
#[tauri::command]
async fn spawn_clone(app: AppHandle, buddy: Option<String>) -> Result<usize, String> {
    let buddy = buddy.filter(|s| safe_buddy(s));
    let is_buddy = buddy.is_some();
    let count = |app: &AppHandle| -> usize {
        app.webview_windows()
            .keys()
            .filter(|k| if is_buddy { k.starts_with("clone-b") } else { k.starts_with("clone-") && !k.starts_with("clone-b") })
            .count()
    };
    if is_buddy && count(&app) >= 5 {
        return Err("最多 5 个伙伴".into());
    }
    let n = CLONE_SEQ.fetch_add(1, Ordering::Relaxed) + 1;
    let label = if is_buddy { format!("clone-b{}", n) } else { format!("clone-{}", n) };
    let url = match &buddy {
        Some(c) => format!("index.html?w=clone&n={}&char={}", n, c),
        None => format!("index.html?w=clone&n={}", n),
    };
    let (x, y) = match app.get_webview_window("pet").and_then(|w| w.outer_position().ok()) {
        Some(p) => (p.x as f64, p.y as f64),
        None => (200.0, 200.0),
    };
    let sf = app.get_webview_window("pet").and_then(|w| w.scale_factor().ok()).unwrap_or(1.0);
    let off = ((n % 5) as f64 + 1.0) * 60.0;
    // 伙伴窗口高一点，上面留地方冒气泡
    let (w, h) = if is_buddy { (220.0, 270.0) } else { (200.0, 230.0) };
    let cw = clear_bg(with_args(WebviewWindowBuilder::new(&app, &label, WebviewUrl::App(url.into()))))
        .title(if is_buddy { "乐乐伙伴" } else { "乐乐分身" })
        .inner_size(w, h)
        .position(x / sf + off, y / sf)
        .disable_drag_drop_handler()
        .transparent(true)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .focused(false)
        .maximizable(false)
        .build()
        .map_err(|e| e.to_string())?;
    no_shadow(&cw);
    Ok(count(&app))
}

/// 收掉所有分身（第一只留着；伙伴 clone-b* 不收，它们在「叫个伙伴来」里单独送回去）
#[tauri::command]
async fn close_clones(app: AppHandle) {
    for (k, w) in app.webview_windows() {
        if k.starts_with("clone-") && !k.starts_with("clone-b") {
            let _ = w.close();
        }
    }
}

/* ───────── Codex 宠物包（pet.json + spritesheet.webp/png） ───────── */

fn pets_dir(app: &AppHandle) -> PathBuf {
    let d = data_file(app).parent().map(|p| p.join("pets")).unwrap_or_else(|| PathBuf::from("pets"));
    let _ = fs::create_dir_all(&d);
    d
}

fn find_sheet(dir: &std::path::Path) -> Option<PathBuf> {
    ["spritesheet.webp", "spritesheet.png"].iter().map(|n| dir.join(n)).find(|p| p.exists())
}

#[derive(Serialize)]
struct CodexPet {
    id: String,
    dir: String,
    json: String,
    sheet: String, // data URL
}

fn read_pet(dir: &std::path::Path) -> Option<CodexPet> {
    use base64::Engine;
    let json = fs::read_to_string(dir.join("pet.json")).ok()?;
    let sheet = find_sheet(dir)?;
    let mime = if sheet.extension().map(|e| e == "png").unwrap_or(false) { "image/png" } else { "image/webp" };
    let bytes = fs::read(&sheet).ok()?;
    Some(CodexPet {
        id: dir.file_name()?.to_string_lossy().to_string(),
        dir: dir.to_string_lossy().to_string(),
        json,
        sheet: format!("data:{};base64,{}", mime, base64::engine::general_purpose::STANDARD.encode(bytes)),
    })
}

/// 扫描 %USERPROFILE%\.codex\pets\ 和已经导入到桌宠里的宠物
#[tauri::command]
fn codex_scan(app: AppHandle) -> Vec<CodexPet> {
    let mut out = vec![];
    let mut dirs = vec![pets_dir(&app)];
    if let Ok(home) = app.path().home_dir() {
        dirs.push(home.join(".codex").join("pets"));
    }
    for base in dirs {
        if let Ok(rd) = fs::read_dir(&base) {
            for e in rd.flatten() {
                if e.path().is_dir() {
                    if let Some(p) = read_pet(&e.path()) {
                        if !out.iter().any(|x: &CodexPet| x.id == p.id) {
                            out.push(p);
                        }
                    }
                }
            }
        }
    }
    out
}

/// 「导入 Codex 宠物」选了文件夹后：把 pet.json 和精灵图存进桌宠自己的数据目录
#[tauri::command]
fn codex_save(app: AppHandle, id: String, json: String, sheet_b64: String, ext: String) -> Result<String, String> {
    use base64::Engine;
    let safe: String = id.chars().filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_').collect();
    let dir = pets_dir(&app).join(if safe.is_empty() { "pet".to_string() } else { safe.clone() });
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join("pet.json"), json).map_err(|e| e.to_string())?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(sheet_b64).map_err(|e| e.to_string())?;
    let ext = if ext == "png" { "png" } else { "webp" };
    fs::write(dir.join(format!("spritesheet.{}", ext)), bytes).map_err(|e| e.to_string())?;
    Ok(safe)
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

/* ───────── 光标轮询 + 点击穿透 ───────── */

fn start_cursor_loop(app: AppHandle, state: Arc<AppState>) {
    thread::spawn(move || {
        let mut last_ignore: Option<bool> = None;
        // WindowPet 的做法：从「可点」变成「穿透」前等 50ms 左右，避免边缘来回抖、切换太快出错
        let mut miss_since: Option<std::time::Instant> = None;
        let mut last_pos: Option<(f64, f64)> = None;
        loop {
            thread::sleep(Duration::from_millis(33));
            let Some(w) = app.get_webview_window("pet") else { continue };
            if !w.is_visible().unwrap_or(false) {
                continue;
            }
            let (Ok(c), Ok(p), Ok(s)) = (w.cursor_position(), w.outer_position(), w.inner_size()) else {
                continue;
            };
            let sf = w.scale_factor().unwrap_or(1.0);
            // 光标在窗口里的位置（物理像素）
            let lx = c.x - p.x as f64;
            let ly = c.y - p.y as f64;
            let mut hit = false;
            let mut locked = false;
            if lx >= 0.0 && ly >= 0.0 && lx < s.width as f64 && ly < s.height as f64 {
                let m = state.mask.lock().unwrap();
                if m.cols > 0 && m.rows > 0 {
                    let cx = (((lx / s.width as f64) * m.cols as f64) as i64).min(m.cols as i64 - 1);
                    let cy = (((ly / s.height as f64) * m.rows as f64) as i64).min(m.rows as i64 - 1);
                    // 周围一格也算（再加宽一点，毛边/缝里不至于一会儿可点一会儿穿透）
                    'n: for dy in -1i64..=1 {
                        for dx in -1i64..=1 {
                            let (x, y) = (cx + dx, cy + dy);
                            if x < 0 || y < 0 || x >= m.cols as i64 || y >= m.rows as i64 {
                                continue;
                            }
                            if m.bits.get((y * m.cols as i64 + x) as usize).copied().unwrap_or(0) != 0 {
                                hit = true;
                                break 'n;
                            }
                        }
                    }
                    locked = m.lock;
                } else {
                    hit = true; // 还没收到遮罩：整窗可点
                }
            }
            let mut ignore = !hit;
            if ignore && last_ignore == Some(false) {
                // 滞回：从「可点」变「穿透」要连续 150ms 都没碰到（原来 50ms，猫毛边上来回切、光标乱闪）；
                // 锁定时（菜单/拖动/按住/带按钮的卡片）光标还在窗口里就一直可点
                let t = *miss_since.get_or_insert_with(std::time::Instant::now);
                if locked || t.elapsed() < Duration::from_millis(150) {
                    ignore = false;
                }
            } else {
                miss_since = None;
            }
            if last_ignore != Some(ignore) {
                let _ = w.set_ignore_cursor_events(ignore);
                last_ignore = Some(ignore);
            }
            let moved = match last_pos { None => true, Some((ox, oy)) => (c.x - ox).abs() >= 1.0 || (c.y - oy).abs() >= 1.0 };
            if moved {
                last_pos = Some((c.x, c.y));
                let _ = app.emit_to(
                    "pet",
                    "cursor",
                    CursorPayload { x: c.x, y: c.y, wx: p.x, wy: p.y, ww: s.width, wh: s.height, sf },
                );
            }
        }
    });
}

/* ───────── 全屏检测 / 置顶加固（Windows） ───────── */

#[cfg(windows)]
mod winhooks {
    use super::*;
    use windows_sys::Win32::Foundation::{LPARAM, LRESULT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::Shell::SHQueryUserNotificationState;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetForegroundWindow, GetWindowRect, GetWindowThreadProcessId, SetWindowPos, HWND_TOPMOST,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    };

    /// 来自 BongoCat（plugins/window/src/commands/windows.rs）：Windows 有时会把置顶窗口压到任务栏下面，
    /// 定时再 SetWindowPos(HWND_TOPMOST) 一次。BongoCat 每 16ms 一次，桌宠 300ms 足够。
    pub fn start_topmost_keeper(app: AppHandle) {
        thread::spawn(move || loop {
            thread::sleep(Duration::from_millis(300));
            let Some(w) = app.get_webview_window("pet") else { continue };
            if !w.is_visible().unwrap_or(false) {
                continue;
            }
            let Ok(h) = w.hwnd() else { continue };
            let raw = h.0 as isize;
            unsafe {
                SetWindowPos(raw as _, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            }
        });
    }

    /// 前台是不是「别的程序的全屏窗口」，返回那块显示器的矩形
    pub fn foreground_fullscreen() -> Option<(i32, i32, i32, i32)> {
        unsafe {
            let mut state = 0;
            // 3 = D3D 全屏游戏/视频，4 = 演示模式（PPT 放映等）
            if SHQueryUserNotificationState(&mut state) == 0 && state == 4 {
                return Some((i32::MIN, i32::MIN, i32::MAX, i32::MAX));
            }
            let fg = GetForegroundWindow();
            if fg.is_null() {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(fg, &mut pid);
            if pid == GetCurrentProcessId() {
                return None; // 自己的计时屏不算
            }
            let mut cls = [0u16; 64];
            let n = GetClassNameW(fg, cls.as_mut_ptr(), 64);
            let name = String::from_utf16_lossy(&cls[..n.max(0) as usize]);
            if matches!(name.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
                return None; // 桌面 / 任务栏
            }
            let mut r: RECT = std::mem::zeroed();
            if GetWindowRect(fg, &mut r) == 0 {
                return None;
            }
            let mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
            let mut mi: MONITORINFO = std::mem::zeroed();
            mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            if GetMonitorInfoW(mon, &mut mi) == 0 {
                return None;
            }
            let m = mi.rcMonitor;
            if r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom {
                Some((m.left, m.top, m.right, m.bottom))
            } else {
                None
            }
        }
    }
}

/// 全局按键次数：用 rdev 监听（同 BongoCat core/device.rs），回调里只做 +1，按键是哪个一概不看、不存、不发。
fn start_key_emitter(app: AppHandle) {
    thread::spawn(|| {
        let cb = |ev: rdev::Event| {
            if !TYPING_ON.load(Ordering::Relaxed) {
                return;
            }
            match ev.event_type {
                rdev::EventType::KeyPress(k) => {
                    KEY_COUNT.fetch_add(1, Ordering::Relaxed);
                    if KEYMAP_ON.load(Ordering::Relaxed) {
                        let mut q = PRESSED.lock().unwrap();
                        if q.len() < 16 {
                            q.push(format!("{:?}", k));
                        }
                    }
                }
                rdev::EventType::ButtonPress(_) => {
                    CLICK_COUNT.fetch_add(1, Ordering::Relaxed);
                }
                _ => {}
            }
        };
        if let Err(e) = rdev::listen(cb) {
            eprintln!("全局按键监听没启动：{:?}", e);
        }
    });
    thread::spawn(move || {
        let (mut last, mut last_c) = (0u64, 0u64);
        loop {
            thread::sleep(Duration::from_millis(120));
            let now = KEY_COUNT.load(Ordering::Relaxed);
            let clicks = CLICK_COUNT.load(Ordering::Relaxed);
            if now != last || clicks != last_c {
                let names: Vec<String> = std::mem::take(&mut *PRESSED.lock().unwrap());
                let _ = app.emit_to(
                    "pet",
                    "keys",
                    serde_json::json!({ "total": now, "delta": now - last, "clicks": clicks, "clickDelta": clicks - last_c, "names": names }),
                );
                last = now;
                last_c = clicks;
            }
        }
    });
}

/// 每秒看一次：前台全屏窗口在桌宠所在的屏上 → 自动隐藏；退出全屏 → 再出来
fn start_fullscreen_watch(app: AppHandle) {
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(1000));
        #[cfg(windows)]
        {
            let Some(w) = app.get_webview_window("pet") else { continue };
            let fs = if AUTOHIDE_ON.load(Ordering::Relaxed) { winhooks::foreground_fullscreen() } else { None };
            let on_pet_screen = match (fs, w.outer_position(), w.outer_size()) {
                (Some((l, t, r, b)), Ok(p), Ok(s)) => {
                    let cx = p.x + s.width as i32 / 2;
                    let cy = p.y + s.height as i32 / 2;
                    cx >= l && cx < r && cy >= t && cy < b
                }
                _ => false,
            };
            let was = AUTO_HIDDEN.load(Ordering::Relaxed);
            if on_pet_screen && !was {
                AUTO_HIDDEN.store(true, Ordering::Relaxed);
                let _ = w.hide();
                let _ = app.emit_to("pet", "autohide", true);
            } else if !on_pet_screen && was {
                AUTO_HIDDEN.store(false, Ordering::Relaxed);
                if !USER_HIDDEN.load(Ordering::Relaxed) {
                    let _ = w.show();
                }
                let _ = app.emit_to("pet", "autohide", false);
            }
        }
        #[cfg(not(windows))]
        let _ = &app;
    });
}

/* ───────── 托盘 ───────── */

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let toggle = MenuItem::with_id(app, "toggle", "显示 / 隐藏乐乐", true, None::<&str>)?;
    let recall = MenuItem::with_id(app, "recall", "找回桌宠（回到屏幕中间）", true, None::<&str>)?;
    let chars = Submenu::with_items(
        app,
        "换角色",
        true,
        &[
            &MenuItem::with_id(app, "char:lele", "乐乐（水彩 Q 版）", true, None::<&str>)?,
            &MenuItem::with_id(app, "char:lelepx", "乐乐（像素版）", true, None::<&str>)?,
            &MenuItem::with_id(app, "char:mimi", "迷迷", true, None::<&str>)?,
            &MenuItem::with_id(app, "char:mgg", "蜜果羹", true, None::<&str>)?,
            &MenuItem::with_id(app, "char:nmt", "糯米团", true, None::<&str>)?,
            &MenuItem::with_id(app, "char:rcat", "紫色猫", true, None::<&str>)?,
            &MenuItem::with_id(app, "char:snake", "小青", true, None::<&str>)?,
            &MenuItem::with_id(app, "char:dh", "丹恒", true, None::<&str>)?,
            &MenuItem::with_id(app, "char:mydei", "万敌", true, None::<&str>)?,
            &MenuItem::with_id(app, "char:ratio", "真理医生", true, None::<&str>)?,
        ],
    )?;
    let panel = MenuItem::with_id(app, "panel", "打开乐乐面板", true, None::<&str>)?;
    let timeline = MenuItem::with_id(app, "timeline", "时间轴", true, None::<&str>)?;
    let chat = MenuItem::with_id(app, "chat", "聊天", true, None::<&str>)?;
    let pomo = MenuItem::with_id(app, "pomo", "开始 / 停止番茄钟", true, None::<&str>)?;
    let screens = MenuItem::with_id(app, "screens", "屏幕设置", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "settings", "设置", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&toggle, &recall, &chars, &sep, &panel, &timeline, &chat, &pomo, &sep2, &screens, &settings, &quit])?;

    let mut tb = TrayIconBuilder::with_id("main")
        .tooltip("乐乐桌宠")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, ev| {
            let id = ev.id().as_ref().to_string();
            match id.as_str() {
                "toggle" => {
                    let show = USER_HIDDEN.load(Ordering::Relaxed);
                    set_pet_visible(app, show);
                }
                "quit" => app.exit(0),
                "recall" => {
                    // 掉到屏幕外 / 任务栏下面时用：先显示，再让桌宠窗口自己挪到鼠标所在屏中间
                    set_pet_visible(app, true);
                    let _ = app.emit_to("pet", "tray", id);
                }
                "settings" => {
                    spawn_open(app, "settings", Some("settings".into()));
                }
                "panel" => {
                    spawn_open(app, "settings", None);
                }
                "timeline" => {
                    spawn_open(app, "settings", Some("timeline".into()));
                }
                "screens" => {
                    spawn_open(app, "settings", Some("screens".into()));
                }
                "chat" => {
                    spawn_open(app, "chat", None);
                }
                _ => {
                    // 换角色、番茄钟交给桌宠窗口处理（它管数据）
                    let _ = app.emit_to("pet", "tray", id);
                }
            }
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                set_pet_visible(tray.app_handle(), true);
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tb = tb.icon(icon.clone());
    }
    tb.build(app)?;
    Ok(())
}

pub fn run() {
    let state = Arc::new(AppState::default());
    tauri::Builder::default()
        // 来自 BongoCat：只允许开一个；再双击图标时把桌宠叫出来
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            set_pet_visible(app, true);
        }))
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .manage(state.clone())
        .invoke_handler(tauri::generate_handler![
            save_image,
            store_load,
            store_save,
            data_path,
            run_installer,
            set_hit_mask,
            set_flags,
            set_keymap,
            key_count,
            pet_show,
            autostart_diag,
            open_window,
            close_window,
            spawn_clone,
            fg_window,
            grab_screen,
            close_clones,
            codex_scan,
            codex_save,
            notify::set_notify_watch,
            notify::notify_status,
            notify::notify_diag,
            notify::notify_test,
            winlist::list_windows,
            winlist::window_rect,
            procs::running_apps,
            agent::agent_info,
            agent::agent_token_reset,
            agent::agent_tasks,
            agent::agent_clear,
            agent::agent_fake_event,
            agent::agent_which,
            agent::agent_check,
            agent::agent_cli_preview,
            agent::agent_run_cli,
            agent::agent_stop,
            agent::open_folder,
            agent::agent_read_text,
            agent::agent_write_text,
            agent::trae_find,
            agent::trae_calib,
            agent::trae_send,
            agent::trae_list,
            agent::agent_fake_sent,
            agent::agent_parse_output,
            wall::wall_info,
            wall::wall_import,
            wall::wall_read,
            wall::wall_set_image,
            wall::wall_restore,
            wall::wall_video_start,
            wall::wall_video_stop,
            wall::wall_video_status,
            wall::wall_env,
            quit_app
        ])
        .setup(move |app| {
            let h = app.handle().clone();
            create_pet_window(&h)?;
            build_tray(&h)?;
            start_cursor_loop(h.clone(), state.clone());
            start_key_emitter(h.clone());
            start_fullscreen_watch(h.clone());
            notify::start(h.clone());
            agent::start(h.clone());
            #[cfg(windows)]
            winhooks::start_topmost_keeper(h.clone());
            // 兜底：开机自启时屏幕/WebView2 还没就绪，前端可能卡在定位那步没把桌宠显示出来（她 2026-12-04）。
            // 12 秒后桌宠窗口还藏着、又不是她自己藏的或全屏自动藏的，就直接显示，前端会再自己挪进屏幕
            let h2 = h.clone();
            thread::spawn(move || {
                thread::sleep(Duration::from_secs(12));
                if let Some(w) = h2.get_webview_window("pet") {
                    if !w.is_visible().unwrap_or(true) && !USER_HIDDEN.load(Ordering::Relaxed) && !AUTO_HIDDEN.load(Ordering::Relaxed) {
                        let _ = w.show();
                        let _ = h2.emit_to("pet", "pet-recheck", true);
                    }
                }
            });
            Ok(())
        })
        // 来自 BongoCat：桌宠窗口点关闭只是隐藏（Alt+F4 也不会把它弄丢）；其它窗口照常关闭
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "pet" {
                    let _ = window.hide();
                    api.prevent_close();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("乐乐桌宠启动失败")
        // 退出时（托盘「退出」、更新前退出）：视频壁纸窗口藏掉、桌面刷新一次，别留最后一帧在桌面上
        .run(|app, ev| {
            if let tauri::RunEvent::Exit = ev {
                wall::on_exit(app);
            }
        });
}
