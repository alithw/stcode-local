import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BookOpen,
  Code2,
  Database,
  FileQuestion,
  FolderSync,
  LayoutDashboard,
  Search,
  CornerDownLeft,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { CourseDetail, ProblemListItem, SqlDataset } from '../types/api';

interface PaletteItem {
  id: string;
  group: 'Điều hướng' | 'Bài tập' | 'Bài học' | 'SQL Dataset' | 'Chương trắc nghiệm';
  title: string;
  subtitle?: string;
  badge?: string;
  to: string;
}

const STATIC_ROUTES: PaletteItem[] = [
  { id: 'nav-home', group: 'Điều hướng', title: 'Tổng quan học tập', subtitle: 'Dashboard tiến độ', to: '/' },
  { id: 'nav-courses', group: 'Điều hướng', title: 'Khóa học lý thuyết', subtitle: 'Python · Java OOP · SQL · CTDL & GT', to: '/courses' },
  { id: 'nav-practice', group: 'Điều hướng', title: 'Luyện tập lập trình', subtitle: 'Ngân hàng bài tập CodePTIT (Python, Java, CTDL & GT) & SQL', to: '/practice' },
  { id: 'nav-sql', group: 'Điều hướng', title: 'SQL Lab tương tác', subtitle: 'Thực thi T-SQL & MySQL trực tiếp', to: '/sql-lab' },
  { id: 'nav-quiz', group: 'Điều hướng', title: 'Trắc nghiệm & Thi thử', subtitle: 'Ôn chương đa môn · Random đề · Sổ tay câu sai', to: '/quiz' },
  { id: 'nav-data', group: 'Điều hướng', title: 'Quản lý dữ liệu', subtitle: 'Import / Export JSON & Thống kê', to: '/data' },
];

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  const [problems, setProblems] = useState<ProblemListItem[]>([]);
  const [lessons, setLessons] = useState<PaletteItem[]>([]);
  const [datasets, setDatasets] = useState<SqlDataset[]>([]);
  const [quizChapters, setQuizChapters] = useState<PaletteItem[]>([]);
  const [loadedBase, setLoadedBase] = useState(false);

  // Load static-ish catalog once when opened
  useEffect(() => {
    if (!open || loadedBase) return;
    let cancelled = false;
    (async () => {
      try {
        const [coursesRes, datasetsRes, subjectsRes] = await Promise.allSettled([
          api.getCourses(),
          api.getSqlDatasets(),
          api.getQuizSubjects(),
        ]);
        if (cancelled) return;

        if (datasetsRes.status === 'fulfilled') setDatasets(datasetsRes.value);

        if (subjectsRes.status === 'fulfilled') {
          const metaResults = await Promise.allSettled(
            subjectsRes.value.map((s) => api.getQuizMeta(s.subject))
          );
          if (cancelled) return;
          const chapterItems: PaletteItem[] = [];
          subjectsRes.value.forEach((subj, idx) => {
            const mr = metaResults[idx];
            if (mr?.status === 'fulfilled') {
              for (const c of mr.value.chapters ?? []) {
                chapterItems.push({
                  id: `quiz-${subj.subject}-${c.name}`,
                  group: 'Chương trắc nghiệm',
                  title: c.name,
                  subtitle: `${subj.label} · ${c.count} câu hỏi`,
                  badge: subj.subject.toUpperCase(),
                  to: `/quiz?subject=${encodeURIComponent(subj.subject)}&chapter=${encodeURIComponent(c.name)}`,
                });
              }
            }
          });
          setQuizChapters(chapterItems);
        }

        if (coursesRes.status === 'fulfilled') {
          const details = await Promise.allSettled(
            coursesRes.value.map((c) => api.getCourse(c.slug))
          );
          if (cancelled) return;
          const allLessons: PaletteItem[] = [];
          for (const d of details) {
            if (d.status === 'fulfilled') {
              const course: CourseDetail = d.value;
              for (const mod of course.modules ?? []) {
                for (const les of mod.lessons ?? []) {
                  allLessons.push({
                    id: `les-${les.slug}`,
                    group: 'Bài học',
                    title: les.title,
                    subtitle: `${course.title} · ${mod.title}`,
                    badge: course.subject.toUpperCase(),
                    to: `/lessons/${les.slug}`,
                  });
                }
              }
            }
          }
          setLessons(allLessons);
        }
        setLoadedBase(true);
      } catch {
        // ignore transient errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, loadedBase]);

  // Search problems reactively
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.getProblems({ search: query, limit: 10, page: 1 });
        if (!cancelled) setProblems(res.items ?? []);
      } catch {
        if (!cancelled) setProblems([]);
      }
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out: PaletteItem[] = [];

    // Problems from API search
    for (const p of problems.slice(0, 8)) {
      out.push({
        id: `prob-${p.code}`,
        group: 'Bài tập',
        title: `${p.code} — ${p.title}`,
        subtitle: p.topic,
        badge: p.subject.toUpperCase(),
        to: `/practice/${encodeURIComponent(p.code)}`,
      });
    }

    // Lessons
    const filteredLessons = lessons
      .filter(
        (l) =>
          !q ||
          l.title.toLowerCase().includes(q) ||
          (l.subtitle?.toLowerCase().includes(q) ?? false)
      )
      .slice(0, q ? 8 : 4);
    out.push(...filteredLessons);

    // SQL datasets
    const filteredDatasets = datasets
      .filter(
        (d) =>
          !q ||
          d.name.toLowerCase().includes(q) ||
          d.slug.toLowerCase().includes(q) ||
          d.description.toLowerCase().includes(q)
      )
      .map<PaletteItem>((d) => ({
        id: `ds-${d.slug}`,
        group: 'SQL Dataset',
        title: d.name,
        subtitle: d.slug,
        badge: 'SQL LAB',
        to: `/sql-lab?dataset=${encodeURIComponent(d.slug)}`,
      }));
    out.push(...filteredDatasets);

    // Quiz chapters across all subjects
    if (quizChapters.length > 0) {
      const filteredChapters = quizChapters
        .filter(
          (c) =>
            !q ||
            c.title.toLowerCase().includes(q) ||
            (c.subtitle?.toLowerCase().includes(q) ?? false)
        )
        .slice(0, q ? 6 : 3);
      out.push(...filteredChapters);
    }

    // Static navigation routes
    const filteredNav = STATIC_ROUTES.filter(
      (r) =>
        !q ||
        r.title.toLowerCase().includes(q) ||
        (r.subtitle?.toLowerCase().includes(q) ?? false)
    );
    out.push(...filteredNav);

    return out;
  }, [query, problems, lessons, datasets, quizChapters]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, results.length]);

  const handleSelect = (item: PaletteItem) => {
    onClose();
    navigate(item.to);
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => (results.length ? (i + 1) % results.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
      } else if (e.key === 'Enter' && results[activeIdx]) {
        e.preventDefault();
        handleSelect(results[activeIdx]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, results, activeIdx]);

  if (!open) return null;

  const groupIcon = (group: PaletteItem['group']) => {
    switch (group) {
      case 'Bài tập':
        return <Code2 className="w-4 h-4 text-slate-400 shrink-0" />;
      case 'Bài học':
        return <BookOpen className="w-4 h-4 text-slate-400 shrink-0" />;
      case 'SQL Dataset':
        return <Database className="w-4 h-4 text-slate-400 shrink-0" />;
      case 'Chương trắc nghiệm':
        return <FileQuestion className="w-4 h-4 text-slate-400 shrink-0" />;
      default:
        return <LayoutDashboard className="w-4 h-4 text-slate-400 shrink-0" />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-slate-950/45 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl bg-surface-light dark:bg-surface-dark border border-slate-200 dark:border-[#30363D] rounded-lg shadow-2xl overflow-hidden">
        <div className="flex items-center gap-2.5 px-3.5 py-3 border-b border-slate-200/80 dark:border-[#30363D]">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm mã bài tập (PY01001, J04001, DSA01001, SQL-3056), bài học, dataset, chương..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-[#F0F6FC] placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[380px] overflow-y-auto p-1.5">
          {results.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Không tìm thấy kết quả phù hợp với "{query}"
            </div>
          ) : (
            results.map((item, idx) => {
              const showHeader = idx === 0 || results[idx - 1].group !== item.group;
              const isActive = idx === activeIdx;
              return (
                <div key={item.id}>
                  {showHeader && (
                    <div className="px-2.5 pt-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => handleSelect(item)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-left transition-colors ${
                      isActive
                        ? 'bg-accent/10 dark:bg-blue-500/15 text-slate-900 dark:text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    {item.to === '/data' ? (
                      <FolderSync className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      groupIcon(item.group)
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{item.title}</div>
                      {item.subtitle && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                    {item.badge && (
                      <span className="text-[10px] font-mono font-medium px-1.5 py-0.5 rounded border border-slate-200 dark:border-[#30363D] text-slate-500 dark:text-slate-400 shrink-0">
                        {item.badge}
                      </span>
                    )}
                    {isActive && <CornerDownLeft className="w-3.5 h-3.5 text-accent shrink-0" />}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between px-3.5 py-2 border-t border-slate-200/80 dark:border-[#30363D] bg-recessed-light/60 dark:bg-recessed-dark/60 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-badge">↑↓</kbd> Di chuyển
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="kbd-badge">Enter</kbd> Mở
            </span>
          </div>
          <span className="inline-flex items-center gap-1">
            <kbd className="kbd-badge">Esc</kbd> Đóng
          </span>
        </div>
      </div>
    </div>
  );
}
