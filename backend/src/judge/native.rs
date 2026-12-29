use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{
    atomic::{AtomicBool, AtomicI64, Ordering},
    Arc,
};
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

use crate::judge::win_limits::{ProcessProbe, WinJobObject};
use crate::judge::{
    aggregate_verdict, b64_decode, compare_outputs, read_capped, run_command_with_limits,
    sanitize_sandbox_filename, sanitize_sandbox_rel_path, JudgeOptions, JudgeTestInput,
    TempSandboxDir, MAX_OUTPUT_BYTES,
};
use crate::models::{canonicalize_language, JudgeRunResponse, TestCaseRunResult};

#[cfg(windows)]
const BIN_NAME: &str = "main.exe";
#[cfg(not(windows))]
const BIN_NAME: &str = "main";

const GO_MOD_TEMPLATE: &str = "module stcode_sol\n\ngo 1.21\n";

fn is_not_found_error(err: &anyhow::Error) -> bool {
    err.chain().any(|cause| {
        cause
            .downcast_ref::<std::io::Error>()
            .is_some_and(|io| io.kind() == std::io::ErrorKind::NotFound)
    })
}

fn missing_tool_hint(lang: &str) -> String {
    match lang {
        "c" => "Compiler 'gcc' không được tìm thấy trên máy (C). Vui lòng cài đặt MSYS2 / MinGW-w64 (GCC) và thêm vào PATH (ví dụ: C:\\msys64\\ucrt64\\bin).".to_string(),
        "cpp" => "Compiler 'g++' không được tìm thấy trên máy (C++). Vui lòng cài đặt MSYS2 / MinGW-w64 (G++) và thêm vào PATH (ví dụ: C:\\msys64\\ucrt64\\bin).".to_string(),
        "go" => "Compiler 'go' không được tìm thấy trên máy (Go). Vui lòng cài đặt Go (ví dụ: winget install GoLang.Go) và khởi động lại ứng dụng.".to_string(),
        "rust" => "Compiler 'rustc' không được tìm thấy trên máy (Rust). Vui lòng cài đặt Rust toolchain (https://rustup.rs hoặc winget install Rustlang.Rustup) và thêm vào PATH.".to_string(),
        "javascript" => "Runtime 'node' không được tìm thấy trên máy (JavaScript). Vui lòng cài đặt Node.js (ví dụ: winget install OpenJS.NodeJS.LTS) và khởi động lại ứng dụng.".to_string(),
        other => format!("Compiler/runtime cho ngôn ngữ '{}' không được tìm thấy trên máy.", other),
    }
}

fn language_display_name(lang: &str) -> &'static str {
    match lang {
        "c" => "C (GCC)",
        "cpp" => "C++17 (G++)",
        "go" => "Go",
        "rust" => "Rust",
        "javascript" => "JavaScript (Node.js)",
        _ => "Native",
    }
}

fn is_oom_stderr(stderr: &str) -> bool {
    let lower = stderr.to_ascii_lowercase();
    lower.contains("std::bad_alloc")
        || lower.contains("memory allocation of")
        || lower.contains("javascript heap out of memory")
        || lower.contains("reached heap limit")
        || lower.contains("array buffer allocation failed")
        || lower.contains("fatal error: runtime: out of memory")
        || lower.contains("runtime: out of memory")
        || lower.contains("cannot allocate memory")
        || lower.contains("out of memory")
}

fn is_oom_exit_code(exit_code: Option<i32>) -> bool {
    // Windows NTSTATUS: STATUS_NO_MEMORY (0xC0000017), STATUS_COMMITMENT_LIMIT (0xC000012D)
    matches!(exit_code, Some(-1073741801) | Some(-1073741523))
}

fn encode_java_utf8_field(buf: &mut Vec<u8>, s: &str) {
    let b = s.as_bytes();
    buf.extend_from_slice(&(b.len() as u16).to_be_bytes());
    buf.extend_from_slice(b);
}

fn encode_java_object_int_list_bytes(values: &[i32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(128 + values.len() * 10);
    out.extend_from_slice(&[0xAC, 0xED, 0x00, 0x05]);
    out.push(0x73);
    out.push(0x72);
    encode_java_utf8_field(&mut out, "java.util.ArrayList");
    out.extend_from_slice(&8683452581122892189i64.to_be_bytes());
    out.push(0x03);
    out.extend_from_slice(&1u16.to_be_bytes());
    out.push(b'I');
    encode_java_utf8_field(&mut out, "size");
    out.push(0x78);
    out.push(0x70);
    out.extend_from_slice(&(values.len() as i32).to_be_bytes());
    out.extend_from_slice(&[0x77, 0x04]);
    out.extend_from_slice(&(values.len() as i32).to_be_bytes());
    for (idx, &v) in values.iter().enumerate() {
        out.push(0x73);
        if idx == 0 {
            out.push(0x72);
            encode_java_utf8_field(&mut out, "java.lang.Integer");
            out.extend_from_slice(&1360826667806852920i64.to_be_bytes());
            out.push(0x02);
            out.extend_from_slice(&1u16.to_be_bytes());
            out.push(b'I');
            encode_java_utf8_field(&mut out, "value");
            out.push(0x78);
            out.push(0x72);
            encode_java_utf8_field(&mut out, "java.lang.Number");
            out.extend_from_slice(&(-8742448824652078965i64).to_be_bytes());
            out.push(0x02);
            out.extend_from_slice(&0u16.to_be_bytes());
            out.push(0x78);
            out.push(0x70);
        } else {
            out.push(0x71);
            out.extend_from_slice(&0x007E0002u32.to_be_bytes());
        }
        out.extend_from_slice(&v.to_be_bytes());
    }
    out.push(0x78);
    out
}

fn encode_java_object_string_list_bytes(values: &[String]) -> Vec<u8> {
    let mut out = Vec::with_capacity(128 + values.len() * 16);
    out.extend_from_slice(&[0xAC, 0xED, 0x00, 0x05]);
    out.push(0x73);
    out.push(0x72);
    encode_java_utf8_field(&mut out, "java.util.ArrayList");
    out.extend_from_slice(&8683452581122892189i64.to_be_bytes());
    out.push(0x03);
    out.extend_from_slice(&1u16.to_be_bytes());
    out.push(b'I');
    encode_java_utf8_field(&mut out, "size");
    out.push(0x78);
    out.push(0x70);
    out.extend_from_slice(&(values.len() as i32).to_be_bytes());
    out.extend_from_slice(&[0x77, 0x04]);
    out.extend_from_slice(&(values.len() as i32).to_be_bytes());
    for s in values {
        let b = s.as_bytes();
        if b.len() <= 65535 {
            out.push(0x74);
            out.extend_from_slice(&(b.len() as u16).to_be_bytes());
        } else {
            out.push(0x7C);
            out.extend_from_slice(&(b.len() as u64).to_be_bytes());
        }
        out.extend_from_slice(b);
    }
    out.push(0x78);
    out
}

pub(crate) fn materialize_multi_files(
    sandbox_dir: &Path,
    raw_input: &str,
    default_filename: &str,
    preset_paths: &HashSet<PathBuf>,
    generated_files: &mut Vec<PathBuf>,
) -> anyhow::Result<Option<String>> {
    if let Ok(parsed) = serde_json::from_str::<Value>(raw_input) {
        if let Some(obj) = parsed.as_object() {
            if let Some(files) = obj.get("files").and_then(Value::as_array) {
                for item in files {
                    let Some(fobj) = item.as_object() else {
                        continue;
                    };
                    let Some(path_raw) = fobj.get("path").and_then(Value::as_str) else {
                        continue;
                    };
                    let Some(rel) = sanitize_sandbox_rel_path(path_raw) else {
                        continue;
                    };
                    let target = sandbox_dir.join(&rel);
                    if let Some(parent) = target.parent() {
                        std::fs::create_dir_all(parent)?;
                    }
                    let fmt = fobj
                        .get("format")
                        .and_then(Value::as_str)
                        .or_else(|| fobj.get("encoding").and_then(Value::as_str))
                        .unwrap_or("text")
                        .trim()
                        .to_ascii_lowercase();
                    let bytes: Vec<u8> = match fmt.as_str() {
                        "base64" | "binary" => {
                            let content = fobj.get("content").and_then(Value::as_str).unwrap_or("");
                            b64_decode(content)
                        }
                        "java_data_int_stream" => {
                            let vals = fobj
                                .get("values")
                                .and_then(Value::as_array)
                                .map(|a| a.as_slice())
                                .unwrap_or(&[]);
                            let mut buf = Vec::with_capacity(vals.len() * 4);
                            for v in vals {
                                if let Some(n) = v.as_i64() {
                                    buf.extend_from_slice(&(n as i32).to_be_bytes());
                                }
                            }
                            buf
                        }
                        "java_object_int_list" => {
                            let vals: Vec<i32> = fobj
                                .get("values")
                                .and_then(Value::as_array)
                                .map(|a| {
                                    a.iter()
                                        .filter_map(|v| v.as_i64().map(|n| n as i32))
                                        .collect()
                                })
                                .unwrap_or_default();
                            encode_java_object_int_list_bytes(&vals)
                        }
                        "java_object_string_list" => {
                            let vals: Vec<String> = fobj
                                .get("values")
                                .and_then(Value::as_array)
                                .map(|a| {
                                    a.iter()
                                        .map(|v| match v {
                                            Value::String(s) => s.clone(),
                                            other => other.to_string(),
                                        })
                                        .collect()
                                })
                                .unwrap_or_default();
                            encode_java_object_string_list_bytes(&vals)
                        }
                        _ => {
                            let content = fobj.get("content").and_then(Value::as_str).unwrap_or("");
                            content.as_bytes().to_vec()
                        }
                    };
                    std::fs::write(&target, &bytes)?;
                    if !preset_paths.contains(&target) {
                        generated_files.push(target);
                    }
                }
                let stdin_str = obj
                    .get("stdin")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                return Ok(Some(stdin_str));
            }
        }
    }
    let fallback_path = sandbox_dir.join(default_filename);
    if let Some(parent) = fallback_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&fallback_path, raw_input.as_bytes())?;
    if !preset_paths.contains(&fallback_path) {
        generated_files.push(fallback_path);
    }
    Ok(None)
}

async fn run_compile_step(
    cmd: Command,
    lang: &str,
    timeout_ms: u64,
) -> anyhow::Result<Result<i64, String>> {
    match run_command_with_limits(cmd, None, timeout_ms, MAX_OUTPUT_BYTES).await {
        Ok(out) => {
            if out.timed_out {
                return Ok(Err(format!(
                    "{} compilation timed out (>{}s)",
                    language_display_name(lang),
                    timeout_ms / 1000
                )));
            }
            if out.exit_code != Some(0) {
                let combined = format!("{}\n{}", out.stderr.trim(), out.stdout.trim());
                let msg = combined.trim();
                return Ok(Err(if msg.is_empty() {
                    format!(
                        "{} compilation failed (exit code {:?})",
                        language_display_name(lang),
                        out.exit_code
                    )
                } else {
                    msg.to_string()
                }));
            }
            Ok(Ok(out.runtime_ms))
        }
        Err(err) if is_not_found_error(&err) => Ok(Err(missing_tool_hint(lang))),
        Err(err) => Err(err),
    }
}

struct NativeExecOutcome {
    timed_out: bool,
    exit_code: Option<i32>,
    stdout: String,
    stderr: String,
    elapsed_ms: i64,
    peak_private_kb: i64,
    fallback_ws_kb: i64,
    truncated: bool,
}

async fn run_sandboxed_process(
    mut cmd: Command,
    stdin_data: Option<&str>,
    timeout_ms: u64,
    hard_cap_bytes: usize,
    max_stdout: usize,
) -> anyhow::Result<NativeExecOutcome> {
    cmd.stdin(if stdin_data.is_some() {
        Stdio::piped()
    } else {
        Stdio::null()
    })
    .stdout(Stdio::piped())
    .stderr(Stdio::piped());

    let job = WinJobObject::new(Some(hard_cap_bytes));
    let start = Instant::now();
    let mut child = cmd.spawn()?;
    let pid = child.id();

    if let (Some(j), Some(p)) = (&job, pid) {
        j.assign_pid(p);
    }
    let probe = pid.and_then(ProcessProbe::open).map(Arc::new);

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

    let stop_flag = Arc::new(AtomicBool::new(false));
    let sampled_priv_kb = Arc::new(AtomicI64::new(0));
    let sampled_ws_kb = Arc::new(AtomicI64::new(0));
    let sampler_handle = probe.as_ref().map(|p| {
        let p = Arc::clone(p);
        let stop = Arc::clone(&stop_flag);
        let peak_priv = Arc::clone(&sampled_priv_kb);
        let peak_ws = Arc::clone(&sampled_ws_kb);
        tokio::spawn(async move {
            while !stop.load(Ordering::Relaxed) {
                if let Some(st) = p.memory_stats() {
                    peak_priv.fetch_max(st.private_kb.max(st.peak_pagefile_kb), Ordering::Relaxed);
                    peak_ws.fetch_max(st.peak_working_set_kb, Ordering::Relaxed);
                }
                tokio::time::sleep(Duration::from_millis(8)).await;
            }
        })
    });

    let wait_res = tokio::time::timeout(Duration::from_millis(timeout_ms), child.wait()).await;
    let elapsed_ms = start.elapsed().as_millis() as i64;

    stop_flag.store(true, Ordering::Relaxed);
    if let Some(h) = sampler_handle {
        let _ = h.await;
    }

    let probe_final = probe.as_ref().and_then(|p| p.memory_stats());
    let job_peak_kb = job.as_ref().and_then(|j| j.peak_job_memory_kb()).unwrap_or(0);
    let peak_private_kb = sampled_priv_kb
        .load(Ordering::Relaxed)
        .max(
            probe_final
                .map(|st| st.private_kb.max(st.peak_pagefile_kb))
                .unwrap_or(0),
        )
        .max(job_peak_kb);
    let fallback_ws_kb = sampled_ws_kb
        .load(Ordering::Relaxed)
        .max(probe_final.map(|st| st.peak_working_set_kb).unwrap_or(0));

    match wait_res {
        Ok(Ok(status)) => {
            // Reap pipes first; if any grandchild holds pipes open, terminate the job to force EOF.
            let (out_bytes, truncated) =
                match tokio::time::timeout(Duration::from_millis(500), stdout_task).await {
                    Ok(Ok(res)) => res,
                    _ => {
                        if let Some(j) = &job {
                            j.terminate();
                        }
                        (Vec::new(), false)
                    }
                };
            let (err_bytes, _) =
                match tokio::time::timeout(Duration::from_millis(300), stderr_task).await {
                    Ok(Ok(res)) => res,
                    _ => {
                        if let Some(j) = &job {
                            j.terminate();
                        }
                        (Vec::new(), false)
                    }
                };
            if let Some(j) = &job {
                j.terminate();
            }
            Ok(NativeExecOutcome {
                timed_out: false,
                exit_code: status.code(),
                stdout: String::from_utf8_lossy(&out_bytes).to_string(),
                stderr: String::from_utf8_lossy(&err_bytes).to_string(),
                elapsed_ms,
                peak_private_kb,
                fallback_ws_kb,
                truncated,
            })
        }
        Ok(Err(e)) => {
            if let Some(j) = &job {
                j.terminate();
            }
            let _ = child.kill().await;
            let _ = child.wait().await;
            Err(e.into())
        }
        Err(_) => {
            if let Some(j) = &job {
                j.terminate();
            }
            let _ = child.kill().await;
            let _ = child.wait().await;
            let (out_bytes, truncated) =
                tokio::time::timeout(Duration::from_millis(300), stdout_task)
                    .await
                    .ok()
                    .and_then(|r| r.ok())
                    .unwrap_or((Vec::new(), false));
            let (err_bytes, _) = tokio::time::timeout(Duration::from_millis(300), stderr_task)
                .await
                .ok()
                .and_then(|r| r.ok())
                .unwrap_or((Vec::new(), false));
            Ok(NativeExecOutcome {
                timed_out: true,
                exit_code: None,
                stdout: String::from_utf8_lossy(&out_bytes).to_string(),
                stderr: String::from_utf8_lossy(&err_bytes).to_string(),
                elapsed_ms,
                peak_private_kb,
                fallback_ws_kb,
                truncated,
            })
        }
    }
}

pub async fn judge_native(
    sandbox_root: &Path,
    language: &str,
    code: &str,
    input_mode: &str,
    input_filename: Option<&str>,
    time_limit_ms: u64,
    memory_limit_mb: u64,
    tests: &[JudgeTestInput],
    check_expected: bool,
) -> anyhow::Result<JudgeRunResponse> {
    judge_native_with_options(
        sandbox_root,
        language,
        code,
        input_mode,
        input_filename,
        time_limit_ms,
        memory_limit_mb,
        tests,
        check_expected,
        &JudgeOptions::default(),
    )
    .await
}

pub async fn judge_native_with_options(
    sandbox_root: &Path,
    language: &str,
    code: &str,
    input_mode: &str,
    input_filename: Option<&str>,
    time_limit_ms: u64,
    memory_limit_mb: u64,
    tests: &[JudgeTestInput],
    check_expected: bool,
    options: &JudgeOptions<'_>,
) -> anyhow::Result<JudgeRunResponse> {
    let lang = canonicalize_language(language);
    if !matches!(lang.as_str(), "c" | "cpp" | "go" | "rust" | "javascript") {
        anyhow::bail!("Unsupported native judge language '{}'", language);
    }

    let sandbox = TempSandboxDir::create(sandbox_root)?;

    // 1. Write preset files into sandbox (utf8 or base64)
    let mut preset_paths: HashSet<PathBuf> = HashSet::new();
    let mut extra_compile_sources: Vec<PathBuf> = Vec::new();
    for pf in options.preset_files {
        let Some(rel_path) = sanitize_sandbox_rel_path(&pf.path) else {
            continue;
        };
        let bytes = if pf.encoding.eq_ignore_ascii_case("base64") {
            b64_decode(&pf.content)
        } else {
            pf.content.as_bytes().to_vec()
        };
        let target = sandbox.path.join(&rel_path);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&target, &bytes)?;
        preset_paths.insert(target);

        if pf.compile == Some(true) {
            let lower = rel_path.to_string_lossy().to_ascii_lowercase();
            let is_matching_src = match lang.as_str() {
                "c" => lower.ends_with(".c"),
                "cpp" => {
                    lower.ends_with(".cpp") || lower.ends_with(".cc") || lower.ends_with(".cxx")
                }
                _ => false,
            };
            if is_matching_src {
                extra_compile_sources.push(rel_path);
            }
        }
    }

    // 2. Write source file(s) and compile / syntax-check
    let compile_res = match lang.as_str() {
        "c" => {
            let src_path = sandbox.path.join("main.c");
            std::fs::write(&src_path, code.as_bytes())?;
            let mut cmd = Command::new("gcc");
            cmd.args(["-O2", "-std=gnu11", "-pipe", "main.c"])
                .current_dir(&sandbox.path);
            for extra in &extra_compile_sources {
                cmd.arg(Path::new(".").join(extra));
            }
            cmd.args(["-o", BIN_NAME, "-lm"]);
            run_compile_step(cmd, "c", 20_000).await?
        }
        "cpp" => {
            let src_path = sandbox.path.join("main.cpp");
            std::fs::write(&src_path, code.as_bytes())?;
            let mut cmd = Command::new("g++");
            cmd.args(["-O2", "-std=gnu++17", "-pipe", "main.cpp"])
                .current_dir(&sandbox.path);
            for extra in &extra_compile_sources {
                cmd.arg(Path::new(".").join(extra));
            }
            cmd.args(["-o", BIN_NAME]);
            run_compile_step(cmd, "cpp", 20_000).await?
        }
        "go" => {
            std::fs::write(sandbox.path.join("go.mod"), GO_MOD_TEMPLATE.as_bytes())?;
            std::fs::write(sandbox.path.join("main.go"), code.as_bytes())?;
            let mut cmd = Command::new("go");
            cmd.args(["build", "-o", BIN_NAME, "main.go"])
                .current_dir(&sandbox.path);
            run_compile_step(cmd, "go", 30_000).await?
        }
        "rust" => {
            std::fs::write(sandbox.path.join("main.rs"), code.as_bytes())?;
            let mut cmd = Command::new("rustc");
            cmd.args(["-O", "--edition", "2021", "main.rs", "-o", BIN_NAME])
                .current_dir(&sandbox.path);
            let primary = run_compile_step(cmd, "rust", 30_000).await?;
            #[cfg(windows)]
            let primary = match primary {
                Err(ref err_msg) if err_msg.contains("link.exe") && err_msg.contains("not found") => {
                    let mut gnu_cmd = Command::new("rustc");
                    gnu_cmd
                        .env_remove("RUSTUP_TOOLCHAIN")
                        .args([
                            "+stable-x86_64-pc-windows-gnu",
                            "-O",
                            "--edition",
                            "2021",
                            "main.rs",
                            "-o",
                            BIN_NAME,
                        ])
                        .current_dir(&sandbox.path);
                    match run_compile_step(gnu_cmd, "rust", 30_000).await? {
                        Ok(rt) => Ok(rt),
                        Err(_) => Err(format!(
                            "{}\nGợi ý: Cài đặt Visual Studio Build Tools (C++) hoặc chạy `rustup default stable-x86_64-pc-windows-gnu`.",
                            err_msg
                        )),
                    }
                }
                other => other,
            };
            primary
        }
        "javascript" => {
            std::fs::write(sandbox.path.join("main.js"), code.as_bytes())?;
            let mut cmd = Command::new("node");
            cmd.args(["--check", "main.js"]).current_dir(&sandbox.path);
            run_compile_step(cmd, "javascript", 10_000).await?
        }
        _ => unreachable!(),
    };

    if let Err(compile_err) = compile_res {
        return Ok(JudgeRunResponse {
            verdict: "CE".to_string(),
            runtime_ms: 0,
            memory_kb: None,
            compile_error: Some(compile_err),
            results: Vec::new(),
        });
    }

    // 3. Execute against test cases
    let effective_timeout = time_limit_ms.clamp(200, 20_000);
    let effective_mem_mb = memory_limit_mb.clamp(16, 2048);
    let mem_limit_kb = (effective_mem_mb * 1024) as i64;
    let headroom_mb: u64 = match lang.as_str() {
        "go" | "javascript" => 48,
        _ => 16,
    };
    let hard_cap_bytes = ((effective_mem_mb + headroom_mb) as usize).saturating_mul(1024 * 1024);

    let file_mode = input_mode.eq_ignore_ascii_case("file");
    let multi_file_mode = input_mode.eq_ignore_ascii_case("multi_file");
    let filename = sanitize_sandbox_filename(input_filename);
    let bin_path = sandbox.path.join(BIN_NAME);
    let node_mem_flag = format!("--max-old-space-size={}", effective_mem_mb);

    let mut results = Vec::with_capacity(tests.len());
    let mut max_runtime = 0i64;
    let mut max_memory_kb: Option<i64> = None;
    let mut generated_files: Vec<PathBuf> = Vec::new();

    for tc in tests {
        for old in generated_files.drain(..) {
            if !preset_paths.contains(&old) {
                let _ = std::fs::remove_file(&old);
            }
        }

        let owned_stdin: Option<String>;
        let stdin_payload = if multi_file_mode {
            owned_stdin = materialize_multi_files(
                &sandbox.path,
                &tc.input_data,
                &filename,
                &preset_paths,
                &mut generated_files,
            )?;
            owned_stdin.as_deref()
        } else if file_mode {
            let input_file_path = sandbox.path.join(&filename);
            if let Some(parent) = input_file_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(&input_file_path, tc.input_data.as_bytes())?;
            if !preset_paths.contains(&input_file_path) {
                generated_files.push(input_file_path);
            }
            None
        } else {
            Some(tc.input_data.as_str())
        };

        let mut cmd = if lang == "javascript" {
            let mut c = Command::new("node");
            c.arg(&node_mem_flag).arg("main.js");
            c
        } else {
            Command::new(&bin_path)
        };
        cmd.current_dir(&sandbox.path);

        let out = match run_sandboxed_process(
            cmd,
            stdin_payload,
            effective_timeout,
            hard_cap_bytes,
            MAX_OUTPUT_BYTES,
        )
        .await
        {
            Ok(o) => o,
            Err(err) if is_not_found_error(&err) => {
                return Ok(JudgeRunResponse {
                    verdict: "CE".to_string(),
                    runtime_ms: 0,
                    memory_kb: None,
                    compile_error: Some(missing_tool_hint(&lang)),
                    results: Vec::new(),
                });
            }
            Err(err) => return Err(err),
        };

        let oom = !out.timed_out
            && out.exit_code != Some(0)
            && (is_oom_stderr(&out.stderr) || is_oom_exit_code(out.exit_code));
        let is_mle = !out.timed_out && (oom || out.peak_private_kb > mem_limit_kb);
        let is_tle = out.timed_out || out.elapsed_ms > effective_timeout as i64;

        let reported_peak_kb = if oom {
            out.peak_private_kb.max(mem_limit_kb + 1024)
        } else if out.peak_private_kb > 0 {
            out.peak_private_kb
        } else {
            out.fallback_ws_kb
        };
        let mem_opt = if reported_peak_kb > 0 {
            Some(reported_peak_kb)
        } else {
            None
        };

        let reported_rt = if is_tle {
            effective_timeout as i64
        } else {
            out.elapsed_ms.max(1)
        };
        if reported_rt > max_runtime {
            max_runtime = reported_rt;
        }
        if let Some(m) = mem_opt {
            max_memory_kb = Some(max_memory_kb.map_or(m, |cur| cur.max(m)));
        }

        let (status, error, should_stop) = if out.timed_out {
            (
                "TLE".to_string(),
                Some(format!(
                    "Time Limit Exceeded (>{:.2}s)",
                    effective_timeout as f64 / 1000.0
                )),
                true,
            )
        } else if is_mle {
            let mb = reported_peak_kb as f64 / 1024.0;
            (
                "MLE".to_string(),
                Some(format!(
                    "Memory Limit Exceeded ({:.1} MB > {} MB)",
                    mb, effective_mem_mb
                )),
                true,
            )
        } else if is_tle {
            (
                "TLE".to_string(),
                Some(format!(
                    "Time Limit Exceeded ({:.2}s > {:.2}s)",
                    out.elapsed_ms as f64 / 1000.0,
                    effective_timeout as f64 / 1000.0
                )),
                true,
            )
        } else if out.exit_code != Some(0) {
            (
                "RE".to_string(),
                Some(if out.stderr.trim().is_empty() {
                    format!("Process exited with code {:?}", out.exit_code)
                } else {
                    out.stderr.trim().to_string()
                }),
                false,
            )
        } else if out.truncated {
            (
                "RE".to_string(),
                Some("Output limit exceeded (5 MB)".to_string()),
                false,
            )
        } else if !check_expected {
            ("OK".to_string(), None, false)
        } else if compare_outputs(&out.stdout, &tc.expected_output, tc.order_sensitive) {
            ("AC".to_string(), None, false)
        } else {
            ("WA".to_string(), None, false)
        };

        results.push(TestCaseRunResult {
            idx: tc.idx,
            status,
            input: tc.input_data.clone(),
            expected: tc.expected_output.clone(),
            actual: out.stdout,
            runtime_ms: reported_rt,
            memory_kb: mem_opt,
            error,
            columns: None,
            rows: None,
        });

        if should_stop {
            break;
        }
    }

    let verdict = if check_expected {
        aggregate_verdict(&results)
    } else if results.iter().any(|r| r.status == "MLE") {
        "MLE".to_string()
    } else if results.iter().any(|r| r.status == "TLE") {
        "TLE".to_string()
    } else if results.iter().any(|r| r.status == "RE") {
        "RE".to_string()
    } else {
        "OK".to_string()
    };

    Ok(JudgeRunResponse {
        verdict,
        runtime_ms: max_runtime,
        memory_kb: max_memory_kb,
        compile_error: None,
        results,
    })
}
