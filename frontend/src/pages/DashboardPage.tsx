import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Database,
  FileQuestion,
  AlertCircle,
  Clock,
  ChevronRight,
  Terminal,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { DashboardResponse, SubmissionSummary } from '../types/api';
import { EmptyState, ErrorBanner, SkeletonCard } from '../components/EmptyState';
import { SubjectBadge, VerdictBadge } from '../components/VerdictBadge';
import { HighlightedCode } from '../components/HighlightedCode';
import {
  formatLanguageLabel,
  formatMemoryKb,
  formatRuntimeForLanguage,
  formatSubmissionTimestamp,
} from '../lib/codeExplanation';

function getSubjectStats(
  bySubject: DashboardResponse['problem_stats']['by_subject'] | undefined,
  subject: string
): { total: number; solved: number } {
  if (!bySubject) return { total: 0, solved: 0 };
  if (Array.isArray(bySubject)) {
    const found = bySubject.find((s) => s.subject?.toLowerCase() === subject);
    return { total: found?.total ?? 0, solved: found?.solved ?? 0 };
  }
  const found = bySubject[subject];
  return { total: found?.total ?? 0, solved: found?.solved ?? 0 };
}

export function DashboardPage() {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewedSub, setViewedSub] = useState<SubmissionSummary | null>(null);
  const [loadingSubCode, setLoadingSubCode] = useState(false);
  const [subCodeError, setSubCodeError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const codeDialogRef = useRef<HTMLDialogElement | null>(null);

  // Light-dismiss fallback for browsers without native <dialog closedby="any"> support
  useEffect(() => {
    const dialog = codeDialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) dialog.close();
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  const handleOpenCodeDialog = async (sub: SubmissionSummary) => {
    setViewedSub(sub);
    setSubCodeError(null);
    setCopiedCode(false);
    setLoadingSubCode(true);
    const dialog = codeDialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
    try {
      const full = await api.getSubmission(sub.id);
      setViewedSub(full);
    } catch (e) {
      setSubCodeError(e instanceof Error ? e.message : 'Không thể tải mã nguồn bài nộp');
    } finally {
      setLoadingSubCode(false);
    }
  };

  const handleCloseCodeDialog = () => {
    if (codeDialogRef.current) {
      codeDialogRef.current.returnValue = '';
    }
    setViewedSub(null);
    setSubCodeError(null);
    setCopiedCode(false);
  };

  const handleCopyCode = async () => {
    if (!viewedSub?.code) return;
    try {
      await navigator.clipboard.writeText(viewedSub.code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard API unavailable in non-secure context
    }
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getDashboard();
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Lỗi không xác định');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-64 bg-slate-200/70 dark:bg-[#21262D] rounded animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">
            <SkeletonCard lines={5} />
          </div>
          <SkeletonCard lines={5} />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <ErrorBanner
        title="Không thể tải trang tổng quan"
        message={error ?? 'Dữ liệu trống'}
        onRetry={load}
      />
    );
  }

  const pyStats = getSubjectStats(data.problem_stats?.by_subject, 'python');
  const javaStats = getSubjectStats(data.problem_stats?.by_subject, 'java');
  const sqlStats = getSubjectStats(data.problem_stats?.by_subject, 'sql');
  const dsaStats = getSubjectStats(data.problem_stats?.by_subject, 'dsa');

  const totalProblems = data.problem_stats?.total ?? 0;
  const solvedProblems = data.problem_stats?.solved ?? 0;
  const solvePct = totalProblems > 0 ? Math.round((solvedProblems / totalProblems) * 100) : 0;

  const totalLessons = (data.courses ?? []).reduce((sum, c) => sum + (c.lesson_count ?? 0), 0);
  const completedLessons = (data.courses ?? []).reduce((sum, c) => sum + (c.completed_lessons ?? 0), 0);
  const lessonPct = totalLessons > 0 ? Math.round((completedLessons / totalLessons) * 100) : 0;

  const avgScore = data.quiz_stats?.avg_score ?? 0;
  const mistakeCount = data.quiz_stats?.mistake_count ?? 0;

  return (
    <div className="space-y-6">
      {/* Editorial Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-slate-200/80 dark:border-[#30363D]">
        <div>
          <p className="section-label">Không gian học tập cục bộ</p>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-[#F0F6FC] mt-1">
            Tổng quan tiến độ
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Luyện thi &amp; thực hành Python, Java OOP, Cơ sở dữ liệu (T-SQL / MySQL) và CTDL &amp; GT (Đa ngôn ngữ) hoàn toàn offline.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Link to="/sql-lab" className="btn-secondary text-xs">
            <Database className="w-3.5 h-3.5" />
            Mở SQL Lab
          </Link>
          <Link to="/practice" className="btn-primary text-xs">
            <Code2 className="w-3.5 h-3.5" />
            Giải bài tập
          </Link>
        </div>
      </div>

      {/* KPI Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card-editorial p-4">
          <div className="flex items-center justify-between">
            <span className="section-label">Bài tập đã giải (AC)</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums-mono text-slate-900 dark:text-[#F0F6FC]">
              {solvedProblems}
            </span>
            <span className="text-sm tabular-nums-mono text-slate-500 dark:text-slate-400">
              / {totalProblems} bài
            </span>
          </div>
          <div className="mt-3 h-1.5 w-full rounded-full bg-slate-100 dark:bg-[#21262D] overflow-hidden">
            <div
              className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
              style={{ width: `${solvePct}%` }}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 tabular-nums-mono">
            Hoàn thành {solvePct}% ngân hàng bài tập
          </p>
        </div>

        <div className="card-editorial p-4">
          <div className="flex items-center justify-between">
            <span className="section-label">Tiến độ lý thuyết</span>
            <BookOpen className="w-4 h-4 text-accent dark:text-blue-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums-mono text-slate-900 dark:text-[#F0F6FC]">
              {completedLessons}
            </span>
            <span className="text-sm tabular-nums-mono text-slate-500 dark:text-slate-400">
              / {totalLessons} bài học
            </span>
          </div>
          <div className="mt-3 h-1.5 w-full rounded-full bg-slate-100 dark:bg-[#21262D] overflow-hidden">
            <div
              className="h-full bg-accent transition-all duration-300"
              style={{ width: `${lessonPct}%` }}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-2 tabular-nums-mono">
            {lessonPct}% trên {data.courses?.length ?? 0} khóa học
          </p>
        </div>

        <div className="card-editorial p-4">
          <div className="flex items-center justify-between">
            <span className="section-label">Điểm TB Trắc nghiệm</span>
            <FileQuestion className="w-4 h-4 text-accent dark:text-blue-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums-mono text-slate-900 dark:text-[#F0F6FC]">
              {Number(avgScore).toFixed(1)}
            </span>
            <span className="text-sm tabular-nums-mono text-slate-500 dark:text-slate-400">/ 10</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-3 tabular-nums-mono">
            {data.quiz_stats?.attempts_count ?? 0} lượt thi thử · {data.quiz_stats?.total_questions ?? 0} câu hỏi
          </p>
        </div>

        <div className="card-editorial p-4">
          <div className="flex items-center justify-between">
            <span className="section-label">Sổ tay câu hay sai</span>
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums-mono text-slate-900 dark:text-[#F0F6FC]">
              {mistakeCount}
            </span>
            <span className="text-sm text-slate-500 dark:text-slate-400">câu cần ôn</span>
          </div>
          <div className="mt-3">
            <Link
              to="/quiz?tab=mistakes"
              className="inline-flex items-center gap-1 text-xs font-medium text-accent dark:text-blue-400 hover:underline"
            >
              Ôn lại câu sai ngay
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>

      {/* Subject Breakdown Cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-[#F0F6FC]">
            Tiến độ theo học phần
          </h2>
          <Link to="/courses" className="text-xs font-medium text-accent dark:text-blue-400 hover:underline inline-flex items-center gap-1">
            Xem tất cả khóa học <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {[
            {
              subject: 'python',
              title: 'Lập trình Python',
              subtitle: 'Cơ bản · Thuật toán · File I/O · CodePTIT',
              stats: pyStats,
              course: data.courses?.find((c) => c.subject === 'python'),
            },
            {
              subject: 'java',
              title: 'Lập trình Java & OOP',
              subtitle: 'INT1332 · Kế thừa · Collections · DATA.in',
              stats: javaStats,
              course: data.courses?.find((c) => c.subject === 'java'),
            },
            {
              subject: 'sql',
              title: 'Cơ sở dữ liệu & SQL',
              subtitle: 'T-SQL (SQL Server) · MySQL · Chuẩn hóa',
              stats: sqlStats,
              course: data.courses?.find((c) => c.subject === 'sql'),
            },
            {
              subject: 'dsa',
              title: 'Cấu trúc dữ liệu & Giải thuật',
              subtitle: 'INT1306 · C/C++ · Python · Java · JS · Go · Rust',
              stats: dsaStats,
              course: data.courses?.find((c) => c.subject === 'dsa'),
            },
          ].map((item) => {
            const pPct =
              item.stats.total > 0 ? Math.round((item.stats.solved / item.stats.total) * 100) : 0;
            const cTotal = item.course?.lesson_count ?? 0;
            const cDone = item.course?.completed_lessons ?? 0;
            const cPct = cTotal > 0 ? Math.round((cDone / cTotal) * 100) : 0;

            return (
              <div key={item.subject} className="card-editorial p-4 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[15px] font-semibold text-slate-900 dark:text-[#F0F6FC]">
                      {item.title}
                    </h3>
                    <SubjectBadge subject={item.subject} />
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{item.subtitle}</p>

                  <div className="mt-4 space-y-2.5">
                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-slate-600 dark:text-slate-400">Bài tập AC</span>
                        <span className="tabular-nums-mono font-medium text-slate-800 dark:text-slate-200">
                          {item.stats.solved}/{item.stats.total} ({pPct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-[#21262D] overflow-hidden">
                        <div className="h-full bg-emerald-600 dark:bg-emerald-500" style={{ width: `${pPct}%` }} />
                      </div>
                    </div>

                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-slate-600 dark:text-slate-400">Bài học lý thuyết</span>
                        <span className="tabular-nums-mono font-medium text-slate-800 dark:text-slate-200">
                          {cDone}/{cTotal} ({cPct}%)
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 dark:bg-[#21262D] overflow-hidden">
                        <div className="h-full bg-accent" style={{ width: `${cPct}%` }} />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-200/70 dark:border-[#30363D] flex items-center justify-between text-xs">
                  {item.course ? (
                    <Link
                      to={`/courses/${item.course.slug}`}
                      className="font-medium text-slate-700 dark:text-slate-300 hover:text-accent dark:hover:text-blue-400"
                    >
                      Học lý thuyết
                    </Link>
                  ) : (
                    <span className="text-slate-400">Chưa có khóa học</span>
                  )}
                  <Link
                    to={`/practice?subject=${item.subject}`}
                    className="font-medium text-accent dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                  >
                    Luyện tập <ArrowRight className="w-3 h-3" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Bottom 2-column grid: Recent Submissions + Continue Learning */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Submissions */}
        <div className="lg:col-span-2 space-y-3">
          <div className="flex items-center justify-between">
            <h2
              id="recent-submissions-heading"
              className="text-base font-semibold text-slate-900 dark:text-[#F0F6FC]"
            >
              Bài nộp gần đây
            </h2>
            <Link to="/practice" className="text-xs font-medium text-accent dark:text-blue-400 hover:underline">
              Ngân hàng bài tập
            </Link>
          </div>

          {!data.recent_submissions || data.recent_submissions.length === 0 ? (
            <EmptyState
              icon={<Code2 className="w-5 h-5" />}
              title="Chưa có bài nộp nào"
              description="Hãy chọn một bài tập Python, Java OOP, SQL hoặc CTDL & GT và nộp mã nguồn đầu tiên của bạn."
              action={
                <Link to="/practice" className="btn-primary text-xs">
                  Bắt đầu luyện tập
                </Link>
              }
            />
          ) : (
            <div className="card-editorial overflow-hidden">
              <div
                tabIndex={0}
                role="region"
                aria-labelledby="recent-submissions-heading"
                className="overflow-x-auto"
              >
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-[#30363D] bg-recessed-light/70 dark:bg-recessed-dark/70 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th scope="col" className="py-2.5 px-3.5 font-semibold whitespace-nowrap">
                        Lúc nộp
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-semibold">
                        Bài tập
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-semibold whitespace-nowrap">
                        Ngôn ngữ
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-semibold">
                        Kết quả
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                        Thời gian
                      </th>
                      <th scope="col" className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">
                        Bộ nhớ
                      </th>
                      <th scope="col" className="py-2.5 px-3.5 font-semibold text-right whitespace-nowrap">
                        Mã
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-[#30363D]">
                    {data.recent_submissions.map((sub) => {
                      const memLabel = formatMemoryKb(sub.memory_kb);
                      return (
                        <tr
                          key={sub.id}
                          className="hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02] transition-colors"
                        >
                          <td className="py-2.5 px-3.5 tabular-nums-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {formatSubmissionTimestamp(sub.created_at)}
                          </td>
                          <td className="py-2.5 px-3 max-w-[260px]">
                            <Link
                              to={`/practice/${encodeURIComponent(sub.problem_code)}`}
                              className="inline-flex items-center gap-1.5 text-accent dark:text-blue-400 hover:underline max-w-full"
                              title={
                                sub.problem_title
                                  ? `${sub.problem_code} · ${sub.problem_title}`
                                  : sub.problem_code
                              }
                            >
                              <span className="tabular-nums-mono font-semibold text-xs shrink-0">
                                {sub.problem_code}
                              </span>
                              {sub.problem_title && (
                                <span className="text-xs font-medium truncate">
                                  · {sub.problem_title}
                                </span>
                              )}
                            </Link>
                          </td>
                          <td className="py-2.5 px-3 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {formatLanguageLabel(sub.language)}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <VerdictBadge verdict={sub.verdict} size="xs" />
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums-mono text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {formatRuntimeForLanguage(sub.runtime_ms, sub.language)}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums-mono text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                            {memLabel ?? '—'}
                          </td>
                          <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleOpenCodeDialog(sub)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-500 hover:bg-recessed-light dark:hover:bg-recessed-dark transition-colors"
                              aria-label={`Xem mã nguồn bài ${sub.problem_code}`}
                            >
                              <Terminal className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                              Mã
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Quick-Resume Lessons */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-[#F0F6FC]">
              Tiếp tục học bài
            </h2>
            <Link to="/courses" className="text-xs font-medium text-accent dark:text-blue-400 hover:underline">
              Tất cả
            </Link>
          </div>

          {!data.continue_lessons || data.continue_lessons.length === 0 ? (
            <EmptyState
              icon={<BookOpen className="w-5 h-5" />}
              title="Bắt đầu bài học đầu tiên"
              description="Chọn một khóa học Python, Java OOP, SQL hoặc CTDL & GT để theo dõi lộ trình học."
              action={
                <Link to="/courses" className="btn-secondary text-xs">
                  Mở danh sách khóa học
                </Link>
              }
            />
          ) : (
            <div className="card-editorial divide-y divide-slate-200/70 dark:divide-[#30363D]">
              {data.continue_lessons.map((les) => {
                const lesSlug = les.lesson_slug || les.slug || '';
                const lesTitle = les.lesson_title || les.title || lesSlug;
                return (
                <Link
                  key={lesSlug}
                  to={`/lessons/${lesSlug}`}
                  className="block p-3.5 hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02] transition-colors group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                      {les.course_title || les.course_slug}
                      {les.module_title ? ` · ${les.module_title}` : ''}
                    </span>
                    {les.estimated_minutes && (
                      <span className="inline-flex items-center gap-1 text-[11px] tabular-nums-mono text-slate-400 shrink-0">
                        <Clock className="w-3 h-3" />
                        {les.estimated_minutes}p
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <p className="text-sm font-medium text-slate-900 dark:text-[#F0F6FC] group-hover:text-accent dark:group-hover:text-blue-400 transition-colors line-clamp-1">
                      {lesTitle}
                    </p>
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                </Link>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Native top-layer modal dialog for viewing submitted source code */}
      <dialog
        ref={codeDialogRef}
        {...({ closedby: 'any' } as Record<string, string>)}
        aria-labelledby="submission-code-dialog-title"
        onClose={handleCloseCodeDialog}
        className="w-[min(860px,calc(100vw-2rem))] max-h-[85vh] p-0 rounded-xl border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark text-slate-900 dark:text-[#F0F6FC] shadow-2xl overflow-hidden"
      >
        {viewedSub && (
          <div className="flex flex-col max-h-[85vh]">
            <div className="flex items-start justify-between gap-3 px-5 py-3.5 border-b border-slate-200/80 dark:border-[#30363D] bg-recessed-light/70 dark:bg-recessed-dark/70">
              <div className="min-w-0 space-y-1">
                <h1
                  id="submission-code-dialog-title"
                  className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC] truncate"
                >
                  <span className="tabular-nums-mono text-accent dark:text-blue-400">
                    {viewedSub.problem_code}
                  </span>
                  {viewedSub.problem_title ? ` · ${viewedSub.problem_title}` : ''}
                </h1>
                <div className="flex flex-wrap items-center gap-2.5 text-xs tabular-nums-mono text-slate-500 dark:text-slate-400">
                  <VerdictBadge verdict={viewedSub.verdict} size="xs" />
                  <span>{formatLanguageLabel(viewedSub.language)}</span>
                  <span>
                    {viewedSub.passed_count}/{viewedSub.total_count} test
                  </span>
                  <span>{formatRuntimeForLanguage(viewedSub.runtime_ms, viewedSub.language)}</span>
                  {formatMemoryKb(viewedSub.memory_kb) && (
                    <span>{formatMemoryKb(viewedSub.memory_kb)}</span>
                  )}
                  <span>{formatSubmissionTimestamp(viewedSub.created_at)}</span>
                </div>
              </div>
              <form method="dialog" className="shrink-0">
                <button
                  type="submit"
                  autoFocus
                  aria-label="Đóng hộp thoại mã nguồn"
                  className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] transition-colors"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </form>
            </div>

            <div className="flex-1 min-h-0 overflow-auto p-4 bg-canvas-light dark:bg-canvas-dark">
              {loadingSubCode ? (
                <SkeletonCard lines={6} />
              ) : subCodeError ? (
                <ErrorBanner message={subCodeError} />
              ) : viewedSub.code ? (
                <pre className="p-3.5 rounded-lg border border-slate-200/80 dark:border-[#30363D] bg-surface-light dark:bg-[#0D1117] font-mono text-xs leading-relaxed overflow-x-auto">
                  <HighlightedCode code={viewedSub.code} language={viewedSub.language} />
                </pre>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Không có mã nguồn cho bài nộp này.
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-slate-200/80 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark">
              <button
                type="button"
                onClick={handleCopyCode}
                disabled={!viewedSub.code}
                className="btn-secondary text-xs py-1.5 px-3"
              >
                {copiedCode ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                    Đã sao chép
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    Sao chép mã
                  </>
                )}
              </button>
              <div className="flex items-center gap-2">
                <Link
                  to={`/practice/${encodeURIComponent(viewedSub.problem_code)}`}
                  onClick={() => codeDialogRef.current?.close()}
                  className="btn-primary text-xs py-1.5 px-3"
                >
                  Mở bài tập
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
