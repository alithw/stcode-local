use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{Row, SqlitePool};

use crate::models::{
    default_allowed_languages, normalize_allowed_languages, normalize_fixed_main_mode,
    parse_allowed_languages_json, parse_preset_files_json, parse_preset_files_value,
    parse_problem_hints_json, parse_problem_hints_value, ImportSummary,
};

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct ImportBundle {
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub courses: Vec<ImportCourse>,
    #[serde(default)]
    pub sql_datasets: Vec<ImportSqlDataset>,
    #[serde(default)]
    pub problems: Vec<ImportProblem>,
    #[serde(default)]
    pub quiz_questions: Vec<ImportQuizQuestion>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ImportCourse {
    pub slug: String,
    pub subject: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub order_idx: Option<i64>,
    #[serde(default)]
    pub modules: Vec<ImportModule>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ImportModule {
    #[serde(default)]
    pub slug: Option<String>,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub order_idx: Option<i64>,
    #[serde(default)]
    pub lessons: Vec<ImportLesson>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ImportLesson {
    pub slug: String,
    pub title: String,
    #[serde(default)]
    pub order_idx: Option<i64>,
    #[serde(default)]
    pub estimated_minutes: Option<i64>,
    #[serde(default)]
    pub lesson_type: Option<String>,
    #[serde(default)]
    pub content_md: String,
    #[serde(default)]
    pub problem_codes: Vec<String>,
    #[serde(default)]
    pub checkpoint_quizzes: Value,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ImportSqlDataset {
    pub slug: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub schema_json: Value,
    #[serde(default)]
    pub tsql_setup_sql: String,
    #[serde(default)]
    pub mysql_setup_sql: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ImportProblem {
    pub code: String,
    pub subject: String,
    pub title: String,
    #[serde(default)]
    pub topic: String,
    #[serde(default)]
    pub subtopic: String,
    #[serde(default)]
    pub difficulty: Option<String>,
    #[serde(default)]
    pub statement_md: String,
    #[serde(default)]
    pub time_limit_ms: Option<i64>,
    #[serde(default)]
    pub memory_limit_mb: Option<i64>,
    #[serde(default)]
    pub input_mode: Option<String>,
    #[serde(default)]
    pub input_filename: Option<String>,
    #[serde(default)]
    pub sql_type: Option<String>,
    #[serde(default)]
    pub sql_dataset_slug: Option<String>,
    #[serde(default)]
    pub sql_verify_sql: Option<String>,
    #[serde(default)]
    pub supported_dialects: Option<Vec<String>>,
    #[serde(default)]
    pub allowed_languages: Option<Vec<String>>,
    #[serde(default)]
    pub starter_code: Option<String>,
    #[serde(default)]
    pub fixed_main_code: Option<String>,
    #[serde(default)]
    pub fixed_main_mode: Option<String>,
    #[serde(default)]
    pub preset_files: Option<Value>,
    #[serde(default)]
    pub reference_solution: Option<String>,
    #[serde(default)]
    pub reference_lang: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub hints: Option<Value>,
    #[serde(default)]
    pub test_cases: Vec<ImportTestCase>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ImportTestCase {
    #[serde(default)]
    pub idx: Option<i64>,
    #[serde(default)]
    pub input_data: String,
    #[serde(default)]
    pub expected_output: Value,
    #[serde(default)]
    pub is_sample: Option<bool>,
    #[serde(default)]
    pub is_generated: Option<bool>,
    #[serde(default)]
    pub order_sensitive: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ImportQuizQuestion {
    pub question_code: String,
    #[serde(default)]
    pub subject: Option<String>,
    #[serde(default)]
    pub chapter: String,
    #[serde(default)]
    pub difficulty: Option<String>,
    pub prompt_md: String,
    #[serde(default)]
    pub code_snippet: Option<String>,
    #[serde(default)]
    pub options: Vec<String>,
    #[serde(default)]
    pub correct_answers: Vec<i64>,
    #[serde(default)]
    pub explanation_md: String,
    #[serde(default)]
    pub multi_select: Option<bool>,
}

fn value_to_json_string(v: &Value, default_str: &str) -> String {
    match v {
        Value::Null => default_str.to_string(),
        Value::String(s) => s.clone(),
        other => serde_json::to_string(other).unwrap_or_else(|_| default_str.to_string()),
    }
}

fn normalize_lesson_type(raw: Option<&str>, has_problems: bool) -> &'static str {
    match raw.map(str::trim).map(str::to_lowercase).as_deref() {
        Some("reading") => "reading",
        Some("guided") => "guided",
        Some("practice") => "practice",
        _ => {
            if has_problems {
                "practice"
            } else {
                "reading"
            }
        }
    }
}

pub async fn import_bundle(pool: &SqlitePool, bundle: ImportBundle) -> anyhow::Result<ImportSummary> {
    let mut summary = ImportSummary {
        courses_upserted: 0,
        modules_upserted: 0,
        lessons_upserted: 0,
        sql_datasets_upserted: 0,
        problems_upserted: 0,
        test_cases_upserted: 0,
        quiz_questions_upserted: 0,
    };

    let mut tx = pool.begin().await?;

    // 1. SQL Datasets first (problems may reference them by slug)
    for ds in bundle.sql_datasets {
        let schema_str = value_to_json_string(&ds.schema_json, r#"{"tables":[]}"#);
        sqlx::query(
            r#"
            INSERT INTO sql_datasets (slug, name, description, schema_json, tsql_setup_sql, mysql_setup_sql)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT(slug) DO UPDATE SET
                name = excluded.name,
                description = excluded.description,
                schema_json = excluded.schema_json,
                tsql_setup_sql = excluded.tsql_setup_sql,
                mysql_setup_sql = excluded.mysql_setup_sql
            "#,
        )
        .bind(&ds.slug)
        .bind(&ds.name)
        .bind(&ds.description)
        .bind(&schema_str)
        .bind(&ds.tsql_setup_sql)
        .bind(&ds.mysql_setup_sql)
        .execute(&mut *tx)
        .await?;
        summary.sql_datasets_upserted += 1;
    }

    // 2. Problems & Test Cases
    for prob in bundle.problems {
        let sql_dataset_id: Option<i64> = if let Some(ref ds_slug) = prob.sql_dataset_slug {
            if ds_slug.trim().is_empty() {
                None
            } else {
                sqlx::query_scalar::<_, i64>("SELECT id FROM sql_datasets WHERE slug = ?1")
                    .bind(ds_slug)
                    .fetch_optional(&mut *tx)
                    .await?
            }
        } else {
            None
        };

        let subject_norm = prob.subject.trim().to_lowercase();
        let default_input_mode = if subject_norm == "sql" { "sql" } else { "stdin" };
        let input_mode = prob
            .input_mode
            .unwrap_or_else(|| default_input_mode.to_string());
        let difficulty = prob
            .difficulty
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("medium")
            .to_lowercase();
        let time_limit_ms = prob.time_limit_ms.unwrap_or(2000);
        let memory_limit_mb = prob.memory_limit_mb.unwrap_or(256);
        let dialects = prob.supported_dialects.unwrap_or_else(|| {
            if subject_norm == "sql" {
                vec!["tsql".to_string(), "mysql".to_string()]
            } else {
                vec![]
            }
        });
        let dialects_json = serde_json::to_string(&dialects)?;
        let default_allowed = default_allowed_languages(&subject_norm, &dialects);
        let default_allowed_json = serde_json::to_string(&default_allowed)?;
        let explicit_allowed_json: Option<String> = match prob.allowed_languages.as_ref() {
            Some(langs) => {
                let normalized = normalize_allowed_languages(langs);
                let final_langs = if normalized.is_empty() {
                    default_allowed.clone()
                } else {
                    normalized
                };
                Some(serde_json::to_string(&final_langs)?)
            }
            None => None,
        };
        let source = prob.source.unwrap_or_else(|| "seed".to_string());
        let hints_json_opt: Option<String> = match prob.hints.as_ref() {
            Some(val) => {
                let normalized = parse_problem_hints_value(val);
                Some(serde_json::to_string(&normalized)?)
            }
            None => None,
        };

        let explicit_none_mode = prob
            .fixed_main_mode
            .as_deref()
            .map(str::trim)
            .is_some_and(|m| m.eq_ignore_ascii_case("none"));
        let has_fixed_main_code_field = prob.fixed_main_code.is_some() || explicit_none_mode;
        let fixed_main_code_val: Option<String> = prob
            .fixed_main_code
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string);
        let fixed_main_mode_opt: Option<String> = if prob.fixed_main_mode.is_some() {
            Some(normalize_fixed_main_mode(
                prob.fixed_main_mode.as_deref(),
                fixed_main_code_val.is_some(),
            ))
        } else if fixed_main_code_val.is_some() {
            Some("append_if_missing".to_string())
        } else {
            None
        };
        let preset_files_json_opt: Option<String> = match prob.preset_files.as_ref() {
            Some(val) => {
                let normalized = parse_preset_files_value(val);
                Some(serde_json::to_string(&normalized)?)
            }
            None => None,
        };

        sqlx::query(
            r#"
            INSERT INTO problems (
                code, subject, title, topic, subtopic, difficulty, statement_md,
                time_limit_ms, memory_limit_mb, input_mode, input_filename,
                sql_type, sql_dataset_id, sql_verify_sql, supported_dialects_json,
                allowed_languages_json,
                reference_solution, reference_lang, source, hints_json, starter_code,
                fixed_main_code, fixed_main_mode, preset_files_json
            )
            VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15,
                COALESCE(?25, ?26),
                ?16, ?17, ?18, COALESCE(?19, '[]'), ?20,
                ?21, COALESCE(?22, 'none'), COALESCE(?23, '[]')
            )
            ON CONFLICT(code) DO UPDATE SET
                subject = excluded.subject,
                title = excluded.title,
                topic = excluded.topic,
                subtopic = excluded.subtopic,
                difficulty = excluded.difficulty,
                statement_md = excluded.statement_md,
                time_limit_ms = excluded.time_limit_ms,
                memory_limit_mb = excluded.memory_limit_mb,
                input_mode = excluded.input_mode,
                input_filename = excluded.input_filename,
                sql_type = excluded.sql_type,
                sql_dataset_id = COALESCE(excluded.sql_dataset_id, problems.sql_dataset_id),
                sql_verify_sql = excluded.sql_verify_sql,
                supported_dialects_json = excluded.supported_dialects_json,
                allowed_languages_json = CASE
                    WHEN ?25 IS NOT NULL THEN excluded.allowed_languages_json
                    WHEN problems.allowed_languages_json = '[]' OR LOWER(problems.subject) != LOWER(excluded.subject) THEN ?26
                    ELSE problems.allowed_languages_json
                END,
                reference_solution = excluded.reference_solution,
                reference_lang = excluded.reference_lang,
                source = excluded.source,
                hints_json = CASE WHEN ?19 IS NOT NULL THEN excluded.hints_json ELSE problems.hints_json END,
                starter_code = COALESCE(excluded.starter_code, problems.starter_code),
                fixed_main_code = CASE WHEN ?24 = 1 THEN excluded.fixed_main_code ELSE problems.fixed_main_code END,
                fixed_main_mode = CASE WHEN ?22 IS NOT NULL THEN excluded.fixed_main_mode ELSE problems.fixed_main_mode END,
                preset_files_json = CASE WHEN ?23 IS NOT NULL THEN excluded.preset_files_json ELSE problems.preset_files_json END
            "#,
        )
        .bind(&prob.code)
        .bind(&subject_norm)
        .bind(&prob.title)
        .bind(&prob.topic)
        .bind(&prob.subtopic)
        .bind(&difficulty)
        .bind(&prob.statement_md)
        .bind(time_limit_ms)
        .bind(memory_limit_mb)
        .bind(&input_mode)
        .bind(&prob.input_filename)
        .bind(&prob.sql_type)
        .bind(sql_dataset_id)
        .bind(&prob.sql_verify_sql)
        .bind(&dialects_json)
        .bind(&prob.reference_solution)
        .bind(&prob.reference_lang)
        .bind(&source)
        .bind(&hints_json_opt)
        .bind(&prob.starter_code)
        .bind(&fixed_main_code_val)
        .bind(&fixed_main_mode_opt)
        .bind(&preset_files_json_opt)
        .bind(if has_fixed_main_code_field { 1i64 } else { 0i64 })
        .bind(&explicit_allowed_json)
        .bind(&default_allowed_json)
        .execute(&mut *tx)
        .await?;

        let problem_id: i64 =
            sqlx::query_scalar("SELECT id FROM problems WHERE code = ?1")
                .bind(&prob.code)
                .fetch_one(&mut *tx)
                .await?;

        if !prob.test_cases.is_empty() {
            sqlx::query("DELETE FROM test_cases WHERE problem_id = ?1")
                .bind(problem_id)
                .execute(&mut *tx)
                .await?;

            for (pos, tc) in prob.test_cases.into_iter().enumerate() {
                let idx = tc.idx.unwrap_or((pos + 1) as i64);
                let expected = value_to_json_string(&tc.expected_output, "");
                let is_sample = if tc.is_sample.unwrap_or(pos == 0) { 1 } else { 0 };
                let is_generated = if tc.is_generated.unwrap_or(false) { 1 } else { 0 };
                let default_order = subject_norm != "sql";
                let order_sensitive = if tc.order_sensitive.unwrap_or(default_order) {
                    1
                } else {
                    0
                };

                sqlx::query(
                    r#"
                    INSERT INTO test_cases (
                        problem_id, idx, input_data, expected_output, is_sample, is_generated, order_sensitive
                    )
                    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                    ON CONFLICT(problem_id, idx) DO UPDATE SET
                        input_data = excluded.input_data,
                        expected_output = excluded.expected_output,
                        is_sample = excluded.is_sample,
                        is_generated = excluded.is_generated,
                        order_sensitive = excluded.order_sensitive
                    "#,
                )
                .bind(problem_id)
                .bind(idx)
                .bind(&tc.input_data)
                .bind(&expected)
                .bind(is_sample)
                .bind(is_generated)
                .bind(order_sensitive)
                .execute(&mut *tx)
                .await?;
                summary.test_cases_upserted += 1;
            }
        }
        summary.problems_upserted += 1;
    }

    // 3. Courses -> Modules -> Lessons
    for (c_idx, course) in bundle.courses.into_iter().enumerate() {
        let order_idx = course.order_idx.unwrap_or((c_idx + 1) as i64);
        sqlx::query(
            r#"
            INSERT INTO courses (slug, subject, title, description, order_idx)
            VALUES (?1, ?2, ?3, ?4, ?5)
            ON CONFLICT(slug) DO UPDATE SET
                subject = excluded.subject,
                title = excluded.title,
                description = excluded.description,
                order_idx = excluded.order_idx
            "#,
        )
        .bind(&course.slug)
        .bind(course.subject.to_lowercase())
        .bind(&course.title)
        .bind(&course.description)
        .bind(order_idx)
        .execute(&mut *tx)
        .await?;

        let course_id: i64 = sqlx::query_scalar("SELECT id FROM courses WHERE slug = ?1")
            .bind(&course.slug)
            .fetch_one(&mut *tx)
            .await?;
        summary.courses_upserted += 1;

        let has_incoming_modules = !course.modules.is_empty();
        let mut incoming_module_slugs: HashSet<String> = HashSet::new();
        let mut incoming_lesson_slugs: HashSet<String> = HashSet::new();

        for (m_idx, module) in course.modules.into_iter().enumerate() {
            let mod_order = module.order_idx.unwrap_or((m_idx + 1) as i64);
            let mod_slug = module
                .slug
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| format!("{}-mod-{:02}", course.slug, mod_order));
            incoming_module_slugs.insert(mod_slug.clone());

            sqlx::query(
                r#"
                INSERT INTO modules (course_id, slug, title, description, order_idx)
                VALUES (?1, ?2, ?3, ?4, ?5)
                ON CONFLICT(course_id, slug) DO UPDATE SET
                    title = excluded.title,
                    description = excluded.description,
                    order_idx = excluded.order_idx
                "#,
            )
            .bind(course_id)
            .bind(&mod_slug)
            .bind(&module.title)
            .bind(&module.description)
            .bind(mod_order)
            .execute(&mut *tx)
            .await?;

            let module_id: i64 =
                sqlx::query_scalar("SELECT id FROM modules WHERE course_id = ?1 AND slug = ?2")
                    .bind(course_id)
                    .bind(&mod_slug)
                    .fetch_one(&mut *tx)
                    .await?;
            summary.modules_upserted += 1;

            for (l_idx, lesson) in module.lessons.into_iter().enumerate() {
                let les_order = lesson.order_idx.unwrap_or((l_idx + 1) as i64);
                let est_min = lesson.estimated_minutes.unwrap_or(15);
                let has_problems = lesson.problem_codes.iter().any(|c| !c.trim().is_empty());
                let lesson_type =
                    normalize_lesson_type(lesson.lesson_type.as_deref(), has_problems);
                let quizzes_str = value_to_json_string(&lesson.checkpoint_quizzes, "[]");
                incoming_lesson_slugs.insert(lesson.slug.clone());

                sqlx::query(
                    r#"
                    INSERT INTO lessons (module_id, slug, title, order_idx, estimated_minutes, lesson_type, content_md, checkpoint_quizzes_json)
                    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                    ON CONFLICT(slug) DO UPDATE SET
                        module_id = excluded.module_id,
                        title = excluded.title,
                        order_idx = excluded.order_idx,
                        estimated_minutes = excluded.estimated_minutes,
                        lesson_type = excluded.lesson_type,
                        content_md = excluded.content_md,
                        checkpoint_quizzes_json = excluded.checkpoint_quizzes_json
                    "#,
                )
                .bind(module_id)
                .bind(&lesson.slug)
                .bind(&lesson.title)
                .bind(les_order)
                .bind(est_min)
                .bind(lesson_type)
                .bind(&lesson.content_md)
                .bind(&quizzes_str)
                .execute(&mut *tx)
                .await?;

                let lesson_id: i64 =
                    sqlx::query_scalar("SELECT id FROM lessons WHERE slug = ?1")
                        .bind(&lesson.slug)
                        .fetch_one(&mut *tx)
                        .await?;

                sqlx::query("DELETE FROM lesson_problems WHERE lesson_id = ?1")
                    .bind(lesson_id)
                    .execute(&mut *tx)
                    .await?;

                for (p_idx, pcode) in lesson.problem_codes.into_iter().enumerate() {
                    let trimmed = pcode.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    sqlx::query(
                        r#"
                        INSERT OR IGNORE INTO lesson_problems (lesson_id, problem_code, order_idx)
                        VALUES (?1, ?2, ?3)
                        "#,
                    )
                    .bind(lesson_id)
                    .bind(trimmed)
                    .bind((p_idx + 1) as i64)
                    .execute(&mut *tx)
                    .await?;
                }
                summary.lessons_upserted += 1;
            }
        }

        // Prune obsolete lessons & modules after all upserts so surviving lessons moved
        // across modules keep their row IDs and lesson_progress intact.
        if has_incoming_modules {
            let existing_lessons: Vec<(i64, String)> = sqlx::query_as(
                r#"
                SELECT l.id, l.slug
                FROM lessons l
                JOIN modules m ON l.module_id = m.id
                WHERE m.course_id = ?1
                "#,
            )
            .bind(course_id)
            .fetch_all(&mut *tx)
            .await?;

            for (lesson_id, slug) in existing_lessons {
                if !incoming_lesson_slugs.contains(&slug) {
                    sqlx::query("DELETE FROM lessons WHERE id = ?1")
                        .bind(lesson_id)
                        .execute(&mut *tx)
                        .await?;
                }
            }

            let existing_modules: Vec<(i64, String)> =
                sqlx::query_as("SELECT id, slug FROM modules WHERE course_id = ?1")
                    .bind(course_id)
                    .fetch_all(&mut *tx)
                    .await?;

            for (mod_id, slug) in existing_modules {
                if !incoming_module_slugs.contains(&slug) {
                    sqlx::query("DELETE FROM modules WHERE id = ?1")
                        .bind(mod_id)
                        .execute(&mut *tx)
                        .await?;
                }
            }
        }
    }

    // 4. Quiz Questions
    for q in bundle.quiz_questions {
        let subject = q
            .subject
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("sql")
            .to_lowercase();
        let difficulty = q
            .difficulty
            .unwrap_or_else(|| "medium".to_string())
            .to_lowercase();
        let multi = q.multi_select.unwrap_or(q.correct_answers.len() > 1);
        let options_json = serde_json::to_string(&q.options)?;
        let correct_json = serde_json::to_string(&q.correct_answers)?;

        sqlx::query(
            r#"
            INSERT INTO quiz_questions (
                question_code, subject, chapter, difficulty, prompt_md,
                code_snippet, options_json, correct_answers_json, explanation_md, multi_select
            )
            VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
            ON CONFLICT(question_code) DO UPDATE SET
                subject = excluded.subject,
                chapter = excluded.chapter,
                difficulty = excluded.difficulty,
                prompt_md = excluded.prompt_md,
                code_snippet = excluded.code_snippet,
                options_json = excluded.options_json,
                correct_answers_json = excluded.correct_answers_json,
                explanation_md = excluded.explanation_md,
                multi_select = excluded.multi_select
            "#,
        )
        .bind(&q.question_code)
        .bind(&subject)
        .bind(&q.chapter)
        .bind(&difficulty)
        .bind(&q.prompt_md)
        .bind(&q.code_snippet)
        .bind(&options_json)
        .bind(&correct_json)
        .bind(&q.explanation_md)
        .bind(if multi { 1 } else { 0 })
        .execute(&mut *tx)
        .await?;
        summary.quiz_questions_upserted += 1;
    }

    tx.commit().await?;
    Ok(summary)
}

pub async fn import_path(pool: &SqlitePool, path: &Path) -> anyhow::Result<ImportSummary> {
    let mut files = Vec::new();
    if path.is_file() {
        files.push(path.to_path_buf());
    } else if path.is_dir() {
        collect_json_files(path, &mut files)?;
    } else {
        anyhow::bail!("Path does not exist: {}", path.display());
    }

    // Order: datasets first, then problems, then courses, then quiz
    files.sort_by_key(|p| {
        let name = p
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_lowercase();
        let priority = if name.contains("dataset") {
            0
        } else if name.contains("problem") {
            1
        } else if name.contains("course") {
            2
        } else {
            3
        };
        (priority, p.to_string_lossy().to_string())
    });

    let mut total = ImportSummary {
        courses_upserted: 0,
        modules_upserted: 0,
        lessons_upserted: 0,
        sql_datasets_upserted: 0,
        problems_upserted: 0,
        test_cases_upserted: 0,
        quiz_questions_upserted: 0,
    };

    for file in files {
        let content = std::fs::read_to_string(&file)?;
        let bundle: ImportBundle = serde_json::from_str(&content)
            .map_err(|e| anyhow::anyhow!("Failed to parse {}: {}", file.display(), e))?;
        let part = import_bundle(pool, bundle).await?;
        total.courses_upserted += part.courses_upserted;
        total.modules_upserted += part.modules_upserted;
        total.lessons_upserted += part.lessons_upserted;
        total.sql_datasets_upserted += part.sql_datasets_upserted;
        total.problems_upserted += part.problems_upserted;
        total.test_cases_upserted += part.test_cases_upserted;
        total.quiz_questions_upserted += part.quiz_questions_upserted;
    }

    Ok(total)
}

fn collect_json_files(dir: &Path, out: &mut Vec<PathBuf>) -> anyhow::Result<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let p = entry.path();
        if p.file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with('.'))
        {
            continue;
        }
        if p.is_dir() {
            collect_json_files(&p, out)?;
        } else if p
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("json"))
        {
            out.push(p);
        }
    }
    Ok(())
}

pub async fn export_bundle(pool: &SqlitePool) -> anyhow::Result<Value> {
    // Export SQL datasets
    let ds_rows = sqlx::query(
        "SELECT id, slug, name, description, schema_json, tsql_setup_sql, mysql_setup_sql FROM sql_datasets ORDER BY id",
    )
    .fetch_all(pool)
    .await?;

    let mut ds_slug_by_id = std::collections::HashMap::new();
    let mut sql_datasets = Vec::new();
    for r in ds_rows {
        let id: i64 = r.get("id");
        let slug: String = r.get("slug");
        ds_slug_by_id.insert(id, slug.clone());
        let schema_str: String = r.get("schema_json");
        let schema_val: Value =
            serde_json::from_str(&schema_str).unwrap_or_else(|_| json!({"tables": []}));
        sql_datasets.push(json!({
            "slug": slug,
            "name": r.get::<String, _>("name"),
            "description": r.get::<String, _>("description"),
            "schema_json": schema_val,
            "tsql_setup_sql": r.get::<String, _>("tsql_setup_sql"),
            "mysql_setup_sql": r.get::<String, _>("mysql_setup_sql"),
        }));
    }

    // Export courses -> modules -> lessons
    let course_rows = sqlx::query(
        "SELECT id, slug, subject, title, description, order_idx FROM courses ORDER BY order_idx, id",
    )
    .fetch_all(pool)
    .await?;

    let mut courses = Vec::new();
    for cr in course_rows {
        let cid: i64 = cr.get("id");
        let mod_rows = sqlx::query(
            "SELECT id, slug, title, description, order_idx FROM modules WHERE course_id = ?1 ORDER BY order_idx, id",
        )
        .bind(cid)
        .fetch_all(pool)
        .await?;

        let mut modules = Vec::new();
        for mr in mod_rows {
            let mid: i64 = mr.get("id");
            let les_rows = sqlx::query(
                "SELECT id, slug, title, order_idx, estimated_minutes, lesson_type, content_md, checkpoint_quizzes_json FROM lessons WHERE module_id = ?1 ORDER BY order_idx, id",
            )
            .bind(mid)
            .fetch_all(pool)
            .await?;

            let mut lessons = Vec::new();
            for lr in les_rows {
                let lid: i64 = lr.get("id");
                let pcodes: Vec<String> = sqlx::query_scalar(
                    "SELECT problem_code FROM lesson_problems WHERE lesson_id = ?1 ORDER BY order_idx",
                )
                .bind(lid)
                .fetch_all(pool)
                .await?;
                let qjson: String = lr.get("checkpoint_quizzes_json");
                let qval: Value = serde_json::from_str(&qjson).unwrap_or_else(|_| json!([]));

                lessons.push(json!({
                    "slug": lr.get::<String, _>("slug"),
                    "title": lr.get::<String, _>("title"),
                    "order_idx": lr.get::<i64, _>("order_idx"),
                    "estimated_minutes": lr.get::<i64, _>("estimated_minutes"),
                    "lesson_type": lr.get::<String, _>("lesson_type"),
                    "content_md": lr.get::<String, _>("content_md"),
                    "problem_codes": pcodes,
                    "checkpoint_quizzes": qval,
                }));
            }

            modules.push(json!({
                "slug": mr.get::<String, _>("slug"),
                "title": mr.get::<String, _>("title"),
                "description": mr.get::<String, _>("description"),
                "order_idx": mr.get::<i64, _>("order_idx"),
                "lessons": lessons,
            }));
        }

        courses.push(json!({
            "slug": cr.get::<String, _>("slug"),
            "subject": cr.get::<String, _>("subject"),
            "title": cr.get::<String, _>("title"),
            "description": cr.get::<String, _>("description"),
            "order_idx": cr.get::<i64, _>("order_idx"),
            "modules": modules,
        }));
    }

    // Export problems + test cases
    let prob_rows = sqlx::query(
        r#"
        SELECT id, code, subject, title, topic, subtopic, difficulty, statement_md,
               time_limit_ms, memory_limit_mb, input_mode, input_filename,
               sql_type, sql_dataset_id, sql_verify_sql, supported_dialects_json,
               allowed_languages_json,
               starter_code, fixed_main_code, fixed_main_mode, preset_files_json,
               reference_solution, reference_lang, source, hints_json
        FROM problems ORDER BY subject, code
        "#,
    )
    .fetch_all(pool)
    .await?;

    let mut problems = Vec::new();
    for pr in prob_rows {
        let pid: i64 = pr.get("id");
        let tc_rows = sqlx::query(
            "SELECT idx, input_data, expected_output, is_sample, is_generated, order_sensitive FROM test_cases WHERE problem_id = ?1 ORDER BY idx",
        )
        .bind(pid)
        .fetch_all(pool)
        .await?;

        let test_cases: Vec<Value> = tc_rows
            .into_iter()
            .map(|tc| {
                json!({
                    "idx": tc.get::<i64, _>("idx"),
                    "input_data": tc.get::<String, _>("input_data"),
                    "expected_output": tc.get::<String, _>("expected_output"),
                    "is_sample": tc.get::<i64, _>("is_sample") != 0,
                    "is_generated": tc.get::<i64, _>("is_generated") != 0,
                    "order_sensitive": tc.get::<i64, _>("order_sensitive") != 0,
                })
            })
            .collect();

        let ds_id: Option<i64> = pr.get("sql_dataset_id");
        let ds_slug = ds_id.and_then(|id| ds_slug_by_id.get(&id).cloned());
        let subject_str: String = pr.get("subject");
        let dialects_str: String = pr.get("supported_dialects_json");
        let dialects: Vec<String> = serde_json::from_str(&dialects_str).unwrap_or_default();
        let allowed_langs_str: String = pr.get("allowed_languages_json");
        let allowed_languages =
            parse_allowed_languages_json(&allowed_langs_str, &subject_str, &dialects);
        let hints_str: String = pr.get("hints_json");
        let hints = parse_problem_hints_json(&hints_str);
        let preset_files_str: String = pr.get("preset_files_json");
        let preset_files = parse_preset_files_json(&preset_files_str);

        problems.push(json!({
            "code": pr.get::<String, _>("code"),
            "subject": subject_str,
            "title": pr.get::<String, _>("title"),
            "topic": pr.get::<String, _>("topic"),
            "subtopic": pr.get::<String, _>("subtopic"),
            "difficulty": pr.get::<String, _>("difficulty"),
            "statement_md": pr.get::<String, _>("statement_md"),
            "time_limit_ms": pr.get::<i64, _>("time_limit_ms"),
            "memory_limit_mb": pr.get::<i64, _>("memory_limit_mb"),
            "input_mode": pr.get::<String, _>("input_mode"),
            "input_filename": pr.get::<Option<String>, _>("input_filename"),
            "sql_type": pr.get::<Option<String>, _>("sql_type"),
            "sql_dataset_slug": ds_slug,
            "sql_verify_sql": pr.get::<Option<String>, _>("sql_verify_sql"),
            "supported_dialects": dialects,
            "allowed_languages": allowed_languages,
            "starter_code": pr.get::<Option<String>, _>("starter_code"),
            "fixed_main_code": pr.get::<Option<String>, _>("fixed_main_code"),
            "fixed_main_mode": pr.get::<String, _>("fixed_main_mode"),
            "preset_files": preset_files,
            "reference_solution": pr.get::<Option<String>, _>("reference_solution"),
            "reference_lang": pr.get::<Option<String>, _>("reference_lang"),
            "source": pr.get::<String, _>("source"),
            "hints": hints,
            "test_cases": test_cases,
        }));
    }

    // Export quiz questions
    let q_rows = sqlx::query(
        r#"
        SELECT question_code, subject, chapter, difficulty, prompt_md, code_snippet,
               options_json, correct_answers_json, explanation_md, multi_select
        FROM quiz_questions ORDER BY subject, question_code
        "#,
    )
    .fetch_all(pool)
    .await?;

    let quiz_questions: Vec<Value> = q_rows
        .into_iter()
        .map(|qr| {
            let opts: Vec<String> =
                serde_json::from_str(&qr.get::<String, _>("options_json")).unwrap_or_default();
            let ans: Vec<i64> =
                serde_json::from_str(&qr.get::<String, _>("correct_answers_json"))
                    .unwrap_or_default();
            json!({
                "question_code": qr.get::<String, _>("question_code"),
                "subject": qr.get::<String, _>("subject"),
                "chapter": qr.get::<String, _>("chapter"),
                "difficulty": qr.get::<String, _>("difficulty"),
                "prompt_md": qr.get::<String, _>("prompt_md"),
                "code_snippet": qr.get::<Option<String>, _>("code_snippet"),
                "options": opts,
                "correct_answers": ans,
                "explanation_md": qr.get::<String, _>("explanation_md"),
                "multi_select": qr.get::<i64, _>("multi_select") != 0,
            })
        })
        .collect();

    Ok(json!({
        "version": "1.0",
        "exported_at": chrono::Utc::now().to_rfc3339(),
        "courses": courses,
        "sql_datasets": sql_datasets,
        "problems": problems,
        "quiz_questions": quiz_questions,
    }))
}
