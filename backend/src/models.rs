use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineStatus {
    pub available: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HealthResponse {
    pub status: String,
    pub sqlite: bool,
    pub mssql: EngineStatus,
    pub mariadb: EngineStatus,
    pub python_version: String,
    pub java_version: String,
    pub c_version: String,
    pub cpp_version: String,
    pub node_version: String,
    pub go_version: String,
    pub rust_version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CourseSummary {
    pub id: i64,
    pub slug: String,
    pub subject: String,
    pub title: String,
    pub description: String,
    pub order_idx: i64,
    pub module_count: i64,
    pub lesson_count: i64,
    pub completed_lessons: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LessonSummary {
    pub id: i64,
    pub slug: String,
    pub title: String,
    pub order_idx: i64,
    pub estimated_minutes: i64,
    pub lesson_type: String,
    pub problem_count: i64,
    pub quiz_count: i64,
    pub completed: bool,
    pub quiz_score: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModuleDetail {
    pub id: i64,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub order_idx: i64,
    pub lessons: Vec<LessonSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CourseDetail {
    pub id: i64,
    pub slug: String,
    pub subject: String,
    pub title: String,
    pub description: String,
    pub order_idx: i64,
    pub module_count: i64,
    pub lesson_count: i64,
    pub completed_lessons: i64,
    pub modules: Vec<ModuleDetail>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LessonDetailData {
    pub id: i64,
    pub slug: String,
    pub title: String,
    pub order_idx: i64,
    pub estimated_minutes: i64,
    pub lesson_type: String,
    pub content_md: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LessonProgressDto {
    pub completed: bool,
    pub quiz_score: Option<f64>,
    pub updated_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quiz_state: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LinkedProblemDto {
    pub code: String,
    pub title: String,
    pub subject: String,
    pub difficulty: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LessonDetailResponse {
    pub lesson: LessonDetailData,
    pub course_slug: String,
    pub course_title: String,
    pub module_title: String,
    pub prev_slug: Option<String>,
    pub next_slug: Option<String>,
    pub progress: LessonProgressDto,
    pub checkpoint_quizzes: Value,
    pub problems: Vec<LinkedProblemDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateLessonProgressRequest {
    pub completed: bool,
    pub quiz_score: Option<f64>,
    #[serde(default)]
    pub quiz_state: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProblemListItem {
    pub id: i64,
    pub code: String,
    pub subject: String,
    pub title: String,
    pub topic: String,
    pub subtopic: String,
    pub difficulty: String,
    pub status: String,
    pub last_verdict: Option<String>,
    pub test_case_count: i64,
    pub sql_type: Option<String>,
    pub input_mode: String,
    pub input_filename: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProblemListResponse {
    pub items: Vec<ProblemListItem>,
    pub total: i64,
    pub topics: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TestCaseDto {
    pub id: i64,
    pub idx: i64,
    pub input_data: String,
    pub expected_output: String,
    pub is_sample: bool,
    pub is_generated: bool,
    pub order_sensitive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SqlDatasetDto {
    pub id: i64,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub schema_json: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProblemHintDto {
    pub title: String,
    pub content: String,
}

pub fn parse_problem_hints_value(val: &Value) -> Vec<ProblemHintDto> {
    match val {
        Value::Array(items) => {
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                match item {
                    Value::String(s) => {
                        let content = s.trim();
                        if !content.is_empty() {
                            out.push(ProblemHintDto {
                                title: format!("Gợi ý {}", out.len() + 1),
                                content: content.to_string(),
                            });
                        }
                    }
                    Value::Object(map) => {
                        let content = map
                            .get("content")
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .unwrap_or("");
                        if content.is_empty() {
                            continue;
                        }
                        let title = map
                            .get("title")
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .filter(|t| !t.is_empty())
                            .map(str::to_string)
                            .unwrap_or_else(|| format!("Gợi ý {}", out.len() + 1));
                        out.push(ProblemHintDto {
                            title,
                            content: content.to_string(),
                        });
                    }
                    _ => {}
                }
            }
            out
        }
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                return Vec::new();
            }
            if let Ok(parsed @ Value::Array(_)) = serde_json::from_str::<Value>(trimmed) {
                return parse_problem_hints_value(&parsed);
            }
            vec![ProblemHintDto {
                title: "Gợi ý 1".to_string(),
                content: trimmed.to_string(),
            }]
        }
        _ => Vec::new(),
    }
}

pub fn parse_problem_hints_json(raw: &str) -> Vec<ProblemHintDto> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    match serde_json::from_str::<Value>(trimmed) {
        Ok(val) => parse_problem_hints_value(&val),
        Err(_) => Vec::new(),
    }
}

fn default_preset_encoding() -> String {
    "utf8".to_string()
}

fn default_preset_readonly() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PresetFileDto {
    pub path: String,
    #[serde(default)]
    pub content: String,
    #[serde(default = "default_preset_encoding")]
    pub encoding: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compile: Option<bool>,
    #[serde(default = "default_preset_readonly")]
    pub readonly: bool,
}

impl PresetFileDto {
    pub fn should_compile(&self) -> bool {
        self.compile
            .unwrap_or_else(|| self.path.trim().to_ascii_lowercase().ends_with(".java"))
    }
}

pub fn normalize_fixed_main_mode(raw: Option<&str>, has_code: bool) -> String {
    match raw.map(str::trim).map(str::to_lowercase).as_deref() {
        Some("append_if_missing") => "append_if_missing".to_string(),
        Some("replace") => "replace".to_string(),
        Some("none") => "none".to_string(),
        _ => {
            if has_code {
                "append_if_missing".to_string()
            } else {
                "none".to_string()
            }
        }
    }
}

pub fn parse_preset_files_value(val: &Value) -> Vec<PresetFileDto> {
    match val {
        Value::Array(items) => {
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                let Some(map) = item.as_object() else {
                    continue;
                };
                let path = map
                    .get("path")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .unwrap_or("");
                if path.is_empty() {
                    continue;
                }
                let content = map
                    .get("content")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let encoding = match map
                    .get("encoding")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .map(str::to_lowercase)
                    .as_deref()
                {
                    Some("base64") => "base64".to_string(),
                    _ => "utf8".to_string(),
                };
                let compile = map.get("compile").and_then(Value::as_bool);
                let readonly = map
                    .get("readonly")
                    .and_then(Value::as_bool)
                    .unwrap_or(true);
                out.push(PresetFileDto {
                    path: path.to_string(),
                    content,
                    encoding,
                    compile,
                    readonly,
                });
            }
            out
        }
        Value::String(s) => {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                return Vec::new();
            }
            match serde_json::from_str::<Value>(trimmed) {
                Ok(parsed @ Value::Array(_)) => parse_preset_files_value(&parsed),
                _ => Vec::new(),
            }
        }
        _ => Vec::new(),
    }
}

pub fn parse_preset_files_json(raw: &str) -> Vec<PresetFileDto> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    match serde_json::from_str::<Value>(trimmed) {
        Ok(val) => parse_preset_files_value(&val),
        Err(_) => Vec::new(),
    }
}

pub fn canonicalize_language(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "c" => "c".to_string(),
        "cpp" | "c++" | "cxx" | "cc" => "cpp".to_string(),
        "python" | "py" | "python3" => "python".to_string(),
        "java" => "java".to_string(),
        "javascript" | "js" | "node" | "nodejs" => "javascript".to_string(),
        "go" | "golang" => "go".to_string(),
        "rust" | "rs" => "rust".to_string(),
        "tsql" | "t-sql" | "mssql" | "sqlserver" => "tsql".to_string(),
        "mysql" | "mariadb" => "mysql".to_string(),
        other => other.to_string(),
    }
}

pub fn normalize_allowed_languages(langs: &[String]) -> Vec<String> {
    let mut out = Vec::with_capacity(langs.len());
    for raw in langs {
        let canon = canonicalize_language(raw);
        if !canon.is_empty() && !out.contains(&canon) {
            out.push(canon);
        }
    }
    out
}

pub fn default_allowed_languages(subject: &str, supported_dialects: &[String]) -> Vec<String> {
    match subject.trim().to_ascii_lowercase().as_str() {
        "dsa" => vec![
            "cpp".to_string(),
            "c".to_string(),
            "python".to_string(),
            "java".to_string(),
            "javascript".to_string(),
            "go".to_string(),
            "rust".to_string(),
        ],
        "python" => vec!["python".to_string()],
        "java" => vec!["java".to_string()],
        "sql" => {
            let norm = normalize_allowed_languages(supported_dialects);
            if norm.is_empty() {
                vec!["tsql".to_string(), "mysql".to_string()]
            } else {
                norm
            }
        }
        "c" => vec!["c".to_string()],
        "cpp" => vec!["cpp".to_string()],
        "javascript" => vec!["javascript".to_string()],
        "go" => vec!["go".to_string()],
        "rust" => vec!["rust".to_string()],
        _ => Vec::new(),
    }
}

pub fn parse_allowed_languages_json(
    raw: &str,
    subject: &str,
    supported_dialects: &[String],
) -> Vec<String> {
    let parsed: Vec<String> = serde_json::from_str(raw).unwrap_or_default();
    let normalized = normalize_allowed_languages(&parsed);
    if normalized.is_empty() {
        default_allowed_languages(subject, supported_dialects)
    } else {
        normalized
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProblemDetailResponse {
    pub id: i64,
    pub code: String,
    pub subject: String,
    pub title: String,
    pub topic: String,
    pub subtopic: String,
    pub difficulty: String,
    pub statement_md: String,
    pub time_limit_ms: i64,
    pub memory_limit_mb: i64,
    pub input_mode: String,
    pub input_filename: Option<String>,
    pub sql_type: Option<String>,
    pub sql_verify_sql: Option<String>,
    pub supported_dialects: Vec<String>,
    pub allowed_languages: Vec<String>,
    pub starter_code: Option<String>,
    pub fixed_main_code: Option<String>,
    pub fixed_main_mode: String,
    pub preset_files: Vec<PresetFileDto>,
    pub reference_solution: Option<String>,
    pub reference_lang: Option<String>,
    pub source: String,
    pub hints: Vec<ProblemHintDto>,
    pub status: String,
    pub last_verdict: Option<String>,
    pub prev_code: Option<String>,
    pub next_code: Option<String>,
    pub problem_index: i64,
    pub problem_total: i64,
    pub latest_submission_code: Option<String>,
    pub latest_submission_lang: Option<String>,
    pub test_cases: Vec<TestCaseDto>,
    pub test_case_count: i64,
    pub sql_dataset: Option<SqlDatasetDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JudgeRunRequest {
    pub problem_code: String,
    pub language: String,
    pub code: String,
    pub custom_input: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JudgeSubmitRequest {
    pub problem_code: String,
    pub language: String,
    pub code: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TestCaseRunResult {
    pub idx: i64,
    pub status: String,
    pub input: String,
    pub expected: String,
    pub actual: String,
    pub runtime_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_kb: Option<i64>,
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub columns: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rows: Option<Vec<Vec<Value>>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JudgeRunResponse {
    pub verdict: String,
    pub runtime_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_kb: Option<i64>,
    pub compile_error: Option<String>,
    pub results: Vec<TestCaseRunResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JudgeSubmitResponse {
    pub submission_id: i64,
    pub verdict: String,
    pub passed_count: i64,
    pub total_count: i64,
    pub runtime_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_kb: Option<i64>,
    pub compile_error: Option<String>,
    pub results: Vec<TestCaseRunResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubmissionDto {
    pub id: i64,
    pub problem_code: String,
    pub problem_title: Option<String>,
    pub language: String,
    pub code: String,
    pub verdict: String,
    pub passed_count: i64,
    pub total_count: i64,
    pub runtime_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory_kb: Option<i64>,
    pub compile_error: Option<String>,
    pub results: Vec<TestCaseRunResult>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SqlExecuteRequest {
    pub dataset_slug: String,
    pub dialect: String,
    pub sql: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SqlExecuteResponse {
    pub ok: bool,
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Value>>,
    pub row_count: usize,
    pub runtime_ms: i64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizSubjectSummary {
    pub subject: String,
    pub label: String,
    pub description: String,
    pub question_count: i64,
    pub chapter_count: i64,
    pub mistake_count: i64,
    pub attempt_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizChapterCount {
    pub name: String,
    pub count: i64,
    pub answered_count: i64,
    pub correct_count: i64,
    pub bookmarked_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizMetaResponse {
    pub total: i64,
    pub chapters: Vec<QuizChapterCount>,
    pub mistake_count: i64,
    pub answered_count: i64,
    pub correct_count: i64,
    pub bookmarked_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizQuestionDto {
    pub id: i64,
    pub question_code: String,
    pub subject: String,
    pub chapter: String,
    pub difficulty: String,
    pub prompt_md: String,
    pub code_snippet: Option<String>,
    pub options: Vec<String>,
    pub multi_select: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub correct_answers: Option<Vec<i64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub explanation_md: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wrong_count: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mastered: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bookmarked: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub study_selected: Option<Vec<i64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub study_is_correct: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct QuizBookmarkRequest {
    pub bookmarked: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizBookmarkResponse {
    pub question_id: i64,
    pub bookmarked: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizResetProgressRequest {
    pub subject: String,
    pub chapter: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizQuestionsResponse {
    pub items: Vec<QuizQuestionDto>,
    pub total: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizCheckSingleRequest {
    pub question_id: i64,
    pub selected: Vec<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizCheckSingleResponse {
    pub is_correct: bool,
    pub correct_answers: Vec<i64>,
    pub explanation_md: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizChapterAllocation {
    pub chapter: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizRandomExamRequest {
    pub subject: Option<String>,
    pub chapters: Option<Vec<String>>,
    pub chapter_counts: Option<Vec<QuizChapterAllocation>>,
    pub shuffle_questions: Option<bool>,
    pub count: Option<i64>,
    pub duration_sec: Option<i64>,
    pub mistakes_only: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizRandomExamResponse {
    pub attempt_id: i64,
    pub duration_sec: i64,
    pub questions: Vec<QuizQuestionDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizSubmitAnswerItem {
    pub question_id: i64,
    pub selected: Vec<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizSubmitAttemptRequest {
    pub answers: Vec<QuizSubmitAnswerItem>,
    pub duration_sec: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizReviewItem {
    pub question_id: i64,
    pub question_code: String,
    pub chapter: String,
    pub prompt_md: String,
    pub code_snippet: Option<String>,
    pub options: Vec<String>,
    pub multi_select: bool,
    pub selected: Vec<i64>,
    pub correct_answers: Vec<i64>,
    pub is_correct: bool,
    pub explanation_md: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizSubmitAttemptResponse {
    pub attempt_id: i64,
    pub score: f64,
    pub correct_count: i64,
    pub total_count: i64,
    pub review: Vec<QuizReviewItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QuizAttemptSummary {
    pub id: i64,
    pub subject: String,
    pub status: String,
    pub score: f64,
    pub correct_count: i64,
    pub total_count: i64,
    pub duration_sec: i64,
    pub started_at: String,
    pub submitted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportSummary {
    pub courses_upserted: usize,
    pub modules_upserted: usize,
    pub lessons_upserted: usize,
    pub sql_datasets_upserted: usize,
    pub problems_upserted: usize,
    pub test_cases_upserted: usize,
    pub quiz_questions_upserted: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StatsResponse {
    pub courses: i64,
    pub modules: i64,
    pub lessons: i64,
    pub completed_lessons: i64,
    pub sql_datasets: i64,
    pub problems_total: i64,
    pub problems_by_subject: Value,
    pub problems_solved: i64,
    pub test_cases: i64,
    pub submissions: i64,
    pub quiz_questions: i64,
    pub quiz_attempts: i64,
    pub quiz_mistakes: i64,
}

#[cfg(test)]
mod language_tests {
    use super::*;

    #[test]
    fn canonicalize_language_maps_aliases() {
        assert_eq!(canonicalize_language("C++"), "cpp");
        assert_eq!(canonicalize_language("cxx"), "cpp");
        assert_eq!(canonicalize_language("py"), "python");
        assert_eq!(canonicalize_language("python3"), "python");
        assert_eq!(canonicalize_language("JS"), "javascript");
        assert_eq!(canonicalize_language("nodejs"), "javascript");
        assert_eq!(canonicalize_language("golang"), "go");
        assert_eq!(canonicalize_language("rs"), "rust");
        assert_eq!(canonicalize_language("t-sql"), "tsql");
        assert_eq!(canonicalize_language("mssql"), "tsql");
        assert_eq!(canonicalize_language("mariadb"), "mysql");
    }

    #[test]
    fn parse_allowed_languages_falls_back_by_subject() {
        assert_eq!(
            parse_allowed_languages_json("[]", "dsa", &[]),
            vec!["cpp", "c", "python", "java", "javascript", "go", "rust"]
        );
        assert_eq!(
            parse_allowed_languages_json("[]", "python", &[]),
            vec!["python"]
        );
        assert_eq!(
            parse_allowed_languages_json("[]", "java", &[]),
            vec!["java"]
        );
        assert_eq!(
            parse_allowed_languages_json("[]", "sql", &["tsql".to_string()]),
            vec!["tsql"]
        );
        assert_eq!(
            parse_allowed_languages_json(r#"["c++","py","cpp"]"#, "dsa", &[]),
            vec!["cpp", "python"]
        );
    }
}
