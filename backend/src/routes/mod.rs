pub mod courses;
pub mod data;
pub mod health;
pub mod judge;
pub mod problems;
pub mod quiz;
pub mod sql_lab;

use axum::{
    body::Body,
    extract::{DefaultBodyLimit, State},
    http::{header, HeaderValue, Method, Request, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use tower::ServiceExt;
use tower_http::{
    cors::CorsLayer,
    services::ServeDir,
    trace::TraceLayer,
};

use crate::AppState;

async fn api_not_found() -> (StatusCode, Json<Value>) {
    (
        StatusCode::NOT_FOUND,
        Json(json!({ "error": "API endpoint not found" })),
    )
}

async fn serve_spa(State(state): State<AppState>, req: Request<Body>) -> Response {
    let path = req.uri().path().to_string();
    let method = req.method().clone();
    let dist_dir = state.config.frontend_dist.clone();

    let svc = ServeDir::new(&dist_dir);
    match svc.oneshot(req).await {
        Ok(resp) if resp.status() != StatusCode::NOT_FOUND => resp.into_response(),
        _ => {
            if path.starts_with("/assets/") || path == "/favicon.ico" {
                return (StatusCode::NOT_FOUND, "Not found").into_response();
            }
            if method != Method::GET && method != Method::HEAD {
                return (StatusCode::NOT_FOUND, "Not found").into_response();
            }
            let index_path = dist_dir.join("index.html");
            match tokio::fs::read(&index_path).await {
                Ok(bytes) => {
                    let body = if method == Method::HEAD {
                        Body::empty()
                    } else {
                        Body::from(bytes)
                    };
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
                        .header(header::CACHE_CONTROL, "no-cache")
                        .body(body)
                        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
                }
                Err(_) => {
                    (StatusCode::NOT_FOUND, "Frontend dist/index.html not found").into_response()
                }
            }
        }
    }
}

pub fn build_router(state: AppState) -> Router {
    let api = Router::new()
        .route("/health", get(health::get_health))
        .route("/stats", get(health::get_stats))
        .route("/dashboard", get(health::get_dashboard))
        // Courses & Lessons
        .route("/courses", get(courses::list_courses))
        .route("/courses/:slug", get(courses::get_course))
        .route("/lessons/:slug", get(courses::get_lesson))
        .route(
            "/lessons/:slug/progress",
            post(courses::update_lesson_progress),
        )
        // Problems & Submissions
        .route("/problems", get(problems::list_problems))
        .route("/problems/:code", get(problems::get_problem))
        .route(
            "/problems/:code/submissions",
            get(problems::list_problem_submissions),
        )
        .route("/submissions/:id", get(problems::get_submission))
        // Judge
        .route("/judge/run", post(judge::judge_run))
        .route("/judge/submit", post(judge::judge_submit))
        // SQL Lab
        .route("/sql/datasets", get(sql_lab::list_datasets))
        .route("/sql/execute", post(sql_lab::execute_sql))
        // Quiz
        .route("/quiz/subjects", get(quiz::list_quiz_subjects))
        .route("/quiz/meta", get(quiz::get_quiz_meta))
        .route("/quiz/questions", get(quiz::list_quiz_questions))
        .route("/quiz/check-single", post(quiz::check_single_quiz))
        .route("/quiz/random-exam", post(quiz::create_random_exam))
        .route(
            "/quiz/attempts/:id/submit",
            post(quiz::submit_quiz_attempt),
        )
        .route("/quiz/attempts", get(quiz::list_quiz_attempts))
        .route("/quiz/mistakes", get(quiz::list_quiz_mistakes))
        .route(
            "/quiz/mistakes/:question_id/master",
            post(quiz::master_quiz_mistake),
        )
        .route("/quiz/bookmarks/:question_id", post(quiz::toggle_quiz_bookmark))
        .route("/quiz/progress/reset", post(quiz::reset_quiz_progress))
        // Import / Export (allow large JSON seed bundles up to 64MB)
        .route("/import", post(data::post_import))
        .route("/export", get(data::get_export))
        .fallback(api_not_found)
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024));

    let cors = CorsLayer::new()
        .allow_origin([
            "http://localhost:5173".parse::<HeaderValue>().unwrap(),
            "http://127.0.0.1:5173".parse::<HeaderValue>().unwrap(),
            "http://localhost:8080".parse::<HeaderValue>().unwrap(),
            "http://127.0.0.1:8080".parse::<HeaderValue>().unwrap(),
        ])
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([header::CONTENT_TYPE, header::ACCEPT, header::AUTHORIZATION]);

    Router::new()
        .nest("/api", api)
        .fallback(serve_spa)
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
