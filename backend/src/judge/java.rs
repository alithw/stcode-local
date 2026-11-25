use std::path::Path;

use regex::Regex;
use tokio::process::Command;

use crate::judge::{
    aggregate_verdict, compare_text_output, run_command_with_limits, JudgeTestInput,
    TempSandboxDir, MAX_OUTPUT_BYTES,
};
use crate::models::{JudgeRunResponse, TestCaseRunResult};

#[derive(Debug, Clone)]
pub struct JavaSourceInfo {
    pub package_name: Option<String>,
    pub file_class_name: String,
    pub main_class_name: String,
}

fn strip_java_comments_and_strings(src: &str) -> String {
    let bytes = src.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;
    while i < len {
        if i + 1 < len && bytes[i] == b'/' && bytes[i + 1] == b'/' {
            i += 2;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
        } else if i + 1 < len && bytes[i] == b'/' && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                if bytes[i] == b'\n' {
                    out.push('\n');
                }
                i += 1;
            }
            i = (i + 2).min(len);
        } else if bytes[i] == b'"' {
            out.push(' ');
            i += 1;
            while i < len && bytes[i] != b'"' {
                if bytes[i] == b'\\' && i + 1 < len {
                    i += 2;
                } else {
                    i += 1;
                }
            }
            i = (i + 1).min(len);
        } else if bytes[i] == b'\'' {
            out.push(' ');
            i += 1;
            while i < len && bytes[i] != b'\'' {
                if bytes[i] == b'\\' && i + 1 < len {
                    i += 2;
                } else {
                    i += 1;
                }
            }
            i = (i + 1).min(len);
        } else {
            out.push(bytes[i] as char);
            i += 1;
        }
    }
    out
}

pub fn inspect_java_source(src: &str) -> JavaSourceInfo {
    let cleaned = strip_java_comments_and_strings(src);

    let pkg_re = Regex::new(r"(?m)^\s*package\s+([A-Za-z_][A-Za-z0-9_.]*)\s*;").unwrap();
    let package_name = pkg_re
        .captures(&cleaned)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string());

    let public_class_re = Regex::new(
        r"\bpublic\s+(?:(?:final|abstract|sealed|non-sealed)\s+)*class\s+([A-Za-z_][A-Za-z0-9_]*)\b",
    )
    .unwrap();
    let public_class = public_class_re
        .captures(&cleaned)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string());

    // Find all top-level class declarations with brace depth 0 and detect which contains main()
    let class_decl_re = Regex::new(
        r"\bclass\s+([A-Za-z_][A-Za-z0-9_]*)\b",
    )
    .unwrap();
    let main_re = Regex::new(
        r"\b(?:public\s+static|static\s+public)\s+void\s+main\s*\(",
    )
    .unwrap();

    let mut top_level_classes: Vec<(String, usize, usize)> = Vec::new();
    let mut depth: i32 = 0;
    let chars: Vec<(usize, char)> = cleaned.char_indices().collect();
    let mut idx = 0;
    while idx < chars.len() {
        let (byte_pos, ch) = chars[idx];
        if depth == 0 {
            if let Some(m) = class_decl_re.find_at(&cleaned, byte_pos) {
                if m.start() == byte_pos {
                    if let Some(cap) = class_decl_re.captures(&cleaned[byte_pos..]) {
                        let name = cap[1].to_string();
                        // Advance to opening brace of this class
                        let mut j = idx;
                        while j < chars.len() && chars[j].1 != '{' {
                            j += 1;
                        }
                        if j < chars.len() {
                            let start_body = chars[j].0;
                            let mut d = 0i32;
                            let mut k = j;
                            while k < chars.len() {
                                if chars[k].1 == '{' {
                                    d += 1;
                                } else if chars[k].1 == '}' {
                                    d -= 1;
                                    if d == 0 {
                                        let end_body = chars[k].0;
                                        top_level_classes.push((name, start_body, end_body));
                                        idx = k;
                                        break;
                                    }
                                }
                                k += 1;
                            }
                        }
                    }
                }
            }
        }
        if ch == '{' {
            depth += 1;
        } else if ch == '}' {
            depth = (depth - 1).max(0);
        }
        idx += 1;
    }

    let class_with_main = top_level_classes
        .iter()
        .find(|(_, start, end)| main_re.is_match(&cleaned[*start..=*end]))
        .map(|(name, _, _)| name.clone());

    let first_class = top_level_classes.first().map(|(n, _, _)| n.clone());

    let main_class_name = class_with_main
        .clone()
        .or_else(|| public_class.clone())
        .or_else(|| first_class.clone())
        .unwrap_or_else(|| "Main".to_string());

    let file_class_name = public_class.unwrap_or_else(|| main_class_name.clone());

    JavaSourceInfo {
        package_name,
        file_class_name,
        main_class_name,
    }
}

pub async fn judge_java(
    sandbox_root: &Path,
    code: &str,
    input_mode: &str,
    input_filename: Option<&str>,
    time_limit_ms: u64,
    tests: &[JudgeTestInput],
    check_expected: bool,
) -> anyhow::Result<JudgeRunResponse> {
    let sandbox = TempSandboxDir::create(sandbox_root)?;
    let info = inspect_java_source(code);

    let source_filename = format!("{}.java", info.file_class_name);
    let source_path = sandbox.path.join(&source_filename);
    std::fs::write(&source_path, code.as_bytes())?;

    // Compile with javac -encoding UTF-8 -d <sandbox> <source_filename>
    let mut javac = Command::new("javac");
    javac
        .args(["-encoding", "UTF-8", "-d"])
        .arg(&sandbox.path)
        .arg(&source_filename)
        .current_dir(&sandbox.path);

    let compile_out = run_command_with_limits(javac, None, 20_000, MAX_OUTPUT_BYTES).await?;
    if compile_out.timed_out || compile_out.exit_code != Some(0) {
        let err_msg = if compile_out.timed_out {
            "Java compilation timed out (>20s)".to_string()
        } else {
            let combined = format!("{}\n{}", compile_out.stderr.trim(), compile_out.stdout.trim());
            combined.trim().to_string()
        };
        return Ok(JudgeRunResponse {
            verdict: "CE".to_string(),
            runtime_ms: compile_out.runtime_ms,
            compile_error: Some(err_msg),
            results: Vec::new(),
        });
    }

    let fq_main = match &info.package_name {
        Some(pkg) => format!("{}.{}", pkg, info.main_class_name),
        None => info.main_class_name.clone(),
    };

    let effective_timeout = time_limit_ms.clamp(500, 20_000);
    let file_mode = input_mode.eq_ignore_ascii_case("file");
    let filename = input_filename
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("DATA.in");

    let mut results = Vec::with_capacity(tests.len());
    let mut max_runtime = 0i64;

    for tc in tests {
        let stdin_payload = if file_mode {
            let input_file_path = sandbox.path.join(filename);
            if let Some(parent) = input_file_path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(&input_file_path, tc.input_data.as_bytes())?;
            None
        } else {
            Some(tc.input_data.as_str())
        };

        let mut java_cmd = Command::new("java");
        java_cmd
            .args([
                "-Xmx256m",
                "-Dfile.encoding=UTF-8",
                "-Dsun.stdout.encoding=UTF-8",
                "-Dsun.stderr.encoding=UTF-8",
                "-cp",
            ])
            .arg(&sandbox.path)
            .arg(&fq_main)
            .current_dir(&sandbox.path);

        let out = run_command_with_limits(
            java_cmd,
            stdin_payload,
            effective_timeout,
            MAX_OUTPUT_BYTES,
        )
        .await?;

        if out.runtime_ms > max_runtime {
            max_runtime = out.runtime_ms;
        }

        let (status, error) = if out.timed_out {
            (
                "TLE".to_string(),
                Some(format!("Time Limit Exceeded (>{} ms)", effective_timeout)),
            )
        } else if out.exit_code != Some(0) {
            (
                "RE".to_string(),
                Some(if out.stderr.trim().is_empty() {
                    format!("JVM exited with code {:?}", out.exit_code)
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

        results.push(TestCaseRunResult {
            idx: tc.idx,
            status,
            input: tc.input_data.clone(),
            expected: tc.expected_output.clone(),
            actual: out.stdout,
            runtime_ms: out.runtime_ms,
            error,
            columns: None,
            rows: None,
        });
    }

    let verdict = if check_expected {
        aggregate_verdict(&results)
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
        compile_error: None,
        results,
    })
}
