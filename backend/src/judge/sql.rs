use std::time::Instant;

use quick_xml::events::Event;
use quick_xml::{Reader, XmlVersion};
use serde_json::{json, Value};
use tokio::process::Command;

use crate::config::AppConfig;
use crate::judge::{
    aggregate_verdict, compare_sql_tables, run_command_with_limits, JudgeTestInput,
    TempSandboxDir, MAX_OUTPUT_BYTES,
};
use crate::models::{JudgeRunResponse, SqlExecuteResponse, TestCaseRunResult};

const RESULT_MARKER: &str = "__STCODE_BEGIN_RESULT__";
const TIMING_MARKER_PREFIX: &str = "__STCODE_EXEC_US__:";
const MYSQL_TIMING_COL: &str = "__stcode_exec_us";

fn micros_to_ms(us: i64) -> i64 {
    if us <= 0 {
        1
    } else {
        ((us + 500) / 1000).max(1)
    }
}

fn append_mysql_stmt(script: &mut String, sql: &str) {
    script.push_str(sql);
    let last_code_line = sql
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with("--") && !l.starts_with('#'));
    let needs_semi = !last_code_line.is_some_and(|l| l.ends_with(';'));
    script.push('\n');
    if needs_semi {
        script.push_str(";\n");
    }
}

fn extract_tsql_exec_ms(stdout: &str) -> Option<i64> {
    let mut last_us: Option<i64> = None;
    for line in stdout.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix(TIMING_MARKER_PREFIX) {
            if let Ok(us) = rest.trim().parse::<i64>() {
                last_us = Some(us);
            }
        }
    }
    last_us.map(micros_to_ms)
}

#[derive(Debug, Clone)]
pub struct ParsedSqlTable {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Value>>,
}

/// Parse expected_output string from test_cases into (columns, rows).
/// Accepts canonical JSON `{"columns":[...],"rows":[[...]]}` or fallback TSV.
pub fn parse_expected_sql_table(raw: &str) -> ParsedSqlTable {
    let trimmed = raw.trim();
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        if let Some(obj) = val.as_object() {
            let columns: Vec<String> = obj
                .get("columns")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .map(|c| c.as_str().unwrap_or("").to_string())
                        .collect()
                })
                .unwrap_or_default();
            let rows: Vec<Vec<Value>> = obj
                .get("rows")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .map(|row| row.as_array().cloned().unwrap_or_default())
                        .collect()
                })
                .unwrap_or_default();
            return ParsedSqlTable { columns, rows };
        }
    }

    // Fallback TSV parser
    let lines: Vec<&str> = trimmed
        .lines()
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| !l.trim().is_empty())
        .collect();
    if lines.is_empty() {
        return ParsedSqlTable {
            columns: vec![],
            rows: vec![],
        };
    }
    let columns: Vec<String> = lines[0].split('\t').map(|s| s.trim().to_string()).collect();
    let rows: Vec<Vec<Value>> = lines[1..]
        .iter()
        .map(|line| {
            line.split('\t')
                .map(|cell| {
                    let c = cell.trim();
                    if c.eq_ignore_ascii_case("NULL") {
                        Value::Null
                    } else {
                        Value::String(c.to_string())
                    }
                })
                .collect()
        })
        .collect();
    ParsedSqlTable { columns, rows }
}

fn is_sqlcmd_separator_line(line: &str, col_count: usize) -> bool {
    let parts: Vec<&str> = line.split('\t').collect();
    if parts.len() != col_count || parts.is_empty() {
        return false;
    }
    parts
        .iter()
        .all(|p| !p.is_empty() && p.chars().all(|c| c == '-'))
}

fn parse_tsql_output(stdout: &str) -> ParsedSqlTable {
    let section = match stdout.rfind(RESULT_MARKER) {
        Some(idx) => &stdout[idx + RESULT_MARKER.len()..],
        None => stdout,
    };

    let owned_section = section.replace("\r\n", "\n");
    let lines: Vec<&str> = owned_section.split('\n').collect();

    // Find all header+separator positions and pick the LAST result table
    let mut header_positions: Vec<(usize, usize)> = Vec::new();
    for i in 0..lines.len().saturating_sub(1) {
        let header_cols: Vec<&str> = lines[i].split('\t').collect();
        if !header_cols.is_empty() && is_sqlcmd_separator_line(lines[i + 1], header_cols.len()) {
            header_positions.push((i, header_cols.len()));
        }
    }

    let Some(&(hdr_idx, col_count)) = header_positions.last() else {
        return ParsedSqlTable {
            columns: vec![],
            rows: vec![],
        };
    };

    let columns: Vec<String> = lines[hdr_idx]
        .split('\t')
        .map(|s| s.trim().to_string())
        .collect();

    let mut rows = Vec::new();
    for &line in &lines[hdr_idx + 2..] {
        if line.is_empty() {
            continue;
        }
        let trimmed = line.trim();
        if trimmed.starts_with(TIMING_MARKER_PREFIX)
            || trimmed.starts_with("Msg ")
            || (trimmed.starts_with('(') && trimmed.ends_with("affected)"))
        {
            break;
        }
        let mut cells: Vec<Value> = line
            .split('\t')
            .map(|c| {
                if c == "NULL" {
                    Value::Null
                } else {
                    Value::String(c.to_string())
                }
            })
            .collect();
        while cells.len() < col_count {
            cells.push(Value::String(String::new()));
        }
        cells.truncate(col_count);
        rows.push(cells);
    }

    ParsedSqlTable { columns, rows }
}

fn parse_mariadb_xml_fragment(xml: &str) -> ParsedSqlTable {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(false);

    let mut columns: Vec<String> = Vec::new();
    let mut rows: Vec<Vec<Value>> = Vec::new();
    let mut current_row: Vec<Value> = Vec::new();
    let mut in_row = false;
    let mut in_field = false;
    let mut field_is_null = false;
    let mut field_text = String::new();
    let mut capture_cols = true;

    loop {
        match reader.read_event() {
            Ok(Event::Start(ref e)) => match e.name().as_ref() {
                "row" => {
                    in_row = true;
                    current_row.clear();
                }
                "field" if in_row => {
                    in_field = true;
                    field_is_null = false;
                    field_text.clear();
                    for attr in e.attributes().flatten() {
                        let key = attr.key.as_ref();
                        if key == "name" && capture_cols {
                            if let Ok(val) = attr.normalized_value(XmlVersion::Explicit1_0) {
                                columns.push(val.to_string());
                            }
                        } else if key == "xsi:nil" {
                            if let Ok(val) = attr.normalized_value(XmlVersion::Explicit1_0) {
                                if val == "true" {
                                    field_is_null = true;
                                }
                            }
                        }
                    }
                }
                _ => {}
            },
            Ok(Event::Empty(ref e)) => {
                if e.name().as_ref() == "field" && in_row {
                    let mut is_null = false;
                    for attr in e.attributes().flatten() {
                        let key = attr.key.as_ref();
                        if key == "name" && capture_cols {
                            if let Ok(val) = attr.normalized_value(XmlVersion::Explicit1_0) {
                                columns.push(val.to_string());
                            }
                        } else if key == "xsi:nil" {
                            if let Ok(val) = attr.normalized_value(XmlVersion::Explicit1_0) {
                                if val == "true" {
                                    is_null = true;
                                }
                            }
                        }
                    }
                    if is_null {
                        current_row.push(Value::Null);
                    } else {
                        current_row.push(Value::String(String::new()));
                    }
                }
            }
            Ok(Event::Text(e)) if in_field => {
                field_text.push_str(&e.xml_content(XmlVersion::Explicit1_0));
            }
            Ok(Event::GeneralRef(e)) if in_field => {
                if let Ok(Some(ch)) = e.resolve_char_ref() {
                    field_text.push(ch);
                } else {
                    match e.as_ref() {
                        "lt" => field_text.push('<'),
                        "gt" => field_text.push('>'),
                        "amp" => field_text.push('&'),
                        "quot" => field_text.push('"'),
                        "apos" => field_text.push('\''),
                        other => {
                            field_text.push('&');
                            field_text.push_str(other);
                            field_text.push(';');
                        }
                    }
                }
            }
            Ok(Event::End(ref e)) => match e.name().as_ref() {
                "field" if in_field => {
                    if field_is_null {
                        current_row.push(Value::Null);
                    } else {
                        current_row.push(Value::String(std::mem::take(&mut field_text)));
                    }
                    in_field = false;
                }
                "row" if in_row => {
                    capture_cols = false;
                    rows.push(std::mem::take(&mut current_row));
                    in_row = false;
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
    }

    ParsedSqlTable { columns, rows }
}

fn parse_mariadb_xml_output(stdout: &str) -> (ParsedSqlTable, Option<i64>) {
    let fragments: Vec<&str> = stdout
        .split("<?xml version=\"1.0\"?>")
        .map(str::trim)
        .filter(|s| s.contains("<resultset"))
        .collect();

    let mut marker_idx: Option<usize> = None;
    let mut exec_ms: Option<i64> = None;
    let mut parsed_list = Vec::with_capacity(fragments.len());
    for frag in fragments.iter() {
        let tbl = parse_mariadb_xml_fragment(frag);
        let is_timing = tbl.columns.len() == 1
            && tbl.columns[0] == MYSQL_TIMING_COL
            && tbl.rows.len() == 1;
        if is_timing {
            if let Some(us_str) = tbl.rows[0].first().and_then(|v| v.as_str()) {
                if let Ok(us) = us_str.trim().parse::<i64>() {
                    exec_ms = Some(micros_to_ms(us));
                }
            }
            continue;
        }
        let is_marker = tbl.columns.len() == 1
            && tbl.columns[0] == "__stcode_marker"
            && tbl.rows.len() == 1
            && tbl.rows[0].first().and_then(|v| v.as_str()) == Some(RESULT_MARKER);
        if is_marker {
            marker_idx = Some(parsed_list.len());
        }
        parsed_list.push(tbl);
    }

    let table = match marker_idx {
        Some(m_idx) => {
            if m_idx + 1 < parsed_list.len() {
                parsed_list.pop().unwrap()
            } else {
                ParsedSqlTable {
                    columns: vec![],
                    rows: vec![],
                }
            }
        }
        None => parsed_list.pop().unwrap_or(ParsedSqlTable {
            columns: vec![],
            rows: vec![],
        }),
    };
    (table, exec_ms)
}

pub async fn execute_tsql(
    config: &AppConfig,
    setup_sql: &str,
    extra_setup_sql: &str,
    user_sql: &str,
    verify_sql: Option<&str>,
    timeout_ms: u64,
) -> SqlExecuteResponse {
    let start = Instant::now();
    let short_id = &uuid::Uuid::new_v4().simple().to_string()[..12];
    let schema = format!("s_{short_id}");
    let user = format!("u_{short_id}");

    let sandbox = match TempSandboxDir::create(&config.sandbox_root) {
        Ok(s) => s,
        Err(e) => {
            return SqlExecuteResponse {
                ok: false,
                columns: vec![],
                rows: vec![],
                row_count: 0,
                runtime_ms: start.elapsed().as_millis() as i64,
                error: Some(format!("Sandbox init failed: {}", e)),
            };
        }
    };

    let mut script = format!(
        "SET NOCOUNT ON;\n\
         EXEC('CREATE SCHEMA [{schema}]');\n\
         CREATE USER [{user}] WITHOUT LOGIN WITH DEFAULT_SCHEMA = [{schema}];\n\
         GRANT CONTROL ON SCHEMA::[{schema}] TO [{user}];\n\
         GRANT CREATE TABLE TO [{user}];\n\
         GRANT CREATE VIEW TO [{user}];\n\
         GRANT CREATE PROCEDURE TO [{user}];\n\
         GRANT CREATE FUNCTION TO [{user}];\n\
         GO\n\
         SET NOCOUNT ON;\n\
         EXECUTE AS USER = '{user}';\n\
         GO\n"
    );

    if !setup_sql.trim().is_empty() {
        script.push_str("SET NOCOUNT ON;\n");
        script.push_str(setup_sql);
        script.push_str("\nGO\n");
    }
    if !extra_setup_sql.trim().is_empty() {
        script.push_str("SET NOCOUNT ON;\n");
        script.push_str(extra_setup_sql);
        script.push_str("\nGO\n");
    }

    if let Some(vsql) = verify_sql.filter(|s| !s.trim().is_empty()) {
        script.push_str(
            "SET NOCOUNT ON;\n\
             DECLARE @__stcode_t0 DATETIME2(7) = SYSDATETIME();\n\
             EXEC sys.sp_set_session_context @key = N'__stcode_t0', @value = @__stcode_t0;\n\
             GO\n\
             SET NOCOUNT ON;\n",
        );
        script.push_str(user_sql);
        script.push_str(&format!(
            "\nGO\n\
             SET NOCOUNT ON;\n\
             PRINT '{TIMING_MARKER_PREFIX}' + CAST(DATEDIFF_BIG(MICROSECOND, CAST(SESSION_CONTEXT(N'__stcode_t0') AS DATETIME2(7)), SYSDATETIME()) AS VARCHAR(30));\n\
             PRINT '{RESULT_MARKER}';\n\
             GO\n\
             SET NOCOUNT ON;\n"
        ));
        script.push_str(vsql);
        script.push_str("\nGO\n");
    } else {
        script.push_str(&format!(
            "SET NOCOUNT ON;\n\
             PRINT '{RESULT_MARKER}';\n\
             DECLARE @__stcode_t0 DATETIME2(7) = SYSDATETIME();\n\
             EXEC sys.sp_set_session_context @key = N'__stcode_t0', @value = @__stcode_t0;\n\
             GO\n\
             SET NOCOUNT ON;\n"
        ));
        script.push_str(user_sql);
        script.push_str(&format!(
            "\nGO\n\
             SET NOCOUNT ON;\n\
             PRINT '{TIMING_MARKER_PREFIX}' + CAST(DATEDIFF_BIG(MICROSECOND, CAST(SESSION_CONTEXT(N'__stcode_t0') AS DATETIME2(7)), SYSDATETIME()) AS VARCHAR(30));\n\
             GO\n"
        ));
    }

    let run_file = sandbox.path.join("run.sql");
    if let Err(e) = std::fs::write(&run_file, script.as_bytes()) {
        return SqlExecuteResponse {
            ok: false,
            columns: vec![],
            rows: vec![],
            row_count: 0,
            runtime_ms: start.elapsed().as_millis() as i64,
            error: Some(e.to_string()),
        };
    }

    let mut cmd = Command::new("sqlcmd");
    cmd.args([
        "-S",
        &config.mssql_server,
        "-E",
        "-C",
        "-d",
        &config.mssql_db,
        "-b",
        "-f",
        "65001",
        "-W",
        "-w",
        "65535",
        "-s",
        "\t",
        "-i",
    ])
    .arg(&run_file);

    let run_res = run_command_with_limits(cmd, None, timeout_ms.clamp(1000, 30_000), MAX_OUTPUT_BYTES).await;

    // ALWAYS clean up ephemeral schema and user
    let cleanup_sql = format!(
        "SET NOCOUNT ON;\n\
         DECLARE @sql NVARCHAR(MAX) = N'';\n\
         SELECT @sql += N'ALTER TABLE ' + QUOTENAME(OBJECT_SCHEMA_NAME(parent_object_id)) + N'.' + QUOTENAME(OBJECT_NAME(parent_object_id)) + N' DROP CONSTRAINT ' + QUOTENAME(name) + N';'\n\
         FROM sys.foreign_keys WHERE schema_id = SCHEMA_ID('{schema}');\n\
         EXEC sp_executesql @sql;\n\
         SET @sql = N'';\n\
         SELECT @sql += N'DROP ' + CASE type WHEN 'U' THEN N'TABLE ' WHEN 'V' THEN N'VIEW ' WHEN 'P' THEN N'PROCEDURE ' ELSE N'FUNCTION ' END + QUOTENAME(SCHEMA_NAME(schema_id)) + N'.' + QUOTENAME(name) + N';'\n\
         FROM sys.objects WHERE schema_id = SCHEMA_ID('{schema}') AND type IN ('U','V','P','FN','IF','TF');\n\
         EXEC sp_executesql @sql;\n\
         IF USER_ID('{user}') IS NOT NULL DROP USER [{user}];\n\
         IF SCHEMA_ID('{schema}') IS NOT NULL EXEC('DROP SCHEMA [{schema}]');\n"
    );
    let cleanup_file = sandbox.path.join("cleanup.sql");
    if std::fs::write(&cleanup_file, cleanup_sql.as_bytes()).is_ok() {
        let mut cleanup_cmd = Command::new("sqlcmd");
        cleanup_cmd
            .args([
                "-S",
                &config.mssql_server,
                "-E",
                "-C",
                "-d",
                &config.mssql_db,
                "-f",
                "65001",
                "-i",
            ])
            .arg(&cleanup_file);
        let _ = run_command_with_limits(cleanup_cmd, None, 10_000, 64 * 1024).await;
    }

    let runtime_ms = start.elapsed().as_millis() as i64;
    match run_res {
        Ok(out) => {
            if out.timed_out {
                SqlExecuteResponse {
                    ok: false,
                    columns: vec![],
                    rows: vec![],
                    row_count: 0,
                    runtime_ms,
                    error: Some(format!("T-SQL execution timed out (>{} ms)", timeout_ms)),
                }
            } else if out.exit_code != Some(0) {
                let msg = format!("{}\n{}", out.stderr.trim(), out.stdout.trim());
                // Filter marker line if present in error output
                let cleaned: Vec<&str> = msg
                    .lines()
                    .filter(|l| l.trim() != RESULT_MARKER && !l.trim().is_empty())
                    .collect();
                SqlExecuteResponse {
                    ok: false,
                    columns: vec![],
                    rows: vec![],
                    row_count: 0,
                    runtime_ms,
                    error: Some(cleaned.join("\n")),
                }
            } else {
                let tbl = parse_tsql_output(&out.stdout);
                let query_ms = extract_tsql_exec_ms(&out.stdout).unwrap_or(runtime_ms.max(1));
                let row_count = tbl.rows.len();
                SqlExecuteResponse {
                    ok: true,
                    columns: tbl.columns,
                    rows: tbl.rows,
                    row_count,
                    runtime_ms: query_ms,
                    error: None,
                }
            }
        }
        Err(e) => SqlExecuteResponse {
            ok: false,
            columns: vec![],
            rows: vec![],
            row_count: 0,
            runtime_ms,
            error: Some(format!("Failed to invoke sqlcmd: {}", e)),
        },
    }
}

pub async fn execute_mysql(
    config: &AppConfig,
    setup_sql: &str,
    extra_setup_sql: &str,
    user_sql: &str,
    verify_sql: Option<&str>,
    timeout_ms: u64,
) -> SqlExecuteResponse {
    let start = Instant::now();
    let short_id = &uuid::Uuid::new_v4().simple().to_string()[..12];
    let db_name = format!("run_{short_id}");

    let mut script = format!(
        "CREATE DATABASE `{db_name}` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;\n\
         USE `{db_name}`;\n"
    );

    if !setup_sql.trim().is_empty() {
        append_mysql_stmt(&mut script, setup_sql);
    }
    if !extra_setup_sql.trim().is_empty() {
        append_mysql_stmt(&mut script, extra_setup_sql);
    }

    if let Some(vsql) = verify_sql.filter(|s| !s.trim().is_empty()) {
        script.push_str("SET @__stcode_t0 = NOW(6);\n");
        append_mysql_stmt(&mut script, user_sql);
        script.push_str("SET @__stcode_us = TIMESTAMPDIFF(MICROSECOND, @__stcode_t0, NOW(6));\n");
        script.push_str(&format!(
            "SELECT '{RESULT_MARKER}' AS __stcode_marker;\n"
        ));
        append_mysql_stmt(&mut script, vsql);
        script.push_str(&format!("SELECT @__stcode_us AS {MYSQL_TIMING_COL};\n"));
    } else {
        script.push_str(&format!(
            "SELECT '{RESULT_MARKER}' AS __stcode_marker;\n"
        ));
        script.push_str("SET @__stcode_t0 = NOW(6);\n");
        append_mysql_stmt(&mut script, user_sql);
        script.push_str(&format!(
            "SELECT TIMESTAMPDIFF(MICROSECOND, @__stcode_t0, NOW(6)) AS {MYSQL_TIMING_COL};\n"
        ));
    }

    let exe = config.mariadb_client_exe();
    let mut cmd = Command::new(&exe);
    cmd.args([
        "-h",
        &config.mariadb_host,
        "-P",
        &config.mariadb_port.to_string(),
        "-u",
        "root",
        "--skip-ssl",
        "--default-character-set=utf8mb4",
        "--xml",
    ]);

    let run_res = run_command_with_limits(
        cmd,
        Some(&script),
        timeout_ms.clamp(1000, 30_000),
        MAX_OUTPUT_BYTES,
    )
    .await;

    // ALWAYS drop ephemeral database
    let mut drop_cmd = Command::new(&exe);
    drop_cmd.args([
        "-h",
        &config.mariadb_host,
        "-P",
        &config.mariadb_port.to_string(),
        "-u",
        "root",
        "--skip-ssl",
        "-e",
        &format!("DROP DATABASE IF EXISTS `{db_name}`;"),
    ]);
    let _ = run_command_with_limits(drop_cmd, None, 10_000, 16 * 1024).await;

    let runtime_ms = start.elapsed().as_millis() as i64;
    match run_res {
        Ok(out) => {
            if out.timed_out {
                SqlExecuteResponse {
                    ok: false,
                    columns: vec![],
                    rows: vec![],
                    row_count: 0,
                    runtime_ms,
                    error: Some(format!("MySQL execution timed out (>{} ms)", timeout_ms)),
                }
            } else if out.exit_code != Some(0) {
                let err = if out.stderr.trim().is_empty() {
                    out.stdout.trim().to_string()
                } else {
                    out.stderr.trim().to_string()
                };
                SqlExecuteResponse {
                    ok: false,
                    columns: vec![],
                    rows: vec![],
                    row_count: 0,
                    runtime_ms,
                    error: Some(err),
                }
            } else {
                let (tbl, exec_ms) = parse_mariadb_xml_output(&out.stdout);
                let row_count = tbl.rows.len();
                SqlExecuteResponse {
                    ok: true,
                    columns: tbl.columns,
                    rows: tbl.rows,
                    row_count,
                    runtime_ms: exec_ms.unwrap_or(runtime_ms.max(1)),
                    error: None,
                }
            }
        }
        Err(e) => SqlExecuteResponse {
            ok: false,
            columns: vec![],
            rows: vec![],
            row_count: 0,
            runtime_ms,
            error: Some(format!("Failed to invoke mariadb client: {}", e)),
        },
    }
}

pub async fn judge_sql(
    config: &AppConfig,
    dialect: &str,
    setup_sql: &str,
    user_sql: &str,
    verify_sql: Option<&str>,
    time_limit_ms: u64,
    tests: &[JudgeTestInput],
    check_expected: bool,
) -> anyhow::Result<JudgeRunResponse> {
    let dialect_norm = dialect.trim().to_lowercase();
    let effective_timeout = time_limit_ms.clamp(1000, 30_000);

    // Ensure at least 1 execution even if problem has 0 test cases in custom run
    let fallback_tests;
    let test_slice: &[JudgeTestInput] = if tests.is_empty() {
        fallback_tests = vec![JudgeTestInput {
            idx: 1,
            input_data: String::new(),
            expected_output: String::new(),
            order_sensitive: false,
        }];
        &fallback_tests
    } else {
        tests
    };

    let exec_responses: Vec<SqlExecuteResponse> =
        if test_slice.len() > 1
            && matches!(
                dialect_norm.as_str(),
                "mysql" | "mariadb" | "tsql" | "mssql" | "sqlserver"
            )
        {
            let is_mysql = matches!(dialect_norm.as_str(), "mysql" | "mariadb");
            let concurrency = if is_mysql { 6 } else { 4 };
            let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(concurrency));
            let mut join_set = tokio::task::JoinSet::new();
            for (pos, tc) in test_slice.iter().enumerate() {
                let permit_sem = sem.clone();
                let cfg = config.clone();
                let setup = setup_sql.to_string();
                let extra = tc.input_data.clone();
                let usql = user_sql.to_string();
                let vsql = verify_sql.map(str::to_string);
                join_set.spawn(async move {
                    let _permit = permit_sem.acquire_owned().await.ok();
                    let res = if is_mysql {
                        execute_mysql(
                            &cfg,
                            &setup,
                            &extra,
                            &usql,
                            vsql.as_deref(),
                            effective_timeout,
                        )
                        .await
                    } else {
                        execute_tsql(
                            &cfg,
                            &setup,
                            &extra,
                            &usql,
                            vsql.as_deref(),
                            effective_timeout,
                        )
                        .await
                    };
                    (pos, res)
                });
            }
            let mut ordered: Vec<Option<SqlExecuteResponse>> = vec![None; test_slice.len()];
            while let Some(joined) = join_set.join_next().await {
                if let Ok((pos, res)) = joined {
                    ordered[pos] = Some(res);
                }
            }
            ordered
                .into_iter()
                .map(|o| {
                    o.unwrap_or(SqlExecuteResponse {
                        ok: false,
                        columns: vec![],
                        rows: vec![],
                        row_count: 0,
                        runtime_ms: 0,
                        error: Some("SQL task failed".into()),
                    })
                })
                .collect()
        } else {
            let mut seq = Vec::with_capacity(test_slice.len());
            for tc in test_slice {
                let res = match dialect_norm.as_str() {
                    "tsql" | "mssql" | "sqlserver" => {
                        execute_tsql(
                            config,
                            setup_sql,
                            &tc.input_data,
                            user_sql,
                            verify_sql,
                            effective_timeout,
                        )
                        .await
                    }
                    "mysql" | "mariadb" => {
                        execute_mysql(
                            config,
                            setup_sql,
                            &tc.input_data,
                            user_sql,
                            verify_sql,
                            effective_timeout,
                        )
                        .await
                    }
                    other => SqlExecuteResponse {
                        ok: false,
                        columns: vec![],
                        rows: vec![],
                        row_count: 0,
                        runtime_ms: 0,
                        error: Some(format!("Unsupported SQL dialect: {}", other)),
                    },
                };
                seq.push(res);
            }
            seq
        };

    let mut results = Vec::with_capacity(test_slice.len());
    let mut max_runtime = 0i64;

    for (tc, exec_res) in test_slice.iter().zip(exec_responses.into_iter()) {
        let actual_json = serde_json::to_string(&json!({
            "columns": exec_res.columns,
            "rows": exec_res.rows,
        }))
        .unwrap_or_default();

        let (status, error, reported_rt) = if !exec_res.ok {
            let err_str = exec_res.error.clone().unwrap_or_else(|| "SQL error".into());
            let is_timeout = err_str.contains("timed out");
            let st = if is_timeout { "TLE" } else { "RE" };
            let rt = if is_timeout {
                effective_timeout as i64
            } else {
                exec_res.runtime_ms.max(1)
            };
            (st.to_string(), Some(err_str), rt)
        } else if exec_res.runtime_ms > effective_timeout as i64 {
            (
                "TLE".to_string(),
                Some(format!(
                    "Time Limit Exceeded ({} ms > {} ms)",
                    exec_res.runtime_ms, effective_timeout
                )),
                effective_timeout as i64,
            )
        } else if !check_expected {
            ("OK".to_string(), None, exec_res.runtime_ms.max(1))
        } else {
            let expected_tbl = parse_expected_sql_table(&tc.expected_output);
            // Special case: MariaDB --xml omits column headers when 0 rows returned
            let matched = if expected_tbl.rows.is_empty()
                && exec_res.rows.is_empty()
                && exec_res.columns.is_empty()
            {
                true
            } else {
                compare_sql_tables(
                    &exec_res.columns,
                    &exec_res.rows,
                    &expected_tbl.columns,
                    &expected_tbl.rows,
                    tc.order_sensitive,
                )
            };
            if matched {
                ("AC".to_string(), None, exec_res.runtime_ms.max(1))
            } else {
                ("WA".to_string(), None, exec_res.runtime_ms.max(1))
            }
        };

        if reported_rt > max_runtime {
            max_runtime = reported_rt;
        }

        results.push(TestCaseRunResult {
            idx: tc.idx,
            status,
            input: tc.input_data.clone(),
            expected: tc.expected_output.clone(),
            actual: actual_json,
            runtime_ms: reported_rt,
            memory_kb: None,
            error,
            columns: Some(exec_res.columns),
            rows: Some(exec_res.rows),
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
        memory_kb: None,
        compile_error: None,
        results,
    })
}
