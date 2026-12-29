use axum::{extract::State, Json};
use sqlx::Row;

use crate::error::{AppError, AppResult};
use crate::judge::{
    java::judge_java_with_options, native::judge_native_with_options,
    python::judge_python_with_options, sql::judge_sql, JudgeOptions, JudgeTestInput,
};
use crate::models::{
    canonicalize_language, parse_allowed_languages_json, parse_preset_files_json, JudgeRunRequest,
    JudgeRunResponse, JudgeSubmitRequest, JudgeSubmitResponse, PresetFileDto,
};
use crate::AppState;

struct ProblemJudgeMeta {
    id: i64,
    code: String,
    subject: String,
    time_limit_ms: i64,
    memory_limit_mb: i64,
    input_mode: String,
    input_filename: Option<String>,
    allowed_languages: Vec<String>,
    fixed_main_code: Option<String>,
    fixed_main_mode: String,
    preset_files: Vec<PresetFileDto>,
    sql_dataset_id: Option<i64>,
    sql_verify_sql: Option<String>,
}

async fn load_problem_meta(
    state: &AppState,
    code: &str,
) -> AppResult<ProblemJudgeMeta> {
    let row = sqlx::query(
        r#"
        SELECT id, code, subject, time_limit_ms, memory_limit_mb, input_mode, input_filename,
               supported_dialects_json, allowed_languages_json,
               fixed_main_code, fixed_main_mode, preset_files_json,
               sql_dataset_id, sql_verify_sql
        FROM problems
        WHERE code = ?1
        "#,
    )
    .bind(code)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Problem '{}' not found", code)))?;

    let subject: String = row.get("subject");
    let preset_files_raw: String = row.get("preset_files_json");
    let preset_files = parse_preset_files_json(&preset_files_raw);
    let dialects_raw: String = row.get("supported_dialects_json");
    let supported_dialects: Vec<String> = serde_json::from_str(&dialects_raw).unwrap_or_default();
    let allowed_langs_raw: String = row.get("allowed_languages_json");
    let allowed_languages =
        parse_allowed_languages_json(&allowed_langs_raw, &subject, &supported_dialects);

    Ok(ProblemJudgeMeta {
        id: row.get("id"),
        code: row.get("code"),
        subject,
        time_limit_ms: row.get("time_limit_ms"),
        memory_limit_mb: row.get("memory_limit_mb"),
        input_mode: row.get("input_mode"),
        input_filename: row.get("input_filename"),
        allowed_languages,
        fixed_main_code: row.get("fixed_main_code"),
        fixed_main_mode: row.get("fixed_main_mode"),
        preset_files,
        sql_dataset_id: row.get("sql_dataset_id"),
        sql_verify_sql: row.get("sql_verify_sql"),
    })
}

async fn load_sql_setup(
    state: &AppState,
    dataset_id: Option<i64>,
    dialect: &str,
) -> AppResult<String> {
    let Some(ds_id) = dataset_id else {
        return Ok(String::new());
    };
    let row = sqlx::query(
        "SELECT tsql_setup_sql, mysql_setup_sql FROM sql_datasets WHERE id = ?1",
    )
    .bind(ds_id)
    .fetch_optional(&state.pool)
    .await?;

    let Some(r) = row else {
        return Ok(String::new());
    };
    let dialect_norm = dialect.trim().to_lowercase();
    if dialect_norm == "mysql" || dialect_norm == "mariadb" {
        Ok(r.get("mysql_setup_sql"))
    } else {
        Ok(r.get("tsql_setup_sql"))
    }
}

async fn load_test_cases(
    state: &AppState,
    problem_id: i64,
    samples_only: bool,
) -> AppResult<Vec<JudgeTestInput>> {
    let query = if samples_only {
        "SELECT idx, input_data, expected_output, order_sensitive FROM test_cases WHERE problem_id = ?1 AND is_sample = 1 ORDER BY idx"
    } else {
        "SELECT idx, input_data, expected_output, order_sensitive FROM test_cases WHERE problem_id = ?1 ORDER BY idx"
    };

    let mut rows = sqlx::query(query)
        .bind(problem_id)
        .fetch_all(&state.pool)
        .await?;

    if samples_only && rows.is_empty() {
        rows = sqlx::query(
            "SELECT idx, input_data, expected_output, order_sensitive FROM test_cases WHERE problem_id = ?1 ORDER BY idx LIMIT 2",
        )
        .bind(problem_id)
        .fetch_all(&state.pool)
        .await?;
    }

    Ok(rows
        .into_iter()
        .map(|r| JudgeTestInput {
            idx: r.get("idx"),
            input_data: r.get("input_data"),
            expected_output: r.get("expected_output"),
            order_sensitive: r.get::<i64, _>("order_sensitive") != 0,
        })
        .collect())
}

async fn execute_judge(
    state: &AppState,
    meta: &ProblemJudgeMeta,
    language: &str,
    code: &str,
    tests: &[JudgeTestInput],
    check_expected: bool,
) -> AppResult<JudgeRunResponse> {
    let lang = canonicalize_language(language);
    if !matches!(
        lang.as_str(),
        "c" | "cpp" | "python" | "java" | "javascript" | "go" | "rust" | "tsql" | "mysql"
    ) {
        return Err(AppError::BadRequest(format!(
            "Unsupported language '{}' (expected c, cpp, python, java, javascript, go, rust, tsql, mysql)",
            language.trim()
        )));
    }
    if !meta.allowed_languages.is_empty() && !meta.allowed_languages.iter().any(|a| a == &lang) {
        return Err(AppError::BadRequest(format!(
            "Language '{}' is not allowed for problem '{}' (allowed: {})",
            lang,
            meta.code,
            meta.allowed_languages.join(", ")
        )));
    }

    let tl = meta.time_limit_ms.max(200) as u64;
    let ml = meta.memory_limit_mb.clamp(16, 2048) as u64;

    let options = JudgeOptions {
        fixed_main_code: meta.fixed_main_code.as_deref(),
        fixed_main_mode: &meta.fixed_main_mode,
        preset_files: &meta.preset_files,
    };

    match lang.as_str() {
        "c" | "cpp" | "javascript" | "go" | "rust" => judge_native_with_options(
            &state.config.sandbox_root,
            &lang,
            code,
            &meta.input_mode,
            meta.input_filename.as_deref(),
            tl,
            ml,
            tests,
            check_expected,
            &options,
        )
        .await
        .map_err(AppError::Internal),
        "python" => judge_python_with_options(
            &state.config.sandbox_root,
            code,
            &meta.input_mode,
            meta.input_filename.as_deref(),
            tl,
            ml,
            tests,
            check_expected,
            &options,
        )
        .await
        .map_err(AppError::Internal),
        "java" => judge_java_with_options(
            &state.config.sandbox_root,
            code,
            &meta.input_mode,
            meta.input_filename.as_deref(),
            tl,
            ml,
            tests,
            check_expected,
            &options,
        )
        .await
        .map_err(AppError::Internal),
        "tsql" | "mysql" => {
            let setup_sql = load_sql_setup(state, meta.sql_dataset_id, &lang).await?;
            judge_sql(
                &state.config,
                &lang,
                &setup_sql,
                code,
                meta.sql_verify_sql.as_deref(),
                tl,
                tests,
                check_expected,
            )
            .await
            .map_err(AppError::Internal)
        }
        _ => unreachable!(),
    }
}

pub async fn judge_run(
    State(state): State<AppState>,
    Json(req): Json<JudgeRunRequest>,
) -> AppResult<Json<JudgeRunResponse>> {
    if req.code.trim().is_empty() {
        return Err(AppError::BadRequest("Code cannot be empty".into()));
    }
    let meta = load_problem_meta(&state, &req.problem_code).await?;

    let (tests, check_expected) = if let Some(custom_in) = req.custom_input {
        (
            vec![JudgeTestInput {
                idx: 1,
                input_data: custom_in,
                expected_output: String::new(),
                order_sensitive: true,
            }],
            false,
        )
    } else {
        let samples = load_test_cases(&state, meta.id, true).await?;
        let has_expected = !samples.is_empty();
        (samples, has_expected)
    };

    let _ = &meta.subject;
    let resp = execute_judge(&state, &meta, &req.language, &req.code, &tests, check_expected).await?;
    Ok(Json(resp))
}

pub async fn judge_submit(
    State(state): State<AppState>,
    Json(req): Json<JudgeSubmitRequest>,
) -> AppResult<Json<JudgeSubmitResponse>> {
    if req.code.trim().is_empty() {
        return Err(AppError::BadRequest("Code cannot be empty".into()));
    }
    let meta = load_problem_meta(&state, &req.problem_code).await?;
    let tests = load_test_cases(&state, meta.id, false).await?;
    let check_expected = !tests.is_empty();

    let run = execute_judge(&state, &meta, &req.language, &req.code, &tests, check_expected).await?;

    let total_count = tests.len() as i64;
    let passed_count = run
        .results
        .iter()
        .filter(|r| r.status == "AC" || r.status == "OK")
        .count() as i64;
    let results_json = serde_json::to_string(&run.results).unwrap_or_else(|_| "[]".into());

    let canon_lang = canonicalize_language(&req.language);
    let inserted = sqlx::query(
        r#"
        INSERT INTO submissions (
            problem_id, problem_code, language, code, verdict,
            passed_count, total_count, runtime_ms, memory_kb, compile_error, results_json
        )
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
        "#,
    )
    .bind(meta.id)
    .bind(&meta.code)
    .bind(&canon_lang)
    .bind(&req.code)
    .bind(&run.verdict)
    .bind(passed_count)
    .bind(total_count)
    .bind(run.runtime_ms)
    .bind(run.memory_kb)
    .bind(&run.compile_error)
    .bind(&results_json)
    .execute(&state.pool)
    .await?;

    let submission_id = inserted.last_insert_rowid();

    Ok(Json(JudgeSubmitResponse {
        submission_id,
        verdict: run.verdict,
        passed_count,
        total_count,
        runtime_ms: run.runtime_ms,
        memory_kb: run.memory_kb,
        compile_error: run.compile_error,
        results: run.results,
    }))
}
