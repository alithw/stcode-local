use std::path::Path;

use tokio::process::Command;

use crate::judge::{
    aggregate_verdict, compare_text_output, run_command_with_limits, JudgeTestInput,
    TempSandboxDir, MAX_OUTPUT_BYTES,
};
use crate::models::{JudgeRunResponse, TestCaseRunResult};

pub async fn judge_python(
    sandbox_root: &Path,
    code: &str,
    input_mode: &str,
    input_filename: Option<&str>,
    time_limit_ms: u64,
    tests: &[JudgeTestInput],
    check_expected: bool,
) -> anyhow::Result<JudgeRunResponse> {
    let sandbox = TempSandboxDir::create(sandbox_root)?;
    let script_path = sandbox.path.join("main.py");
    std::fs::write(&script_path, code.as_bytes())?;

    let effective_timeout = time_limit_ms.clamp(200, 15_000);
    let mut results = Vec::with_capacity(tests.len());
    let mut max_runtime = 0i64;

    let file_mode = input_mode.eq_ignore_ascii_case("file");
    let filename = input_filename
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("DATA.in");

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

        let mut cmd = Command::new("python");
        cmd.arg("-u")
            .arg("main.py")
            .current_dir(&sandbox.path)
            .env("PYTHONUTF8", "1")
            .env("PYTHONIOENCODING", "utf-8");

        let out = run_command_with_limits(cmd, stdin_payload, effective_timeout, MAX_OUTPUT_BYTES)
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
