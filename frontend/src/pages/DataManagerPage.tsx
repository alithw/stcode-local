import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Code2,
  Database,
  Download,
  FileJson,
  FileQuestion,
  Info,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../contexts/ToastContext';
import type { ImportSummaryResponse, StatsResponse } from '../types/api';
import { ErrorBanner, SkeletonCard } from '../components/EmptyState';
import { HighlightedCode } from '../components/HighlightedCode';

const JSON_BUNDLE_EXAMPLE = `{
  "version": "1.0",
  "problems": [
    {
      "code": "PY_CUSTOM_01",
      "subject": "python",
      "title": "Tên bài tập",
      "topic": "Chủ đề",
      "difficulty": "easy",
      "statement_md": "Nội dung đề bài Markdown + $LaTeX$",
      "input_mode": "stdin",
      "test_cases": [
        { "idx": 1, "input_data": "5\\n", "expected_output": "120\\n", "is_sample": true }
      ]
    }
  ],
  "quiz_questions": [
    {
      "question_code": "PY-Q-CUSTOM-1",
      "subject": "python",
      "chapter": "Chương 1: Nhập xuất & Kiểu dữ liệu",
      "prompt_md": "Kết quả của \`type(3 / 2)\` trong Python 3 là gì?",
      "options": ["int", "float", "decimal", "number"],
      "correct_answers": [1],
      "is_multi": false,
      "explanation_md": "Toán tử \`/\` luôn thực hiện phép chia thực trả về \`float\`; dùng \`//\` để chia lấy nguyên."
    }
  ]
}`;

export function DataManagerPage() {
  const { pushToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dragging, setDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastImport, setLastImport] = useState<ImportSummaryResponse | null>(null);
  const [showGuide, setShowGuide] = useState(false);

  const loadStats = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getStats();
      setStats(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể tải thống kê hệ thống');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStats();
  }, []);

  const processFile = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.json')) {
      pushToast({
        kind: 'error',
        title: 'Định dạng không hợp lệ',
        description: 'Vui lòng chọn tệp dữ liệu chuẩn .json.',
      });
      return;
    }

    setImporting(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const summary = await api.importBundle(parsed);
      setLastImport(summary);
      pushToast({
        kind: 'success',
        title: `Đã import thành công tệp ${file.name}`,
        description: formatImportSummary(summary),
      });
      await loadStats();
    } catch (e) {
      pushToast({
        kind: 'error',
        title: 'Import thất bại',
        description: e instanceof Error ? e.message : 'JSON không đúng cấu trúc',
      });
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const data = await api.exportBundle();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const today = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `stcode-backup-${today}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      pushToast({
        kind: 'success',
        title: 'Đã xuất bản sao lưu JSON',
        description: `Tệp stcode-backup-${today}.json đã được tải xuống.`,
      });
    } catch (e) {
      pushToast({
        kind: 'error',
        title: 'Lỗi khi xuất dữ liệu',
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-200/80 dark:border-[#30363D]">
        <div>
          <p className="section-label">Kho dữ liệu cục bộ (SQLite)</p>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-[#F0F6FC] mt-1">
            Quản lý dữ liệu &amp; Sao lưu
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Theo dõi thống kê ngân hàng bài tập, nhập thêm gói JSON (khóa học, bài tập, bộ đề) hoặc xuất bản sao lưu toàn bộ.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button type="button" onClick={loadStats} className="btn-secondary text-xs">
            <RefreshCw className="w-3.5 h-3.5" />
            Làm mới
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExport}
            className="btn-primary text-xs"
          >
            <Download className="w-3.5 h-3.5" />
            {exporting ? 'Đang xuất...' : 'Export sao lưu JSON'}
          </button>
        </div>
      </div>

      {/* Live Stats Grid */}
      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <SkeletonCard lines={1} />
          <SkeletonCard lines={1} />
          <SkeletonCard lines={1} />
          <SkeletonCard lines={1} />
        </div>
      ) : error ? (
        <ErrorBanner message={error} onRetry={loadStats} />
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <StatTile
            icon={<BookOpen className="w-4 h-4 text-accent dark:text-blue-400" />}
            label="Khóa học / Bài học"
            value={`${stats?.courses ?? 0} / ${stats?.lessons ?? 0}`}
            sub={`${stats?.modules ?? 0} chương lý thuyết`}
          />
          <StatTile
            icon={<Code2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
            label="Bài tập thực hành"
            value={String(stats?.problems_total ?? stats?.problems ?? 0)}
            sub={`${stats?.problems_solved ?? 0} đã AC · ${stats?.test_cases ?? 0} test case`}
          />
          <StatTile
            icon={<Database className="w-4 h-4 text-accent dark:text-blue-400" />}
            label="SQL Datasets"
            value={String(stats?.sql_datasets ?? 0)}
            sub="T-SQL & MySQL sandbox"
          />
          <StatTile
            icon={<FileQuestion className="w-4 h-4 text-accent dark:text-blue-400" />}
            label="Câu hỏi trắc nghiệm"
            value={String(stats?.quiz_questions ?? 0)}
            sub={`${stats?.submissions ?? 0} bài nộp · ${stats?.quiz_attempts ?? 0} lượt thi`}
          />
        </div>
      )}

      {/* Drag & Drop JSON Import */}
      <section className="card-editorial p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#F0F6FC]">
              Import gói dữ liệu JSON (UPSERT không trùng lặp)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Hỗ trợ các mảng tùy chọn: <code className="font-mono">courses</code>,{' '}
              <code className="font-mono">sql_datasets</code>,{' '}
              <code className="font-mono">problems</code>,{' '}
              <code className="font-mono">quiz_questions</code> (đa môn:{' '}
              <code className="font-mono">"sql"</code>, <code className="font-mono">"python"</code>,{' '}
              <code className="font-mono">"java"</code>, <code className="font-mono">"dsa"</code> hoặc môn tự đặt).
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowGuide((g) => !g)}
            className="btn-secondary text-xs shrink-0"
          >
            <Info className="w-3.5 h-3.5" />
            {showGuide ? 'Ẩn hướng dẫn' : 'Hướng dẫn export PTIT'}
          </button>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-lg p-10 text-center cursor-pointer transition-colors ${
            dragging
              ? 'border-accent bg-accent/5 dark:bg-blue-500/10'
              : 'border-slate-300/90 dark:border-[#30363D] hover:border-accent/60 bg-canvas-light/60 dark:bg-canvas-dark/50'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) processFile(f);
            }}
          />
          <div className="w-11 h-11 mx-auto rounded-lg border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark flex items-center justify-center text-accent dark:text-blue-400 mb-3">
            {importing ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Upload className="w-5 h-5" />}
          </div>
          <p className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC]">
            {importing ? 'Đang nạp dữ liệu vào SQLite...' : 'Kéo thả tệp .json vào đây hoặc nhấp để chọn tệp'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Hệ thống tự động cập nhật bản ghi trùng mã và giữ nguyên tiến độ học tập hiện tại của bạn.
          </p>
        </div>

        {lastImport && (
          <div className="p-4 rounded-md border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-500/10 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-xs text-emerald-900 dark:text-emerald-200">
              <p className="font-semibold">Kết quả import gần nhất:</p>
              <p className="mt-0.5 tabular-nums-mono">{formatImportSummary(lastImport)}</p>
            </div>
          </div>
        )}
      </section>

      {/* Personal Browser Export Instructions */}
      {showGuide && (
        <section className="card-editorial p-6 space-y-4">
          <div className="flex items-center gap-2">
            <FileJson className="w-4 h-4 text-accent dark:text-blue-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#F0F6FC]">
              Cách xuất thêm đề cá nhân từ db.ptit.edu.vn / code.ptit.edu.vn
            </h2>
          </div>

          <div className="text-sm text-slate-700 dark:text-slate-300 space-y-2.5 leading-relaxed">
            <p>
              Ứng dụng STCode hoạt động hoàn toàn cục bộ và <strong>không bao giờ</strong> yêu cầu tài khoản hay mật khẩu trường. Nếu bạn muốn bổ sung thêm bài tập hoặc câu hỏi trắc nghiệm từ phiên trình duyệt đã đăng nhập của chính mình:
            </p>
            <ol className="list-decimal pl-5 space-y-1.5 text-xs sm:text-sm">
              <li>
                Mở tài liệu hướng dẫn chi tiết tại tệp{' '}
                <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-recessed-light dark:bg-recessed-dark">
                  tools/browser_export_guide.md
                </code>{' '}
                trong thư mục dự án.
              </li>
              <li>
                Chuyển đổi dữ liệu đã lưu sang định dạng gói JSON chuẩn (ví dụ bên dưới) và kéo thả trực tiếp vào khung Import ở trên, hoặc chạy lệnh CLI{' '}
                <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-recessed-light dark:bg-recessed-dark">
                  cargo run -- import path/to/bundle.json
                </code>. Với <code className="font-mono text-xs">quiz_questions</code>, trường{' '}
                <code className="font-mono text-xs">subject</code> hỗ trợ{' '}
                <code className="font-mono text-xs">"sql" | "python" | "java" | "dsa" | &lt;custom&gt;</code> — bất kỳ môn mới nào (ví dụ <code className="font-mono text-xs">"cpp"</code>) sẽ tự động xuất hiện tại trang Trắc nghiệm (<code className="font-mono text-xs">/quiz</code>).
              </li>
            </ol>

            <pre className="p-3.5 rounded-lg border border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark font-mono text-xs overflow-x-auto text-slate-800 dark:text-slate-200">
              <HighlightedCode code={JSON_BUNDLE_EXAMPLE} language="json" />
            </pre>
          </div>
        </section>
      )}
    </div>
  );
}

function StatTile({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
}) {
  return (
    <div className="card-editorial p-4">
      <div className="flex items-center justify-between">
        <span className="section-label">{label}</span>
        {icon}
      </div>
      <div className="mt-2 text-2xl font-bold tabular-nums-mono text-slate-900 dark:text-[#F0F6FC]">
        {value}
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums-mono">{sub}</p>
    </div>
  );
}

function formatImportSummary(s: ImportSummaryResponse): string {
  const parts: string[] = [];
  const courses = s.courses_upserted ?? s.courses ?? 0;
  const lessons = s.lessons_upserted ?? s.lessons ?? 0;
  const datasets = s.sql_datasets_upserted ?? s.sql_datasets ?? 0;
  const problems = s.problems_upserted ?? s.problems ?? 0;
  const testCases = s.test_cases_upserted ?? s.test_cases ?? 0;
  const quiz = s.quiz_questions_upserted ?? s.quiz_questions ?? 0;
  if (courses) parts.push(`${courses} khóa học`);
  if (lessons) parts.push(`${lessons} bài học`);
  if (datasets) parts.push(`${datasets} dataset SQL`);
  if (problems) parts.push(`${problems} bài tập`);
  if (testCases) parts.push(`${testCases} test case`);
  if (quiz) parts.push(`${quiz} câu trắc nghiệm`);
  return parts.length > 0 ? parts.join(' · ') : s.message || 'Đã cập nhật dữ liệu thành công.';
}
