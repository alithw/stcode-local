import { type FormEvent, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Code2, RotateCcw, Search, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import type { ProblemListItem } from '../types/api';
import { EmptyState, ErrorBanner } from '../components/EmptyState';
import {
  DifficultyBadge,
  getProblemRowTone,
  InputModeBadge,
  ProblemStatusBadge,
  SubjectBadge,
} from '../components/VerdictBadge';

const SUBJECT_TABS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'python', label: 'Python' },
  { id: 'java', label: 'Java OOP' },
  { id: 'sql', label: 'SQL' },
];

const PAGE_SIZE = 30;

function getPageTokens(
  current: number,
  totalPages: number
): Array<number | 'ellipsis-left' | 'ellipsis-right'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const tokens: Array<number | 'ellipsis-left' | 'ellipsis-right'> = [1];
  let start = Math.max(2, current - 1);
  let end = Math.min(totalPages - 1, current + 1);

  if (current <= 3) {
    start = 2;
    end = 4;
  } else if (current >= totalPages - 2) {
    start = totalPages - 3;
    end = totalPages - 1;
  }

  if (start > 2) tokens.push('ellipsis-left');
  for (let i = start; i <= end; i++) tokens.push(i);
  if (end < totalPages - 1) tokens.push('ellipsis-right');
  tokens.push(totalPages);
  return tokens;
}

function PaginationBar({
  position,
  page,
  totalPages,
  total,
  onNavigate,
}: {
  position: 'top' | 'bottom';
  page: number;
  totalPages: number;
  total: number;
  onNavigate: (targetPage: number, scrollTop: boolean) => void;
}) {
  const [jumpInput, setJumpInput] = useState(String(page));

  useEffect(() => {
    setJumpInput(String(page));
  }, [page]);

  const tokens = getPageTokens(page, totalPages);
  const inputId = `practice-page-jump-${position}`;
  const scrollTop = position === 'bottom';

  const handleJumpSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(jumpInput.trim(), 10);
    const target = Number.isNaN(parsed)
      ? 1
      : Math.min(totalPages, Math.max(1, parsed));
    setJumpInput(String(target));
    onNavigate(target, scrollTop);
  };

  return (
    <div
      aria-label={position === 'top' ? 'Phân trang phía trên' : 'Phân trang phía dưới'}
      className={`flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-recessed-light/40 dark:bg-recessed-dark/40 text-xs ${
        position === 'top'
          ? 'border-b border-slate-200/80 dark:border-[#30363D]'
          : 'border-t border-slate-200/80 dark:border-[#30363D]'
      }`}
    >
      <span className="tabular-nums-mono text-slate-600 dark:text-slate-400">
        Trang {page} / {totalPages} · Tổng {total} bài
      </span>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onNavigate(page - 1, scrollTop)}
            className="btn-secondary px-2.5 py-1 text-xs"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Trước
          </button>

          <div className="flex items-center gap-1">
            {tokens.map((tok) =>
              typeof tok === 'number' ? (
                <button
                  key={tok}
                  type="button"
                  aria-current={tok === page ? 'page' : undefined}
                  onClick={() => onNavigate(tok, scrollTop)}
                  className={`min-w-[28px] h-7 px-2 rounded-md border text-xs tabular-nums-mono font-medium transition-colors ${
                    tok === page
                      ? 'border-accent bg-accent text-white shadow-hairline'
                      : 'border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark text-slate-700 dark:text-slate-300 hover:bg-recessed-light dark:hover:bg-recessed-dark'
                  }`}
                >
                  {tok}
                </button>
              ) : (
                <span
                  key={tok}
                  aria-hidden="true"
                  className="px-1 text-slate-400 dark:text-slate-500 select-none"
                >
                  ...
                </span>
              )
            )}
          </div>

          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onNavigate(page + 1, scrollTop)}
            className="btn-secondary px-2.5 py-1 text-xs"
          >
            Sau
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <form
          noValidate
          onSubmit={handleJumpSubmit}
          className="inline-flex items-center gap-1.5 pl-2 border-l border-slate-200/80 dark:border-[#30363D]"
        >
          <label
            htmlFor={inputId}
            className="text-slate-500 dark:text-slate-400 whitespace-nowrap"
          >
            Đến trang
          </label>
          <input
            id={inputId}
            type="number"
            min={1}
            max={totalPages}
            inputMode="numeric"
            value={jumpInput}
            onChange={(e) => setJumpInput(e.target.value)}
            className="w-14 px-2 py-1 text-xs text-center tabular-nums-mono rounded-md border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-canvas-dark text-slate-900 dark:text-[#F0F6FC] focus:outline-none focus:border-accent"
          />
          <button type="submit" className="btn-secondary px-2.5 py-1 text-xs">
            Đi
          </button>
        </form>
      </div>
    </div>
  );
}

export function PracticeListPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const subject = searchParams.get('subject') || 'all';
  const topic = searchParams.get('topic') || 'all';
  const difficulty = searchParams.get('difficulty') || 'all';
  const status = searchParams.get('status') || 'all';
  const page = Math.max(1, Number(searchParams.get('page') || '1'));
  const [searchInput, setSearchInput] = useState(searchParams.get('search') || '');
  const [debouncedSearch, setDebouncedSearch] = useState(searchInput);

  const [items, setItems] = useState<ProblemListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [topics, setTopics] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedSearch(searchInput);
    }, 200);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  const updateParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) {
      if (!v || v === 'all') next.delete(k);
      else next.set(k, v);
    }
    if (!('page' in patch)) {
      next.delete('page');
    }
    setSearchParams(next, { replace: true });
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getProblems({
        subject,
        topic,
        difficulty,
        status,
        search: debouncedSearch,
        page,
        limit: PAGE_SIZE,
      });
      setItems(res.items ?? []);
      setTotal(res.total ?? 0);
      setTopics(res.topics ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể tải danh sách bài tập');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [subject, topic, difficulty, status, debouncedSearch, page]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleNavigatePage = (targetPage: number, scrollTop: boolean) => {
    const clamped = Math.min(totalPages, Math.max(1, targetPage));
    updateParam({ page: String(clamped) });
    if (scrollTop) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const resetFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setSearchParams({}, { replace: true });
  };

  const problemQuerySuffix = (() => {
    const qs = new URLSearchParams();
    if (subject && subject !== 'all') qs.set('subject', subject);
    if (topic && topic !== 'all') qs.set('topic', topic);
    if (difficulty && difficulty !== 'all') qs.set('difficulty', difficulty);
    if (status && status !== 'all') qs.set('status', status);
    if (debouncedSearch.trim()) qs.set('search', debouncedSearch.trim());
    if (page > 1) qs.set('page', String(page));
    const str = qs.toString();
    return str ? `?${str}` : '';
  })();

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-200/80 dark:border-[#30363D]">
        <div>
          <p className="section-label">Hệ thống chấm bài tự động</p>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-[#F0F6FC] mt-1">
            Ngân hàng bài tập thực hành
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Chấm trực tiếp bằng Python 3.13, JDK 17 (hỗ trợ multi-class &amp; file <code className="font-mono text-xs">DATA.in</code>), SQL Server T-SQL và MariaDB MySQL.
          </p>
        </div>
        <span className="text-xs tabular-nums-mono text-slate-500 dark:text-slate-400 shrink-0">
          Hiển thị {items.length} / {total} bài tập
        </span>
      </div>

      {/* Filter Bar */}
      <div className="card-editorial p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Subject Tabs */}
          <div className="inline-flex items-center p-1 rounded-md bg-recessed-light dark:bg-recessed-dark border border-slate-200/80 dark:border-[#30363D]">
            {SUBJECT_TABS.map((tab) => {
              const active = subject === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => updateParam({ subject: tab.id, topic: null })}
                  className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                    active
                      ? 'bg-surface-light dark:bg-surface-dark text-slate-900 dark:text-[#F0F6FC] shadow-hairline'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Search input */}
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Tìm mã bài (PY01001, J04001, SQL) hoặc tên..."
              className="w-full pl-9 pr-3 py-1.5 text-sm rounded-md border border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark text-slate-900 dark:text-[#F0F6FC] placeholder:text-slate-400 focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        {/* Dropdown Filters */}
        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-slate-200/60 dark:border-[#30363D]/70">
          <select
            value={topic}
            onChange={(e) => updateParam({ topic: e.target.value })}
            aria-label="Chủ đề"
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-canvas-dark text-slate-700 dark:text-slate-200 focus:outline-none focus:border-accent max-w-[240px]"
          >
            <option value="all">Tất cả chủ đề</option>
            {topics.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={difficulty}
            onChange={(e) => updateParam({ difficulty: e.target.value })}
            aria-label="Độ khó"
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-canvas-dark text-slate-700 dark:text-slate-200 focus:outline-none focus:border-accent"
          >
            <option value="all">Mọi độ khó</option>
            <option value="warmup">Khởi động (Người mới)</option>
            <option value="easy">Cơ bản</option>
            <option value="medium">Trung bình</option>
            <option value="hard">Nâng cao</option>
          </select>

          <button
            type="button"
            onClick={() =>
              updateParam({ difficulty: difficulty === 'warmup' ? 'all' : 'warmup' })
            }
            aria-pressed={difficulty === 'warmup'}
            title="Lọc nhanh các bài Khởi động cú pháp dành cho người mới bắt đầu"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors ${
              difficulty === 'warmup'
                ? 'border-sky-400 dark:border-sky-500/60 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 shadow-hairline'
                : 'border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-canvas-dark text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-500/40 hover:text-sky-700 dark:hover:text-sky-300'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <span>Chỉ bài Khởi động</span>
          </button>

          <select
            value={status}
            onChange={(e) => updateParam({ status: e.target.value })}
            aria-label="Trạng thái"
            className="px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-canvas-dark text-slate-700 dark:text-slate-200 focus:outline-none focus:border-accent"
          >
            <option value="all">Mọi trạng thái</option>
            <option value="ac">Đã giải (AC)</option>
            <option value="attempted">Chưa đạt / Lỗi (WA, TLE, CE, RE)</option>
            <option value="todo">Chưa làm</option>
          </select>

          {(subject !== 'all' || topic !== 'all' || difficulty !== 'all' || status !== 'all' || searchInput) && (
            <button
              type="button"
              onClick={resetFilters}
              className="btn-ghost text-xs py-1.5 text-slate-500"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Đặt lại bộ lọc
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      {error ? (
        <ErrorBanner message={error} onRetry={load} />
      ) : loading ? (
        <div className="card-editorial p-6 space-y-3 animate-pulse">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-9 bg-slate-200/60 dark:bg-[#21262D] rounded" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Code2 className="w-5 h-5" />}
          title="Không tìm thấy bài tập phù hợp"
          description="Thử thay đổi bộ lọc, từ khóa tìm kiếm hoặc nạp thêm ngân hàng bài tập tại mục Dữ liệu."
          action={
            <button type="button" onClick={resetFilters} className="btn-secondary text-xs">
              Xóa bộ lọc
            </button>
          }
        />
      ) : (
        <div className="card-editorial overflow-hidden">
          {total > 0 && (
            <PaginationBar
              position="top"
              page={page}
              totalPages={totalPages}
              total={total}
              onNavigate={handleNavigatePage}
            />
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-[#30363D] bg-recessed-light/70 dark:bg-recessed-dark/70 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pl-4 pr-2 w-16 font-semibold">TT</th>
                  <th className="py-2.5 px-3 font-semibold w-32">Mã bài</th>
                  <th className="py-2.5 px-3 font-semibold">Tiêu đề</th>
                  <th className="py-2.5 px-3 font-semibold hidden md:table-cell">Chủ đề</th>
                  <th className="py-2.5 px-3 font-semibold w-24">Môn</th>
                  <th className="py-2.5 px-3 font-semibold w-28 hidden sm:table-cell">Chế độ</th>
                  <th className="py-2.5 px-3 font-semibold w-28">Độ khó</th>
                  <th className="py-2.5 pl-3 pr-4 font-semibold text-right w-20 hidden lg:table-cell">Test</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-[#30363D]">
                {items.map((p) => {
                  const tone = getProblemRowTone(p.status);
                  const problemHref = `/practice/${encodeURIComponent(p.code)}${problemQuerySuffix}`;
                  return (
                  <tr
                    key={p.code}
                    className={`${tone.rowClass} transition-colors group`}
                  >
                    <td className={`py-2.5 pl-3.5 pr-2 ${tone.firstCellClass}`}>
                      <ProblemStatusBadge status={p.status} lastVerdict={p.last_verdict} size="xs" />
                    </td>
                    <td className="py-2.5 px-3">
                      <Link
                        to={problemHref}
                        className="tabular-nums-mono text-xs font-semibold text-accent dark:text-blue-400 hover:underline"
                      >
                        {p.code}
                      </Link>
                    </td>
                    <td className="py-2.5 px-3">
                      <Link
                        to={problemHref}
                        className="font-medium text-slate-900 dark:text-[#F0F6FC] group-hover:text-accent dark:group-hover:text-blue-400 transition-colors line-clamp-1"
                      >
                        {p.title}
                      </Link>
                      {p.subtopic && (
                        <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate max-w-md md:hidden">
                          {p.topic} · {p.subtopic}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 hidden md:table-cell">
                      <div className="text-xs text-slate-600 dark:text-slate-400 truncate max-w-[220px]" title={p.topic}>
                        {p.topic || '—'}
                      </div>
                      {p.subtopic && (
                        <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate max-w-[220px]">
                          {p.subtopic}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <SubjectBadge subject={p.subject} />
                    </td>
                    <td className="py-2.5 px-3 hidden sm:table-cell">
                      <InputModeBadge
                        inputMode={p.input_mode}
                        inputFilename={p.input_filename}
                        sqlType={p.sql_type}
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      <DifficultyBadge difficulty={p.difficulty} />
                    </td>
                    <td className="py-2.5 pl-3 pr-4 text-right tabular-nums-mono text-xs text-slate-500 dark:text-slate-400 hidden lg:table-cell">
                      {p.test_case_count}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {total > 0 && (
            <PaginationBar
              position="bottom"
              page={page}
              totalPages={totalPages}
              total={total}
              onNavigate={handleNavigatePage}
            />
          )}
        </div>
      )}
    </div>
  );
}
