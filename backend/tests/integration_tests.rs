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
    assert_eq!(order, vec!["sql", "python", "java", "cpp", "dsa", "rust"]);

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

    assert_eq!(subjs[3]["label"], "CPP");
    assert_eq!(subjs[4]["label"], "DSA");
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
