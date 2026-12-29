pub mod java;
pub mod native;
pub mod python;
pub mod sql;
pub mod win_limits;

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

pub const MAX_OUTPUT_BYTES: usize = 5 * 1024 * 1024; // 5 MB

/// Sanitize a relative sandbox path (allowing nested subdirectories like
/// `danhsachsinhvien1/SinhVien.java` or `vn/edu/ptit/Invoice.java`), rejecting
/// absolute paths, drive prefixes, NUL bytes, and `..` traversal segments.
pub fn sanitize_sandbox_rel_path(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return None;
    }
    if trimmed.starts_with('/') || trimmed.starts_with('\\') {
        return None;
    }
    let normalized = trimmed.replace('\\', "/");
    let mut out = PathBuf::new();
    for seg in normalized.split('/') {
        let s = seg.trim();
        if s.is_empty() || s == "." {
            continue;
        }
        if s == ".." || s.contains(':') {
            return None;
        }
        out.push(s);
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

pub fn b64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i];
        let b1 = if i + 1 < input.len() { input[i + 1] } else { 0 };
        let b2 = if i + 2 < input.len() { input[i + 2] } else { 0 };
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if i + 1 < input.len() {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < input.len() {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

pub fn b64_decode(input: &str) -> Vec<u8> {
    fn val(b: u8) -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    let mut buf = [0u8; 4];
    let mut n = 0usize;
    for &b in bytes {
        if b == b'=' {
            break;
        }
        if let Some(v) = val(b) {
            buf[n] = v;
            n += 1;
            if n == 4 {
                out.push((buf[0] << 2) | (buf[1] >> 4));
                out.push((buf[1] << 4) | (buf[2] >> 2));
                out.push((buf[2] << 6) | buf[3]);
                n = 0;
            }
        }
    }
    if n == 2 {
        out.push((buf[0] << 2) | (buf[1] >> 4));
    } else if n == 3 {
        out.push((buf[0] << 2) | (buf[1] >> 4));
        out.push((buf[1] << 4) | (buf[2] >> 2));
    }
    out
}

#[derive(Debug, Clone, Default)]
pub struct JudgeOptions<'a> {
    pub fixed_main_code: Option<&'a str>,
    pub fixed_main_mode: &'a str,
    pub preset_files: &'a [crate::models::PresetFileDto],
}

/// Restrict an imported/problem `input_filename` to a safe relative path inside the sandbox.
/// Strips drive letters, root slashes, and `..` traversal segments; defaults to `"DATA.in"`.
pub fn sanitize_sandbox_filename(raw: Option<&str>) -> String {
    let candidate = raw.map(str::trim).unwrap_or("");
    if candidate.is_empty() {
        return "DATA.in".to_string();
    }
    let normalized = candidate.replace('\\', "/");
    let mut parts: Vec<&str> = Vec::new();
    for seg in normalized.split('/') {
        let s = seg.trim();
        if s.is_empty() || s == "." || s == ".." || s.contains(':') || s.contains('\0') {
            continue;
        }
        parts.push(s);
    }
    if parts.is_empty() {
        "DATA.in".to_string()
    } else {
        parts.join("/")
    }
}

pub struct TempSandboxDir {
    pub path: PathBuf,
}

impl TempSandboxDir {
    pub fn create(sandbox_root: &Path) -> std::io::Result<Self> {
        let dir = sandbox_root.join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&dir)?;
        Ok(Self { path: dir })
    }
}

impl Drop for TempSandboxDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

#[derive(Debug, Clone)]
pub struct ProcessRunOutput {
    pub timed_out: bool,
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub runtime_ms: i64,
    pub memory_kb: Option<i64>,
    pub truncated: bool,
}

pub(crate) async fn read_capped<R: tokio::io::AsyncRead + Unpin>(
    mut reader: R,
    limit: usize,
) -> (Vec<u8>, bool) {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    let mut truncated = false;
    loop {
        match reader.read(&mut chunk).await {
            Ok(0) => break,
            Ok(n) => {
                if buf.len() < limit {
                    let take = (limit - buf.len()).min(n);
                    buf.extend_from_slice(&chunk[..take]);
                    if take < n {
                        truncated = true;
                    }
                } else {
                    truncated = true;
                }
            }
            Err(_) => break,
        }
    }
    (buf, truncated)
}

async fn kill_process_tree(pid: Option<u32>) {
    if let Some(pid) = pid {
        #[cfg(windows)]
        {
            let _ = Command::new("taskkill")
                .args(["/F", "/T", "/PID", &pid.to_string()])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .await;
        }
    }
}

pub async fn run_command_with_limits(
    mut cmd: Command,
    stdin_data: Option<&str>,
    timeout_ms: u64,
    max_stdout: usize,
) -> anyhow::Result<ProcessRunOutput> {
    cmd.stdin(if stdin_data.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    })
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

    let start = Instant::now();
    let mut child = cmd.spawn()?;
    let pid = child.id();
    let probe = pid.and_then(win_limits::ProcessProbe::open);

    if let Some(data) = stdin_data {
        if let Some(mut stdin) = child.stdin.take() {
            let bytes = data.as_bytes().to_vec();
            tokio::spawn(async move {
                let _ = stdin.write_all(&bytes).await;
                let _ = stdin.shutdown().await;
            });
        }
    }

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let stdout_task = tokio::spawn(async move {
        match stdout_pipe {
            Some(r) => read_capped(r, max_stdout).await,
            None => (Vec::new(), false),
        }
    });
    let stderr_task = tokio::spawn(async move {
        match stderr_pipe {
            Some(r) => read_capped(r, 256 * 1024).await,
            None => (Vec::new(), false),
        }
    });

    let wait_res = tokio::time::timeout(Duration::from_millis(timeout_ms), child.wait()).await;
    let runtime_ms = start.elapsed().as_millis() as i64;
    let memory_kb = probe
        .as_ref()
        .and_then(|p| p.memory_stats())
        .map(|m| m.peak_working_set_kb.max(m.private_kb));

    match wait_res {
        Ok(Ok(status)) => {
            let (out_bytes, truncated) = stdout_task.await.unwrap_or((Vec::new(), false));
            let (err_bytes, _) = stderr_task.await.unwrap_or((Vec::new(), false));
            Ok(ProcessRunOutput {
                timed_out: false,
                exit_code: status.code(),
                stdout: String::from_utf8_lossy(&out_bytes).to_string(),
                stderr: String::from_utf8_lossy(&err_bytes).to_string(),
                runtime_ms,
                memory_kb,
                truncated,
            })
        }
        Ok(Err(e)) => {
            kill_process_tree(pid).await;
            let _ = child.kill().await;
            Err(e.into())
        }
        Err(_) => {
            kill_process_tree(pid).await;
            let _ = child.kill().await;
            let _ = child.wait().await;
            let (out_bytes, truncated) = tokio::time::timeout(Duration::from_millis(300), stdout_task)
                .await
                .ok()
                .and_then(|r| r.ok())
                .unwrap_or((Vec::new(), false));
            let (err_bytes, _) = tokio::time::timeout(Duration::from_millis(300), stderr_task)
                .await
                .ok()
                .and_then(|r| r.ok())
                .unwrap_or((Vec::new(), false));
            Ok(ProcessRunOutput {
                timed_out: true,
                exit_code: None,
                stdout: String::from_utf8_lossy(&out_bytes).to_string(),
                stderr: String::from_utf8_lossy(&err_bytes).to_string(),
                runtime_ms,
                memory_kb,
                truncated,
            })
        }
    }
}

/// Normalize text output for Python/Java judging:
/// - Convert CRLF -> LF
/// - Strip trailing horizontal whitespace on each line
/// - Trim trailing empty lines at EOF
pub fn normalize_text_output(s: &str) -> String {
    let lf = s.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines: Vec<&str> = lf
        .split('\n')
        .map(|l| l.trim_end_matches(|c| c == ' ' || c == '\t'))
        .collect();
    while lines.last().is_some_and(|l| l.is_empty()) {
        lines.pop();
    }
    lines.join("\n")
}

pub fn compare_text_output(actual: &str, expected: &str) -> bool {
    normalize_text_output(actual) == normalize_text_output(expected)
}

pub fn compare_outputs(actual: &str, expected: &str, order_sensitive: bool) -> bool {
    let norm_actual = normalize_text_output(actual);
    let norm_expected = normalize_text_output(expected);
    if order_sensitive {
        return norm_actual == norm_expected;
    }
    let mut actual_lines: Vec<&str> = norm_actual.split('\n').collect();
    let mut expected_lines: Vec<&str> = norm_expected.split('\n').collect();
    actual_lines.sort_unstable();
    expected_lines.sort_unstable();
    actual_lines == expected_lines
}

#[derive(Debug, Clone)]
pub struct JudgeTestInput {
    pub idx: i64,
    pub input_data: String,
    pub expected_output: String,
    pub order_sensitive: bool,
}

pub fn aggregate_verdict(results: &[crate::models::TestCaseRunResult]) -> String {
    if results.is_empty() {
        return "AC".to_string();
    }
    for priority in ["CE", "MLE", "TLE", "RE", "WA"] {
        if results.iter().any(|r| r.status == priority) {
            return priority.to_string();
        }
    }
    "AC".to_string()
}

/// Normalize a single SQL cell value for cross-dialect comparison (T-SQL vs MySQL).
pub fn normalize_sql_cell(v: &Value) -> String {
    match v {
        Value::Null => "NULL".to_string(),
        Value::Bool(b) => if *b { "1".to_string() } else { "0".to_string() },
        Value::Number(n) => normalize_numeric_str(&n.to_string()),
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.eq_ignore_ascii_case("NULL") {
                return "NULL".to_string();
            }
            // Strip trailing zero time component on date-only strings like "2026-01-05 00:00:00.000"
            if let Some(date_only) = strip_midnight_time(trimmed) {
                return date_only.to_string();
            }
            normalize_numeric_str(trimmed)
        }
        other => other.to_string(),
    }
}

fn strip_midnight_time(s: &str) -> Option<&str> {
    if s.len() >= 19 && s.as_bytes().get(4) == Some(&b'-') && s.as_bytes().get(7) == Some(&b'-') {
        let rest = &s[10..];
        if rest == " 00:00:00"
            || rest == " 00:00:00.000"
            || rest == "T00:00:00"
            || rest == "T00:00:00.000"
        {
            return Some(&s[..10]);
        }
    }
    None
}

fn normalize_numeric_str(s: &str) -> String {
    // Only normalize if it looks strictly like a decimal number (no leading zeros like "00123" IDs!)
    if s.is_empty() {
        return String::new();
    }
    let unsigned = s.strip_prefix('-').unwrap_or(s);
    if unsigned.starts_with('0') && unsigned.len() > 1 && !unsigned.starts_with("0.") {
        // Preserve zero-padded codes like "001" or phone numbers
        return s.to_string();
    }
    if s.contains('.') && s.chars().all(|c| c.is_ascii_digit() || c == '.' || c == '-') {
        if let Ok(f) = s.parse::<f64>() {
            if f.is_finite() {
                if (f - f.round()).abs() < 1e-9 && f.abs() < 1e15 {
                    return format!("{}", f.round() as i64);
                }
                // Trim trailing decimal zeros
                let formatted = format!("{:.6}", f);
                let trimmed = formatted.trim_end_matches('0').trim_end_matches('.');
                return trimmed.to_string();
            }
        }
    }
    s.to_string()
}

pub fn compare_sql_tables(
    actual_cols: &[String],
    actual_rows: &[Vec<Value>],
    expected_cols: &[String],
    expected_rows: &[Vec<Value>],
    order_sensitive: bool,
) -> bool {
    if actual_cols.len() != expected_cols.len() {
        return false;
    }
    for (a, e) in actual_cols.iter().zip(expected_cols.iter()) {
        if !e.is_empty() && a.trim().to_lowercase() != e.trim().to_lowercase() {
            return false;
        }
    }
    if actual_rows.len() != expected_rows.len() {
        return false;
    }
    let mut norm_actual: Vec<Vec<String>> = actual_rows
        .iter()
        .map(|row| row.iter().map(normalize_sql_cell).collect())
        .collect();
    let mut norm_expected: Vec<Vec<String>> = expected_rows
        .iter()
        .map(|row| row.iter().map(normalize_sql_cell).collect())
        .collect();

    if !order_sensitive {
        norm_actual.sort();
        norm_expected.sort();
    }
    norm_actual == norm_expected
}

#[cfg(test)]
mod security_tests {
    use super::{compare_outputs, sanitize_sandbox_filename};

    #[test]
    fn sanitize_sandbox_filename_blocks_traversal_and_absolute_paths() {
        assert_eq!(sanitize_sandbox_filename(None), "DATA.in");
        assert_eq!(sanitize_sandbox_filename(Some("")), "DATA.in");
        assert_eq!(sanitize_sandbox_filename(Some("DATA.in")), "DATA.in");
        assert_eq!(sanitize_sandbox_filename(Some("sub/DATA.in")), "sub/DATA.in");
        assert_eq!(sanitize_sandbox_filename(Some("../../etc/passwd")), "etc/passwd");
        assert_eq!(sanitize_sandbox_filename(Some(r"C:\Windows\win.ini")), "Windows/win.ini");
        assert_eq!(sanitize_sandbox_filename(Some("/../../../")), "DATA.in");
    }

    #[test]
    fn compare_outputs_respects_order_sensitive() {
        assert!(compare_outputs("1 2  \r\n3 4\n\n", "1 2\n3 4", true));
        assert!(!compare_outputs("3 4\n1 2", "1 2\n3 4", true));
        assert!(compare_outputs("3 4\n1 2\n", "1 2\n3 4", false));
        assert!(!compare_outputs("3 4\n1 5", "1 2\n3 4", false));
    }
}
