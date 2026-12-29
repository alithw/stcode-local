# STCode Local

Nền tảng học lập trình, thực hành SQL và chấm bài tự động chạy hoàn toàn **cục bộ (offline)** cho sinh viên CNTT — hỗ trợ **Python**, **Java OOP**, **SQL (MySQL/MariaDB & SQL Server T-SQL)**, **Cấu trúc dữ liệu & Giải thuật (DSA đa ngôn ngữ: C11, C++17, Python 3, Java, JavaScript, Go, Rust)** và **ngân hàng trắc nghiệm**.

---

## Nội dung đi kèm (tự động nạp khi khởi tạo)

| Hạng mục | Chi tiết |
| :--- | :--- |
| **Khóa học có lộ trình** | **4 khóa** · **47 chương** · **193 bài học** · **493 câu kiểm tra nhanh** (Python: 12 chương / 48 bài / 87 câu; Java OOP: 11 chương / 46 bài / 91 câu; SQL Zero-to-Hero: 12 chương / 51 bài / 199 câu kèm sơ đồ ER/Schema SVG offline; **DSA (C/C++17): 12 chương / 48 bài / 116 câu kèm 19 sơ đồ thuật toán SVG offline & 124 bài gắn sẵn**) |
| **Ngân hàng bài tập chấm tự động** | **1.206 bài** · **20.235 test case** (Python: 340 bài / 6.767 test; Java OOP: 337 bài / 6.632 test; SQL: 166 bài / 1.138 test gồm 88 bài DB-Lab PTIT; **DSA: 363 bài / 5.698 test gồm 348 bài CodePTIT + 15 bài warmup `DSAW001`–`DSAW015`**) |
| **Ngân hàng trắc nghiệm** | **944 câu hỏi** (SQL: 572 · DSA: 144 · Python: 120 · Java OOP: 108) chia theo chương, có giải thích chi tiết, đánh dấu câu khó, sổ tay câu sai và thi thử random |
| **SQL Lab tương tác** | **5 bộ CSDL mẫu** chạy trực tiếp cả **T-SQL** và **MySQL/MariaDB**, hiển thị schema bảng/cột và lưới kết quả có sắp xếp |

> **Nguồn bộ bài tập DSA:** 348 bài tập CodePTIT DSA trong `data/seed/problems_dsa.json` (kèm 26 hình minh họa offline tại `frontend/public/problem-images/dsa/`) được tổng hợp từ các kho lưu trữ công khai không cần xác thực bằng `tools/build_dsa_bank.py` và kiểm chứng đa-oracle bằng `tools/oracle_dsa_testgen.py` (`g++ -O2 -std=gnu++17`, chuẩn hóa output khớp 1:1 với backend Rust).

---

## Tính năng chính

- **Máy chấm đa ngôn ngữ tốc độ cao chuẩn OJ (kiểu CodePTIT):**
  - **C (`gcc -O2 -std=gnu11 -lm`), C++17 (`g++ -O2 -std=gnu++17`), Go (`go build`), Rust (`rustc -O --edition 2021`), JavaScript (`node --check` + `--max-old-space-size`):** Chạy qua runner thống nhất `native.rs` với Win32 Job Object giới hạn commit memory cứng (`+16 MB` headroom cho C/C++/Rust, `+48 MB` cho Go/Node), `ProcessProbe` lấy mẫu peak memory mỗi `8 ms`, bắt chặt `CE` / `TLE` / `MLE` / `RE` / `WA` / `AC`, dừng ngay khi gặp `TLE`/`MLE` đầu tiên, hỗ trợ `stdin`, `file` (`DATA.in`), `multi_file`, `preset_files` và so sánh `order_sensitive`. Tự động trả về `CE` kèm gợi ý cài đặt nếu máy chưa có compiler/runtime tùy chọn (ví dụ Go); trên Windows thiếu MSVC `link.exe`, Rust judge tự fallback sang `+stable-x86_64-pc-windows-gnu` nếu đã cài.
  - **Kiểm soát ngôn ngữ theo từng bài (`allowed_languages`):** Migration `007_allowed_languages.sql` lưu danh sách ngôn ngữ hợp lệ (chuẩn hóa alias `c++`/`cxx` → `cpp`, `py`/`python3` → `python`, `js`/`node`/`nodejs` → `javascript`, `golang` → `go`, `rs` → `rust`, `t-sql`/`mssql` → `tsql`, `mariadb` → `mysql`). Mặc định bài `dsa` mở cả **7 ngôn ngữ** (`cpp`, `c`, `python`, `java`, `javascript`, `go`, `rust`), còn `python`/`java`/`sql` tự giới hạn đúng ngôn ngữ môn học (kể cả hàng dữ liệu cũ có `allowed_languages_json = '[]'`).
  - **Python 3:** Persistent bytecode worker kết hợp luồng đọc file `sys.stdin` không chiếm RAM IPC và Win32 Job Object giới hạn bộ nhớ cứng; đo thời gian theo chuẩn `X.XXs` và bộ nhớ `XX.X MB`, bắt chặt `TLE` / `MLE`.
  - **Java 17–25 (OOP):** Single-JVM cô lập từng test qua `URLClassLoader` (hỗ trợ multi-class, đọc file `DATA.in`, `Locale.US`, tương thích cả JDK 17–23 lẫn JDK 24/25+ không còn `SecurityManager` qua standalone fallback cho `System.exit`), giới hạn heap `-Xmx` + đo đỉnh heap bằng `MemoryPoolMXBean`.
  - **SQL:** Chấm song song có giới hạn trên MariaDB ephemeral database (`127.0.0.1:3307`) và SQL Server (`stcode_sandbox`), hỗ trợ cả `SELECT` lẫn DDL/DML (`CREATE`, `ALTER`, `INSERT`, `UPDATE`, `DELETE`).
- **Trình soạn thảo thông minh (Monaco IDE):**
  - Tự động gợi ý từ khóa, hàm/biến cục bộ, STL C++17 (`<bits/stdc++.h>`, `fastio`, `vector`, `queue`, `priority_queue`, `sort`...) và tên bảng/cột SQL theo ngữ cảnh; kiểm tra ngoặc & header C-family.
  - Bộ chuyển ngôn ngữ trực tiếp ngay trên thanh công cụ cho bài đa ngôn ngữ (`C++17`, `C11`, `Python 3`, `Java`, `JavaScript`, `Go`, `Rust`), tự lưu bản nháp riêng theo từng cặp `(mã bài, ngôn ngữ)`.
  - Hỗ trợ **Mở file** từ máy tính hoặc **kéo-thả** file mã nguồn (`.c`, `.h`, `.cpp`, `.cc`, `.cxx`, `.hpp`, `.py`, `.java`, `.js`, `.mjs`, `.cjs`, `.go`, `.rs`, `.sql`, `.txt`) trực tiếp vào editor.
  - Phím tắt nhanh: `Ctrl+Enter` (chạy thử), `Ctrl+Shift+Enter` (nộp bài), `Ctrl+K` (tìm nhanh toàn hệ thống), `Alt+←` / `Alt+→` (chuyển bài trước/sau).
- **Trải nghiệm học tập tập trung:**
  - Luyện tập tách màn hình chọn môn (**Python**, **Java OOP**, **SQL**, **CTDL & GT**), lọc theo chủ đề/độ khó/trạng thái và tùy chọn hiển thị `20 / 50 / 100 / Tất cả` bài.
  - Trắc nghiệm kiểm tra nhanh trong bài học tự động lưu đáp án và trạng thái hoàn thành; xem lời giải mẫu kèm phân tích từng bước (bao gồm walkthrough cho C/C++/JS/Go/Rust) & gợi ý ngay trong đề bài.
  - Lịch sử nộp bài hiển thị thời gian (`X.XXs`), bộ nhớ (`XX.X MB`), ngôn ngữ chuẩn hóa, kết quả và hộp thoại xem nhanh mã nguồn (`Mã`).
- **Quản lý dữ liệu linh hoạt:** Hỗ trợ nhập/xuất gói dữ liệu JSON tại trang **Dữ liệu** và tự động tạo SQLite database mới cho máy vừa clone.

---

## 1. Cài đặt môi trường (1 lệnh duy nhất trên Windows)

Sau khi clone dự án, mở PowerShell tại thư mục gốc và chạy:

```powershell
.\setup.ps1
```

*(Hoặc chạy `setup.bat` từ Command Prompt.)*

`setup.ps1` sẽ tự động thực hiện:
1. Kiểm tra và cài qua `winget` các công cụ cốt lõi còn thiếu: **Rust (`cargo`/`rustup`)**, **Node.js LTS**, **pnpm**, **Python 3**, **OpenJDK 17+ (`javac`/`java`)**, **sqlcmd**; đồng thời kiểm tra các toolchain **tùy chọn** cho máy chấm DSA đa ngôn ngữ (`gcc`, `g++`, `node`, `rustc`, `go`) và in cảnh báo kèm lệnh cài đặt nếu thiếu (không làm fail quá trình setup).
2. Tải và cài đặt **Portable MariaDB 11.4.14** vào `runtime/mariadb/`, khởi tạo thư mục dữ liệu và kiểm tra cổng `3307`.
3. Kiểm tra SQL Server (`localhost`, `localhost\SQLEXPRESS`, `(localdb)\MSSQLLocalDB`) và tự tạo database `stcode_sandbox` nếu kết nối được.
4. Cài đặt gói frontend và build `frontend/dist` (`pnpm install && pnpm build`).
5. Biên dịch backend Rust (`cargo build`, tự động fallback sang `cargo +stable-x86_64-pc-windows-gnu build` nếu máy Windows thiếu MSVC `link.exe` nhưng có sẵn MSYS2 `gcc` + toolchain GNU).
6. Khởi tạo SQLite database tại `data/stcode.db`, chạy migrations (`001`–`007`) và nạp toàn bộ dữ liệu mẫu từ `data/seed/`.

### Cài thêm compiler/runtime tùy chọn cho DSA đa ngôn ngữ (Windows)

- **C / C++17 (`gcc`, `g++`):** MSYS2 UCRT64 (`pacman -S mingw-w64-ucrt-x86_64-gcc`) hoặc `winget install BrechtSanders.WinLibs.POSIX.UCRT` (thêm `C:\msys64\ucrt64\bin` vào `PATH`).
- **Go (`go`):** `winget install GoLang.Go` (khởi động lại terminal sau khi cài).
- **Rust (`rustc`):** `winget install Rustlang.Rustup`. Nếu máy không cài Visual Studio C++ Build Tools (`link.exe`), chạy `rustup toolchain install stable-x86_64-pc-windows-gnu` (hoặc đặt làm mặc định `rustup default stable-x86_64-pc-windows-gnu`).

### Các tùy chọn của `setup.ps1`

| Lệnh | Tác dụng |
| :--- | :--- |
| `.\setup.ps1 -Release` | Biên dịch backend Rust ở chế độ `--release` tối ưu |
| `.\setup.ps1 -ResetDb` | Xóa `data/stcode.db*` cũ, tạo database trắng và seed lại toàn bộ từ `data/seed/` |
| `.\setup.ps1 -InstallSqlServer` | Tự động cài thêm **SQL Server 2022 Express** qua `winget` nếu máy chưa có |

---

## 2. Khởi chạy ứng dụng

```powershell
.\start.ps1
```

Sau khi khởi động xong, mở trình duyệt tại **`http://127.0.0.1:8080`**.

### Các tùy chọn của `start.ps1`
- `-Port <số>` — Cổng HTTP của ứng dụng (mặc định `8080`).
- `-MariaDbPort <số>` — Cổng của MariaDB portable (mặc định `3307`).
- `-Release` — Dùng bản build `backend/target/release/stcode-backend.exe`.
- `-SkipSeed` — Bỏ qua bước kiểm tra seed khi khởi động.

> **Tự động khởi tạo cho người dùng mới:** File `data/stcode.db` không được lưu trên Git. Khi chạy lần đầu (kể cả chạy trực tiếp `stcode-backend.exe serve`), backend sẽ tự động tạo file SQLite, chạy toàn bộ migrations (`001`–`007`) và nạp dữ liệu từ `data/seed/`. MariaDB portable cũng tự khởi tạo data directory nếu chưa có.

---

## 3. Kiến trúc & Cấu trúc thư mục

| Thành phần | Công nghệ |
| :--- | :--- |
| **Backend** | Rust · Axum 0.7 · Tokio · SQLx 0.9 (SQLite WAL) · Win32 Job Object FFI |
| **Frontend** | React 19 · TypeScript · Vite 6 · Tailwind CSS · Monaco Editor · KaTeX · Highlight.js |
| **Runtime chấm bài** | GCC 11 / G++ 17 · Python 3 · OpenJDK 17–25 · Node.js · Go · Rust · Portable MariaDB 11.4 · SQL Server (`sqlcmd`) |

```text
stcode-local/
├── backend/
│   ├── migrations/          # SQLite schema migrations (001 -> 007)
│   ├── src/
│   │   ├── judge/           # Máy chấm native (C/C++/JS/Go/Rust), Python, Java, SQL & Win32 limits
│   │   ├── routes/          # REST API (courses, problems, judge, quiz, sql_lab, data, health)
│   │   ├── db.rs            # Khởi tạo SQLite & auto-seed
│   │   └── importer.rs      # Nhập/xuất JSON bundle (gồm allowed_languages)
│   └── tests/               # Integration tests (API + máy chấm đa ngôn ngữ)
├── frontend/
│   ├── public/
│   │   └── problem-images/dsa/ # 26 hình minh họa offline cho bài tập DSA
│   └── src/
│       ├── components/      # Monaco IDE, CodeRunnerPanel, ProblemStatementView, DiagramRenderer...
│       ├── lib/             # IntelliSense analyzer, code walkthrough, formatters
│       └── pages/           # Dashboard, Courses, Lesson, Practice, Workspace, SQL Lab, Quiz, Data
├── data/
│   └── seed/                # Khóa học (4), bài tập (Python/Java/SQL/DSA + warmups), datasets & trắc nghiệm
├── tools/
│   ├── build_dsa_bank.py    # Thu thập, làm sạch & chuẩn hóa 348 đề bài DSA công khai
│   └── oracle_dsa_testgen.py # Sinh test đa-oracle & kiểm chứng g++ -O2 -std=gnu++17
├── runtime/                 # MariaDB portable & sandbox tạm (gitignored)
├── setup.ps1 / setup.bat    # Script cài đặt 1 lệnh
└── start.ps1                # Script khởi chạy ứng dụng
```

---

## 4. Biến môi trường cấu hình (tùy chọn)

| Biến | Mặc định | Mô tả |
| :--- | :--- | :--- |
| `STCODE_HOST` | `127.0.0.1` | Địa chỉ bind HTTP server |
| `STCODE_PORT` | `8080` | Cổng HTTP server |
| `STCODE_DB` | `data/stcode.db` | Đường dẫn file SQLite |
| `STCODE_SEED_DIR` | `data/seed` | Thư mục chứa file seed JSON |
| `STCODE_MARIADB_HOST` | `127.0.0.1` | Host MariaDB |
| `STCODE_MARIADB_PORT` | `3307` | Cổng MariaDB |
| `STCODE_MSSQL_SERVER` | `localhost` | Instance SQL Server |
| `STCODE_MSSQL_DB` | `stcode_sandbox` | Tên database sandbox cho T-SQL |

---

## 5. Phát triển & Kiểm thử

```powershell
# Chạy frontend dev server (hot-reload)
pnpm --dir frontend dev

# Kiểm tra kiểu TypeScript và build production frontend
pnpm --dir frontend build

# Chạy toàn bộ unit & integration tests của backend (chạy trong PowerShell UTF-8)
cargo test --manifest-path backend/Cargo.toml -- --test-threads=2

# Windows không có MSVC link.exe (dùng toolchain GNU kèm MSYS2 GCC):
cargo +stable-x86_64-pc-windows-gnu test --manifest-path backend/Cargo.toml -- --test-threads=2
```
