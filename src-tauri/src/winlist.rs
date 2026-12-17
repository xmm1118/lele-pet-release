//! 上窗（小黑桌宠玩法，她 2026-12-02）：列出屏幕上看得见的别的软件的顶层窗口，桌宠可以跳上去趴在窗口顶边。
//! 只读窗口的位置和大小（标题只用来排除没标题的隐藏窗口，不存、不发到别处），不碰别的窗口。
//! 排除：自己这个程序的窗口、看不见的、最小化的、被系统「隐身」(cloaked，后台 UWP) 的、工具窗口、
//! 桌面和任务栏、太小的、全屏的。坐标是物理像素（和 Tauri 的 outer_position 一致）。
//! 非 Windows（礼物版 Mac）：返回空列表 / None，前端就不会上窗。

use serde::Serialize;

#[derive(Serialize, Clone, Debug)]
pub struct WinRect {
    /// 窗口句柄（只在这台电脑这次运行里有意义）
    pub id: i64,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    /// 叠放顺序：0 = 最上面
    pub z: u32,
    /// 是不是当前前台窗口
    pub fg: bool,
}

#[tauri::command]
pub fn list_windows() -> Vec<WinRect> {
    list_impl()
}

/// 单个窗口现在的位置；关掉了、最小化了、藏起来了就返回 None
#[tauri::command]
pub fn window_rect(id: i64) -> Option<WinRect> {
    one_impl(id)
}

#[cfg(windows)]
fn list_impl() -> Vec<WinRect> {
    imp::list()
}
#[cfg(windows)]
fn one_impl(id: i64) -> Option<WinRect> {
    imp::one(id)
}
#[cfg(not(windows))]
fn list_impl() -> Vec<WinRect> {
    Vec::new()
}
#[cfg(not(windows))]
fn one_impl(_id: i64) -> Option<WinRect> {
    None
}

#[cfg(windows)]
mod imp {
    use super::WinRect;
    use core::ffi::c_void;
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Dwm::DwmGetWindowAttribute;
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowLongW, GetWindowRect, GetWindowTextLengthW,
        GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
    };

    const GWL_EXSTYLE_I: i32 = -20;
    const WS_EX_TOOLWINDOW_U: u32 = 0x0000_0080;
    const DWMWA_EXTENDED_FRAME_BOUNDS_U: u32 = 9;
    const DWMWA_CLOAKED_U: u32 = 14;
    const MIN_W: i32 = 220;
    const MIN_H: i32 = 140;

    unsafe extern "system" fn collect(h: HWND, lp: LPARAM) -> BOOL {
        let v = &mut *(lp as *mut Vec<isize>);
        v.push(h as isize);
        1
    }

    fn class_of(h: HWND) -> String {
        let mut cls = [0u16; 128];
        let n = unsafe { GetClassNameW(h, cls.as_mut_ptr(), 128) };
        String::from_utf16_lossy(&cls[..n.max(0) as usize])
    }

    /// 能不能当「可以趴上去的窗口」；能的话返回它的可见外框
    fn usable(h: HWND, me: u32) -> Option<(i32, i32, i32, i32)> {
        unsafe {
            if IsWindow(h) == 0 || IsWindowVisible(h) == 0 || IsIconic(h) != 0 {
                return None;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, &mut pid);
            if pid == me {
                return None;
            }
            let ex = GetWindowLongW(h, GWL_EXSTYLE_I) as u32;
            if ex & WS_EX_TOOLWINDOW_U != 0 {
                return None;
            }
            if GetWindowTextLengthW(h) <= 0 {
                return None;
            }
            let mut cloaked: u32 = 0;
            let hr = DwmGetWindowAttribute(h, DWMWA_CLOAKED_U, &mut cloaked as *mut u32 as *mut c_void, 4);
            if hr == 0 && cloaked != 0 {
                return None;
            }
            let cls = class_of(h);
            if matches!(
                cls.as_str(),
                "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "NotifyIconOverflowWindow" | "Windows.UI.Core.CoreWindow"
            ) {
                return None;
            }
            // 可见外框（去掉 Win10/11 四周看不见的拖拽边）；拿不到就用 GetWindowRect
            let mut r: RECT = std::mem::zeroed();
            let hr = DwmGetWindowAttribute(
                h,
                DWMWA_EXTENDED_FRAME_BOUNDS_U,
                &mut r as *mut RECT as *mut c_void,
                std::mem::size_of::<RECT>() as u32,
            );
            if hr != 0 && GetWindowRect(h, &mut r) == 0 {
                return None;
            }
            let (w, hh) = (r.right - r.left, r.bottom - r.top);
            if w < MIN_W || hh < MIN_H {
                return None;
            }
            // 全屏（盖住整块显示器）的不算
            let mon = MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST);
            let mut mi: MONITORINFO = std::mem::zeroed();
            mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            if GetMonitorInfoW(mon, &mut mi) != 0 {
                let m = mi.rcMonitor;
                if r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom {
                    return None;
                }
            }
            Some((r.left, r.top, w, hh))
        }
    }

    pub fn list() -> Vec<WinRect> {
        let mut hs: Vec<isize> = Vec::new();
        unsafe {
            EnumWindows(Some(collect), &mut hs as *mut Vec<isize> as LPARAM);
        }
        let me = unsafe { GetCurrentProcessId() };
        let fg = unsafe { GetForegroundWindow() } as isize;
        let mut out = Vec::new();
        let mut z = 0u32;
        for raw in hs {
            let h = raw as HWND;
            if let Some((x, y, w, hh)) = usable(h, me) {
                out.push(WinRect { id: raw as i64, x, y, w, h: hh, z, fg: raw == fg });
                z += 1;
            }
            if out.len() >= 64 {
                break;
            }
        }
        out
    }

    pub fn one(id: i64) -> Option<WinRect> {
        let me = unsafe { GetCurrentProcessId() };
        let h = id as isize as HWND;
        let fg = unsafe { GetForegroundWindow() } as isize;
        usable(h, me).map(|(x, y, w, hh)| WinRect { id, x, y, w, h: hh, z: 0, fg: id as isize == fg })
    }
}
