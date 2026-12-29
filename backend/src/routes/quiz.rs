use std::collections::HashMap;

use axum::{
    extract::{Path, Query, State},
    Json,
};
use rand::seq::SliceRandom;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::{QueryBuilder, Row, Sqlite};

use crate::error::{AppError, AppResult};
use crate::models::{
    QuizAttemptSummary, QuizBookmarkRequest, QuizBookmarkResponse, QuizChapterAllocation,
    QuizChapterCount, QuizCheckSingleRequest, QuizCheckSingleResponse, QuizMetaResponse,
    QuizQuestionDto, QuizQuestionsResponse, QuizRandomExamRequest, QuizRandomExamResponse,
    QuizResetProgressRequest, QuizReviewItem, QuizSubjectSummary, QuizSubmitAttemptRequest,
    QuizSubmitAttemptResponse,
};
use crate::AppState;

#[derive(Debug, Deserialize)]
pub struct QuizMetaQuery {
    pub subject: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct QuizAttemptsQuery {
    pub subject: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct QuizQuestionsQuery {
    pub subject: Option<String>,
    pub chapter: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
    pub mistakes_only: Option<bool>,
    pub bookmarked_only: Option<bool>,
}

fn normalize_answers(mut v: Vec<i64>) -> Vec<i64> {
    v.sort_unstable();
    v.dedup();
    v
}

fn title_case_subject(subject: &str) -> String {
    let words: Vec<String> = subject
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| {
            if w.chars().count() <= 3 {
                w.to_uppercase()
            } else {
                let mut chars = w.chars();
                match chars.next() {
                    Some(first) => {
                        let rest: String = chars.as_str().to_lowercase();
                        format!("{}{}", first.to_uppercase(), rest)
                    }
                    None => String::new(),
                }
            }
        })
        .collect();

    if words.is_empty() {
        subject.to_uppercase()
    } else {
        words.join(" ")
    }
}

fn format_subject_metadata(subject: &str) -> (String, String) {
    match subject {
        "sql" => (
            "Cơ sở dữ liệu & SQL".to_string(),
            "Ôn tập kiến trúc CSDL, ER, Đại số quan hệ, Chuẩn hóa & SQL (T-SQL / MySQL)."
                .to_string(),
        ),
        "python" => (
            "Lập trình Python".to_string(),
            "Ngân hàng câu hỏi Python 3, xử lý I/O, cấu trúc dữ liệu, OOP & tối ưu CodePTIT."
                .to_string(),
        ),
        "java" => (
            "Lập trình Java & OOP".to_string(),
            "Ngân hàng câu hỏi Java & Hướng đối tượng (INT1332), Collections, File I/O & Swing."
                .to_string(),
        ),
        "dsa" => (
            "Cấu trúc dữ liệu & Giải thuật".to_string(),
            "Ngân hàng câu hỏi CTDL & GT (PTIT): Độ phức tạp, Đệ quy, Ngăn xếp, Hàng đợi, Cây, Đồ thị & Quy hoạch động."
                .to_string(),
        ),
        other => {
            let label = title_case_subject(other);
            let desc = format!("Ngân hàng câu hỏi trắc nghiệm môn {}.", label);
            (label, desc)
        }
    }
}

fn subject_sort_rank(subject: &str) -> u8 {
    match subject {
        "sql" => 0,
        "python" => 1,
        "java" => 2,
        "dsa" => 3,
        _ => 4,
    }
}

pub async fn list_quiz_subjects(
    State(state): State<AppState>,
) -> AppResult<Json<Vec<QuizSubjectSummary>>> {
    let rows = sqlx::query(
        r#"
        SELECT LOWER(TRIM(q.subject)) AS subj,
               COUNT(*) AS question_count,
               COUNT(DISTINCT q.chapter) AS chapter_count,
               (
                   SELECT COUNT(*)
                   FROM quiz_mistakes m
                   JOIN quiz_questions qq ON qq.id = m.question_id
                   WHERE LOWER(TRIM(qq.subject)) = LOWER(TRIM(q.subject))
                     AND m.mastered = 0
               ) AS mistake_count,
               (
                   SELECT COUNT(*)
                   FROM quiz_attempts a
                   WHERE LOWER(TRIM(a.subject)) = LOWER(TRIM(q.subject))
                     AND a.status = 'submitted'
               ) AS attempt_count
        FROM quiz_questions q
        GROUP BY LOWER(TRIM(q.subject))
        "#,
    )
    .fetch_all(&state.pool)
    .await?;

    let mut items: Vec<QuizSubjectSummary> = rows
        .into_iter()
        .map(|r| {
            let subject: String = r.get("subj");
            let (label, description) = format_subject_metadata(&subject);
            QuizSubjectSummary {
                subject,
                label,
                description,
                question_count: r.get("question_count"),
                chapter_count: r.get("chapter_count"),
                mistake_count: r.get("mistake_count"),
                attempt_count: r.get("attempt_count"),
            }
        })
        .collect();

    items.sort_by(|a, b| {
        subject_sort_rank(&a.subject)
            .cmp(&subject_sort_rank(&b.subject))
            .then_with(|| a.subject.cmp(&b.subject))
    });

    Ok(Json(items))
}

pub async fn get_quiz_meta(
    State(state): State<AppState>,
    Query(q): Query<QuizMetaQuery>,
) -> AppResult<Json<QuizMetaResponse>> {
    let subject = q
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("sql")
        .to_lowercase();

    let total: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM quiz_questions WHERE LOWER(subject) = ?1")
            .bind(&subject)
            .fetch_one(&state.pool)
            .await?;

    let chapter_rows = sqlx::query(
        r#"
        SELECT q.chapter,
               COUNT(*) AS cnt,
               COUNT(sp.question_id) AS answered_cnt,
               COALESCE(SUM(CASE WHEN sp.is_correct = 1 THEN 1 ELSE 0 END), 0) AS correct_cnt,
               COUNT(b.question_id) AS bookmarked_cnt
        FROM quiz_questions q
        LEFT JOIN quiz_study_progress sp ON sp.question_id = q.id
        LEFT JOIN quiz_bookmarks b ON b.question_id = q.id
        WHERE LOWER(q.subject) = ?1
        GROUP BY q.chapter
        ORDER BY MIN(q.id)
        "#,
    )
    .bind(&subject)
    .fetch_all(&state.pool)
    .await?;

    let chapters: Vec<QuizChapterCount> = chapter_rows
        .into_iter()
        .map(|r| QuizChapterCount {
            name: r.get("chapter"),
            count: r.get("cnt"),
            answered_count: r.get("answered_cnt"),
            correct_count: r.get("correct_cnt"),
            bookmarked_count: r.get("bookmarked_cnt"),
        })
        .collect();

    let answered_count: i64 = chapters.iter().map(|c| c.answered_count).sum();
    let correct_count: i64 = chapters.iter().map(|c| c.correct_count).sum();
    let bookmarked_count: i64 = chapters.iter().map(|c| c.bookmarked_count).sum();

    let mistake_count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM quiz_mistakes m
        JOIN quiz_questions q ON q.id = m.question_id
        WHERE LOWER(q.subject) = ?1 AND m.mastered = 0
        "#,
    )
    .bind(&subject)
    .fetch_one(&state.pool)
    .await?;

    Ok(Json(QuizMetaResponse {
        total,
        chapters,
        mistake_count,
        answered_count,
        correct_count,
        bookmarked_count,
    }))
}

pub async fn list_quiz_questions(
    State(state): State<AppState>,
    Query(q): Query<QuizQuestionsQuery>,
) -> AppResult<Json<QuizQuestionsResponse>> {
    let subject = q
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("sql")
        .to_lowercase();
    let chapter = q
        .chapter
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"));
    let mistakes_only = q.mistakes_only.unwrap_or(false);
    let bookmarked_only = q.bookmarked_only.unwrap_or(false);
    let limit = q.limit.unwrap_or(20).clamp(1, 200);
    let offset = q.offset.unwrap_or(0).max(0);

    let mut count_qb: QueryBuilder<Sqlite> =
        QueryBuilder::new("SELECT COUNT(*) FROM quiz_questions q ");
    if mistakes_only {
        count_qb.push("JOIN quiz_mistakes m ON m.question_id = q.id AND m.mastered = 0 ");
    }
    if bookmarked_only {
        count_qb.push("JOIN quiz_bookmarks b ON b.question_id = q.id ");
    }
    count_qb
        .push("WHERE LOWER(q.subject) = ")
        .push_bind(&subject);
    if let Some(ch) = chapter {
        count_qb.push(" AND q.chapter = ").push_bind(ch);
    }
    let total: i64 = count_qb
        .build_query_scalar()
        .fetch_one(&state.pool)
        .await?;

    let mut qb: QueryBuilder<Sqlite> = QueryBuilder::new(
        r#"
        SELECT q.id, q.question_code, q.subject, q.chapter, q.difficulty,
               q.prompt_md, q.code_snippet, q.options_json, q.multi_select,
               q.correct_answers_json, q.explanation_md,
               m.wrong_count, m.mastered,
               sp.selected_json AS study_selected_json,
               sp.is_correct AS study_is_correct,
               CASE WHEN b.question_id IS NOT NULL THEN 1 ELSE 0 END AS is_bookmarked
        FROM quiz_questions q
        "#,
    );
    if mistakes_only {
        qb.push("JOIN quiz_mistakes m ON m.question_id = q.id AND m.mastered = 0 ");
    } else {
        qb.push("LEFT JOIN quiz_mistakes m ON m.question_id = q.id ");
    }
    if bookmarked_only {
        qb.push("JOIN quiz_bookmarks b ON b.question_id = q.id ");
    } else {
        qb.push("LEFT JOIN quiz_bookmarks b ON b.question_id = q.id ");
    }
    qb.push("LEFT JOIN quiz_study_progress sp ON sp.question_id = q.id ");
    qb.push("WHERE LOWER(q.subject) = ").push_bind(&subject);
    if let Some(ch) = chapter {
        qb.push(" AND q.chapter = ").push_bind(ch);
    }
    qb.push(" ORDER BY q.id LIMIT ")
        .push_bind(limit)
        .push(" OFFSET ")
        .push_bind(offset);

    let rows = qb.build().fetch_all(&state.pool).await?;
    let items: Vec<QuizQuestionDto> = rows
        .into_iter()
        .map(|r| {
            let opts: Vec<String> =
                serde_json::from_str(&r.get::<String, _>("options_json")).unwrap_or_default();
            let study_sel_raw: Option<String> = r.get("study_selected_json");
            let (study_selected, study_is_correct, correct_answers, explanation_md) =
                if let Some(sel_json) = study_sel_raw {
                    let parsed_sel: Vec<i64> = serde_json::from_str(&sel_json).unwrap_or_default();
                    let parsed_cor: Vec<i64> =
                        serde_json::from_str(&r.get::<String, _>("correct_answers_json"))
                            .unwrap_or_default();
                    let is_cor = r.get::<Option<i64>, _>("study_is_correct").map(|v| v != 0);
                    let exp: String = r.get("explanation_md");
                    (Some(parsed_sel), is_cor, Some(parsed_cor), Some(exp))
                } else {
                    (None, None, None, None)
                };

            QuizQuestionDto {
                id: r.get("id"),
                question_code: r.get("question_code"),
                subject: r.get("subject"),
                chapter: r.get("chapter"),
                difficulty: r.get("difficulty"),
                prompt_md: r.get("prompt_md"),
                code_snippet: r.get("code_snippet"),
                options: opts,
                multi_select: r.get::<i64, _>("multi_select") != 0,
                correct_answers,
                explanation_md,
                wrong_count: r.get("wrong_count"),
                mastered: r.get::<Option<i64>, _>("mastered").map(|v| v != 0),
                bookmarked: Some(r.get::<i64, _>("is_bookmarked") != 0),
                study_selected,
                study_is_correct,
            }
        })
        .collect();

    Ok(Json(QuizQuestionsResponse { items, total }))
}

pub async fn check_single_quiz(
    State(state): State<AppState>,
    Json(req): Json<QuizCheckSingleRequest>,
) -> AppResult<Json<QuizCheckSingleResponse>> {
    let row = sqlx::query(
        "SELECT correct_answers_json, explanation_md FROM quiz_questions WHERE id = ?1",
    )
    .bind(req.question_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Question {} not found", req.question_id)))?;

    let correct: Vec<i64> =
        serde_json::from_str(&row.get::<String, _>("correct_answers_json")).unwrap_or_default();
    let explanation_md: String = row.get("explanation_md");

    let norm_selected = normalize_answers(req.selected);
    let norm_correct = normalize_answers(correct.clone());
    let is_correct = !norm_correct.is_empty() && norm_selected == norm_correct;

    let sel_json = serde_json::to_string(&norm_selected).unwrap_or_else(|_| "[]".into());
    sqlx::query(
        r#"
        INSERT INTO quiz_study_progress (question_id, selected_json, is_correct, updated_at)
        VALUES (?1, ?2, ?3, datetime('now'))
        ON CONFLICT(question_id) DO UPDATE SET
            selected_json = excluded.selected_json,
            is_correct = excluded.is_correct,
            updated_at = datetime('now')
        "#,
    )
    .bind(req.question_id)
    .bind(&sel_json)
    .bind(if is_correct { 1 } else { 0 })
    .execute(&state.pool)
    .await?;

    if !is_correct {
        sqlx::query(
            r#"
            INSERT INTO quiz_mistakes (question_id, wrong_count, mastered, last_wrong_at)
            VALUES (?1, 1, 0, datetime('now'))
            ON CONFLICT(question_id) DO UPDATE SET
                wrong_count = quiz_mistakes.wrong_count + 1,
                mastered = 0,
                last_wrong_at = datetime('now')
            "#,
        )
        .bind(req.question_id)
        .execute(&state.pool)
        .await?;
    }

    Ok(Json(QuizCheckSingleResponse {
        is_correct,
        correct_answers: correct,
        explanation_md,
    }))
}

fn normalize_chapter_allocations(
    raw: Vec<QuizChapterAllocation>,
) -> Vec<(String, usize)> {
    let mut order: Vec<String> = Vec::new();
    let mut counts: HashMap<String, usize> = HashMap::new();

    for item in raw {
        let name = item.chapter.trim().to_string();
        if name.is_empty() || item.count <= 0 {
            continue;
        }
        let add = item.count as usize;
        if let Some(existing) = counts.get_mut(&name) {
            *existing = existing.saturating_add(add);
        } else {
            order.push(name.clone());
            counts.insert(name, add);
        }
    }

    order
        .into_iter()
        .filter_map(|name| counts.remove(&name).map(|cnt| (name, cnt)))
        .collect()
}

pub async fn create_random_exam(
    State(state): State<AppState>,
    Json(req): Json<QuizRandomExamRequest>,
) -> AppResult<Json<QuizRandomExamResponse>> {
    let subject = req
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("sql")
        .to_lowercase();
    let duration_sec = req.duration_sec.unwrap_or(1800).max(60);
    let mistakes_only = req.mistakes_only.unwrap_or(false);
    let shuffle_questions = req.shuffle_questions.unwrap_or(true);

    let custom_allocations = req
        .chapter_counts
        .map(normalize_chapter_allocations);

    let (chapters_filter, effective_count): (Vec<String>, usize) =
        if let Some(ref allocs) = custom_allocations {
            if allocs.is_empty() {
                return Err(AppError::BadRequest(
                    "Please select at least 1 question across chapters".into(),
                ));
            }
            let total_req: usize = allocs.iter().map(|(_, c)| *c).sum();
            if total_req > 200 {
                return Err(AppError::BadRequest(
                    "Total custom question count cannot exceed 200".into(),
                ));
            }
            (allocs.iter().map(|(ch, _)| ch.clone()).collect(), total_req)
        } else {
            let count = req.count.unwrap_or(20).clamp(1, 200) as usize;
            (req.chapters.unwrap_or_default(), count)
        };

    let mut qb: QueryBuilder<Sqlite> = QueryBuilder::new(
        r#"
        SELECT q.id, q.question_code, q.subject, q.chapter, q.difficulty,
               q.prompt_md, q.code_snippet, q.options_json, q.multi_select
        FROM quiz_questions q
        "#,
    );
    if mistakes_only {
        qb.push("JOIN quiz_mistakes m ON m.question_id = q.id AND m.mastered = 0 ");
    }
    qb.push("WHERE LOWER(q.subject) = ").push_bind(&subject);

    if !chapters_filter.is_empty() {
        qb.push(" AND q.chapter IN (");
        let mut sep = qb.separated(", ");
        for ch in &chapters_filter {
            sep.push_bind(ch);
        }
        qb.push(")");
    }

    let rows = qb.build().fetch_all(&state.pool).await?;
    let mut pool_questions: Vec<QuizQuestionDto> = rows
        .into_iter()
        .map(|r| {
            let opts: Vec<String> =
                serde_json::from_str(&r.get::<String, _>("options_json")).unwrap_or_default();
            QuizQuestionDto {
                id: r.get("id"),
                question_code: r.get("question_code"),
                subject: r.get("subject"),
                chapter: r.get("chapter"),
                difficulty: r.get("difficulty"),
                prompt_md: r.get("prompt_md"),
                code_snippet: r.get("code_snippet"),
                options: opts,
                multi_select: r.get::<i64, _>("multi_select") != 0,
                correct_answers: None,
                explanation_md: None,
                wrong_count: None,
                mastered: None,
                bookmarked: None,
                study_selected: None,
                study_is_correct: None,
            }
        })
        .collect();

    if pool_questions.is_empty() {
        return Err(AppError::BadRequest(
            "No matching quiz questions found for the selected criteria".into(),
        ));
    }

    let selected_questions: Vec<QuizQuestionDto> = if let Some(ref allocs) = custom_allocations {
        let mut grouped: HashMap<String, Vec<QuizQuestionDto>> = HashMap::new();
        for q in pool_questions {
            grouped.entry(q.chapter.clone()).or_default().push(q);
        }

        let mut picked: Vec<QuizQuestionDto> = Vec::with_capacity(effective_count);
        let mut rng = rand::thread_rng();
        for (chapter_name, want_count) in allocs {
            if let Some(mut bucket) = grouped.remove(chapter_name) {
                bucket.shuffle(&mut rng);
                bucket.truncate(*want_count);
                picked.extend(bucket);
            }
        }
        if picked.is_empty() {
            return Err(AppError::BadRequest(
                "No matching quiz questions found for the selected criteria".into(),
            ));
        }
        if shuffle_questions {
            picked.shuffle(&mut rng);
        }
        picked
    } else {
        {
            let mut rng = rand::thread_rng();
            pool_questions.shuffle(&mut rng);
        }
        pool_questions.truncate(effective_count);
        pool_questions
    };

    let question_ids: Vec<i64> = selected_questions.iter().map(|q| q.id).collect();
    let config_json = serde_json::to_string(&json!({
        "subject": subject,
        "chapters": chapters_filter,
        "chapter_counts": custom_allocations.as_ref().map(|allocs| {
            allocs.iter().map(|(ch, c)| json!({ "chapter": ch, "count": c })).collect::<Vec<_>>()
        }),
        "shuffle_questions": shuffle_questions,
        "count": effective_count,
        "duration_sec": duration_sec,
        "mistakes_only": mistakes_only,
    }))
    .unwrap_or_else(|_| "{}".into());
    let qids_json = serde_json::to_string(&question_ids).unwrap_or_else(|_| "[]".into());

    let res = sqlx::query(
        r#"
        INSERT INTO quiz_attempts (
            subject, config_json, question_ids_json, status, score,
            correct_count, total_count, duration_sec
        )
        VALUES (?1, ?2, ?3, 'in_progress', 0, 0, ?4, ?5)
        "#,
    )
    .bind(&subject)
    .bind(&config_json)
    .bind(&qids_json)
    .bind(selected_questions.len() as i64)
    .bind(duration_sec)
    .execute(&state.pool)
    .await?;

    let attempt_id = res.last_insert_rowid();

    Ok(Json(QuizRandomExamResponse {
        attempt_id,
        duration_sec,
        questions: selected_questions,
    }))
}

pub async fn submit_quiz_attempt(
    State(state): State<AppState>,
    Path(attempt_id): Path<i64>,
    Json(req): Json<QuizSubmitAttemptRequest>,
) -> AppResult<Json<QuizSubmitAttemptResponse>> {
    let attempt_row = sqlx::query(
        "SELECT id, question_ids_json, duration_sec FROM quiz_attempts WHERE id = ?1",
    )
    .bind(attempt_id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::NotFound(format!("Quiz attempt {} not found", attempt_id)))?;

    let stored_qids: Vec<i64> =
        serde_json::from_str(&attempt_row.get::<String, _>("question_ids_json"))
            .unwrap_or_default();

    let mut selected_map: HashMap<i64, Vec<i64>> = HashMap::new();
    for item in req.answers {
        selected_map.insert(item.question_id, item.selected);
    }

    // Use stored question IDs if present, else fall back to submitted IDs
    let target_qids: Vec<i64> = if !stored_qids.is_empty() {
        stored_qids
    } else {
        selected_map.keys().copied().collect()
    };

    let mut review = Vec::with_capacity(target_qids.len());
    let mut correct_count = 0i64;
    let total_count = target_qids.len() as i64;

    let mut tx = state.pool.begin().await?;

    for qid in target_qids {
        let qrow = sqlx::query(
            r#"
            SELECT id, question_code, chapter, prompt_md, code_snippet,
                   options_json, correct_answers_json, explanation_md, multi_select
            FROM quiz_questions
            WHERE id = ?1
            "#,
        )
        .bind(qid)
        .fetch_optional(&mut *tx)
        .await?;

        let Some(qr) = qrow else { continue };
        let options: Vec<String> =
            serde_json::from_str(&qr.get::<String, _>("options_json")).unwrap_or_default();
        let correct_answers: Vec<i64> =
            serde_json::from_str(&qr.get::<String, _>("correct_answers_json")).unwrap_or_default();
        let selected = selected_map.get(&qid).cloned().unwrap_or_default();

        let is_correct = !correct_answers.is_empty()
            && normalize_answers(selected.clone()) == normalize_answers(correct_answers.clone());

        if is_correct {
            correct_count += 1;
        } else {
            sqlx::query(
                r#"
                INSERT INTO quiz_mistakes (question_id, wrong_count, mastered, last_wrong_at)
                VALUES (?1, 1, 0, datetime('now'))
                ON CONFLICT(question_id) DO UPDATE SET
                    wrong_count = quiz_mistakes.wrong_count + 1,
                    mastered = 0,
                    last_wrong_at = datetime('now')
                "#,
            )
            .bind(qid)
            .execute(&mut *tx)
            .await?;
        }

        let sel_json = serde_json::to_string(&selected).unwrap_or_else(|_| "[]".into());
        sqlx::query(
            r#"
            INSERT INTO quiz_attempt_answers (attempt_id, question_id, selected_json, is_correct)
            VALUES (?1, ?2, ?3, ?4)
            ON CONFLICT(attempt_id, question_id) DO UPDATE SET
                selected_json = excluded.selected_json,
                is_correct = excluded.is_correct
            "#,
        )
        .bind(attempt_id)
        .bind(qid)
        .bind(&sel_json)
        .bind(if is_correct { 1 } else { 0 })
        .execute(&mut *tx)
        .await?;

        review.push(QuizReviewItem {
            question_id: qid,
            question_code: qr.get("question_code"),
            chapter: qr.get("chapter"),
            prompt_md: qr.get("prompt_md"),
            code_snippet: qr.get("code_snippet"),
            options,
            multi_select: qr.get::<i64, _>("multi_select") != 0,
            selected,
            correct_answers,
            is_correct,
            explanation_md: qr.get("explanation_md"),
        });
    }

    let score = if total_count > 0 {
        ((correct_count as f64 / total_count as f64) * 1000.0).round() / 100.0 // 0.00 - 10.00 scale
    } else {
        0.0
    };
    let final_duration = req
        .duration_sec
        .unwrap_or_else(|| attempt_row.get("duration_sec"));

    sqlx::query(
        r#"
        UPDATE quiz_attempts
        SET status = 'submitted',
            score = ?1,
            correct_count = ?2,
            total_count = ?3,
            duration_sec = ?4,
            submitted_at = datetime('now')
        WHERE id = ?5
        "#,
    )
    .bind(score)
    .bind(correct_count)
    .bind(total_count)
    .bind(final_duration)
    .bind(attempt_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    Ok(Json(QuizSubmitAttemptResponse {
        attempt_id,
        score,
        correct_count,
        total_count,
        review,
    }))
}

pub async fn list_quiz_attempts(
    State(state): State<AppState>,
    Query(q): Query<QuizAttemptsQuery>,
) -> AppResult<Json<Vec<QuizAttemptSummary>>> {
    let subject_filter = q
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"));

    let mut qb: QueryBuilder<Sqlite> = QueryBuilder::new(
        r#"
        SELECT id, subject, status, score, correct_count, total_count,
               duration_sec, started_at, submitted_at
        FROM quiz_attempts
        "#,
    );
    if let Some(subj) = subject_filter {
        qb.push("WHERE LOWER(subject) = LOWER(")
            .push_bind(subj)
            .push(") ");
    }
    qb.push("ORDER BY started_at DESC, id DESC LIMIT 50");

    let rows = qb.build().fetch_all(&state.pool).await?;

    let items = rows
        .into_iter()
        .map(|r| QuizAttemptSummary {
            id: r.get("id"),
            subject: r.get("subject"),
            status: r.get("status"),
            score: r.get("score"),
            correct_count: r.get("correct_count"),
            total_count: r.get("total_count"),
            duration_sec: r.get("duration_sec"),
            started_at: r.get("started_at"),
            submitted_at: r.get("submitted_at"),
        })
        .collect();

    Ok(Json(items))
}

pub async fn list_quiz_mistakes(
    State(state): State<AppState>,
    Query(q): Query<QuizMetaQuery>,
) -> AppResult<Json<Vec<QuizQuestionDto>>> {
    let subject = q
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("sql")
        .to_lowercase();

    let rows = sqlx::query(
        r#"
        SELECT q.id, q.question_code, q.subject, q.chapter, q.difficulty,
               q.prompt_md, q.code_snippet, q.options_json, q.correct_answers_json,
               q.explanation_md, q.multi_select, m.wrong_count, m.mastered,
               CASE WHEN b.question_id IS NOT NULL THEN 1 ELSE 0 END AS is_bookmarked
        FROM quiz_mistakes m
        JOIN quiz_questions q ON q.id = m.question_id
        LEFT JOIN quiz_bookmarks b ON b.question_id = q.id
        WHERE LOWER(q.subject) = ?1 AND m.mastered = 0
        ORDER BY m.last_wrong_at DESC, m.wrong_count DESC
        "#,
    )
    .bind(&subject)
    .fetch_all(&state.pool)
    .await?;

    let items = rows
        .into_iter()
        .map(|r| {
            let options: Vec<String> =
                serde_json::from_str(&r.get::<String, _>("options_json")).unwrap_or_default();
            let correct_answers: Vec<i64> =
                serde_json::from_str(&r.get::<String, _>("correct_answers_json"))
                    .unwrap_or_default();
            QuizQuestionDto {
                id: r.get("id"),
                question_code: r.get("question_code"),
                subject: r.get("subject"),
                chapter: r.get("chapter"),
                difficulty: r.get("difficulty"),
                prompt_md: r.get("prompt_md"),
                code_snippet: r.get("code_snippet"),
                options,
                multi_select: r.get::<i64, _>("multi_select") != 0,
                correct_answers: Some(correct_answers),
                explanation_md: Some(r.get("explanation_md")),
                wrong_count: Some(r.get("wrong_count")),
                mastered: Some(r.get::<i64, _>("mastered") != 0),
                bookmarked: Some(r.get::<i64, _>("is_bookmarked") != 0),
                study_selected: None,
                study_is_correct: None,
            }
        })
        .collect();

    Ok(Json(items))
}

pub async fn master_quiz_mistake(
    State(state): State<AppState>,
    Path(question_id): Path<i64>,
) -> AppResult<Json<Value>> {
    sqlx::query("UPDATE quiz_mistakes SET mastered = 1 WHERE question_id = ?1")
        .bind(question_id)
        .execute(&state.pool)
        .await?;

    Ok(Json(json!({ "ok": true, "question_id": question_id, "mastered": true })))
}

pub async fn toggle_quiz_bookmark(
    State(state): State<AppState>,
    Path(question_id): Path<i64>,
    body: Option<Json<QuizBookmarkRequest>>,
) -> AppResult<Json<QuizBookmarkResponse>> {
    let exists: Option<i64> = sqlx::query_scalar("SELECT id FROM quiz_questions WHERE id = ?1")
        .bind(question_id)
        .fetch_optional(&state.pool)
        .await?;
    if exists.is_none() {
        return Err(AppError::NotFound(format!("Question {} not found", question_id)));
    }

    let currently: Option<i64> =
        sqlx::query_scalar("SELECT question_id FROM quiz_bookmarks WHERE question_id = ?1")
            .bind(question_id)
            .fetch_optional(&state.pool)
            .await?;
    let target = body
        .and_then(|Json(b)| b.bookmarked)
        .unwrap_or(currently.is_none());

    if target {
        sqlx::query(
            "INSERT OR IGNORE INTO quiz_bookmarks (question_id, created_at) VALUES (?1, datetime('now'))",
        )
        .bind(question_id)
        .execute(&state.pool)
        .await?;
    } else {
        sqlx::query("DELETE FROM quiz_bookmarks WHERE question_id = ?1")
            .bind(question_id)
            .execute(&state.pool)
            .await?;
    }

    Ok(Json(QuizBookmarkResponse {
        question_id,
        bookmarked: target,
    }))
}

pub async fn reset_quiz_progress(
    State(state): State<AppState>,
    Json(req): Json<QuizResetProgressRequest>,
) -> AppResult<Json<Value>> {
    let subject = req.subject.trim().to_lowercase();
    if subject.is_empty() {
        return Err(AppError::BadRequest("Subject cannot be empty".into()));
    }
    let chapter = req
        .chapter
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("all"));

    let deleted = if let Some(ch) = chapter {
        sqlx::query(
            r#"
            DELETE FROM quiz_study_progress
            WHERE question_id IN (
                SELECT id FROM quiz_questions
                WHERE LOWER(subject) = ?1 AND chapter = ?2
            )
            "#,
        )
        .bind(&subject)
        .bind(ch)
        .execute(&state.pool)
        .await?
        .rows_affected()
    } else {
        sqlx::query(
            r#"
            DELETE FROM quiz_study_progress
            WHERE question_id IN (
                SELECT id FROM quiz_questions
                WHERE LOWER(subject) = ?1
            )
            "#,
        )
        .bind(&subject)
        .execute(&state.pool)
        .await?
        .rows_affected()
    };

    Ok(Json(json!({ "ok": true, "deleted_count": deleted })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_chapter_allocations_merges_and_preserves_order() {
        let input = vec![
            QuizChapterAllocation { chapter: "  Chương 2: ER  ".into(), count: 5 },
            QuizChapterAllocation { chapter: "Chương 4: Đại số".into(), count: 0 },
            QuizChapterAllocation { chapter: "Chương 5: Chuẩn hóa".into(), count: 10 },
            QuizChapterAllocation { chapter: "   ".into(), count: 3 },
            QuizChapterAllocation { chapter: "Chương 2: ER".into(), count: 2 },
            QuizChapterAllocation { chapter: "Chương 3: Quan hệ".into(), count: -4 },
        ];
        let out = normalize_chapter_allocations(input);
        assert_eq!(
            out,
            vec![
                ("Chương 2: ER".to_string(), 7),
                ("Chương 5: Chuẩn hóa".to_string(), 10),
            ]
        );
    }

    #[test]
    fn normalize_chapter_allocations_empty_when_all_zero() {
        let input = vec![
            QuizChapterAllocation { chapter: "Chương 1".into(), count: 0 },
            QuizChapterAllocation { chapter: "Chương 2".into(), count: -1 },
        ];
        assert!(normalize_chapter_allocations(input).is_empty());
    }
}
