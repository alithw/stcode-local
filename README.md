# STCode Local

Nền tảng học tập và chấm bài cục bộ (Python, Java OOP, T-SQL, MySQL/MariaDB và ngân hàng trắc nghiệm).

## 1. Cài đặt toàn bộ môi trường (1 lệnh duy nhất)

Cho người mới clone dự án về máy Windows:

```powershell
.\setup.ps1
```

(Hoặc chạy `setup.bat` từ Command Prompt.)

Lệnh `.\setup.ps1` sẽ tự động:
1. Kiểm tra và cài đặt qua `winget` các công cụ còn thiếu: **Rust (`cargo`/`rustup`)**, **Node.js LTS**, **pnpm**, **Python 3**, **JDK 17 (`javac`/`java`)**, **sqlcmd**.
2. Tải và cài đặt **Portable MariaDB 11.4.14** vào `runtime/mariadb/`, khởi tạo data directory mới nếu chưa có và chạy kiểm tra kết nối trên cổng `3307`.
3. Kiểm tra SQL Server (`localhost`, `localhost\SQLEXPRESS`, `(localdb)\MSSQLLocalDB`) và tự động tạo database `stcode_sandbox` nếu kết nối được.
   - Nếu máy chưa có SQL Server và muốn cài tự động SQL Server 2022 Express: chạy `.\setup.ps1 -InstallSqlServer`.
4. Cài đặt thư viện frontend và build `frontend/dist` (`pnpm install && pnpm build`).
5. Biên dịch backend Rust (`cargo build`, hoặc thêm `-Release` để build tối ưu).
6. Khởi tạo SQLite database mới tại `data/stcode.db`, chạy migrations và tự động nạp toàn bộ dữ liệu gốc từ `data/seed/`.

### Tùy chọn hữu ích của `setup.ps1`
- `.\setup.ps1 -Release` — Build backend ở chế độ release.
- `.\setup.ps1 -ResetDb` — Xóa `data/stcode.db*` hiện tại và tạo lại database trắng + seed lại từ `data/seed/`.
- `.\setup.ps1 -InstallSqlServer` — Tự động cài SQL Server 2022 Express qua `winget` nếu máy chưa có SQL Server.

## 2. Khởi chạy ứng dụng

```powershell
.\start.ps1
```

Sau đó mở trình duyệt tại `http://127.0.0.1:8080`.

> **Tự động khởi tạo database cho người mới:** Ngay cả khi chạy trực tiếp `cargo run -- serve` (hoặc `stcode-backend.exe`) mà chưa có `data/stcode.db`, backend sẽ tự động tạo file SQLite mới, chạy migrations và nạp dữ liệu từ `data/seed/` nếu database đang trống. Tương tự, `runtime/mariadb/start_mariadb.ps1` tự động chạy `mariadb-install-db.exe` khi chưa có `runtime/mariadb/data/mysql`, và `start.ps1` tự động tạo `stcode_sandbox` trên SQL Server nếu chưa tồn tại.

## 3. Chạy kiểm thử (Backend Integration Tests)

```powershell
cd backend
cargo test
```
