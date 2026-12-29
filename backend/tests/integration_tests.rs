use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tower::ServiceExt;

use stcode_backend::{
    config::AppConfig,
    db::{ensure_seeded, has_seed_content, init_memory_pool},
    importer::{import_bundle, ImportBundle},
    judge::{
        java::judge_java,
        native::judge_native,
        python::judge_python,
        sql::{execute_mysql, execute_tsql, judge_sql},
        JudgeTestInput,
    },
    routes::build_router,
    AppState,
};

async fn test_app() -> (axum::Router, AppState) {
    let config = AppConfig::from_env();
    std::fs::create_dir_all(&config.sandbox_root).expect("create sandbox_root");
    let pool = init_memory_pool().await.expect("init memory sqlite");
    let state = AppState { pool, config };
    let router = build_router(state.clone());
    (router, state)
}

async fn send_json(
    app: &axum::Router,
    method: &str,
    uri: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let req_builder = Request::builder().method(method).uri(uri);
    let req = match body {
        Some(v) => req_builder
            .header("content-type", "application/json")
            .body(Body::from(v.to_string()))
            .unwrap(),
        None => req_builder.body(Body::empty()).unwrap(),
    };
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = resp.into_body().collect().await.unwrap().to_bytes();
    let val = serde_json::from_slice(&bytes).unwrap_or_else(|_| json!({ "raw": String::from_utf8_lossy(&bytes).to_string() }));
    (status, val)
}

#[tokio::test]
async fn test_python_judge_ac_wa_tle_and_file_input() {
    let config = AppConfig::from_env();
    std::fs::create_dir_all(&config.sandbox_root).unwrap();

    let tests = vec![
        JudgeTestInput {
            idx: 1,
            input_data: "3 4\n".into(),
            expected_output: "7\n".into(),
            order_sensitive: true,
        },
        JudgeTestInput {
            idx: 2,
            input_data: "100 250\n".into(),
            expected_output: "350".into(),
            order_sensitive: true,
        },
    ];

    // 1. AC (also tests CRLF / trailing whitespace normalization)
    let ac = judge_python(
        &config.sandbox_root,
        "a, b = map(int, input().split())\nprint(f'{a + b}   ')\n",
        "stdin",
        None,
        2000,
        128,
        &tests,
        true,
    )
    .await
    .unwrap();
    assert_eq!(ac.verdict, "AC", "Python AC failed: {:?}", ac);
    assert_eq!(ac.results.len(), 2);

    // 2. WA
    let wa = judge_python(
        &config.sandbox_root,
        "a, b = map(int, input().split())\nprint(a - b)\n",
        "stdin",
        None,
        2000,
        128,
        &tests,
        true,
    )
    .await
    .unwrap();
    assert_eq!(wa.verdict, "WA", "Expected WA: {:?}", wa);

    // 3. TLE
    let tle = judge_python(
        &config.sandbox_root,
        "while True:\n    pass\n",
        "stdin",
        None,
        500,
        128,
        &tests[..1],
        true,
    )
    .await
    .unwrap();
    assert_eq!(tle.verdict, "TLE", "Expected TLE: {:?}", tle);

    // 4. File input mode (DATA.in)
    let file_tests = vec![JudgeTestInput {
        idx: 1,
        input_data: "10 20 30\n".into(),
        expected_output: "60".into(),
        order_sensitive: true,
    }];
    let file_ac = judge_python(
        &config.sandbox_root,
        "with open('DATA.in', 'r', encoding='utf-8') as f:\n    nums = list(map(int, f.read().split()))\nprint(sum(nums))\n",
        "file",
        Some("DATA.in"),
        2000,
        128,
        &file_tests,
        true,
    )
    .await
    .unwrap();
    assert_eq!(file_ac.verdict, "AC", "Python DATA.in failed: {:?}", file_ac);
}

#[tokio::test]
async fn test_java_judge_multiclass_and_data_in_and_ce() {
    let config = AppConfig::from_env();
    std::fs::create_dir_all(&config.sandbox_root).unwrap();

    // 1. Multi-class single-file CodePTIT OOP submission with stdin
    let multiclass_code = r#"
import java.util.*;

class Student {
    String name;
    int score;
    Student(String name, int score) {
        this.name = name;
        this.score = score;
    }
    @Override
    public String toString() {
        return name + ":" + score;
    }
}

public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int n = Integer.parseInt(sc.nextLine().trim());
        List<Student> list = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            String name = sc.nextLine().trim();
            int score = Integer.parseInt(sc.nextLine().trim());
            list.add(new Student(name, score));
        }
        list.sort((a, b) -> Integer.compare(b.score, a.score));
        for (Student s : list) {
            System.out.println(s);
        }
    }
}
"#;
    let stdin_tests = vec![JudgeTestInput {
        idx: 1,
        input_data: "2\nAn\n85\nBinh\n95\n".into(),
        expected_output: "Binh:95\nAn:85".into(),
        order_sensitive: true,
    }];

    let res = judge_java(
        &config.sandbox_root,
        multiclass_code,
        "stdin",
        None,
        5000,
        128,
        &stdin_tests,
        true,
    )
    .await
    .unwrap();
    assert_eq!(res.verdict, "AC", "Java multi-class failed: {:?}", res);

    // 2. Java DATA.in file input + package declaration
    let file_code = r#"
package ptit.demo;
import java.io.*;
import java.util.*;

public class J07001 {
    public static void main(String[] args) throws Exception {
        Scanner sc = new Scanner(new File("DATA.in"));
        long sum = 0;
        while (sc.hasNextLong()) {
            sum += sc.nextLong();
        }
        System.out.println(sum);
    }
}
"#;
    let file_tests = vec![JudgeTestInput {
        idx: 1,
        input_data: "100 200 300\n400\n".into(),
        expected_output: "1000".into(),
        order_sensitive: true,
    }];
    let file_res = judge_java(
        &config.sandbox_root,
        file_code,
        "file",
        Some("DATA.in"),
        5000,
        128,
        &file_tests,
        true,
    )
    .await
    .unwrap();
    assert_eq!(file_res.verdict, "AC", "Java DATA.in failed: {:?}", file_res);

    // 3. Java Compile Error
    let ce_res = judge_java(
        &config.sandbox_root,
        "public class Broken { public static void main(String[] args) { int x = ; } }",
        "stdin",
        None,
        5000,
        128,
        &stdin_tests,
        true,
    )
    .await
    .unwrap();
    assert_eq!(ce_res.verdict, "CE", "Expected CE: {:?}", ce_res);
    assert!(ce_res.compile_error.as_deref().unwrap_or("").contains("error"));
}

#[tokio::test]
async fn test_tsql_judge_select_and_update() {
    let config = AppConfig::from_env();
    std::fs::create_dir_all(&config.sandbox_root).unwrap();

    let setup_sql = r#"
CREATE TABLE BOOK (
    BookID INT PRIMARY KEY,
    Title NVARCHAR(100) NOT NULL,
    Price DECIMAL(10, 2) NOT NULL
);
INSERT INTO BOOK (BookID, Title, Price) VALUES
(1, N'Cơ sở dữ liệu', 100.00),
(2, N'Lập trình Java', 150.00),
(3, N'Python nâng cao', 200.00);
"#;

    // 1. SELECT AC
    let select_tests = vec![JudgeTestInput {
        idx: 1,
        input_data: String::new(),
        expected_output: json!({
            "columns": ["bookid", "title", "price"],
            "rows": [
                ["2", "Lập trình Java", "150"],
                ["3", "Python nâng cao", "200"]
            ]
        })
        .to_string(),
        order_sensitive: true,
    }];

    let res = judge_sql(
        &config,
        "tsql",
        setup_sql,
        "SELECT BookID, Title, Price FROM BOOK WHERE Price >= 150 ORDER BY BookID ASC;",
        None,
        10_000,
        &select_tests,
        true,
    )
    .await
    .unwrap();
    assert_eq!(res.verdict, "AC", "T-SQL SELECT failed: {:?}", res);

    // 2. UPDATE + verify SQL AC
    let update_tests = vec![JudgeTestInput {
        idx: 1,
        input_data: String::new(),
        expected_output: json!({
            "columns": ["BookID", "Price"],
            "rows": [
                ["1", "110"],
                ["2", "150"],
                ["3", "200"]
            ]
        })
        .to_string(),
        order_sensitive: true,
    }];
    let upd = judge_sql(
        &config,
        "tsql",
        setup_sql,
        "UPDATE BOOK SET Price = Price + 10 WHERE BookID = 1;",
        Some("SELECT BookID, Price FROM BOOK ORDER BY BookID;"),
        10_000,
        &update_tests,
        true,
    )
    .await
    .unwrap();
    assert_eq!(upd.verdict, "AC", "T-SQL UPDATE failed: {:?}", upd);

    // 3. Free-form execute_tsql confirms isolation (price for BookID=1 is still 100.00)
    let free = execute_tsql(
        &config,
        setup_sql,
        "",
        "SELECT Price FROM BOOK WHERE BookID = 1;",
        None,
        10_000,
    )
    .await;
    assert!(free.ok, "T-SQL free execute failed: {:?}", free);
    assert_eq!(free.row_count, 1);
    assert_eq!(free.rows[0][0].as_str(), Some("100.00"));
}

#[tokio::test]
async fn test_mysql_judge_select_and_update() {
    let config = AppConfig::from_env();
    std::fs::create_dir_all(&config.sandbox_root).unwrap();

    let setup_sql = r#"
CREATE TABLE BOOK (
    BookID INT PRIMARY KEY,
    Title VARCHAR(100) NOT NULL,
    Price DECIMAL(10, 2) NOT NULL,
    Note VARCHAR(100) NULL
);
INSERT INTO BOOK (BookID, Title, Price, Note) VALUES
(1, 'Cơ sở dữ liệu', 100.00, NULL),
(2, 'Lập trình Java', 150.00, 'Hot'),
(3, 'Python nâng cao', 200.00, 'New');
"#;

    // 1. SELECT AC (including UTF-8 + NULL)
    let select_tests = vec![JudgeTestInput {
        idx: 1,
        input_data: String::new(),
        expected_output: json!({
            "columns": ["BookID", "Title", "Note"],
            "rows": [
                ["1", "Cơ sở dữ liệu", null],
                ["2", "Lập trình Java", "Hot"]
            ]
        })
        .to_string(),
        order_sensitive: true,
    }];

    let res = judge_sql(
        &config,
        "mysql",
        setup_sql,
        "SELECT BookID, Title, Note FROM BOOK WHERE BookID <= 2 ORDER BY BookID ASC;",
        None,
        10_000,
        &select_tests,
        true,
    )
    .await
    .unwrap();
    assert_eq!(res.verdict, "AC", "MySQL SELECT failed: {:?}", res);

    // 2. UPDATE + verify SQL AC
    let update_tests = vec![JudgeTestInput {
        idx: 1,
        input_data: String::new(),
        expected_output: json!({
            "columns": ["BookID", "Price"],
            "rows": [
                ["1", "125"],
                ["2", "150"],
                ["3", "200"]
            ]
        })
        .to_string(),
        order_sensitive: true,
    }];
    let upd = judge_sql(
        &config,
        "mysql",
        setup_sql,
        "UPDATE BOOK SET Price = Price + 25 WHERE BookID = 1;",
        Some("SELECT BookID, Price FROM BOOK ORDER BY BookID;"),
        10_000,
        &update_tests,
        true,
    )
    .await
    .unwrap();
    assert_eq!(upd.verdict, "AC", "MySQL UPDATE failed: {:?}", upd);

    // 3. Free-form execute_mysql confirms isolation
    let free = execute_mysql(
        &config,
        setup_sql,
        "",
        "SELECT Price FROM BOOK WHERE BookID = 1;",
        None,
        10_000,
    )
    .await;
    assert!(free.ok, "MySQL free execute failed: {:?}", free);
    assert_eq!(free.row_count, 1);
    assert_eq!(free.rows[0][0].as_str(), Some("100.00"));
}

#[tokio::test]
async fn test_quiz_and_import_export_and_full_api() {
    let (app, state) = test_app().await;

    let seed_bundle = json!({
        "version": "1.0",
        "sql_datasets": [
            {
                "slug": "mini_lib",
                "name": "Mini Library",
                "description": "Test dataset",
                "schema_json": { "tables": [{ "name": "BOOK", "columns": [{ "name": "id", "type": "INT", "pk": true }] }] },
                "tsql_setup_sql": "CREATE TABLE BOOK (id INT PRIMARY KEY, title NVARCHAR(50)); INSERT INTO BOOK VALUES (1, N'A'), (2, N'B');",
                "mysql_setup_sql": "CREATE TABLE BOOK (id INT PRIMARY KEY, title VARCHAR(50)); INSERT INTO BOOK VALUES (1, 'A'), (2, 'B');"
            }
        ],
        "problems": [
            {
                "code": "PY_TEST_01",
                "subject": "python",
                "title": "Sum A+B",
                "topic": "Basic",
                "difficulty": "easy",
                "statement_md": "Compute A+B",
                "time_limit_ms": 5000,
                "input_mode": "stdin",
                "reference_solution": "a,b=map(int,input().split());print(a+b)",
                "reference_lang": "python",
                "test_cases": [
                    { "idx": 1, "input_data": "2 3", "expected_output": "5", "is_sample": true },
                    { "idx": 2, "input_data": "10 20", "expected_output": "30", "is_sample": false }
                ]
            }
        ],
        "courses": [
            {
                "slug": "python-course",
                "subject": "python",
                "title": "Python cơ bản",
                "description": "Khóa học Python",
                "modules": [
                    {
                        "title": "Chương 1",
                        "lessons": [
                            {
                                "slug": "py-l1",
                                "title": "Bài 1",
                                "estimated_minutes": 10,
                                "content_md": "# Xin chào",
                                "problem_codes": ["PY_TEST_01"],
                                "checkpoint_quizzes": [{ "prompt_md": "1+1=?", "options": ["1","2"], "correct_answers": [1], "explanation_md": "2" }]
                            },
                            {
                                "slug": "py-l2",
                                "title": "Bài 2",
                                "estimated_minutes": 12,
                                "content_md": "# Tiếp theo"
                            }
                        ]
                    }
                ]
            }
        ],
        "quiz_questions": [
            {
                "question_code": "SQL-Q-001",
                "subject": "sql",
                "chapter": "Chương 1",
                "difficulty": "easy",
                "prompt_md": "Khóa chính có thể NULL không?",
                "options": ["Có", "Không"],
                "correct_answers": [1],
                "explanation_md": "Primary Key luôn NOT NULL và UNIQUE."
            },
            {
                "question_code": "SQL-Q-002",
                "subject": "sql",
                "chapter": "Chương 2",
                "difficulty": "medium",
                "prompt_md": "Mệnh đề lọc nhóm sau GROUP BY là?",
                "options": ["WHERE", "HAVING", "ORDER BY", "DISTINCT"],
                "correct_answers": [1],
                "explanation_md": "HAVING dùng để lọc điều kiện trên nhóm."
            }
        ]
    });

    // 1. POST /api/import (twice to prove idempotency)
    let (st1, res1) = send_json(&app, "POST", "/api/import", Some(seed_bundle.clone())).await;
    assert_eq!(st1, StatusCode::OK, "import1 failed: {:?}", res1);
    assert_eq!(res1["courses_upserted"], 1);
    assert_eq!(res1["problems_upserted"], 1);
    assert_eq!(res1["quiz_questions_upserted"], 2);

    let (st2, _) = send_json(&app, "POST", "/api/import", Some(seed_bundle)).await;
    assert_eq!(st2, StatusCode::OK);

    let (_, stats) = send_json(&app, "GET", "/api/stats", None).await;
    assert_eq!(stats["courses"], 1);
    assert_eq!(stats["problems_total"], 1);
    assert_eq!(stats["quiz_questions"], 2);

    // 2. Export & re-import round-trip
    let (exp_st, exported) = send_json(&app, "GET", "/api/export", None).await;
    assert_eq!(exp_st, StatusCode::OK);
    let parsed_export: ImportBundle = serde_json::from_value(exported).unwrap();
    assert_eq!(parsed_export.courses.len(), 1);
    assert_eq!(parsed_export.problems.len(), 1);
    assert_eq!(parsed_export.quiz_questions.len(), 2);
    let _ = import_bundle(&state.pool, parsed_export).await.unwrap();

    // 3. Course & Lesson & Progress endpoints
    let (st, lesson) = send_json(&app, "GET", "/api/lessons/py-l1", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(lesson["next_slug"], "py-l2");
    assert_eq!(lesson["problems"][0]["code"], "PY_TEST_01");

    let (st, prog) = send_json(
        &app,
        "POST",
        "/api/lessons/py-l1/progress",
        Some(json!({ "completed": true, "quiz_score": 100.0 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(prog["completed"], true);

    // 4. Judge Submit + Submissions History
    let (st, sub) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "PY_TEST_01",
            "language": "python",
            "code": "a, b = map(int, input().split())\nprint(a + b)"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "submit failed: {:?}", sub);
    assert_eq!(sub["verdict"], "AC");
    assert_eq!(sub["passed_count"], 2);
    assert_eq!(sub["total_count"], 2);

    let (st, subs) = send_json(&app, "GET", "/api/problems/PY_TEST_01/submissions", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(subs.as_array().unwrap().len(), 1);

    // 5. Quiz flow: meta -> check-single (wrong -> mistake) -> random exam -> submit -> master mistake
    let (st, meta) = send_json(&app, "GET", "/api/quiz/meta?subject=sql", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(meta["total"], 2);

    let (st, qs) = send_json(&app, "GET", "/api/quiz/questions?subject=sql", None).await;
    assert_eq!(st, StatusCode::OK);
    let q1_id = qs["items"][0]["id"].as_i64().unwrap();

    // Answer wrong -> creates mistake
    let (st, chk) = send_json(
        &app,
        "POST",
        "/api/quiz/check-single",
        Some(json!({ "question_id": q1_id, "selected": [0] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(chk["is_correct"], false);

    let (st, mistakes) = send_json(&app, "GET", "/api/quiz/mistakes?subject=sql", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(mistakes.as_array().unwrap().len(), 1);

    // Random exam + submit
    let (st, exam) = send_json(
        &app,
        "POST",
        "/api/quiz/random-exam",
        Some(json!({ "subject": "sql", "count": 2, "duration_sec": 600 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let attempt_id = exam["attempt_id"].as_i64().unwrap();
    let exam_qs = exam["questions"].as_array().unwrap();
    assert_eq!(exam_qs.len(), 2);

    let answers: Vec<Value> = exam_qs
        .iter()
        .map(|q| json!({ "question_id": q["id"], "selected": [1] }))
        .collect();

    let (st, submit_res) = send_json(
        &app,
        "POST",
        &format!("/api/quiz/attempts/{}/submit", attempt_id),
        Some(json!({ "answers": answers, "duration_sec": 120 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(submit_res["correct_count"], 2);
    assert_eq!(submit_res["score"], 10.0);

    // Master mistake
    let (st, _) = send_json(
        &app,
        "POST",
        &format!("/api/quiz/mistakes/{}/master", q1_id),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (_, mistakes_after) = send_json(&app, "GET", "/api/quiz/mistakes?subject=sql", None).await;
    assert_eq!(mistakes_after.as_array().unwrap().len(), 0);

    // 6. Health & Dashboard
    let (st, health) = send_json(&app, "GET", "/api/health", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(health["sqlite"], true);
    assert_eq!(health["mssql"]["available"], true, "health: {:?}", health);
    assert_eq!(health["mariadb"]["available"], true, "health: {:?}", health);

    let (st, dash) = send_json(&app, "GET", "/api/dashboard", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(dash["problem_stats"]["solved"], 1);
    assert_eq!(dash["quiz_stats"]["attempts_count"], 1);
}

#[tokio::test]
async fn test_spa_fallback_returns_200_and_api_404_intact() {
    let mut config = AppConfig::from_env();
    std::fs::create_dir_all(&config.sandbox_root).unwrap();
    let temp_dist = stcode_backend::judge::TempSandboxDir::create(&config.sandbox_root).unwrap();
    std::fs::create_dir_all(temp_dist.path.join("assets")).unwrap();
    std::fs::write(
        temp_dist.path.join("index.html"),
        "<!doctype html><html><body><div id=\"root\"></div></body></html>",
    )
    .unwrap();
    std::fs::write(
        temp_dist.path.join("assets").join("app.js"),
        "console.log('ok');",
    )
    .unwrap();
    config.frontend_dist = temp_dist.path.clone();

    let pool = init_memory_pool().await.unwrap();
    let app = build_router(AppState { pool, config });

    for route in [
        "/",
        "/courses",
        "/courses/python-codeptit",
        "/lessons/py-01-intro",
        "/practice",
        "/practice/PY01002",
        "/sql-lab",
        "/quiz",
        "/data",
    ] {
        let req = Request::builder()
            .method("GET")
            .uri(route)
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(
            resp.status(),
            StatusCode::OK,
            "Expected 200 OK for SPA route {}",
            route
        );
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let html = String::from_utf8_lossy(&bytes);
        assert!(
            html.contains("<div id=\"root\">"),
            "Expected index.html body for {}",
            route
        );
    }

    // Existing static asset -> 200 OK
    let req = Request::builder()
        .method("GET")
        .uri("/assets/app.js")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    // Missing static asset -> 404 Not Found
    let req = Request::builder()
        .method("GET")
        .uri("/assets/missing.js")
        .body(Body::empty())
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);

    // Missing /api/* route -> 404 JSON
    let (st, api_404) = send_json(&app, "GET", "/api/nonexistent", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    assert_eq!(api_404["error"], "API endpoint not found");
}

#[tokio::test]
async fn test_quiz_subjects_and_attempts_filter() {
    let (app, _state) = test_app().await;

    // 1. Empty DB returns empty subject list
    let (st, empty_subjs) = send_json(&app, "GET", "/api/quiz/subjects", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(empty_subjs.as_array().unwrap().len(), 0);

    // 2. Seed known + custom subjects in unsorted order
    let bundle = json!({
        "version": "1.0",
        "quiz_questions": [
            {
                "question_code": "RUST-Q-1",
                "subject": "rust",
                "chapter": "Ownership",
                "difficulty": "medium",
                "prompt_md": "What is move semantics?",
                "options": ["Copy", "Transfer ownership", "GC", "Leak"],
                "correct_answers": [1],
                "explanation_md": "Move transfers ownership."
            },
            {
                "question_code": "DSA-Q-1",
                "subject": "dsa",
                "chapter": "Trees",
                "difficulty": "medium",
                "prompt_md": "BST search average?",
                "options": ["O(1)", "O(log n)", "O(n)", "O(n log n)"],
                "correct_answers": [1],
                "explanation_md": "O(log n)."
            },
            {
                "question_code": "CPP-Q-1",
                "subject": "  CPP ",
                "chapter": "Pointers",
                "difficulty": "easy",
                "prompt_md": "Null pointer literal in C++11?",
                "options": ["nullptr", "NULL only", "0x1", "nil"],
                "correct_answers": [0],
                "explanation_md": "nullptr."
            },
            {
                "question_code": "JAVA-Q-1",
                "subject": "java",
                "chapter": "Chương 1: OOP",
                "difficulty": "easy",
                "prompt_md": "Keyword for inheritance?",
                "options": ["implements", "extends", "inherits", "super"],
                "correct_answers": [1],
                "explanation_md": "extends."
            },
            {
                "question_code": "PY-Q-1",
                "subject": "python",
                "chapter": "Chương 1: I/O",
                "difficulty": "easy",
                "prompt_md": "Return type of input()?",
                "options": ["int", "str", "bytes", "list"],
                "correct_answers": [1],
                "explanation_md": "str."
            },
            {
                "question_code": "PY-Q-2",
                "subject": "python",
                "chapter": "Chương 2: Types",
                "difficulty": "medium",
                "prompt_md": "Immutable sequence?",
                "options": ["list", "tuple", "dict", "set"],
                "correct_answers": [1],
                "explanation_md": "tuple."
            },
            {
                "question_code": "SQL-Q-1",
                "subject": "sql",
                "chapter": "Chương 1: CSDL",
                "difficulty": "easy",
                "prompt_md": "PK constraint?",
                "options": ["Nullable", "Unique + Not Null", "Only index", "FK"],
                "correct_answers": [1],
                "explanation_md": "Unique and Not Null."
            }
        ]
    });

    let (st, imp) = send_json(&app, "POST", "/api/import", Some(bundle)).await;
    assert_eq!(st, StatusCode::OK, "import failed: {:?}", imp);
    assert_eq!(imp["quiz_questions_upserted"], 7);

    // 3. Create mistakes: 1 unmastered on python, 1 mastered on java
    let (_, py_qs) = send_json(&app, "GET", "/api/quiz/questions?subject=python", None).await;
    let py_q1_id = py_qs["items"][0]["id"].as_i64().unwrap();
    let (st, chk_py) = send_json(
        &app,
        "POST",
        "/api/quiz/check-single",
        Some(json!({ "question_id": py_q1_id, "selected": [0] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(chk_py["is_correct"], false);

    let (_, java_qs) = send_json(&app, "GET", "/api/quiz/questions?subject=java", None).await;
    let java_q1_id = java_qs["items"][0]["id"].as_i64().unwrap();
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/quiz/check-single",
        Some(json!({ "question_id": java_q1_id, "selected": [0] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        "POST",
        &format!("/api/quiz/mistakes/{}/master", java_q1_id),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 4. Create attempts: submitted python, submitted sql, in_progress java
    let (st, py_exam) = send_json(
        &app,
        "POST",
        "/api/quiz/random-exam",
        Some(json!({ "subject": "python", "count": 2, "duration_sec": 300 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let py_attempt_id = py_exam["attempt_id"].as_i64().unwrap();
    let py_ans: Vec<Value> = py_exam["questions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|q| json!({ "question_id": q["id"], "selected": [1] }))
        .collect();
    let (st, _) = send_json(
        &app,
        "POST",
        &format!("/api/quiz/attempts/{}/submit", py_attempt_id),
        Some(json!({ "answers": py_ans, "duration_sec": 60 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, sql_exam) = send_json(
        &app,
        "POST",
        "/api/quiz/random-exam",
        Some(json!({ "subject": "sql", "count": 1, "duration_sec": 300 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let sql_attempt_id = sql_exam["attempt_id"].as_i64().unwrap();
    let sql_qid = sql_exam["questions"][0]["id"].as_i64().unwrap();
    let (st, _) = send_json(
        &app,
        "POST",
        &format!("/api/quiz/attempts/{}/submit", sql_attempt_id),
        Some(json!({ "answers": [{ "question_id": sql_qid, "selected": [1] }], "duration_sec": 30 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Leave java attempt in_progress (must NOT be counted in submitted attempt_count)
    let (st, _java_exam) = send_json(
        &app,
        "POST",
        "/api/quiz/random-exam",
        Some(json!({ "subject": "java", "count": 1, "duration_sec": 300 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 5. Verify GET /api/quiz/subjects sorting, labels, counts
    let (st, subjs_val) = send_json(&app, "GET", "/api/quiz/subjects", None).await;
    assert_eq!(st, StatusCode::OK);
    let subjs = subjs_val.as_array().unwrap();
    let order: Vec<&str> = subjs.iter().map(|s| s["subject"].as_str().unwrap()).collect();
    assert_eq!(order, vec!["sql", "python", "java", "dsa", "cpp", "rust"]);

    assert_eq!(subjs[0]["label"], "Cơ sở dữ liệu & SQL");
    assert_eq!(subjs[0]["question_count"], 1);
    assert_eq!(subjs[0]["chapter_count"], 1);
    assert_eq!(subjs[0]["mistake_count"], 0);
    assert_eq!(subjs[0]["attempt_count"], 1);

    assert_eq!(subjs[1]["label"], "Lập trình Python");
    assert_eq!(subjs[1]["question_count"], 2);
    assert_eq!(subjs[1]["chapter_count"], 2);
    assert_eq!(subjs[1]["mistake_count"], 1);
    assert_eq!(subjs[1]["attempt_count"], 1);

    assert_eq!(subjs[2]["label"], "Lập trình Java & OOP");
    assert_eq!(subjs[2]["question_count"], 1);
    assert_eq!(subjs[2]["chapter_count"], 1);
    assert_eq!(subjs[2]["mistake_count"], 0); // mastered=1 excluded
    assert_eq!(subjs[2]["attempt_count"], 0); // in_progress excluded

    assert_eq!(subjs[3]["label"], "Cấu trúc dữ liệu & Giải thuật");
    assert_eq!(subjs[3]["question_count"], 1);
    assert_eq!(subjs[3]["chapter_count"], 1);
    assert_eq!(subjs[4]["label"], "CPP");
    assert_eq!(subjs[5]["label"], "Rust");
    for idx in 3..=5 {
        assert!(!subjs[idx]["description"].as_str().unwrap().is_empty());
    }

    // 6. Verify GET /api/quiz/attempts optional ?subject= filtering
    let (st, all_att) = send_json(&app, "GET", "/api/quiz/attempts", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(all_att.as_array().unwrap().len(), 3);

    let (st, all_param_att) = send_json(&app, "GET", "/api/quiz/attempts?subject=all", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(all_param_att.as_array().unwrap().len(), 3);

    let (st, py_att) = send_json(&app, "GET", "/api/quiz/attempts?subject=PYTHON", None).await;
    assert_eq!(st, StatusCode::OK);
    let py_arr = py_att.as_array().unwrap();
    assert_eq!(py_arr.len(), 1);
    assert_eq!(py_arr[0]["subject"], "python");
    assert_eq!(py_arr[0]["status"], "submitted");

    let (st, java_att) = send_json(&app, "GET", "/api/quiz/attempts?subject=java", None).await;
    assert_eq!(st, StatusCode::OK);
    let java_arr = java_att.as_array().unwrap();
    assert_eq!(java_arr.len(), 1);
    assert_eq!(java_arr[0]["subject"], "java");
    assert_eq!(java_arr[0]["status"], "in_progress");

    let (st, none_att) = send_json(&app, "GET", "/api/quiz/attempts?subject=cpp", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(none_att.as_array().unwrap().len(), 0);
}

#[tokio::test]
async fn test_problem_hints_import_get_preserve_and_export() {
    let (app, _state) = test_app().await;

    let initial_bundle = json!({
        "version": "1.0",
        "problems": [
            {
                "code": "PY_HINTS_OBJ",
                "subject": "python",
                "title": "Two Sum",
                "topic": "Mảng",
                "difficulty": "easy",
                "statement_md": "Tìm hai số có tổng bằng target.",
                "hints": [
                    { "title": "Thuật toán & Ý tưởng", "content": "Duyệt mảng một lần và kiểm tra phần bù `target - x`." },
                    { "title": "Thư viện & Cấu trúc dữ liệu", "content": "Dùng `dict` ánh xạ giá trị -> chỉ số để tra cứu $O(1)$." },
                    { "title": "Độ phức tạp & Trường hợp biên", "content": "Thời gian $O(n)$, bộ nhớ $O(n)$; chú ý phần tử trùng giá trị." }
                ]
            },
            {
                "code": "PY_HINTS_STR",
                "subject": "python",
                "title": "String Hints",
                "topic": "Chuỗi",
                "difficulty": "easy",
                "statement_md": "Đảo ngược chuỗi.",
                "hints": ["Dùng slicing `s[::-1]`.", "Bỏ khoảng trắng thừa bằng `.strip()`."]
            },
            {
                "code": "CHELLO",
                "subject": "python",
                "title": "Hello World",
                "topic": "Cơ bản",
                "difficulty": "easy",
                "statement_md": "In ra Hello PTIT.",
                "hints": []
            },
            {
                "code": "PY_HINTS_OMITTED",
                "subject": "python",
                "title": "No Hints Field",
                "topic": "Cơ bản",
                "difficulty": "easy",
                "statement_md": "Tính bình phương."
            }
        ]
    });

    // 1. Import initial bundle
    let (st, imp) = send_json(&app, "POST", "/api/import", Some(initial_bundle)).await;
    assert_eq!(st, StatusCode::OK, "hints import failed: {:?}", imp);
    assert_eq!(imp["problems_upserted"], 4);

    // 2. Verify GET /api/problems/:code returns normalized hints
    let (st, obj_prob) = send_json(&app, "GET", "/api/problems/PY_HINTS_OBJ", None).await;
    assert_eq!(st, StatusCode::OK);
    let obj_hints = obj_prob["hints"].as_array().unwrap();
    assert_eq!(obj_hints.len(), 3);
    assert_eq!(obj_hints[0]["title"], "Thuật toán & Ý tưởng");
    assert_eq!(
        obj_hints[0]["content"],
        "Duyệt mảng một lần và kiểm tra phần bù `target - x`."
    );
    assert_eq!(obj_hints[1]["title"], "Thư viện & Cấu trúc dữ liệu");
    assert_eq!(obj_hints[2]["title"], "Độ phức tạp & Trường hợp biên");

    let (st, str_prob) = send_json(&app, "GET", "/api/problems/PY_HINTS_STR", None).await;
    assert_eq!(st, StatusCode::OK);
    let str_hints = str_prob["hints"].as_array().unwrap();
    assert_eq!(str_hints.len(), 2);
    assert_eq!(str_hints[0]["title"], "Gợi ý 1");
    assert_eq!(str_hints[0]["content"], "Dùng slicing `s[::-1]`.");
    assert_eq!(str_hints[1]["title"], "Gợi ý 2");
    assert_eq!(str_hints[1]["content"], "Bỏ khoảng trắng thừa bằng `.strip()`.");

    let (st, empty_prob) = send_json(&app, "GET", "/api/problems/CHELLO", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(empty_prob["hints"].as_array().unwrap().len(), 0);

    let (st, omitted_prob) = send_json(&app, "GET", "/api/problems/PY_HINTS_OMITTED", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(omitted_prob["hints"].as_array().unwrap().len(), 0);

    // 3. Partial re-import without `hints` preserves existing hints; explicit `hints: []` clears them
    let partial_reimport = json!({
        "version": "1.0",
        "problems": [
            {
                "code": "PY_HINTS_OBJ",
                "subject": "python",
                "title": "Two Sum Updated",
                "topic": "Mảng",
                "difficulty": "easy",
                "statement_md": "Tìm hai số có tổng bằng target."
            },
            {
                "code": "PY_HINTS_STR",
                "subject": "python",
                "title": "String Hints Cleared",
                "topic": "Chuỗi",
                "difficulty": "easy",
                "statement_md": "Đảo ngược chuỗi.",
                "hints": []
            }
        ]
    });
    let (st, reimp) = send_json(&app, "POST", "/api/import", Some(partial_reimport)).await;
    assert_eq!(st, StatusCode::OK, "partial re-import failed: {:?}", reimp);

    let (st, preserved) = send_json(&app, "GET", "/api/problems/PY_HINTS_OBJ", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(preserved["title"], "Two Sum Updated");
    assert_eq!(preserved["hints"].as_array().unwrap().len(), 3);
    assert_eq!(preserved["hints"][0]["title"], "Thuật toán & Ý tưởng");

    let (st, cleared) = send_json(&app, "GET", "/api/problems/PY_HINTS_STR", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cleared["title"], "String Hints Cleared");
    assert_eq!(cleared["hints"].as_array().unwrap().len(), 0);

    // 4. Verify export includes hints and round-trips cleanly into a fresh DB
    let (st, exported) = send_json(&app, "GET", "/api/export", None).await;
    assert_eq!(st, StatusCode::OK);
    let exported_problems = exported["problems"].as_array().unwrap();
    let exported_obj = exported_problems
        .iter()
        .find(|p| p["code"] == "PY_HINTS_OBJ")
        .expect("PY_HINTS_OBJ in export");
    assert_eq!(exported_obj["hints"].as_array().unwrap().len(), 3);
    assert_eq!(exported_obj["hints"][2]["title"], "Độ phức tạp & Trường hợp biên");

    let (fresh_app, fresh_state) = test_app().await;
    let parsed_export: ImportBundle = serde_json::from_value(exported).unwrap();
    let _ = import_bundle(&fresh_state.pool, parsed_export).await.unwrap();
    let (st, roundtrip) = send_json(&fresh_app, "GET", "/api/problems/PY_HINTS_OBJ", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(roundtrip["hints"].as_array().unwrap().len(), 3);
    assert_eq!(
        roundtrip["hints"][1]["content"],
        "Dùng `dict` ánh xạ giá trị -> chỉ số để tra cứu $O(1)$."
    );
}

#[tokio::test]
async fn test_auto_seed_new_db_and_skip_hidden_dirs() {
    let config = AppConfig::from_env();
    std::fs::create_dir_all(&config.sandbox_root).unwrap();
    let temp_seed = stcode_backend::judge::TempSandboxDir::create(&config.sandbox_root).unwrap();

    // Hidden cache folder (e.g. .cache_ptit) must be skipped even if it holds non-bundle JSON
    let hidden_dir = temp_seed.path.join(".cache_ptit");
    std::fs::create_dir_all(&hidden_dir).unwrap();
    std::fs::write(hidden_dir.join("gh_tree.json"), r#"["not","a","bundle"]"#).unwrap();

    let valid_bundle = json!({
        "version": "1.0",
        "problems": [
            {
                "code": "AUTO_SEED_01",
                "subject": "python",
                "title": "Auto Seed Test",
                "topic": "Basic",
                "difficulty": "easy",
                "statement_md": "Print 42",
                "test_cases": [
                    { "idx": 1, "input_data": "", "expected_output": "42", "is_sample": true }
                ]
            }
        ]
    });
    std::fs::write(
        temp_seed.path.join("problems_seed.json"),
        serde_json::to_string_pretty(&valid_bundle).unwrap(),
    )
    .unwrap();

    let pool = init_memory_pool().await.unwrap();
    assert!(!has_seed_content(&pool).await.unwrap());

    // First call seeds the empty DB
    let first = ensure_seeded(&pool, &temp_seed.path, false)
        .await
        .expect("auto-seed should succeed");
    let summary = first.expect("empty DB should produce ImportSummary");
    assert_eq!(summary.problems_upserted, 1);
    assert_eq!(summary.test_cases_upserted, 1);
    assert!(has_seed_content(&pool).await.unwrap());

    // Second call with force=false skips because DB already has content
    let second = ensure_seeded(&pool, &temp_seed.path, false)
        .await
        .expect("idempotent skip should succeed");
    assert!(second.is_none());

    // Forced seed upserts cleanly
    let forced = ensure_seeded(&pool, &temp_seed.path, true)
        .await
        .expect("forced seed should succeed");
    assert_eq!(forced.unwrap().problems_upserted, 1);
}

#[tokio::test]
async fn test_problem_nav_last_verdict_and_quiz_progress_bookmarks_reset() {
    let (app, _state) = test_app().await;

    let bundle = json!({
        "version": "1.0",
        "problems": [
            {
                "code": "PY_NAV_01",
                "subject": "python",
                "title": "Nav Problem 1",
                "topic": "Basic",
                "difficulty": "easy",
                "statement_md": "Print input + 1",
                "input_mode": "stdin",
                "test_cases": [
                    { "idx": 1, "input_data": "5\n", "expected_output": "6", "is_sample": true }
                ]
            },
            {
                "code": "PY_NAV_02",
                "subject": "python",
                "title": "Nav Problem 2",
                "topic": "Basic",
                "difficulty": "easy",
                "statement_md": "Print input * 2",
                "input_mode": "stdin",
                "test_cases": [
                    { "idx": 1, "input_data": "4\n", "expected_output": "8", "is_sample": true }
                ]
            },
            {
                "code": "PY_NAV_03",
                "subject": "python",
                "title": "Nav Problem 3",
                "topic": "Advanced",
                "difficulty": "hard",
                "statement_md": "Print 0",
                "input_mode": "stdin",
                "test_cases": [
                    { "idx": 1, "input_data": "", "expected_output": "0", "is_sample": true }
                ]
            }
        ],
        "quiz_questions": [
            {
                "question_code": "Q-PROG-1",
                "subject": "sql",
                "chapter": "Chương 1",
                "difficulty": "easy",
                "prompt_md": "1 + 1 = ?",
                "options": ["1", "2", "3"],
                "correct_answers": [1],
                "explanation_md": "1 + 1 = 2"
            },
            {
                "question_code": "Q-PROG-2",
                "subject": "sql",
                "chapter": "Chương 1",
                "difficulty": "easy",
                "prompt_md": "2 + 2 = ?",
                "options": ["3", "4", "5"],
                "correct_answers": [1],
                "explanation_md": "2 + 2 = 4"
            },
            {
                "question_code": "Q-PROG-3",
                "subject": "sql",
                "chapter": "Chương 2",
                "difficulty": "medium",
                "prompt_md": "3 + 3 = ?",
                "options": ["5", "6", "7"],
                "correct_answers": [1],
                "explanation_md": "3 + 3 = 6"
            }
        ]
    });

    let (st, _) = send_json(&app, "POST", "/api/import", Some(bundle)).await;
    assert_eq!(st, StatusCode::OK);

    // 1. Problem navigation & initial last_verdict=null
    let (st, p2) = send_json(&app, "GET", "/api/problems/PY_NAV_02", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(p2["prev_code"], "PY_NAV_01");
    assert_eq!(p2["next_code"], "PY_NAV_03");
    assert_eq!(p2["problem_index"], 2);
    assert_eq!(p2["problem_total"], 3);
    assert!(p2["last_verdict"].is_null());
    assert!(p2["latest_submission_code"].is_null());

    // Topic-filtered navigation hides PY_NAV_03
    let (st, p2_filtered) = send_json(
        &app,
        "GET",
        "/api/problems/PY_NAV_02?subject=python&topic=Basic",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(p2_filtered["prev_code"], "PY_NAV_01");
    assert!(p2_filtered["next_code"].is_null());
    assert_eq!(p2_filtered["problem_total"], 2);

    // Submit WA -> last_verdict="WA" & latest_submission_code saved
    let (st, sub_wa) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "PY_NAV_02",
            "language": "python",
            "code": "print(int(input()) + 1)"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sub_wa["verdict"], "WA");

    let (st, list_after_wa) = send_json(&app, "GET", "/api/problems?subject=python", None).await;
    assert_eq!(st, StatusCode::OK);
    let item2 = list_after_wa["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["code"] == "PY_NAV_02")
        .unwrap();
    assert_eq!(item2["status"], "attempted");
    assert_eq!(item2["last_verdict"], "WA");

    let (st, p2_after_wa) = send_json(&app, "GET", "/api/problems/PY_NAV_02", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(p2_after_wa["last_verdict"], "WA");
    assert_eq!(p2_after_wa["latest_submission_code"], "print(int(input()) + 1)");

    // Submit AC -> last_verdict="AC"
    let (st, sub_ac) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "PY_NAV_02",
            "language": "python",
            "code": "print(int(input()) * 2)"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sub_ac["verdict"], "AC");

    let (st, p2_after_ac) = send_json(&app, "GET", "/api/problems/PY_NAV_02", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(p2_after_ac["status"], "ac");
    assert_eq!(p2_after_ac["last_verdict"], "AC");
    assert_eq!(p2_after_ac["latest_submission_code"], "print(int(input()) * 2)");

    // 2. Quiz study progress, bookmarks & chapter reset
    let (st, qs_before) = send_json(&app, "GET", "/api/quiz/questions?subject=sql&limit=10", None).await;
    assert_eq!(st, StatusCode::OK);
    let items_before = qs_before["items"].as_array().unwrap();
    assert_eq!(items_before.len(), 3);
    // Unanswered questions must NOT expose correct_answers or explanation_md
    assert!(items_before[0].get("correct_answers").is_none());
    assert!(items_before[0].get("explanation_md").is_none());
    assert_eq!(items_before[0]["bookmarked"], false);

    let q1_id = items_before[0]["id"].as_i64().unwrap();
    let q2_id = items_before[1]["id"].as_i64().unwrap();
    let q3_id = items_before[2]["id"].as_i64().unwrap();

    // Answer q1 correctly, q2 wrongly, q3 correctly
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/quiz/check-single",
        Some(json!({ "question_id": q1_id, "selected": [1] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/quiz/check-single",
        Some(json!({ "question_id": q2_id, "selected": [0] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/quiz/check-single",
        Some(json!({ "question_id": q3_id, "selected": [1] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Bookmark q2
    let (st, bm) = send_json(
        &app,
        "POST",
        &format!("/api/quiz/bookmarks/{}", q2_id),
        Some(json!({})),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(bm["bookmarked"], true);

    // Verify meta reflects answered/correct/bookmarked per chapter & overall
    let (st, meta) = send_json(&app, "GET", "/api/quiz/meta?subject=sql", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(meta["answered_count"], 3);
    assert_eq!(meta["correct_count"], 2);
    assert_eq!(meta["bookmarked_count"], 1);
    let ch1 = meta["chapters"].as_array().unwrap().iter().find(|c| c["name"] == "Chương 1").unwrap();
    assert_eq!(ch1["answered_count"], 2);
    assert_eq!(ch1["correct_count"], 1);
    assert_eq!(ch1["bookmarked_count"], 1);

    // Verify bookmarked_only filter and answered question exposes explanation_md & study_selected
    let (st, bm_qs) = send_json(
        &app,
        "GET",
        "/api/quiz/questions?subject=sql&bookmarked_only=true",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let bm_items = bm_qs["items"].as_array().unwrap();
    assert_eq!(bm_items.len(), 1);
    assert_eq!(bm_items[0]["id"], q2_id);
    assert_eq!(bm_items[0]["bookmarked"], true);
    assert_eq!(bm_items[0]["study_is_correct"], false);
    assert_eq!(bm_items[0]["explanation_md"], "2 + 2 = 4");

    // Reset only Chương 1 -> Chương 2 progress and q2 bookmark remain intact
    let (st, reset_ch1) = send_json(
        &app,
        "POST",
        "/api/quiz/progress/reset",
        Some(json!({ "subject": "sql", "chapter": "Chương 1" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(reset_ch1["deleted_count"], 2);

    let (st, meta_after_ch1) = send_json(&app, "GET", "/api/quiz/meta?subject=sql", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(meta_after_ch1["answered_count"], 1);
    assert_eq!(meta_after_ch1["correct_count"], 1);
    assert_eq!(meta_after_ch1["bookmarked_count"], 1);

    // Reset entire subject
    let (st, reset_all) = send_json(
        &app,
        "POST",
        "/api/quiz/progress/reset",
        Some(json!({ "subject": "sql" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(reset_all["deleted_count"], 1);

    let (st, meta_after_all) = send_json(&app, "GET", "/api/quiz/meta?subject=sql", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(meta_after_all["answered_count"], 0);
}

#[tokio::test]
async fn test_beginner_curriculum_starter_code_and_course_sync() {
    let (app, _state) = test_app().await;

    let starter = "# TODO: In ra Hello Python!\nprint()\n";
    let initial_bundle = json!({
        "version": "1.0",
        "problems": [
            {
                "code": "PYW_SYNC_01",
                "subject": "python",
                "title": "Lời chào đầu tiên",
                "topic": "00. Khởi động",
                "difficulty": "warmup",
                "statement_md": "In ra `Hello Python!`",
                "input_mode": "stdin",
                "starter_code": starter,
                "reference_solution": "print('Hello Python!')",
                "reference_lang": "python",
                "test_cases": [
                    { "idx": 1, "input_data": "", "expected_output": "Hello Python!", "is_sample": true }
                ]
            },
            {
                "code": "PY_SYNC_EASY",
                "subject": "python",
                "title": "Tổng hai số",
                "topic": "01. Cơ bản",
                "difficulty": "easy",
                "statement_md": "Tính tổng a + b",
                "input_mode": "stdin",
                "test_cases": [
                    { "idx": 1, "input_data": "2 3\n", "expected_output": "5", "is_sample": true }
                ]
            }
        ],
        "courses": [
            {
                "slug": "py-beginner-sync",
                "subject": "python",
                "title": "Python từ số 0",
                "description": "Phiên bản v1",
                "modules": [
                    {
                        "slug": "m1-intro",
                        "title": "Module 1",
                        "lessons": [
                            {
                                "slug": "py-sync-reading",
                                "title": "Đọc hiểu nhập môn",
                                "estimated_minutes": 6,
                                "lesson_type": "reading",
                                "content_md": "# Xin chào Python",
                                "problem_codes": []
                            },
                            {
                                "slug": "py-sync-guided",
                                "title": "Thực hành print()",
                                "estimated_minutes": 8,
                                "lesson_type": "guided",
                                "content_md": "# Thực hành cú pháp",
                                "problem_codes": ["PYW_SYNC_01"]
                            },
                            {
                                "slug": "py-sync-default-read",
                                "title": "Mặc định đọc hiểu",
                                "estimated_minutes": 5,
                                "content_md": "# Không gắn bài tập"
                            }
                        ]
                    },
                    {
                        "slug": "m2-legacy",
                        "title": "Module 2 cũ",
                        "lessons": [
                            {
                                "slug": "py-sync-practice",
                                "title": "Luyện tập thực chiến",
                                "estimated_minutes": 12,
                                "content_md": "# Mặc định practice khi có bài tập",
                                "problem_codes": ["PYW_SYNC_01", "PY_SYNC_EASY"]
                            },
                            {
                                "slug": "py-sync-obsolete",
                                "title": "Bài cũ sẽ bị dọn",
                                "estimated_minutes": 10,
                                "lesson_type": "practice",
                                "content_md": "# Obsolete",
                                "problem_codes": ["PY_SYNC_EASY"]
                            }
                        ]
                    }
                ]
            },
            {
                "slug": "other-unrelated-course",
                "subject": "sql",
                "title": "Khóa khác",
                "modules": [
                    {
                        "slug": "other-m1",
                        "title": "Other Mod",
                        "lessons": [
                            {
                                "slug": "other-l1",
                                "title": "Other Lesson",
                                "lesson_type": "reading",
                                "content_md": "# Giữ nguyên"
                            }
                        ]
                    }
                ]
            }
        ],
        "quiz_questions": [
            {
                "question_code": "SYNC-Q-01",
                "subject": "python",
                "chapter": "Chương 1",
                "difficulty": "easy",
                "prompt_md": "Hàm in ra màn hình trong Python?",
                "options": ["echo", "print", "puts"],
                "correct_answers": [1],
                "explanation_md": "Dùng `print()`."
            }
        ]
    });

    let (st, res) = send_json(&app, "POST", "/api/import", Some(initial_bundle)).await;
    assert_eq!(st, StatusCode::OK, "initial import failed: {:?}", res);

    // 1. Verify warmup difficulty filter & starter_code on GET /api/problems and GET /api/problems/:code
    let (st, warmup_list) =
        send_json(&app, "GET", "/api/problems?difficulty=warmup", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(warmup_list["total"], 1);
    let warmup_items = warmup_list["items"].as_array().unwrap();
    assert_eq!(warmup_items.len(), 1);
    assert_eq!(warmup_items[0]["code"], "PYW_SYNC_01");
    assert_eq!(warmup_items[0]["difficulty"], "warmup");

    let (st, warmup_detail) = send_json(
        &app,
        "GET",
        "/api/problems/PYW_SYNC_01?difficulty=warmup",
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(warmup_detail["difficulty"], "warmup");
    assert_eq!(warmup_detail["starter_code"], starter);
    assert_eq!(warmup_detail["problem_total"], 1);

    let (st, easy_detail) = send_json(&app, "GET", "/api/problems/PY_SYNC_EASY", None).await;
    assert_eq!(st, StatusCode::OK);
    assert!(easy_detail["starter_code"].is_null());

    // Partial re-import without starter_code preserves existing starter_code
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/import",
        Some(json!({
            "version": "1.0",
            "problems": [
                {
                    "code": "PYW_SYNC_01",
                    "subject": "python",
                    "title": "Lời chào đầu tiên (updated)",
                    "topic": "00. Khởi động",
                    "difficulty": "warmup",
                    "statement_md": "In ra `Hello Python!`"
                }
            ]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, warmup_after_partial) =
        send_json(&app, "GET", "/api/problems/PYW_SYNC_01", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(warmup_after_partial["title"], "Lời chào đầu tiên (updated)");
    assert_eq!(warmup_after_partial["starter_code"], starter);

    // 2. Verify lesson_type & problem_count on GET /api/courses/:slug and GET /api/lessons/:slug
    let (st, course_v1) = send_json(&app, "GET", "/api/courses/py-beginner-sync", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(course_v1["module_count"], 2);
    assert_eq!(course_v1["lesson_count"], 5);
    let m1_lessons = course_v1["modules"][0]["lessons"].as_array().unwrap();
    assert_eq!(m1_lessons[0]["slug"], "py-sync-reading");
    assert_eq!(m1_lessons[0]["lesson_type"], "reading");
    assert_eq!(m1_lessons[0]["problem_count"], 0);
    assert_eq!(m1_lessons[1]["slug"], "py-sync-guided");
    assert_eq!(m1_lessons[1]["lesson_type"], "guided");
    assert_eq!(m1_lessons[1]["problem_count"], 1);
    assert_eq!(m1_lessons[2]["slug"], "py-sync-default-read");
    assert_eq!(m1_lessons[2]["lesson_type"], "reading");
    assert_eq!(m1_lessons[2]["problem_count"], 0);

    let m2_lessons = course_v1["modules"][1]["lessons"].as_array().unwrap();
    assert_eq!(m2_lessons[0]["slug"], "py-sync-practice");
    assert_eq!(m2_lessons[0]["lesson_type"], "practice");
    assert_eq!(m2_lessons[0]["problem_count"], 2);

    let (st, les_reading) = send_json(&app, "GET", "/api/lessons/py-sync-reading", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(les_reading["lesson"]["lesson_type"], "reading");
    let (st, les_guided) = send_json(&app, "GET", "/api/lessons/py-sync-guided", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(les_guided["lesson"]["lesson_type"], "guided");
    let (st, les_practice) = send_json(&app, "GET", "/api/lessons/py-sync-practice", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(les_practice["lesson"]["lesson_type"], "practice");

    // 3. Export -> fresh DB round-trip preserves starter_code, warmup difficulty, and lesson_type
    let (st, exported) = send_json(&app, "GET", "/api/export", None).await;
    assert_eq!(st, StatusCode::OK);
    let exported_warmup = exported["problems"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["code"] == "PYW_SYNC_01")
        .expect("PYW_SYNC_01 in export");
    assert_eq!(exported_warmup["difficulty"], "warmup");
    assert_eq!(exported_warmup["starter_code"], starter);

    let (fresh_app, fresh_state) = test_app().await;
    let parsed_export: ImportBundle = serde_json::from_value(exported).unwrap();
    let _ = import_bundle(&fresh_state.pool, parsed_export).await.unwrap();
    let (st, rt_prob) = send_json(&fresh_app, "GET", "/api/problems/PYW_SYNC_01", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rt_prob["difficulty"], "warmup");
    assert_eq!(rt_prob["starter_code"], starter);
    let (st, rt_les) = send_json(&fresh_app, "GET", "/api/lessons/py-sync-guided", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rt_les["lesson"]["lesson_type"], "guided");

    // 4. Record lesson_progress (on staying, moving, and obsolete lessons), a submission, and quiz progress
    for slug in ["py-sync-reading", "py-sync-practice", "py-sync-obsolete"] {
        let (st, _) = send_json(
            &app,
            "POST",
            &format!("/api/lessons/{}/progress", slug),
            Some(json!({ "completed": true, "quiz_score": 100.0 })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
    }

    let (st, sub) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "PYW_SYNC_01",
            "language": "python",
            "code": "print('Hello Python!')"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "warmup submit failed: {:?}", sub);
    assert_eq!(sub["verdict"], "AC");

    let (st, quiz_qs) = send_json(&app, "GET", "/api/quiz/questions?subject=python", None).await;
    assert_eq!(st, StatusCode::OK);
    let qid = quiz_qs["items"][0]["id"].as_i64().unwrap();
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/quiz/check-single",
        Some(json!({ "question_id": qid, "selected": [1] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 5. Re-import restructured course:
    //    - drops m2-legacy, py-sync-guided, py-sync-default-read, py-sync-obsolete
    //    - moves surviving py-sync-practice into new module m3-new
    let restructured = json!({
        "version": "1.0",
        "courses": [
            {
                "slug": "py-beginner-sync",
                "subject": "python",
                "title": "Python từ số 0 (v2)",
                "description": "Phiên bản v2 đã chia nhỏ",
                "modules": [
                    {
                        "slug": "m1-intro",
                        "title": "Module 1 (v2)",
                        "lessons": [
                            {
                                "slug": "py-sync-reading",
                                "title": "Đọc hiểu nhập môn (v2)",
                                "estimated_minutes": 6,
                                "lesson_type": "reading",
                                "content_md": "# v2",
                                "problem_codes": []
                            },
                            {
                                "slug": "py-sync-new-guided",
                                "title": "Bài hướng dẫn mới",
                                "estimated_minutes": 7,
                                "lesson_type": "guided",
                                "content_md": "# Guided v2",
                                "problem_codes": ["PYW_SYNC_01"]
                            }
                        ]
                    },
                    {
                        "slug": "m3-new",
                        "title": "Module 3 mới",
                        "lessons": [
                            {
                                "slug": "py-sync-practice",
                                "title": "Luyện tập đã chuyển module",
                                "estimated_minutes": 10,
                                "lesson_type": "practice",
                                "content_md": "# Moved to m3-new",
                                "problem_codes": ["PY_SYNC_EASY"]
                            }
                        ]
                    }
                ]
            }
        ]
    });
    let (st, res_v2) = send_json(&app, "POST", "/api/import", Some(restructured)).await;
    assert_eq!(st, StatusCode::OK, "restructured import failed: {:?}", res_v2);

    // Verify stale modules & lessons are pruned while surviving lesson_progress is preserved
    let (st, course_v2) = send_json(&app, "GET", "/api/courses/py-beginner-sync", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(course_v2["module_count"], 2);
    assert_eq!(course_v2["lesson_count"], 3);
    assert_eq!(course_v2["completed_lessons"], 2);
    let mod_slugs: Vec<&str> = course_v2["modules"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["slug"].as_str().unwrap())
        .collect();
    assert_eq!(mod_slugs, vec!["m1-intro", "m3-new"]);
    let moved_practice = &course_v2["modules"][1]["lessons"][0];
    assert_eq!(moved_practice["slug"], "py-sync-practice");
    assert_eq!(moved_practice["completed"], true);
    assert_eq!(moved_practice["problem_count"], 1);

    // Obsolete lessons return 404
    let (st, _) = send_json(&app, "GET", "/api/lessons/py-sync-obsolete", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, _) = send_json(&app, "GET", "/api/lessons/py-sync-guided", None).await;
    assert_eq!(st, StatusCode::NOT_FOUND);

    // Surviving moved lesson keeps progress
    let (st, moved_detail) = send_json(&app, "GET", "/api/lessons/py-sync-practice", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(moved_detail["progress"]["completed"], true);
    assert_eq!(moved_detail["lesson"]["lesson_type"], "practice");

    // Unrelated course, submissions, and quiz progress are 100% preserved
    let (st, other_course) =
        send_json(&app, "GET", "/api/courses/other-unrelated-course", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(other_course["module_count"], 1);
    assert_eq!(other_course["lesson_count"], 1);

    let (st, subs) =
        send_json(&app, "GET", "/api/problems/PYW_SYNC_01/submissions", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(subs.as_array().unwrap().len(), 1);
    assert_eq!(subs[0]["verdict"], "AC");

    let (st, quiz_meta) = send_json(&app, "GET", "/api/quiz/meta?subject=python", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(quiz_meta["answered_count"], 1);
    assert_eq!(quiz_meta["correct_count"], 1);

    // 6. Metadata-only course update with empty modules vec does NOT prune existing modules/lessons
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/import",
        Some(json!({
            "version": "1.0",
            "courses": [
                {
                    "slug": "py-beginner-sync",
                    "subject": "python",
                    "title": "Python từ số 0 (v2 metadata)",
                    "description": "Metadata-only update",
                    "modules": []
                }
            ]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, course_after_meta) =
        send_json(&app, "GET", "/api/courses/py-beginner-sync", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(course_after_meta["title"], "Python từ số 0 (v2 metadata)");
    assert_eq!(course_after_meta["module_count"], 2);
    assert_eq!(course_after_meta["lesson_count"], 3);
}

#[tokio::test]
async fn test_strict_tle_mle_speed_and_quiz_state_persistence() {
    let config = AppConfig::from_env();
    std::fs::create_dir_all(&config.sandbox_root).unwrap();

    // 1. Python strict TLE: 580ms sleep must NOT pass a 500ms limit (even before hard kill)
    let single = vec![JudgeTestInput {
        idx: 1,
        input_data: "1\n".into(),
        expected_output: "1".into(),
        order_sensitive: true,
    }];
    let py_strict_tle = judge_python(
        &config.sandbox_root,
        "import time\ntime.sleep(0.58)\nprint(input().strip())\n",
        "stdin",
        None,
        500,
        64,
        &single,
        true,
    )
    .await
    .unwrap();
    assert_eq!(
        py_strict_tle.verdict, "TLE",
        "580ms Python run must fail strict 500ms TLE: {:?}",
        py_strict_tle
    );
    assert_eq!(
        py_strict_tle.runtime_ms, 500,
        "TLE runtime should cap cleanly at problem time limit (0.50s): {:?}",
        py_strict_tle.runtime_ms
    );

    // 2. Python strict MLE: 80MB alloc must fail a 64MB limit with MLE
    let py_mle = judge_python(
        &config.sandbox_root,
        "a = bytearray(80 * 1024 * 1024)\nprint(len(a))\n",
        "stdin",
        None,
        2000,
        64,
        &single,
        true,
    )
    .await
    .unwrap();
    assert_eq!(
        py_mle.verdict, "MLE",
        "80MB Python alloc must fail 64MB limit with MLE: {:?}",
        py_mle
    );

    // 3. Python 30-TC speed & memory accuracy (persistent runner must stay fast)
    let thirty_tests: Vec<JudgeTestInput> = (1..=30)
        .map(|i| JudgeTestInput {
            idx: i,
            input_data: format!("{} {}\n", i, i * 10),
            expected_output: format!("{}", i + i * 10),
            order_sensitive: true,
        })
        .collect();
    let t0 = std::time::Instant::now();
    let py30 = judge_python(
        &config.sandbox_root,
        "a, b = map(int, input().split())\nprint(a + b)\n",
        "stdin",
        None,
        2000,
        64,
        &thirty_tests,
        true,
    )
    .await
    .unwrap();
    let py30_wall_ms = t0.elapsed().as_millis();
    assert_eq!(py30.verdict, "AC", "Python 30-TC failed: {:?}", py30);
    assert_eq!(py30.results.len(), 30);
    assert!(
        py30.runtime_ms >= 15 && py30.runtime_ms < 200,
        "Expected CodePTIT-like Python runtime in [15, 200) ms, got {}ms",
        py30.runtime_ms
    );
    assert!(
        py30.memory_kb.unwrap_or(0) > 0,
        "Expected non-zero Python memory_kb telemetry: {:?}",
        py30.memory_kb
    );
    assert!(
        py30_wall_ms < 4000,
        "Expected 30 Python TCs in <4s, took {}ms",
        py30_wall_ms
    );

    // 4. Java strict TLE (580ms > 500ms)
    let jv_tle = judge_java(
        &config.sandbox_root,
        "public class Main { public static void main(String[] a) throws Exception { Thread.sleep(580); System.out.println(1); } }",
        "stdin",
        None,
        500,
        64,
        &single,
        true,
    )
    .await
    .unwrap();
    assert_eq!(
        jv_tle.verdict, "TLE",
        "580ms Java run must fail strict 500ms TLE: {:?}",
        jv_tle
    );
    assert_eq!(
        jv_tle.runtime_ms, 500,
        "Java TLE runtime should cap cleanly at problem time limit (0.50s): {:?}",
        jv_tle.runtime_ms
    );

    // 5. Java strict MLE (80MB alloc on 64MB limit)
    let jv_mle = judge_java(
        &config.sandbox_root,
        "public class Main { public static void main(String[] a) { byte[] b = new byte[80 * 1024 * 1024]; System.out.println(b.length); } }",
        "stdin",
        None,
        2000,
        64,
        &single,
        true,
    )
    .await
    .unwrap();
    assert_eq!(
        jv_mle.verdict, "MLE",
        "80MB Java alloc must fail 64MB limit with MLE: {:?}",
        jv_mle
    );

    // 6. Java static-field isolation + System.exit(0) + 30-TC speed
    let jv_iso_code = r#"
import java.util.*;
public class Main {
    static int counter = 0;
    public static void main(String[] args) {
        counter++;
        Scanner sc = new Scanner(System.in);
        int a = sc.nextInt();
        int b = sc.nextInt();
        System.out.println((a + b) * counter);
        System.exit(0);
    }
}
"#;
    let t1 = std::time::Instant::now();
    let jv30 = judge_java(
        &config.sandbox_root,
        jv_iso_code,
        "stdin",
        None,
        2000,
        64,
        &thirty_tests,
        true,
    )
    .await
    .unwrap();
    let jv30_wall_ms = t1.elapsed().as_millis();
    assert_eq!(
        jv30.verdict, "AC",
        "Java 30-TC static isolation + System.exit(0) failed: {:?}",
        jv30
    );
    assert_eq!(jv30.results.len(), 30);
    assert!(
        jv30.runtime_ms >= 40 && jv30.runtime_ms < 400,
        "Expected CodePTIT-like Java runtime in [40, 400) ms, got {}ms",
        jv30.runtime_ms
    );
    assert!(
        jv30.memory_kb.unwrap_or(0) > 0,
        "Expected non-zero Java memory_kb telemetry: {:?}",
        jv30.memory_kb
    );
    assert!(
        jv30_wall_ms < 8000,
        "Expected 30 Java TCs (incl. javac) in <8s, took {}ms",
        jv30_wall_ms
    );

    // 7. Lesson quiz_state persistence round-trip via API
    let pool = init_memory_pool().await.unwrap();
    let app = build_router(AppState {
        pool: pool.clone(),
        config: config.clone(),
    });
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/import",
        Some(json!({
            "version": "1.0",
            "courses": [{
                "slug": "quiz-state-test",
                "subject": "python",
                "title": "Quiz State Test",
                "modules": [{
                    "slug": "m1",
                    "title": "M1",
                    "lessons": [{
                        "slug": "qs-lesson-1",
                        "title": "Lesson 1",
                        "lesson_type": "reading",
                        "content_md": "Hello",
                        "checkpoint_quizzes": [{
                            "question_code": "QS-1",
                            "prompt_md": "1+1=?",
                            "options": ["1", "2", "3", "4"],
                            "correct_answers": [1],
                            "explanation_md": "2"
                        }]
                    }]
                }]
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let saved_state = json!({
        "selectedAnswers": {"0": [1]},
        "checkedQuiz": {"0": true},
        "passedQuiz": {"0": true},
        "wrongAttempted": {}
    });
    let (st, put_resp) = send_json(
        &app,
        "POST",
        "/api/lessons/qs-lesson-1/progress",
        Some(json!({
            "completed": true,
            "quiz_score": 100,
            "quiz_state": saved_state
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(put_resp["completed"], true);
    assert_eq!(put_resp["quiz_state"]["passedQuiz"]["0"], true);

    let (st, get_resp) = send_json(&app, "GET", "/api/lessons/qs-lesson-1", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(get_resp["progress"]["completed"], true);
    assert_eq!(get_resp["progress"]["quiz_state"]["selectedAnswers"]["0"][0], 1);
    assert_eq!(get_resp["progress"]["quiz_state"]["checkedQuiz"]["0"], true);
}

#[tokio::test]
async fn test_fixed_main_preset_files_and_multi_file_java_and_python() {
    let (app, _state) = test_app().await;

    // 1. Java Fixed Main (append_if_missing) via HTTP import -> GET -> submit (class-only & full)
    let java_fixed_main = r#"
import java.util.*;
public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        int a = sc.nextInt(), b = sc.nextInt();
        Adder adder = new Adder(a, b);
        System.out.println(adder.sum());
    }
}
"#;
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/import",
        Some(json!({
            "version": "1.0",
            "problems": [{
                "code": "J_FM_TEST",
                "subject": "java",
                "title": "Fixed Main Adder",
                "topic": "OOP",
                "difficulty": "easy",
                "statement_md": "Implement class Adder",
                "input_mode": "stdin",
                "fixed_main_code": java_fixed_main,
                "fixed_main_mode": "append_if_missing",
                "test_cases": [
                    {"idx": 1, "input_data": "3 5\n", "expected_output": "8", "is_sample": true},
                    {"idx": 2, "input_data": "100 250\n", "expected_output": "350", "is_sample": false}
                ]
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, detail) = send_json(&app, "GET", "/api/problems/J_FM_TEST", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(detail["fixed_main_mode"], "append_if_missing");
    assert!(detail["fixed_main_code"].as_str().unwrap().contains("new Adder"));
    assert_eq!(detail["preset_files"].as_array().unwrap().len(), 0);

    // 1a. Class-only (package-private, no main)
    let (st, sub1) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "J_FM_TEST",
            "language": "java",
            "code": "class Adder { int a, b; Adder(int a, int b){this.a=a;this.b=b;} int sum(){return a+b;} }"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sub1["verdict"], "AC", "Java class-only non-public failed: {}", sub1);

    // 1b. Class-only (public class Adder, no main)
    let (st, sub2) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "J_FM_TEST",
            "language": "java",
            "code": "public class Adder { int a, b; public Adder(int a, int b){this.a=a;this.b=b;} public int sum(){return a+b;} }"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sub2["verdict"], "AC", "Java public class-only failed: {}", sub2);

    // 1c. Full standalone solution (already has main)
    let (st, sub3) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "J_FM_TEST",
            "language": "java",
            "code": "import java.util.*; public class MyApp { public static void main(String[] args){ Scanner sc=new Scanner(System.in); System.out.println(sc.nextInt()+sc.nextInt()); } }"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sub3["verdict"], "AC", "Java full standalone failed: {}", sub3);

    // 2. Java Fixed Main (replace mode): user submits wrong Main + valid Adder -> judge replaces Main
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/import",
        Some(json!({
            "version": "1.0",
            "problems": [{
                "code": "J_FM_TEST",
                "subject": "java",
                "title": "Fixed Main Adder Replace",
                "topic": "OOP",
                "difficulty": "easy",
                "statement_md": "Implement class Adder",
                "input_mode": "stdin",
                "fixed_main_code": java_fixed_main,
                "fixed_main_mode": "replace"
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, sub_rep) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "J_FM_TEST",
            "language": "java",
            "code": "class Adder { int a,b; Adder(int a,int b){this.a=a;this.b=b;} int sum(){return a+b;} }\npublic class Main { public static void main(String[] args){ System.out.println(-999); } }"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sub_rep["verdict"], "AC", "Java replace mode failed: {}", sub_rep);

    // 3. Java Preset Files (danhsachsinhvien1/SinhVien.java) + multi_file (java_object_sinhvien_list)
    let sv_preset = r#"package danhsachsinhvien1;
import java.io.*;
import java.text.*;
import java.util.*;
public class SinhVien implements Serializable {
    private String ma, ten, lop;
    private Date ngaysinh;
    private float gpa;
    public SinhVien(int id, String ten, String lop, String ngaysinh, float gpa) throws ParseException {
        this.ma = String.format("B20DCCN%03d", id);
        this.ten = ten;
        this.lop = lop;
        this.ngaysinh = new SimpleDateFormat("dd/MM/yyyy").parse(ngaysinh);
        this.gpa = gpa;
    }
    public String toString() {
        return ma + " " + ten + " " + lop + " " + new SimpleDateFormat("dd/MM/yyyy").format(ngaysinh) + " " + String.format("%.2f", gpa).replace(',', '.');
    }
}
"#;
    let sv_tc1 = json!({
        "files": [{
            "path": "SV.in",
            "format": "java_object_sinhvien_list",
            "values": [
                {"id": 1, "ten": "Nguyen Van An", "lop": "D20CQCN01-B", "ngaysinh": "02/02/2002", "gpa": 3.5},
                {"id": 2, "ten": "Tran Thi Binh", "lop": "D20CQCN02-B", "ngaysinh": "15/08/2002", "gpa": 3.85}
            ]
        }],
        "stdin": ""
    });
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/import",
        Some(json!({
            "version": "1.0",
            "problems": [{
                "code": "J_SV_MULTI",
                "subject": "java",
                "title": "SV Binary Preset Test",
                "topic": "IO",
                "difficulty": "medium",
                "statement_md": "Read SV.in",
                "input_mode": "multi_file",
                "input_filename": "SV.in",
                "preset_files": [{
                    "path": "danhsachsinhvien1/SinhVien.java",
                    "content": sv_preset,
                    "encoding": "utf8",
                    "compile": true,
                    "readonly": true
                }],
                "test_cases": [{
                    "idx": 1,
                    "input_data": sv_tc1.to_string(),
                    "expected_output": "B20DCCN001 Nguyen Van An D20CQCN01-B 02/02/2002 3.50\nB20DCCN002 Tran Thi Binh D20CQCN02-B 15/08/2002 3.85",
                    "is_sample": true
                }]
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, sv_detail) = send_json(&app, "GET", "/api/problems/J_SV_MULTI", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sv_detail["input_mode"], "multi_file");
    assert_eq!(sv_detail["preset_files"][0]["path"], "danhsachsinhvien1/SinhVien.java");

    // 3a. Submit using preset SinhVien (no SinhVien declared by user)
    let sv_user_no_preset_dup = r#"package danhsachsinhvien1;
import java.io.*;
import java.util.*;
public class Main {
    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        ObjectInputStream ois = new ObjectInputStream(new FileInputStream("SV.in"));
        ArrayList<SinhVien> list = (ArrayList<SinhVien>) ois.readObject();
        ois.close();
        for (SinhVien sv : list) System.out.println(sv);
    }
}
"#;
    let (st, sv_sub1) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "J_SV_MULTI",
            "language": "java",
            "code": sv_user_no_preset_dup
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sv_sub1["verdict"], "AC", "Java preset SinhVien failed: {}", sv_sub1);

    // 3b. Submit WITH same-package SinhVien class -> preset skipped without duplicate-class CE
    let sv_user_with_same_pkg = format!(
        "{}\n{}",
        sv_preset.replace("public class SinhVien", "class SinhVien"),
        r#"
public class Main {
    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        ObjectInputStream ois = new ObjectInputStream(new FileInputStream("SV.in"));
        ArrayList<SinhVien> list = (ArrayList<SinhVien>) ois.readObject();
        ois.close();
        for (SinhVien sv : list) System.out.println(sv);
    }
}
"#
    );
    let (st, sv_sub2) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "J_SV_MULTI",
            "language": "java",
            "code": sv_user_with_same_pkg
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sv_sub2["verdict"], "AC", "Java duplicate-class preset skip failed: {}", sv_sub2);

    // 3c. Exact thuchanh2/bai13.java pattern (default-package SinhVien + resolveClass + preset danhsachsinhvien1/SinhVien.java)
    let bai13_style_code = r#"
import java.io.*;
import java.text.*;
import java.util.*;

class SinhVien implements Serializable {
    private static final long serialVersionUID = -2310979990177150982L;
    private String ma, ten, lop;
    private Date ngaysinh;
    private float gpa;
    public String toString() {
        SimpleDateFormat f = new SimpleDateFormat("dd/MM/yyyy");
        return ma + " " + ten + " " + lop + " " + f.format(ngaysinh) + " " + String.format("%.2f", gpa).replace(',', '.');
    }
}

public class bai13 {
    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        ObjectInputStream o = new ObjectInputStream(new FileInputStream("SV.in")) {
            @Override
            protected Class<?> resolveClass(ObjectStreamClass d) throws IOException, ClassNotFoundException {
                if (d.getName().contains("SinhVien")) return SinhVien.class;
                return super.resolveClass(d);
            }
        };
        ArrayList<SinhVien> a = (ArrayList<SinhVien>) o.readObject();
        for (SinhVien s : a) System.out.println(s);
        o.close();
    }
}
"#;
    let (st, sv_sub3) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "J_SV_MULTI",
            "language": "java",
            "code": bai13_style_code
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sv_sub3["verdict"], "AC", "Java bai13 resolveClass + preset SinhVien failed: {}", sv_sub3);

    // 4. Java multi_file covering text, base64, java_data_int_stream, java_object_int_list, java_object_string_list, java_object_pair_list + stdin
    let pair_preset = r#"package test;
import java.io.Serializable;
public class Pair implements Serializable, Comparable<Pair> {
    private int first, second;
    public Pair(int first, int second) { this.first = first; this.second = second; }
    public int getFirst() { return first; }
    public int getSecond() { return second; }
    public int compareTo(Pair o) { return Integer.compare(this.first, o.first); }
    public String toString() { return "(" + first + "," + second + ")"; }
}
"#;
    let multi_tc = json!({
        "files": [
            {"path": "TXT.in", "format": "text", "content": "hello"},
            {"path": "B64.in", "format": "base64", "content": "UFRJVA=="},
            {"path": "DATA.IN", "format": "java_data_int_stream", "values": [10, 20, 30]},
            {"path": "INTS.in", "format": "java_object_int_list", "values": [1, 2, 3, 4]},
            {"path": "STRS.in", "format": "java_object_string_list", "values": ["Java", "OOP"]},
            {"path": "PAIRS.in", "format": "java_object_pair_list", "values": [[3, 4], [1, 2]]}
        ],
        "stdin": "OK"
    });
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/import",
        Some(json!({
            "version": "1.0",
            "problems": [{
                "code": "J_ALL_BIN",
                "subject": "java",
                "title": "All Binary Formats",
                "topic": "IO",
                "difficulty": "medium",
                "statement_md": "Read all files",
                "input_mode": "multi_file",
                "preset_files": [{"path": "test/Pair.java", "content": pair_preset}],
                "test_cases": [{
                    "idx": 1,
                    "input_data": multi_tc.to_string(),
                    "expected_output": "hello PTIT 60 10 Java,OOP (3,4)(1,2) OK",
                    "is_sample": true
                }]
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let all_bin_code = r#"
import java.io.*;
import java.nio.file.*;
import java.util.*;
import test.Pair;
public class Main {
    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        String txt = Files.readString(Path.of("TXT.in")).trim();
        String b64 = Files.readString(Path.of("B64.in")).trim();
        int dataSum = 0;
        try (DataInputStream dis = new DataInputStream(new FileInputStream("DATA.IN"))) {
            while (true) { try { dataSum += dis.readInt(); } catch (EOFException e) { break; } }
        }
        int objIntSum = 0;
        try (ObjectInputStream ois = new ObjectInputStream(new FileInputStream("INTS.in"))) {
            for (Integer x : (ArrayList<Integer>) ois.readObject()) objIntSum += x;
        }
        String strs;
        try (ObjectInputStream ois = new ObjectInputStream(new FileInputStream("STRS.in"))) {
            strs = String.join(",", (ArrayList<String>) ois.readObject());
        }
        StringBuilder pairs = new StringBuilder();
        try (ObjectInputStream ois = new ObjectInputStream(new FileInputStream("PAIRS.in"))) {
            for (Pair p : (ArrayList<Pair>) ois.readObject()) pairs.append(p.toString());
        }
        Scanner sc = new Scanner(System.in);
        String st = sc.next();
        System.out.println(txt + " " + b64 + " " + dataSum + " " + objIntSum + " " + strs + " " + pairs + " " + st);
    }
}
"#;
    let (st, all_bin_res) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "J_ALL_BIN",
            "language": "java",
            "code": all_bin_code
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(all_bin_res["verdict"], "AC", "Java all binary formats failed: {}", all_bin_res);

    // 5. Python Fixed Main (append_if_missing + replace) + Preset Files + Multi-file java_object_int_list
    let py_fixed_main = r#"if __name__ == '__main__':
    arr = input().split()
    p = Point(int(arr[0]), int(arr[1]))
    print(p.norm2())
"#;
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/import",
        Some(json!({
            "version": "1.0",
            "problems": [{
                "code": "PY_FM_TEST",
                "subject": "python",
                "title": "Python Fixed Main Point",
                "topic": "OOP",
                "difficulty": "easy",
                "statement_md": "Implement Point",
                "input_mode": "stdin",
                "fixed_main_code": py_fixed_main,
                "fixed_main_mode": "append_if_missing",
                "preset_files": [{
                    "path": "my_const.py",
                    "content": "BONUS = 0\n",
                    "encoding": "utf8",
                    "readonly": true
                }],
                "test_cases": [
                    {"idx": 1, "input_data": "3 4\n", "expected_output": "25", "is_sample": true}
                ]
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 5a. Class-only Python submission using preset module
    let (st, py_sub1) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "PY_FM_TEST",
            "language": "python",
            "code": "from my_const import BONUS\nclass Point:\n    def __init__(self, x, y):\n        self.x = x\n        self.y = y\n    def norm2(self):\n        return self.x * self.x + self.y * self.y + BONUS\n"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(py_sub1["verdict"], "AC", "Python class-only + preset failed: {}", py_sub1);

    // 5b. Full standalone Python submission with if __name__
    let (st, py_sub2) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "PY_FM_TEST",
            "language": "python",
            "code": "if __name__ == '__main__':\n    a, b = map(int, input().split())\n    print(a*a + b*b)\n"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(py_sub2["verdict"], "AC", "Python full standalone failed: {}", py_sub2);

    // 5b2. Python top-level input() without if __name__ (should NOT double-append fixed_main)
    let (st, py_sub_top) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "PY_FM_TEST",
            "language": "python",
            "code": "a, b = map(int, input().split())\nprint(a*a + b*b)\n"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(py_sub_top["verdict"], "AC", "Python top-level input() failed: {}", py_sub_top);

    // 5b3. Python replace mode strips wrong if __name__ block and attaches fixed_main_code
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/import",
        Some(json!({
            "version": "1.0",
            "problems": [{
                "code": "PY_FM_TEST",
                "subject": "python",
                "title": "Python Fixed Main Point Replace",
                "topic": "OOP",
                "difficulty": "easy",
                "statement_md": "Implement Point",
                "input_mode": "stdin",
                "fixed_main_code": py_fixed_main,
                "fixed_main_mode": "replace"
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let (st, py_sub_rep) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "PY_FM_TEST",
            "language": "python",
            "code": "class Point:\n    def __init__(self, x, y):\n        self.x = x\n        self.y = y\n    def norm2(self):\n        return self.x * self.x + self.y * self.y\n\nif __name__ == '__main__':\n    print(-999)\n"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(py_sub_rep["verdict"], "AC", "Python replace mode failed: {}", py_sub_rep);

    // 5c. Python multi_file with java_object_int_list + text + base64
    let py_multi_tc = json!({
        "files": [
            {"path": "DATA1.in", "format": "java_object_int_list", "values": [12, 34, 12, 50]},
            {"path": "META.txt", "format": "text", "content": "sum="},
            {"path": "TAG.bin", "format": "base64", "content": "IQ=="}
        ],
        "stdin": ""
    });
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/import",
        Some(json!({
            "version": "1.0",
            "problems": [{
                "code": "PY_MULTI_BIN",
                "subject": "python",
                "title": "Python Binary Java Int List",
                "topic": "IO",
                "difficulty": "medium",
                "statement_md": "Parse Java ArrayList<Integer>",
                "input_mode": "multi_file",
                "test_cases": [{
                    "idx": 1,
                    "input_data": py_multi_tc.to_string(),
                    "expected_output": "sum=108!",
                    "is_sample": true
                }]
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let py_java_parser = r#"
import struct

def read_java_int_list(path):
    b = open(path, 'rb').read()
    assert b[:4] == b'\xac\xed\x00\x05'
    pos = 4
    def u1():
        nonlocal pos
        v = b[pos]; pos += 1; return v
    def u2():
        nonlocal pos
        v = struct.unpack_from('>H', b, pos)[0]; pos += 2; return v
    def i4():
        nonlocal pos
        v = struct.unpack_from('>i', b, pos)[0]; pos += 4; return v
    def utf():
        nonlocal pos
        n = u2(); s = b[pos:pos+n].decode('utf-8'); pos += n; return s
    def skip_cd():
        nonlocal pos
        t = u1()
        if t == 0x70: return
        if t == 0x71: pos += 4; return
        assert t == 0x72
        utf(); pos += 8; u1(); fc = u2()
        for _ in range(fc):
            u1(); utf()
        assert u1() == 0x78
        skip_cd()
    assert u1() == 0x73
    skip_cd()
    sz = i4()
    assert u1() == 0x77 and u1() == 0x04
    cap = i4()
    res = []
    for _ in range(sz):
        assert u1() == 0x73
        skip_cd()
        res.append(i4())
    assert u1() == 0x78
    return res

nums = read_java_int_list('DATA1.in')
meta = open('META.txt', 'r', encoding='utf-8').read()
tag = open('TAG.bin', 'rb').read().decode('utf-8')
print(f"{meta}{sum(nums)}{tag}")
"#;
    let (st, py_multi_res) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "PY_MULTI_BIN",
            "language": "python",
            "code": py_java_parser
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(py_multi_res["verdict"], "AC", "Python multi_file java_object_int_list failed: {}", py_multi_res);
}

#[tokio::test]
async fn test_dsa_multilang_judge_and_allowed_languages() {
    let (app, state) = test_app().await;

    let multi_tc = json!({
        "files": [
            {"path": "A.in", "format": "text", "content": "15"},
            {"path": "B.in", "format": "base64", "content": "MjU="}
        ],
        "stdin": "10\n"
    });

    let bundle = json!({
        "version": "1.0",
        "problems": [
            {
                "code": "DSA_SUM_01",
                "subject": "dsa",
                "title": "Tổng hai số nguyên lớn",
                "topic": "Cơ bản",
                "difficulty": "easy",
                "statement_md": "Cho hai số nguyên $a, b$. In ra $a + b$.",
                "time_limit_ms": 2000,
                "memory_limit_mb": 64,
                "input_mode": "stdin",
                "reference_lang": "cpp",
                "test_cases": [
                    { "idx": 1, "input_data": "3 4\n", "expected_output": "7", "is_sample": true },
                    { "idx": 2, "input_data": "1000000000 2000000000\n", "expected_output": "3000000000", "is_sample": false }
                ]
            },
            {
                "code": "DSA_CPP_PY_ONLY",
                "subject": "dsa",
                "title": "Restricted Languages DSA",
                "topic": "Cơ bản",
                "difficulty": "easy",
                "statement_md": "In ra $a + b$.",
                "time_limit_ms": 2000,
                "memory_limit_mb": 64,
                "input_mode": "stdin",
                "allowed_languages": ["c++", "py"],
                "test_cases": [
                    { "idx": 1, "input_data": "7 8\n", "expected_output": "15", "is_sample": true }
                ]
            },
            {
                "code": "DSA_FILE_01",
                "subject": "dsa",
                "title": "Tổng từ file DATA.in",
                "topic": "File I/O",
                "difficulty": "easy",
                "statement_md": "Đọc các số từ DATA.in và in ra tổng.",
                "time_limit_ms": 2000,
                "memory_limit_mb": 64,
                "input_mode": "file",
                "input_filename": "DATA.in",
                "test_cases": [
                    { "idx": 1, "input_data": "10 20 30\n", "expected_output": "60", "is_sample": true },
                    { "idx": 2, "input_data": "5 15\n25\n", "expected_output": "45", "is_sample": false }
                ]
            },
            {
                "code": "DSA_UNORDERED_01",
                "subject": "dsa",
                "title": "Unordered lines output",
                "topic": "Quay lui",
                "difficulty": "easy",
                "statement_md": "In ra 2 dòng không phân biệt thứ tự.",
                "time_limit_ms": 2000,
                "memory_limit_mb": 64,
                "input_mode": "stdin",
                "test_cases": [
                    { "idx": 1, "input_data": "", "expected_output": "alpha\nbeta", "is_sample": true, "order_sensitive": false }
                ]
            },
            {
                "code": "DSA_PRESET_MULTI",
                "subject": "dsa",
                "title": "Preset header and multi-file C++",
                "topic": "IO",
                "difficulty": "medium",
                "statement_md": "Include helper.h and sum A.in + B.in + stdin.",
                "time_limit_ms": 2000,
                "memory_limit_mb": 64,
                "input_mode": "multi_file",
                "preset_files": [
                    { "path": "helper.h", "content": "#pragma once\ninline int add3(int a, int b, int c) { return a + b + c; }\n", "encoding": "utf8", "readonly": true }
                ],
                "test_cases": [
                    { "idx": 1, "input_data": multi_tc.to_string(), "expected_output": "50", "is_sample": true }
                ]
            }
        ]
    });

    let (st, imp) = send_json(&app, "POST", "/api/import", Some(bundle)).await;
    assert_eq!(st, StatusCode::OK, "DSA import failed: {:?}", imp);
    assert_eq!(imp["problems_upserted"], 5);

    // 1. Check GET /api/problems/:code allowed_languages defaults & explicit normalization
    let (st, dsa_detail) = send_json(&app, "GET", "/api/problems/DSA_SUM_01", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        dsa_detail["allowed_languages"],
        json!(["cpp", "c", "python", "java", "javascript", "go", "rust"])
    );

    let (st, restricted_detail) =
        send_json(&app, "GET", "/api/problems/DSA_CPP_PY_ONLY", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        restricted_detail["allowed_languages"],
        json!(["cpp", "python"])
    );

    // Verify pre-migration fallback when allowed_languages_json is '[]'
    // (both on GET /api/problems/:code and on POST /api/judge/submit validation)
    sqlx::query("UPDATE problems SET allowed_languages_json = '[]' WHERE code = 'DSA_SUM_01'")
        .execute(&state.pool)
        .await
        .unwrap();
    let (st, fallback_detail) = send_json(&app, "GET", "/api/problems/DSA_SUM_01", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(
        fallback_detail["allowed_languages"],
        json!(["cpp", "c", "python", "java", "javascript", "go", "rust"])
    );
    let (st, legacy_disallowed) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "DSA_SUM_01",
            "language": "tsql",
            "code": "SELECT 1;"
        })),
    )
    .await;
    assert_eq!(
        st,
        StatusCode::BAD_REQUEST,
        "Legacy '[]' row must still enforce subject fallback validation: {:?}",
        legacy_disallowed
    );

    // Also test a legacy python problem with allowed_languages_json='[]' rejecting cpp
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/import",
        Some(json!({
            "version": "1.0",
            "problems": [{
                "code": "PY_LEGACY_01",
                "subject": "python",
                "title": "Legacy Python Row",
                "topic": "Basic",
                "difficulty": "easy",
                "statement_md": "Print 1",
                "test_cases": [{ "idx": 1, "input_data": "", "expected_output": "1", "is_sample": true }]
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    sqlx::query("UPDATE problems SET allowed_languages_json = '[]' WHERE code = 'PY_LEGACY_01'")
        .execute(&state.pool)
        .await
        .unwrap();
    let (st, legacy_py_cpp) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "PY_LEGACY_01",
            "language": "cpp",
            "code": "#include <iostream>\nint main(){ std::cout << 1; }\n"
        })),
    )
    .await;
    assert_eq!(
        st,
        StatusCode::BAD_REQUEST,
        "Legacy python row with '[]' must reject cpp: {:?}",
        legacy_py_cpp
    );
    let (st, legacy_py_ok) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "PY_LEGACY_01",
            "language": "python",
            "code": "print(1)\n"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(legacy_py_ok["verdict"], "AC");
    // Restore explicit allowed_languages_json via re-import
    let (st, _) = send_json(
        &app,
        "POST",
        "/api/import",
        Some(json!({
            "version": "1.0",
            "problems": [{
                "code": "DSA_SUM_01",
                "subject": "dsa",
                "title": "Tổng hai số nguyên lớn",
                "topic": "Cơ bản",
                "difficulty": "easy",
                "statement_md": "Cho hai số nguyên $a, b$. In ra $a + b$.",
                "time_limit_ms": 2000,
                "memory_limit_mb": 64,
                "input_mode": "stdin"
            }]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 2. Verify export & fresh DB round-trip preserves allowed_languages
    let (st, exported) = send_json(&app, "GET", "/api/export", None).await;
    assert_eq!(st, StatusCode::OK);
    let exp_restricted = exported["problems"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["code"] == "DSA_CPP_PY_ONLY")
        .expect("DSA_CPP_PY_ONLY in export");
    assert_eq!(exp_restricted["allowed_languages"], json!(["cpp", "python"]));

    let (fresh_app, fresh_state) = test_app().await;
    let parsed_export: ImportBundle = serde_json::from_value(exported).unwrap();
    let _ = import_bundle(&fresh_state.pool, parsed_export).await.unwrap();
    let (st, fresh_detail) =
        send_json(&fresh_app, "GET", "/api/problems/DSA_CPP_PY_ONLY", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(fresh_detail["allowed_languages"], json!(["cpp", "python"]));

    // 3. Health check reports all new compiler/runtime version fields
    let (st, health) = send_json(&app, "GET", "/api/health", None).await;
    assert_eq!(st, StatusCode::OK);
    for key in ["c_version", "cpp_version", "node_version", "go_version", "rust_version"] {
        assert!(health[key].is_string(), "missing {} in /api/health: {:?}", key, health);
    }
    let has_c = health["c_version"].as_str().unwrap_or("unavailable") != "unavailable";
    let has_cpp = health["cpp_version"].as_str().unwrap_or("unavailable") != "unavailable";
    let has_node = health["node_version"].as_str().unwrap_or("unavailable") != "unavailable";
    let has_go = health["go_version"].as_str().unwrap_or("unavailable") != "unavailable";
    let has_rust = health["rust_version"].as_str().unwrap_or("unavailable") != "unavailable";
    let is_lang_available = |canon: &str| -> bool {
        match canon {
            "c" => has_c,
            "cpp" => has_cpp,
            "javascript" => has_node,
            "go" => has_go,
            "rust" => has_rust,
            _ => true,
        }
    };

    // 4. Language validation & alias canonicalization
    let (st, disallowed) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "DSA_CPP_PY_ONLY",
            "language": "rust",
            "code": "fn main() {}"
        })),
    )
    .await;
    assert_eq!(
        st,
        StatusCode::BAD_REQUEST,
        "Expected 400 for disallowed language: {:?}",
        disallowed
    );

    let (alias_req_lang, alias_canon, alias_code) = if has_cpp {
        (
            "c++",
            "cpp",
            "#include <bits/stdc++.h>\nusing namespace std;\nint main(){ long long a,b; cin>>a>>b; cout<<a+b<<\"\\n\"; }\n",
        )
    } else {
        ("py", "python", "a, b = map(int, input().split())\nprint(a + b)\n")
    };
    let (st, alias_sub) = send_json(
        &app,
        "POST",
        "/api/judge/submit",
        Some(json!({
            "problem_code": "DSA_CPP_PY_ONLY",
            "language": alias_req_lang,
            "code": alias_code
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "Alias submit failed: {:?}", alias_sub);
    assert_eq!(alias_sub["verdict"], "AC");
    let (st, subs) =
        send_json(&app, "GET", "/api/problems/DSA_CPP_PY_ONLY/submissions", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(subs[0]["language"], alias_canon);

    // 5. Submit AC across all 7 languages (AC when installed, graceful CE with install hint if optional tool is missing)
    let ac_solutions: Vec<(&str, &str, &str)> = vec![
        (
            "c",
            "c",
            r#"#include <stdio.h>
int main(void) {
    long long a, b;
    if (scanf("%lld %lld", &a, &b) == 2) printf("%lld\n", a + b);
    return 0;
}
"#,
        ),
        (
            "cxx",
            "cpp",
            r#"#include <bits/stdc++.h>
using namespace std;
int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);
    long long a, b;
    if (cin >> a >> b) cout << (a + b) << '\n';
    return 0;
}
"#,
        ),
        (
            "py",
            "python",
            "a, b = map(int, input().split())\nprint(a + b)\n",
        ),
        (
            "java",
            "java",
            r#"import java.util.*;
public class Main {
    public static void main(String[] args) {
        Scanner sc = new Scanner(System.in);
        long a = sc.nextLong();
        long b = sc.nextLong();
        System.out.println(a + b);
    }
}
"#,
        ),
        (
            "js",
            "javascript",
            r#"const fs = require('fs');
const parts = fs.readFileSync(0, 'utf8').trim().split(/\s+/);
const a = BigInt(parts[0]);
const b = BigInt(parts[1]);
console.log((a + b).toString());
"#,
        ),
        (
            "rs",
            "rust",
            r#"use std::io::{self, Read};
fn main() {
    let mut s = String::new();
    io::stdin().read_to_string(&mut s).unwrap();
    let mut it = s.split_whitespace();
    let a: i64 = it.next().unwrap().parse().unwrap();
    let b: i64 = it.next().unwrap().parse().unwrap();
    println!("{}", a + b);
}
"#,
        ),
        (
            "golang",
            "go",
            r#"package main
import (
    "bufio"
    "fmt"
    "os"
)
func main() {
    in := bufio.NewReader(os.Stdin)
    var a, b int64
    fmt.Fscan(in, &a, &b)
    fmt.Println(a + b)
}
"#,
        ),
    ];

    for (req_lang, expected_canon, code) in ac_solutions {
        let (st, sub) = send_json(
            &app,
            "POST",
            "/api/judge/submit",
            Some(json!({
                "problem_code": "DSA_SUM_01",
                "language": req_lang,
                "code": code
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "submit failed for {}: {:?}", req_lang, sub);
        if is_lang_available(expected_canon) {
            assert_eq!(
                sub["verdict"], "AC",
                "Expected AC for {} ({}): {:?}",
                req_lang, expected_canon, sub
            );
            assert_eq!(sub["passed_count"], 2);
            assert_eq!(sub["total_count"], 2);
        } else {
            assert_eq!(
                sub["verdict"], "CE",
                "Expected graceful CE when {} is missing: {:?}",
                expected_canon, sub
            );
            assert!(
                !sub["compile_error"].as_str().unwrap_or("").trim().is_empty(),
                "Expected install hint for missing {}",
                expected_canon
            );
        }
        let sub_id = sub["submission_id"].as_i64().unwrap();
        let (st, fetched) = send_json(&app, "GET", &format!("/api/submissions/{}", sub_id), None).await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(fetched["language"], expected_canon);
    }

    // 6. Custom input run via /api/judge/run (C++ when available)
    if has_cpp {
        let (st, run_cpp) = send_json(
            &app,
            "POST",
            "/api/judge/run",
            Some(json!({
                "problem_code": "DSA_SUM_01",
                "language": "cpp",
                "code": "#include <iostream>\nint main(){ long long a,b; std::cin>>a>>b; std::cout<<a*b<<\"\\n\"; }\n",
                "custom_input": "6 7\n"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(run_cpp["verdict"], "OK");
        assert_eq!(run_cpp["results"][0]["actual"].as_str().unwrap().trim(), "42");
    }

    // 7. WA, CE, RE across available native languages
    if has_cpp {
        let (st, wa_cpp) = send_json(
            &app,
            "POST",
            "/api/judge/submit",
            Some(json!({
                "problem_code": "DSA_SUM_01",
                "language": "cpp",
                "code": "#include <iostream>\nint main(){ long long a,b; std::cin>>a>>b; std::cout<<a-b<<\"\\n\"; }\n"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(wa_cpp["verdict"], "WA");
    }

    for (lang, broken_code) in [
        ("c", "int main(void) { int x = ; return 0; }"),
        ("cpp", "int main() { int x = ; return 0; }"),
        ("javascript", "function broken( { console.log(1); }"),
        ("rust", "fn main() { let x: i32 = ; }"),
    ] {
        let (st, ce_resp) = send_json(
            &app,
            "POST",
            "/api/judge/submit",
            Some(json!({
                "problem_code": "DSA_SUM_01",
                "language": lang,
                "code": broken_code
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "CE request failed for {}: {:?}", lang, ce_resp);
        assert_eq!(ce_resp["verdict"], "CE", "Expected CE for {}: {:?}", lang, ce_resp);
        assert!(
            !ce_resp["compile_error"].as_str().unwrap_or("").trim().is_empty(),
            "Expected non-empty compile_error for {}",
            lang
        );
    }

    if has_node {
        let (st, re_js) = send_json(
            &app,
            "POST",
            "/api/judge/submit",
            Some(json!({
                "problem_code": "DSA_SUM_01",
                "language": "javascript",
                "code": "throw new Error('runtime boom');"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(re_js["verdict"], "RE", "Expected JS RE: {:?}", re_js);
    }

    // C++ uncaught exception / abort() must exit quickly as RE (not hang 5s in WerFault as TLE)
    if has_cpp {
        let (st, re_cpp) = send_json(
            &app,
            "POST",
            "/api/judge/submit",
            Some(json!({
                "problem_code": "DSA_SUM_01",
                "language": "cpp",
                "code": "#include <stdexcept>\nint main() { throw std::runtime_error(\"boom\"); }\n"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(re_cpp["verdict"], "RE", "Expected C++ throw RE: {:?}", re_cpp);
    }

    if has_c {
        let (st, re_c) = send_json(
            &app,
            "POST",
            "/api/judge/submit",
            Some(json!({
                "problem_code": "DSA_SUM_01",
                "language": "c",
                "code": "int main(void) { return 42; }\n"
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(re_c["verdict"], "RE", "Expected C non-zero exit RE: {:?}", re_c);
    }

    // 8. Strict TLE (with stop-on-first-TLE) & MLE across available native languages
    let two_tests = vec![
        JudgeTestInput {
            idx: 1,
            input_data: "1 2\n".into(),
            expected_output: "3".into(),
            order_sensitive: true,
        },
        JudgeTestInput {
            idx: 2,
            input_data: "3 4\n".into(),
            expected_output: "7".into(),
            order_sensitive: true,
        },
    ];

    if has_cpp {
        let cpp_tle = judge_native(
            &state.config.sandbox_root,
            "cpp",
            "int main() { while (true) {} return 0; }\n",
            "stdin",
            None,
            500,
            64,
            &two_tests,
            true,
        )
        .await
        .unwrap();
        assert_eq!(cpp_tle.verdict, "TLE", "Expected C++ TLE: {:?}", cpp_tle);
        assert_eq!(cpp_tle.runtime_ms, 500);
        assert_eq!(cpp_tle.results.len(), 1, "Should stop on first TLE");
    }

    if has_node {
        let js_tle = judge_native(
            &state.config.sandbox_root,
            "javascript",
            "while (true) {}\n",
            "stdin",
            None,
            500,
            64,
            &two_tests,
            true,
        )
        .await
        .unwrap();
        assert_eq!(js_tle.verdict, "TLE", "Expected JS TLE: {:?}", js_tle);
        assert_eq!(js_tle.runtime_ms, 500);
        assert_eq!(js_tle.results.len(), 1, "Should stop on first TLE");
    }

    if has_cpp {
        // C++ MLE: commits 74 MB (under 64+16=80 MB hard cap, over 64 MB limit)
        let cpp_mle_peak = judge_native(
            &state.config.sandbox_root,
            "cpp",
            r#"#include <iostream>
#include <vector>
int main() {
    int a = 1, b = 1;
    std::cin >> a >> b;
    const size_t n = 74ULL * 1024 * 1024;
    std::vector<unsigned char> v(n);
    for (size_t i = 0; i < n; i += 4096) v[i] = static_cast<unsigned char>((i + a + b) & 0xFF);
    long long s = 0;
    for (size_t i = 0; i < n; i += 4096) s += v[i];
    std::cout << s << "\n";
    return 0;
}
"#,
            "stdin",
            None,
            2000,
            64,
            &two_tests,
            true,
        )
        .await
        .unwrap();
        assert_eq!(cpp_mle_peak.verdict, "MLE", "Expected C++ peak MLE: {:?}", cpp_mle_peak);
        assert_eq!(cpp_mle_peak.results.len(), 1, "Should stop on first MLE");

        // C++ MLE: exceeds hard cap (95 MB > 64+16=80 MB -> std::bad_alloc)
        let cpp_mle_cap = judge_native(
            &state.config.sandbox_root,
            "cpp",
            r#"#include <iostream>
#include <vector>
int main() {
    int a = 1, b = 1;
    std::cin >> a >> b;
    const size_t n = 95ULL * 1024 * 1024;
    std::vector<unsigned char> v(n);
    for (size_t i = 0; i < n; i += 4096) v[i] = static_cast<unsigned char>((i + a + b) & 0xFF);
    long long s = 0;
    for (size_t i = 0; i < n; i += 4096) s += v[i];
    std::cout << s << "\n";
    return 0;
}
"#,
            "stdin",
            None,
            2000,
            64,
            &two_tests,
            true,
        )
        .await
        .unwrap();
        assert_eq!(cpp_mle_cap.verdict, "MLE", "Expected C++ hard-cap MLE: {:?}", cpp_mle_cap);
    }

    if has_node {
        // JavaScript MLE: 80 MB Buffer allocation on 64 MB limit
        let js_mle = judge_native(
            &state.config.sandbox_root,
            "javascript",
            "const b = Buffer.alloc(80 * 1024 * 1024, 1);\nconsole.log(b[0] + b[b.length - 1]);\n",
            "stdin",
            None,
            2000,
            64,
            &two_tests,
            true,
        )
        .await
        .unwrap();
        assert_eq!(js_mle.verdict, "MLE", "Expected JS MLE: {:?}", js_mle);
        assert_eq!(js_mle.results.len(), 1, "Should stop on first MLE");
    }

    if has_rust {
        // Rust MLE: 74 MB allocation on 64 MB limit
        let rust_mle = judge_native(
            &state.config.sandbox_root,
            "rust",
            r#"use std::io::{self, Read};
fn main() {
    let mut s = String::new();
    let _ = io::stdin().read_to_string(&mut s);
    let seed = s.len().max(1) as u8;
    let n = 74usize * 1024 * 1024;
    let mut v = vec![0u8; n];
    let mut i = 0;
    while i < n {
        v[i] = seed.wrapping_add(i as u8);
        i += 4096;
    }
    let mut sum: u64 = 0;
    let mut j = 0;
    while j < n {
        sum += v[j] as u64;
        j += 4096;
    }
    println!("{}", sum);
}
"#,
            "stdin",
            None,
            2000,
            64,
            &two_tests,
            true,
        )
        .await
        .unwrap();
        assert_eq!(rust_mle.verdict, "MLE", "Expected Rust MLE: {:?}", rust_mle);
        assert_eq!(rust_mle.results.len(), 1, "Should stop on first MLE");
    }

    // 9. File input mode (DATA.in) across installed languages
    let file_solutions: Vec<(&str, &str)> = vec![
        (
            "c",
            r#"#include <stdio.h>
int main(void) {
    FILE *f = fopen("DATA.in", "r");
    long long x, s = 0;
    while (fscanf(f, "%lld", &x) == 1) s += x;
    fclose(f);
    printf("%lld\n", s);
    return 0;
}
"#,
        ),
        (
            "cpp",
            r#"#include <fstream>
#include <iostream>
int main() {
    std::ifstream in("DATA.in");
    long long x, s = 0;
    while (in >> x) s += x;
    std::cout << s << "\n";
    return 0;
}
"#,
        ),
        (
            "javascript",
            r#"const fs = require('fs');
const nums = fs.readFileSync('DATA.in', 'utf8').trim().split(/\s+/).map(Number);
console.log(nums.reduce((a, b) => a + b, 0));
"#,
        ),
        (
            "rust",
            r#"use std::fs;
fn main() {
    let s = fs::read_to_string("DATA.in").unwrap();
    let total: i64 = s.split_whitespace().map(|t| t.parse::<i64>().unwrap()).sum();
    println!("{}", total);
}
"#,
        ),
        (
            "python",
            "with open('DATA.in', 'r', encoding='utf-8') as f:\n    print(sum(map(int, f.read().split())))\n",
        ),
        (
            "java",
            r#"import java.io.*;
import java.util.*;
public class Main {
    public static void main(String[] args) throws Exception {
        Scanner sc = new Scanner(new File("DATA.in"));
        long s = 0;
        while (sc.hasNextLong()) s += sc.nextLong();
        System.out.println(s);
    }
}
"#,
        ),
    ];

    for (lang, code) in file_solutions {
        if !is_lang_available(lang) {
            continue;
        }
        let (st, sub) = send_json(
            &app,
            "POST",
            "/api/judge/submit",
            Some(json!({
                "problem_code": "DSA_FILE_01",
                "language": lang,
                "code": code
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK, "file-input submit failed for {}: {:?}", lang, sub);
        assert_eq!(sub["verdict"], "AC", "file-input expected AC for {}: {:?}", lang, sub);
        assert_eq!(sub["passed_count"], 2);
    }

    // 10. order_sensitive=false across C++ (if installed), Python, Java
    for (lang, code) in [
        ("cpp", "#include <iostream>\nint main(){ std::cout << \"beta\\nalpha\\n\"; }\n"),
        ("python", "print('beta')\nprint('alpha')\n"),
        ("java", "public class Main { public static void main(String[] a){ System.out.println(\"beta\\nalpha\"); } }\n"),
    ] {
        if !is_lang_available(lang) {
            continue;
        }
        let (st, sub) = send_json(
            &app,
            "POST",
            "/api/judge/submit",
            Some(json!({
                "problem_code": "DSA_UNORDERED_01",
                "language": lang,
                "code": code
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(sub["verdict"], "AC", "order_sensitive=false failed for {}: {:?}", lang, sub);
    }

    // 11. preset_files + multi_file in C++ (if installed)
    if has_cpp {
        let cpp_preset_multi = r#"#include <fstream>
#include <iostream>
#include "helper.h"
int main() {
    std::ifstream fa("A.in"), fb("B.in");
    int a = 0, b = 0, c = 0;
    fa >> a;
    fb >> b;
    std::cin >> c;
    std::cout << add3(a, b, c) << "\n";
    return 0;
}
"#;
        let (st, sub_pm) = send_json(
            &app,
            "POST",
            "/api/judge/submit",
            Some(json!({
                "problem_code": "DSA_PRESET_MULTI",
                "language": "cpp",
                "code": cpp_preset_multi
            })),
        )
        .await;
        assert_eq!(st, StatusCode::OK);
        assert_eq!(sub_pm["verdict"], "AC", "C++ preset_files + multi_file failed: {:?}", sub_pm);
    }
}
