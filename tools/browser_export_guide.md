# Hướng dẫn Xuất & Nhập Dữ liệu Cá nhân từ CodePTIT & DBPTIT vào STCode Local

Tài liệu này hướng dẫn cách bạn tự xuất (export) thêm bài tập thực hành hoặc câu hỏi trắc nghiệm từ phiên đăng nhập hợp lệ của chính bạn trên **code.ptit.edu.vn** hoặc **db.ptit.edu.vn** trên trình duyệt, sau đó chuyển sang **định dạng JSON chuẩn (`version: "1.0"`)** của STCode Local và nhập vào ứng dụng.

> **Lưu ý an toàn & bảo mật:** STCode Local **không** lưu trữ mật khẩu PTIT, **không** tự động đăng nhập thay người dùng và **không** vượt qua cơ chế xác thực của cổng đào tạo. Mọi dữ liệu cá nhân bổ sung đều do chính bạn chủ động lưu từ phiên trình duyệt đang đăng nhập và nhập cục bộ vào SQLite (`data/stcode.db`).

---

## 1. Cấu trúc gói JSON chuẩn (`version: "1.0"`)

Bộ nhập dữ liệu (`POST /api/import` hoặc CLI `cargo run -- import <path>`) chấp nhận một tệp JSON UTF-8 duy nhất có thể chứa bất kỳ tổ hợp nào của 4 mảng tùy chọn sau (`courses`, `sql_datasets`, `problems`, `quiz_questions`). Tất cả thao tác nhập đều là **UPSERT lũy đẳng** (nhập lại nhiều lần sẽ cập nhật theo `slug` / `code` / `question_code`, không gây trùng lặp).

```json
{
  "version": "1.0",
  "sql_datasets": [
    {
      "slug": "my_custom_db",
      "name": "Tên bộ dữ liệu SQL",
      "description": "Mô tả ngắn các bảng",
      "schema_json": {
        "tables": [
          {
            "name": "SINHVIEN",
            "description": "Danh sách sinh viên",
            "columns": [
              { "name": "MaSV", "type": "VARCHAR(15)", "pk": true, "nullable": false, "fk": null, "note": "Khóa chính" },
              { "name": "HoTen", "type": "NVARCHAR(100)", "pk": false, "nullable": false, "fk": null, "note": "NOT NULL" }
            ]
          }
        ]
      },
      "tsql_setup_sql": "CREATE TABLE SINHVIEN (...); INSERT INTO SINHVIEN VALUES (...);",
      "mysql_setup_sql": "CREATE TABLE SINHVIEN (...); INSERT INTO SINHVIEN VALUES (...);"
    }
  ],
  "problems": [
    {
      "code": "PY99001",
      "subject": "python",
      "title": "Tên bài tập lập trình",
      "topic": "Xâu ký tự",
      "subtopic": "Chuẩn hóa",
      "difficulty": "easy",
      "statement_md": "### Đề bài\nNội dung đề bài Markdown...",
      "time_limit_ms": 2000,
      "memory_limit_mb": 128,
      "input_mode": "stdin",
      "input_filename": null,
      "reference_solution": "print(input().strip())",
      "reference_lang": "python",
      "source": "personal_export",
      "test_cases": [
        {
          "idx": 1,
          "input_data": "Hello PTIT\n",
          "expected_output": "Hello PTIT\n",
          "is_sample": true,
          "is_generated": false,
          "order_sensitive": true
        }
      ]
    },
    {
      "code": "SQL-CUSTOM-01",
      "subject": "sql",
      "title": "Liệt kê sinh viên theo lớp",
      "topic": "Truy vấn SELECT",
      "subtopic": "WHERE & ORDER BY",
      "difficulty": "easy",
      "statement_md": "Viết câu lệnh SQL liệt kê `MaSV, HoTen`...",
      "input_mode": "sql",
      "sql_type": "SELECT",
      "sql_dataset_slug": "university_ptit",
      "sql_verify_sql": null,
      "supported_dialects": ["tsql", "mysql"],
      "reference_solution": "SELECT MaSV, HoTen FROM SINHVIEN ORDER BY MaSV;",
      "reference_lang": "tsql",
      "source": "personal_export",
      "test_cases": [
        {
          "idx": 1,
          "input_data": "",
          "expected_output": {
            "columns": ["MaSV", "HoTen"],
            "rows": [["B22DCCN001", "Nguyen Minh Anh"]]
          },
          "is_sample": true,
          "is_generated": false,
          "order_sensitive": true
        }
      ]
    }
  ],
  "quiz_questions": [
    {
      "question_code": "SQL-MY-0001",
      "subject": "sql",
      "chapter": "Chương 5: Phụ thuộc hàm, Bao đóng & Chuẩn hóa 1NF-BCNF",
      "difficulty": "medium",
      "prompt_md": "Cho lược đồ quan hệ R(A, B, C, D) và tập phụ thuộc hàm F = {A -> B, B -> C}. Khóa của R là gì?",
      "code_snippet": null,
      "options": ["A", "AB", "AD", "BD"],
      "correct_answers": [2],
      "explanation_md": "Vì D không xuất hiện ở vế phải nên D thuộc mọi khóa. Ta có (AD)+ = {A, D, B, C} = R.",
      "multi_select": false
    }
  ]
}
```

### Lưu ý quan trọng cho bài tập Java đọc file & bài tập SQL DML/DDL
- **Java đọc file (`DATA.in`, `SV.in`, `VANBAN.in`...):** Đặt `"input_mode": "file"` và `"input_filename": "DATA.in"`. Bộ chấm Java sẽ tự động ghi nội dung `test_cases[i].input_data` ra đúng tên file đó trong thư mục sandbox trước khi chạy `java`.
- **SQL dạng `INSERT` / `UPDATE` / `DELETE` / `CREATE` / `ALTER`:** Bắt buộc cung cấp `"sql_verify_sql"` (câu lệnh `SELECT ... ORDER BY ...` chuẩn ANSI chạy được trên cả T-SQL và MySQL). Bộ chấm sẽ chạy lệnh của người dùng trước, sau đó chạy `sql_verify_sql` và so sánh bảng kết quả với `test_cases[0].expected_output`.
- **Trắc nghiệm (`quiz_questions`):** `correct_answers` là mảng chỉ số **bắt đầu từ 0** (`0` = đáp án A, `1` = đáp án B, `2` = C, `3` = D). Nếu có từ 2 đáp án đúng trở lên, đặt `"multi_select": true`.

---

## 2. Cách xuất bài tập từ phiên trình duyệt `code.ptit.edu.vn`

1. Mở trình duyệt đã đăng nhập `code.ptit.edu.vn` và truy cập vào trang chi tiết một bài tập bạn muốn lưu (ví dụ `PY01001` hoặc `J07001`).
2. Nhấn **F12** mở DevTools -> tab **Console** và chạy đoạn snippet chỉ đọc DOM cục bộ trên trang hiện tại:

```javascript
(() => {
  const code = location.pathname.split('/').filter(Boolean).pop() || 'CUSTOM01';
  const title = document.querySelector('h1, .submit__nav p, .problem-title')?.innerText?.trim() || code;
  const bodyEl = document.querySelector('.submit__des, .problem-content, main');
  const statement_md = bodyEl ? bodyEl.innerText.trim() : '';

  const rows = [...document.querySelectorAll('table tr')].slice(1);
  const test_cases = rows.map((tr, idx) => {
    const tds = [...tr.querySelectorAll('td')];
    return {
      idx: idx + 1,
      input_data: (tds[0]?.innerText || '').trim() + '\n',
      expected_output: (tds[1]?.innerText || '').trim() + '\n',
      is_sample: true,
      is_generated: false,
      order_sensitive: true
    };
  }).filter(tc => tc.expected_output.trim().length > 0);

  const isJava = /^J\d|^CHELLO|^HELLO/i.test(code);
  const fileMatch = statement_md.match(/\b([A-Z0-9_]+\.(?:in|txt))\b/);

  const bundle = {
    version: '1.0',
    problems: [{
      code,
      subject: isJava ? 'java' : 'python',
      title,
      topic: 'Nhập cá nhân',
      subtopic: 'CodePTIT',
      difficulty: 'medium',
      statement_md,
      time_limit_ms: 2000,
      memory_limit_mb: 128,
      input_mode: fileMatch ? 'file' : 'stdin',
      input_filename: fileMatch ? fileMatch[1] : null,
      reference_solution: '',
      reference_lang: isJava ? 'java' : 'python',
      source: 'personal_browser_export',
      test_cases
    }]
  };

  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${code}.json`;
  a.click();
  console.log('Đã xuất bundle cho bài:', code, 'số sample test:', test_cases.length);
})();
```

3. File `<CODE>.json` sẽ tự động tải về máy. Bạn có thể mở chỉnh sửa nhanh (thêm lời giải tham khảo `reference_solution` của chính bạn nếu muốn) rồi nhập thẳng vào STCode Local.

---

## 3. Cách xuất câu hỏi SQL / Trắc nghiệm từ phiên trình duyệt `db.ptit.edu.vn`

### 3.1. Xuất câu hỏi thực hành SQL (`SELECT` / `UPDATE` / `INSERT` / `DELETE`)
Khi đang mở chi tiết câu hỏi trong bài thực hành trên `db.ptit.edu.vn`:
1. Mở DevTools (**F12**) -> tab **Network**, tải lại trang hoặc chọn câu hỏi, tìm response JSON chứa thông tin câu hỏi (`questionCode`, `title`, `content`, `type`).
2. Sao chép nội dung JSON đó (hoặc dùng nút *Copy response*) lưu thành file `raw_sql_question.json`.
3. Chuyển sang định dạng bundle chuẩn STCode bằng cách gắn `sql_dataset_slug` tương ứng (ví dụ `"library_ptit"` nếu dùng lược đồ `AUTHOR/GENRE/BOOK/BOOKCOPY/MEMBER/LOAN/LOANITEM`), điền `reference_solution`, `sql_verify_sql` (nếu là `INSERT`/`UPDATE`/`DELETE`) và `test_cases[0].expected_output` dạng `{"columns":[...],"rows":[[...]]}`.

### 3.2. Xuất câu hỏi trắc nghiệm từ trang ôn tập / kết quả bài làm
Khi đang xem trang review câu hỏi trắc nghiệm của bản thân trên trình duyệt, bạn có thể lưu thành mảng `quiz_questions` với đúng 9 trường chuẩn:

```json
{
  "version": "1.0",
  "quiz_questions": [
    {
      "question_code": "SQL-CUSTOM-001",
      "subject": "sql",
      "chapter": "Chương 8: JOIN, Aggregate & Subquery",
      "difficulty": "medium",
      "prompt_md": "Nội dung câu hỏi...",
      "code_snippet": "SELECT DeptID, COUNT(*) FROM EMPLOYEES GROUP BY DeptID HAVING COUNT(*) > 2;",
      "options": ["Đáp án A", "Đáp án B", "Đáp án C", "Đáp án D"],
      "correct_answers": [1],
      "explanation_md": "Giải thích chi tiết...",
      "multi_select": false
    }
  ]
}
```

---

## 4. Cách nhập dữ liệu vào STCode Local

Bạn có **2 cách** để nhập file `.json` đã tạo:

### Cách 1: Nhập trực tiếp trên giao diện Web (Khuyên dùng)
1. Khởi động STCode Local bằng `.\start.ps1` và truy cập `http://127.0.0.1:8080/data`.
2. Kéo thả file `.json` vào khung **Nhập gói dữ liệu JSON** (hoặc bấm chọn tệp).
3. Nhấn **Nhập dữ liệu**. Hệ thống sẽ hiển thị báo cáo chi tiết số lượng khóa học, bài tập, bộ dữ liệu SQL và câu hỏi trắc nghiệm đã được thêm mới hoặc cập nhật.

### Cách 2: Nhập bằng dòng lệnh (CLI / PowerShell)
Phù hợp khi bạn muốn nhập cùng lúc cả một thư mục chứa nhiều file `.json`:

```powershell
# Nhập 1 file cụ thể
cd c:\Code\Personal\stcode-local\backend
cargo run -- import ..\data\seed\sql_quiz_bank.json

# Hoặc nhập toàn bộ thư mục chứa nhiều file JSON
cargo run -- import C:\path\to\my_exports\
```

Hoặc gửi trực tiếp qua HTTP API bằng PowerShell:

```powershell
Invoke-RestMethod -Uri "http://127.0.0.1:8080/api/import" `
  -Method Post `
  -ContentType "application/json; charset=utf-8" `
  -InFile "C:\path\to\my_export.json"
```

---

## 5. Sao lưu (Export) toàn bộ dữ liệu hiện tại

Tại trang `/data`, nhấn **Xuất bản sao lưu JSON** (hoặc gọi `GET http://127.0.0.1:8080/api/export`) để tải xuống toàn bộ dữ liệu đang có trong `data/stcode.db` nhằm sao lưu hoặc chuyển sang máy tính khác.
