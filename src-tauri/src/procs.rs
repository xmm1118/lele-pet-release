//! 「打开软件 = 开工」（2026-12-15）：列出现在开着窗口的软件（进程名 + 一个窗口标题），
//! 设置 → 番茄钟与专注 → 打开软件就开工 里点「列出正在开的软件」用，让她直接勾，不用自己查进程名。
//! 只读：EnumWindows 找可见、有标题、不是工具窗口的顶层窗口，按进程名去重。不是 Windows 返回空列表。

use serde::Serialize;

#[derive(Serialize, Clone, Default)]
pub struct RunApp {
    /// 进程名（例：Photoshop.exe）
    pub app: String,
    /// 这个软件的一个窗口标题（给她认是哪个软件）
    pub title: String,
}

#[tauri::command]
pub fn running_apps() -> Vec<RunApp> {
    list_impl()
}

#[cfg(not(windows))]
fn list_impl() -> Vec<RunApp> {
    Vec::new()
}

#[cfg(windows)]
fn list_impl() -> Vec<RunApp> {
    imp::list()
}

#[cfg(windows)]
mod imp {
    use super::RunApp;
    use core::ffi::c_void;
    use windows_sys::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM};
    use windows_sys::Win32::Graphics::Dwm::DwmGetWindowAttribute;
    use windows_sys::Win32::System::Threading::{
        GetCurrentProcessId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowLongW, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
    };

    const GWL_EXSTYLE_I: i32 = -20;
    const WS_EX_TOOLWINDOW_U: u32 = 0x0000_0080;
    const DWMWA_CLOAKED_U: u32 = 14;

    unsafe extern "system" fn collect(h: HWND, lp: LPARAM) -> BOOL {
        let v = &mut *(lp as *mut Vec<isize>);
        v.push(h as isize);
        1
    }

    fn exe_of(pid: u32) -> String {
        unsafe {
            let ph = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if ph.is_null() {
                return String::new();
            }
            let mut b = [0u16; 1024];
            let mut len = 1024u32;
            let mut out = String::new();
            if QueryFullProcessImageNameW(ph, PROCESS_NAME_WIN32, b.as_mut_ptr(), &mut len) != 0 {
                let full = String::from_utf16_lossy(&b[..len as usize]);
                out = full.rsplit('\\').next().unwrap_or("").to_string();
            }
            CloseHandle(ph);
            out
        }
    }

    pub fn list() -> Vec<RunApp> {
        let mut hs: Vec<isize> = Vec::new();
        unsafe {
            EnumWindows(Some(collect), &mut hs as *mut Vec<isize> as LPARAM);
        }
        let me = unsafe { GetCurrentProcessId() };
        let mut out: Vec<RunApp> = Vec::new();
        for raw in hs {
            let h = raw as HWND;
            unsafe {
                if IsWindowVisible(h) == 0 {
                    continue;
                }
                let ex = GetWindowLongW(h, GWL_EXSTYLE_I) as u32;
                if ex & WS_EX_TOOLWINDOW_U != 0 {
                    continue;
                }
                let mut cloaked: u32 = 0;
                let hr = DwmGetWindowAttribute(h, DWMWA_CLOAKED_U, &mut cloaked as *mut u32 as *mut c_void, 4);
                if hr == 0 && cloaked != 0 {
                    continue;
                }
                let mut buf = [0u16; 256];
                let n = GetWindowTextW(h, buf.as_mut_ptr(), 256);
                if n <= 0 {
                    continue;
                }
                let title = String::from_utf16_lossy(&buf[..n as usize]);
                let mut pid = 0u32;
                GetWindowThreadProcessId(h, &mut pid);
                if pid == 0 || pid == me {
                    continue;
                }
                let app = exe_of(pid);
                if app.is_empty() {
                    continue;
                }
                let low = app.to_lowercase();
                // 系统壳子不列
                if matches!(low.as_str(), "explorer.exe" | "textinputhost.exe" | "applicationframehost.exe" | "systemsettings.exe" | "shellexperiencehost.exe" | "searchhost.exe" | "startmenuexperiencehost.exe" | "lockapp.exe") {
                    continue;
                }
                if out.iter().any(|x| x.app.to_lowercase() == low) {
                    continue;
                }
                out.push(RunApp { app, title });
            }
        }
        out.sort_by(|a, b| a.app.to_lowercase().cmp(&b.app.to_lowercase()));
        out
    }
}
