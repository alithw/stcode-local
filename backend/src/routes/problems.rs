use axum::{
    extract::{Path, Query, State},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{QueryBuilder, Row, Sqlite};

use crate::error::{AppError, AppResult};
use crate::models::{
    parse_problem_hints_json, ProblemDetailResponse, ProblemListItem, ProblemListResponse,
    SqlDatasetDto, SubmissionDto, TestCaseDto, TestCaseRunResult,
};
use crate::AppState;

#[derive(Debug, Deserialize)]
pub struct ProblemListQuery {
    pub subject: Option<String>,
    pub topic: Option<String>,
    pub difficulty: Option<String>,
    pub status: Option<String>,
    pub search: Option<String>,
    pub page: Option<i64>,
    pub limit: Option<i64>,
}

pub async fn list_problems(
    State(state): State<AppState>,
    Query(q): Query<ProblemListQuery>,
) -> AppResult<Json<ProblemListResponse>> {
    let page = q.page.unwrap_or(1).max(1);
    let limit = q.limit.unwrap_or(50).clamp(1, 500);
    let offset = (page - 1) * limit;

    let subject_filter = q
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"))
        .map(|s| s.to_lowercase());
    let topic_filter = q
        .topic
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"));
    let diff_filter = q
        .difficulty
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"))
        .map(|s| s.to_lowercase());
    let status_filter = q
        .status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"))
        .map(|s| s.to_lowercase());
    let search_filter = q
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let status_expr = r#"
        CASE
            WHEN EXISTS (SELECT 1 FROM submissions s WHERE s.problem_id = p.id AND s.verdict = 'AC') THEN 'ac'
            WHEN EXISTS (SELECT 1 FROM submissions s WHERE s.problem_id = p.id) THEN 'attempted'
            ELSE 'todo'
        END
    "#;

    let mut count_qb: QueryBuilder<Sqlite> =
        QueryBuilder::new("SELECT COUNT(*) FROM problems p WHERE 1=1");
    if let Some(ref subj) = subject_filter {
        count_qb.push(" AND LOWER(p.subject) = ").push_bind(subj);
    }
    if let Some(topic) = topic_filter {
        count_qb.push(" AND p.topic = ").push_bind(topic);
    }
    if let Some(ref diff) = diff_filter {
        count_qb.push(" AND LOWER(p.difficulty) = ").push_bind(diff);
    }
    if let Some(ref st) = status_filter {
        count_qb
            .push(" AND (")
            .push(status_expr)
            .push(") = ")
            .push_bind(st);
    }
    if let Some(ref pat) = search_filter {
        count_qb
            .push(" AND (LOWER(p.code) LIKE ")
            .push_bind(pat)
            .push(" OR LOWER(p.title) LIKE ")
            .push_bind(pat)
            .push(" OR LOWER(p.topic) LIKE ")
            .push_bind(pat)
            .push(")");
    }

    let total: i64 = count_qb
        .build_query_scalar()
        .fetch_one(&state.pool)
        .await?;

    let mut qb: QueryBuilder<Sqlite> = QueryBuilder::new(format!(
        r#"
        SELECT p.id, p.code, p.subject, p.title, p.topic, p.subtopic, p.difficulty,
               ({status_expr}) AS status,
               (SELECT COUNT(*) FROM test_cases tc WHERE tc.problem_id = p.id) AS test_case_count,
               p.sql_type, p.input_mode, p.input_filename
        FROM problems p
        WHERE 1=1
        "#
    ));
    if let Some(ref subj) = subject_filter {
        qb.push(" AND LOWER(p.subject) = ").push_bind(subj);
    }
    if let Some(topic) = topic_filter {
        qb.push(" AND p.topic = ").push_bind(topic);
    }
    if let Some(ref diff) = diff_filter {
        qb.push(" AND LOWER(p.difficulty) = ").push_bind(diff);
    }
    if let Some(ref st) = status_filter {
        qb.push(" AND (").push(status_expr).push(") = ").push_bind(st);
    }
    if let Some(ref pat) = search_filter {
        qb.push(" AND (LOWER(p.code) LIKE ")
            .push_bind(pat)
            .push(" OR LOWER(p.title) LIKE ")
            .push_bind(pat)
            .push(" OR LOWER(p.topic) LIKE ")
            .push_bind(pat)
            .push(")");
    }
    qb.push(" ORDER BY p.subject, p.code LIMIT ")
        .push_bind(limit)
        .push(" OFFSET ")
        .push_bind(offset);

    let rows = qb.build().fetch_all(&state.pool).await?;
    let items: Vec<ProblemListItem> = rows
        .into_iter()
        .map(|r| ProblemListItem {
            id: r.get("id"),
            code: r.get("code"),
            subject: r.get("subject"),
            title: r.get("title"),
            topic: r.get("topic"),
            subtopic: r.get("subtopic"),
            difficulty: r.get("difficulty"),
            status: r.get("status"),
            test_case_count: r.get("test_case_count"),
            sql_type: r.get("sql_type"),
            input_mode: r.get("input_mode"),
            input_filename: r.get("input_filename"),
        })
        .collect();

    // Distinct topics (scoped to subject if selected)
    let topics: Vec<String> = if let Some(ref subj) = subject_filter {
        sqlx::query_scalar(
            "SELECT DISTINCT topic FROM problems WHERE LOWER(subject) = ?1 AND topic != '' ORDER BY topic",
        )
        .bind(subj)
        .fetch_all(&state.pool)
        .await?
    } else {
        sqlx::query_scalar("SELECT DISTINCT topic FROM problems WHERE topic != '' ORDER BY topic")
            .fetch_all(&state.pool)
            .await?
    };

    Ok(Json(ProblemListResponse {
        items,
        total,
        topics,
    }))
}

pub async fn get_problem(
    State(state): State<AppState>,
    Path(code): Path<String>,
) -> AppResult<Json<ProblemDetailResponse>> {
    let row = sqlx::query(
        r#"
        SELECT id, code, subject, title, topic, subtopic, difficulty, statement_md,
               time_limit_ms, memory_limit_mb, input_mode, input_filename,
               sql_type, sql_dataset_id, sql_verify_sql, supported_dialects_json,
               reference_solution, reference_lang, source, hints_json
        FROM problems
        WHERE code = ?1
        "#,
    )
    .bind(&code)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Problem '{}' not found", code)))?;

    let problem_id: i64 = row.get("id");

    let ac_cnt: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM submissions WHERE problem_id = ?1 AND verdict = 'AC'",
    )
    .bind(problem_id)
    .fetch_one(&state.pool)
    .await?;
    let status = if ac_cnt > 0 {
        "ac".to_string()
    } else {
        let any_cnt: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM submissions WHERE problem_id = ?1")
                .bind(problem_id)
                .fetch_one(&state.pool)
                .await?;
        if any_cnt > 0 {
            "attempted".to_string()
        } else {
            "todo".to_string()
        }
    };

    let test_case_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM test_cases WHERE problem_id = ?1")
            .bind(problem_id)
            .fetch_one(&state.pool)
            .await?;

    let sample_rows = sqlx::query(
        r#"
        SELECT id, idx, input_data, expected_output, is_sample, is_generated, order_sensitive
        FROM test_cases
        WHERE problem_id = ?1 AND is_sample = 1
        ORDER BY idx
        "#,
    )
    .bind(problem_id)
    .fetch_all(&state.pool)
    .await?;

    // If no explicitly marked sample tests, fall back to first test case so UI always has a preview
    let tc_rows = if sample_rows.is_empty() {
        sqlx::query(
            r#"
            SELECT id, idx, input_data, expected_output, is_sample, is_generated, order_sensitive
            FROM test_cases
            WHERE problem_id = ?1
            ORDER BY idx
            LIMIT 2
            "#,
        )
        .bind(problem_id)
        .fetch_all(&state.pool)
        .await?
    } else {
        sample_rows
    };

    let test_cases: Vec<TestCaseDto> = tc_rows
        .into_iter()
        .map(|tc| TestCaseDto {
            id: tc.get("id"),
            idx: tc.get("idx"),
            input_data: tc.get("input_data"),
            expected_output: tc.get("expected_output"),
            is_sample: tc.get::<i64, _>("is_sample") != 0,
            is_generated: tc.get::<i64, _>("is_generated") != 0,
            order_sensitive: tc.get::<i64, _>("order_sensitive") != 0,
        })
        .collect();

    let ds_id: Option<i64> = row.get("sql_dataset_id");
    let sql_dataset = if let Some(ds_id) = ds_id {
        let ds = sqlx::query(
            "SELECT id, slug, name, description, schema_json FROM sql_datasets WHERE id = ?1",
        )
        .bind(ds_id)
        .fetch_optional(&state.pool)
        .await?;
        ds.map(|r| {
            let schema_str: String = r.get("schema_json");
            let schema_val: Value =
                serde_json::from_str(&schema_str).unwrap_or_else(|_| json!({"tables": []}));
            SqlDatasetDto {
                id: r.get("id"),
                slug: r.get("slug"),
                name: r.get("name"),
                description: r.get("description"),
                schema_json: schema_val,
            }
        })
    } else {
        None
    };

    let dialects_str: String = row.get("supported_dialects_json");
    let supported_dialects: Vec<String> = serde_json::from_str(&dialects_str).unwrap_or_default();
    let hints_str: String = row.get("hints_json");
    let hints = parse_problem_hints_json(&hints_str);

    Ok(Json(ProblemDetailResponse {
        id: problem_id,
        code: row.get("code"),
        subject: row.get("subject"),
        title: row.get("title"),
        topic: row.get("topic"),
        subtopic: row.get("subtopic"),
        difficulty: row.get("difficulty"),
        statement_md: row.get("statement_md"),
        time_limit_ms: row.get("time_limit_ms"),
        memory_limit_mb: row.get("memory_limit_mb"),
        input_mode: row.get("input_mode"),
        input_filename: row.get("input_filename"),
        sql_type: row.get("sql_type"),
        sql_verify_sql: row.get("sql_verify_sql"),
        supported_dialects,
        reference_solution: row.get("reference_solution"),
        reference_lang: row.get("reference_lang"),
        source: row.get("source"),
        hints,
        status,
        test_cases,
        test_case_count,
        sql_dataset,
    }))
}

pub async fn list_problem_submissions(
    State(state): State<AppState>,
    Path(code): Path<String>,
) -> AppResult<Json<Vec<SubmissionDto>>> {
    let rows = sqlx::query(
        r#"
        SELECT s.id, s.problem_code, p.title AS problem_title, s.language, s.code,
               s.verdict, s.passed_count, s.total_count, s.runtime_ms,
               s.compile_error, s.results_json, s.created_at
        FROM submissions s
        LEFT JOIN problems p ON p.id = s.problem_id
        WHERE s.problem_code = ?1
        ORDER BY s.created_at DESC, s.id DESC
        LIMIT 50
        "#,
    )
    .bind(&code)
    .fetch_all(&state.pool)
    .await?;

    let items = rows
        .into_iter()
        .map(|r| {
            let res_str: String = r.get("results_json");
            let results: Vec<TestCaseRunResult> =
                serde_json::from_str(&res_str).unwrap_or_default();
            SubmissionDto {
                id: r.get("id"),
                problem_code: r.get("problem_code"),
                problem_title: r.get("problem_title"),
                language: r.get("language"),
                code: r.get("code"),
                verdict: r.get("verdict"),
                passed_count: r.get("passed_count"),
                total_count: r.get("total_count"),
                runtime_ms: r.get("runtime_ms"),
                compile_error: r.get("compile_error"),
                results,
                created_at: r.get("created_at"),
            }
        })
        .collect();

    Ok(Json(items))
}

pub async fn get_submission(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> AppResult<Json<SubmissionDto>> {
    let r = sqlx::query(
        r#"
        SELECT s.id, s.problem_code, p.title AS problem_title, s.language, s.code,
               s.verdict, s.passed_count, s.total_count, s.runtime_ms,
               s.compile_error, s.results_json, s.created_at
        FROM submissions s
        LEFT JOIN problems p ON p.id = s.problem_id
        WHERE s.id = ?1
        "#,
    )
    .bind(id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Submission {} not found", id)))?;

    let res_str: String = r.get("results_json");
    let results: Vec<TestCaseRunResult> = serde_json::from_str(&res_str).unwrap_or_default();

    Ok(Json(SubmissionDto {
        id: r.get("id"),
        problem_code: r.get("problem_code"),
        problem_title: r.get("problem_title"),
        language: r.get("language"),
        code: r.get("code"),
        verdict: r.get("verdict"),
        passed_count: r.get("passed_count"),
        total_count: r.get("total_count"),
        runtime_ms: r.get("runtime_ms"),
        compile_error: r.get("compile_error"),
        results,
        created_at: r.get("created_at"),
    }))
}
