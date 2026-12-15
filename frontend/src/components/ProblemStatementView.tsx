import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Lightbulb,
  Sparkles,
  Table2,
} from 'lucide-react';
import { parseDatasetSchema } from '../api/client';
import type { JudgeLanguage, ProblemDetail } from '../types/api';
import { buildReferenceCodeExplanation, formatRuntimeSec } from '../lib/codeExplanation';
import { MarkdownView } from './MarkdownView';
import { HighlightedCode } from './HighlightedCode';
import { SqlExpectedOrPre } from './CodeRunnerPanel';
import { DifficultyBadge, InputModeBadge, SubjectBadge } from './VerdictBadge';

interface HintItem {
  title: string;
  content: string;
}

const TRIVIAL_CODES = new Set(['CHELLO', 'PY00000', 'PY01000', 'HELLOFILE', 'J07001']);
const TRIVIAL_TITLE_RE =
  /^(hello(\s+world|\s+file)?|in\s+ra\s+màn\s+hình|đọc\s+file\s+văn\s+bản)$/i;

function isTrivialProblem(problem: ProblemDetail): boolean {
  if (TRIVIAL_CODES.has((problem.code || '').trim().toUpperCase())) {
    return true;
  }
  if (TRIVIAL_TITLE_RE.test((problem.title || '').trim())) {
    return true;
  }
  if (problem.subject !== 'sql' && problem.reference_solution) {
    const codeLines = problem.reference_solution
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('//'));
    const joined = codeLines.join('\n');
    const hasControlFlow = /\b(for|while|if|def|class|switch)\b/.test(joined);
    if (codeLines.length <= 2 && !hasControlFlow) {
      return true;
    }
  }
  return false;
}

function normalizeStoredHints(rawHints: ProblemDetail['hints']): HintItem[] {
  if (!Array.isArray(rawHints) || rawHints.length === 0) {
    return [];
  }
  const normalized: HintItem[] = [];
  for (const item of rawHints) {
    if (typeof item === 'string') {
      const content = item.trim();
      if (content) {
        normalized.push({
          title: `Gợi ý ${normalized.length + 1}`,
          content,
        });
      }
      continue;
    }
    if (item && typeof item === 'object' && typeof item.content === 'string') {
      const content = item.content.trim();
      if (content) {
        const title =
          typeof item.title === 'string' && item.title.trim().length > 0
            ? item.title.trim()
            : `Gợi ý ${normalized.length + 1}`;
        normalized.push({ title, content });
      }
    }
  }
  return normalized;
}

function buildProblemHints(problem: ProblemDetail, language: JudgeLanguage): HintItem[] {
  const topicLower = `${problem.topic || ''} ${problem.subtopic || ''} ${problem.title || ''}`.toLowerCase();
  const stmtLower = (problem.statement_md || '').toLowerCase();
  const refLower = (problem.reference_solution || '').toLowerCase();

  if (problem.subject === 'python') {
    const dataParts: string[] = [];
    if (problem.input_mode === 'file') {
      dataParts.push(
        `Mở tệp "${problem.input_filename || 'DATA.in'}" bằng \`with open(..., "r", encoding="utf-8")\` để đọc dữ liệu an toàn theo từng dòng hoặc tách token.`
      );
    } else if (stmtLower.includes('bộ test') || stmtLower.includes('dòng đầu')) {
      dataParts.push(
        'Đề bài có nhiều bộ test: đọc số lượng bộ test `t` ở đầu, hoặc gom token bằng `sys.stdin.read().split()` để tránh lỗi khoảng trắng/dòng trống.'
      );
    } else {
      dataParts.push(
        'Đọc dữ liệu từ `stdin` bằng `input().strip()` hoặc `sys.stdin.read().split()`, ép đúng kiểu số nguyên/thực trước khi tính.'
      );
    }
    if (refLower.includes('counter') || refLower.includes('defaultdict') || topicLower.includes('từ điển') || topicLower.includes('dict')) {
      dataParts.push('Cân nhắc dùng `dict` hoặc `collections.Counter` để đếm tần suất / ánh xạ trong O(1).');
    } else if (refLower.includes('set(') || topicLower.includes('tập hợp')) {
      dataParts.push('Dùng `set` để loại phần tử trùng lặp và kiểm tra tồn tại nhanh.');
    } else if (refLower.includes('heapq')) {
      dataParts.push('Dùng `heapq` (hàng đợi ưu tiên) để lấy min/max động theo từng bước.');
    } else if (refLower.includes('bisect')) {
      dataParts.push('Sắp xếp dữ liệu và kết hợp `bisect` để tìm kiếm nhị phân trong O(log N).');
    } else if (refLower.includes('class ') || topicLower.includes('đối tượng')) {
      dataParts.push('Tổ chức mỗi thực thể thành một `class` có `__init__`, các phương thức xử lý và `__str__` để xuất đúng định dạng.');
    }

    let algoHint = '';
    if (topicLower.includes('nguyên tố') || refLower.includes('isqrt') || topicLower.includes('ước')) {
      algoHint = 'Kiểm tra ước/nguyên tố chỉ cần duyệt đến `int(n ** 0.5) + 1`, hoặc dùng Sàng Eratosthenes nếu cần kiểm tra nhiều số.';
    } else if (topicLower.includes('quy hoạch động') || topicLower.includes('dp') || topicLower.includes('dãy con')) {
      algoHint = 'Xác định rõ trạng thái bài toán con `dp[i]` và công thức chuyển trạng thái từ các phần tử trước đó.';
    } else if (topicLower.includes('đệ quy') || topicLower.includes('quay lui') || topicLower.includes('hoán vị') || topicLower.includes('tổ hợp')) {
      algoHint = 'Viết hàm đệ quy quay lui (hoặc dùng `itertools`) theo đúng thứ tự từ điển yêu cầu, nhớ điều kiện dừng rõ ràng.';
    } else if (topicLower.includes('ma trận')) {
      algoHint = 'Lưu dữ liệu dưới dạng mảng 2 chiều (list lồng list) và chú ý chỉ số hàng/cột khi duyệt biên hoặc xoay ma trận.';
    } else if (topicLower.includes('xâu') || topicLower.includes('chuỗi') || refLower.includes('re.')) {
      algoHint = 'Tách bài toán xử lý xâu thành các bước nhỏ: chuẩn hóa khoảng trắng/hoa-thường (`lower()`, `split()`), hoặc dùng `re` / slicing `[::-1]`.';
    } else if (topicLower.includes('sắp xếp') || refLower.includes('sort(') || refLower.includes('sorted(')) {
      algoHint = 'Dùng `sorted(..., key=lambda x: ...)` với tuple nhiều tiêu chí (dùng dấu `-` hoặc `reverse` cho tiêu chí giảm dần).';
    } else {
      algoHint = `Tách bài toán "${problem.subtopic || problem.topic || 'xử lý dữ liệu'}" thành từng bước tuần tự từ đọc dữ liệu → biến đổi → in kết quả.`;
    }

    const edgeHint =
      'Kiểm tra kỹ các trường hợp biên (số 0, số âm, số nguyên rất lớn, xâu rỗng), định dạng làm tròn (`f"{val:.2f}"`) và chữ hoa/thường từng ký tự của output.';

    return [
      { title: 'Phân tích dữ liệu & Cấu trúc', content: dataParts.join(' ') },
      { title: 'Hướng tiếp cận & Thuật toán', content: algoHint },
      { title: 'Trường hợp biên & Lưu ý cài đặt', content: edgeHint },
    ];
  }

  if (problem.subject === 'java') {
    const dataParts: string[] = [
      'Giữ lớp chính là `public class Main` chứa `main` (các lớp phụ đặt trong cùng tệp không dùng `public`).',
    ];
    if (problem.input_mode === 'file') {
      dataParts.push(
        `Đọc tệp "${problem.input_filename || 'DATA.in'}" bằng \`Scanner(new File("${problem.input_filename || 'DATA.in'}"))\` và khai báo \`throws Exception\`.`
      );
    } else {
      dataParts.push(
        'Nếu đọc cả số và xâu có dấu cách, dùng `Integer.parseInt(sc.nextLine().trim())` hoặc xả bộ đệm `sc.nextLine()` để tránh trôi dòng.'
      );
    }
    if (refLower.includes('biginteger') || topicLower.includes('lớn')) {
      dataParts.push('Dùng `java.math.BigInteger` vì giá trị có thể vượt giới hạn `long`.');
    } else if (refLower.includes('treemap') || refLower.includes('hashmap')) {
      dataParts.push('Dùng `HashMap` / `TreeMap` (tự sắp xếp theo khóa) để thống kê tần suất hoặc tra cứu.');
    } else if (refLower.includes('arraylist')) {
      dataParts.push('Dùng `ArrayList<T>` để lưu danh sách động và dễ dàng sắp xếp.');
    }

    let algoHint = '';
    if (topicLower.includes('lớp') || topicLower.includes('đối tượng') || topicLower.includes('hướng đối tượng') || refLower.includes('comparable')) {
      algoHint = 'Tạo lớp đối tượng riêng với các thuộc tính `private`, constructor chuẩn hóa dữ liệu, phương thức tính toán và `Comparable<T>` / `toString()`.';
    } else if (topicLower.includes('xâu') || topicLower.includes('chuỗi') || refLower.includes('stringbuilder')) {
      algoHint = 'Dùng `StringBuilder` khi nối/đảo xâu trong vòng lặp, kết hợp `trim().split("\\\\s+")` để tách từ chuẩn.';
    } else if (topicLower.includes('mảng') || topicLower.includes('collections') || topicLower.includes('sắp xếp')) {
      algoHint = 'Sắp xếp bằng `Arrays.sort` hoặc `Collections.sort` với `Comparator`, chú ý tiêu chí phụ khi hai phần tử bằng nhau.';
    } else if (topicLower.includes('nguyên tố') || topicLower.includes('ước')) {
      algoHint = 'Duyệt ước đến `Math.sqrt(n)` hoặc dựng mảng sàng nguyên tố trước khi trả lời nhiều bộ test.';
    } else {
      algoHint = `Bám sát yêu cầu chủ đề "${problem.subtopic || problem.topic || 'Java OOP'}", chia nhỏ xử lý thành các phương thức rõ ràng.`;
    }

    const edgeHint =
      'Chú ý tràn kiểu `int` (dùng `long` khi tích/tổng lớn hơn $2 \\cdot 10^9$), định dạng số thực `String.format("%.2f", ...)` và đóng `Scanner` / xử lý đúng thứ tự dữ liệu đầu vào.';

    return [
      { title: 'Phân tích dữ liệu & Cấu trúc', content: dataParts.join(' ') },
      { title: 'Hướng tiếp cận & Thuật toán', content: algoHint },
      { title: 'Trường hợp biên & Lưu ý cài đặt', content: edgeHint },
    ];
  }

  // SQL 3-step hints
  const sqlType = (problem.sql_type || 'SELECT').toUpperCase();
  const tableNames = parseDatasetSchema(problem.sql_dataset?.schema_json).tables.map((t) => t.name);
  const hint1 =
    tableNames.length > 0
      ? `Xác định các bảng cần dùng trong lược đồ (\`${tableNames.slice(0, 6).join('`, `')}${tableNames.length > 6 ? '`, ...' : '`'}\`) cùng khóa chính (PK) và khóa ngoại (FK) liên kết giữa chúng.`
      : 'Xác định các bảng liên quan, khóa chính (PK) và khóa ngoại (FK) trước khi viết truy vấn.';

  let hint2 = '';
  if (sqlType === 'SELECT') {
    if (topicLower.includes('cte') || topicLower.includes('window') || topicLower.includes('rank') || refLower.includes('over (')) {
      hint2 = 'Dùng CTE (`WITH cte AS (...)`) kết hợp hàm cửa sổ `ROW_NUMBER()` / `DENSE_RANK() OVER (PARTITION BY ... ORDER BY ...)` để lấy top theo nhóm.';
    } else if (topicLower.includes('subquery') || topicLower.includes('exists') || topicLower.includes('lượng từ') || refLower.includes('exists')) {
      hint2 = 'Với điều kiện lượng từ ("tất cả", "chỉ", "chưa từng"), cân nhắc dùng `NOT EXISTS (...)` tương quan hoặc `LEFT JOIN ... WHERE ... IS NULL`.';
    } else if (topicLower.includes('group by') || topicLower.includes('hàm gộp') || refLower.includes('group by')) {
      hint2 = 'Kết hợp `GROUP BY` theo các cột định danh, tính toán bằng `COUNT` / `SUM` / `AVG` và lọc sau khi gom nhóm bằng `HAVING`.';
    } else if (topicLower.includes('join') || refLower.includes(' join ')) {
      hint2 = 'Dùng `INNER JOIN` (hoặc `LEFT JOIN` nếu cần giữ bản ghi không khớp) theo đúng cặp `FK = PK`, đặt alias ngắn gọn cho từng bảng.';
    } else {
      hint2 = 'Chọn đúng các cột yêu cầu trong `SELECT`, lọc bản ghi bằng `WHERE` và sắp xếp kết quả bằng `ORDER BY`.';
    }
  } else {
    hint2 = `Đây là bài toán \`${sqlType}\`: viết câu lệnh \`${sqlType}\` hoàn chỉnh (có thể lồng subquery hoặc ` + '`EXISTS`' + ` trong \`WHERE\`) bảo đảm đúng ràng buộc dữ liệu.`;
  }

  const dialectNote =
    language === 'mysql'
      ? 'Đang chọn MySQL (MariaDB): dùng `LIMIT N` thay `TOP N`, `CONCAT()` nối chuỗi, `AUTO_INCREMENT` cho cột tự tăng.'
      : 'Đang chọn T-SQL (SQL Server): dùng `TOP N`, `GETDATE()`, chuỗi Unicode `N\'...\'`, `IDENTITY(1,1)` cho cột tự tăng.';
  const hint3 = `Kiểm tra tên cột đầu ra, trường hợp \`NULL\` (cẩn thận khi dùng \`NOT IN\`), điều kiện lọc trùng (\`DISTINCT\`) và thứ tự \`ORDER BY\`. ${dialectNote}`;

  return [
    { title: 'Xác định bảng & Mối quan hệ', content: hint1 },
    { title: 'Chiến lược truy vấn & Mệnh đề', content: hint2 },
    { title: 'Trường hợp biên & Cú pháp Dialect', content: hint3 },
  ];
}

function buildProblemSkeleton(problem: ProblemDetail, language: JudgeLanguage): string {
  const tableNames = parseDatasetSchema(problem.sql_dataset?.schema_json).tables.map((t) => t.name);
  if (language === 'python') {
    const fname = problem.input_filename || 'DATA.in';
    const readBlock =
      problem.input_mode === 'file'
        ? `with open("${fname}", "r", encoding="utf-8") as f:\n        lines = [line.strip() for line in f if line.strip()]`
        : `lines = [line.strip() for line in sys.stdin.read().splitlines() if line.strip()]`;
    return [
      'import sys',
      '',
      'def solve():',
      `    ${readBlock}`,
      '    if not lines:',
      '        return',
      '    # Bước 1: Tách dữ liệu đầu vào (ví dụ: t = int(lines[0]) hoặc n = int(lines[0]))',
      '    # Bước 2: Xử lý thuật toán chính theo đề bài',
      '    # Bước 3: In kết quả đúng định dạng Expected Output',
      '',
      'if __name__ == "__main__":',
      '    solve()',
      '',
    ].join('\n');
  }

  if (language === 'java') {
    const fname = problem.input_filename || 'DATA.in';
    const topicLower = `${problem.topic || ''} ${problem.subtopic || ''}`.toLowerCase();
    const needsHelperClass = topicLower.includes('lớp') || topicLower.includes('đối tượng');
    const scannerLine =
      problem.input_mode === 'file'
        ? `Scanner sc = new Scanner(new File("${fname}"));`
        : 'Scanner sc = new Scanner(System.in);';
    const lines = [
      'import java.io.*;',
      'import java.util.*;',
      '',
    ];
    if (needsHelperClass) {
      lines.push(
        '// Định nghĩa lớp đối tượng (không dùng public)',
        'class Item {',
        '    // TODO: khai báo thuộc tính private, constructor và phương thức xử lý',
        '    @Override',
        '    public String toString() {',
        '        return "";',
        '    }',
        '}',
        ''
      );
    }
    lines.push(
      'public class Main {',
      '    public static void main(String[] args) throws Exception {',
      `        ${scannerLine}`,
      '        if (!sc.hasNext()) return;',
      '        // Bước 1: Đọc input (chú ý sc.nextLine() nếu sau nextInt/nextDouble)',
      '        // Bước 2: Xử lý & in kết quả bằng System.out.println(...)',
      '    }',
      '}',
      ''
    );
    return lines.join('\n');
  }

  // SQL skeleton
  const mainTable = tableNames[0] || 'TEN_BANG';
  const secondTable = tableNames[1];
  const sqlType = (problem.sql_type || 'SELECT').toUpperCase();
  if (sqlType === 'INSERT') {
    return `-- Khung gợi ý INSERT\nINSERT INTO ${mainTable} (cot_1, cot_2)\nVALUES (...);\n`;
  }
  if (sqlType === 'UPDATE') {
    return `-- Khung gợi ý UPDATE\nUPDATE ${mainTable}\nSET cot_1 = gia_tri_moi\nWHERE dieu_kien;\n`;
  }
  if (sqlType === 'DELETE') {
    return `-- Khung gợi ý DELETE\nDELETE FROM ${mainTable}\nWHERE dieu_kien;\n`;
  }
  if (sqlType === 'CREATE' || sqlType === 'ALTER') {
    return `-- Khung gợi ý DDL (${sqlType})\n${sqlType} TABLE ${mainTable} (\n    -- Định nghĩa cột và ràng buộc PK/FK/CHECK\n);\n`;
  }
  return [
    `-- Khung gợi ý truy vấn (${language === 'mysql' ? 'MySQL' : 'T-SQL'})`,
    'SELECT /* các cột cần hiển thị theo đúng thứ tự đề bài */',
    `FROM ${mainTable} a`,
    secondTable ? `-- INNER JOIN ${secondTable} b ON a.khoa = b.khoa` : '-- JOIN ... ON ...',
    'WHERE /* điều kiện lọc dữ liệu */ 1 = 1',
    '-- GROUP BY ... HAVING ...',
    'ORDER BY /* cột sắp xếp */ ASC;',
    '',
  ].join('\n');
}

export interface ReferenceSolutionViewProps {
  problem: ProblemDetail;
  activeLanguage?: JudgeLanguage;
  onLoadSolution?: (code: string) => void;
  compact?: boolean;
}

export function ReferenceSolutionView({
  problem,
  activeLanguage,
  onLoadSolution,
  compact = false,
}: ReferenceSolutionViewProps) {
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setRevealed(false);
    setCopied(false);
  }, [problem.code]);

  const effectiveLang: JudgeLanguage =
    activeLanguage ??
    (problem.subject === 'java' ? 'java' : problem.subject === 'sql' ? 'mysql' : 'python');

  const walkthrough = useMemo(() => {
    if (!problem.reference_solution?.trim()) return null;
    return buildReferenceCodeExplanation(problem, problem.reference_solution, effectiveLang);
  }, [problem, effectiveLang]);

  const handleCopy = async () => {
    if (!problem.reference_solution) return;
    try {
      await navigator.clipboard.writeText(problem.reference_solution);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  if (!problem.reference_solution?.trim()) {
    return null;
  }

  return (
    <div className="space-y-3">
      {!revealed ? (
        <div
          className={`relative rounded-lg border border-slate-200 dark:border-[#30363D] overflow-hidden ${
            compact ? 'p-4' : 'p-6'
          }`}
        >
          <pre
            className={`font-mono text-xs select-none blur-md opacity-40 pointer-events-none overflow-hidden ${
              compact ? 'max-h-36' : 'max-h-56'
            }`}
          >
            {problem.reference_solution}
          </pre>
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-surface-light/75 dark:bg-surface-dark/75 backdrop-blur-[2px] p-4 text-center">
            <EyeOff className="w-5 h-5 text-slate-400 mb-1.5" />
            <p className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC]">
              Lời giải mẫu &amp; giải thích code đang được ẩn
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
              Nên tự thử cài đặt hoặc xem gợi ý từng bước trước. Nhấn bên dưới để xem lời giải kèm phân tích từng bước code.
            </p>
            <button
              type="button"
              onClick={() => setRevealed(true)}
              className="btn-primary text-xs mt-3"
            >
              <Eye className="w-3.5 h-3.5" />
              Xem lời giải mẫu &amp; giải thích
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 uppercase">
              Lời giải mẫu · {problem.reference_lang || problem.subject}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopy}
                className="btn-secondary text-xs py-1 px-2.5"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                Sao chép
              </button>
              {onLoadSolution && (
                <button
                  type="button"
                  onClick={() => onLoadSolution(problem.reference_solution || '')}
                  className="btn-primary text-xs py-1 px-2.5"
                >
                  Nạp vào Editor
                </button>
              )}
              <button
                type="button"
                onClick={() => setRevealed(false)}
                className="btn-ghost text-xs py-1 px-2"
              >
                <EyeOff className="w-3.5 h-3.5" />
                Ẩn
              </button>
            </div>
          </div>

          <pre className="p-3.5 rounded-lg border border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark font-mono text-xs leading-relaxed overflow-x-auto text-slate-800 dark:text-slate-200">
            <HighlightedCode
              code={problem.reference_solution}
              language={problem.reference_lang || problem.subject}
              hintLanguage={problem.subject}
            />
          </pre>

          {walkthrough && (
            <div className="rounded-lg border border-blue-200/80 dark:border-blue-500/25 bg-blue-50/40 dark:bg-blue-500/[0.06] p-3.5 space-y-3">
              <div className="flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-accent dark:text-blue-400 shrink-0" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                  Giải thích chi tiết lời giải
                </h4>
              </div>

              <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                <MarkdownView
                  content={`**Ý tưởng cốt lõi:** ${walkthrough.overview}`}
                  className="text-xs [&>p]:my-0"
                />
              </div>

              <div className="space-y-2">
                {walkthrough.steps.map((st, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-md border border-slate-200/80 dark:border-[#30363D] bg-surface-light/90 dark:bg-surface-dark/90 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-[#F0F6FC]">
                        {st.title}
                      </span>
                      {st.codeRef && (
                        <code className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-recessed-light dark:bg-recessed-dark text-accent dark:text-blue-300 border border-slate-200/70 dark:border-[#30363D]">
                          {st.codeRef}
                        </code>
                      )}
                    </div>
                    <MarkdownView
                      content={st.detail}
                      className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed [&>p]:my-0"
                    />
                  </div>
                ))}
              </div>

              {walkthrough.complexity && (
                <div className="text-xs text-slate-600 dark:text-slate-400 pt-1 border-t border-slate-200/70 dark:border-[#30363D]">
                  <MarkdownView content={walkthrough.complexity} className="text-xs [&>p]:my-0" />
                </div>
              )}

              {walkthrough.notes.length > 0 && (
                <div className="space-y-1 pt-1 border-t border-slate-200/70 dark:border-[#30363D]">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Điểm cần nhớ &amp; kinh nghiệm cài đặt</span>
                  </div>
                  <ul className="space-y-1 pl-4 list-disc text-xs text-slate-700 dark:text-slate-300">
                    {walkthrough.notes.map((n, i) => (
                      <li key={i}>
                        <MarkdownView content={n} className="text-xs [&>p]:my-0 inline" />
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface ProblemStatementViewProps {
  problem: ProblemDetail;
  activeLanguage?: JudgeLanguage;
  showHints?: boolean;
  showSolution?: boolean;
  onLoadSkeleton?: (skeleton: string) => void;
  onLoadSolution?: (code: string) => void;
  showPracticeLink?: boolean;
}

export function ProblemStatementView({
  problem,
  activeLanguage,
  showHints = true,
  showSolution = true,
  onLoadSkeleton,
  onLoadSolution,
  showPracticeLink = false,
}: ProblemStatementViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedTables, setExpandedTables] = useState<Record<string, boolean>>({});
  const [expandedHints, setExpandedHints] = useState<Record<number, boolean>>({});
  const [skeletonRevealed, setSkeletonRevealed] = useState(false);

  useEffect(() => {
    setExpandedHints({});
    setSkeletonRevealed(false);
  }, [problem.code]);

  const effectiveLang: JudgeLanguage =
    activeLanguage ??
    (problem.subject === 'java' ? 'java' : problem.subject === 'sql' ? 'tsql' : 'python');

  const sqlSchema = useMemo(
    () => parseDatasetSchema(problem.sql_dataset?.schema_json),
    [problem.sql_dataset?.schema_json]
  );

  const trivialProblem = useMemo(() => isTrivialProblem(problem), [problem]);
  const storedHints = useMemo(() => normalizeStoredHints(problem.hints), [problem.hints]);
  const hints = useMemo(() => {
    const generated = buildProblemHints(problem, effectiveLang);
    if (storedHints.length >= 2) {
      return storedHints;
    }
    if (storedHints.length === 1) {
      return [...storedHints, ...generated.slice(1)];
    }
    if (trivialProblem) {
      return generated.slice(0, 1);
    }
    return generated;
  }, [trivialProblem, storedHints, problem, effectiveLang]);
  const skeleton = useMemo(
    () => buildProblemSkeleton(problem, effectiveLang),
    [problem, effectiveLang]
  );

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  const sampleCases = (problem.test_cases ?? []).filter((t) => t.is_sample);
  const displaySamples = sampleCases.length > 0 ? sampleCases : (problem.test_cases ?? []).slice(0, 2);

  return (
    <div className="space-y-5">
      {/* Metadata badges */}
      <div className="flex flex-wrap items-center gap-2 pb-4 border-b border-slate-200/70 dark:border-[#30363D]">
        <SubjectBadge subject={problem.subject} />
        <DifficultyBadge difficulty={problem.difficulty} />
        <InputModeBadge
          inputMode={problem.input_mode}
          inputFilename={problem.input_filename}
          sqlType={problem.sql_type}
        />
        {problem.subject !== 'sql' && (
          <>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono rounded border border-slate-200 dark:border-[#30363D] text-slate-600 dark:text-slate-400">
              <Clock className="w-3 h-3" />
              {formatRuntimeSec(problem.time_limit_ms || 2000)}
            </span>
            <span className="inline-flex items-center px-2 py-0.5 text-[11px] font-mono rounded border border-slate-200 dark:border-[#30363D] text-slate-600 dark:text-slate-400">
              {problem.memory_limit_mb || 128} MB
            </span>
          </>
        )}
        <span className="text-[11px] font-mono text-slate-400 ml-auto">
          {problem.test_case_count} test
        </span>
      </div>

      {showPracticeLink && (
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="tabular-nums-mono text-xs font-semibold text-accent dark:text-blue-400">
              {problem.code}
            </span>
            <h2 className="text-base font-bold text-slate-900 dark:text-[#F0F6FC] mt-0.5">
              {problem.title}
            </h2>
          </div>
          <Link
            to={`/practice/${encodeURIComponent(problem.code)}`}
            className="btn-ghost text-xs py-1 px-2 shrink-0 text-accent dark:text-blue-400"
            title="Mở ở không gian Luyện tập đầy đủ"
          >
            <Code2 className="w-3.5 h-3.5" />
            Mở riêng →
          </Link>
        </div>
      )}

      {problem.input_mode === 'file' && (
        <div className="p-3 rounded-md border border-blue-200/80 dark:border-blue-500/25 bg-blue-50/60 dark:bg-blue-500/10 text-xs text-slate-700 dark:text-slate-300">
          Bài tập này đọc dữ liệu từ tệp{' '}
          <code className="font-mono font-semibold text-accent dark:text-blue-400">
            {problem.input_filename || 'DATA.in'}
          </code>{' '}
          nằm cùng thư mục chạy và ghi kết quả ra luồng chuẩn (<code className="font-mono">stdout</code>).
        </div>
      )}

      {/* Statement Markdown */}
      <MarkdownView content={problem.statement_md || '_Chưa có nội dung đề bài._'} />

      {/* SQL Schema Preview if SQL problem */}
      {problem.subject === 'sql' && problem.sql_dataset && (
        <div className="pt-4 border-t border-slate-200/80 dark:border-[#30363D] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-accent dark:text-blue-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC]">
                Lược đồ CSDL: {problem.sql_dataset.name}
              </h3>
            </div>
            <Link
              to={`/sql-lab?dataset=${encodeURIComponent(problem.sql_dataset.slug)}`}
              className="text-xs font-medium text-accent dark:text-blue-400 hover:underline"
            >
              Mở trong SQL Lab →
            </Link>
          </div>

          <div className="space-y-2">
            {sqlSchema.tables.map((tbl) => {
              const open = expandedTables[tbl.name] ?? true;
              return (
                <div
                  key={tbl.name}
                  className="rounded-md border border-slate-200/80 dark:border-[#30363D] overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedTables((prev) => ({ ...prev, [tbl.name]: !open }))
                    }
                    className="w-full px-3 py-2 flex items-center justify-between bg-recessed-light/70 dark:bg-recessed-dark/70 text-xs font-mono font-semibold text-slate-800 dark:text-slate-200"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Table2 className="w-3.5 h-3.5 text-slate-400" />
                      {tbl.name}
                    </span>
                    <span className="text-[11px] font-normal text-slate-400">
                      {tbl.columns.length} cột
                    </span>
                  </button>
                  {open && (
                    <div className="divide-y divide-slate-200/60 dark:divide-[#30363D]/60 text-xs">
                      {tbl.columns.map((col) => (
                        <div
                          key={col.name}
                          className="px-3 py-1.5 flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-1.5 font-mono min-w-0">
                            {col.pk && (
                              <span title="Primary Key" className="text-amber-600 dark:text-amber-400">
                                <KeyRound className="w-3 h-3" />
                              </span>
                            )}
                            <span className="text-slate-800 dark:text-slate-200 truncate">
                              {col.name}
                            </span>
                            {col.fk && (
                              <span className="text-[10px] px-1 rounded bg-slate-100 dark:bg-[#21262D] text-slate-500">
                                FK → {col.fk}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                            {col.type}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Sample Test Cases */}
      {displaySamples.length > 0 && (
        <div className="pt-4 border-t border-slate-200/80 dark:border-[#30363D] space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC]">
            Ví dụ mẫu
          </h3>
          {displaySamples.map((tc, i) => (
            <div
              key={tc.idx ?? i}
              className="rounded-lg border border-slate-200/80 dark:border-[#30363D] overflow-hidden"
            >
              <div className="px-3 py-1.5 bg-recessed-light/70 dark:bg-recessed-dark/70 border-b border-slate-200/80 dark:border-[#30363D] text-xs font-mono font-medium text-slate-600 dark:text-slate-300">
                Ví dụ #{i + 1}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-200/80 dark:divide-[#30363D]">
                {problem.subject !== 'sql' && (
                  <div className="p-3">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Input{' '}
                        {problem.input_mode === 'file' ? `(${problem.input_filename || 'DATA.in'})` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy(`in-${i}`, tc.input_data)}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white"
                      >
                        {copiedId === `in-${i}` ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        Copy
                      </button>
                    </div>
                    <pre className="font-mono text-xs whitespace-pre-wrap break-words bg-canvas-light dark:bg-canvas-dark p-2 rounded border border-slate-200/60 dark:border-[#30363D] max-h-48 overflow-auto">
                      {tc.input_data || '(trống)'}
                    </pre>
                  </div>
                )}

                <div className={`p-3 ${problem.subject === 'sql' ? 'sm:col-span-2' : ''}`}>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Expected Output
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(`out-${i}`, tc.expected_output)}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    >
                      {copiedId === `out-${i}` ? (
                        <Check className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      Copy
                    </button>
                  </div>
                  <SqlExpectedOrPre raw={tc.expected_output} isSql={problem.subject === 'sql'} />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* LeetCode-style Collapsible Hints (excluded for trivial Hello World / one-liners without stored hints) */}
      {showHints && hints.length > 0 && (
        <section className="pt-4 border-t border-slate-200/80 dark:border-[#30363D] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lightbulb className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC]">
                Gợi ý từng bước
              </h3>
            </div>
            <span className="text-[11px] text-slate-400">Nhấp để mở từng gợi ý</span>
          </div>

          <div className="divide-y divide-slate-200/80 dark:divide-[#30363D] rounded-lg border border-slate-200/80 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark overflow-hidden">
            {hints.map((hint, idx) => {
              const isOpen = !!expandedHints[idx];
              const defaultLabel = `Gợi ý ${idx + 1}`;
              const hasDistinctTitle =
                hint.title.trim().length > 0 && hint.title.trim() !== defaultLabel;
              return (
                <div key={idx}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() =>
                      setExpandedHints((prev) => ({ ...prev, [idx]: !prev[idx] }))
                    }
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-recessed-light/60 dark:hover:bg-recessed-dark/60 transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Lightbulb
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isOpen
                            ? 'text-amber-500 dark:text-amber-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      />
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {defaultLabel}
                      </span>
                      {hasDistinctTitle && (
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          · {hint.title}
                        </span>
                      )}
                    </div>
                    {isOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                  </button>
                  {isOpen && (
                    <div className="px-3.5 pb-3 pt-1 text-xs text-slate-700 dark:text-slate-300 bg-recessed-light/30 dark:bg-recessed-dark/30 leading-relaxed min-w-0 break-words">
                      <MarkdownView
                        content={hint.content}
                        className="text-xs break-words [&>p:first-child]:mt-0 [&>p:last-child]:mb-0 [&_code]:[overflow-wrap:anywhere] [&_code]:whitespace-normal"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {onLoadSkeleton && (
            <div className="pt-2 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Khung code gợi ý (Skeleton)
                </span>
                <div className="flex items-center gap-1.5">
                  {skeletonRevealed && (
                    <button
                      type="button"
                      onClick={() => onLoadSkeleton(skeleton)}
                      className="btn-primary text-[11px] py-1 px-2"
                    >
                      Nạp khung vào Editor
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSkeletonRevealed((v) => !v)}
                    className="btn-secondary text-[11px] py-1 px-2"
                  >
                    {skeletonRevealed ? (
                      <>
                        <EyeOff className="w-3 h-3" />
                        Ẩn khung code
                      </>
                    ) : (
                      <>
                        <Eye className="w-3 h-3" />
                        Hiện khung code gợi ý
                      </>
                    )}
                  </button>
                </div>
              </div>

              {skeletonRevealed && (
                <pre className="p-3 rounded-md border border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark font-mono text-xs leading-relaxed overflow-x-auto text-slate-800 dark:text-slate-200">
                  <HighlightedCode code={skeleton} language={effectiveLang} />
                </pre>
              )}
            </div>
          )}
        </section>
      )}

      {/* Spoiler-guarded Reference Solution & Detailed Code Walkthrough */}
      {showSolution && problem.reference_solution?.trim() && (
        <section className="pt-4 border-t border-slate-200/80 dark:border-[#30363D] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Eye className="w-4 h-4 text-accent dark:text-blue-400 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC]">
                Lời giải mẫu &amp; Giải thích code
              </h3>
            </div>
            <span className="text-[11px] text-slate-400">Có kèm phân tích từng bước</span>
          </div>
          <ReferenceSolutionView
            problem={problem}
            activeLanguage={effectiveLang}
            onLoadSolution={onLoadSolution}
            compact
          />
        </section>
      )}
    </div>
  );
}
