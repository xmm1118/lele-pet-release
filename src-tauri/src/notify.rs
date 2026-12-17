//! 电脑通知（她 2026-12-02：「电脑端监控 agent」改成「监控电脑通知即可」）
//!
//! 别的软件弹的 Windows 通知（Codex、Claude、Trae、浏览器、Outlook……用系统通知的那些）会写进
//! %LOCALAPPDATA%\Microsoft\Windows\Notifications\wpndatabase.db（SQLite，WAL 模式）：
//!   Notification(Order, Id, HandlerId, Type['toast'|'tile'|'badge'…], Payload(XML), ArrivalTime(FILETIME, UTC), …)
//!   NotificationHandler(RecordId, PrimaryId = 发通知的 App 的 AUMID, …)
//! 注意：微信、QQ、钉钉、飞书（默认）这类软件多半自己画弹窗、不走系统通知，库里本来就没有它们。
//!
//! 未打包的 Win32 程序用不了 UserNotificationListener，所以这里轮询这个库：
//! - 读法（2026-12-02 修稳）：先把 db 和 -wal 一起复制到临时目录（系统服务一直开着它，直接打开常被锁、
//!   或者读到没合并的旧数据），复制前后比一下大小/修改时间，不一致就重抄；-shm 不复制，让 SQLite 按副本里的 WAL
//!   重建索引（抄来的 -shm 和 WAL 不同步时反而会读错）。副本先只读打开，不行再普通打开（只是副本）。
//!   复制失败再退回 URI 只读（mode=ro）直接打开原库。全程不改、不删系统的任何通知。
//! - 列名按 PRAGMA table_info 动态找（Win10/11 各版本有出入），值一律宽松转换，不再因为某一格类型不对把整行静默丢掉。
//! - 每 3 秒看一眼 db/-wal 的大小和修改时间，变了才复制重读；没变也最多 15 秒强制读一次（Windows 上被占用文件的
//!   修改时间可能不及时更新）。
//! - 去重：(Id, 到达时间) + 同一 App 同标题同内容 60 秒内只算一次。
//! 非 Windows（礼物版 Mac）：命令照样在，supported=false，前端把这个功能藏起来。

use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::AppHandle;

/// 前端设置里打开了才查（前端启动时会告诉这里）
static NOTIFY_ON: AtomicBool = AtomicBool::new(false);
/// 刚打开：先记下现在最新的那条，之前的旧通知不弹
static NOTIFY_RESET: AtomicBool = AtomicBool::new(true);
static LAST_ERR: Mutex<String> = Mutex::new(String::new());
static LAST_OK: Mutex<i64> = Mutex::new(0);
/// 最近一次成功用的读法（「副本只读」「副本」「直接只读」）
static LAST_MODE: Mutex<String> = Mutex::new(String::new());
/// 开机以来真的读过几次库、推给桌宠几条
static POLLS: AtomicU64 = AtomicU64::new(0);
static EMITTED: AtomicU64 = AtomicU64::new(0);

#[derive(Serialize, Clone, Debug)]
pub struct SysNote {
    /// 通知在库里的 Id
    pub id: i64,
    /// 发通知的 App 的 AUMID（NotificationHandler.PrimaryId）
    pub app_id: String,
    /// 能读到的 App 显示名（注册表 AppUserModelId\…\DisplayName）；读不到为空，前端按 app_id 猜
    pub app: String,
    pub title: String,
    pub body: String,
    /// 到达时间（毫秒时间戳）
    pub at: i64,
}

#[derive(Serialize, Clone)]
pub struct NotifyStatus {
    pub supported: bool,
    pub on: bool,
    /// 最近一次读库出的错（空 = 正常）
    pub err: String,
    /// 最近一次读成功的时间（毫秒）
    pub last_ok: i64,
    pub mode: String,
    pub polls: u64,
    pub emitted: u64,
}

/// 「检测」里列的一条（不带正文）
#[derive(Serialize, Clone, Default)]
pub struct DiagNote {
    pub at: i64,
    pub kind: String,
    pub app_id: String,
    pub app: String,
    /// toast XML 里有几段字（0 = 没字，桌宠不弹）
    pub texts: usize,
}

/// 设置页「电脑通知 → 检测」的结果
#[derive(Serialize, Clone, Default)]
pub struct NotifyDiag {
    pub supported: bool,
    pub now: i64,
    pub path: String,
    pub exists: bool,
    /// db / -wal / -shm 的字节数，-1 = 没有这个文件
    pub size: i64,
    pub wal: i64,
    pub shm: i64,
    /// db 修改时间（毫秒），0 = 读不到
    pub modified: i64,
    /// 通知文件夹里有哪些文件（db 不在时帮着看）
    pub dir_files: Vec<String>,
    pub open_ok: bool,
    pub mode: String,
    /// 每一步出的错（按顺序）
    pub errors: Vec<String>,
    pub tables: Vec<String>,
    pub columns: String,
    pub handler_columns: String,
    pub total: i64,
    pub toasts: i64,
    pub max_order: i64,
    pub recent: Vec<DiagNote>,
    // 后台轮询的状态
    pub on: bool,
    pub last_ok: i64,
    pub last_err: String,
    pub polls: u64,
    pub emitted: u64,
}

#[tauri::command]
pub fn set_notify_watch(on: bool) {
    let was = NOTIFY_ON.swap(on, Ordering::Relaxed);
    if on && !was {
        NOTIFY_RESET.store(true, Ordering::Relaxed);
    }
}

fn lock_str(m: &Mutex<String>) -> String {
    m.lock().map(|e| e.clone()).unwrap_or_default()
}

#[tauri::command]
pub fn notify_status() -> NotifyStatus {
    NotifyStatus {
        supported: cfg!(windows),
        on: NOTIFY_ON.load(Ordering::Relaxed),
        err: lock_str(&LAST_ERR),
        last_ok: LAST_OK.lock().map(|v| *v).unwrap_or(0),
        mode: lock_str(&LAST_MODE),
        polls: POLLS.load(Ordering::Relaxed),
        emitted: EMITTED.load(Ordering::Relaxed),
    }
}

/// 设置页「检测」：路径、在不在、能不能打开、最近 5 条的时间和来源、具体错误
#[tauri::command(async)]
pub fn notify_diag() -> NotifyDiag {
    #[cfg(windows)]
    return imp::diag();
    #[cfg(not(windows))]
    return NotifyDiag { supported: false, now: now_ms(), errors: vec!["只有 Windows 能读系统通知".into()], ..Default::default() };
}

/// 设置页「让桌宠念最近一条」：把库里最新一条有字的 toast（不管多久以前）照常推给桌宠，测前端那一段
#[tauri::command(async)]
pub fn notify_test(app: AppHandle) -> Result<String, String> {
    #[cfg(windows)]
    return imp::test_emit(&app);
    #[cfg(not(windows))]
    {
        let _ = app;
        return Err("只有 Windows 能读系统通知".into());
    }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// 到达时间 → 毫秒时间戳。正常是 FILETIME（100ns，从 1601 年）；万一存的是秒/毫秒也认；认不出给 0
pub fn to_ms(v: i64) -> i64 {
    const EPOCH_FT: i64 = 116_444_736_000_000_000;
    if v > 100_000_000_000_000_000 {
        (v - EPOCH_FT) / 10_000
    } else if v > 100_000_000_000 {
        v
    } else if v > 1_000_000_000 {
        v * 1000
    } else {
        0
    }
}

/// 从 toast XML 里取出所有 <text> 节点的文字（去掉里面的标签、还原转义）
pub fn toast_texts(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = xml;
    while let Some(i) = rest.find("<text") {
        let after = &rest[i + 5..];
        // 要是 <textXXX 这种别的标签就跳过
        match after.chars().next() {
            Some('>') | Some(' ') | Some('\t') | Some('\r') | Some('\n') | Some('/') => {}
            _ => {
                rest = after;
                continue;
            }
        }
        let Some(gt) = after.find('>') else { break };
        let head = &after[..gt];
        let body_start = &after[gt + 1..];
        if head.trim_end().ends_with('/') {
            rest = body_start;
            continue;
        }
        let end = body_start.find("</text>").unwrap_or(body_start.len());
        let raw = &body_start[..end];
        // 去掉里面可能有的标签
        let mut plain = String::new();
        let mut in_tag = false;
        for c in raw.chars() {
            match c {
                '<' => in_tag = true,
                '>' => in_tag = false,
                _ if !in_tag => plain.push(c),
                _ => {}
            }
        }
        let t = unescape(plain.trim());
        let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
        if !t.is_empty() {
            out.push(t);
        }
        rest = if end < body_start.len() { &body_start[end + 7..] } else { "" };
    }
    out
}

fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut it = s.char_indices();
    while let Some((i, c)) = it.next() {
        if c != '&' {
            out.push(c);
            continue;
        }
        let tail = &s[i..];
        let Some(semi) = tail.find(';') else {
            out.push('&');
            continue;
        };
        if semi > 10 {
            out.push('&');
            continue;
        }
        let ent = &tail[1..semi];
        let rep: Option<char> = match ent {
            "lt" => Some('<'),
            "gt" => Some('>'),
            "amp" => Some('&'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ if ent.starts_with("#x") || ent.starts_with("#X") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32),
            _ if ent.starts_with('#') => ent[1..].parse::<u32>().ok().and_then(char::from_u32),
            _ => None,
        };
        match rep {
            Some(r) => {
                out.push(r);
                // 跳过实体剩下的字符（实体全是 ASCII，按字符跳 = 按字节跳）
                for _ in 0..semi {
                    it.next();
                }
            }
            None => out.push('&'),
        }
    }
    out
}

/// Payload 可能是 UTF-8（可能带 BOM），也可能是 UTF-16LE
pub fn payload_str(b: &[u8]) -> String {
    if b.len() >= 2 && ((b[0] == 0xFF && b[1] == 0xFE) || (b.len() > 3 && b[1] == 0 && b[3] == 0)) {
        let start = if b[0] == 0xFF && b[1] == 0xFE { 2 } else { 0 };
        let u: Vec<u16> = b[start..].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        return String::from_utf16_lossy(&u);
    }
    let b = if b.len() >= 3 && b[0] == 0xEF && b[1] == 0xBB && b[2] == 0xBF { &b[3..] } else { b };
    String::from_utf8_lossy(b).into_owned()
}

fn clip(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        return s.to_string();
    }
    let mut t: String = s.chars().take(n).collect();
    t.push('…');
    t
}

/// 路径 → SQLite URI（file:///C:/…?mode=ro），非 ASCII（中文用户名）和空格等按字节百分号转义
pub fn sqlite_uri(path: &str, query: &str) -> String {
    let mut s = String::from("file:///");
    for b in path.replace('\\', "/").bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b'/' | b':' => s.push(b as char),
            _ => s.push_str(&format!("%{b:02X}")),
        }
    }
    if !query.is_empty() {
        s.push('?');
        s.push_str(query);
    }
    s
}

#[cfg(windows)]
mod imp {
    use super::*;
    use rusqlite::types::ValueRef;
    use rusqlite::{Connection, OpenFlags};
    use std::collections::{HashMap, VecDeque};
    use std::path::{Path, PathBuf};
    use std::thread;
    use std::time::{Duration, Instant};

    fn db_path() -> Option<PathBuf> {
        std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("Microsoft").join("Windows").join("Notifications").join("wpndatabase.db"))
    }

    fn side(p: &Path, suffix: &str) -> PathBuf {
        let mut s = p.as_os_str().to_os_string();
        s.push(suffix);
        PathBuf::from(s)
    }

    fn flen(p: &Path) -> i64 {
        std::fs::metadata(p).map(|m| m.len() as i64).unwrap_or(-1)
    }

    fn fmtime(p: &Path) -> i64 {
        std::fs::metadata(p)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0)
    }

    /// db 和 -wal 的（大小, 修改时间）
    fn stamp(p: &Path) -> (i64, i64, i64, i64) {
        let w = side(p, "-wal");
        (flen(p), fmtime(p), flen(&w), fmtime(&w))
    }

    /// 复制一个可能被别的进程开着的文件：先 std::fs::copy（CopyFileExW），不行再以「读写删都共享」打开自己抄
    fn copy_shared(src: &Path, dst: &Path) -> Result<(), String> {
        let e1 = match std::fs::copy(src, dst) {
            Ok(_) => return Ok(()),
            Err(e) => e,
        };
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE
        let mut f = std::fs::OpenOptions::new().read(true).share_mode(7).open(src).map_err(|e2| format!("{e1}；共享方式打开也失败：{e2}"))?;
        let mut o = std::fs::File::create(dst).map_err(|e| format!("建副本失败：{e}"))?;
        std::io::copy(&mut f, &mut o).map_err(|e2| format!("{e1}；共享方式读取也失败：{e2}"))?;
        Ok(())
    }

    fn sanity(c: &Connection) -> Result<(), String> {
        c.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0)).map(|_| ()).map_err(|e| e.to_string())
    }

    /// 读法 1：db + -wal 抄到临时目录（前后大小/时间一致才算抄好，最多抄 3 遍），-shm 不抄让 SQLite 自己重建
    /// tag：后台轮询 / 检测 / 试一条 各用各的副本，同时跑也不会互删
    fn open_copy(p: &Path, tag: &str) -> Result<(Connection, String), String> {
        let dir = std::env::temp_dir().join("lele-pet-wpn");
        std::fs::create_dir_all(&dir).map_err(|e| format!("建临时目录 {} 失败：{e}", dir.display()))?;
        let dst = dir.join(format!("{tag}.db"));
        let dwal = dir.join(format!("{tag}.db-wal"));
        let dshm = dir.join(format!("{tag}.db-shm"));
        let wal = side(p, "-wal");
        let mut err = String::new();
        for attempt in 0..3 {
            if attempt > 0 {
                thread::sleep(Duration::from_millis(150));
            }
            for f in [&dst, &dwal, &dshm] {
                let _ = std::fs::remove_file(f);
            }
            let before = stamp(p);
            if let Err(e) = copy_shared(p, &dst) {
                err = format!("复制 wpndatabase.db 失败：{e}");
                continue;
            }
            if wal.exists() {
                if let Err(e) = copy_shared(&wal, &dwal) {
                    err = format!("复制 wpndatabase.db-wal 失败：{e}");
                    continue;
                }
            }
            if stamp(p) != before && attempt < 2 {
                err = "复制时系统正好在写，重抄".into();
                continue;
            }
            // 先只读打开副本
            match Connection::open_with_flags(&dst, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX) {
                Ok(c) => match sanity(&c) {
                    Ok(()) => return Ok((c, "副本只读".into())),
                    Err(e) => err = format!("副本只读打开后读不了：{e}"),
                },
                Err(e) => err = format!("副本只读打开失败：{e}"),
            }
            // 只读不行（WAL 要重建索引）就普通打开副本；改的只是我们自己的副本
            match Connection::open(&dst) {
                Ok(c) => match sanity(&c) {
                    Ok(()) => return Ok((c, "副本".into())),
                    Err(e) => err = format!("{err}；副本普通打开后也读不了：{e}"),
                },
                Err(e) => err = format!("{err}；副本普通打开也失败：{e}"),
            }
        }
        Err(err)
    }

    /// 读法 2：URI 只读直接打开原库（能看到 WAL 里还没合并的；可能被锁）
    fn open_direct(p: &Path) -> Result<(Connection, String), String> {
        let uri = sqlite_uri(&p.to_string_lossy(), "mode=ro");
        let c = Connection::open_with_flags(&uri, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI | OpenFlags::SQLITE_OPEN_NO_MUTEX)
            .map_err(|e| format!("直接只读打开失败：{e}"))?;
        let _ = c.busy_timeout(Duration::from_millis(500));
        sanity(&c).map_err(|e| format!("直接只读打开后读不了：{e}"))?;
        Ok((c, "直接只读".into()))
    }

    fn open_any(p: &Path, tag: &str) -> Result<(Connection, String), String> {
        if !p.exists() {
            return Err(format!("没找到系统通知库 {}", p.display()));
        }
        match open_copy(p, tag) {
            Ok(v) => Ok(v),
            Err(e1) => open_direct(p).map_err(|e2| format!("{e1}；{e2}")),
        }
    }

    fn v_i64(v: ValueRef) -> i64 {
        match v {
            ValueRef::Integer(i) => i,
            ValueRef::Real(f) => f as i64,
            ValueRef::Text(t) => std::str::from_utf8(t).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0),
            ValueRef::Blob(b) if b.len() == 8 => i64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]),
            _ => 0,
        }
    }

    fn v_str(v: ValueRef) -> String {
        match v {
            ValueRef::Text(t) => String::from_utf8_lossy(t).into_owned(),
            ValueRef::Blob(b) => payload_str(b),
            ValueRef::Integer(i) => i.to_string(),
            ValueRef::Real(f) => f.to_string(),
            ValueRef::Null => String::new(),
        }
    }

    fn columns(c: &Connection, table: &str) -> Vec<String> {
        let sql = format!("PRAGMA table_info(\"{table}\")");
        let Ok(mut st) = c.prepare(&sql) else { return Vec::new() };
        let Ok(rows) = st.query_map([], |r| Ok(v_str(r.get_ref(1)?))) else { return Vec::new() };
        let v: Vec<String> = rows.flatten().collect();
        v
    }

    fn tables(c: &Connection) -> Vec<String> {
        let Ok(mut st) = c.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name") else { return Vec::new() };
        let Ok(rows) = st.query_map([], |r| Ok(v_str(r.get_ref(0)?))) else { return Vec::new() };
        let v: Vec<String> = rows.flatten().collect();
        v
    }

    /// 按名字（不分大小写）找列，返回带引号的真实列名
    fn pick(cols: &[String], names: &[&str]) -> Option<String> {
        for n in names {
            if let Some(c) = cols.iter().find(|c| c.eq_ignore_ascii_case(n)) {
                return Some(format!("\"{c}\""));
            }
        }
        None
    }

    struct Schema {
        order: String,
        sel: String,
        from: String,
        toast: String,
        ncols: Vec<String>,
        hcols: Vec<String>,
    }

    /// Win10 / Win11 列名有出入：动态拼 SELECT order, id, aumid, payload, arrival, type
    fn schema(c: &Connection) -> Result<Schema, String> {
        let ncols = columns(c, "Notification");
        if ncols.is_empty() {
            return Err(format!("库里没有 Notification 表（有：{}）", tables(c).join(", ")));
        }
        let hcols = columns(c, "NotificationHandler");
        let order = pick(&ncols, &["Order"]).map(|o| format!("n.{o}")).unwrap_or_else(|| "n.rowid".into());
        let id = pick(&ncols, &["Id", "NotificationId"]).map(|x| format!("n.{x}")).unwrap_or_else(|| order.clone());
        let payload = pick(&ncols, &["Payload", "Content"]).map(|x| format!("n.{x}")).unwrap_or_else(|| "NULL".into());
        let arrival = pick(&ncols, &["ArrivalTime", "Arrival", "CreatedTime", "Timestamp"]).map(|x| format!("n.{x}")).unwrap_or_else(|| "0".into());
        let typ = pick(&ncols, &["Type"]).map(|x| format!("n.{x}"));
        let hid = pick(&ncols, &["HandlerId"]);
        let rec = pick(&hcols, &["RecordId", "Id"]);
        let prim = pick(&hcols, &["PrimaryId", "AppUserModelId"]);
        let (aumid, from) = match (hid, rec, prim) {
            (Some(hid), Some(rec), Some(prim)) => (format!("h.{prim}"), format!("Notification n LEFT JOIN NotificationHandler h ON n.{hid} = h.{rec}")),
            (Some(hid), _, _) => (format!("n.{hid}"), "Notification n".to_string()),
            _ => ("''".to_string(), "Notification n".to_string()),
        };
        let type_sel = typ.clone().unwrap_or_else(|| "''".into());
        let toast = typ.map(|t| format!("lower(IFNULL({t}, '')) = 'toast'")).unwrap_or_else(|| "1".into());
        Ok(Schema {
            sel: format!("{order}, {id}, IFNULL({aumid}, ''), {payload}, IFNULL({arrival}, 0), {type_sel}"),
            order,
            from,
            toast,
            ncols,
            hcols,
        })
    }

    struct Row {
        order: i64,
        id: i64,
        app_id: String,
        payload: String,
        arrival: i64,
        kind: String,
    }

    fn rows(c: &Connection, sql: &str, arg: i64) -> Result<Vec<Row>, String> {
        let mut st = c.prepare(sql).map_err(|e| format!("查询准备失败：{e}（{sql}）"))?;
        let it = st
            .query_map([arg], |r| {
                Ok(Row {
                    order: v_i64(r.get_ref(0)?),
                    id: v_i64(r.get_ref(1)?),
                    app_id: v_str(r.get_ref(2)?),
                    payload: v_str(r.get_ref(3)?),
                    arrival: v_i64(r.get_ref(4)?),
                    kind: v_str(r.get_ref(5)?),
                })
            })
            .map_err(|e| format!("查询失败：{e}"))?;
        let mut out = Vec::new();
        for r in it {
            out.push(r.map_err(|e| format!("读行失败：{e}"))?);
        }
        Ok(out)
    }

    /// 读比 since 更新的 toast；返回（库里最大行号, 行, 读法）
    fn read(since: i64) -> Result<(i64, Vec<Row>, String), String> {
        let p = db_path().ok_or_else(|| "读不到环境变量 LOCALAPPDATA".to_string())?;
        let (c, mode) = open_any(&p, "poll")?;
        let sc = schema(&c)?;
        let max: i64 = c
            .query_row(&format!("SELECT IFNULL(MAX({}), 0) FROM Notification n", sc.order), [], |r| Ok(v_i64(r.get_ref(0)?)))
            .map_err(|e| format!("读最大行号失败：{e}"))?;
        if since >= max {
            return Ok((max, Vec::new(), mode));
        }
        let sql = format!("SELECT {} FROM {} WHERE {} AND {} > ?1 ORDER BY {} LIMIT 60", sc.sel, sc.from, sc.toast, sc.order, sc.order);
        Ok((max, rows(&c, &sql, since)?, mode))
    }

    /// 注册表 HKCU\Software\Classes\AppUserModelId\<AUMID> 的 DisplayName（Win32 程序发通知前一般会写）
    fn display_name(aumid: &str) -> String {
        use windows_sys::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
        if aumid.is_empty() || aumid.len() > 400 {
            return String::new();
        }
        let key: Vec<u16> = format!("Software\\Classes\\AppUserModelId\\{aumid}").encode_utf16().chain(std::iter::once(0)).collect();
        let val: Vec<u16> = "DisplayName".encode_utf16().chain(std::iter::once(0)).collect();
        let mut buf = vec![0u16; 260];
        let mut size: u32 = (buf.len() * 2) as u32;
        let rc = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), val.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr() as *mut core::ffi::c_void, &mut size)
        };
        if rc != 0 {
            return String::new();
        }
        let n = (size as usize / 2).min(buf.len());
        let s = String::from_utf16_lossy(&buf[..n]).trim_end_matches('\0').trim().to_string();
        // 「@{包名?ms-resource://…}」「ms-resource:…」这种是资源引用，读不出字，交给前端按 AUMID 猜
        if s.starts_with('@') || s.starts_with("ms-resource") {
            return String::new();
        }
        s
    }

    fn set_err(e: &str) {
        if let Ok(mut le) = LAST_ERR.lock() {
            *le = e.to_string();
        }
    }

    fn to_note(r: &Row, names: &mut HashMap<String, String>) -> Option<SysNote> {
        let texts = toast_texts(&r.payload);
        if texts.is_empty() {
            return None;
        }
        let name = names.entry(r.app_id.clone()).or_insert_with(|| display_name(&r.app_id)).clone();
        let at = match to_ms(r.arrival) {
            0 => now_ms(),
            v => v,
        };
        Some(SysNote { id: r.id, app_id: r.app_id.clone(), app: name, title: clip(&texts[0], 60), body: clip(&texts[1..].join(" "), 140), at })
    }

    pub fn run(app: AppHandle) {
        use tauri::Emitter;
        thread::spawn(move || {
            let mut last: i64 = 0;
            // 最近见过的（Id, 到达时间），防止同一条被替换/重排后又弹一次
            let mut seen: VecDeque<(i64, i64)> = VecDeque::new();
            // 同一 App 同标题同内容 60 秒内只弹一次（有的软件会把同一条通知删了重发）
            let mut recent_txt: VecDeque<(String, i64)> = VecDeque::new();
            let mut names: HashMap<String, String> = HashMap::new();
            let mut prev_stamp: Option<(i64, i64, i64, i64)> = None;
            let mut last_read = Instant::now();
            loop {
                thread::sleep(Duration::from_secs(3));
                if !NOTIFY_ON.load(Ordering::Relaxed) {
                    continue;
                }
                let reset = NOTIFY_RESET.swap(false, Ordering::Relaxed);
                // 文件没动过就先不抄（最多 15 秒强制读一次）
                let st = db_path().map(|p| stamp(&p));
                if !reset && st.is_some() && st == prev_stamp && last_read.elapsed() < Duration::from_secs(15) {
                    continue;
                }
                // 行号可能被删掉的最后一条复用，往回多看 20 行，靠 seen 去重
                let since = if reset { i64::MAX } else { (last - 20).max(0) };
                POLLS.fetch_add(1, Ordering::Relaxed);
                match read(since) {
                    Err(e) => {
                        set_err(&e);
                        if reset {
                            NOTIFY_RESET.store(true, Ordering::Relaxed);
                        }
                    }
                    Ok((max, rows, mode)) => {
                        set_err("");
                        if let Ok(mut v) = LAST_OK.lock() {
                            *v = now_ms();
                        }
                        if let Ok(mut m) = LAST_MODE.lock() {
                            *m = mode;
                        }
                        prev_stamp = st;
                        last_read = Instant::now();
                        if reset {
                            last = max;
                            continue;
                        }
                        let now = now_ms();
                        let mut out: Vec<SysNote> = Vec::new();
                        for r in rows {
                            last = last.max(r.order);
                            let key = (r.id, r.arrival);
                            if seen.contains(&key) {
                                continue;
                            }
                            seen.push_back(key);
                            if seen.len() > 300 {
                                seen.pop_front();
                            }
                            let Some(n) = to_note(&r, &mut names) else { continue };
                            // 10 分钟以前到的（被系统重写的旧通知）不弹
                            if now - n.at > 10 * 60_000 {
                                continue;
                            }
                            let tk = format!("{}\u{1}{}\u{1}{}", n.app_id, n.title, n.body);
                            recent_txt.retain(|(_, t)| now - *t < 60_000);
                            if recent_txt.iter().any(|(k, _)| *k == tk) {
                                continue;
                            }
                            recent_txt.push_back((tk, now));
                            out.push(n);
                        }
                        // 库里最大行号比 last 小（库被清过）：从头算
                        if max < last - 20 {
                            last = max;
                        }
                        if !out.is_empty() {
                            EMITTED.fetch_add(out.len() as u64, Ordering::Relaxed);
                            // 广播（桌宠窗口在听）
                            let _ = app.emit("sys-notify", out);
                        }
                    }
                }
            }
        });
    }

    pub fn diag() -> NotifyDiag {
        let mut d = NotifyDiag {
            supported: true,
            now: now_ms(),
            on: NOTIFY_ON.load(Ordering::Relaxed),
            last_ok: LAST_OK.lock().map(|v| *v).unwrap_or(0),
            last_err: lock_str(&LAST_ERR),
            polls: POLLS.load(Ordering::Relaxed),
            emitted: EMITTED.load(Ordering::Relaxed),
            size: -1,
            wal: -1,
            shm: -1,
            ..Default::default()
        };
        let Some(p) = db_path() else {
            d.errors.push("读不到环境变量 LOCALAPPDATA".into());
            return d;
        };
        d.path = p.display().to_string();
        d.exists = p.exists();
        d.size = flen(&p);
        d.wal = flen(&side(&p, "-wal"));
        d.shm = flen(&side(&p, "-shm"));
        d.modified = fmtime(&p);
        if let Some(dir) = p.parent() {
            match std::fs::read_dir(dir) {
                Ok(rd) => d.dir_files = rd.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).take(30).collect(),
                Err(e) => d.errors.push(format!("打不开通知文件夹 {}：{e}", dir.display())),
            }
        }
        if !d.exists {
            d.errors.push("这台电脑上没有 wpndatabase.db（系统通知可能被关了，或这个版本的 Windows 不用它）".into());
            return d;
        }
        // 两种读法都试一遍，各自的错都记下
        let c = match open_copy(&p, "diag") {
            Ok(v) => Some(v),
            Err(e) => {
                d.errors.push(e);
                match open_direct(&p) {
                    Ok(v) => Some(v),
                    Err(e) => {
                        d.errors.push(e);
                        None
                    }
                }
            }
        };
        let Some((c, mode)) = c else { return d };
        d.open_ok = true;
        d.mode = mode;
        d.tables = tables(&c);
        let sc = match schema(&c) {
            Ok(s) => s,
            Err(e) => {
                d.errors.push(e);
                return d;
            }
        };
        d.columns = sc.ncols.join(", ");
        d.handler_columns = sc.hcols.join(", ");
        let one = |sql: String| c.query_row(&sql, [], |r| Ok(v_i64(r.get_ref(0)?)));
        match one("SELECT count(*) FROM Notification n".to_string()) {
            Ok(v) => d.total = v,
            Err(e) => d.errors.push(format!("数通知失败：{e}")),
        }
        d.toasts = one(format!("SELECT count(*) FROM Notification n WHERE {}", sc.toast)).unwrap_or(-1);
        d.max_order = one(format!("SELECT IFNULL(MAX({}), 0) FROM Notification n", sc.order)).unwrap_or(-1);
        // 最近 5 条：有 toast 就只看 toast，否则什么类型都列出来
        let filt = if d.toasts > 0 { sc.toast.clone() } else { "1".into() };
        let sql = format!("SELECT {} FROM {} WHERE {} AND {} > ?1 ORDER BY {} DESC LIMIT 5", sc.sel, sc.from, filt, sc.order, sc.order);
        match rows(&c, &sql, i64::MIN) {
            Ok(rs) => {
                for r in rs {
                    let name = display_name(&r.app_id);
                    d.recent.push(DiagNote { at: to_ms(r.arrival), kind: r.kind.clone(), app: name, texts: toast_texts(&r.payload).len(), app_id: r.app_id });
                }
            }
            Err(e) => d.errors.push(e),
        }
        d
    }

    pub fn test_emit(app: &AppHandle) -> Result<String, String> {
        use tauri::Emitter;
        let p = db_path().ok_or_else(|| "读不到环境变量 LOCALAPPDATA".to_string())?;
        let (c, _) = open_any(&p, "test")?;
        let sc = schema(&c)?;
        let sql = format!("SELECT {} FROM {} WHERE {} AND {} > ?1 ORDER BY {} DESC LIMIT 20", sc.sel, sc.from, sc.toast, sc.order, sc.order);
        let mut names = HashMap::new();
        for r in rows(&c, &sql, i64::MIN)? {
            if let Some(n) = to_note(&r, &mut names) {
                let who = if n.app.is_empty() { n.app_id.clone() } else { n.app.clone() };
                let _ = app.emit("sys-notify", vec![n]);
                return Ok(who);
            }
        }
        Err("库里没有带文字的通知".into())
    }
}

/// 启动后台轮询（非 Windows 什么都不做）
pub fn start(app: AppHandle) {
    #[cfg(windows)]
    imp::run(app);
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn texts() {
        let x = r#"<toast launch="x"><visual><binding template="ToastGeneric"><text hint-maxLines="1">张三</text><text>今晚 &lt;7点&gt; 开会 &amp; 带电脑</text><text/><text placement="attribution">微信</text></binding></visual></toast>"#;
        let t = toast_texts(x);
        assert_eq!(t, vec!["张三", "今晚 <7点> 开会 & 带电脑", "微信"]);
        assert_eq!(unescape("a&#20320;b&#x597D;"), "a你b好");
    }
    #[test]
    fn times_and_uri() {
        assert_eq!(to_ms(133_000_000_000_000_000), (133_000_000_000_000_000 - 116_444_736_000_000_000) / 10_000);
        assert_eq!(to_ms(1_700_000_000), 1_700_000_000_000);
        assert_eq!(to_ms(0), 0);
        assert_eq!(sqlite_uri("C:\\Users\\张 琼\\a.db", "mode=ro"), "file:///C:/Users/%E5%BC%A0%20%E7%90%BC/a.db?mode=ro");
        assert_eq!(payload_str(&[0xEF, 0xBB, 0xBF, b'<', b'a']), "<a");
    }
}
