use axum::{
    extract::{Path, State},
    Json,
};
use serde_json::{json, Value};
use sqlx::Row;

use crate::error::{AppError, AppResult};
use crate::models::{
    CourseDetail, CourseSummary, LessonDetailData, LessonDetailResponse, LessonProgressDto,
    LessonSummary, LinkedProblemDto, ModuleDetail, UpdateLessonProgressRequest,
};
use crate::AppState;

pub async fn list_courses(State(state): State<AppState>) -> AppResult<Json<Vec<CourseSummary>>> {
    let rows = sqlx::query(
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

    let items = rows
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

    Ok(Json(items))
}

pub async fn get_course(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> AppResult<Json<CourseDetail>> {
    let course_row = sqlx::query(
        "SELECT id, slug, subject, title, description, order_idx FROM courses WHERE slug = ?1",
    )
    .bind(&slug)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Course '{}' not found", slug)))?;

    let course_id: i64 = course_row.get("id");
    let mod_rows = sqlx::query(
        "SELECT id, slug, title, description, order_idx FROM modules WHERE course_id = ?1 ORDER BY order_idx, id",
    )
    .bind(course_id)
    .fetch_all(&state.pool)
    .await?;

    let mut modules = Vec::with_capacity(mod_rows.len());
    let mut lesson_count = 0i64;
    let mut completed_lessons = 0i64;

    for mr in mod_rows {
        let mod_id: i64 = mr.get("id");
        let les_rows = sqlx::query(
            r#"
            SELECT l.id, l.slug, l.title, l.order_idx, l.estimated_minutes, l.lesson_type,
                   (SELECT COUNT(*) FROM lesson_problems lpr WHERE lpr.lesson_id = l.id) AS problem_count,
                   CASE
                       WHEN json_valid(l.checkpoint_quizzes_json) AND json_type(l.checkpoint_quizzes_json) = 'array'
                       THEN json_array_length(l.checkpoint_quizzes_json)
                       ELSE 0
                   END AS quiz_count,
                   COALESCE(lp.completed, 0) AS completed,
                   lp.quiz_score
            FROM lessons l
            LEFT JOIN lesson_progress lp ON lp.lesson_id = l.id
            WHERE l.module_id = ?1
            ORDER BY l.order_idx, l.id
            "#,
        )
        .bind(mod_id)
        .fetch_all(&state.pool)
        .await?;

        let mut lessons = Vec::with_capacity(les_rows.len());
        for lr in les_rows {
            let completed = lr.get::<i64, _>("completed") != 0;
            lesson_count += 1;
            if completed {
                completed_lessons += 1;
            }
            lessons.push(LessonSummary {
                id: lr.get("id"),
                slug: lr.get("slug"),
                title: lr.get("title"),
                order_idx: lr.get("order_idx"),
                estimated_minutes: lr.get("estimated_minutes"),
                lesson_type: lr.get("lesson_type"),
                problem_count: lr.get("problem_count"),
                quiz_count: lr.get("quiz_count"),
                completed,
                quiz_score: lr.get("quiz_score"),
            });
        }

        modules.push(ModuleDetail {
            id: mod_id,
            slug: mr.get("slug"),
            title: mr.get("title"),
            description: mr.get("description"),
            order_idx: mr.get("order_idx"),
            lessons,
        });
    }

    Ok(Json(CourseDetail {
        id: course_id,
        slug: course_row.get("slug"),
        subject: course_row.get("subject"),
        title: course_row.get("title"),
        description: course_row.get("description"),
        order_idx: course_row.get("order_idx"),
        module_count: modules.len() as i64,
        lesson_count,
        completed_lessons,
        modules,
    }))
}

pub async fn get_lesson(
    State(state): State<AppState>,
    Path(slug): Path<String>,
) -> AppResult<Json<LessonDetailResponse>> {
    let row = sqlx::query(
        r#"
        SELECT l.id, l.slug, l.title, l.order_idx, l.estimated_minutes, l.lesson_type, l.content_md,
               l.checkpoint_quizzes_json,
               m.title AS module_title,
               c.id AS course_id, c.slug AS course_slug, c.title AS course_title,
               COALESCE(lp.completed, 0) AS completed,
               lp.quiz_score, lp.updated_at, lp.quiz_state_json
        FROM lessons l
        JOIN modules m ON l.module_id = m.id
        JOIN courses c ON m.course_id = c.id
        LEFT JOIN lesson_progress lp ON lp.lesson_id = l.id
        WHERE l.slug = ?1
        "#,
    )
    .bind(&slug)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Lesson '{}' not found", slug)))?;

    let lesson_id: i64 = row.get("id");
    let course_id: i64 = row.get("course_id");

    // Compute prev_slug and next_slug within the course
    let ordered_slugs: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT l.slug
        FROM lessons l
        JOIN modules m ON l.module_id = m.id
        WHERE m.course_id = ?1
        ORDER BY m.order_idx, m.id, l.order_idx, l.id
        "#,
    )
    .bind(course_id)
    .fetch_all(&state.pool)
    .await?;

    let pos = ordered_slugs.iter().position(|s| s == &slug);
    let prev_slug = pos.and_then(|i| if i > 0 { ordered_slugs.get(i - 1).cloned() } else { None });
    let next_slug = pos.and_then(|i| ordered_slugs.get(i + 1).cloned());

    // Linked problems
    let prob_rows = sqlx::query(
        r#"
        SELECT lp.problem_code, p.title, p.subject, p.difficulty, p.id AS problem_id
        FROM lesson_problems lp
        LEFT JOIN problems p ON p.code = lp.problem_code
        WHERE lp.lesson_id = ?1
        ORDER BY lp.order_idx
        "#,
    )
    .bind(lesson_id)
    .fetch_all(&state.pool)
    .await?;

    let mut problems = Vec::new();
    for pr in prob_rows {
        let code: String = pr.get("problem_code");
        let pid: Option<i64> = pr.get("problem_id");
        let status = if let Some(pid) = pid {
            let ac_cnt: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM submissions WHERE problem_id = ?1 AND verdict = 'AC'",
            )
            .bind(pid)
            .fetch_one(&state.pool)
            .await?;
            if ac_cnt > 0 {
                "ac".to_string()
            } else {
                let any_cnt: i64 =
                    sqlx::query_scalar("SELECT COUNT(*) FROM submissions WHERE problem_id = ?1")
                        .bind(pid)
                        .fetch_one(&state.pool)
                        .await?;
                if any_cnt > 0 {
                    "attempted".to_string()
                } else {
                    "todo".to_string()
                }
            }
        } else {
            "todo".to_string()
        };

        problems.push(LinkedProblemDto {
            code: code.clone(),
            title: pr
                .get::<Option<String>, _>("title")
                .unwrap_or_else(|| code.clone()),
            subject: pr
                .get::<Option<String>, _>("subject")
                .unwrap_or_else(|| "unknown".to_string()),
            difficulty: pr
                .get::<Option<String>, _>("difficulty")
                .unwrap_or_else(|| "medium".to_string()),
            status,
        });
    }

    let qjson: String = row.get("checkpoint_quizzes_json");
    let checkpoint_quizzes: Value = serde_json::from_str(&qjson).unwrap_or_else(|_| json!([]));
    let quiz_state: Option<Value> = row
        .get::<Option<String>, _>("quiz_state_json")
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());

    Ok(Json(LessonDetailResponse {
        lesson: LessonDetailData {
            id: lesson_id,
            slug: row.get("slug"),
            title: row.get("title"),
            order_idx: row.get("order_idx"),
            estimated_minutes: row.get("estimated_minutes"),
            lesson_type: row.get("lesson_type"),
            content_md: row.get("content_md"),
        },
        course_slug: row.get("course_slug"),
        course_title: row.get("course_title"),
        module_title: row.get("module_title"),
        prev_slug,
        next_slug,
        progress: LessonProgressDto {
            completed: row.get::<i64, _>("completed") != 0,
            quiz_score: row.get("quiz_score"),
            updated_at: row.get("updated_at"),
            quiz_state,
        },
        checkpoint_quizzes,
        problems,
    }))
}

pub async fn update_lesson_progress(
    State(state): State<AppState>,
    Path(slug): Path<String>,
    Json(body): Json<UpdateLessonProgressRequest>,
) -> AppResult<Json<LessonProgressDto>> {
    let lesson_id: i64 = sqlx::query_scalar("SELECT id FROM lessons WHERE slug = ?1")
        .bind(&slug)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Lesson '{}' not found", slug)))?;

    let completed_int = if body.completed { 1 } else { 0 };
    let quiz_state_str = match body.quiz_state.as_ref() {
        Some(v) if v.is_object() => {
            let serialized = serde_json::to_string(v).map_err(|e| AppError::BadRequest(e.to_string()))?;
            if serialized.len() > 65_536 {
                return Err(AppError::BadRequest(
                    "quiz_state payload exceeds 64 KB limit".into(),
                ));
            }
            Some(serialized)
        }
        Some(_) => {
            return Err(AppError::BadRequest(
                "quiz_state must be a JSON object".into(),
            ));
        }
        None => None,
    };
    sqlx::query(
        r#"
        INSERT INTO lesson_progress (lesson_id, completed, quiz_score, quiz_state_json, updated_at)
        VALUES (?1, ?2, ?3, ?4, datetime('now'))
        ON CONFLICT(lesson_id) DO UPDATE SET
            completed = excluded.completed,
            quiz_score = COALESCE(excluded.quiz_score, lesson_progress.quiz_score),
            quiz_state_json = COALESCE(excluded.quiz_state_json, lesson_progress.quiz_state_json),
            updated_at = datetime('now')
        "#,
    )
    .bind(lesson_id)
    .bind(completed_int)
    .bind(body.quiz_score)
    .bind(&quiz_state_str)
    .execute(&state.pool)
    .await?;

    let row = sqlx::query(
        "SELECT completed, quiz_score, quiz_state_json, updated_at FROM lesson_progress WHERE lesson_id = ?1",
    )
    .bind(lesson_id)
    .fetch_one(&state.pool)
    .await?;

    let quiz_state: Option<Value> = row
        .get::<Option<String>, _>("quiz_state_json")
        .and_then(|s| serde_json::from_str::<Value>(&s).ok());

    Ok(Json(LessonProgressDto {
        completed: row.get::<i64, _>("completed") != 0,
        quiz_score: row.get("quiz_score"),
        updated_at: row.get("updated_at"),
        quiz_state,
    }))
}
