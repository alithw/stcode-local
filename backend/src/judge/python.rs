use std::path::Path;
use std::process::Stdio;
use std::sync::{
    atomic::{AtomicBool, AtomicI64, Ordering},
    Arc,
};
use std::time::Duration;

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

use crate::judge::win_limits::{ProcessProbe, WinJobObject};
use crate::judge::{
    aggregate_verdict, b64_decode, compare_outputs, run_command_with_limits,
    sanitize_sandbox_filename, sanitize_sandbox_rel_path, JudgeOptions, JudgeTestInput,
    TempSandboxDir, MAX_OUTPUT_BYTES,
};
use crate::models::{JudgeRunResponse, TestCaseRunResult};

/// Mask Python comments and string literals (preserving indentation and line count)
/// so we can accurately detect `if __name__` and top-level `input(` / `sys.stdin`.
fn analyze_python_lines(code: &str) -> Vec<(usize, String, bool)> {
    // Returns per-line: (leading_spaces, masked_code_without_comments_or_strings, starts_in_multiline_str)
    let mut result = Vec::new();
    let mut in_triple: Option<u8> = None; // Some(b'"') or Some(b'\'')

    for raw_line in code.split('\n') {
        let line = raw_line.trim_end_matches('\r');
        let starts_in_ml = in_triple.is_some();
        let bytes = line.as_bytes();
        let len = bytes.len();

        let mut indent = 0usize;
        while indent < len && (bytes[indent] == b' ' || bytes[indent] == b'\t') {
            indent += if bytes[indent] == b'\t' { 4 } else { 1 };
        }

        let mut masked = String::with_capacity(len);
        let mut i = 0usize;
        while i < len {
            if let Some(q) = in_triple {
                if i + 2 < len && bytes[i] == q && bytes[i + 1] == q && bytes[i + 2] == q {
                    masked.push_str("   ");
                    i += 3;
                    in_triple = None;
                } else if bytes[i] == b'\\' && i + 1 < len {
                    masked.push_str("  ");
                    i += 2;
                } else {
                    masked.push(' ');
                    i += 1;
                }
                continue;
            }

            if bytes[i] == b'#' {
                break;
            }
            if i + 2 < len
                && ((bytes[i] == b'"' && bytes[i + 1] == b'"' && bytes[i + 2] == b'"')
                    || (bytes[i] == b'\'' && bytes[i + 1] == b'\'' && bytes[i + 2] == b'\''))
            {
                in_triple = Some(bytes[i]);
                masked.push_str("   ");
                i += 3;
                continue;
            }
            if bytes[i] == b'"' || bytes[i] == b'\'' {
                let q = bytes[i];
                masked.push(' ');
                i += 1;
                while i < len {
                    if bytes[i] == b'\\' && i + 1 < len {
                        masked.push_str("  ");
                        i += 2;
                    } else if bytes[i] == q {
                        masked.push(' ');
                        i += 1;
                        break;
                    } else {
                        masked.push(' ');
                        i += 1;
                    }
                }
                continue;
            }

            let ch = line[i..].chars().next().unwrap();
            masked.push(ch);
            i += ch.len_utf8();
        }

        result.push((indent, masked, starts_in_ml));
    }
    result
}

pub fn apply_python_fixed_main(
    user_code: &str,
    fixed_main_code: Option<&str>,
    mode: &str,
) -> String {
    let Some(fixed) = fixed_main_code.map(str::trim).filter(|s| !s.is_empty()) else {
        return user_code.to_string();
    };
    let mode_norm = mode.trim().to_ascii_lowercase();
    if mode_norm != "append_if_missing" && mode_norm != "replace" {
        return user_code.to_string();
    }

    let analyzed = analyze_python_lines(user_code);
    let if_name_re = Regex::new(r"\bif\s+\(?__name__\b").unwrap();
    let if_name_main_head_re = Regex::new(r"^if\s+\(?__name__\s*==").unwrap();
    let input_call_re = Regex::new(r"\binput\s*\(").unwrap();
    let sys_stdin_re = Regex::new(r"\bsys\.stdin\b").unwrap();
    let stdin_dot_re = Regex::new(r"\bstdin\.").unwrap();
    let from_sys_stdin_re = Regex::new(r"\bfrom\s+sys\s+import\b.*\bstdin\b").unwrap();

    if mode_norm == "append_if_missing" {
        let imports_stdin_directly = analyzed
            .iter()
            .any(|(_, m, _)| from_sys_stdin_re.is_match(m));
        let has_entry = analyzed.iter().any(|(indent, masked, starts_ml)| {
            if *starts_ml {
                return false;
            }
            let trimmed = masked.trim();
            if trimmed.is_empty() {
                return false;
            }
            if if_name_re.is_match(trimmed) {
                return true;
            }
            if *indent == 0 {
                if input_call_re.is_match(trimmed) || sys_stdin_re.is_match(trimmed) {
                    return true;
                }
                if imports_stdin_directly && stdin_dot_re.is_match(trimmed) {
                    return true;
                }
            }
            false
        });
        if has_entry {
            return user_code.to_string();
        }
        return format!("{}\n\n{}\n", user_code.trim_end(), fixed);
    }

    // mode == "replace": strip any top-level `if __name__ == ...:` block and append fixed_main_code
    let raw_lines: Vec<&str> = user_code.split('\n').collect();
    let mut kept: Vec<&str> = Vec::with_capacity(raw_lines.len());
    let mut skipping_main = false;
    for (idx, raw) in raw_lines.iter().enumerate() {
        let (indent, ref masked, starts_ml) = analyzed[idx];
        let trimmed_masked = masked.trim();
        let trimmed_raw = raw.trim();
        if skipping_main {
            if starts_ml || trimmed_raw.is_empty() || trimmed_raw.starts_with('#') || indent > 0 {
                continue;
            }
            skipping_main = false;
        }
        if !starts_ml && indent == 0 && if_name_main_head_re.is_match(trimmed_masked) {
            skipping_main = true;
            continue;
        }
        kept.push(raw);
    }
    let stripped = kept.join("\n");
    format!("{}\n\n{}\n", stripped.trim_end(), fixed)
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

fn materialize_python_multi_files_rust(
    sandbox_dir: &Path,
    raw_input: &str,
    default_filename: &str,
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
                        _ => {
                            let content = fobj.get("content").and_then(Value::as_str).unwrap_or("");
                            content.as_bytes().to_vec()
                        }
                    };
                    std::fs::write(&target, &bytes)?;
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
    Ok(None)
}

const PY_RUNNER_SCRIPT: &str = r#"
import time as _t
_BOOT_CPU_NS = _t.process_time_ns()

import base64
import ctypes
import gc
import io
import json
import os
import struct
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


def _java_utf(s):
    b = str(s).encode("utf-8")
    return struct.pack(">H", len(b)) + b


def _encode_java_data_int_stream(values):
    out = bytearray()
    for v in (values or []):
        out.extend(struct.pack(">i", int(v)))
    return bytes(out)


def _encode_java_object_int_list(values):
    vals = [int(v) for v in (values or [])]
    out = bytearray(b"\xac\xed\x00\x05")
    out.append(0x73)  # TC_OBJECT
    out.append(0x72)  # TC_CLASSDESC java.util.ArrayList
    out.extend(_java_utf("java.util.ArrayList"))
    out.extend(struct.pack(">q", 8683452581122892189))
    out.append(0x03)
    out.extend(struct.pack(">H", 1))
    out.append(ord("I"))
    out.extend(_java_utf("size"))
    out.append(0x78)
    out.append(0x70)
    out.extend(struct.pack(">i", len(vals)))
    out.extend(b"\x77\x04")
    out.extend(struct.pack(">i", len(vals)))
    for idx, v in enumerate(vals):
        out.append(0x73)  # TC_OBJECT
        if idx == 0:
            out.append(0x72)  # TC_CLASSDESC java.lang.Integer
            out.extend(_java_utf("java.lang.Integer"))
            out.extend(struct.pack(">q", 1360826667806852920))
            out.append(0x02)
            out.extend(struct.pack(">H", 1))
            out.append(ord("I"))
            out.extend(_java_utf("value"))
            out.append(0x78)
            out.append(0x72)  # superClassDesc java.lang.Number
            out.extend(_java_utf("java.lang.Number"))
            out.extend(struct.pack(">q", -8742448824652078965))
            out.append(0x02)
            out.extend(struct.pack(">H", 0))
            out.append(0x78)
            out.append(0x70)
        else:
            out.append(0x71)  # TC_REFERENCE Integer classDesc (0x7E0002)
            out.extend(struct.pack(">I", 0x007E0002))
        out.extend(struct.pack(">i", v))
    out.append(0x78)
    return bytes(out)


def _encode_java_object_string_list(values):
    vals = [str(v) for v in (values or [])]
    out = bytearray(b"\xac\xed\x00\x05")
    out.append(0x73)
    out.append(0x72)
    out.extend(_java_utf("java.util.ArrayList"))
    out.extend(struct.pack(">q", 8683452581122892189))
    out.append(0x03)
    out.extend(struct.pack(">H", 1))
    out.append(ord("I"))
    out.extend(_java_utf("size"))
    out.append(0x78)
    out.append(0x70)
    out.extend(struct.pack(">i", len(vals)))
    out.extend(b"\x77\x04")
    out.extend(struct.pack(">i", len(vals)))
    for s in vals:
        b = s.encode("utf-8")
        if len(b) <= 65535:
            out.append(0x74)  # TC_STRING
            out.extend(struct.pack(">H", len(b)))
        else:
            out.append(0x7C)  # TC_LONGSTRING
            out.extend(struct.pack(">Q", len(b)))
        out.extend(b)
    out.append(0x78)
    return bytes(out)


def _resolve_safe_path(base_dir, raw_path):
    if not raw_path or not isinstance(raw_path, str):
        return None
    cleaned = raw_path.replace("\\", "/").strip()
    if not cleaned or cleaned.startswith("/") or ":" in cleaned or "\x00" in cleaned:
        return None
    parts = [p for p in cleaned.split("/") if p and p != "."]
    if not parts or any(p == ".." for p in parts):
        return None
    target = os.path.abspath(os.path.join(base_dir, *parts))
    if os.path.commonpath([base_dir, target]) != base_dir or target == base_dir:
        return None
    return target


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

    generated_files = set()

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

        for old_path in list(generated_files):
            try:
                if os.path.exists(old_path):
                    os.remove(old_path)
            except Exception:
                pass
        generated_files.clear()

        inp_text = req.get("input")
        stdin_file = req.get("stdin_file")
        file_mode = bool(req.get("file_mode", False))
        multi_file = bool(req.get("multi_file", False))
        multi_spec_file = req.get("multi_spec_file")
        filename = req.get("filename") or "DATA.in"
        max_out = int(req.get("max_out", 5 * 1024 * 1024))

        stdin_fp = None
        if multi_file and multi_spec_file:
            spec_path = _resolve_safe_path(base_dir, multi_spec_file)
            raw_spec = ""
            if spec_path and os.path.exists(spec_path):
                with open(spec_path, "r", encoding="utf-8", errors="replace") as sf:
                    raw_spec = sf.read()
            parsed_multi = None
            try:
                cand = json.loads(raw_spec)
                if isinstance(cand, dict) and isinstance(cand.get("files"), list):
                    parsed_multi = cand
            except Exception:
                parsed_multi = None

            if parsed_multi is not None:
                for fitem in parsed_multi["files"]:
                    if not isinstance(fitem, dict):
                        continue
                    target = _resolve_safe_path(base_dir, fitem.get("path"))
                    if not target:
                        continue
                    parent = os.path.dirname(target)
                    if parent:
                        os.makedirs(parent, exist_ok=True)
                    fmt = str(fitem.get("format") or fitem.get("encoding") or "text").strip().lower()
                    if fmt in ("base64", "binary"):
                        data_bytes = base64.b64decode(fitem.get("content") or "")
                    elif fmt == "java_object_int_list":
                        data_bytes = _encode_java_object_int_list(fitem.get("values") or [])
                    elif fmt == "java_data_int_stream":
                        data_bytes = _encode_java_data_int_stream(fitem.get("values") or [])
                    elif fmt == "java_object_string_list":
                        data_bytes = _encode_java_object_string_list(fitem.get("values") or [])
                    else:
                        data_bytes = str(fitem.get("content") or "").encode("utf-8")
                    with open(target, "wb") as out_f:
                        out_f.write(data_bytes)
                    generated_files.add(target)
                stdin_str = str(parsed_multi.get("stdin") or "")
                stdin_fp = io.TextIOWrapper(io.BytesIO(stdin_str.encode("utf-8")), encoding="utf-8", errors="replace", newline=None)
            else:
                stdin_fp = io.TextIOWrapper(io.BytesIO(raw_spec.encode("utf-8")), encoding="utf-8", errors="replace", newline=None)
        elif file_mode:
            if inp_text is not None:
                target = _resolve_safe_path(base_dir, filename) or os.path.join(base_dir, "DATA.in")
                parent = os.path.dirname(target)
                if parent:
                    os.makedirs(parent, exist_ok=True)
                with open(target, "w", encoding="utf-8", newline="") as f:
                    f.write(inp_text)
                generated_files.add(target)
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
    multi_file: bool,
    multi_spec_file: Option<&'a str>,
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
    multi_file_mode: bool,
    filename: &str,
    effective_timeout: u64,
    effective_mem_mb: u64,
    check_expected: bool,
) -> anyhow::Result<TestCaseRunResult> {
    let owned_stdin: Option<String>;
    let stdin_payload = if multi_file_mode {
        owned_stdin = materialize_python_multi_files_rust(sandbox_dir, &tc.input_data, filename)?;
        owned_stdin.as_deref()
    } else if file_mode {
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
    } else if compare_outputs(&out.stdout, &tc.expected_output, tc.order_sensitive) {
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
    judge_python_with_options(
        sandbox_root,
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

pub async fn judge_python_with_options(
    sandbox_root: &Path,
    code: &str,
    input_mode: &str,
    input_filename: Option<&str>,
    time_limit_ms: u64,
    memory_limit_mb: u64,
    tests: &[JudgeTestInput],
    check_expected: bool,
    options: &JudgeOptions<'_>,
) -> anyhow::Result<JudgeRunResponse> {
    let sandbox = TempSandboxDir::create(sandbox_root)?;

    // 1. Write preset files into sandbox (utf8 or base64)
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
    }

    // 2. Apply fixed main harness (if configured)
    let final_code = apply_python_fixed_main(code, options.fixed_main_code, options.fixed_main_mode);

    let script_path = sandbox.path.join("main.py");
    std::fs::write(&script_path, final_code.as_bytes())?;
    let runner_path = sandbox.path.join("_stcode_py_runner.py");
    std::fs::write(&runner_path, PY_RUNNER_SCRIPT.as_bytes())?;

    let effective_timeout = time_limit_ms.clamp(200, 15_000);
    let effective_mem_mb = memory_limit_mb.clamp(16, 2048);
    let mem_limit_kb = (effective_mem_mb * 1024) as i64;
    // Allow 24 MB headroom for Python runtime commit so valid code up to memory_limit_mb
    // is never killed prematurely while runaway allocations (e.g. 500 MB on 64 MB) fail instantly.
    let hard_cap_bytes = ((effective_mem_mb + 24) as usize).saturating_mul(1024 * 1024);

    let file_mode = input_mode.eq_ignore_ascii_case("file");
    let multi_file_mode = input_mode.eq_ignore_ascii_case("multi_file");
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
        let (stdin_file_name, multi_spec_file_name) = if multi_file_mode {
            let spec_path = sandbox.path.join("_stcode_multifile.json");
            std::fs::write(&spec_path, tc.input_data.as_bytes())?;
            (None, Some("_stcode_multifile.json"))
        } else if file_mode {
            let input_file_path = sandbox.path.join(&filename);
            if let Some(parent) = input_file_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(&input_file_path, tc.input_data.as_bytes())?;
            (None, None)
        } else {
            let stdin_path = sandbox.path.join("_stcode_stdin.txt");
            std::fs::write(&stdin_path, tc.input_data.as_bytes())?;
            (Some("_stcode_stdin.txt"), None)
        };
        let req = PyRunnerReq {
            stdin_file: stdin_file_name,
            file_mode,
            multi_file: multi_file_mode,
            multi_spec_file: multi_spec_file_name,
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
                } else if compare_outputs(&msg.stdout, &tc.expected_output, tc.order_sensitive) {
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
                        multi_file_mode,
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
