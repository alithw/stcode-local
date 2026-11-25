import type { Difficulty, SqlDialect } from '../types/api';

export interface SqlLabChallenge {
  id: string;
  title: string;
  difficulty: Difficulty;
  sqlType: 'SELECT' | 'UPDATE' | 'DELETE' | 'INSERT';
  requirement: string;
  hint: string;
  starterSql: Record<SqlDialect, string>;
  sampleSql: Record<SqlDialect, string>;
  practiceCode?: string;
}

export const SQL_LAB_CHALLENGES: Record<string, SqlLabChallenge[]> = {
  library_ptit: [
    {
      id: 'lib-1',
      title: 'Sách xuất bản từ năm 2020 trở lại đây',
      difficulty: 'easy',
      sqlType: 'SELECT',
      requirement:
        'Liệt kê BookID, Title, PublicationYear của các đầu sách xuất bản từ năm 2020 trở đi, sắp xếp giảm dần theo năm xuất bản.',
      hint: 'Dùng bảng BOOK, lọc điều kiện PublicationYear >= 2020 và ORDER BY PublicationYear DESC.',
      starterSql: {
        tsql: `-- Đề #1 (T-SQL): Sách xuất bản từ năm 2020 trở lại đây\n-- Bảng: BOOK(BookID, Title, AuthorID, PublicationYear, ISBN, GenreID)\nSELECT BookID, Title, PublicationYear\nFROM BOOK\nWHERE /* viết điều kiện tại đây */\nORDER BY PublicationYear DESC;\n`,
        mysql: `-- Đề #1 (MySQL): Sách xuất bản từ năm 2020 trở lại đây\n-- Bảng: BOOK(BookID, Title, AuthorID, PublicationYear, ISBN, GenreID)\nSELECT BookID, Title, PublicationYear\nFROM BOOK\nWHERE /* viết điều kiện tại đây */\nORDER BY PublicationYear DESC;\n`,
      },
      sampleSql: {
        tsql: `SELECT BookID, Title, PublicationYear\nFROM BOOK\nWHERE PublicationYear >= 2020\nORDER BY PublicationYear DESC, BookID ASC;`,
        mysql: `SELECT BookID, Title, PublicationYear\nFROM BOOK\nWHERE PublicationYear >= 2020\nORDER BY PublicationYear DESC, BookID ASC;`,
      },
      practiceCode: 'SQL011',
    },
    {
      id: 'lib-2',
      title: 'Thông tin sách kèm tên tác giả và thể loại',
      difficulty: 'easy',
      sqlType: 'SELECT',
      requirement:
        'Hiển thị BookID, Title, AuthorName và GenreName cho từng đầu sách trong thư viện.',
      hint: 'Kết nối BOOK với AUTHOR qua AuthorID và với GENRE qua GenreID bằng INNER JOIN.',
      starterSql: {
        tsql: `-- Đề #2 (T-SQL): Sách kèm tên tác giả và thể loại\n-- Bảng: BOOK, AUTHOR, GENRE\nSELECT b.BookID, b.Title, a.AuthorName, g.GenreName\nFROM BOOK b\nJOIN AUTHOR a ON b.AuthorID = a.AuthorID\n-- JOIN GENRE ...\n`,
        mysql: `-- Đề #2 (MySQL): Sách kèm tên tác giả và thể loại\n-- Bảng: BOOK, AUTHOR, GENRE\nSELECT b.BookID, b.Title, a.AuthorName, g.GenreName\nFROM BOOK b\nJOIN AUTHOR a ON b.AuthorID = a.AuthorID\n-- JOIN GENRE ...\n`,
      },
      sampleSql: {
        tsql: `SELECT b.BookID, b.Title, a.AuthorName, g.GenreName\nFROM BOOK b\nINNER JOIN AUTHOR a ON b.AuthorID = a.AuthorID\nINNER JOIN GENRE g ON b.GenreID = g.GenreID\nORDER BY b.BookID ASC;`,
        mysql: `SELECT b.BookID, b.Title, a.AuthorName, g.GenreName\nFROM BOOK b\nINNER JOIN AUTHOR a ON b.AuthorID = a.AuthorID\nINNER JOIN GENRE g ON b.GenreID = g.GenreID\nORDER BY b.BookID ASC;`,
      },
      practiceCode: 'SQL024',
    },
    {
      id: 'lib-3',
      title: 'Số lượng đầu sách đã được mượn của mỗi tác giả',
      difficulty: 'medium',
      sqlType: 'SELECT',
      requirement:
        'Thống kê AuthorID, AuthorName và số đầu sách khác nhau đã từng được mượn (TotalBorrowedBooks) của mỗi tác giả, kể cả tác giả có 0 đầu sách được mượn.',
      hint: 'Dùng LEFT JOIN từ AUTHOR -> BOOK -> BOOKCOPY -> LOANITEM và COUNT(DISTINCT CASE WHEN li.LoanItemID IS NOT NULL THEN b.BookID END).',
      starterSql: {
        tsql: `-- Đề #3 (T-SQL): Số lượng đầu sách đã được mượn theo tác giả\n-- Gợi ý: LEFT JOIN AUTHOR -> BOOK -> BOOKCOPY -> LOANITEM\nSELECT a.AuthorID, a.AuthorName,\n       COUNT(DISTINCT CASE WHEN li.LoanItemID IS NOT NULL THEN b.BookID END) AS TotalBorrowedBooks\nFROM AUTHOR a\nLEFT JOIN BOOK b ON a.AuthorID = b.AuthorID\n-- Tiếp tục LEFT JOIN BOOKCOPY và LOANITEM\nGROUP BY a.AuthorID, a.AuthorName;\n`,
        mysql: `-- Đề #3 (MySQL): Số lượng đầu sách đã được mượn theo tác giả\n-- Gợi ý: LEFT JOIN AUTHOR -> BOOK -> BOOKCOPY -> LOANITEM\nSELECT a.AuthorID, a.AuthorName,\n       COUNT(DISTINCT CASE WHEN li.LoanItemID IS NOT NULL THEN b.BookID END) AS TotalBorrowedBooks\nFROM AUTHOR a\nLEFT JOIN BOOK b ON a.AuthorID = b.AuthorID\n-- Tiếp tục LEFT JOIN BOOKCOPY và LOANITEM\nGROUP BY a.AuthorID, a.AuthorName;\n`,
      },
      sampleSql: {
        tsql: `SELECT a.AuthorID, a.AuthorName,\n       COUNT(DISTINCT CASE WHEN li.LoanItemID IS NOT NULL THEN b.BookID END) AS TotalBorrowedBooks\nFROM AUTHOR a\nLEFT JOIN BOOK b ON a.AuthorID = b.AuthorID\nLEFT JOIN BOOKCOPY bc ON b.BookID = bc.BookID\nLEFT JOIN LOANITEM li ON bc.CopyID = li.CopyID\nGROUP BY a.AuthorID, a.AuthorName\nORDER BY TotalBorrowedBooks DESC, a.AuthorID ASC;`,
        mysql: `SELECT a.AuthorID, a.AuthorName,\n       COUNT(DISTINCT CASE WHEN li.LoanItemID IS NOT NULL THEN b.BookID END) AS TotalBorrowedBooks\nFROM AUTHOR a\nLEFT JOIN BOOK b ON a.AuthorID = b.AuthorID\nLEFT JOIN BOOKCOPY bc ON b.BookID = bc.BookID\nLEFT JOIN LOANITEM li ON bc.CopyID = li.CopyID\nGROUP BY a.AuthorID, a.AuthorName\nORDER BY TotalBorrowedBooks DESC, a.AuthorID ASC;`,
      },
      practiceCode: 'SQL-3054',
    },
    {
      id: 'lib-4',
      title: 'Các đầu sách chưa từng có bản sao nào được mượn',
      difficulty: 'medium',
      sqlType: 'SELECT',
      requirement:
        'Tìm BookID, Title của những đầu sách mà chưa từng có bất kỳ bản sao (BOOKCOPY) nào xuất hiện trong bảng LOANITEM.',
      hint: 'Dùng NOT EXISTS kiểm tra theo BookID qua BOOKCOPY JOIN LOANITEM.',
      starterSql: {
        tsql: `-- Đề #4 (T-SQL): Đầu sách chưa từng được mượn\nSELECT b.BookID, b.Title\nFROM BOOK b\nWHERE NOT EXISTS (\n    SELECT 1\n    FROM BOOKCOPY bc\n    JOIN LOANITEM li ON bc.CopyID = li.CopyID\n    WHERE /* liên kết với b.BookID */\n);\n`,
        mysql: `-- Đề #4 (MySQL): Đầu sách chưa từng được mượn\nSELECT b.BookID, b.Title\nFROM BOOK b\nWHERE NOT EXISTS (\n    SELECT 1\n    FROM BOOKCOPY bc\n    JOIN LOANITEM li ON bc.CopyID = li.CopyID\n    WHERE /* liên kết với b.BookID */\n);\n`,
      },
      sampleSql: {
        tsql: `SELECT b.BookID, b.Title\nFROM BOOK b\nWHERE NOT EXISTS (\n    SELECT 1\n    FROM BOOKCOPY bc\n    INNER JOIN LOANITEM li ON bc.CopyID = li.CopyID\n    WHERE bc.BookID = b.BookID\n)\nORDER BY b.BookID ASC;`,
        mysql: `SELECT b.BookID, b.Title\nFROM BOOK b\nWHERE NOT EXISTS (\n    SELECT 1\n    FROM BOOKCOPY bc\n    INNER JOIN LOANITEM li ON bc.CopyID = li.CopyID\n    WHERE bc.BookID = b.BookID\n)\nORDER BY b.BookID ASC;`,
      },
      practiceCode: 'SQL-3053',
    },
    {
      id: 'lib-5',
      title: 'Thành viên mượn sách thuộc từ 2 thể loại trở lên',
      difficulty: 'hard',
      sqlType: 'SELECT',
      requirement:
        'Tìm MemberID, MemberName và số thể loại sách khác nhau đã mượn của các thành viên mượn ít nhất 2 thể loại.',
      hint: 'JOIN MEMBER -> LOAN -> LOANITEM -> BOOKCOPY -> BOOK, nhóm theo MemberID, MemberName và lọc HAVING COUNT(DISTINCT b.GenreID) >= 2.',
      starterSql: {
        tsql: `-- Đề #5 (T-SQL): Thành viên mượn >= 2 thể loại sách\nSELECT m.MemberID, m.MemberName, COUNT(DISTINCT b.GenreID) AS GenreCount\nFROM MEMBER m\nJOIN LOAN l ON m.MemberID = l.MemberID\nJOIN LOANITEM li ON l.LoanID = li.LoanID\nJOIN BOOKCOPY bc ON li.CopyID = bc.CopyID\nJOIN BOOK b ON bc.BookID = b.BookID\nGROUP BY m.MemberID, m.MemberName\nHAVING /* điều kiện số thể loại >= 2 */;\n`,
        mysql: `-- Đề #5 (MySQL): Thành viên mượn >= 2 thể loại sách\nSELECT m.MemberID, m.MemberName, COUNT(DISTINCT b.GenreID) AS GenreCount\nFROM MEMBER m\nJOIN LOAN l ON m.MemberID = l.MemberID\nJOIN LOANITEM li ON l.LoanID = li.LoanID\nJOIN BOOKCOPY bc ON li.CopyID = bc.CopyID\nJOIN BOOK b ON bc.BookID = b.BookID\nGROUP BY m.MemberID, m.MemberName\nHAVING /* điều kiện số thể loại >= 2 */;\n`,
      },
      sampleSql: {
        tsql: `SELECT m.MemberID, m.MemberName, COUNT(DISTINCT b.GenreID) AS GenreCount\nFROM MEMBER m\nINNER JOIN LOAN l ON m.MemberID = l.MemberID\nINNER JOIN LOANITEM li ON l.LoanID = li.LoanID\nINNER JOIN BOOKCOPY bc ON li.CopyID = bc.CopyID\nINNER JOIN BOOK b ON bc.BookID = b.BookID\nGROUP BY m.MemberID, m.MemberName\nHAVING COUNT(DISTINCT b.GenreID) >= 2\nORDER BY GenreCount DESC, m.MemberID ASC;`,
        mysql: `SELECT m.MemberID, m.MemberName, COUNT(DISTINCT b.GenreID) AS GenreCount\nFROM MEMBER m\nINNER JOIN LOAN l ON m.MemberID = l.MemberID\nINNER JOIN LOANITEM li ON l.LoanID = li.LoanID\nINNER JOIN BOOKCOPY bc ON li.CopyID = bc.CopyID\nINNER JOIN BOOK b ON bc.BookID = b.BookID\nGROUP BY m.MemberID, m.MemberName\nHAVING COUNT(DISTINCT b.GenreID) >= 2\nORDER BY GenreCount DESC, m.MemberID ASC;`,
      },
      practiceCode: 'SQL042',
    },
    {
      id: 'lib-6',
      title: 'Cập nhật ngày trả sách quá hạn & kiểm tra lại',
      difficulty: 'hard',
      sqlType: 'UPDATE',
      requirement:
        'Thử nghiệm câu lệnh UPDATE cập nhật ReturnDate thành 2024-05-01 cho các dòng trong LOANITEM chưa trả (ReturnDate IS NULL) thuộc phiếu mượn có DueDate < 2024-05-01, rồi SELECT kiểm tra kết quả.',
      hint: 'Trong sandbox tự reset, bạn có thể chạy UPDATE kèm SELECT sau đó để quan sát dữ liệu thay đổi an toàn.',
      starterSql: {
        tsql: `-- Đề #6 (T-SQL): UPDATE sách quá hạn + SELECT kiểm chứng\nUPDATE li\nSET li.ReturnDate = '2024-05-01'\nFROM LOANITEM li\nJOIN LOAN l ON li.LoanID = l.LoanID\nWHERE li.ReturnDate IS NULL AND l.DueDate < '2024-05-01';\n\nSELECT * FROM LOANITEM ORDER BY LoanItemID;\n`,
        mysql: `-- Đề #6 (MySQL): UPDATE sách quá hạn + SELECT kiểm chứng\nUPDATE LOANITEM li\nJOIN LOAN l ON li.LoanID = l.LoanID\nSET li.ReturnDate = '2024-05-01'\nWHERE li.ReturnDate IS NULL AND l.DueDate < '2024-05-01';\n\nSELECT * FROM LOANITEM ORDER BY LoanItemID;\n`,
      },
      sampleSql: {
        tsql: `UPDATE li\nSET li.ReturnDate = '2024-05-01'\nFROM LOANITEM li\nINNER JOIN LOAN l ON li.LoanID = l.LoanID\nWHERE li.ReturnDate IS NULL AND l.DueDate < '2024-05-01';\n\nSELECT LoanItemID, LoanID, CopyID, ReturnDate\nFROM LOANITEM\nORDER BY LoanItemID;`,
        mysql: `UPDATE LOANITEM li\nINNER JOIN LOAN l ON li.LoanID = l.LoanID\nSET li.ReturnDate = '2024-05-01'\nWHERE li.ReturnDate IS NULL AND l.DueDate < '2024-05-01';\n\nSELECT LoanItemID, LoanID, CopyID, ReturnDate\nFROM LOANITEM\nORDER BY LoanItemID;`,
      },
      practiceCode: 'SQL-3055',
    },
  ],

  university_ptit: [
    {
      id: 'uni-1',
      title: 'Sinh viên quê Hà Nội sắp xếp theo tên',
      difficulty: 'easy',
      sqlType: 'SELECT',
      requirement:
        'Liệt kê MaSV, HoTen, NgaySinh, MaLop của sinh viên có QueQuan là Ha Noi, sắp xếp tăng dần theo MaSV.',
      hint: 'Dùng bảng SINHVIEN với điều kiện WHERE QueQuan = \'Ha Noi\'.',
      starterSql: {
        tsql: `-- Đề #1 (T-SQL): Sinh viên quê Hà Nội\nSELECT MaSV, HoTen, NgaySinh, MaLop\nFROM SINHVIEN\nWHERE /* QueQuan = ... */\nORDER BY MaSV ASC;\n`,
        mysql: `-- Đề #1 (MySQL): Sinh viên quê Hà Nội\nSELECT MaSV, HoTen, NgaySinh, MaLop\nFROM SINHVIEN\nWHERE /* QueQuan = ... */\nORDER BY MaSV ASC;\n`,
      },
      sampleSql: {
        tsql: `SELECT MaSV, HoTen, NgaySinh, MaLop\nFROM SINHVIEN\nWHERE QueQuan = N'Ha Noi' OR QueQuan = 'Ha Noi'\nORDER BY HoTen ASC, MaSV ASC;`,
        mysql: `SELECT MaSV, HoTen, NgaySinh, MaLop\nFROM SINHVIEN\nWHERE QueQuan = 'Ha Noi'\nORDER BY HoTen ASC, MaSV ASC;`,
      },
      practiceCode: 'SQL001',
    },
    {
      id: 'uni-2',
      title: 'Danh sách sinh viên kèm tên lớp và tên khoa',
      difficulty: 'easy',
      sqlType: 'SELECT',
      requirement:
        'Hiển thị MaSV, HoTen, TenLop và TenKhoa bằng cách nối SINHVIEN, LOP và KHOA.',
      hint: 'JOIN SINHVIEN sv với LOP l theo MaLop, sau đó JOIN KHOA k theo MaKhoa.',
      starterSql: {
        tsql: `-- Đề #2 (T-SQL): Sinh viên kèm tên lớp và khoa\nSELECT sv.MaSV, sv.HoTen, l.TenLop, k.TenKhoa\nFROM SINHVIEN sv\nJOIN LOP l ON sv.MaLop = l.MaLop\n-- JOIN KHOA ...\n`,
        mysql: `-- Đề #2 (MySQL): Sinh viên kèm tên lớp và khoa\nSELECT sv.MaSV, sv.HoTen, l.TenLop, k.TenKhoa\nFROM SINHVIEN sv\nJOIN LOP l ON sv.MaLop = l.MaLop\n-- JOIN KHOA ...\n`,
      },
      sampleSql: {
        tsql: `SELECT sv.MaSV, sv.HoTen, l.TenLop, k.TenKhoa\nFROM SINHVIEN sv\nINNER JOIN LOP l ON sv.MaLop = l.MaLop\nINNER JOIN KHOA k ON l.MaKhoa = k.MaKhoa\nORDER BY sv.MaSV ASC;`,
        mysql: `SELECT sv.MaSV, sv.HoTen, l.TenLop, k.TenKhoa\nFROM SINHVIEN sv\nINNER JOIN LOP l ON sv.MaLop = l.MaLop\nINNER JOIN KHOA k ON l.MaKhoa = k.MaKhoa\nORDER BY sv.MaSV ASC;`,
      },
      practiceCode: 'SQL013',
    },
    {
      id: 'uni-3',
      title: 'Thống kê số lượng sinh viên theo từng khoa',
      difficulty: 'medium',
      sqlType: 'SELECT',
      requirement:
        'Đếm tổng số sinh viên (SoSinhVien) thuộc mỗi khoa (MaKhoa, TenKhoa), bao gồm cả khoa chưa có sinh viên nào.',
      hint: 'Bắt đầu từ KHOA rồi LEFT JOIN LOP và LEFT JOIN SINHVIEN, dùng COUNT(sv.MaSV).',
      starterSql: {
        tsql: `-- Đề #3 (T-SQL): Đếm sinh viên theo khoa\nSELECT k.MaKhoa, k.TenKhoa, COUNT(sv.MaSV) AS SoSinhVien\nFROM KHOA k\nLEFT JOIN LOP l ON k.MaKhoa = l.MaKhoa\nLEFT JOIN SINHVIEN sv ON l.MaLop = sv.MaLop\nGROUP BY k.MaKhoa, k.TenKhoa;\n`,
        mysql: `-- Đề #3 (MySQL): Đếm sinh viên theo khoa\nSELECT k.MaKhoa, k.TenKhoa, COUNT(sv.MaSV) AS SoSinhVien\nFROM KHOA k\nLEFT JOIN LOP l ON k.MaKhoa = l.MaKhoa\nLEFT JOIN SINHVIEN sv ON l.MaLop = sv.MaLop\nGROUP BY k.MaKhoa, k.TenKhoa;\n`,
      },
      sampleSql: {
        tsql: `SELECT k.MaKhoa, k.TenKhoa, COUNT(sv.MaSV) AS SoSinhVien\nFROM KHOA k\nLEFT JOIN LOP l ON k.MaKhoa = l.MaKhoa\nLEFT JOIN SINHVIEN sv ON l.MaLop = sv.MaLop\nGROUP BY k.MaKhoa, k.TenKhoa\nORDER BY SoSinhVien DESC, k.MaKhoa ASC;`,
        mysql: `SELECT k.MaKhoa, k.TenKhoa, COUNT(sv.MaSV) AS SoSinhVien\nFROM KHOA k\nLEFT JOIN LOP l ON k.MaKhoa = l.MaKhoa\nLEFT JOIN SINHVIEN sv ON l.MaLop = sv.MaLop\nGROUP BY k.MaKhoa, k.TenKhoa\nORDER BY SoSinhVien DESC, k.MaKhoa ASC;`,
      },
      practiceCode: 'SQL025',
    },
    {
      id: 'uni-4',
      title: 'Sinh viên chưa có kết quả học tập môn nào',
      difficulty: 'medium',
      sqlType: 'SELECT',
      requirement:
        'Tìm MaSV, HoTen, MaLop của sinh viên chưa có bất kỳ bản ghi nào trong bảng KETQUA.',
      hint: 'Sử dụng NOT EXISTS hoặc LEFT JOIN KETQUA kq ON sv.MaSV = kq.MaSV WHERE kq.MaSV IS NULL.',
      starterSql: {
        tsql: `-- Đề #4 (T-SQL): Sinh viên chưa có điểm thi\nSELECT sv.MaSV, sv.HoTen, sv.MaLop\nFROM SINHVIEN sv\nWHERE NOT EXISTS (\n    SELECT 1 FROM KETQUA kq WHERE kq.MaSV = sv.MaSV\n);\n`,
        mysql: `-- Đề #4 (MySQL): Sinh viên chưa có điểm thi\nSELECT sv.MaSV, sv.HoTen, sv.MaLop\nFROM SINHVIEN sv\nWHERE NOT EXISTS (\n    SELECT 1 FROM KETQUA kq WHERE kq.MaSV = sv.MaSV\n);\n`,
      },
      sampleSql: {
        tsql: `SELECT sv.MaSV, sv.HoTen, sv.MaLop\nFROM SINHVIEN sv\nWHERE NOT EXISTS (\n    SELECT 1 FROM KETQUA kq WHERE kq.MaSV = sv.MaSV\n)\nORDER BY sv.MaSV ASC;`,
        mysql: `SELECT sv.MaSV, sv.HoTen, sv.MaLop\nFROM SINHVIEN sv\nWHERE NOT EXISTS (\n    SELECT 1 FROM KETQUA kq WHERE kq.MaSV = sv.MaSV\n)\nORDER BY sv.MaSV ASC;`,
      },
      practiceCode: 'SQL015',
    },
    {
      id: 'uni-5',
      title: 'Sinh viên qua tất cả các môn đã có điểm',
      difficulty: 'hard',
      sqlType: 'SELECT',
      requirement:
        'Liệt kê sinh viên đã có ít nhất 1 môn trong KETQUA và không có môn nào bị trượt (DiemTK < 4.0).',
      hint: 'Dùng EXISTS (có điểm) kết hợp NOT EXISTS (có môn DiemTK < 4.0), hoặc GROUP BY HAVING MIN(DiemTK) >= 4.0.',
      starterSql: {
        tsql: `-- Đề #5 (T-SQL): Sinh viên không trượt môn nào\nSELECT sv.MaSV, sv.HoTen, MIN(kq.DiemTK) AS DiemThapNhat\nFROM SINHVIEN sv\nJOIN KETQUA kq ON sv.MaSV = kq.MaSV\nGROUP BY sv.MaSV, sv.HoTen\nHAVING /* điều kiện không môn nào < 4.0 */;\n`,
        mysql: `-- Đề #5 (MySQL): Sinh viên không trượt môn nào\nSELECT sv.MaSV, sv.HoTen, MIN(kq.DiemTK) AS DiemThapNhat\nFROM SINHVIEN sv\nJOIN KETQUA kq ON sv.MaSV = kq.MaSV\nGROUP BY sv.MaSV, sv.HoTen\nHAVING /* điều kiện không môn nào < 4.0 */;\n`,
      },
      sampleSql: {
        tsql: `SELECT sv.MaSV, sv.HoTen, COUNT(*) AS SoMonDaHoc, MIN(kq.DiemTK) AS DiemThapNhat\nFROM SINHVIEN sv\nINNER JOIN KETQUA kq ON sv.MaSV = kq.MaSV\nGROUP BY sv.MaSV, sv.HoTen\nHAVING MIN(kq.DiemTK) >= 4.0\nORDER BY sv.MaSV ASC;`,
        mysql: `SELECT sv.MaSV, sv.HoTen, COUNT(*) AS SoMonDaHoc, MIN(kq.DiemTK) AS DiemThapNhat\nFROM SINHVIEN sv\nINNER JOIN KETQUA kq ON sv.MaSV = kq.MaSV\nGROUP BY sv.MaSV, sv.HoTen\nHAVING MIN(kq.DiemTK) >= 4.0\nORDER BY sv.MaSV ASC;`,
      },
      practiceCode: 'SQL036',
    },
    {
      id: 'uni-6',
      title: 'Thêm sinh viên mới & kiểm tra trong sandbox',
      difficulty: 'easy',
      sqlType: 'INSERT',
      requirement:
        'Thêm một sinh viên mới vào bảng SINHVIEN (lớp D22CQCN01) rồi chạy SELECT để xem sinh viên vừa thêm.',
      hint: 'Đảm bảo MaSV không trùng khóa chính và MaLop tồn tại trong bảng LOP (ví dụ D22CQCN01).',
      starterSql: {
        tsql: `-- Đề #6 (T-SQL): INSERT sinh viên thử nghiệm + SELECT kiểm tra\nINSERT INTO SINHVIEN (MaSV, HoTen, NgaySinh, GioiTinh, QueQuan, MaLop, DiemRL)\nVALUES ('B22DCCN999', 'Nguyen Thu Ha', '2004-08-15', 'Nu', 'Ha Noi', 'D22CQCN01', 90);\n\nSELECT * FROM SINHVIEN WHERE MaSV = 'B22DCCN999';\n`,
        mysql: `-- Đề #6 (MySQL): INSERT sinh viên thử nghiệm + SELECT kiểm tra\nINSERT INTO SINHVIEN (MaSV, HoTen, NgaySinh, GioiTinh, QueQuan, MaLop, DiemRL)\nVALUES ('B22DCCN999', 'Nguyen Thu Ha', '2004-08-15', 'Nu', 'Ha Noi', 'D22CQCN01', 90);\n\nSELECT * FROM SINHVIEN WHERE MaSV = 'B22DCCN999';\n`,
      },
      sampleSql: {
        tsql: `INSERT INTO SINHVIEN (MaSV, HoTen, NgaySinh, GioiTinh, QueQuan, MaLop, DiemRL)\nVALUES ('B22DCCN999', N'Nguyen Thu Ha', '2004-08-15', N'Nu', N'Ha Noi', 'D22CQCN01', 90);\n\nSELECT MaSV, HoTen, MaLop, DiemRL\nFROM SINHVIEN\nWHERE MaSV = 'B22DCCN999';`,
        mysql: `INSERT INTO SINHVIEN (MaSV, HoTen, NgaySinh, GioiTinh, QueQuan, MaLop, DiemRL)\nVALUES ('B22DCCN999', 'Nguyen Thu Ha', '2004-08-15', 'Nu', 'Ha Noi', 'D22CQCN01', 90);\n\nSELECT MaSV, HoTen, MaLop, DiemRL\nFROM SINHVIEN\nWHERE MaSV = 'B22DCCN999';`,
      },
      practiceCode: 'SQL049',
    },
  ],

  ecommerce: [
    {
      id: 'eco-1',
      title: 'Sản phẩm giá từ 2 triệu đến 25 triệu',
      difficulty: 'easy',
      sqlType: 'SELECT',
      requirement:
        'Liệt kê ProductID, ProductName, Price, StockQty của sản phẩm có giá trong khoảng 2.000.000 đến 25.000.000, sắp xếp theo giá tăng dần.',
      hint: 'Dùng toán tử BETWEEN 2000000 AND 25000000 trên bảng PRODUCTS.',
      starterSql: {
        tsql: `-- Đề #1 (T-SQL): Lọc khoảng giá sản phẩm\nSELECT ProductID, ProductName, Price, StockQty\nFROM PRODUCTS\nWHERE Price BETWEEN 2000000 AND 25000000\nORDER BY Price ASC;\n`,
        mysql: `-- Đề #1 (MySQL): Lọc khoảng giá sản phẩm\nSELECT ProductID, ProductName, Price, StockQty\nFROM PRODUCTS\nWHERE Price BETWEEN 2000000 AND 25000000\nORDER BY Price ASC;\n`,
      },
      sampleSql: {
        tsql: `SELECT ProductID, ProductName, Price, StockQty\nFROM PRODUCTS\nWHERE Price BETWEEN 2000000 AND 25000000\nORDER BY Price ASC, ProductID ASC;`,
        mysql: `SELECT ProductID, ProductName, Price, StockQty\nFROM PRODUCTS\nWHERE Price BETWEEN 2000000 AND 25000000\nORDER BY Price ASC, ProductID ASC;`,
      },
      practiceCode: 'SQL004',
    },
    {
      id: 'eco-2',
      title: 'Danh sách sản phẩm kèm tên danh mục',
      difficulty: 'easy',
      sqlType: 'SELECT',
      requirement:
        'Hiển thị ProductID, ProductName, CategoryName, Price của tất cả sản phẩm.',
      hint: 'INNER JOIN PRODUCTS với CATEGORIES qua cột CategoryID.',
      starterSql: {
        tsql: `-- Đề #2 (T-SQL): Sản phẩm kèm tên danh mục\nSELECT p.ProductID, p.ProductName, c.CategoryName, p.Price\nFROM PRODUCTS p\nJOIN CATEGORIES c ON p.CategoryID = c.CategoryID;\n`,
        mysql: `-- Đề #2 (MySQL): Sản phẩm kèm tên danh mục\nSELECT p.ProductID, p.ProductName, c.CategoryName, p.Price\nFROM PRODUCTS p\nJOIN CATEGORIES c ON p.CategoryID = c.CategoryID;\n`,
      },
      sampleSql: {
        tsql: `SELECT p.ProductID, p.ProductName, c.CategoryName, p.Price\nFROM PRODUCTS p\nINNER JOIN CATEGORIES c ON p.CategoryID = c.CategoryID\nORDER BY c.CategoryName ASC, p.Price DESC;`,
        mysql: `SELECT p.ProductID, p.ProductName, c.CategoryName, p.Price\nFROM PRODUCTS p\nINNER JOIN CATEGORIES c ON p.CategoryID = c.CategoryID\nORDER BY c.CategoryName ASC, p.Price DESC;`,
      },
      practiceCode: 'SQL016',
    },
    {
      id: 'eco-3',
      title: 'Tổng doanh thu đơn hoàn thành theo danh mục',
      difficulty: 'medium',
      sqlType: 'SELECT',
      requirement:
        'Tính tổng doanh thu SUM(oi.Quantity * oi.UnitPrice) cho các đơn hàng có Status = \'Completed\' theo từng CategoryName.',
      hint: 'JOIN CATEGORIES -> PRODUCTS -> ORDER_ITEMS -> ORDERS, lọc o.Status = \'Completed\', sau đó GROUP BY CategoryName.',
      starterSql: {
        tsql: `-- Đề #3 (T-SQL): Doanh thu theo danh mục\nSELECT c.CategoryName, SUM(oi.Quantity * oi.UnitPrice) AS Revenue\nFROM CATEGORIES c\nJOIN PRODUCTS p ON c.CategoryID = p.CategoryID\nJOIN ORDER_ITEMS oi ON p.ProductID = oi.ProductID\nJOIN ORDERS o ON oi.OrderID = o.OrderID\nWHERE o.Status = 'Completed'\nGROUP BY c.CategoryName;\n`,
        mysql: `-- Đề #3 (MySQL): Doanh thu theo danh mục\nSELECT c.CategoryName, SUM(oi.Quantity * oi.UnitPrice) AS Revenue\nFROM CATEGORIES c\nJOIN PRODUCTS p ON c.CategoryID = p.CategoryID\nJOIN ORDER_ITEMS oi ON p.ProductID = oi.ProductID\nJOIN ORDERS o ON oi.OrderID = o.OrderID\nWHERE o.Status = 'Completed'\nGROUP BY c.CategoryName;\n`,
      },
      sampleSql: {
        tsql: `SELECT c.CategoryID, c.CategoryName, SUM(oi.Quantity * oi.UnitPrice) AS Revenue\nFROM CATEGORIES c\nINNER JOIN PRODUCTS p ON c.CategoryID = p.CategoryID\nINNER JOIN ORDER_ITEMS oi ON p.ProductID = oi.ProductID\nINNER JOIN ORDERS o ON oi.OrderID = o.OrderID\nWHERE o.Status = 'Completed'\nGROUP BY c.CategoryID, c.CategoryName\nORDER BY Revenue DESC;`,
        mysql: `SELECT c.CategoryID, c.CategoryName, SUM(oi.Quantity * oi.UnitPrice) AS Revenue\nFROM CATEGORIES c\nINNER JOIN PRODUCTS p ON c.CategoryID = p.CategoryID\nINNER JOIN ORDER_ITEMS oi ON p.ProductID = oi.ProductID\nINNER JOIN ORDERS o ON oi.OrderID = o.OrderID\nWHERE o.Status = 'Completed'\nGROUP BY c.CategoryID, c.CategoryName\nORDER BY Revenue DESC;`,
      },
      practiceCode: 'SQL028',
    },
    {
      id: 'eco-4',
      title: 'Sản phẩm chưa từng xuất hiện trong đơn hàng',
      difficulty: 'medium',
      sqlType: 'SELECT',
      requirement:
        'Tìm ProductID, ProductName, Price của những sản phẩm chưa từng được đặt mua trong bảng ORDER_ITEMS.',
      hint: 'Dùng NOT EXISTS với subquery kiểm tra ORDER_ITEMS.ProductID = PRODUCTS.ProductID.',
      starterSql: {
        tsql: `-- Đề #4 (T-SQL): Sản phẩm chưa từng bán được\nSELECT p.ProductID, p.ProductName, p.Price\nFROM PRODUCTS p\nWHERE NOT EXISTS (\n    SELECT 1 FROM ORDER_ITEMS oi WHERE oi.ProductID = p.ProductID\n);\n`,
        mysql: `-- Đề #4 (MySQL): Sản phẩm chưa từng bán được\nSELECT p.ProductID, p.ProductName, p.Price\nFROM PRODUCTS p\nWHERE NOT EXISTS (\n    SELECT 1 FROM ORDER_ITEMS oi WHERE oi.ProductID = p.ProductID\n);\n`,
      },
      sampleSql: {
        tsql: `SELECT p.ProductID, p.ProductName, p.Price\nFROM PRODUCTS p\nWHERE NOT EXISTS (\n    SELECT 1 FROM ORDER_ITEMS oi WHERE oi.ProductID = p.ProductID\n)\nORDER BY p.ProductID ASC;`,
        mysql: `SELECT p.ProductID, p.ProductName, p.Price\nFROM PRODUCTS p\nWHERE NOT EXISTS (\n    SELECT 1 FROM ORDER_ITEMS oi WHERE oi.ProductID = p.ProductID\n)\nORDER BY p.ProductID ASC;`,
      },
      practiceCode: 'SQL018',
    },
    {
      id: 'eco-5',
      title: 'Khách hàng chỉ mua các đơn hàng > 15.000.000',
      difficulty: 'hard',
      sqlType: 'SELECT',
      requirement:
        'Tìm CustomerID, FullName của khách hàng đã có đơn hàng (EXISTS) và MỌI đơn hàng của họ đều có TotalAmount > 15.000.000.',
      hint: 'Phép lượng từ "chỉ mua / mọi": EXISTS (có đơn) AND NOT EXISTS (có đơn <= 15000000).',
      starterSql: {
        tsql: `-- Đề #5 (T-SQL): Khách hàng chỉ mua đơn > 15 triệu\nSELECT c.CustomerID, c.FullName\nFROM CUSTOMERS c\nWHERE EXISTS (SELECT 1 FROM ORDERS o WHERE o.CustomerID = c.CustomerID)\n  AND NOT EXISTS (\n      SELECT 1 FROM ORDERS o\n      WHERE o.CustomerID = c.CustomerID AND o.TotalAmount <= 15000000\n  );\n`,
        mysql: `-- Đề #5 (MySQL): Khách hàng chỉ mua đơn > 15 triệu\nSELECT c.CustomerID, c.FullName\nFROM CUSTOMERS c\nWHERE EXISTS (SELECT 1 FROM ORDERS o WHERE o.CustomerID = c.CustomerID)\n  AND NOT EXISTS (\n      SELECT 1 FROM ORDERS o\n      WHERE o.CustomerID = c.CustomerID AND o.TotalAmount <= 15000000\n  );\n`,
      },
      sampleSql: {
        tsql: `SELECT c.CustomerID, c.FullName, c.City\nFROM CUSTOMERS c\nWHERE EXISTS (SELECT 1 FROM ORDERS o WHERE o.CustomerID = c.CustomerID)\n  AND NOT EXISTS (\n      SELECT 1 FROM ORDERS o\n      WHERE o.CustomerID = c.CustomerID AND o.TotalAmount <= 15000000\n  )\nORDER BY c.CustomerID ASC;`,
        mysql: `SELECT c.CustomerID, c.FullName, c.City\nFROM CUSTOMERS c\nWHERE EXISTS (SELECT 1 FROM ORDERS o WHERE o.CustomerID = c.CustomerID)\n  AND NOT EXISTS (\n      SELECT 1 FROM ORDERS o\n      WHERE o.CustomerID = c.CustomerID AND o.TotalAmount <= 15000000\n  )\nORDER BY c.CustomerID ASC;`,
      },
      practiceCode: 'SQL-3038',
    },
    {
      id: 'eco-6',
      title: 'Giảm giá 10% sản phẩm danh mục Accessory',
      difficulty: 'medium',
      sqlType: 'UPDATE',
      requirement:
        'Cập nhật giảm 10% Price cho tất cả sản phẩm thuộc danh mục Accessory, sau đó SELECT để xem bảng giá mới.',
      hint: 'Dùng UPDATE ... JOIN CATEGORIES hoặc subquery WHERE CategoryID IN (SELECT CategoryID FROM CATEGORIES WHERE CategoryName = \'Accessory\').',
      starterSql: {
        tsql: `-- Đề #6 (T-SQL): Giảm 10% giá Accessory + kiểm chứng\nUPDATE PRODUCTS\nSET Price = Price * 0.9\nWHERE CategoryID IN (\n    SELECT CategoryID FROM CATEGORIES WHERE CategoryName = 'Accessory'\n);\n\nSELECT ProductID, ProductName, Price FROM PRODUCTS;\n`,
        mysql: `-- Đề #6 (MySQL): Giảm 10% giá Accessory + kiểm chứng\nUPDATE PRODUCTS\nSET Price = Price * 0.9\nWHERE CategoryID IN (\n    SELECT CategoryID FROM CATEGORIES WHERE CategoryName = 'Accessory'\n);\n\nSELECT ProductID, ProductName, Price FROM PRODUCTS;\n`,
      },
      sampleSql: {
        tsql: `UPDATE PRODUCTS\nSET Price = Price * 0.9\nWHERE CategoryID IN (\n    SELECT CategoryID FROM CATEGORIES WHERE CategoryName = 'Accessory'\n);\n\nSELECT p.ProductID, p.ProductName, c.CategoryName, p.Price\nFROM PRODUCTS p\nINNER JOIN CATEGORIES c ON p.CategoryID = c.CategoryID\nWHERE c.CategoryName = 'Accessory';`,
        mysql: `UPDATE PRODUCTS\nSET Price = Price * 0.9\nWHERE CategoryID IN (\n    SELECT CategoryID FROM CATEGORIES WHERE CategoryName = 'Accessory'\n);\n\nSELECT p.ProductID, p.ProductName, c.CategoryName, p.Price\nFROM PRODUCTS p\nINNER JOIN CATEGORIES c ON p.CategoryID = c.CategoryID\nWHERE c.CategoryName = 'Accessory';`,
      },
      practiceCode: 'SQL050',
    },
  ],

  hr_company: [
    {
      id: 'hr-1',
      title: 'Nhân viên có mức lương từ 30 triệu trở lên',
      difficulty: 'easy',
      sqlType: 'SELECT',
      requirement:
        'Liệt kê EmpID, FullName, Salary, DeptID của nhân viên có Salary >= 30.000.000, sắp xếp lương giảm dần.',
      hint: 'Truy vấn trực tiếp bảng EMPLOYEES với WHERE Salary >= 30000000.',
      starterSql: {
        tsql: `-- Đề #1 (T-SQL): Nhân viên lương >= 30 triệu\nSELECT EmpID, FullName, Salary, DeptID\nFROM EMPLOYEES\nWHERE Salary >= 30000000\nORDER BY Salary DESC;\n`,
        mysql: `-- Đề #1 (MySQL): Nhân viên lương >= 30 triệu\nSELECT EmpID, FullName, Salary, DeptID\nFROM EMPLOYEES\nWHERE Salary >= 30000000\nORDER BY Salary DESC;\n`,
      },
      sampleSql: {
        tsql: `SELECT EmpID, FullName, Salary, DeptID\nFROM EMPLOYEES\nWHERE Salary >= 30000000\nORDER BY Salary DESC, EmpID ASC;`,
        mysql: `SELECT EmpID, FullName, Salary, DeptID\nFROM EMPLOYEES\nWHERE Salary >= 30000000\nORDER BY Salary DESC, EmpID ASC;`,
      },
      practiceCode: 'SQL007',
    },
    {
      id: 'hr-2',
      title: 'Nhân viên và người quản lý trực tiếp (Self-JOIN)',
      difficulty: 'medium',
      sqlType: 'SELECT',
      requirement:
        'Hiển thị EmpID, FullName (nhân viên) cùng ManagerName (tên quản lý qua ManagerID), giữ lại cả nhân viên cấp cao nhất có ManagerID IS NULL.',
      hint: 'LEFT JOIN EMPLOYEES e với EMPLOYEES m ON e.ManagerID = m.EmpID.',
      starterSql: {
        tsql: `-- Đề #2 (T-SQL): Self-JOIN nhân viên và quản lý\nSELECT e.EmpID, e.FullName, m.FullName AS ManagerName\nFROM EMPLOYEES e\nLEFT JOIN EMPLOYEES m ON e.ManagerID = m.EmpID\nORDER BY e.EmpID;\n`,
        mysql: `-- Đề #2 (MySQL): Self-JOIN nhân viên và quản lý\nSELECT e.EmpID, e.FullName, m.FullName AS ManagerName\nFROM EMPLOYEES e\nLEFT JOIN EMPLOYEES m ON e.ManagerID = m.EmpID\nORDER BY e.EmpID;\n`,
      },
      sampleSql: {
        tsql: `SELECT e.EmpID, e.FullName, m.FullName AS ManagerName\nFROM EMPLOYEES e\nLEFT JOIN EMPLOYEES m ON e.ManagerID = m.EmpID\nORDER BY e.EmpID ASC;`,
        mysql: `SELECT e.EmpID, e.FullName, m.FullName AS ManagerName\nFROM EMPLOYEES e\nLEFT JOIN EMPLOYEES m ON e.ManagerID = m.EmpID\nORDER BY e.EmpID ASC;`,
      },
      practiceCode: 'SQL019',
    },
    {
      id: 'hr-3',
      title: 'Thống kê lương TB, cao nhất, thấp nhất theo phòng ban',
      difficulty: 'medium',
      sqlType: 'SELECT',
      requirement:
        'Thống kê số nhân viên, lương trung bình, lương cao nhất và thấp nhất theo từng DeptName.',
      hint: 'JOIN DEPARTMENTS d và EMPLOYEES e, dùng COUNT, AVG, MAX, MIN kết hợp GROUP BY.',
      starterSql: {
        tsql: `-- Đề #3 (T-SQL): Thống kê lương theo phòng ban\nSELECT d.DeptID, d.DeptName,\n       COUNT(e.EmpID) AS EmpCount,\n       AVG(e.Salary) AS AvgSalary,\n       MAX(e.Salary) AS MaxSalary,\n       MIN(e.Salary) AS MinSalary\nFROM DEPARTMENTS d\nLEFT JOIN EMPLOYEES e ON d.DeptID = e.DeptID\nGROUP BY d.DeptID, d.DeptName;\n`,
        mysql: `-- Đề #3 (MySQL): Thống kê lương theo phòng ban\nSELECT d.DeptID, d.DeptName,\n       COUNT(e.EmpID) AS EmpCount,\n       AVG(e.Salary) AS AvgSalary,\n       MAX(e.Salary) AS MaxSalary,\n       MIN(e.Salary) AS MinSalary\nFROM DEPARTMENTS d\nLEFT JOIN EMPLOYEES e ON d.DeptID = e.DeptID\nGROUP BY d.DeptID, d.DeptName;\n`,
      },
      sampleSql: {
        tsql: `SELECT d.DeptID, d.DeptName,\n       COUNT(e.EmpID) AS EmpCount,\n       AVG(e.Salary) AS AvgSalary,\n       MAX(e.Salary) AS MaxSalary,\n       MIN(e.Salary) AS MinSalary\nFROM DEPARTMENTS d\nLEFT JOIN EMPLOYEES e ON d.DeptID = e.DeptID\nGROUP BY d.DeptID, d.DeptName\nORDER BY AvgSalary DESC;`,
        mysql: `SELECT d.DeptID, d.DeptName,\n       COUNT(e.EmpID) AS EmpCount,\n       ROUND(AVG(e.Salary), 0) AS AvgSalary,\n       MAX(e.Salary) AS MaxSalary,\n       MIN(e.Salary) AS MinSalary\nFROM DEPARTMENTS d\nLEFT JOIN EMPLOYEES e ON d.DeptID = e.DeptID\nGROUP BY d.DeptID, d.DeptName\nORDER BY AvgSalary DESC;`,
      },
      practiceCode: 'SQL030',
    },
    {
      id: 'hr-4',
      title: 'Nhân viên không tham gia bất kỳ dự án nào',
      difficulty: 'medium',
      sqlType: 'SELECT',
      requirement:
        'Tìm EmpID, FullName, DeptID của những nhân viên chưa được phân công vào bảng ASSIGNMENTS.',
      hint: 'Dùng NOT EXISTS (SELECT 1 FROM ASSIGNMENTS a WHERE a.EmpID = e.EmpID).',
      starterSql: {
        tsql: `-- Đề #4 (T-SQL): Nhân viên chưa tham gia dự án\nSELECT e.EmpID, e.FullName, e.DeptID\nFROM EMPLOYEES e\nWHERE NOT EXISTS (\n    SELECT 1 FROM ASSIGNMENTS a WHERE a.EmpID = e.EmpID\n);\n`,
        mysql: `-- Đề #4 (MySQL): Nhân viên chưa tham gia dự án\nSELECT e.EmpID, e.FullName, e.DeptID\nFROM EMPLOYEES e\nWHERE NOT EXISTS (\n    SELECT 1 FROM ASSIGNMENTS a WHERE a.EmpID = e.EmpID\n);\n`,
      },
      sampleSql: {
        tsql: `SELECT e.EmpID, e.FullName, e.DeptID\nFROM EMPLOYEES e\nWHERE NOT EXISTS (\n    SELECT 1 FROM ASSIGNMENTS a WHERE a.EmpID = e.EmpID\n)\nORDER BY e.EmpID ASC;`,
        mysql: `SELECT e.EmpID, e.FullName, e.DeptID\nFROM EMPLOYEES e\nWHERE NOT EXISTS (\n    SELECT 1 FROM ASSIGNMENTS a WHERE a.EmpID = e.EmpID\n)\nORDER BY e.EmpID ASC;`,
      },
      practiceCode: 'SQL040',
    },
    {
      id: 'hr-5',
      title: 'Xếp hạng lương theo phòng ban với DENSE_RANK',
      difficulty: 'hard',
      sqlType: 'SELECT',
      requirement:
        'Xếp hạng lương nhân viên từ cao xuống thấp trong từng phòng ban bằng hàm cửa sổ DENSE_RANK() OVER (PARTITION BY ...).',
      hint: 'Dùng DENSE_RANK() OVER (PARTITION BY d.DeptID ORDER BY e.Salary DESC) AS SalaryRank.',
      starterSql: {
        tsql: `-- Đề #5 (T-SQL): Window function DENSE_RANK theo phòng ban\nSELECT d.DeptName, e.EmpID, e.FullName, e.Salary,\n       DENSE_RANK() OVER (PARTITION BY e.DeptID ORDER BY e.Salary DESC) AS SalaryRank\nFROM EMPLOYEES e\nJOIN DEPARTMENTS d ON e.DeptID = d.DeptID;\n`,
        mysql: `-- Đề #5 (MySQL): Window function DENSE_RANK theo phòng ban\nSELECT d.DeptName, e.EmpID, e.FullName, e.Salary,\n       DENSE_RANK() OVER (PARTITION BY e.DeptID ORDER BY e.Salary DESC) AS SalaryRank\nFROM EMPLOYEES e\nJOIN DEPARTMENTS d ON e.DeptID = d.DeptID;\n`,
      },
      sampleSql: {
        tsql: `SELECT d.DeptName, e.EmpID, e.FullName, e.Salary,\n       DENSE_RANK() OVER (PARTITION BY e.DeptID ORDER BY e.Salary DESC) AS SalaryRank\nFROM EMPLOYEES e\nINNER JOIN DEPARTMENTS d ON e.DeptID = d.DeptID\nORDER BY d.DeptName ASC, SalaryRank ASC, e.EmpID ASC;`,
        mysql: `SELECT d.DeptName, e.EmpID, e.FullName, e.Salary,\n       DENSE_RANK() OVER (PARTITION BY e.DeptID ORDER BY e.Salary DESC) AS SalaryRank\nFROM EMPLOYEES e\nINNER JOIN DEPARTMENTS d ON e.DeptID = d.DeptID\nORDER BY d.DeptName ASC, SalaryRank ASC, e.EmpID ASC;`,
      },
      practiceCode: 'SQL043',
    },
    {
      id: 'hr-6',
      title: 'Tăng lương 10% cho nhân viên làm >= 150 giờ dự án',
      difficulty: 'medium',
      sqlType: 'UPDATE',
      requirement:
        'Thưởng tăng 10% Salary cho nhân viên có tổng HoursWorked trong ASSIGNMENTS >= 150, sau đó SELECT kiểm tra.',
      hint: 'Dùng subquery GROUP BY EmpID HAVING SUM(HoursWorked) >= 150 trong mệnh đề WHERE của UPDATE.',
      starterSql: {
        tsql: `-- Đề #6 (T-SQL): Tăng lương 10% nhân viên >= 150 giờ công\nUPDATE EMPLOYEES\nSET Salary = Salary * 1.1\nWHERE EmpID IN (\n    SELECT EmpID FROM ASSIGNMENTS GROUP BY EmpID HAVING SUM(HoursWorked) >= 150\n);\n\nSELECT EmpID, FullName, Salary FROM EMPLOYEES ORDER BY EmpID;\n`,
        mysql: `-- Đề #6 (MySQL): Tăng lương 10% nhân viên >= 150 giờ công\nUPDATE EMPLOYEES\nSET Salary = Salary * 1.1\nWHERE EmpID IN (\n    SELECT EmpID FROM ASSIGNMENTS GROUP BY EmpID HAVING SUM(HoursWorked) >= 150\n);\n\nSELECT EmpID, FullName, Salary FROM EMPLOYEES ORDER BY EmpID;\n`,
      },
      sampleSql: {
        tsql: `UPDATE EMPLOYEES\nSET Salary = Salary * 1.1\nWHERE EmpID IN (\n    SELECT EmpID FROM ASSIGNMENTS GROUP BY EmpID HAVING SUM(HoursWorked) >= 150\n);\n\nSELECT EmpID, FullName, Salary\nFROM EMPLOYEES\nORDER BY Salary DESC;`,
        mysql: `UPDATE EMPLOYEES\nSET Salary = Salary * 1.1\nWHERE EmpID IN (\n    SELECT EmpID FROM ASSIGNMENTS GROUP BY EmpID HAVING SUM(HoursWorked) >= 150\n);\n\nSELECT EmpID, FullName, Salary\nFROM EMPLOYEES\nORDER BY Salary DESC;`,
      },
      practiceCode: 'SQL051',
    },
  ],

  hotel_management: [
    {
      id: 'hot-1',
      title: 'Phòng trống từ tầng 2 trở lên',
      difficulty: 'easy',
      sqlType: 'SELECT',
      requirement:
        'Liệt kê RoomID, RoomNumber, Floor, Status của các phòng đang Available và ở tầng >= 2.',
      hint: 'Lọc bảng ROOMS với Status = \'Available\' AND Floor >= 2.',
      starterSql: {
        tsql: `-- Đề #1 (T-SQL): Phòng trống từ tầng 2 trở lên\nSELECT RoomID, RoomNumber, Floor, Status\nFROM ROOMS\nWHERE Status = 'Available' AND Floor >= 2\nORDER BY Floor ASC, RoomNumber ASC;\n`,
        mysql: `-- Đề #1 (MySQL): Phòng trống từ tầng 2 trở lên\nSELECT RoomID, RoomNumber, Floor, Status\nFROM ROOMS\nWHERE Status = 'Available' AND Floor >= 2\nORDER BY Floor ASC, RoomNumber ASC;\n`,
      },
      sampleSql: {
        tsql: `SELECT RoomID, RoomNumber, Floor, Status\nFROM ROOMS\nWHERE Status = 'Available' AND Floor >= 2\nORDER BY Floor ASC, RoomNumber ASC;`,
        mysql: `SELECT RoomID, RoomNumber, Floor, Status\nFROM ROOMS\nWHERE Status = 'Available' AND Floor >= 2\nORDER BY Floor ASC, RoomNumber ASC;`,
      },
      practiceCode: 'SQL009',
    },
    {
      id: 'hot-2',
      title: 'Danh sách phòng kèm hạng phòng và giá cơ bản',
      difficulty: 'easy',
      sqlType: 'SELECT',
      requirement:
        'Hiển thị RoomNumber, Floor, Status, TypeName, Capacity và BasePrice cho tất cả các phòng.',
      hint: 'INNER JOIN ROOMS r với ROOM_TYPES rt qua TypeID.',
      starterSql: {
        tsql: `-- Đề #2 (T-SQL): Phòng kèm thông tin hạng phòng\nSELECT r.RoomNumber, r.Floor, r.Status, rt.TypeName, rt.Capacity, rt.BasePrice\nFROM ROOMS r\nJOIN ROOM_TYPES rt ON r.TypeID = rt.TypeID;\n`,
        mysql: `-- Đề #2 (MySQL): Phòng kèm thông tin hạng phòng\nSELECT r.RoomNumber, r.Floor, r.Status, rt.TypeName, rt.Capacity, rt.BasePrice\nFROM ROOMS r\nJOIN ROOM_TYPES rt ON r.TypeID = rt.TypeID;\n`,
      },
      sampleSql: {
        tsql: `SELECT r.RoomNumber, r.Floor, r.Status, rt.TypeName, rt.Capacity, rt.BasePrice\nFROM ROOMS r\nINNER JOIN ROOM_TYPES rt ON r.TypeID = rt.TypeID\nORDER BY r.RoomNumber ASC;`,
        mysql: `SELECT r.RoomNumber, r.Floor, r.Status, rt.TypeName, rt.Capacity, rt.BasePrice\nFROM ROOMS r\nINNER JOIN ROOM_TYPES rt ON r.TypeID = rt.TypeID\nORDER BY r.RoomNumber ASC;`,
      },
      practiceCode: 'SQL022',
    },
    {
      id: 'hot-3',
      title: 'Số lượt đặt phòng không hủy theo từng hạng phòng',
      difficulty: 'medium',
      sqlType: 'SELECT',
      requirement:
        'Thống kê số lượt đặt phòng có Status <> \'Cancelled\' theo mỗi TypeName (giữ cả hạng phòng chưa có lượt đặt nào).',
      hint: 'LEFT JOIN ROOM_TYPES -> ROOMS -> BOOKINGS (với điều kiện b.Status <> \'Cancelled\' đặt ngay trong ON của LEFT JOIN!).',
      starterSql: {
        tsql: `-- Đề #3 (T-SQL): Lượt đặt hợp lệ theo hạng phòng\nSELECT rt.TypeID, rt.TypeName, COUNT(b.BookingID) AS BookingCount\nFROM ROOM_TYPES rt\nLEFT JOIN ROOMS r ON rt.TypeID = r.TypeID\nLEFT JOIN BOOKINGS b ON r.RoomID = b.RoomID AND b.Status <> 'Cancelled'\nGROUP BY rt.TypeID, rt.TypeName;\n`,
        mysql: `-- Đề #3 (MySQL): Lượt đặt hợp lệ theo hạng phòng\nSELECT rt.TypeID, rt.TypeName, COUNT(b.BookingID) AS BookingCount\nFROM ROOM_TYPES rt\nLEFT JOIN ROOMS r ON rt.TypeID = r.TypeID\nLEFT JOIN BOOKINGS b ON r.RoomID = b.RoomID AND b.Status <> 'Cancelled'\nGROUP BY rt.TypeID, rt.TypeName;\n`,
      },
      sampleSql: {
        tsql: `SELECT rt.TypeID, rt.TypeName, COUNT(b.BookingID) AS BookingCount\nFROM ROOM_TYPES rt\nLEFT JOIN ROOMS r ON rt.TypeID = r.TypeID\nLEFT JOIN BOOKINGS b ON r.RoomID = b.RoomID AND b.Status <> 'Cancelled'\nGROUP BY rt.TypeID, rt.TypeName\nORDER BY BookingCount DESC, rt.TypeID ASC;`,
        mysql: `SELECT rt.TypeID, rt.TypeName, COUNT(b.BookingID) AS BookingCount\nFROM ROOM_TYPES rt\nLEFT JOIN ROOMS r ON rt.TypeID = r.TypeID\nLEFT JOIN BOOKINGS b ON r.RoomID = b.RoomID AND b.Status <> 'Cancelled'\nGROUP BY rt.TypeID, rt.TypeName\nORDER BY BookingCount DESC, rt.TypeID ASC;`,
      },
      practiceCode: 'SQL033',
    },
    {
      id: 'hot-4',
      title: 'Khách lưu trú có chi tiêu cao hơn mức trung bình',
      difficulty: 'hard',
      sqlType: 'SELECT',
      requirement:
        'Tìm các khách (GUESTS) có tổng TotalPrice của các booking không hủy cao hơn tổng chi tiêu trung bình của khách đã từng đặt phòng.',
      hint: 'Dùng CTE tính tổng chi tiêu từng khách trước, rồi lọc WHERE TotalSpent > (SELECT AVG(TotalSpent) FROM ...).',
      starterSql: {
        tsql: `-- Đề #4 (T-SQL): Khách chi tiêu cao hơn trung bình\nWITH GuestSpend AS (\n    SELECT g.GuestID, g.FullName, SUM(b.TotalPrice) AS TotalSpent\n    FROM GUESTS g\n    JOIN BOOKINGS b ON g.GuestID = b.GuestID\n    WHERE b.Status <> 'Cancelled'\n    GROUP BY g.GuestID, g.FullName\n)\nSELECT * FROM GuestSpend\nWHERE TotalSpent > (SELECT AVG(TotalSpent) FROM GuestSpend);\n`,
        mysql: `-- Đề #4 (MySQL): Khách chi tiêu cao hơn trung bình\nWITH GuestSpend AS (\n    SELECT g.GuestID, g.FullName, SUM(b.TotalPrice) AS TotalSpent\n    FROM GUESTS g\n    JOIN BOOKINGS b ON g.GuestID = b.GuestID\n    WHERE b.Status <> 'Cancelled'\n    GROUP BY g.GuestID, g.FullName\n)\nSELECT * FROM GuestSpend\nWHERE TotalSpent > (SELECT AVG(TotalSpent) FROM GuestSpend);\n`,
      },
      sampleSql: {
        tsql: `WITH GuestSpend AS (\n    SELECT g.GuestID, g.FullName, SUM(b.TotalPrice) AS TotalSpent\n    FROM GUESTS g\n    INNER JOIN BOOKINGS b ON g.GuestID = b.GuestID\n    WHERE b.Status <> 'Cancelled'\n    GROUP BY g.GuestID, g.FullName\n)\nSELECT GuestID, FullName, TotalSpent\nFROM GuestSpend\nWHERE TotalSpent > (SELECT AVG(TotalSpent) FROM GuestSpend)\nORDER BY TotalSpent DESC;`,
        mysql: `WITH GuestSpend AS (\n    SELECT g.GuestID, g.FullName, SUM(b.TotalPrice) AS TotalSpent\n    FROM GUESTS g\n    INNER JOIN BOOKINGS b ON g.GuestID = b.GuestID\n    WHERE b.Status <> 'Cancelled'\n    GROUP BY g.GuestID, g.FullName\n)\nSELECT GuestID, FullName, TotalSpent\nFROM GuestSpend\nWHERE TotalSpent > (SELECT AVG(TotalSpent) FROM GuestSpend)\nORDER BY TotalSpent DESC;`,
      },
      practiceCode: 'SQL041',
    },
    {
      id: 'hot-5',
      title: 'Doanh thu lũy kế hóa đơn đã thanh toán',
      difficulty: 'hard',
      sqlType: 'SELECT',
      requirement:
        'Tính doanh thu thực thu từng hóa đơn đã thanh toán (RoomCharge + ServiceCharge - Discount) và doanh thu lũy kế theo thời gian bằng SUM(...) OVER (...).',
      hint: 'Lọc INVOICES có PaidStatus = \'Paid\', dùng SUM(NetAmount) OVER (ORDER BY IssuedDate, InvoiceID).',
      starterSql: {
        tsql: `-- Đề #5 (T-SQL): Running total hóa đơn đã thanh toán\nSELECT InvoiceID, IssuedDate,\n       (RoomCharge + ServiceCharge - Discount) AS NetAmount,\n       SUM(RoomCharge + ServiceCharge - Discount) OVER (ORDER BY IssuedDate, InvoiceID) AS RunningTotal\nFROM INVOICES\nWHERE PaidStatus = 'Paid';\n`,
        mysql: `-- Đề #5 (MySQL): Running total hóa đơn đã thanh toán\nSELECT InvoiceID, IssuedDate,\n       (RoomCharge + ServiceCharge - Discount) AS NetAmount,\n       SUM(RoomCharge + ServiceCharge - Discount) OVER (ORDER BY IssuedDate, InvoiceID) AS RunningTotal\nFROM INVOICES\nWHERE PaidStatus = 'Paid';\n`,
      },
      sampleSql: {
        tsql: `SELECT InvoiceID, IssuedDate,\n       (RoomCharge + ServiceCharge - Discount) AS NetAmount,\n       SUM(RoomCharge + ServiceCharge - Discount) OVER (ORDER BY IssuedDate, InvoiceID) AS RunningTotal\nFROM INVOICES\nWHERE PaidStatus = 'Paid'\nORDER BY IssuedDate ASC, InvoiceID ASC;`,
        mysql: `SELECT InvoiceID, IssuedDate,\n       (RoomCharge + ServiceCharge - Discount) AS NetAmount,\n       SUM(RoomCharge + ServiceCharge - Discount) OVER (ORDER BY IssuedDate, InvoiceID) AS RunningTotal\nFROM INVOICES\nWHERE PaidStatus = 'Paid'\nORDER BY IssuedDate ASC, InvoiceID ASC;`,
      },
      practiceCode: 'SQL046',
    },
    {
      id: 'hot-6',
      title: 'Xóa lượt đặt phòng đã hủy chưa có hóa đơn',
      difficulty: 'medium',
      sqlType: 'DELETE',
      requirement:
        'Xóa các bản ghi trong BOOKINGS có Status = \'Cancelled\' và chưa xuất hóa đơn trong INVOICES, rồi SELECT lại danh sách BOOKINGS.',
      hint: 'Dùng DELETE FROM BOOKINGS WHERE Status = \'Cancelled\' AND NOT EXISTS (SELECT 1 FROM INVOICES ...).',
      starterSql: {
        tsql: `-- Đề #6 (T-SQL): DELETE booking đã hủy chưa có hóa đơn\nDELETE FROM BOOKINGS\nWHERE Status = 'Cancelled'\n  AND NOT EXISTS (\n      SELECT 1 FROM INVOICES i WHERE i.BookingID = BOOKINGS.BookingID\n  );\n\nSELECT BookingID, GuestID, RoomID, Status FROM BOOKINGS;\n`,
        mysql: `-- Đề #6 (MySQL): DELETE booking đã hủy chưa có hóa đơn\nDELETE FROM BOOKINGS\nWHERE Status = 'Cancelled'\n  AND NOT EXISTS (\n      SELECT 1 FROM INVOICES i WHERE i.BookingID = BOOKINGS.BookingID\n  );\n\nSELECT BookingID, GuestID, RoomID, Status FROM BOOKINGS;\n`,
      },
      sampleSql: {
        tsql: `DELETE FROM BOOKINGS\nWHERE Status = 'Cancelled'\n  AND NOT EXISTS (\n      SELECT 1 FROM INVOICES i WHERE i.BookingID = BOOKINGS.BookingID\n  );\n\nSELECT BookingID, GuestID, RoomID, Status, TotalPrice\nFROM BOOKINGS\nORDER BY BookingID ASC;`,
        mysql: `DELETE FROM BOOKINGS\nWHERE Status = 'Cancelled'\n  AND NOT EXISTS (\n      SELECT 1 FROM INVOICES i WHERE i.BookingID = BOOKINGS.BookingID\n  );\n\nSELECT BookingID, GuestID, RoomID, Status, TotalPrice\nFROM BOOKINGS\nORDER BY BookingID ASC;`,
      },
      practiceCode: 'SQL052',
    },
  ],
};
