import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Play,
} from 'lucide-react';
import { api } from '../api/client';
import type { CourseDetail } from '../types/api';
import { EmptyState, ErrorBanner, SkeletonCard } from '../components/EmptyState';
import { LessonTypeBadge, SubjectBadge } from '../components/VerdictBadge';

export function CourseDetailPage() {
  const { slug = '' } = useParams();
  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getCourse(slug);
      setCourse(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể tải khóa học');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [slug]);

  if (loading) {
    return (
      <div className="space-y-4">
        <SkeletonCard lines={3} />
        <SkeletonCard lines={5} />
      </div>
    );
  }

  if (error || !course) {
    return <ErrorBanner message={error ?? 'Không tìm thấy khóa học'} onRetry={load} />;
  }

  const allLessons = (course.modules ?? []).flatMap((m) => m.lessons ?? []);
  const completedCount = allLessons.filter((l) => l.completed).length;
  const totalQuizzes = allLessons.reduce((acc, l) => acc + (l.quiz_count ?? 0), 0);
  const totalProblems = allLessons.reduce((acc, l) => acc + (l.problem_count ?? 0), 0);
  const pct = allLessons.length > 0 ? Math.round((completedCount / allLessons.length) * 100) : 0;
  const nextLesson = allLessons.find((l) => !l.completed) ?? allLessons[0];

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div>
        <Link
          to="/courses"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white mb-4"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Quay lại danh sách khóa học
        </Link>

        <div className="card-editorial p-6">
          <div className="flex flex-wrap items-center gap-2">
            <SubjectBadge subject={course.subject} />
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {course.modules?.length ?? 0} chương · {allLessons.length} bài học
              {totalQuizzes > 0 ? ` · ${totalQuizzes} câu quiz` : ''}
              {totalProblems > 0 ? ` · ${totalProblems} bài code` : ''}
            </span>
          </div>

          <h1 className="text-2xl font-bold text-slate-900 dark:text-[#F0F6FC] mt-2">
            {course.title}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
            {course.description}
          </p>

          <div className="mt-5 pt-4 border-t border-slate-200/80 dark:border-[#30363D] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex-1 max-w-md">
              <div className="flex justify-between text-xs mb-1.5">
                <span className="font-medium text-slate-700 dark:text-slate-300">Tiến độ hoàn thành</span>
                <span className="tabular-nums-mono font-semibold text-slate-900 dark:text-[#F0F6FC]">
                  {completedCount}/{allLessons.length} bài ({pct}%)
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 dark:bg-[#21262D] overflow-hidden">
                <div className="h-full bg-accent transition-all" style={{ width: `${pct}%` }} />
              </div>
            </div>

            {nextLesson && (
              <Link to={`/lessons/${nextLesson.slug}`} className="btn-primary text-xs shrink-0">
                <Play className="w-3.5 h-3.5" />
                {completedCount > 0 ? 'Tiếp tục bài kế tiếp' : 'Bắt đầu bài đầu tiên'}
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Module Accordion */}
      {!course.modules || course.modules.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="w-5 h-5" />}
          title="Khóa học chưa có nội dung"
          description="Chưa có chương/bài học nào trong khóa học này."
        />
      ) : (
        <div className="space-y-3">
          {course.modules.map((mod, mIdx) => {
            const isCollapsed = !!collapsed[mIdx];
            const modDone = (mod.lessons ?? []).filter((l) => l.completed).length;
            const modTotal = (mod.lessons ?? []).length;

            return (
              <div key={mod.id ?? mIdx} className="card-editorial overflow-hidden">
                <button
                  type="button"
                  onClick={() => setCollapsed((prev) => ({ ...prev, [mIdx]: !prev[mIdx] }))}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 bg-recessed-light/60 dark:bg-recessed-dark/60 hover:bg-recessed-light dark:hover:bg-recessed-dark transition-colors text-left"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isCollapsed ? (
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <span className="font-mono text-xs text-slate-400 shrink-0">
                      CHƯƠNG {String(mIdx + 1).padStart(2, '0')}
                    </span>
                    <span className="font-semibold text-sm text-slate-900 dark:text-[#F0F6FC] truncate">
                      {mod.title}
                    </span>
                  </div>
                  <span className="text-xs tabular-nums-mono text-slate-500 dark:text-slate-400 shrink-0">
                    {modDone}/{modTotal} bài
                  </span>
                </button>

                {!isCollapsed && (
                  <>
                    {mod.description && (
                      <p className="px-4 py-2.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed bg-canvas-light/40 dark:bg-canvas-dark/30 border-t border-slate-200/70 dark:border-[#30363D]">
                        {mod.description}
                      </p>
                    )}
                    <div className="divide-y divide-slate-200/70 dark:divide-[#30363D] border-t border-slate-200/70 dark:border-[#30363D]">
                    {(mod.lessons ?? []).map((les, lIdx) => (
                      <Link
                        key={les.slug}
                        to={`/lessons/${les.slug}`}
                        className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02] transition-colors group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {les.completed ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          ) : (
                            <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600 shrink-0" />
                          )}
                          <span className="text-xs font-mono text-slate-400 shrink-0 tabular-nums-mono">
                            {mIdx + 1}.{lIdx + 1}
                          </span>
                          <span className="text-sm text-slate-800 dark:text-slate-200 group-hover:text-accent dark:group-hover:text-blue-400 truncate">
                            {les.title}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0 flex-wrap justify-end">
                          <LessonTypeBadge
                            lessonType={les.lesson_type}
                            problemCount={les.problem_count}
                          />
                          {(les.quiz_count ?? 0) > 0 && (
                            <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] font-mono tabular-nums-mono rounded border border-indigo-200/80 dark:border-indigo-500/25 bg-indigo-50/70 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                              {les.quiz_count} quiz
                            </span>
                          )}
                          {(les.problem_count ?? 0) > 0 && (
                            <span className="inline-flex items-center px-1.5 py-0.5 text-[11px] font-mono tabular-nums-mono rounded border border-slate-200/80 dark:border-[#30363D] bg-recessed-light dark:bg-recessed-dark text-slate-600 dark:text-slate-300 whitespace-nowrap">
                              {les.problem_count} bài code
                            </span>
                          )}
                          {les.quiz_score != null && (
                            <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
                              Quiz {les.quiz_score}%
                            </span>
                          )}
                          {les.estimated_minutes && (
                            <span className="inline-flex items-center gap-1 text-xs tabular-nums-mono text-slate-400">
                              <Clock className="w-3 h-3" />
                              {les.estimated_minutes}p
                            </span>
                          )}
                        </div>
                      </Link>
                    ))}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
