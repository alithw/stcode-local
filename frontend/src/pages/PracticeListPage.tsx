import { type FormEvent, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Code2,
  Database,
  FileCode2,
  GitBranch,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react';
import { api } from '../api/client';
import type { ProblemListItem, Subject } from '../types/api';
import { EmptyState, ErrorBanner } from '../components/EmptyState';
import {
  DifficultyBadge,
  getProblemRowTone,
  InputModeBadge,
  ProblemStatusBadge,
  SubjectBadge,
} from '../components/VerdictBadge';

type PageSizeOption = '20' | '50' | '100' | 'all';

const PAGE_SIZE_STORAGE_KEY = 'stcode:practice:pageSize';
const ALL_PROBLEMS_LIMIT = 2000;

const PRACTICE_SUBJECTS: Array<{
  id: Subject;
  label: string;
  title: string;
  subtitle: string;
  icon: typeof Code2;
  badgeClass: string;
  barClass: string;
}> = [
  {
    id: 'python',
    label: 'Python',
    title: 'Lập trình Python',
    subtitle: 'Cú pháp cơ bản, thuật toán và cấu trúc dữ liệu',
    icon: Code2,
    badgeClass: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20',
    barClass: 'bg-blue-500',
  },
  {
    id: 'java',
    label: 'Java OOP',
    title: 'Lập trình hướng đối tượng Java',
    subtitle: 'Lớp, đối tượng, kế thừa, đa hình và xử lý file',
    icon: FileCode2,
    badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20',
    barClass: 'bg-amber-500',
  },
  {
    id: 'sql',
    label: 'SQL',
    title: 'Cơ sở dữ liệu SQL',
    subtitle: 'Truy vấn bảng, liên kết dữ liệu và thao tác CSDL',
    icon: Database,
    badgeClass: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20',
    barClass: 'bg-emerald-500',
  },
  {
    id: 'dsa',
    label: 'CTDL & GT',
    title: 'Cấu trúc dữ liệu & Giải thuật',
    subtitle: 'Sinh, Quay lui, Tham lam, QHĐ, Ngăn xếp/Hàng đợi, Đồ thị, Cây · Đa ngôn ngữ',
    icon: GitBranch,
    badgeClass: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 border-indigo-500/20',
    barClass: 'bg-indigo-500',
  },
];

const PAGE_SIZE_OPTIONS: Array<{ value: PageSizeOption; label: string }> = [
  { value: '20', label: '20 bài' },
  { value: '50', label: '50 bài' },
  { value: '100', label: '100 bài' },
  { value: 'all', label: 'Tất cả' },
];

function parseSubject(raw: string | null): Subject | null {
  if (!raw) return null;
  const norm = raw.trim().toLowerCase();
  if (norm === 'python' || norm === 'java' || norm === 'sql' || norm === 'dsa') return norm;
  return null;
}

function parsePageSize(raw: string | null): PageSizeOption {
  if (raw === '20' || raw === '50' || raw === '100' || raw === 'all') {
    return raw;
  }
  try {
    const saved = window.localStorage.getItem(PAGE_SIZE_STORAGE_KEY);
    if (saved === '20' || saved === '50' || saved === '100' || saved === 'all') {
      return saved;
    }
  } catch {
    // ignore storage access errors
  }
  return '20';
}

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
  pageSize,
  onPageSizeChange,
  onNavigate,
}: {
  position: 'top' | 'bottom';
  page: number;
  totalPages: number;
  total: number;
  pageSize: PageSizeOption;
  onPageSizeChange: (next: PageSizeOption) => void;
  onNavigate: (targetPage: number, scrollTop: boolean) => void;
}) {
  const [jumpInput, setJumpInput] = useState(String(page));

  useEffect(() => {
    setJumpInput(String(page));
  }, [page]);

  const tokens = getPageTokens(page, totalPages);
  const inputId = `practice-page-jump-${position}`;
  const sizeId = `practice-page-size-${position}`;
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
      <div className="flex flex-wrap items-center gap-3">
        <span className="tabular-nums-mono text-slate-600 dark:text-slate-400">
          {pageSize === 'all'
            ? `Tổng ${total} bài`
            : `Trang ${page} / ${totalPages} · Tổng ${total} bài`}
        </span>

        <div className="inline-flex items-center gap-1.5 pl-3 border-l border-slate-200/80 dark:border-[#30363D]">
          <label
            htmlFor={sizeId}
            className="text-slate-500 dark:text-slate-400 whitespace-nowrap"
          >
            Hiển thị
          </label>
          <select
            id={sizeId}
            name="limit"
            value={pageSize}
            onChange={(e) => onPageSizeChange(e.target.value as PageSizeOption)}
            className="branded-select px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-canvas-dark text-slate-800 dark:text-slate-200 focus:outline-none focus:border-accent cursor-pointer"
          >
            {PAGE_SIZE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {pageSize !== 'all' && totalPages > 1 && (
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
      )}
    </div>
  );
}

export function PracticeListPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const selectedSubject = parseSubject(searchParams.get('subject'));
  const topic = searchParams.get('topic') || 'all';
  const difficulty = searchParams.get('difficulty') || 'all';
  const status = searchParams.get('status') || 'all';
  const pageSize = parsePageSize(searchParams.get('limit'));
  const page = pageSize === 'all' ? 1 : Math.max(1, Number(searchParams.get('page') || '1'));
  const [searchInput, setSearchInput] = useState(searchParams.get('search') || '');
  const [debouncedSearch, setDebouncedSearch] = useState(searchInput);

  // Stage 1: Subject stats
  const [subjectStats, setSubjectStats] = useState<
    Record<string, { total: number; solved: number }>
  >({});
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);

  // Stage 2: Subject problem list
  const [items, setItems] = useState<ProblemListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [topics, setTopics] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedSearch(searchInput);
    }, 200);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  const loadStats = async () => {
    setStatsLoading(true);
    setStatsError(null);
    try {
      const res = await api.getStats();
      const raw = res.problems_by_subject ?? {};
      const normalized: Record<string, { total: number; solved: number }> = {};
      for (const [k, v] of Object.entries(raw)) {
        if (typeof v === 'number') {
          normalized[k.toLowerCase()] = { total: v, solved: 0 };
        } else if (v && typeof v === 'object') {
          normalized[k.toLowerCase()] = {
            total: Number(v.total) || 0,
            solved: Number(v.solved) || 0,
          };
        }
      }
      setSubjectStats(normalized);
    } catch (e) {
      setStatsError(e instanceof Error ? e.message : 'Không thể tải danh sách môn học');
    } finally {
      setStatsLoading(false);
    }
  };

  useEffect(() => {
    if (!selectedSubject) {
      loadStats();
    }
  }, [selectedSubject]);

  const updateParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) {
      if (!v || (v === 'all' && k !== 'limit')) next.delete(k);
      else next.set(k, v);
    }
    if (!('page' in patch)) {
      next.delete('page');
    }
    setSearchParams(next, { replace: true });
  };

  const handleSelectSubject = (subj: Subject) => {
    const next = new URLSearchParams();
    next.set('subject', subj);
    const savedLimit = parsePageSize(searchParams.get('limit'));
    if (savedLimit !== '20') {
      next.set('limit', savedLimit);
    }
    setSearchInput('');
    setDebouncedSearch('');
    setSearchParams(next);
  };

  const handleBackToSubjects = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setSearchParams({});
  };

  const handlePageSizeChange = (nextSize: PageSizeOption) => {
    try {
      window.localStorage.setItem(PAGE_SIZE_STORAGE_KEY, nextSize);
    } catch {
      // ignore storage access errors
    }
    updateParam({ limit: nextSize === '20' ? null : nextSize, page: null });
  };

  const numericLimit = pageSize === 'all' ? ALL_PROBLEMS_LIMIT : Number(pageSize);

  const loadProblems = async () => {
    if (!selectedSubject) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.getProblems({
        subject: selectedSubject,
        topic,
        difficulty,
        status,
        search: debouncedSearch,
        page,
        limit: numericLimit,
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
    if (!selectedSubject) return;
    loadProblems();
  }, [selectedSubject, topic, difficulty, status, debouncedSearch, page, numericLimit]);

  const totalPages = pageSize === 'all' ? 1 : Math.max(1, Math.ceil(total / numericLimit));

  const handleNavigatePage = (targetPage: number, scrollTop: boolean) => {
    const clamped = Math.min(totalPages, Math.max(1, targetPage));
    updateParam({ page: clamped <= 1 ? null : String(clamped) });
    if (scrollTop) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const resetFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    const next = new URLSearchParams();
    if (selectedSubject) next.set('subject', selectedSubject);
    if (pageSize !== '20') next.set('limit', pageSize);
    setSearchParams(next, { replace: true });
  };

  // =========================================================================
  // STAGE 1: SUBJECT SELECTION LIST (/practice)
  // =========================================================================
  if (!selectedSubject) {
    return (
      <div className="max-w-4xl mx-auto space-y-5">
        <div className="pb-4 border-b border-slate-200/80 dark:border-[#30363D]">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-[#F0F6FC]">
            Luyện tập
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Chọn môn học để bắt đầu làm bài.
          </p>
        </div>

        {statsError ? (
          <ErrorBanner message={statsError} onRetry={loadStats} />
        ) : statsLoading ? (
          <div className="card-editorial divide-y divide-slate-200/70 dark:divide-[#30363D] animate-pulse">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="px-5 py-4 flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-48 bg-slate-200/70 dark:bg-[#21262D] rounded" />
                  <div className="h-3 w-72 bg-slate-200/50 dark:bg-[#21262D]/70 rounded" />
                </div>
                <div className="h-4 w-24 bg-slate-200/70 dark:bg-[#21262D] rounded" />
              </div>
            ))}
          </div>
        ) : (
          <div className="card-editorial overflow-hidden divide-y divide-slate-200/80 dark:divide-[#30363D]">
            {PRACTICE_SUBJECTS.map((subj) => {
              const Icon = subj.icon;
              const st = subjectStats[subj.id] ?? { total: 0, solved: 0 };
              const pct = st.total > 0 ? Math.round((st.solved / st.total) * 100) : 0;

              return (
                <button
                  key={subj.id}
                  type="button"
                  onClick={() => handleSelectSubject(subj.id)}
                  className="w-full px-5 py-4 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-900/[0.025] dark:hover:bg-white/[0.03] transition-colors group"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${subj.badgeClass}`}
                    >
                      <Icon className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="text-[15px] font-semibold text-slate-900 dark:text-[#F0F6FC] group-hover:text-accent dark:group-hover:text-blue-400 transition-colors">
                          {subj.title}
                        </h2>
                        <span className="font-mono text-[11px] font-semibold uppercase text-slate-400 dark:text-slate-500">
                          {subj.label}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {subj.subtitle}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0 sm:pl-4">
                    <div className="w-36 space-y-1">
                      <div className="flex items-center justify-between text-xs tabular-nums-mono">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {st.solved} / {st.total} bài
                        </span>
                        <span className="text-slate-400 dark:text-slate-500">{pct}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-[#21262D] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${subj.barClass}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                    <ChevronRight
                      className="w-4 h-4 text-slate-400 group-hover:text-accent dark:group-hover:text-blue-400 group-hover:translate-x-0.5 transition-all"
                      aria-hidden="true"
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // STAGE 2: PROBLEM LIST FOR SELECTED SUBJECT (/practice?subject=...)
  // =========================================================================
  const problemQuerySuffix = (() => {
    const qs = new URLSearchParams();
    qs.set('subject', selectedSubject);
    if (topic && topic !== 'all') qs.set('topic', topic);
    if (difficulty && difficulty !== 'all') qs.set('difficulty', difficulty);
    if (status && status !== 'all') qs.set('status', status);
    if (debouncedSearch.trim()) qs.set('search', debouncedSearch.trim());
    if (page > 1) qs.set('page', String(page));
    if (pageSize !== '20') qs.set('limit', pageSize);
    return `?${qs.toString()}`;
  })();

  const hasActiveFilters =
    topic !== 'all' || difficulty !== 'all' || status !== 'all' || Boolean(searchInput.trim());

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="card-editorial p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleBackToSubjects}
              className="btn-ghost px-2.5 py-1.5 text-xs"
              title="Quay lại danh sách môn học"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              Chọn môn
            </button>

            <div className="inline-flex items-center">
              <label htmlFor="practice-subject-select" className="sr-only">
                Môn học
              </label>
              <select
                id="practice-subject-select"
                name="subject"
                value={selectedSubject}
                onChange={(e) =>
                  updateParam({ subject: e.target.value, topic: null, page: null })
                }
                className="branded-select px-3 py-1.5 text-xs font-semibold rounded-md border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-canvas-dark text-slate-900 dark:text-[#F0F6FC] focus:outline-none focus:border-accent cursor-pointer min-w-[140px]"
              >
                {PRACTICE_SUBJECTS.map((subj) => (
                  <option key={subj.id} value={subj.id}>
                    {subj.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Search input */}
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Tìm mã bài hoặc tên bài..."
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
            className="branded-select px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-canvas-dark text-slate-700 dark:text-slate-200 focus:outline-none focus:border-accent max-w-[240px]"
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
            className="branded-select px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-canvas-dark text-slate-700 dark:text-slate-200 focus:outline-none focus:border-accent"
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
            className="branded-select px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-canvas-dark text-slate-700 dark:text-slate-200 focus:outline-none focus:border-accent"
          >
            <option value="all">Mọi trạng thái</option>
            <option value="ac">Đã giải (AC)</option>
            <option value="attempted">Chưa đạt / Lỗi (WA, TLE, CE, RE)</option>
            <option value="todo">Chưa làm</option>
          </select>

          {hasActiveFilters && (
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
        <ErrorBanner message={error} onRetry={loadProblems} />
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
              pageSize={pageSize}
              onPageSizeChange={handlePageSizeChange}
              onNavigate={handleNavigatePage}
            />
          )}

          <div
            tabIndex={0}
            role="region"
            aria-label="Danh sách bài tập"
            className="overflow-x-auto"
          >
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-[#30363D] bg-recessed-light/70 dark:bg-recessed-dark/70 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th scope="col" className="py-2.5 pl-4 pr-2 w-16 font-semibold">TT</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold w-32">Mã bài</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold">Tiêu đề</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold hidden md:table-cell">Chủ đề</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold w-24">Môn</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold w-28 hidden sm:table-cell">Chế độ</th>
                  <th scope="col" className="py-2.5 px-3 font-semibold w-28">Độ khó</th>
                  <th scope="col" className="py-2.5 pl-3 pr-4 font-semibold text-right w-20 hidden lg:table-cell">Test</th>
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
              pageSize={pageSize}
              onPageSizeChange={handlePageSizeChange}
              onNavigate={handleNavigatePage}
            />
          )}
        </div>
      )}
    </div>
  );
}
