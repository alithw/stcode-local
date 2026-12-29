import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, CheckCircle2, Layers } from 'lucide-react';
import { api } from '../api/client';
import type { CourseSummary, Subject } from '../types/api';
import { EmptyState, ErrorBanner, SkeletonCard } from '../components/EmptyState';

const SPINE_STYLES: Record<Subject, { spine: string; tag: string; edition: string }> = {
  python: {
    spine: 'bg-[#1E40AF]',
    tag: 'PYTHON 3.13',
    edition: 'HỌC PHẦN I',
  },
  java: {
    spine: 'bg-[#0F172A] dark:bg-[#1E3A5F]',
    tag: 'JAVA 17 · OOP',
    edition: 'HỌC PHẦN II · INT1332',
  },
  sql: {
    spine: 'bg-[#1D4ED8]',
    tag: 'T-SQL & MYSQL',
    edition: 'HỌC PHẦN III · CSDL',
  },
  dsa: {
    spine: 'bg-[#4338CA] dark:bg-[#3730A3]',
    tag: 'C / C++ · DSA',
    edition: 'HỌC PHẦN IV · INT1306',
  },
};

export function CoursesPage() {
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getCourses();
      setCourses(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể tải danh sách khóa học');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-200/80 dark:border-[#30363D]">
        <p className="section-label">Giáo trình &amp; Lý thuyết</p>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-[#F0F6FC] mt-1">
          Khóa học lập trình &amp; Cơ sở dữ liệu
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Mỗi bài học gồm lý thuyết chuẩn học thuật, ví dụ thực thi, câu hỏi kiểm tra nhanh và bài tập CodePTIT liên kết.
        </p>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
        </div>
      ) : error ? (
        <ErrorBanner message={error} onRetry={load} />
      ) : courses.length === 0 ? (
        <EmptyState
          icon={<BookOpen className="w-5 h-5" />}
          title="Chưa có khóa học nào được nạp"
          description="Hãy mở trang Quản lý dữ liệu (/data) để import bộ giáo trình JSON."
          action={
            <Link to="/data" className="btn-primary text-xs">
              Đi tới Quản lý dữ liệu
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
          {courses.map((course) => {
            const pct =
              course.lesson_count > 0
                ? Math.round((course.completed_lessons / course.lesson_count) * 100)
                : 0;
            const style = SPINE_STYLES[course.subject] ?? SPINE_STYLES.python;

            return (
              <Link
                key={course.slug}
                to={`/courses/${course.slug}`}
                className="book-card flex group"
              >
                {/* Tactile Book Spine */}
                <div className={`w-3 shrink-0 book-spine ${style.spine}`} />

                <div className="flex-1 p-5 flex flex-col justify-between min-h-[260px]">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      <span>{style.edition}</span>
                      <span className="px-1.5 py-0.5 rounded bg-recessed-light dark:bg-recessed-dark border border-slate-200/80 dark:border-[#30363D]">
                        {style.tag}
                      </span>
                    </div>

                    <h2 className="text-lg font-bold text-slate-900 dark:text-[#F0F6FC] mt-3 group-hover:text-accent dark:group-hover:text-blue-400 transition-colors">
                      {course.title}
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed line-clamp-3">
                      {course.description}
                    </p>
                  </div>

                  <div className="mt-6 pt-4 border-t border-slate-200/70 dark:border-[#30363D] space-y-3">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5" />
                        <span className="tabular-nums-mono">{course.module_count} chương</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span className="tabular-nums-mono">
                          {course.completed_lessons}/{course.lesson_count} bài ({pct}%)
                        </span>
                      </span>
                    </div>

                    <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-[#21262D] overflow-hidden">
                      <div
                        className="h-full bg-accent transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between text-xs font-medium text-accent dark:text-blue-400 pt-1">
                      <span>{course.completed_lessons > 0 ? 'Tiếp tục học' : 'Bắt đầu học'}</span>
                      <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                    </div>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
