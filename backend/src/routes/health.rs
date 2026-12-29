use axum::{extract::State, Json};
use serde_json::{json, Value};
use sqlx::Row;
use tokio::process::Command;

use crate::error::AppResult;
use crate::judge::{run_command_with_limits, MAX_OUTPUT_BYTES};
use crate::models::{CourseSummary, EngineStatus, HealthResponse, StatsResponse};
use crate::AppState;

async fn check_tool_version(program: &str, args: &[&str], fallback: &str) -> String {
    let mut cmd = Command::new(program);
    cmd.args(args);
    match run_command_with_limits(cmd, None, 3000, 4096).await {
        Ok(out) if !out.timed_out && out.exit_code == Some(0) => {
            let combined = format!("{}\n{}", out.stdout, out.stderr);
            combined
                .lines()
                .find(|l| !l.trim().is_empty())
                .unwrap_or(fallback)
                .trim()
                .to_string()
        }
        _ => "unavailable".to_string(),
    }
}

async fn check_python() -> String {
    check_tool_version("python", &["--version"], "python available").await
}

async fn check_java() -> String {
    check_tool_version("java", &["-version"], "java available").await
}

async fn check_mssql(server: &str, db: &str) -> EngineStatus {
    let mut cmd = Command::new("sqlcmd");
    cmd.args([
        "-S",
        server,
        "-E",
        "-C",
        "-d",
        db,
        "-l",
        "3",
        "-t",
        "3",
        "-h",
        "-1",
        "-Q",
        "SET NOCOUNT ON; SELECT CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(64));",
    ]);
    match run_command_with_limits(cmd, None, 5000, MAX_OUTPUT_BYTES).await {
        Ok(out) if !out.timed_out && out.exit_code == Some(0) => EngineStatus {
            available: true,
            message: format!("SQL Server {} ({})", out.stdout.trim(), db),
        },
        Ok(out) => EngineStatus {
            available: false,
            message: format!("{} {}", out.stderr.trim(), out.stdout.trim())
                .trim()
                .to_string(),
        },
        Err(e) => EngineStatus {
            available: false,
            message: e.to_string(),
        },
    }
}

async fn check_mariadb(exe: &std::path::Path, host: &str, port: u16) -> EngineStatus {
    let mut cmd = Command::new(exe);
    cmd.args([
        "-h",
        host,
        "-P",
        &port.to_string(),
        "-u",
        "root",
        "--skip-ssl",
        "--connect-timeout=3",
        "-N",
        "-B",
        "-e",
        "SELECT VERSION();",
    ]);
    match run_command_with_limits(cmd, None, 5000, 4096).await {
        Ok(out) if !out.timed_out && out.exit_code == Some(0) => EngineStatus {
            available: true,
            message: format!("MariaDB {} ({}:{})", out.stdout.trim(), host, port),
        },
        Ok(out) => EngineStatus {
            available: false,
            message: format!("{} {}", out.stderr.trim(), out.stdout.trim())
                .trim()
                .to_string(),
        },
        Err(e) => EngineStatus {
            available: false,
            message: e.to_string(),
        },
    }
}

pub async fn get_health(State(state): State<AppState>) -> AppResult<Json<HealthResponse>> {
    let sqlite_ok = sqlx::query_scalar::<_, i64>("SELECT 1")
        .fetch_one(&state.pool)
        .await
        .is_ok();

    let mariadb_exe = state.config.mariadb_client_exe();
    let (
        mssql,
        mariadb,
        python_version,
        java_version,
        c_version,
        cpp_version,
        node_version,
        go_version,
        rust_version,
    ) = tokio::join!(
        check_mssql(&state.config.mssql_server, &state.config.mssql_db),
        check_mariadb(&mariadb_exe, &state.config.mariadb_host, state.config.mariadb_port),
        check_python(),
        check_java(),
        check_tool_version("gcc", &["--version"], "gcc available"),
        check_tool_version("g++", &["--version"], "g++ available"),
        check_tool_version("node", &["--version"], "node available"),
        check_tool_version("go", &["version"], "go available"),
        check_tool_version("rustc", &["--version"], "rustc available"),
    );

    let status = if sqlite_ok { "ok" } else { "degraded" }.to_string();

    Ok(Json(HealthResponse {
        status,
        sqlite: sqlite_ok,
        mssql,
        mariadb,
        python_version,
        java_version,
        c_version,
        cpp_version,
        node_version,
        go_version,
        rust_version,
    }))
}

pub async fn get_stats(State(state): State<AppState>) -> AppResult<Json<StatsResponse>> {
    let courses: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM courses")
        .fetch_one(&state.pool)
        .await?;
    let modules: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM modules")
        .fetch_one(&state.pool)
        .await?;
    let lessons: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM lessons")
        .fetch_one(&state.pool)
        .await?;
    let completed_lessons: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM lesson_progress WHERE completed = 1")
            .fetch_one(&state.pool)
            .await?;
    let sql_datasets: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sql_datasets")
        .fetch_one(&state.pool)
        .await?;
    let problems_total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM problems")
        .fetch_one(&state.pool)
        .await?;
    let problems_solved: i64 = sqlx::query_scalar(
        "SELECT COUNT(DISTINCT problem_id) FROM submissions WHERE verdict = 'AC'",
    )
    .fetch_one(&state.pool)
    .await?;
    let test_cases: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM test_cases")
        .fetch_one(&state.pool)
        .await?;
    let submissions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM submissions")
        .fetch_one(&state.pool)
        .await?;
    let quiz_questions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM quiz_questions")
        .fetch_one(&state.pool)
        .await?;
    let quiz_attempts: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM quiz_attempts")
        .fetch_one(&state.pool)
        .await?;
    let quiz_mistakes: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM quiz_mistakes WHERE mastered = 0")
            .fetch_one(&state.pool)
            .await?;

    let by_subj_rows = sqlx::query(
        r#"
        SELECT p.subject,
               COUNT(*) AS total,
               SUM(CASE WHEN EXISTS (
                   SELECT 1 FROM submissions s WHERE s.problem_id = p.id AND s.verdict = 'AC'
               ) THEN 1 ELSE 0 END) AS solved
        FROM problems p
        GROUP BY p.subject
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let mut by_subject = serde_json::Map::new();
    for r in by_subj_rows {
        let subj: String = r.get("subject");
        let total: i64 = r.get("total");
        let solved: i64 = r.get("solved");
        by_subject.insert(subj, json!({ "total": total, "solved": solved }));
    }

    Ok(Json(StatsResponse {
        courses,
        modules,
        lessons,
        completed_lessons,
        sql_datasets,
        problems_total,
        problems_by_subject: Value::Object(by_subject),
        problems_solved,
        test_cases,
        submissions,
        quiz_questions,
        quiz_attempts,
        quiz_mistakes,
    }))
}

pub async fn get_dashboard(State(state): State<AppState>) -> AppResult<Json<Value>> {
    // Courses with progress
    let course_rows = sqlx::query(
        r#"
        SELECT c.id, c.slug, c.subject, c.title, c.description, c.order_idx,
               (SELECT COUNT(*) FROM modules m WHERE m.course_id = c.id) AS module_count,
               (SELECT COUNT(*) FROM lessons l JOIN modules m ON l.module_id = m.id WHERE m.course_id = c.id) AS lesson_count,
               (SELECT COUNT(*) FROM lessons l
                JOIN modules m ON l.module_id = m.id
                JOIN lesson_progress lp ON lp.lesson_id = l.id AND lp.completed = 1
                WHERE m.course_id = c.id) AS completed_lessons
        FROM courses c
        ORDER BY c.order_idx, c.id
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let courses: Vec<CourseSummary> = course_rows
        .into_iter()
        .map(|r| CourseSummary {
            id: r.get("id"),
            slug: r.get("slug"),
            subject: r.get("subject"),
            title: r.get("title"),
            description: r.get("description"),
            order_idx: r.get("order_idx"),
            module_count: r.get("module_count"),
            lesson_count: r.get("lesson_count"),
            completed_lessons: r.get("completed_lessons"),
        })
        .collect();

    // Problem stats
    let total_problems: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM problems")
        .fetch_one(&state.pool)
        .await?;
    let solved_problems: i64 = sqlx::query_scalar(
        "SELECT COUNT(DISTINCT problem_id) FROM submissions WHERE verdict = 'AC'",
    )
    .fetch_one(&state.pool)
    .await?;

    let by_subj_rows = sqlx::query(
        r#"
        SELECT p.subject,
               COUNT(*) AS total,
               SUM(CASE WHEN EXISTS (
                   SELECT 1 FROM submissions s WHERE s.problem_id = p.id AND s.verdict = 'AC'
               ) THEN 1 ELSE 0 END) AS solved
        FROM problems p
        GROUP BY p.subject
        "#,
    )
    .fetch_all(&state.pool)
    .await?;
    let mut by_subject = serde_json::Map::new();
    for r in by_subj_rows {
        by_subject.insert(
            r.get::<String, _>("subject"),
            json!({
                "total": r.get::<i64, _>("total"),
                "solved": r.get::<i64, _>("solved"),
            }),
        );
    }

    // Quiz stats
    let total_questions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM quiz_questions")
        .fetch_one(&state.pool)
        .await?;
    let attempts_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM quiz_attempts WHERE status = 'submitted'")
            .fetch_one(&state.pool)
            .await?;
    let avg_score: f64 = sqlx::query_scalar(
        "SELECT COALESCE(AVG(score), 0.0) FROM quiz_attempts WHERE status = 'submitted'",
    )
    .fetch_one(&state.pool)
    .await?;
    let mistake_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM quiz_mistakes WHERE mastered = 0")
            .fetch_one(&state.pool)
            .await?;

    // Recent submissions
    let sub_rows = sqlx::query(
        r#"
        SELECT s.id, s.problem_code, p.title AS problem_title, p.subject,
               s.language, s.verdict, s.passed_count, s.total_count, s.runtime_ms, s.memory_kb, s.created_at
        FROM submissions s
        LEFT JOIN problems p ON p.id = s.problem_id
        ORDER BY s.created_at DESC, s.id DESC
        LIMIT 10
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let recent_submissions: Vec<Value> = sub_rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.get::<i64, _>("id"),
                "problem_code": r.get::<String, _>("problem_code"),
                "problem_title": r.get::<Option<String>, _>("problem_title"),
                "subject": r.get::<Option<String>, _>("subject"),
                "language": r.get::<String, _>("language"),
                "verdict": r.get::<String, _>("verdict"),
                "passed_count": r.get::<i64, _>("passed_count"),
                "total_count": r.get::<i64, _>("total_count"),
                "runtime_ms": r.get::<i64, _>("runtime_ms"),
                "memory_kb": r.get::<Option<i64>, _>("memory_kb"),
                "created_at": r.get::<String, _>("created_at"),
            })
        })
        .collect();

    // Continue lessons: first uncompleted lesson per course
    let mut continue_lessons = Vec::new();
    for c in &courses {
        let next_row = sqlx::query(
            r#"
            SELECT l.slug, l.title, l.estimated_minutes, m.title AS module_title
            FROM lessons l
            JOIN modules m ON l.module_id = m.id
            LEFT JOIN lesson_progress lp ON lp.lesson_id = l.id
            WHERE m.course_id = ?1 AND COALESCE(lp.completed, 0) = 0
            ORDER BY m.order_idx, l.order_idx, l.id
            LIMIT 1
            "#,
        )
        .bind(c.id)
        .fetch_optional(&state.pool)
        .await?;

        if let Some(nr) = next_row {
            continue_lessons.push(json!({
                "course_slug": c.slug,
                "course_title": c.title,
                "subject": c.subject,
                "module_title": nr.get::<String, _>("module_title"),
                "lesson_slug": nr.get::<String, _>("slug"),
                "lesson_title": nr.get::<String, _>("title"),
                "estimated_minutes": nr.get::<i64, _>("estimated_minutes"),
            }));
        }
    }

    Ok(Json(json!({
        "courses": courses,
        "problem_stats": {
            "total": total_problems,
            "solved": solved_problems,
            "by_subject": by_subject,
        },
        "quiz_stats": {
            "total_questions": total_questions,
            "attempts_count": attempts_count,
            "avg_score": (avg_score * 100.0).round() / 100.0,
            "mistake_count": mistake_count,
        },
        "recent_submissions": recent_submissions,
        "continue_lessons": continue_lessons,
    })))
}
