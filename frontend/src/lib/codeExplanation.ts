import type { JudgeLanguage, ProblemDetail } from '../types/api';

export interface ExplanationStep {
  title: string;
  codeRef?: string;
  detail: string;
}

export interface SolutionWalkthrough {
  overview: string;
  steps: ExplanationStep[];
  complexity?: string;
  notes: string[];
}

function cleanLines(code: string): string[] {
  return code
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

function extractInlineComments(code: string, prefix: '#' | '//' | '--'): string[] {
  const out: string[] = [];
  for (const raw of code.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = raw.trim();
    if (!trimmed.startsWith(prefix)) continue;
    const text = trimmed.slice(prefix.length).trim();
    if (text.length >= 6 && !/^[-=]+$/.test(text)) {
      out.push(text);
    }
  }
  return out.slice(0, 6);
}

function normalizeFirstHint(problem: ProblemDetail): string | null {
  if (!Array.isArray(problem.hints) || problem.hints.length === 0) return null;
  const first = problem.hints[0];
  if (typeof first === 'string' && first.trim()) return first.trim();
  if (first && typeof first === 'object' && typeof first.content === 'string' && first.content.trim()) {
    return first.content.trim();
  }
  return null;
}

function explainSqlSolution(
  problem: ProblemDetail,
  code: string,
  language: JudgeLanguage
): SolutionWalkthrough {
  const compact = code.replace(/--[^\n]*/g, ' ').replace(/\s+/g, ' ').trim();
  const upper = compact.toUpperCase();
  const sqlType = (problem.sql_type || '').toUpperCase();
  const steps: ExplanationStep[] = [];
  const notes: string[] = [];

  const firstHint = normalizeFirstHint(problem);
  let overview =
    firstHint ||
    `Lời giải chuẩn hóa yêu cầu bài toán "${problem.title}" theo đúng thứ tự mệnh đề SQL và quy chuẩn cột đầu ra.`;

  // CTE detection
  const cteMatches = [...compact.matchAll(/\b(?:WITH(?:\s+RECURSIVE)?|,)\s*([A-Za-z_][A-Za-z0-9_]*)\s+AS\s*\(/gi)];
  if (cteMatches.length > 0 && upper.startsWith('WITH')) {
    const names = cteMatches.map((m) => `\`${m[1]}\``).join(', ');
    steps.push({
      title: 'Bước 1 · Tách bảng trung gian bằng CTE (WITH)',
      codeRef: `WITH ${cteMatches.map((m) => m[1]).join(', ')}`,
      detail: `Tạo bảng tạm logic ${names} để tính toán bước trung gian (gom nhóm, xếp hạng hoặc lọc trước), giúp câu truy vấn chính phía dưới ngắn gọn và dễ đọc.`,
    });
  }

  // DDL: CREATE TABLE / ALTER TABLE
  if (sqlType === 'CREATE' || /\bCREATE\s+TABLE\b/i.test(compact)) {
    const tbls = [...compact.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[`"\[]?([A-Za-z0-9_]+)[`"\]]?/gi)].map(
      (m) => `\`${m[1]}\``
    );
    steps.push({
      title: 'Định nghĩa cấu trúc bảng (CREATE TABLE)',
      codeRef: tbls.join(', ') || undefined,
      detail: `Khởi tạo bảng ${tbls.join(', ') || 'theo yêu cầu'} với đúng tên cột, kiểu dữ liệu chính xác (ví dụ \`INT\`, \`DECIMAL\`, \`VARCHAR\`, \`DATE\`) theo thứ tự cha trước – con sau để không lỗi khóa ngoại.`,
    });
    const constraints: string[] = [];
    if (/\bPRIMARY\s+KEY\b/i.test(compact)) constraints.push('`PRIMARY KEY` (định danh duy nhất, không NULL)');
    if (/\bFOREIGN\s+KEY\b|\bREFERENCES\b/i.test(compact)) constraints.push('`FOREIGN KEY ... REFERENCES` (toàn vẹn tham chiếu)');
    if (/\bNOT\s+NULL\b/i.test(compact)) constraints.push('`NOT NULL`');
    if (/\bUNIQUE\b/i.test(compact)) constraints.push('`UNIQUE`');
    if (/\bCHECK\s*\(/i.test(compact)) constraints.push('`CHECK (...)` (ràng buộc miền giá trị)');
    if (/\bDEFAULT\b/i.test(compact)) constraints.push('`DEFAULT` (giá trị mặc định)');
    if (/\bAUTO_INCREMENT\b|\bIDENTITY\b/i.test(compact)) constraints.push('tự tăng khóa chính');
    if (constraints.length > 0) {
      steps.push({
        title: 'Thiết lập các ràng buộc toàn vẹn',
        detail: `Khai báo đầy đủ ${constraints.join(', ')} ngay trong định nghĩa bảng để DBMS tự kiểm soát dữ liệu hợp lệ.`,
      });
    }
    if (/\bINSERT\s+INTO\b/i.test(compact)) {
      steps.push({
        title: 'Nạp dữ liệu mẫu kiểm chứng',
        detail: 'Chèn các bản ghi hợp lệ bằng `INSERT INTO ... VALUES` sau khi tạo bảng để kiểm tra cấu trúc và ràng buộc hoạt động đúng.',
      });
    }
  } else if (sqlType === 'ALTER' || /\bALTER\s+TABLE\b/i.test(compact)) {
    const tbls = [...compact.matchAll(/ALTER\s+TABLE\s+[`"\[]?([A-Za-z0-9_]+)[`"\]]?/gi)].map((m) => `\`${m[1]}\``);
    const ops: string[] = [];
    if (/\bADD\s+(?:COLUMN\s+)?/i.test(compact)) ops.push('thêm cột/ràng buộc mới (`ADD`)');
    if (/\bMODIFY\s+(?:COLUMN\s+)?|\bALTER\s+COLUMN\b/i.test(compact)) ops.push('sửa kiểu dữ liệu hoặc thuộc tính cột (`MODIFY` / `ALTER COLUMN`)');
    if (/\bCHANGE\s+(?:COLUMN\s+)?|\bRENAME\s+COLUMN\b/i.test(compact)) ops.push('đổi tên cột');
    if (/\bDROP\s+(?:COLUMN\s+|FOREIGN\s+KEY|INDEX|CONSTRAINT)/i.test(compact)) ops.push('xóa cột/ràng buộc thừa (`DROP`)');
    steps.push({
      title: 'Chỉnh sửa cấu trúc bảng hiện có (ALTER TABLE)',
      codeRef: tbls.join(', ') || undefined,
      detail: `Áp dụng lệnh \`ALTER TABLE\` trên ${tbls.join(', ') || 'bảng mục tiêu'} để ${ops.join(', ') || 'cập nhật định nghĩa cột và ràng buộc'}.`,
    });
  } else if (sqlType === 'INSERT' || /^\s*INSERT\s+INTO\b/i.test(compact)) {
    const tbl = compact.match(/INSERT\s+INTO\s+[`"\[]?([A-Za-z0-9_]+)[`"\]]?/i)?.[1];
    steps.push({
      title: 'Thêm bản ghi mới (INSERT INTO)',
      codeRef: tbl ? `INSERT INTO ${tbl}` : undefined,
      detail: /\bSELECT\b/i.test(compact)
        ? `Dùng mẫu \`INSERT INTO ${tbl || '...'} (...) SELECT ...\` để lọc/tính toán trực tiếp từ bảng nguồn rồi chèn hàng loạt vào bảng đích.`
        : `Liệt kê rõ danh sách cột mục tiêu và truyền giá trị khớp thứ tự kiểu dữ liệu trong mệnh đề \`VALUES (...)\`.`,
    });
  } else if (sqlType === 'UPDATE' || /^\s*UPDATE\b/i.test(compact)) {
    const tbl = compact.match(/UPDATE\s+[`"\[]?([A-Za-z0-9_]+)[`"\]]?/i)?.[1];
    steps.push({
      title: 'Xác định bảng cập nhật & biểu thức SET',
      codeRef: tbl ? `UPDATE ${tbl} SET ...` : undefined,
      detail: `Cập nhật giá trị mới trên bảng \`${tbl || 'mục tiêu'}\` thông qua mệnh đề \`SET\`. ${
        /\bJOIN\b/i.test(compact)
          ? 'Kết hợp `JOIN` để đối chiếu điều kiện/giá trị tổng hợp từ bảng liên quan (cũng giúp tránh lỗi Error 1093 trên MySQL).'
          : ''
      }`,
    });
    if (/\bWHERE\b/i.test(compact)) {
      steps.push({
        title: 'Khoanh vùng chính xác dòng cần sửa (WHERE)',
        detail: /\bEXISTS\b|\bIN\s*\(\s*SELECT\b/i.test(compact)
          ? 'Dùng truy vấn con (`EXISTS` / `IN (SELECT ...)`) trong `WHERE` để chỉ cập nhật đúng tập bản ghi thỏa điều kiện nghiệp vụ, tuyệt đối không sửa nhầm toàn bảng.'
          : 'Lọc chặt điều kiện trong `WHERE` để bảo đảm chỉ các bản ghi đạt tiêu chuẩn mới bị thay đổi.',
      });
    }
  } else if (sqlType === 'DELETE' || /^\s*DELETE\b/i.test(compact)) {
    steps.push({
      title: 'Xác định bản ghi mục tiêu cần xóa (DELETE)',
      detail: /\bJOIN\b/i.test(compact)
        ? 'Dùng `DELETE alias FROM ... JOIN ...` để nối bảng xác định chính xác dòng trùng lặp hoặc dòng thỏa điều kiện liên bảng trước khi xóa.'
        : 'Dùng `DELETE FROM ... WHERE ...` để chỉ loại bỏ các bản ghi thỏa điều kiện, giữ nguyên dữ liệu hợp lệ.',
    });
    if (/\bNOT\s+EXISTS\b|\bNOT\s+IN\b/i.test(compact)) {
      steps.push({
        title: 'Kiểm tra loại trừ an toàn trước khi xóa',
        detail: 'Sử dụng `NOT EXISTS` / `NOT IN` để chắc chắn chỉ xóa những bản ghi không còn liên kết/giao dịch hợp lệ, tránh vi phạm ràng buộc khóa ngoại.',
      });
    }
  } else {
    // SELECT breakdown in SQL logical execution order
    const fromTables = [...compact.matchAll(/\bFROM\s+[`"\[]?([A-Za-z0-9_]+)[`"\]]?/gi)].map((m) => `\`${m[1]}\``);
    const joinMatches = [...compact.matchAll(/\b((?:LEFT|RIGHT|FULL|CROSS|INNER)\s+)?JOIN\s+[`"\[]?([A-Za-z0-9_]+)[`"\]]?/gi)];

    if (fromTables.length > 0 || joinMatches.length > 0) {
      const uniqueFrom = Array.from(new Set(fromTables));
      const joinDesc = joinMatches.map((m) => `${(m[1] || 'INNER ').trim()} JOIN \`${m[2]}\``);
      steps.push({
        title: 'Chọn nguồn dữ liệu & Kết nối bảng (FROM / JOIN)',
        codeRef: uniqueFrom.slice(0, 3).join(', '),
        detail:
          joinDesc.length > 0
            ? `Bắt đầu từ bảng ${uniqueFrom[0] || 'nguồn'} rồi nối tiếp theo khóa ngoại: ${joinDesc.slice(0, 4).join(' → ')}. ${
                /\bLEFT\s+JOIN\b/i.test(compact)
                  ? 'Dùng `LEFT JOIN` để giữ lại cả những bản ghi bên trái không có dữ liệu khớp bên phải.'
                  : ''
              }`
            : `Lấy dữ liệu trực tiếp từ bảng ${uniqueFrom.join(', ')}.`,
      });
    }

    if (/\bWHERE\b/i.test(compact)) {
      const whereFeatures: string[] = [];
      if (/\bIS\s+(?:NOT\s+)?NULL\b/i.test(compact)) whereFeatures.push('kiểm tra giá trị rỗng bằng `IS NULL / IS NOT NULL`');
      if (/\bBETWEEN\b/i.test(compact)) whereFeatures.push('lọc theo đoạn giá trị `BETWEEN`');
      if (/\bLIKE\b/i.test(compact)) whereFeatures.push('tìm kiếm mẫu chuỗi bằng `LIKE`');
      if (/\bNOT\s+EXISTS\b/i.test(compact)) whereFeatures.push('loại trừ an toàn bằng `NOT EXISTS` (tránh bẫy NULL của `NOT IN`)');
      else if (/\bEXISTS\b/i.test(compact)) whereFeatures.push('kiểm tra tồn tại bằng `EXISTS`');
      else if (/\bIN\s*\(\s*SELECT\b/i.test(compact)) whereFeatures.push('so khớp tập giá trị bằng truy vấn con `IN (SELECT ...)`');
      steps.push({
        title: 'Lọc bản ghi thỏa điều kiện (WHERE)',
        detail:
          whereFeatures.length > 0
            ? `Loại bỏ các dòng không đạt yêu cầu ngay trước khi gom nhóm/hiển thị: ${whereFeatures.join('; ')}.`
            : 'Lọc các hàng thỏa điều kiện đề bài ngay sau bước `FROM`/`JOIN` trước khi tính toán kết quả.',
      });
    }

    if (/\bGROUP\s+BY\b/i.test(compact)) {
      const aggs = ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'].filter((fn) =>
        new RegExp(`\\b${fn}\\s*\\(`, 'i').test(compact)
      );
      steps.push({
        title: /\bHAVING\b/i.test(compact) ? 'Gom nhóm (GROUP BY) & Lọc nhóm (HAVING)' : 'Gom nhóm & Tính hàm gộp (GROUP BY)',
        codeRef: aggs.length > 0 ? aggs.join(', ') : undefined,
        detail: `Gom các bản ghi có cùng khóa nhóm và áp dụng hàm tổng hợp ${
          aggs.map((a) => `\`${a}()\``).join(', ') || 'thống kê'
        }.${
          /\bHAVING\b/i.test(compact)
            ? ' Sau đó dùng `HAVING` để lọc điều kiện trên kết quả đã gom nhóm (điều mà `WHERE` không làm được).'
            : ''
        }`,
      });
    }

    if (/\bOVER\s*\(/i.test(compact)) {
      const wfns = ['ROW_NUMBER', 'DENSE_RANK', 'RANK', 'SUM', 'AVG', 'LAG', 'LEAD', 'COUNT'].filter((fn) =>
        new RegExp(`\\b${fn}\\s*\\([^)]*\\)\\s*OVER\\s*\\(`, 'i').test(compact)
      );
      steps.push({
        title: 'Tính toán cửa sổ (Window Function OVER)',
        codeRef: wfns.join(', ') || 'OVER (...)',
        detail: `Dùng hàm cửa sổ ${wfns.map((f) => `\`${f}() OVER (...)\``).join(', ') || '`OVER (...)`'} để xếp hạng hoặc tính lũy kế theo từng phân vùng (\`PARTITION BY\`) mà vẫn giữ nguyên chi tiết từng dòng.`,
      });
    }

    if (/\bUNION(?:\s+ALL)?\b/i.test(compact)) {
      steps.push({
        title: 'Gộp tập kết quả đa nguồn (UNION)',
        detail: /\bUNION\s+ALL\b/i.test(compact)
          ? 'Dùng `UNION ALL` để giữ nguyên mọi bản ghi (không tự ý khử các con số trùng nhau khi cộng gộp doanh thu/thống kê) và tối ưu tốc độ.'
          : 'Dùng `UNION` để hợp nhất 2 tập truy vấn cùng cấu trúc cột và tự động loại bỏ bản ghi trùng lặp.',
      });
    }

    if (/\bCASE\s+WHEN\b/i.test(compact)) {
      steps.push({
        title: 'Phân nhánh logic / Conditional Aggregation (CASE WHEN)',
        detail: 'Dùng biểu thức `CASE WHEN ... THEN ... ELSE ... END` để phân loại hoặc đếm/cộng có điều kiện ngay trong câu `SELECT`.',
      });
    }

    if (/\bORDER\s+BY\b|\bLIMIT\b|\bTOP\s+\d+/i.test(compact)) {
      steps.push({
        title: 'Định dạng đầu ra, Sắp xếp & Giới hạn (SELECT / ORDER BY)',
        detail: `Chọn đúng danh sách cột (kèm bí danh \`AS\` nếu cần), sắp xếp chuẩn theo tiêu chí \`ORDER BY\`${
          /\bLIMIT\b|\bTOP\s+\d+/i.test(compact) ? ' và lấy đúng số dòng đứng đầu bằng `LIMIT` / `TOP`.' : '.'
        }`,
      });
    }
  }

  // Helpful SQL craft notes
  if (/\bCOALESCE\b|\bIFNULL\b|\bISNULL\b/i.test(compact)) {
    notes.push('Dùng `COALESCE` / `IFNULL` để đổi `NULL` thành giá trị mặc định (thường là `0`), tránh làm mất hoặc lệch kết quả phép tính.');
  }
  if (/\bCOUNT\s*\(\s*DISTINCT\b/i.test(compact)) {
    notes.push('Dùng `COUNT(DISTINCT ...)` để chống đếm trùng khi bảng bị nhân bản dòng sau phép `JOIN`.');
  }
  if (/\bROUND\b|\bCAST\b/i.test(compact)) {
    notes.push('Ép kiểu / làm tròn bằng `ROUND` hoặc `CAST(... AS DECIMAL(...))` để tránh lỗi chia số nguyên và khớp chính xác chữ số thập phân.');
  }
  if (/\bDISTINCT\b/i.test(compact) && !/\bCOUNT\s*\(\s*DISTINCT\b/i.test(compact)) {
    notes.push('Từ khóa `DISTINCT` bảo đảm mỗi thực thể chỉ xuất hiện một lần trong bảng kết quả.');
  }
  const comments = extractInlineComments(code, '--');
  for (const c of comments) {
    notes.push(c);
  }
  if (notes.length === 0) {
    notes.push(
      language === 'mysql'
        ? 'Truy vấn tuân thủ cú pháp chuẩn MySQL/MariaDB; chú ý tên cột đầu ra và thứ tự `ORDER BY` khớp đúng yêu cầu đề bài.'
        : 'Truy vấn tương thích tốt với T-SQL/MySQL; kiểm tra kỹ tên bí danh cột và xử lý giá trị `NULL` ở các trường hợp biên.'
    );
  }

  return {
    overview,
    steps: steps.length > 0 ? steps : [{ title: 'Cấu trúc truy vấn', detail: 'Thực thi trực tiếp câu lệnh SQL theo đúng yêu cầu bảng và cột đầu ra của đề bài.' }],
    complexity: 'Thứ tự thực thi logic SQL: `FROM / JOIN → WHERE → GROUP BY → HAVING → SELECT → DISTINCT → ORDER BY → LIMIT/TOP`.',
    notes: notes.slice(0, 4),
  };
}

function explainPythonSolution(problem: ProblemDetail, code: string): SolutionWalkthrough {
  const lines = cleanLines(code);
  const steps: ExplanationStep[] = [];
  const notes: string[] = [];
  const firstHint = normalizeFirstHint(problem);
  const overview =
    firstHint ||
    `Lời giải Python cài đặt thuật toán cho bài "${problem.title}" theo luồng đọc dữ liệu chuẩn → xử lý trọng tâm → in kết quả đúng định dạng.`;

  // 1. Imports & I/O
  const imports = lines
    .filter((l) => l.startsWith('import ') || l.startsWith('from '))
    .map((l) => l.replace(/^from\s+([^\s]+)\s+import\s+/, '$1: ').replace(/^import\s+/, ''));
  const usesFile = /\bopen\s*\(/.test(code) || problem.input_mode === 'file';
  const usesSysStdin = /sys\.stdin/.test(code);
  steps.push({
    title: 'Bước 1 · Đọc dữ liệu đầu vào & Khởi tạo',
    codeRef: imports.length > 0 ? imports.slice(0, 3).join(', ') : undefined,
    detail: usesFile
      ? `Mở tệp \`${problem.input_filename || 'DATA.in'}\` bằng \`open(..., encoding="utf-8")\` để đọc dữ liệu an toàn và tách các giá trị cần xử lý.`
      : usesSysStdin
      ? 'Đọc nhanh toàn bộ luồng `sys.stdin` (bằng `.read().split()` hoặc `.splitlines()`), tránh chậm I/O và tránh lỗi thừa khoảng trắng/dòng trống khi có nhiều bộ test.'
      : 'Đọc trực tiếp đầu vào từ `input()`, tách dữ liệu và ép đúng kiểu số/xâu trước khi tính toán.',
  });

  // 2. Classes / Functions
  const classes = [...code.matchAll(/^class\s+([A-Za-z_][A-Za-z0-9_]*)/gm)].map((m) => m[1]);
  const funcs = [...code.matchAll(/^def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/gm)].map((m) => ({
    name: m[1],
    args: m[2].trim(),
  }));

  if (classes.length > 0) {
    steps.push({
      title: 'Bước 2 · Mô hình hóa lớp đối tượng (OOP)',
      codeRef: classes.map((c) => `class ${c}`).join(', '),
      detail: `Đóng gói dữ liệu và hành vi vào ${classes.map((c) => `\`${c}\``).join(', ')} (khởi tạo trong \`__init__\`, định dạng xuất qua \`__str__\` hoặc phương thức so sánh) để code sạch và dễ mở rộng.`,
    });
  }
  if (funcs.length > 0) {
    const fnSummary = funcs
      .slice(0, 4)
      .map((f) => `\`${f.name}(${f.args})\``)
      .join(', ');
    steps.push({
      title: classes.length > 0 ? 'Bước 3 · Các hàm xử lý nghiệp vụ' : 'Bước 2 · Phân tách hàm xử lý logic',
      codeRef: funcs.slice(0, 3).map((f) => `${f.name}()`).join(', '),
      detail: `Tách bài toán thành hàm riêng ${fnSummary} giúp giảm lặp code, dễ kiểm thử từng điều kiện biên và dễ đọc luồng chạy chính.`,
    });
  }

  // 3. Core algorithmic techniques detected
  const patterns: string[] = [];
  if (/\bCounter\b|\bdefaultdict\b|\bdict\b|\{\}/.test(code)) patterns.push('bảng băm (`dict`/`Counter`) để đếm/tra cứu trong $O(1)$');
  if (/\bset\s*\(/.test(code)) patterns.push('tập hợp `set` để khử trùng và kiểm tra thành viên nhanh');
  if (/\bheapq\b/.test(code)) patterns.push('hàng đợi ưu tiên `heapq` ($O(\\log N)$ mỗi thao tác)');
  if (/\bdeque\b/.test(code)) patterns.push('hàng đợi hai đầu `deque` (phù hợp BFS / cửa sổ trượt trong $O(1)$)');
  if (/\bbisect/.test(code)) patterns.push('tìm kiếm nhị phân `bisect` ($O(\\log N)$)');
  if (/\bsorted\s*\(|\.sort\s*\(/.test(code)) patterns.push('sắp xếp có khóa tùy biến `key=lambda` ($O(N \\log N)$)');
  if (/\bdp\b|\bmemo\b|@lru_cache|@cache/.test(code)) patterns.push('quy hoạch động / ghi nhớ trạng thái (`dp` / memoization) tránh tính lặp');
  if (/\bitertools\b|\bpermutations\b|\bcombinations\b/.test(code)) patterns.push('sinh tổ hợp/hoán vị chuẩn bằng `itertools`');
  if (/\bmath\.gcd\b|\bisqrt\b|\bsqrt\b/.test(code)) patterns.push('tối ưu toán học bằng `math.gcd` / duyệt ước tới $\\sqrt{n}$');
  if (/\bre\.(?:findall|sub|match|search|split)\b/.test(code)) patterns.push('biểu thức chính quy `re` để tách/lọc mẫu văn bản chính xác');

  steps.push({
    title: `Bước ${steps.length + 1} · Thuật toán trọng tâm & In kết quả`,
    detail:
      patterns.length > 0
        ? `Áp dụng ${patterns.join('; ')}; cuối cùng gom kết quả và xuất theo đúng khuôn dạng đề bài yêu cầu.`
        : 'Duyệt qua từng bộ test/phần tử bằng vòng lặp và nhánh điều kiện gọn gàng, sau đó in kết quả chuẩn xác ra `stdout`.',
  });

  // Complexity estimate
  let complexity = `Giới hạn bài: ${formatRuntimeSec(problem.time_limit_ms || 2000)} · ${problem.memory_limit_mb || 128} MB.`;
  if (/\bheapq\b|\bbisect\b|\bsorted\s*\(|\.sort\s*\(/.test(code)) {
    complexity = `Độ phức tạp chủ đạo $O(N \\log N)$ nhờ sắp xếp/heap/tìm kiếm nhị phân · Giới hạn ${formatRuntimeSec(problem.time_limit_ms || 2000)} / ${problem.memory_limit_mb || 128} MB.`;
  } else if (/\bdeque\b|\bCounter\b|\bdefaultdict\b/.test(code)) {
    complexity = `Độ phức tạp tuyến tính $O(N)$ (hoặc $O(V+E)$) nhờ cấu trúc tra cứu $O(1)$ · Giới hạn ${formatRuntimeSec(problem.time_limit_ms || 2000)} / ${problem.memory_limit_mb || 128} MB.`;
  }

  for (const c of extractInlineComments(code, '#')) {
    notes.push(c);
  }
  if (/sys\.setrecursionlimit/.test(code)) {
    notes.push('Có tăng `sys.setrecursionlimit(...)` để tránh lỗi `RecursionError` trên test sâu.');
  }
  if (/f["'][^"']*:\.\d+f/.test(code) || /format\s*\(/.test(code)) {
    notes.push('Chú ý định dạng chữ số thập phân (`:.2f`, `:.3f`, ...) khớp tuyệt đối với Expected Output.');
  }
  if (notes.length === 0) {
    notes.push('Python hỗ trợ số nguyên độ chính xác tùy ý (`int`), nhưng khi số test lớn cần hạn chế gọi `input()` rời rạc và tránh tạo bản sao chuỗi trong vòng lặp dài.');
  }

  return {
    overview,
    steps,
    complexity,
    notes: notes.slice(0, 4),
  };
}

function explainJavaSolution(problem: ProblemDetail, code: string): SolutionWalkthrough {
  const steps: ExplanationStep[] = [];
  const notes: string[] = [];
  const firstHint = normalizeFirstHint(problem);
  const overview =
    firstHint ||
    `Lời giải Java cài đặt bài "${problem.title}" với cấu trúc lớp rõ ràng, xử lý đầu vào an toàn và định dạng kết quả chuẩn CodePTIT.`;

  // 1. I/O
  const usesFile = /new\s+File\s*\(|FileInputStream|FileReader/.test(code) || problem.input_mode === 'file';
  const usesBuffered = /BufferedReader/.test(code);
  steps.push({
    title: 'Bước 1 · Khai báo gói thư viện & Đọc dữ liệu',
    codeRef: usesBuffered ? 'BufferedReader' : usesFile ? `Scanner(new File("${problem.input_filename || 'DATA.in'}"))` : 'Scanner(System.in)',
    detail: usesFile
      ? `Đọc dữ liệu từ tệp \`${problem.input_filename || 'DATA.in'}\` (${usesBuffered ? '`BufferedReader`' : '`Scanner(new File(...))`'}) với khai báo \`throws Exception\` trên hàm \`main\`.`
      : usesBuffered
      ? 'Dùng `BufferedReader` kết hợp `StringTokenizer` để tăng tốc đọc dữ liệu lớn, tránh TLE khi có hàng chục nghìn dòng.'
      : 'Dùng `Scanner(System.in)` đọc lần lượt các giá trị (chú ý dùng `Integer.parseInt(sc.nextLine().trim())` khi trộn đọc số và chuỗi có dấu cách).',
  });

  // 2. Classes & OOP
  const classes = [...code.matchAll(/\bclass\s+([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]);
  const helperClasses = classes.filter((c) => c !== 'Main');
  if (helperClasses.length > 0) {
    const usesComparable = /\bimplements\s+Comparable\b/.test(code);
    const usesToString = /\btoString\s*\(\s*\)/.test(code);
    steps.push({
      title: 'Bước 2 · Thiết kế lớp đối tượng (OOP)',
      codeRef: helperClasses.slice(0, 4).join(', '),
      detail: `Tách thực thể nghiệp vụ thành lớp ${helperClasses.slice(0, 4).map((c) => `\`${c}\``).join(', ')} (không khai báo \`public\` nếu nằm chung tệp \`Main.java\`).${
        usesComparable ? ' Triển khai `Comparable` (`compareTo`) để chuẩn hóa thứ tự sắp xếp.' : ''
      }${usesToString ? ' Ghi đè `toString()` để in đối tượng ngắn gọn và thống nhất.' : ''}`,
    });
  }

  // 3. Core techniques
  const patterns: string[] = [];
  if (/\bBigInteger\b|\bBigDecimal\b/.test(code)) patterns.push('`BigInteger` / `BigDecimal` xử lý số nguyên lớn vượt phạm vi `long`');
  if (/\bHashMap\b|\bLinkedHashMap\b|\bTreeMap\b/.test(code)) patterns.push('`Map` (`HashMap`/`TreeMap`/`LinkedHashMap`) để ánh xạ hoặc đếm tần suất');
  if (/\bHashSet\b|\bTreeSet\b|\bLinkedHashSet\b/.test(code)) patterns.push('`Set` (`TreeSet`/`HashSet`) để khử trùng và tự động giữ thứ tự');
  if (/\bPriorityQueue\b/.test(code)) patterns.push('hàng đợi ưu tiên `PriorityQueue`');
  if (/\bArrayDeque\b|\bQueue\b|\bStack\b/.test(code)) patterns.push('ngăn xếp / hàng đợi (`ArrayDeque`/`Stack`/`Queue`)');
  if (/\bCollections\.sort\b|\bArrays\.sort\b|\.sort\s*\(/.test(code)) patterns.push('sắp xếp bằng `Collections.sort` / `Arrays.sort` kèm `Comparator`');
  if (/\bStringBuilder\b/.test(code)) patterns.push('`StringBuilder` ghép/đảo xâu trong $O(N)$ thay vì nối `+` lặp lại');

  steps.push({
    title: `Bước ${steps.length + 1} · Xử lý thuật toán & Xuất kết quả`,
    detail:
      patterns.length > 0
        ? `Kết hợp ${patterns.join('; ')}, cuối cùng in kết quả theo đúng định dạng yêu cầu bằng \`System.out.println\` / \`String.format\`.`
        : 'Thực thi thuật toán chính theo từng bộ test bằng vòng lặp và các phương thức phụ trợ, in kết quả chuẩn xác ra `stdout`.',
  });

  const complexity =
    /\bCollections\.sort\b|\bArrays\.sort\b|\bTreeMap\b|\bTreeSet\b|\bPriorityQueue\b/.test(code)
      ? `Độ phức tạp chủ đạo $O(N \\log N)$ · Giới hạn ${formatRuntimeSec(problem.time_limit_ms || 2000)} / ${problem.memory_limit_mb || 128} MB.`
      : `Giới hạn bài: ${formatRuntimeSec(problem.time_limit_ms || 2000)} · ${problem.memory_limit_mb || 128} MB (JVM chạy với \`-Xmx${problem.memory_limit_mb || 128}m\`).`;

  for (const c of extractInlineComments(code, '//')) {
    notes.push(c);
  }
  if (/\bString\.format\b|\bprintf\b/.test(code)) {
    notes.push('Dùng `String.format` / `System.out.printf` để cố định số chữ số thập phân hoặc đệm số 0 ở mã đối tượng (`%02d`, `%03d`).');
  }
  if (/\blong\b/.test(code)) {
    notes.push('Sử dụng kiểu `long` cho tổng/tích lớn nhằm tránh tràn số nguyên 32-bit `int`.');
  }
  if (notes.length === 0) {
    notes.push('Đặt tên lớp chính trùng tệp (`public class Main`), giữ các lớp phụ không `public` và cẩn thận xả bộ đệm dòng `sc.nextLine()` sau `nextInt()`.');
  }

  return {
    overview,
    steps,
    complexity,
    notes: notes.slice(0, 4),
  };
}

function explainCppCSolution(
  problem: ProblemDetail,
  code: string,
  language: JudgeLanguage
): SolutionWalkthrough {
  const isC = language === 'c';
  const langName = isC ? 'C (GCC)' : 'C++17';
  const steps: ExplanationStep[] = [];
  const notes: string[] = [];
  const firstHint = normalizeFirstHint(problem);
  const overview =
    firstHint ||
    `Lời giải ${langName} cài đặt thuật toán cho bài "${problem.title}" theo luồng tối ưu tốc độ I/O → cấu trúc dữ liệu phù hợp → xuất kết quả chính xác.`;

  // 1. Headers & I/O setup
  const headers = [...code.matchAll(/#\s*include\s*[<"]([^>"]+)[>"]/g)].map((m) => `<${m[1]}>`);
  const usesFastIo = /sync_with_stdio|cin\.tie/.test(code);
  const usesFile = /freopen\s*\(|ifstream/.test(code) || problem.input_mode === 'file';
  steps.push({
    title: 'Bước 1 · Khai báo thư viện & Đọc dữ liệu đầu vào',
    codeRef: headers.length > 0 ? headers.slice(0, 3).join(', ') : undefined,
    detail: usesFile
      ? `Chuyển hướng hoặc mở tệp \`${problem.input_filename || 'DATA.in'}\` (${isC ? '`freopen` / `FILE*`' : '`freopen` / `ifstream`'}) để đọc dữ liệu và ghi kết quả ra \`stdout\`.`
      : usesFastIo
      ? 'Bật Fast I/O (`ios::sync_with_stdio(false); cin.tie(nullptr);`) và đọc từng bộ test/biến đầu vào để tránh TLE trên test lớn.'
      : isC
      ? 'Dùng `scanf` / `fgets` đọc dữ liệu đầu vào chuẩn xác và nhẹ bộ nhớ.'
      : 'Đọc dữ liệu đầu vào từ `cin` (chú ý `cin.ignore()` trước `getline` nếu trộn đọc số và xâu có dấu cách).',
  });

  // 2. Helper structs & functions
  const structs = [...code.matchAll(/\b(?:struct|class)\s+([A-Za-z_]\w*)/g)].map((m) => m[1]);
  const funcs = [
    ...code.matchAll(
      /^\s*(?:inline\s+|static\s+)?(?:void|int|long\s+long|ll|bool|double|string|auto|Node\s*\*)\s+([A-Za-z_]\w*)\s*\([^;]*\)\s*\{/gm
    ),
  ]
    .map((m) => m[1])
    .filter((name) => name !== 'main');

  if (structs.length > 0) {
    steps.push({
      title: 'Bước 2 · Khai báo cấu trúc dữ liệu tự định nghĩa',
      codeRef: structs.slice(0, 4).map((s) => `struct ${s}`).join(', '),
      detail: `Đóng gói dữ liệu nút/cạnh/đối tượng vào ${structs.slice(0, 4).map((s) => `\`${s}\``).join(', ')} giúp thao tác cây, đồ thị hoặc sắp xếp nhiều tiêu chí gọn gàng.`,
    });
  }
  if (funcs.length > 0) {
    steps.push({
      title: `Bước ${steps.length + 1} · Phân tách hàm xử lý thuật toán`,
      codeRef: funcs.slice(0, 4).map((f) => `${f}()`).join(', '),
      detail: `Tách các bước lõi vào hàm ${funcs.slice(0, 4).map((f) => `\`${f}()\``).join(', ')} giúp dễ theo dõi trạng thái đệ quy, quay lui hoặc xử lý từng bộ test độc lập.`,
    });
  }

  // 3. Algorithmic & STL techniques detected
  const patterns: string[] = [];
  if (/\bpriority_queue\b/.test(code)) patterns.push('hàng đợi ưu tiên `priority_queue` ($O(\\log N)$ mỗi thao tác, dùng cho Dijkstra/Prim/Tham lam)');
  if (/\b(?:queue|deque)\b/.test(code)) patterns.push('hàng đợi `queue`/`deque` (phù hợp BFS / cửa sổ trượt trong $O(1)$)');
  if (/\bstack\b/.test(code)) patterns.push('ngăn xếp `stack` (duyệt biểu thức / ngoặc / ngăn xếp đơn điệu)');
  if (/\b(?:unordered_map|unordered_set)\b/.test(code)) patterns.push('bảng băm `unordered_map`/`unordered_set` tra cứu trung bình $O(1)$');
  if (/\b(?:map|set|multiset)\b/.test(code)) patterns.push('cây cân bằng `set`/`map` duy trì thứ tự trong $O(\\log N)$');
  if (/\b(?:sort|qsort|stable_sort)\s*\(/.test(code)) patterns.push('sắp xếp $O(N \\log N)$ bằng `sort`/`qsort`');
  if (/\b(?:lower_bound|upper_bound|binary_search)\b/.test(code)) patterns.push('tìm kiếm nhị phân `lower_bound`/`upper_bound` trong $O(\\log N)$');
  if (/\bnext_permutation\b|\bprev_permutation\b/.test(code)) patterns.push('sinh hoán vị kế tiếp theo thứ tự từ điển');
  if (/\bdp\s*\[|\bmemo\s*\[/.test(code)) patterns.push('quy hoạch động (`dp[...]`) lưu kết quả bài toán con tránh tính lặp');
  if (/\b(?:adj|ke|visited|vis|dist|parent)\b/.test(code)) patterns.push('biểu diễn đồ thị (danh sách kề / mảng đánh dấu / truy vết)');
  if (/\b(?:left|right|root)\b/.test(code) && /\bNode\b/i.test(code)) patterns.push('duyệt và thao tác trên cây nhị phân / cây tìm kiếm nhị phân');

  steps.push({
    title: `Bước ${steps.length + 1} · Thuật toán trọng tâm & Xuất kết quả`,
    detail:
      patterns.length > 0
        ? `Kết hợp ${patterns.join('; ')}; sau đó in kết quả theo đúng định dạng yêu cầu (${isC ? '`printf`' : '`cout`'}).`
        : `Thực thi thuật toán chính cho từng bộ test, xử lý đầy đủ điều kiện dừng và xuất kết quả ra \`stdout\`.`,
  });

  // Complexity hint
  let complexity = `Giới hạn bài: ${formatRuntimeSec(problem.time_limit_ms || 1000)} · ${problem.memory_limit_mb || 128} MB.`;
  if (/\b(?:priority_queue|sort|qsort|lower_bound|upper_bound|map|set)\b/.test(code)) {
    complexity = `Độ phức tạp chủ đạo $O(N \\log N)$ (hoặc $O((V+E)\\log V)$) nhờ sắp xếp / heap / tìm kiếm nhị phân · Giới hạn ${formatRuntimeSec(problem.time_limit_ms || 1000)} / ${problem.memory_limit_mb || 128} MB.`;
  } else if (/\b(?:queue|deque|stack|unordered_map)\b/.test(code)) {
    complexity = `Độ phức tạp tuyến tính $O(N)$ (hoặc $O(V+E)$) · Giới hạn ${formatRuntimeSec(problem.time_limit_ms || 1000)} / ${problem.memory_limit_mb || 128} MB.`;
  }

  for (const c of extractInlineComments(code, '//')) {
    notes.push(c);
  }
  if (/\blong\s+long\b|\bint64_t\b|\btypedef\s+long\s+long\b/.test(code)) {
    notes.push('Sử dụng kiểu 64-bit `long long` để tránh tràn số nguyên 32-bit `int` (vượt $2 \\cdot 10^9$).');
  }
  if (/\b1000000007\b|\b1e9\s*\+\s*7\b|\bMOD\b/.test(code)) {
    notes.push('Lấy dư theo modulo ($10^9 + 7$) ngay sau mỗi phép cộng/nhân để giữ giá trị nằm trong phạm vi 64-bit.');
  }
  if (notes.length === 0) {
    notes.push(
      isC
        ? 'Khi dùng C11 (GCC), chú ý khởi tạo lại mảng trạng thái giữa các bộ test và không dùng `gets()` (dùng `fgets()` thay thế).'
        : 'Với C++17 (G++), ưu tiên `\'\\n\'` thay cho `endl` để tránh flush bộ đệm lặp lại và nhớ reset mảng/vector toàn cục giữa các bộ test.'
    );
  }

  return {
    overview,
    steps,
    complexity,
    notes: notes.slice(0, 4),
  };
}

function explainMultiLangDsaSolution(
  problem: ProblemDetail,
  code: string,
  language: 'javascript' | 'go' | 'rust'
): SolutionWalkthrough {
  const label = formatLanguageLabel(language);
  const firstHint = normalizeFirstHint(problem);
  const overview =
    firstHint ||
    `Lời giải ${label} cài đặt bài "${problem.title}" theo chuẩn đọc đầu vào nhanh, xử lý thuật toán trọng tâm và ghi kết quả chuẩn xác ra stdout.`;

  const ioDetail =
    language === 'javascript'
      ? 'Đọc toàn bộ luồng đầu vào bằng `fs.readFileSync(0, "utf8")` (hoặc đọc tệp nếu bài dùng file input), tách token để xử lý nhanh.'
      : language === 'go'
      ? 'Dùng `bufio.NewReader` và `bufio.NewWriter` (kèm `defer out.Flush()`) để tối ưu tốc độ I/O trên các bộ test lớn.'
      : 'Đọc đầu vào một lần qua `std::io::Read` và gom đầu ra bằng `BufWriter` / `String` để tránh tốn thời gian khóa stdout từng dòng.';

  const steps: ExplanationStep[] = [
    {
      title: 'Bước 1 · Khởi tạo & Đọc dữ liệu đầu vào',
      detail: ioDetail,
    },
    {
      title: 'Bước 2 · Cài đặt cấu trúc dữ liệu & Thuật toán chính',
      detail: `Áp dụng thuật toán cho chủ đề "${problem.subtopic || problem.topic || 'CTDL & GT'}" bằng các cấu trúc chuẩn của ${label}, xử lý từng bộ test độc lập và in kết quả chuẩn xác.`,
    },
  ];

  const notes = extractInlineComments(code, '//');
  if (notes.length === 0) {
    if (language === 'javascript') {
      notes.push('Trong JavaScript, nhớ truyền hàm so sánh `(a, b) => a - b` cho `.sort()` khi sắp xếp số và dùng `BigInt` khi giá trị vượt $2^{53} - 1$.');
    } else if (language === 'go') {
      notes.push('Trong Go, luôn gọi `out.Flush()` trước khi thoát hàm `main` khi dùng `bufio.Writer`.');
    } else {
      notes.push('Trong Rust, chú ý ép kiểu chỉ số `usize` và dùng `i64`/`u64` cho tổng/tích lớn tránh tràn số.');
    }
  }

  return {
    overview,
    steps,
    complexity: `Giới hạn bài: ${formatRuntimeSec(problem.time_limit_ms || 1000)} · ${problem.memory_limit_mb || 128} MB.`,
    notes: notes.slice(0, 4),
  };
}

export function buildReferenceCodeExplanation(
  problem: ProblemDetail,
  code: string,
  language: JudgeLanguage
): SolutionWalkthrough {
  if (problem.subject === 'sql' || language === 'mysql' || language === 'tsql') {
    return explainSqlSolution(problem, code, language);
  }
  if (language === 'cpp' || language === 'c') {
    return explainCppCSolution(problem, code, language);
  }
  if (language === 'javascript' || language === 'go' || language === 'rust') {
    return explainMultiLangDsaSolution(problem, code, language);
  }
  if (language === 'java' || (problem.subject === 'java' && language !== 'python')) {
    return explainJavaSolution(problem, code);
  }
  if (problem.subject === 'dsa' && language !== 'python') {
    return explainCppCSolution(problem, code, 'cpp');
  }
  return explainPythonSolution(problem, code);
}

export function isSqlLanguage(language?: string | null): boolean {
  if (!language) return false;
  const norm = language.trim().toLowerCase();
  return (
    norm === 'sql' ||
    norm === 'mysql' ||
    norm === 'mariadb' ||
    norm === 'tsql' ||
    norm === 't-sql' ||
    norm === 'mssql' ||
    norm === 'sqlserver'
  );
}

export function formatRuntimeMs(runtimeMs?: number | null): string {
  if (runtimeMs === undefined || runtimeMs === null || Number.isNaN(runtimeMs)) {
    return '—';
  }
  const safe = Math.max(0, Math.round(runtimeMs));
  return `${safe} ms`;
}

export function formatRuntimeSec(runtimeMs?: number | null): string {
  if (runtimeMs === undefined || runtimeMs === null || Number.isNaN(runtimeMs)) {
    return '—';
  }
  const safe = Math.max(0, runtimeMs);
  if (safe > 0 && safe < 10) {
    return '0.01s';
  }
  return `${(safe / 1000).toFixed(2)}s`;
}

export function formatRuntimeForLanguage(
  runtimeMs?: number | null,
  languageOrSubject?: string | null
): string {
  if (isSqlLanguage(languageOrSubject)) {
    return formatRuntimeMs(runtimeMs);
  }
  return formatRuntimeSec(runtimeMs);
}

export function formatMemoryKb(memoryKb?: number | null): string | null {
  if (memoryKb === undefined || memoryKb === null || memoryKb <= 0) return null;
  if (memoryKb < 1024) {
    return `${Math.round(memoryKb)} KB`;
  }
  const mb = memoryKb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export function formatLanguageLabel(language?: string | null): string {
  if (!language) return '—';
  const norm = language.trim().toLowerCase();
  if (norm === 'c') return 'C (GCC)';
  if (norm === 'cpp' || norm === 'c++' || norm === 'cxx' || norm === 'cc') return 'C++17';
  if (norm === 'python' || norm === 'python3' || norm === 'py') return 'Python 3';
  if (norm === 'java') return 'Java';
  if (norm === 'javascript' || norm === 'js' || norm === 'node' || norm === 'nodejs') {
    return 'JavaScript (Node)';
  }
  if (norm === 'go' || norm === 'golang') return 'Go';
  if (norm === 'rust' || norm === 'rs') return 'Rust';
  if (norm === 'mysql' || norm === 'mariadb') return 'MySQL';
  if (norm === 'tsql' || norm === 't-sql') return 'T-SQL';
  if (norm === 'sql') return 'SQL';
  return language;
}

export function formatSubmissionTimestamp(iso?: string | null): string {
  if (!iso) return '—';
  const trimmed = iso.trim();
  // SQLite CURRENT_TIMESTAMP emits UTC "YYYY-MM-DD HH:MM:SS" without a timezone suffix.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}Z`
    : trimmed;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return trimmed;
  const pad = (n: number) => String(n).padStart(2, '0');
  const hh = pad(d.getHours());
  const mm = pad(d.getMinutes());
  const ss = pad(d.getSeconds());
  const dd = pad(d.getDate());
  const mo = pad(d.getMonth() + 1);
  const yy = String(d.getFullYear()).slice(-2);
  return `${hh}:${mm}:${ss} ${dd}/${mo}/${yy}`;
}
