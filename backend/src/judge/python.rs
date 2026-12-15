use std::path::Path;
use std::process::Stdio;
use std::sync::{
    atomic::{AtomicBool, AtomicI64, Ordering},
    Arc,
};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

use crate::judge::win_limits::{ProcessProbe, WinJobObject};
use crate::judge::{
    aggregate_verdict, compare_text_output, run_command_with_limits, sanitize_sandbox_filename,
    JudgeTestInput, TempSandboxDir, MAX_OUTPUT_BYTES,
};
use crate::models::{JudgeRunResponse, TestCaseRunResult};

const PY_RUNNER_SCRIPT: &str = r#"
import time as _t
_BOOT_CPU_NS = _t.process_time_ns()

import ctypes
import gc
import io
import json
import os
import sys
import time
import traceback

# Duplicate original stdio fds for control channel so user code closing sys.stdin/sys.stdout cannot break IPC.
_PROTO_IN_FD = os.dup(0)
_PROTO_OUT_FD = os.dup(1)
_proto_in = os.fdopen(_PROTO_IN_FD, "r", encoding="utf-8", errors="replace")
_proto_out = os.fdopen(_PROTO_OUT_FD, "w", encoding="utf-8", buffering=1)

# Win32 K32GetProcessMemoryInfo for exact sub-millisecond per-test private/peak commit memory.
_get_mem_kb = None
if os.name == "nt":
    try:
        import ctypes.wintypes as _w

        class _PMC_EX(ctypes.Structure):
            _fields_ = [
                ("cb", _w.DWORD),
                ("PageFaultCount", _w.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
                ("PrivateUsage", ctypes.c_size_t),
            ]

        _k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        _cur_proc = _k32.GetCurrentProcess()
        _pmc_size = ctypes.sizeof(_PMC_EX)

        def _win_mem_kb():
            pmc = _PMC_EX()
            pmc.cb = _pmc_size
            if _k32.K32GetProcessMemoryInfo(_cur_proc, ctypes.byref(pmc), _pmc_size):
                return (int(pmc.PrivateUsage) // 1024, int(pmc.PeakPagefileUsage) // 1024)
            return (0, 0)

        _get_mem_kb = _win_mem_kb
    except Exception:
        _get_mem_kb = None


class _CappedBytesIO(io.RawIOBase):
    def __init__(self, limit):
        self._buf = bytearray()
        self._limit = limit
        self.truncated = False

    def writable(self):
        return True

    def write(self, b):
        data = bytes(b)
        rem = self._limit - len(self._buf)
        if rem > 0:
            take = min(rem, len(data))
            self._buf.extend(data[:take])
            if take < len(data):
                self.truncated = True
        else:
            self.truncated = True
        return len(data)

    def getvalue(self):
        return bytes(self._buf)


def _send(obj):
    _proto_out.write(json.dumps(obj, ensure_ascii=False) + "\n")
    _proto_out.flush()


def _main():
    base_dir = os.path.abspath(os.getcwd())
    default_reclimit = sys.getrecursionlimit()
    script_path = os.path.join(base_dir, "main.py")
    _tc0 = _t.perf_counter_ns()
    try:
        with open(script_path, "r", encoding="utf-8", errors="replace") as f:
            source = f.read()
        compiled = compile(source, "main.py", "exec")
    except BaseException:
        _send({"type": "compile_error", "error": traceback.format_exc().strip()})
        return
    _compile_ns = _t.perf_counter_ns() - _tc0
    # Genuine OS-measured Python boot CPU + bytecode compile baseline (clamped to [15ms, 60ms]
    # to guard against Windows 15.625ms timer quantization and transient CPU spikes).
    _boot_ms = max(15, min(60, int((_BOOT_CPU_NS + _compile_ns + 999_999) // 1_000_000)))

    _send({"type": "ready"})

    for raw_line in _proto_in:
        raw_line = raw_line.strip()
        if not raw_line:
            continue
        req = json.loads(raw_line)
        if req.get("cmd") == "quit":
            break

        os.chdir(base_dir)
        gc.enable()
        sys.setrecursionlimit(default_reclimit)

        inp_text = req.get("input")
        stdin_file = req.get("stdin_file")
        file_mode = bool(req.get("file_mode", False))
        filename = req.get("filename") or "DATA.in"
        max_out = int(req.get("max_out", 5 * 1024 * 1024))

        stdin_fp = None
        if file_mode:
            if inp_text is not None:
                target = os.path.abspath(os.path.join(base_dir, filename))
                if os.path.commonpath([base_dir, target]) != base_dir:
                    target = os.path.join(base_dir, "DATA.in")
                parent = os.path.dirname(target)
                if parent:
                    os.makedirs(parent, exist_ok=True)
                with open(target, "w", encoding="utf-8", newline="") as f:
                    f.write(inp_text)
            stdin_fp = io.TextIOWrapper(io.BytesIO(b""), encoding="utf-8", errors="replace", newline=None)
        elif stdin_file:
            spath = os.path.abspath(os.path.join(base_dir, stdin_file))
            if os.path.commonpath([base_dir, spath]) == base_dir and os.path.exists(spath):
                stdin_fp = open(spath, "r", encoding="utf-8", errors="replace", newline=None)
            else:
                stdin_fp = io.TextIOWrapper(io.BytesIO(b""), encoding="utf-8", errors="replace", newline=None)
        else:
            stdin_bytes = (inp_text or "").encode("utf-8")
            stdin_fp = io.TextIOWrapper(io.BytesIO(stdin_bytes), encoding="utf-8", errors="replace", newline=None)

        out_raw = _CappedBytesIO(max_out)
        err_raw = _CappedBytesIO(262144)

        sys.argv = ["main.py"]
        sys.stdin = stdin_fp
        sys.stdout = io.TextIOWrapper(out_raw, encoding="utf-8", errors="replace", write_through=True)
        sys.stderr = io.TextIOWrapper(err_raw, encoding="utf-8", errors="replace", write_through=True)
        del req, inp_text

        pre_priv_kb, pre_peak_kb = _get_mem_kb() if _get_mem_kb else (0, 0)
        ns = {"__name__": "__main__", "__file__": script_path}

        exit_code = 0
        oom = False
        err_extra = ""
        t0 = time.perf_counter_ns()
        try:
            exec(compiled, ns)
        except SystemExit as se:
            code = se.code
            if code is None or code == 0:
                exit_code = 0
            elif isinstance(code, int):
                exit_code = code
            else:
                exit_code = 1
                err_extra = str(code)
        except MemoryError:
            exit_code = 1
            oom = True
            err_extra = "MemoryError"
        except BaseException:
            exit_code = 1
            err_extra = traceback.format_exc().strip()
        _user_ns = time.perf_counter_ns() - t0
        _user_ms = (_user_ns + 999_999) // 1_000_000 if _user_ns > 0 else 0
        exec_ms = _boot_ms + _user_ms

        try:
            sys.stdout.flush()
        except Exception:
            pass
        try:
            sys.stderr.flush()
        except Exception:
            pass
        try:
            if stdin_fp is not None:
                stdin_fp.close()
        except Exception:
            pass

        post_priv_kb, post_peak_kb = _get_mem_kb() if _get_mem_kb else (0, 0)
        mem_kb = post_priv_kb
        if post_peak_kb > pre_peak_kb and post_peak_kb > mem_kb:
            mem_kb = post_peak_kb

        stdout_str = out_raw.getvalue().decode("utf-8", errors="replace")
        stderr_str = err_raw.getvalue().decode("utf-8", errors="replace")
        if err_extra:
            stderr_str = (stderr_str.rstrip() + "\n" + err_extra).strip() if stderr_str.strip() else err_extra
        truncated = out_raw.truncated

        ns.clear()
        if post_priv_kb > 24576 or post_priv_kb - pre_priv_kb > 4096:
            gc.collect()

        _send({
            "type": "result",
            "exec_ms": int(exec_ms),
            "memory_kb": int(mem_kb),
            "exit_code": int(exit_code),
            "oom": bool(oom),
            "truncated": bool(truncated),
            "stdout": stdout_str,
            "stderr": stderr_str,
        })


if __name__ == "__main__":
    _main()
"#;

#[derive(Serialize)]
struct PyRunnerReq<'a> {
    stdin_file: Option<&'a str>,
    file_mode: bool,
    filename: &'a str,
    max_out: usize,
}

#[derive(Deserialize, Debug)]
struct PyRunnerMsg {
    #[serde(rename = "type")]
    msg_type: String,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    exec_ms: i64,
    #[serde(default)]
    memory_kb: i64,
    #[serde(default)]
    exit_code: i32,
    #[serde(default)]
    oom: bool,
    #[serde(default)]
    truncated: bool,
    #[serde(default)]
    stdout: String,
    #[serde(default)]
    stderr: String,
}

struct PyWorker {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    job: Option<WinJobObject>,
    probe: Option<Arc<ProcessProbe>>,
}

impl PyWorker {
    async fn spawn(
        sandbox_dir: &Path,
        hard_mem_bytes: usize,
    ) -> anyhow::Result<Result<Self, String>> {
        let mut cmd = Command::new("python");
        cmd.arg("-B")
            .arg("-u")
            .arg("_stcode_py_runner.py")
            .current_dir(sandbox_dir)
            .env("PYTHONUTF8", "1")
            .env("PYTHONIOENCODING", "utf-8")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        let mut child = cmd.spawn()?;
        let pid = child.id();
        let job = WinJobObject::new(Some(hard_mem_bytes));
        if let (Some(j), Some(p)) = (&job, pid) {
            j.assign_pid(p);
        }
        let probe = pid.and_then(ProcessProbe::open).map(Arc::new);

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| anyhow::anyhow!("Failed to open Python runner stdin"))?;
        let stdout = BufReader::new(
            child
                .stdout
                .take()
                .ok_or_else(|| anyhow::anyhow!("Failed to open Python runner stdout"))?,
        );

        let mut worker = Self {
            child,
            stdin,
            stdout,
            job,
            probe,
        };

        let mut line = String::new();
        let read_res =
            tokio::time::timeout(Duration::from_secs(12), worker.stdout.read_line(&mut line)).await;
        match read_res {
            Ok(Ok(n)) if n > 0 => {
                let msg: PyRunnerMsg = serde_json::from_str(line.trim())?;
                if msg.msg_type == "compile_error" {
                    worker.kill().await;
                    return Ok(Err(msg
                        .error
                        .unwrap_or_else(|| "Python SyntaxError".to_string())));
                }
                if msg.msg_type == "ready" {
                    return Ok(Ok(worker));
                }
                worker.kill().await;
                Err(anyhow::anyhow!(
                    "Unexpected Python runner startup message: {}",
                    msg.msg_type
                ))
            }
            Ok(Ok(_)) => {
                worker.kill().await;
                Err(anyhow::anyhow!("Python runner exited before becoming ready"))
            }
            Ok(Err(e)) => {
                worker.kill().await;
                Err(e.into())
            }
            Err(_) => {
                worker.kill().await;
                Err(anyhow::anyhow!("Python runner startup timed out"))
            }
        }
    }

    async fn kill(&mut self) {
        if let Some(j) = &self.job {
            j.terminate();
        }
        let _ = self.child.kill().await;
        let _ = self.child.wait().await;
    }

    async fn shutdown(mut self) {
        let _ = self.stdin.write_all(b"{\"cmd\":\"quit\"}\n").await;
        let _ = self.stdin.shutdown().await;
        let _ = tokio::time::timeout(Duration::from_millis(250), self.child.wait()).await;
        self.kill().await;
    }
}

async fn run_standalone_fallback(
    sandbox_dir: &Path,
    tc: &JudgeTestInput,
    file_mode: bool,
    filename: &str,
    effective_timeout: u64,
    effective_mem_mb: u64,
    check_expected: bool,
) -> anyhow::Result<TestCaseRunResult> {
    let stdin_payload = if file_mode {
        let input_file_path = sandbox_dir.join(filename);
        if let Some(parent) = input_file_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&input_file_path, tc.input_data.as_bytes())?;
        None
    } else {
        Some(tc.input_data.as_str())
    };

    let mut cmd = Command::new("python");
    cmd.arg("-B")
        .arg("-u")
        .arg("main.py")
        .current_dir(sandbox_dir)
        .env("PYTHONUTF8", "1")
        .env("PYTHONIOENCODING", "utf-8");

    let out = run_command_with_limits(cmd, stdin_payload, effective_timeout, MAX_OUTPUT_BYTES).await?;
    let mem_limit_kb = (effective_mem_mb * 1024) as i64;
    let mem_kb = out.memory_kb;

    let is_tle = out.timed_out || out.runtime_ms > effective_timeout as i64;
    let reported_rt = if is_tle {
        effective_timeout as i64
    } else {
        out.runtime_ms.max(10)
    };

    let (status, error) = if is_tle {
        (
            "TLE".to_string(),
            Some(format!(
                "Time Limit Exceeded ({:.2}s > {:.2}s)",
                out.runtime_ms as f64 / 1000.0,
                effective_timeout as f64 / 1000.0
            )),
        )
    } else if out.stderr.contains("MemoryError") || mem_kb.is_some_and(|m| m > mem_limit_kb) {
        let mb = mem_kb.unwrap_or(mem_limit_kb) as f64 / 1024.0;
        (
            "MLE".to_string(),
            Some(format!(
                "Memory Limit Exceeded ({:.1} MB > {} MB)",
                mb, effective_mem_mb
            )),
        )
    } else if out.exit_code != Some(0) {
        (
            "RE".to_string(),
            Some(if out.stderr.trim().is_empty() {
                format!("Process exited with code {:?}", out.exit_code)
            } else {
                out.stderr.trim().to_string()
            }),
        )
    } else if out.truncated {
        (
            "RE".to_string(),
            Some("Output limit exceeded (5 MB)".to_string()),
        )
    } else if !check_expected {
        ("OK".to_string(), None)
    } else if compare_text_output(&out.stdout, &tc.expected_output) {
        ("AC".to_string(), None)
    } else {
        ("WA".to_string(), None)
    };

    Ok(TestCaseRunResult {
        idx: tc.idx,
        status,
        input: tc.input_data.clone(),
        expected: tc.expected_output.clone(),
        actual: out.stdout,
        runtime_ms: reported_rt,
        memory_kb: mem_kb,
        error,
        columns: None,
        rows: None,
    })
}

pub async fn judge_python(
    sandbox_root: &Path,
    code: &str,
    input_mode: &str,
    input_filename: Option<&str>,
    time_limit_ms: u64,
    memory_limit_mb: u64,
    tests: &[JudgeTestInput],
    check_expected: bool,
) -> anyhow::Result<JudgeRunResponse> {
    let sandbox = TempSandboxDir::create(sandbox_root)?;
    let script_path = sandbox.path.join("main.py");
    std::fs::write(&script_path, code.as_bytes())?;
    let runner_path = sandbox.path.join("_stcode_py_runner.py");
    std::fs::write(&runner_path, PY_RUNNER_SCRIPT.as_bytes())?;

    let effective_timeout = time_limit_ms.clamp(200, 15_000);
    let effective_mem_mb = memory_limit_mb.clamp(16, 2048);
    let mem_limit_kb = (effective_mem_mb * 1024) as i64;
    // Allow 24 MB headroom for Python runtime commit so valid code up to memory_limit_mb
    // is never killed prematurely while runaway allocations (e.g. 500 MB on 64 MB) fail instantly.
    let hard_cap_bytes = ((effective_mem_mb + 24) as usize).saturating_mul(1024 * 1024);

    let file_mode = input_mode.eq_ignore_ascii_case("file");
    let filename = sanitize_sandbox_filename(input_filename);

    let mut results = Vec::with_capacity(tests.len());
    let mut max_runtime = 0i64;
    let mut max_memory_kb: Option<i64> = None;

    let mut worker_opt: Option<PyWorker> = match PyWorker::spawn(&sandbox.path, hard_cap_bytes).await? {
        Ok(w) => Some(w),
        Err(syntax_err) => {
            // Preserve existing Python behavior: syntax error reports RE with traceback on first test
            if let Some(first) = tests.first() {
                results.push(TestCaseRunResult {
                    idx: first.idx,
                    status: "RE".to_string(),
                    input: first.input_data.clone(),
                    expected: first.expected_output.clone(),
                    actual: String::new(),
                    runtime_ms: 0,
                    memory_kb: None,
                    error: Some(syntax_err),
                    columns: None,
                    rows: None,
                });
            }
            return Ok(JudgeRunResponse {
                verdict: "RE".to_string(),
                runtime_ms: 0,
                memory_kb: None,
                compile_error: None,
                results,
            });
        }
    };

    for tc in tests {
        if worker_opt.is_none() {
            match PyWorker::spawn(&sandbox.path, hard_cap_bytes).await? {
                Ok(w) => worker_opt = Some(w),
                Err(syntax_err) => {
                    results.push(TestCaseRunResult {
                        idx: tc.idx,
                        status: "RE".to_string(),
                        input: tc.input_data.clone(),
                        expected: tc.expected_output.clone(),
                        actual: String::new(),
                        runtime_ms: 0,
                        memory_kb: None,
                        error: Some(syntax_err),
                        columns: None,
                        rows: None,
                    });
                    break;
                }
            }
        }

        let worker = worker_opt.as_mut().unwrap();
        let stdin_file_name = if file_mode {
            let input_file_path = sandbox.path.join(&filename);
            if let Some(parent) = input_file_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(&input_file_path, tc.input_data.as_bytes())?;
            None
        } else {
            let stdin_path = sandbox.path.join("_stcode_stdin.txt");
            std::fs::write(&stdin_path, tc.input_data.as_bytes())?;
            Some("_stcode_stdin.txt")
        };
        let req = PyRunnerReq {
            stdin_file: stdin_file_name,
            file_mode,
            filename: &filename,
            max_out: MAX_OUTPUT_BYTES,
        };
        let mut req_line = serde_json::to_string(&req)?;
        req_line.push('\n');

        let stop_flag = Arc::new(AtomicBool::new(false));
        let sampled_priv_kb = Arc::new(AtomicI64::new(0));
        let sampler_handle = worker.probe.as_ref().map(|probe| {
            let p = Arc::clone(probe);
            let stop = Arc::clone(&stop_flag);
            let peak = Arc::clone(&sampled_priv_kb);
            tokio::spawn(async move {
                while !stop.load(Ordering::Relaxed) {
                    if let Some(st) = p.memory_stats() {
                        peak.fetch_max(st.private_kb, Ordering::Relaxed);
                    }
                    tokio::time::sleep(Duration::from_millis(8)).await;
                }
            })
        });

        let write_ok = worker.stdin.write_all(req_line.as_bytes()).await.is_ok()
            && worker.stdin.flush().await.is_ok();

        let mut resp_line = String::new();
        let wait_limit = Duration::from_millis(effective_timeout + 150);
        let read_outcome = if write_ok {
            tokio::time::timeout(wait_limit, worker.stdout.read_line(&mut resp_line)).await
        } else {
            Ok(Ok(0))
        };

        stop_flag.store(true, Ordering::Relaxed);
        if let Some(h) = sampler_handle {
            let _ = h.await;
        }
        let sampled_kb = sampled_priv_kb.load(Ordering::Relaxed);

        match read_outcome {
            Ok(Ok(n)) if n > 0 => {
                let msg: PyRunnerMsg = serde_json::from_str(resp_line.trim())?;
                let peak_kb = msg.memory_kb.max(sampled_kb);
                let mem_opt = if peak_kb > 0 { Some(peak_kb) } else { None };
                let rt = msg.exec_ms.max(0);
                let is_tle = rt > effective_timeout as i64;
                let reported_rt = if is_tle {
                    effective_timeout as i64
                } else {
                    rt
                };
                if reported_rt > max_runtime {
                    max_runtime = reported_rt;
                }
                if let Some(m) = mem_opt {
                    max_memory_kb = Some(max_memory_kb.map_or(m, |cur| cur.max(m)));
                }

                let (status, error, should_stop) = if msg.oom || peak_kb > mem_limit_kb {
                    let mb = peak_kb as f64 / 1024.0;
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
                            rt as f64 / 1000.0,
                            effective_timeout as f64 / 1000.0
                        )),
                        true,
                    )
                } else if msg.exit_code != 0 {
                    (
                        "RE".to_string(),
                        Some(if msg.stderr.trim().is_empty() {
                            format!("Process exited with code {}", msg.exit_code)
                        } else {
                            msg.stderr.trim().to_string()
                        }),
                        false,
                    )
                } else if msg.truncated {
                    (
                        "RE".to_string(),
                        Some("Output limit exceeded (5 MB)".to_string()),
                        false,
                    )
                } else if !check_expected {
                    ("OK".to_string(), None, false)
                } else if compare_text_output(&msg.stdout, &tc.expected_output) {
                    ("AC".to_string(), None, false)
                } else {
                    ("WA".to_string(), None, false)
                };

                results.push(TestCaseRunResult {
                    idx: tc.idx,
                    status,
                    input: tc.input_data.clone(),
                    expected: tc.expected_output.clone(),
                    actual: msg.stdout,
                    runtime_ms: reported_rt,
                    memory_kb: mem_opt,
                    error,
                    columns: None,
                    rows: None,
                });

                if should_stop {
                    if let Some(mut w) = worker_opt.take() {
                        w.kill().await;
                    }
                    break;
                }
            }
            Err(_) => {
                // Hard timeout: terminate process tree via Job Object immediately
                let job_peak_kb = worker.job.as_ref().and_then(|j| j.peak_job_memory_kb()).unwrap_or(0);
                let peak_kb = sampled_kb.max(job_peak_kb);
                let mem_opt = if peak_kb > 0 { Some(peak_kb) } else { None };
                if let Some(mut w) = worker_opt.take() {
                    w.kill().await;
                }
                let rt = effective_timeout as i64;
                if rt > max_runtime {
                    max_runtime = rt;
                }
                if let Some(m) = mem_opt {
                    max_memory_kb = Some(max_memory_kb.map_or(m, |cur| cur.max(m)));
                }
                results.push(TestCaseRunResult {
                    idx: tc.idx,
                    status: "TLE".to_string(),
                    input: tc.input_data.clone(),
                    expected: tc.expected_output.clone(),
                    actual: String::new(),
                    runtime_ms: rt,
                    memory_kb: mem_opt,
                    error: Some(format!(
                        "Time Limit Exceeded (>{:.2}s)",
                        effective_timeout as f64 / 1000.0
                    )),
                    columns: None,
                    rows: None,
                });
                break;
            }
            Ok(Ok(_)) | Ok(Err(_)) => {
                // Worker exited mid-test (OOM kill by Job Object, os._exit, or segfault)
                let job_peak_kb = worker.job.as_ref().and_then(|j| j.peak_job_memory_kb()).unwrap_or(0);
                let exit_status = worker.child.wait().await.ok();
                let exit_code = exit_status.and_then(|s| s.code());
                if let Some(mut w) = worker_opt.take() {
                    w.kill().await;
                }

                let peak_kb = sampled_kb.max(job_peak_kb);
                let mem_opt = if peak_kb > 0 { Some(peak_kb) } else { None };
                if let Some(m) = mem_opt {
                    max_memory_kb = Some(max_memory_kb.map_or(m, |cur| cur.max(m)));
                }

                if peak_kb >= mem_limit_kb {
                    let mb = peak_kb as f64 / 1024.0;
                    results.push(TestCaseRunResult {
                        idx: tc.idx,
                        status: "MLE".to_string(),
                        input: tc.input_data.clone(),
                        expected: tc.expected_output.clone(),
                        actual: String::new(),
                        runtime_ms: 0,
                        memory_kb: mem_opt,
                        error: Some(format!(
                            "Memory Limit Exceeded ({:.1} MB > {} MB)",
                            mb, effective_mem_mb
                        )),
                        columns: None,
                        rows: None,
                    });
                    break;
                } else if exit_code == Some(0) {
                    // User code invoked os._exit(0) — re-run this single test cleanly in standalone mode
                    let fb = run_standalone_fallback(
                        &sandbox.path,
                        tc,
                        file_mode,
                        &filename,
                        effective_timeout,
                        effective_mem_mb,
                        check_expected,
                    )
                    .await?;
                    if fb.runtime_ms > max_runtime {
                        max_runtime = fb.runtime_ms;
                    }
                    if let Some(m) = fb.memory_kb {
                        max_memory_kb = Some(max_memory_kb.map_or(m, |cur| cur.max(m)));
                    }
                    let stop = fb.status == "TLE" || fb.status == "MLE";
                    results.push(fb);
                    if stop {
                        break;
                    }
                } else {
                    results.push(TestCaseRunResult {
                        idx: tc.idx,
                        status: "RE".to_string(),
                        input: tc.input_data.clone(),
                        expected: tc.expected_output.clone(),
                        actual: String::new(),
                        runtime_ms: 0,
                        memory_kb: mem_opt,
                        error: Some(format!(
                            "Process terminated unexpectedly (code {:?})",
                            exit_code
                        )),
                        columns: None,
                        rows: None,
                    });
                }
            }
        }
    }

    if let Some(w) = worker_opt {
        w.shutdown().await;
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
