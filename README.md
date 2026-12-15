# STCode Local

Nền tảng học lập trình, thực hành SQL và chấm bài tự động chạy hoàn toàn **cục bộ (offline)** cho sinh viên CNTT — hỗ trợ **Python**, **Java OOP**, **SQL (MySQL/MariaDB & SQL Server T-SQL)** và **ngân hàng trắc nghiệm**.

---

## Nội dung đi kèm (tự động nạp khi khởi tạo)

| Hạng mục | Chi tiết |
| :--- | :--- |
| **Khóa học có lộ trình** | **3 khóa** · **35 chương** · **145 bài học** · **377 câu kiểm tra nhanh** (Python: 12 chương / 48 bài; Java OOP: 11 chương / 46 bài; SQL Zero-to-Hero: 12 chương / 51 bài kèm sơ đồ ER/Schema SVG offline) |
| **Ngân hàng bài tập chấm tự động** | **843 bài** · **12.996 test case** (Python: 340 bài / 6.634 test; Java OOP: 337 bài / 6.118 test; SQL: 166 bài / 244 test gồm 88 bài DB-Lab PTIT) |
| **Ngân hàng trắc nghiệm** | **800 câu hỏi** (SQL: 572 · Python: 120 · Java OOP: 108) chia theo chương, có giải thích chi tiết, đánh dấu câu khó, sổ tay câu sai và thi thử random |
| **SQL Lab tương tác** | **5 bộ CSDL mẫu** chạy trực tiếp cả **T-SQL** và **MySQL/MariaDB**, hiển thị schema bảng/cột và lưới kết quả có sắp xếp |

---

## Tính năng chính

- **Máy chấm tốc độ cao chuẩn OJ (kiểu CodePTIT):**
  - **Python 3:** Persistent bytecode worker kết hợp luồng đọc file `sys.stdin` không chiếm RAM IPC và Win32 Job Object giới hạn bộ nhớ cứng; đo thời gian theo chuẩn `X.XXs` và bộ nhớ `XX.X MB`, bắt chặt `TLE` / `MLE`.
  - **Java 17 (OOP):** Single-JVM cô lập từng test qua `URLClassLoader` (hỗ trợ multi-class, đọc file `DATA.in`, `Locale.US`, chặn `System.exit`), giới hạn heap `-Xmx` + đo đỉnh heap bằng `MemoryPoolMXBean`.
  - **SQL:** Chấm song song có giới hạn trên MariaDB ephemeral database (`127.0.0.1:3307`) và SQL Server (`stcode_sandbox`), hỗ trợ cả `SELECT` lẫn DDL/DML (`CREATE`, `ALTER`, `INSERT`, `UPDATE`, `DELETE`).
- **Trình soạn thảo thông minh (Monaco IDE):**
  - Tự động gợi ý từ khóa, hàm/biến cục bộ và tên bảng/cột SQL theo ngữ cảnh.
  - Hỗ trợ **Mở file** từ máy tính hoặc **kéo-thả** file mã nguồn (`.py`, `.java`, `.sql`, `.txt`) trực tiếp vào editor; tự động lưu cục bộ theo từng bài.
  - Phím tắt nhanh: `Ctrl+Enter` (chạy thử), `Ctrl+Shift+Enter` (nộp bài), `Ctrl+K` (tìm nhanh toàn hệ thống), `Alt+←` / `Alt+→` (chuyển bài trước/sau).
- **Trải nghiệm học tập tập trung:**
  - Luyện tập tách màn hình chọn môn dạng danh sách, bên trong chọn môn qua dropdown, lọc theo chủ đề/độ khó/trạng thái và tùy chọn hiển thị `20 / 50 / 100 / Tất cả` bài.
  - Trắc nghiệm kiểm tra nhanh trong bài học tự động lưu đáp án và trạng thái hoàn thành; xem lời giải mẫu kèm phân tích từng bước & gợi ý ngay trong đề bài.
  - Lịch sử nộp bài hiển thị thời gian (`X.XXs`), bộ nhớ (`XX.X MB`), kết quả và hộp thoại xem nhanh mã nguồn (`Mã`).
- **Quản lý dữ liệu linh hoạt:** Hỗ trợ nhập/xuất gói dữ liệu JSON tại trang **Dữ liệu** và tự động tạo SQLite database mới cho máy vừa clone.

---

## 1. Cài đặt môi trường (1 lệnh duy nhất trên Windows)

Sau khi clone dự án, mở PowerShell tại thư mục gốc và chạy:

```powershell
.\setup.ps1
```

*(Hoặc chạy `setup.bat` từ Command Prompt.)*

`setup.ps1` sẽ tự động thực hiện:
1. Kiểm tra và cài qua `winget` các công cụ còn thiếu: **Rust (`cargo`/`rustup`)**, **Node.js LTS**, **pnpm**, **Python 3**, **OpenJDK 17 (`javac`/`java`)**, **sqlcmd**.
2. Tải và cài đặt **Portable MariaDB 11.4.14** vào `runtime/mariadb/`, khởi tạo thư mục dữ liệu và kiểm tra cổng `3307`.
3. Kiểm tra SQL Server (`localhost`, `localhost\SQLEXPRESS`, `(localdb)\MSSQLLocalDB`) và tự tạo database `stcode_sandbox` nếu kết nối được.
4. Cài đặt gói frontend và build `frontend/dist` (`pnpm install && pnpm build`).
5. Biên dịch backend Rust (`cargo build`).
6. Khởi tạo SQLite database tại `data/stcode.db`, chạy migrations và nạp toàn bộ dữ liệu mẫu từ `data/seed/`.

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

> **Tự động khởi tạo cho người dùng mới:** File `data/stcode.db` không được lưu trên Git. Khi chạy lần đầu (kể cả chạy trực tiếp `stcode-backend.exe serve`), backend sẽ tự động tạo file SQLite, chạy toàn bộ migrations (`001`–`005`) và nạp dữ liệu từ `data/seed/`. MariaDB portable cũng tự khởi tạo data directory nếu chưa có.

---

## 3. Kiến trúc & Cấu trúc thư mục

| Thành phần | Công nghệ |
| :--- | :--- |
| **Backend** | Rust · Axum 0.7 · Tokio · SQLx 0.9 (SQLite WAL) · Win32 Job Object FFI |
| **Frontend** | React 19 · TypeScript · Vite 6 · Tailwind CSS · Monaco Editor · KaTeX · Highlight.js |
| **Runtime chấm bài** | Python 3 · OpenJDK 17 · Portable MariaDB 11.4 · SQL Server (`sqlcmd`) |

```text
stcode-local/
├── backend/
│   ├── migrations/          # SQLite schema migrations (001 -> 005)
│   ├── src/
│   │   ├── judge/           # Máy chấm Python, Java, SQL (MySQL/T-SQL) & Win32 limits
│   │   ├── routes/          # REST API (courses, problems, judge, quiz, sql_lab, data, health)
│   │   ├── db.rs            # Khởi tạo SQLite & auto-seed
│   │   └── importer.rs      # Nhập/xuất JSON bundle
│   └── tests/               # Integration tests (API + máy chấm)
├── frontend/
│   └── src/
│       ├── components/      # Monaco IDE, CodeRunnerPanel, ProblemStatementView, DiagramRenderer...
│       ├── lib/             # IntelliSense analyzer, code walkthrough, formatters
│       └── pages/           # Dashboard, Courses, Lesson, Practice, Workspace, SQL Lab, Quiz, Data
├── data/
│   └── seed/                # Dữ liệu khóa học, bài tập, test case, SQL datasets & trắc nghiệm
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
```
