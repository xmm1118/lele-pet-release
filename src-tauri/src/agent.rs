//! 派活 / Agent 状态提醒（2026-12-12 第一版）
//!
//! 1. 本地 HTTP 服务：只绑 127.0.0.1（默认端口 47821，被占就往后找），要 token（header `X-Lele-Token` /
//!    `Authorization: Bearer` / 网址里 `?token=`）。`POST /agent-event` 收 Agent 状态：我们自己的格式
//!    {source, task_id, session, event: start|thinking|approval|done|error, title?, message?, cwd?}，
//!    也直接认 Claude Code / Codex hooks 原样发来的 JSON（hook_event_name）和 Codex notify（type=agent-turn-complete）。
//!    收到就更新任务列表、发 `agent-status` 事件给所有窗口；等审批时弹系统通知（只提醒，不代批）。
//! 2. 在后台跑 Claude Code / Codex / WorkBuddy / DeepSeek Harness 命令行（`claude -p`、`codex exec -`、
//!    `codebuddy -p --output-format json --permission-mode acceptEdits`、`dsh --profile headless --permission-mode workspace-write -`），
//!    内容都从标准输入给，不加任何跳过审批的参数（-y / --dangerously-skip-permissions 一律不加）。
//! 3. TRAE 宝（Windows）：找窗口 → 备份剪贴板 → 写入文字 → 切到前台 → 点校准点 → Ctrl+V → Enter → 恢复剪贴板。
//! token 存在应用数据目录的 agent.json，不进存档、不上传。

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

pub const DEFAULT_PORT: u16 = 47821;
static PORT: AtomicU16 = AtomicU16::new(0);
static TOKEN: Mutex<String> = Mutex::new(String::new());
static SERVER_ERR: Mutex<String> = Mutex::new(String::new());
static TASKS: Mutex<Vec<Value>> = Mutex::new(Vec::new());
/// 我们自己跑的命令行任务：任务 id → 进程号（「停止」用）
static PIDS: Mutex<Option<HashMap<String, u32>>> = Mutex::new(None);
static APP: Mutex<Option<AppHandle>> = Mutex::new(None);

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn cfg_file(app: &AppHandle) -> PathBuf {
    let dir = app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir().join("lele-pet"));
    let _ = fs::create_dir_all(&dir);
    dir.join("agent.json")
}

/// 32 位十六进制随机串（不额外引 rand：系统给每个 RandomState 的随机种子 + 时间 + 进程号）
fn rand_token() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let mut out = String::new();
    for i in 0..2u64 {
        let mut h = RandomState::new().build_hasher();
        h.write_u64(now_ms() ^ (i << 32));
        h.write_u32(std::process::id());
        let n = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.subsec_nanos()).unwrap_or(7);
        h.write_u32(n);
        out.push_str(&format!("{:016x}", h.finish()));
    }
    out
}

fn save_cfg(app: &AppHandle) {
    let tok = TOKEN.lock().map(|t| t.clone()).unwrap_or_default();
    let v = json!({ "token": tok, "port": PORT.load(Ordering::Relaxed) });
    let _ = fs::write(cfg_file(app), v.to_string());
}

pub fn start(app: AppHandle) {
    if let Ok(mut a) = APP.lock() {
        *a = Some(app.clone());
    }
    let saved: Value = fs::read_to_string(cfg_file(&app)).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null);
    let mut tok = saved.get("token").and_then(|x| x.as_str()).unwrap_or("").to_string();
    if tok.len() < 16 {
        tok = rand_token();
    }
    if let Ok(mut t) = TOKEN.lock() {
        *t = tok;
    }
    // 先试上次用的端口（hooks 配置里写的是它），再试默认端口，再往后找
    let last = saved.get("port").and_then(|x| x.as_u64()).unwrap_or(0) as u16;
    let mut tries: Vec<u16> = Vec::new();
    if last >= 1024 {
        tries.push(last);
    }
    for p in DEFAULT_PORT..DEFAULT_PORT + 12 {
        if !tries.contains(&p) {
            tries.push(p);
        }
    }
    let mut listener: Option<TcpListener> = None;
    let mut last_err = String::new();
    for p in tries {
        match TcpListener::bind(("127.0.0.1", p)) {
            Ok(l) => {
                PORT.store(p, Ordering::Relaxed);
                listener = Some(l);
                break;
            }
            Err(e) => last_err = format!("端口 {} 用不了：{}", p, e),
        }
    }
    save_cfg(&app);
    let Some(l) = listener else {
        if let Ok(mut e) = SERVER_ERR.lock() {
            *e = last_err;
        }
        return;
    };
    thread::spawn(move || {
        for s in l.incoming() {
            if let Ok(s) = s {
                thread::spawn(move || handle(s));
            }
        }
    });
}

fn respond(s: &mut TcpStream, code: u16, body: &str) {
    let reason = match code {
        200 => "OK",
        401 => "Unauthorized",
        404 => "Not Found",
        413 => "Payload Too Large",
        _ => "Bad Request",
    };
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        code,
        reason,
        body.as_bytes().len()
    );
    let _ = s.write_all(head.as_bytes());
    let _ = s.write_all(body.as_bytes());
    let _ = s.flush();
}

fn find_sub(h: &[u8], n: &[u8]) -> Option<usize> {
    h.windows(n.len()).position(|w| w == n)
}

fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let hex = |c: u8| -> Option<u8> { (c as char).to_digit(16).map(|d| d as u8) };
    let mut out: Vec<u8> = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn handle(mut s: TcpStream) {
    let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
    let mut buf: Vec<u8> = Vec::new();
    let mut tmp = [0u8; 4096];
    let head_end;
    loop {
        match s.read(&mut tmp) {
            Ok(0) => return,
            Ok(n) => buf.extend_from_slice(&tmp[..n]),
            Err(_) => return,
        }
        if let Some(p) = find_sub(&buf, b"\r\n\r\n") {
            head_end = p;
            break;
        }
        if buf.len() > 64 * 1024 {
            return respond(&mut s, 413, "{\"error\":\"header too large\"}");
        }
    }
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut lines = head.split("\r\n");
    let first = lines.next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("").to_uppercase();
    let target = parts.next().unwrap_or("/").to_string();
    let mut hdr: HashMap<String, String> = HashMap::new();
    for l in lines {
        if let Some((k, v)) = l.split_once(':') {
            hdr.insert(k.trim().to_lowercase(), v.trim().to_string());
        }
    }
    let (path, query) = match target.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (target.clone(), String::new()),
    };
    let mut q: HashMap<String, String> = HashMap::new();
    for kv in query.split('&') {
        if let Some((k, v)) = kv.split_once('=') {
            q.insert(pct_decode(k), pct_decode(v));
        }
    }
    // token
    let want = TOKEN.lock().map(|t| t.clone()).unwrap_or_default();
    let got = hdr
        .get("x-lele-token")
        .cloned()
        .or_else(|| hdr.get("authorization").map(|a| a.trim_start_matches("Bearer ").trim_start_matches("bearer ").trim().to_string()))
        .or_else(|| q.get("token").cloned())
        .unwrap_or_default();
    if want.is_empty() || got != want {
        return respond(&mut s, 401, "{\"error\":\"bad token\"}");
    }
    if method == "GET" && (path == "/ping" || path == "/") {
        return respond(&mut s, 200, "{\"ok\":true,\"app\":\"lele-pet\"}");
    }
    if method != "POST" || path != "/agent-event" {
        return respond(&mut s, 404, "{\"error\":\"not found\"}");
    }
    let len: usize = hdr.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    if len > 2 * 1024 * 1024 {
        return respond(&mut s, 413, "{\"error\":\"too large\"}");
    }
    // curl 大包会先等「100 Continue」
    if hdr.get("expect").map(|v| v.to_lowercase().contains("100-continue")).unwrap_or(false) {
        let _ = s.write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
    }
    let mut body: Vec<u8> = buf[head_end + 4..].to_vec();
    while body.len() < len {
        match s.read(&mut tmp) {
            Ok(0) => break,
            Ok(n) => body.extend_from_slice(&tmp[..n]),
            Err(_) => break,
        }
    }
    body.truncate(len);
    let v: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    if !v.is_object() {
        return respond(&mut s, 400, "{\"error\":\"body must be JSON object\"}");
    }
    let src_q = q.get("source").cloned();
    let ok = ingest(&v, src_q.as_deref());
    // 返回 {} ：Claude HTTP hook / Codex Stop hook 都把它当「没意见，照常继续」
    let _ = ok;
    respond(&mut s, 200, "{}");
}

fn sget(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(|x| x.as_str()).map(|x| x.to_string()).filter(|x| !x.is_empty())
}

fn clip(s: &str, n: usize) -> String {
    let t: String = s.chars().take(n).collect();
    if s.chars().count() > n {
        format!("{}…", t)
    } else {
        t
    }
}

/// 把各种格式归成一条事件；认不出的（比如 Claude 的 idle 提醒、SessionEnd）返回 false，什么都不做
fn ingest(v: &Value, src_q: Option<&str>) -> bool {
    // hooks 原样发来的 JSON 里 SessionStart 也有个 source 字段（startup/resume…），那不是来源：有 hook_event_name 时以网址里的 source 为准
    let is_hook = v.get("hook_event_name").is_some();
    let mut source = (if is_hook { src_q.map(|x| x.to_string()) } else { sget(v, "source").or_else(|| src_q.map(|x| x.to_string())) }).unwrap_or_default();
    let mut title = sget(v, "title");
    let mut message = sget(v, "message");
    let event: String;
    if let Some(e) = sget(v, "event") {
        if !matches!(e.as_str(), "start" | "thinking" | "approval" | "done" | "error") {
            return false;
        }
        event = e;
    } else if let Some(h) = sget(v, "hook_event_name") {
        if source.is_empty() {
            source = "claude".into();
        }
        let tool = sget(v, "tool_name").unwrap_or_default();
        event = match h.as_str() {
            "UserPromptSubmit" => {
                if title.is_none() {
                    title = sget(v, "prompt").map(|p| clip(&p, 60));
                }
                "start".into()
            }
            "SessionStart" | "PreToolUse" | "PostToolUse" | "PostToolBatch" | "PostToolUseFailure" | "SubagentStart" | "SubagentStop" | "PreCompact" | "PostCompact" => {
                if !tool.is_empty() {
                    message = Some(format!("在用 {}", tool));
                }
                "thinking".into()
            }
            "PermissionRequest" => {
                let cmd = v.get("tool_input").and_then(|t| t.get("command")).and_then(|c| c.as_str()).unwrap_or("");
                message = Some(if cmd.is_empty() { format!("要用 {}，等你点同意", tool) } else { format!("要运行：{}", clip(cmd, 80)) });
                "approval".into()
            }
            "Notification" => {
                let nt = sget(v, "notification_type").unwrap_or_default();
                if nt == "permission_prompt" || nt == "elicitation_dialog" || (nt.is_empty() && message.as_deref().map(|m| m.contains("permission")).unwrap_or(false)) {
                    "approval".into()
                } else {
                    return false;
                }
            }
            "Stop" => {
                message = sget(v, "last_assistant_message").map(|m| clip(&m, 4000)).or(message);
                "done".into()
            }
            "StopFailure" => {
                let e = sget(v, "error").unwrap_or_else(|| "unknown".into());
                let d = sget(v, "last_assistant_message").or_else(|| sget(v, "error_details")).unwrap_or_default();
                message = Some(clip(&format!("{} {}", e, d), 600));
                "error".into()
            }
            "Interrupt" => {
                message = Some("被中断了".into());
                "error".into()
            }
            _ => return false,
        };
    } else if sget(v, "type").as_deref() == Some("agent-turn-complete") {
        if source.is_empty() {
            source = "codex".into();
        }
        message = sget(v, "last-assistant-message").map(|m| clip(&m, 4000));
        if title.is_none() {
            title = v.get("input-messages").and_then(|a| a.as_array()).and_then(|a| a.last()).and_then(|x| x.as_str()).map(|x| clip(x, 60));
        }
        event = "done".into();
    } else {
        return false;
    }
    if source.is_empty() {
        source = "agent".into();
    }
    let task = sget(v, "task_id")
        .or_else(|| sget(v, "session_id"))
        .or_else(|| sget(v, "thread-id"))
        .or_else(|| sget(v, "session"))
        .unwrap_or_else(|| "default".into());
    let reported: Option<bool> = if !is_hook && sget(v, "event").is_some() { Some(true) } else { None };
    let rec = json!({
        "source": source,
        "task_id": task,
        "session": sget(v, "session").or_else(|| sget(v, "session_id")),
        "event": event,
        "title": title,
        "message": message,
        "cwd": sget(v, "cwd"),
        // 我们自己的格式（不是 hooks 原样转发）发来的 done/error：TRAE 宝 / WorkBuddy 桌面版做完回报走这条（桌宠要庆祝/提醒）
        "reported": reported,
    });
    push(rec);
    true
}

/// 更新（或新建）一条任务，发给所有窗口
fn push(rec: Value) {
    let source = rec.get("source").and_then(|x| x.as_str()).unwrap_or("agent").to_string();
    let task = rec.get("task_id").and_then(|x| x.as_str()).unwrap_or("default").to_string();
    let id = format!("{}:{}", source, task);
    let t = now_ms();
    let out = {
        let Ok(mut list) = TASKS.lock() else { return };
        let idx = list.iter().position(|x| x.get("id").and_then(|i| i.as_str()) == Some(id.as_str()));
        let mut cur = match idx {
            Some(i) => list.remove(i),
            None => json!({ "id": id, "source": source, "task_id": task, "started": t }),
        };
        if let (Some(o), Some(r)) = (cur.as_object_mut(), rec.as_object()) {
            for (k, v) in r {
                if !v.is_null() {
                    o.insert(k.clone(), v.clone());
                }
            }
            o.insert("at".into(), json!(t));
            // 新一轮开始：清掉上一轮的输出
            if r.get("event").and_then(|e| e.as_str()) == Some("start") && r.get("output").is_none() {
                o.remove("output");
                o.remove("code");
                o.insert("started".into(), json!(t));
            }
        }
        list.insert(0, cur.clone());
        list.truncate(30);
        cur
    };
    let app = APP.lock().ok().and_then(|a| a.clone());
    if let Some(app) = app {
        if out.get("event").and_then(|e| e.as_str()) == Some("approval") {
            notify_approval(&app, &out);
        }
        let _ = app.emit("agent-status", out);
    }
}

fn nice_name(src: &str) -> String {
    match src {
        "claude" | "claude-cli" | "claude-code" => "Claude Code".into(),
        "codex" | "codex-cli" => "Codex".into(),
        "trae" | "trae-gui" => "TRAE 宝".into(),
        "workbuddy" | "workbuddy-cli" | "codebuddy" => "WorkBuddy".into(),
        "workbuddy-gui" => "WorkBuddy 桌面版".into(),
        "dsh" | "dsh-cli" => "DeepSeek Harness".into(),
        s => s.to_string(),
    }
}

fn notify_approval(app: &AppHandle, rec: &Value) {
    use tauri_plugin_notification::NotificationExt;
    let src = rec.get("name").and_then(|x| x.as_str()).map(|x| x.to_string()).unwrap_or_else(|| nice_name(rec.get("source").and_then(|x| x.as_str()).unwrap_or("")));
    let msg = rec.get("message").and_then(|x| x.as_str()).or_else(|| rec.get("title").and_then(|x| x.as_str())).unwrap_or("在等你审批");
    let _ = app.notification().builder().title(format!("{} 等你审批", src)).body(clip(msg, 120)).show();
}

/* ───────── 命令 ───────── */

#[derive(Serialize)]
pub struct AgentInfo {
    port: u16,
    token: String,
    err: String,
    default_port: u16,
}

#[tauri::command]
pub fn agent_info() -> AgentInfo {
    AgentInfo {
        port: PORT.load(Ordering::Relaxed),
        token: TOKEN.lock().map(|t| t.clone()).unwrap_or_default(),
        err: SERVER_ERR.lock().map(|t| t.clone()).unwrap_or_default(),
        default_port: DEFAULT_PORT,
    }
}

#[tauri::command]
pub fn agent_token_reset(app: AppHandle) -> String {
    let t = rand_token();
    if let Ok(mut g) = TOKEN.lock() {
        *g = t.clone();
    }
    save_cfg(&app);
    t
}

#[tauri::command]
pub fn agent_tasks() -> Vec<Value> {
    TASKS.lock().map(|l| l.clone()).unwrap_or_default()
}

/// 清掉一条（id）或全部已经结束的（id 为空）
#[tauri::command]
pub fn agent_clear(app: AppHandle, id: Option<String>) {
    if let Ok(mut l) = TASKS.lock() {
        match id {
            Some(i) if !i.is_empty() => l.retain(|x| x.get("id").and_then(|v| v.as_str()) != Some(i.as_str())),
            _ => l.retain(|x| matches!(x.get("event").and_then(|v| v.as_str()), Some("start") | Some("thinking") | Some("approval") | Some("sent"))),
        }
    }
    let _ = app.emit("agent-status", json!({ "cleared": true }));
}

/// 自检 / 设置页「试一下」：不走网络，直接当作收到一条
#[tauri::command]
pub fn agent_fake_event(ev: Value) -> bool {
    ingest(&ev, None)
}

#[derive(Deserialize)]
pub struct CliTarget {
    /// claude-cli | codex-cli | workbuddy-cli | dsh-cli
    kind: String,
    name: String,
    cwd: String,
    #[serde(default)]
    cmd: String,
    #[serde(default)]
    extra: String,
    /// DeepSeek Harness：不带项目里的 hooks 桥接覆盖层
    #[serde(default)]
    nohooks: bool,
    /// 目标 id（任务里记下来，「接着做」找回同一个目标）
    #[serde(default)]
    id: String,
    /// 接着做：上一次拿到的会话号（空 = 新对话）
    #[serde(default)]
    resume: String,
}

/// 会话号只收字母数字和 - _ . :（Windows 上 .cmd 要经过 cmd.exe，别的字符一律不收）
fn safe_sid(s: &str) -> Option<String> {
    let t = s.trim();
    if t.is_empty() || t.len() > 200 || !t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' || c == ':') {
        return None;
    }
    Some(t.to_string())
}

/// 每种命令行目标：自动找的命令名（按顺序试）
fn cli_names(kind: &str) -> (&'static str, &'static [&'static str]) {
    match kind {
        "codex-cli" => ("codex", &["codex"]),
        "workbuddy-cli" => ("workbuddy", &["codebuddy", "cbc"]),
        "dsh-cli" => ("dsh", &["dsh"]),
        _ => ("claude", &["claude"]),
    }
}

/// 命令路径填的是 npx（npx / npx.cmd / …\npx.cmd）
fn is_npx(cmd: &str) -> bool {
    let c = cmd.trim().replace('\\', "/").to_lowercase();
    let f = c.rsplit('/').next().unwrap_or("");
    matches!(f, "npx" | "npx.cmd" | "npx.exe" | "npx.bat")
}

fn has_flag(extra: &[String], f: &str) -> bool {
    extra.iter().any(|a| a == f || a.starts_with(&format!("{}=", f)))
}

/// 项目里的 DeepSeek Harness 桥接覆盖层（设置 → 派活 写入的）
fn dsh_patch_of(cwd: &str) -> Option<String> {
    let c = cwd.trim();
    if c.is_empty() {
        return None;
    }
    let p = PathBuf::from(c).join(".dsh").join("lele-hooks.patch.yml");
    if p.is_file() {
        Some(p.to_string_lossy().to_string())
    } else {
        None
    }
}

/// 拼参数（不含命令本身）。内容一律从标准输入给。resume = 接着做时上一次的会话号（2026-12-13 加，各家写法按官方文档核对）
/// - claude：-p --output-format json [--resume 会话号] [额外]（json 里有 session_id）
/// - codex：exec --json [额外] [resume 会话号] -（--json 的 thread.started 里有 thread_id；-C/--sandbox 这类要写在 resume 前面）
/// - workbuddy：-p --output-format json --permission-mode acceptEdits [--resume 会话号] [额外]（额外里自己写了 --permission-mode / --output-format 就不加我们的）
/// - dsh：[--no @deepseek-ai/dsh（npx 方式，不自动下载）] [--patch 覆盖层] --profile headless --permission-mode workspace-write --json [--session-id 会话号] [额外] -
///   （--json 的 session 事件里有 sessionId；--session-id 是 headless 的续接参数，没有 --resume）
pub fn build_args(kind: &str, extra: &str, via_npx: bool, patch: Option<&str>, resume: Option<&str>) -> Vec<String> {
    let ex: Vec<String> = extra.split_whitespace().map(|a| a.to_string()).collect();
    let mut a: Vec<String> = Vec::new();
    match kind {
        "codex-cli" => {
            a.push("exec".into());
            if !has_flag(&ex, "--json") {
                a.push("--json".into());
            }
            a.extend(ex);
            if let Some(r) = resume {
                a.push("resume".into());
                a.push(r.to_string());
            }
            a.push("-".into());
        }
        "workbuddy-cli" => {
            a.push("-p".into());
            if !has_flag(&ex, "--output-format") {
                a.push("--output-format".into());
                a.push("json".into());
            }
            if !has_flag(&ex, "--permission-mode") {
                a.push("--permission-mode".into());
                a.push("acceptEdits".into());
            }
            if let Some(r) = resume {
                a.push("--resume".into());
                a.push(r.to_string());
            }
            a.extend(ex);
        }
        "dsh-cli" => {
            if via_npx {
                a.push("--no".into());
                a.push("@deepseek-ai/dsh".into());
            }
            if let Some(p) = patch {
                a.push("--patch".into());
                a.push(p.to_string());
            }
            a.push("--profile".into());
            a.push("headless".into());
            if !has_flag(&ex, "--permission-mode") {
                a.push("--permission-mode".into());
                a.push("workspace-write".into());
            }
            if !has_flag(&ex, "--json") {
                a.push("--json".into());
            }
            if let Some(r) = resume {
                a.push("--session-id".into());
                a.push(r.to_string());
            }
            a.extend(ex);
            a.push("-".into());
        }
        _ => {
            a.push("-p".into());
            if !has_flag(&ex, "--output-format") {
                a.push("--output-format".into());
                a.push("json".into());
            }
            if let Some(r) = resume {
                a.push("--resume".into());
                a.push(r.to_string());
            }
            a.extend(ex);
        }
    }
    a
}

/// 把命令行的标准输出整理成给她看的文字，顺便取会话号（接着做用）和是否出错。
/// 认不出格式（她自己在额外参数里改了输出格式、或者版本太旧）就原样给，没有会话号
pub fn parse_output(kind: &str, args: &[String], out: &str) -> (String, Option<String>, bool) {
    let pair = |a: &str, b: &str| args.windows(2).any(|w| w[0] == a && w[1] == b);
    let flag = |a: &str| args.iter().any(|x| x == a);
    let lines: Vec<Value> = out.lines().filter_map(|l| serde_json::from_str::<Value>(l.trim()).ok()).filter(|v| v.is_object()).collect();
    match kind {
        "claude-cli" | "workbuddy-cli" if pair("--output-format", "json") => {
            let v = serde_json::from_str::<Value>(out.trim())
                .ok()
                .filter(|v| v.is_object())
                .or_else(|| lines.iter().rev().find(|v| v.get("type").and_then(|t| t.as_str()) == Some("result")).cloned());
            let Some(v) = v else { return (out.to_string(), None, false) };
            let sid = sget(&v, "session_id");
            let is_err = v.get("is_error").and_then(|x| x.as_bool()).unwrap_or(false);
            match v.get("result").and_then(|x| x.as_str()) {
                Some(r) => (r.to_string(), sid, is_err),
                None => (out.to_string(), sid, is_err),
            }
        }
        "codex-cli" if flag("--json") => {
            if lines.is_empty() {
                return (out.to_string(), None, false);
            }
            let mut sid: Option<String> = None;
            let mut text: Option<String> = None;
            let mut failed: Option<String> = None;
            let mut last_err: Option<String> = None;
            for v in &lines {
                match v.get("type").and_then(|x| x.as_str()).unwrap_or("") {
                    "thread.started" => {
                        if sid.is_none() {
                            sid = sget(v, "thread_id");
                        }
                    }
                    "item.completed" => {
                        if let Some(it) = v.get("item") {
                            if it.get("type").and_then(|x| x.as_str()) == Some("agent_message") {
                                if let Some(t) = it.get("text").and_then(|x| x.as_str()) {
                                    text = Some(t.to_string());
                                }
                            }
                        }
                    }
                    "turn.failed" => {
                        let m = v.get("error").and_then(|e| e.get("message")).and_then(|m| m.as_str()).unwrap_or("这一轮失败了");
                        failed = Some(m.to_string());
                    }
                    "error" => {
                        last_err = sget(v, "message");
                    }
                    _ => {}
                }
            }
            let is_err = failed.is_some();
            let shown = match (&text, &failed) {
                (Some(t), None) => t.clone(),
                (Some(t), Some(f)) => format!("{}\n\n出错：{}", t, f),
                (None, Some(f)) => format!("出错：{}", f),
                (None, None) => last_err.map(|e| format!("出错：{}", e)).unwrap_or_default(),
            };
            (shown, sid, is_err)
        }
        "dsh-cli" if flag("--json") => {
            if lines.is_empty() {
                return (out.to_string(), None, false);
            }
            let mut sid: Option<String> = None;
            let mut text: Option<String> = None;
            let mut is_err = false;
            for v in &lines {
                match v.get("type").and_then(|x| x.as_str()).unwrap_or("") {
                    "session" => {
                        if sid.is_none() {
                            sid = sget(v, "sessionId");
                        }
                    }
                    "text" => {
                        if let Some(t) = v.get("text").and_then(|x| x.as_str()) {
                            text = Some(t.to_string());
                        }
                    }
                    "final" => {
                        if sid.is_none() {
                            sid = sget(v, "sessionId");
                        }
                        if let Some(t) = v.get("text").and_then(|x| x.as_str()) {
                            if !t.trim().is_empty() {
                                text = Some(t.to_string());
                            }
                        }
                        if v.get("reason").and_then(|r| r.get("error")).map(|e| !e.is_null()).unwrap_or(false) {
                            is_err = true;
                        }
                    }
                    _ => {}
                }
            }
            (text.unwrap_or_default(), sid, is_err)
        }
        _ => (out.to_string(), None, false),
    }
}

/// 自检用：拿一段样例输出试解析（不跑命令）
#[tauri::command]
pub fn agent_parse_output(kind: String, args: Vec<String>, stdout: String) -> Value {
    let (text, sid, is_err) = parse_output(&kind, &args, &stdout);
    json!({ "text": text, "session": sid, "is_err": is_err })
}

/// 设置页和自检用：这个目标真正会跑的命令（找不到命令时第一项是命令名）
#[tauri::command]
pub fn agent_cli_preview(target: CliTarget) -> Vec<String> {
    let (_, names) = cli_names(&target.kind);
    let via_npx = target.kind == "dsh-cli" && is_npx(&target.cmd);
    let exe = if target.cmd.trim().is_empty() { names[0].to_string() } else { target.cmd.trim().to_string() };
    let patch = if target.kind == "dsh-cli" && !target.nohooks { dsh_patch_of(&target.cwd) } else { None };
    let resume = safe_sid(&target.resume);
    let mut v = vec![exe];
    v.extend(build_args(&target.kind, &target.extra, via_npx, patch.as_deref(), resume.as_deref()));
    v
}

#[derive(Serialize)]
pub struct CliCheck {
    /// 找到的命令完整路径
    path: Option<String>,
    /// 用的是哪个名字（codebuddy / cbc / dsh / npx …）
    via: String,
    /// dsh 没装时：有没有 npx（路径）
    npx: Option<String>,
    /// node --version（dsh / WorkBuddy 要看版本）
    node: Option<String>,
}

fn node_version() -> Option<String> {
    let mut c = std::process::Command::new(if cfg!(windows) { "node.exe" } else { "node" });
    c.arg("--version");
    hidden(&mut c);
    let o = c.output().ok()?;
    let s = String::from_utf8_lossy(&o.stdout).trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

/// 「检查命令」：claude / codex / codebuddy·cbc / dsh（没有 dsh 时看看有没有 npx）
#[tauri::command]
pub fn agent_check(kind: String, cmd: Option<String>) -> CliCheck {
    let (_, names) = cli_names(&kind);
    let cmd = cmd.unwrap_or_default();
    let mut via = String::new();
    let mut path = None;
    if !cmd.trim().is_empty() {
        path = agent_which(String::new(), Some(cmd.clone()));
        via = if kind == "dsh-cli" && is_npx(&cmd) { "npx".into() } else { cmd.trim().to_string() };
    } else {
        for n in names {
            if let Some(p) = agent_which(n.to_string(), None) {
                path = Some(p);
                via = n.to_string();
                break;
            }
        }
    }
    let npx = if kind == "dsh-cli" && path.is_none() { agent_which("npx".into(), None) } else { None };
    let node = if kind == "dsh-cli" || kind == "workbuddy-cli" { node_version() } else { None };
    CliCheck { path, via, npx, node }
}

fn hidden(c: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let _ = c;
}

/// 找命令：设置里填了路径就用它；没填就 where / which。返回完整路径，找不到返回 None
#[tauri::command]
pub fn agent_which(name: String, path: Option<String>) -> Option<String> {
    let mut name = name;
    if let Some(p) = path.filter(|p| !p.trim().is_empty()) {
        let t = p.trim();
        // 只填了名字（例：npx、cbc）：当作命令名去找
        if !t.contains('/') && !t.contains('\\') {
            name = t.trim_end_matches(".cmd").trim_end_matches(".exe").to_string();
        } else {
            let pb = PathBuf::from(t);
            return if pb.is_file() { Some(pb.to_string_lossy().to_string()) } else { None };
        }
    }
    if !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return None;
    }
    #[cfg(windows)]
    let mut c = std::process::Command::new("where");
    #[cfg(not(windows))]
    let mut c = std::process::Command::new("which");
    c.arg(&name);
    hidden(&mut c);
    let out = c.output().ok()?;
    let s = String::from_utf8_lossy(&out.stdout).to_string();
    let all: Vec<String> = s.lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect();
    if cfg!(windows) {
        // npm 会装 claude（sh 脚本）、claude.cmd、claude.ps1：只要能直接跑的
        let pick = all.iter().find(|l| {
            let x = l.to_lowercase();
            x.ends_with(".exe") || x.ends_with(".cmd") || x.ends_with(".bat")
        });
        pick.cloned()
    } else {
        all.first().cloned()
    }
}

#[tauri::command]
pub fn agent_run_cli(target: CliTarget, prompt: String) -> Result<String, String> {
    let (base, names) = cli_names(&target.kind);
    let found = if target.cmd.trim().is_empty() {
        names.iter().find_map(|n| agent_which(n.to_string(), None))
    } else {
        agent_which(names[0].to_string(), Some(target.cmd.clone()))
    };
    let exe = found.ok_or_else(|| {
        if target.cmd.trim().is_empty() {
            format!("NOTFOUND:{}", base)
        } else {
            format!("设置里填的命令路径不存在：{}", target.cmd.trim())
        }
    })?;
    let via_npx = target.kind == "dsh-cli" && is_npx(&target.cmd);
    let cwd = PathBuf::from(target.cwd.trim());
    if target.cwd.trim().is_empty() || !cwd.is_dir() {
        return Err(format!("项目文件夹不存在：{}（设置 → 派活 里改）", target.cwd.trim()));
    }
    let id = format!("run{}", now_ms());
    let src = target.kind.clone();
    let patch = if target.kind == "dsh-cli" && !target.nohooks { dsh_patch_of(&target.cwd) } else { None };
    if !target.resume.trim().is_empty() && safe_sid(&target.resume).is_none() {
        return Err("这个任务的会话号格式不对，接不上（可以点「派活」开个新对话）".into());
    }
    let resume = safe_sid(&target.resume);
    let args = build_args(&target.kind, &target.extra, via_npx, patch.as_deref(), resume.as_deref());
    let args2 = args.clone();
    let kind2 = target.kind.clone();
    let mut c = std::process::Command::new(&exe);
    c.args(&args)
        .current_dir(&cwd)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    hidden(&mut c);
    let mut child = c.spawn().map_err(|e| format!("启动 {} 失败：{}", exe, e))?;
    if let Some(mut si) = child.stdin.take() {
        let p = prompt.clone();
        thread::spawn(move || {
            let _ = si.write_all(p.as_bytes());
            // 写完就关掉，命令才知道内容结束了
        });
    }
    if let Ok(mut m) = PIDS.lock() {
        m.get_or_insert_with(HashMap::new).insert(id.clone(), child.id());
    }
    let title = if resume.is_some() { format!("↩ {}", clip(&prompt, 58)) } else { clip(&prompt, 60) };
    push(json!({
        "source": src.clone(), "task_id": id.clone(), "event": "start", "name": target.name.clone(), "ours": true,
        "title": title, "prompt": clip(&prompt, 2000), "cwd": cwd.to_string_lossy().to_string(),
        "message": format!("{} {}", exe, args.join(" ")),
        "target": target.id.clone(), "kind": target.kind.clone(), "session": resume.clone(), "resumed": resume.is_some(),
    }));
    let id2 = id.clone();
    thread::spawn(move || {
        let mut so = child.stdout.take();
        let se = child.stderr.take();
        let et = thread::spawn(move || {
            let mut b = Vec::new();
            if let Some(mut e) = se {
                let _ = e.read_to_end(&mut b);
            }
            b
        });
        let mut ob = Vec::new();
        if let Some(o) = so.as_mut() {
            let _ = o.read_to_end(&mut ob);
        }
        let eb = et.join().unwrap_or_default();
        let code = child.wait().ok().and_then(|s| s.code()).unwrap_or(-1);
        if let Ok(mut m) = PIDS.lock() {
            if let Some(m) = m.as_mut() {
                m.remove(&id2);
            }
        }
        let out = String::from_utf8_lossy(&ob).to_string();
        let err = String::from_utf8_lossy(&eb).to_string();
        let tail: String = {
            let n = err.chars().count();
            err.chars().skip(n.saturating_sub(3000)).collect()
        };
        // json 输出：取结果文字给她看、取会话号（接着做用）、is_error 当出错
        let (out, sid, is_err) = parse_output(&kind2, &args2, &out);
        let first = out.lines().find(|l| !l.trim().is_empty()).unwrap_or("").to_string();
        let ev = if code == 0 && !is_err { "done" } else { "error" };
        let old_dsh = kind2 == "dsh-cli" && code != 0 && (err.contains("--json") || err.contains("--session-id")) && err.to_lowercase().contains("unknown option");
        let msg = if old_dsh {
            "DeepSeek Harness 版本太旧（不认 --json / --session-id）：在 PowerShell 运行 npm install -g @deepseek-ai/dsh@latest 升级后再派".to_string()
        } else if code == 0 && !is_err {
            clip(&first, 120)
        } else if code == 0 {
            clip(&format!("出错：{}", first), 120)
        } else {
            format!("退出码 {}", code)
        };
        push(json!({
            "source": src, "task_id": id2, "event": ev,
            "output": clip(&out, 40000), "stderr": tail, "code": code,
            "message": msg, "session": sid,
        }));
    });
    Ok(id)
}

#[tauri::command]
pub fn agent_stop(id: String) -> bool {
    let pid = PIDS.lock().ok().and_then(|m| m.as_ref().and_then(|m| m.get(&id).copied()));
    let Some(pid) = pid else { return false };
    #[cfg(windows)]
    {
        let mut c = std::process::Command::new("taskkill");
        c.args(["/PID", &pid.to_string(), "/T", "/F"]);
        hidden(&mut c);
        return c.status().map(|s| s.success()).unwrap_or(false);
    }
    #[cfg(not(windows))]
    {
        return std::process::Command::new("kill").arg(pid.to_string()).status().map(|s| s.success()).unwrap_or(false);
    }
}

#[tauri::command]
pub fn open_folder(path: String) -> Result<(), String> {
    let p = PathBuf::from(path.trim());
    if !p.exists() {
        return Err(format!("文件夹不存在：{}", path));
    }
    #[cfg(windows)]
    let r = std::process::Command::new("explorer.exe").arg(&p).spawn();
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(&p).spawn();
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(&p).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

fn hook_path_ok(p: &str) -> bool {
    let x = p.replace('\\', "/").to_lowercase();
    x.ends_with("/.claude/settings.local.json")
        || x.ends_with("/.codex/hooks.json")
        || x.ends_with("/.codebuddy/settings.local.json")
        || x.ends_with("/.dsh/lele-hooks.json")
        || x.ends_with("/.dsh/lele-hooks.patch.yml")
}

/// 只读/写项目里的 .claude/settings.local.json 和 .codex/hooks.json（别的路径一律拒绝）
#[tauri::command]
pub fn agent_read_text(path: String) -> Result<Option<String>, String> {
    if !hook_path_ok(&path) {
        return Err("只能读项目里的 hooks 配置（.claude / .codex / .codebuddy / .dsh 里那几个文件）".into());
    }
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Ok(None);
    }
    fs::read_to_string(&p).map(Some).map_err(|e| e.to_string())
}

/// 写之前先备份成 同名.lele-bak-时间戳；返回备份路径（原来没有这个文件就返回空）
#[tauri::command]
pub fn agent_write_text(path: String, content: String) -> Result<String, String> {
    if !hook_path_ok(&path) {
        return Err("只能写项目里的 hooks 配置（.claude / .codex / .codebuddy / .dsh 里那几个文件）".into());
    }
    let p = PathBuf::from(&path);
    if let Some(d) = p.parent() {
        fs::create_dir_all(d).map_err(|e| e.to_string())?;
    }
    let mut bak = String::new();
    if p.exists() {
        let b = format!("{}.lele-bak-{}", path, now_ms() / 1000);
        fs::copy(&p, &b).map_err(|e| format!("备份失败，没写：{}", e))?;
        bak = b;
    }
    fs::write(&p, content).map_err(|e| e.to_string())?;
    Ok(bak)
}

/* ───────── TRAE 宝（Windows 图形界面：粘贴发送） ───────── */

#[derive(Serialize, Clone)]
pub struct TraeWin {
    id: i64,
    title: String,
    app: String,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}

#[tauri::command]
pub fn trae_find(procs: String, title: String) -> Option<TraeWin> {
    trae::find(&procs, &title)
}

/// 校准：返回鼠标现在相对 TRAE 窗口左上角的比例 (fx, fy)
#[tauri::command]
pub fn trae_calib(procs: String, title: String) -> Result<(f64, f64), String> {
    trae::calib(&procs, &title)
}

/// 列出所有匹配进程名的窗口（设置页「列出当前 TRAE 窗口」：给不同窗口建不同目标）
#[tauri::command]
pub fn trae_list(procs: String) -> Vec<TraeWin> {
    trae::list(&procs)
}

/// 粘贴发出去之后记一条任务。wait = 内容末尾带了「做完回报」说明：先是「已发送」，等它 POST done/error 回来再变
fn push_gui_sent(src: &str, tid: &str, nm: &str, wait: bool, target: &str, wtitle: &str, what: &str) {
    let msg = if wait {
        format!("等 {} 做完回报（要在它那边允许运行终端命令）", nm)
    } else {
        format!("{} 没有进度回传，去它窗口里看做得怎么样", nm)
    };
    let title = if what.trim().is_empty() { format!("已派给 {}", nm) } else { clip(what.trim(), 60) };
    let ev = if wait { "sent" } else { "done" };
    push(json!({
        "source": src, "task_id": tid, "event": ev, "name": nm, "ours": true, "gui": true, "wait": wait,
        "title": title, "message": msg, "target": target, "wtitle": wtitle, "prompt": clip(what, 2000),
    }));
}

/// tid：这次任务的 id（回报命令里也是它）；target：目标 id；wait：末尾带了回报说明；what：她写的内容（不含回报说明，任务卡显示用）
#[tauri::command]
pub async fn trae_send(
    procs: String,
    title: String,
    fx: f64,
    fy: f64,
    text: String,
    name: Option<String>,
    source: Option<String>,
    tid: Option<String>,
    target: Option<String>,
    wait: Option<bool>,
    what: Option<String>,
) -> Result<String, String> {
    let r = tauri::async_runtime::spawn_blocking(move || trae::send(&procs, &title, fx, fy, &text)).await.map_err(|e| e.to_string())?;
    if let Ok(wt) = &r {
        let src = source.filter(|s| !s.is_empty()).unwrap_or_else(|| "trae".into());
        let nm = name.filter(|s| !s.is_empty()).unwrap_or_else(|| nice_name(&src));
        let tid = tid.filter(|s| !s.is_empty()).unwrap_or_else(|| format!("send{}", now_ms()));
        push_gui_sent(&src, &tid, &nm, wait.unwrap_or(false), &target.unwrap_or_default(), wt, &what.unwrap_or_default());
    }
    r
}

/// 自检用：不真的粘贴，直接记一条「已发送、等回报」的任务
#[tauri::command]
pub fn agent_fake_sent(source: String, tid: String, name: String, target: Option<String>) -> bool {
    push_gui_sent(&source, &tid, &name, true, &target.unwrap_or_default(), "smoke window", "冒烟测试：等回报");
    true
}

#[cfg(not(windows))]
mod trae {
    use super::TraeWin;
    pub fn find(_p: &str, _t: &str) -> Option<TraeWin> {
        None
    }
    pub fn calib(_p: &str, _t: &str) -> Result<(f64, f64), String> {
        Err("TRAE 宝派活目前只支持 Windows".into())
    }
    pub fn send(_p: &str, _t: &str, _x: f64, _y: f64, _s: &str) -> Result<String, String> {
        Err("TRAE 宝派活目前只支持 Windows".into())
    }
    pub fn list(_p: &str) -> Vec<TraeWin> {
        Vec::new()
    }
}

#[cfg(windows)]
mod trae {
    use super::TraeWin;
    use std::thread;
    use std::time::Duration;
    use windows_sys::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM, POINT, RECT};
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT, KEYEVENTF_KEYUP, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEINPUT, VK_CONTROL,
        VK_MENU, VK_RETURN,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetCursorPos, GetForegroundWindow, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetCursorPos,
        SetForegroundWindow, ShowWindow, SW_RESTORE,
    };

    unsafe extern "system" fn collect(h: HWND, lp: LPARAM) -> BOOL {
        let v = &mut *(lp as *mut Vec<isize>);
        v.push(h as isize);
        1
    }

    fn exe_of(h: HWND) -> String {
        unsafe {
            let mut pid = 0u32;
            GetWindowThreadProcessId(h, &mut pid);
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

    fn title_of(h: HWND) -> String {
        let mut buf = [0u16; 512];
        let n = unsafe { GetWindowTextW(h, buf.as_mut_ptr(), 512) };
        String::from_utf16_lossy(&buf[..n.max(0) as usize])
    }

    fn rect_of(h: HWND) -> Option<(i32, i32, i32, i32)> {
        let mut r: RECT = unsafe { std::mem::zeroed() };
        if unsafe { GetWindowRect(h, &mut r) } == 0 {
            return None;
        }
        Some((r.left, r.top, r.right - r.left, r.bottom - r.top))
    }

    /// procs：进程名，逗号分开（例 Trae.exe, Trae CN.exe）；title：窗口标题里要有的字（空 = 不看标题）
    fn matches(h: HWND, procs: &[String], title: &str) -> bool {
        unsafe {
            if IsWindowVisible(h) == 0 {
                return false;
            }
        }
        let t = title_of(h);
        if t.trim().is_empty() {
            return false;
        }
        let exe = exe_of(h).to_lowercase();
        let pok = procs.is_empty() || procs.iter().any(|p| exe == *p || exe == format!("{}.exe", p));
        let tok = title.trim().is_empty() || t.to_lowercase().contains(&title.trim().to_lowercase());
        // 两个都没填就不找（不然会随便抓一个窗口）
        if procs.is_empty() && title.trim().is_empty() {
            return false;
        }
        pok && tok
    }

    fn parse_procs(p: &str) -> Vec<String> {
        p.split(|c| c == ',' || c == '，' || c == ';').map(|x| x.trim().to_lowercase()).filter(|x| !x.is_empty()).collect()
    }

    fn find_h(procs: &str, title: &str) -> Option<HWND> {
        let ps = parse_procs(procs);
        let mut hs: Vec<isize> = Vec::new();
        unsafe {
            EnumWindows(Some(collect), &mut hs as *mut Vec<isize> as LPARAM);
        }
        let mut best: Option<(HWND, i64)> = None;
        for raw in hs {
            let h = raw as HWND;
            if !matches(h, &ps, title) {
                continue;
            }
            let area = rect_of(h).map(|(_, _, w, hh)| (w as i64) * (hh as i64)).unwrap_or(0);
            let minimized = unsafe { IsIconic(h) } != 0;
            // 最小化的也算（发送时先还原），但同进程有正常窗口时优先最大的那个
            let score = if minimized { 1 } else { area.max(2) };
            if best.map(|(_, s)| score > s).unwrap_or(true) {
                best = Some((h, score));
            }
        }
        best.map(|(h, _)| h)
    }

    /// 所有匹配进程名的可见窗口（标题去重，大的在前）
    pub fn list(procs: &str) -> Vec<TraeWin> {
        let ps = parse_procs(procs);
        if ps.is_empty() {
            return Vec::new();
        }
        let mut hs: Vec<isize> = Vec::new();
        unsafe {
            EnumWindows(Some(collect), &mut hs as *mut Vec<isize> as LPARAM);
        }
        let mut out: Vec<TraeWin> = Vec::new();
        for raw in hs {
            let h = raw as HWND;
            if !matches(h, &ps, "") {
                continue;
            }
            let t = title_of(h);
            if out.iter().any(|w| w.title == t) {
                continue;
            }
            let (x, y, w, hh) = rect_of(h).unwrap_or((0, 0, 0, 0));
            out.push(TraeWin { id: h as isize as i64, title: t, app: exe_of(h), x, y, w, h: hh });
        }
        out.sort_by(|a, b| ((b.w as i64) * (b.h as i64)).cmp(&((a.w as i64) * (a.h as i64))));
        out.truncate(20);
        out
    }

    pub fn find(procs: &str, title: &str) -> Option<TraeWin> {
        let h = find_h(procs, title)?;
        let (x, y, w, hh) = rect_of(h).unwrap_or((0, 0, 0, 0));
        Some(TraeWin { id: h as isize as i64, title: title_of(h), app: exe_of(h), x, y, w, h: hh })
    }

    pub fn calib(procs: &str, title: &str) -> Result<(f64, f64), String> {
        let h = find_h(procs, title).ok_or("没找到 TRAE 窗口")?;
        if unsafe { IsIconic(h) } != 0 {
            return Err("TRAE 窗口是最小化的，先把它打开再校准".into());
        }
        let (x, y, w, hh) = rect_of(h).ok_or("读不到 TRAE 窗口位置")?;
        let mut p = POINT { x: 0, y: 0 };
        if unsafe { GetCursorPos(&mut p) } == 0 {
            return Err("读不到鼠标位置".into());
        }
        if w <= 0 || hh <= 0 || p.x < x || p.y < y || p.x > x + w || p.y > y + hh {
            return Err("鼠标不在 TRAE 窗口里面，再试一次：5 秒内把鼠标放到 TRAE 宝的输入框上".into());
        }
        Ok(((p.x - x) as f64 / w as f64, (p.y - y) as f64 / hh as f64))
    }

    fn key(vk: u16, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0 } },
        }
    }
    fn mouse(flags: u32) -> INPUT {
        INPUT { r#type: INPUT_MOUSE, Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: 0, dy: 0, mouseData: 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } }
    }
    fn send_inputs(v: &[INPUT]) {
        unsafe {
            SendInput(v.len() as u32, v.as_ptr(), std::mem::size_of::<INPUT>() as i32);
        }
    }
    fn same_proc(a: HWND, b: HWND) -> bool {
        let (mut pa, mut pb) = (0u32, 0u32);
        unsafe {
            GetWindowThreadProcessId(a, &mut pa);
            GetWindowThreadProcessId(b, &mut pb);
        }
        pa != 0 && pa == pb
    }

    pub fn send(procs: &str, title: &str, fx: f64, fy: f64, text: &str) -> Result<String, String> {
        if !(0.0..=1.0).contains(&fx) || !(0.0..=1.0).contains(&fy) || (fx == 0.0 && fy == 0.0) {
            return Err("还没校准 TRAE 宝的输入框位置（设置 → 派活 → 校准输入框位置）".into());
        }
        let h = find_h(procs, title).ok_or("没找到 TRAE 窗口")?;
        let mut cb = arboard::Clipboard::new().map_err(|e| format!("打不开剪贴板：{}", e))?;
        let old = cb.get_text().ok();
        cb.set_text(text.to_string()).map_err(|e| format!("写不进剪贴板：{}", e))?;
        let restore = |cb: &mut arboard::Clipboard| {
            thread::sleep(Duration::from_millis(1000));
            match &old {
                Some(t) => {
                    let _ = cb.set_text(t.clone());
                }
                None => {
                    let _ = cb.clear();
                }
            }
        };
        unsafe {
            if IsIconic(h) != 0 {
                ShowWindow(h, SW_RESTORE);
                thread::sleep(Duration::from_millis(300));
            }
            // 按一下 Alt 再切前台：Windows 才肯把别的程序换到前面
            send_inputs(&[key(VK_MENU, false), key(VK_MENU, true)]);
            SetForegroundWindow(h);
        }
        thread::sleep(Duration::from_millis(350));
        let fg = unsafe { GetForegroundWindow() };
        if fg != h && !same_proc(fg, h) {
            restore(&mut cb);
            return Err("没能把 TRAE 切到前台，已中止（没有粘贴）".into());
        }
        let (x, y, w, hh) = rect_of(h).ok_or("读不到 TRAE 窗口位置")?;
        let px = x + (fx * w as f64).round() as i32;
        let py = y + (fy * hh as f64).round() as i32;
        let mut was = POINT { x: 0, y: 0 };
        unsafe {
            GetCursorPos(&mut was);
            SetCursorPos(px, py);
        }
        thread::sleep(Duration::from_millis(60));
        send_inputs(&[mouse(MOUSEEVENTF_LEFTDOWN), mouse(MOUSEEVENTF_LEFTUP)]);
        thread::sleep(Duration::from_millis(250));
        // 粘贴前再确认一次前台还是 TRAE
        let fg2 = unsafe { GetForegroundWindow() };
        if fg2 != h && !same_proc(fg2, h) {
            unsafe {
                SetCursorPos(was.x, was.y);
            }
            restore(&mut cb);
            return Err("点输入框后前台不是 TRAE 了，已中止（没有粘贴）".into());
        }
        send_inputs(&[key(VK_CONTROL, false), key(0x56, false), key(0x56, true), key(VK_CONTROL, true)]);
        thread::sleep(Duration::from_millis(300));
        send_inputs(&[key(VK_RETURN, false), key(VK_RETURN, true)]);
        unsafe {
            SetCursorPos(was.x, was.y);
        }
        restore(&mut cb);
        Ok(title_of(h))
    }
}
