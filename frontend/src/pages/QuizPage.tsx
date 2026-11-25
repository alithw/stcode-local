import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  History,
  Layers,
  Play,
  RotateCcw,
  Send,
  Shuffle,
  XCircle,
} from 'lucide-react';
import { api, parseNumberArray, parseOptionsArray } from '../api/client';
import { useToast } from '../contexts/ToastContext';
import type {
  QuizAttemptSummary,
  QuizCheckSingleResponse,
  QuizMetaResponse,
  QuizMistakeItem,
  QuizQuestion,
  QuizSubjectInfo,
  QuizSubmitResponse,
  RandomExamResponse,
} from '../types/api';
import { MarkdownView } from '../components/MarkdownView';
import { HighlightedCode } from '../components/HighlightedCode';
import { EmptyState, ErrorBanner, SkeletonCard } from '../components/EmptyState';

function QuizCodeSnippet({ code, subject }: { code: string; subject: string }) {
  return (
    <pre className="p-3.5 rounded-lg border border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark font-mono text-xs overflow-x-auto text-slate-800 dark:text-slate-200">
      <HighlightedCode code={code} hintLanguage={subject} />
    </pre>
  );
}

type QuizTab = 'study' | 'exam' | 'mistakes' | 'history';

const STUDY_PAGE_SIZE = 200;

function formatCountdown(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function isQuestionMulti(q: { multi_select?: boolean; is_multi?: boolean }): boolean {
  return Boolean(q.multi_select ?? q.is_multi);
}

function normalizeMistakeQuestion(m: QuizMistakeItem): QuizQuestion {
  if (m.question) {
    return {
      ...m.question,
      options: parseOptionsArray(m.question.options),
      wrong_count: m.wrong_count ?? m.question.wrong_count,
    };
  }
  return {
    id: m.id ?? m.question_id ?? 0,
    question_code: m.question_code,
    chapter: m.chapter ?? '',
    prompt_md: m.prompt_md ?? '',
    code_snippet: m.code_snippet,
    options: parseOptionsArray(m.options),
    multi_select: isQuestionMulti(m),
    is_multi: isQuestionMulti(m),
    correct_answers: m.correct_answers,
    explanation_md: m.explanation_md,
    wrong_count: m.wrong_count,
  };
}

export function QuizPage() {
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTab = (searchParams.get('tab') as QuizTab) || 'study';
  const [activeTab, setActiveTab] = useState<QuizTab>(
    ['study', 'exam', 'mistakes', 'history'].includes(initialTab) ? initialTab : 'study'
  );

  // Dynamic multi-subject state
  const [subjects, setSubjects] = useState<QuizSubjectInfo[]>([]);
  const [subjectsLoading, setSubjectsLoading] = useState(true);
  const [subjectsError, setSubjectsError] = useState<string | null>(null);
  const [activeSubject, setActiveSubject] = useState<string>(
    searchParams.get('subject')?.toLowerCase() || ''
  );

  const [meta, setMeta] = useState<QuizMetaResponse | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);

  // Study mode state
  const [studyChapter, setStudyChapter] = useState<string>(searchParams.get('chapter') || 'all');
  const [studyQuestions, setStudyQuestions] = useState<QuizQuestion[]>([]);
  const [studyTotal, setStudyTotal] = useState(0);
  const [studyIdx, setStudyIdx] = useState(0);
  const [studyLoading, setStudyLoading] = useState(false);
  const [studyLoadingMore, setStudyLoadingMore] = useState(false);
  const [studyPicked, setStudyPicked] = useState<number[]>([]);
  const [studyCheck, setStudyCheck] = useState<QuizCheckSingleResponse | null>(null);
  const [studyChecking, setStudyChecking] = useState(false);

  // Mock Exam state
  const [examCount, setExamCount] = useState(20);
  const [examMinutes, setExamMinutes] = useState(30);
  const [examChapters, setExamChapters] = useState<string[]>([]);
  const [examMistakesOnly, setExamMistakesOnly] = useState(false);
  const [examStarting, setExamStarting] = useState(false);
  const [activeExam, setActiveExam] = useState<RandomExamResponse | null>(null);
  const [examQIdx, setExamQIdx] = useState(0);
  const [examAnswers, setExamAnswers] = useState<Record<number, number[]>>({});
  const [examFlags, setExamFlags] = useState<Record<number, boolean>>({});
  const [remainingSec, setRemainingSec] = useState(0);
  const [examSubmitting, setExamSubmitting] = useState(false);
  const [examResult, setExamResult] = useState<QuizSubmitResponse | null>(null);
  const [reviewWrongOnly, setReviewWrongOnly] = useState(false);

  // Mistakes state
  const [mistakes, setMistakes] = useState<QuizMistakeItem[]>([]);
  const [mistakesLoading, setMistakesLoading] = useState(false);
  const [mistakePicked, setMistakePicked] = useState<Record<number, number[]>>({});
  const [mistakeCheck, setMistakeCheck] = useState<Record<number, QuizCheckSingleResponse>>({});

  // History state
  const [attempts, setAttempts] = useState<QuizAttemptSummary[]>([]);
  const [attemptsLoading, setAttemptsLoading] = useState(false);

  const loadSubjects = useCallback(async (syncUrlOnInit = false) => {
    if (syncUrlOnInit) {
      setSubjectsLoading(true);
      setSubjectsError(null);
    }
    try {
      const list = await api.getQuizSubjects();
      setSubjects(list);

      if (syncUrlOnInit) {
        const paramSubj = searchParams.get('subject')?.trim().toLowerCase();
        const matched = list.find((s) => s.subject.toLowerCase() === paramSubj);
        const resolved = matched?.subject ?? list[0]?.subject ?? paramSubj ?? '';
        setActiveSubject(resolved);
        if (resolved && paramSubj !== resolved) {
          const next = new URLSearchParams(searchParams);
          next.set('subject', resolved);
          setSearchParams(next, { replace: true });
        }
      }
    } catch (e) {
      if (syncUrlOnInit) {
        setSubjectsError(
          e instanceof Error ? e.message : 'Không thể tải danh sách môn trắc nghiệm'
        );
      }
    } finally {
      if (syncUrlOnInit) setSubjectsLoading(false);
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    loadSubjects(true);
    // Intentionally run on mount to resolve initial subject list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync if URL query ?subject= changes externally (e.g. CommandPalette navigation)
  useEffect(() => {
    if (subjects.length === 0) return;
    const urlSubj = searchParams.get('subject')?.trim().toLowerCase();
    if (urlSubj && urlSubj !== activeSubject.toLowerCase()) {
      const matched = subjects.find((s) => s.subject.toLowerCase() === urlSubj);
      if (matched) {
        setActiveSubject(matched.subject);
        setStudyChapter(searchParams.get('chapter') || 'all');
        setExamChapters([]);
        setActiveExam(null);
        setExamResult(null);
      }
    }
  }, [searchParams, subjects, activeSubject]);

  const loadMeta = useCallback(async (subject: string) => {
    if (!subject) return;
    setMetaLoading(true);
    setMetaError(null);
    try {
      const m = await api.getQuizMeta(subject);
      setMeta(m);
    } catch (e) {
      setMetaError(e instanceof Error ? e.message : 'Không thể tải thông tin ngân hàng câu hỏi');
    } finally {
      setMetaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeSubject) {
      loadMeta(activeSubject);
    }
  }, [activeSubject, loadMeta]);

  const handleSelectSubject = (nextSubject: string) => {
    if (nextSubject === activeSubject) return;
    setActiveSubject(nextSubject);
    setStudyChapter('all');
    setStudyIdx(0);
    setStudyPicked([]);
    setStudyCheck(null);
    setExamChapters([]);
    setActiveExam(null);
    setExamResult(null);
    setMistakePicked({});
    setMistakeCheck({});

    const next = new URLSearchParams(searchParams);
    next.set('subject', nextSubject);
    next.delete('chapter');
    setSearchParams(next, { replace: true });
  };

  const switchTab = (tab: QuizTab) => {
    setActiveTab(tab);
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  // Load Study Questions
  useEffect(() => {
    if (activeTab !== 'study' || !activeSubject) return;
    let cancelled = false;
    (async () => {
      setStudyLoading(true);
      setStudyPicked([]);
      setStudyCheck(null);
      setStudyIdx(0);
      try {
        const res = await api.getQuizQuestions({
          subject: activeSubject,
          chapter: studyChapter,
          limit: STUDY_PAGE_SIZE,
          offset: 0,
        });
        if (!cancelled) {
          setStudyQuestions(
            (res.items ?? []).map((q) => ({ ...q, options: parseOptionsArray(q.options) }))
          );
          setStudyTotal(res.total ?? 0);
        }
      } catch {
        if (!cancelled) {
          setStudyQuestions([]);
          setStudyTotal(0);
        }
      } finally {
        if (!cancelled) setStudyLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab, activeSubject, studyChapter]);

  const loadMoreStudyQuestions = async () => {
    if (!activeSubject || studyLoadingMore || studyQuestions.length >= studyTotal) return;
    setStudyLoadingMore(true);
    try {
      const res = await api.getQuizQuestions({
        subject: activeSubject,
        chapter: studyChapter,
        limit: STUDY_PAGE_SIZE,
        offset: studyQuestions.length,
      });
      const more = (res.items ?? []).map((q) => ({ ...q, options: parseOptionsArray(q.options) }));
      setStudyQuestions((prev) => [...prev, ...more]);
      setStudyTotal(res.total ?? studyTotal);
    } catch {
      // ignore transient error
    } finally {
      setStudyLoadingMore(false);
    }
  };

  // Load Mistakes
  const loadMistakes = useCallback(async () => {
    if (!activeSubject) return;
    setMistakesLoading(true);
    try {
      const data = await api.getQuizMistakes(activeSubject);
      setMistakes(data);
    } catch {
      setMistakes([]);
    } finally {
      setMistakesLoading(false);
    }
  }, [activeSubject]);

  useEffect(() => {
    if (activeTab === 'mistakes' && activeSubject) loadMistakes();
  }, [activeTab, activeSubject, loadMistakes]);

  // Load History
  const loadAttempts = useCallback(async () => {
    if (!activeSubject) return;
    setAttemptsLoading(true);
    try {
      const data = await api.getQuizAttempts(activeSubject);
      setAttempts(data);
    } catch {
      setAttempts([]);
    } finally {
      setAttemptsLoading(false);
    }
  }, [activeSubject]);

  useEffect(() => {
    if (activeTab === 'history' && activeSubject) loadAttempts();
  }, [activeTab, activeSubject, loadAttempts]);

  // Exam countdown timer
  useEffect(() => {
    if (!activeExam || examResult) return;
    if (remainingSec <= 0) {
      handleSubmitExam(true);
      return;
    }
    const id = window.setInterval(() => {
      setRemainingSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeExam, examResult, remainingSec <= 0]);

  const activeSubjectInfo = useMemo(
    () => subjects.find((s) => s.subject.toLowerCase() === activeSubject.toLowerCase()) ?? null,
    [subjects, activeSubject]
  );
  const subjectDisplayName =
    activeSubjectInfo?.label || (activeSubject ? activeSubject.toUpperCase() : 'Trắc nghiệm');

  const currentStudyQ = studyQuestions[studyIdx];

  const handleStudyCheck = async () => {
    if (!currentStudyQ || studyPicked.length === 0) return;
    setStudyChecking(true);
    try {
      const res = await api.checkQuizSingle({
        question_id: currentStudyQ.id,
        selected: studyPicked,
      });
      setStudyCheck(res);
      loadMeta(activeSubject);
      loadSubjects(false);
    } catch (e) {
      pushToast({
        kind: 'error',
        title: 'Lỗi kiểm tra đáp án',
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setStudyChecking(false);
    }
  };

  const goStudyIdx = async (nextIdx: number) => {
    if (nextIdx >= studyQuestions.length && studyQuestions.length < studyTotal) {
      await loadMoreStudyQuestions();
    }
    setStudyIdx(nextIdx);
    setStudyPicked([]);
    setStudyCheck(null);
  };

  const handleStartExam = async () => {
    if (!activeSubject) return;
    setExamStarting(true);
    setExamResult(null);
    try {
      const res = await api.createRandomExam({
        subject: activeSubject,
        ...(examChapters.length > 0 ? { chapters: examChapters } : {}),
        count: examCount,
        duration_sec: examMinutes * 60,
        mistakes_only: examMistakesOnly,
      });
      if (!res.questions || res.questions.length === 0) {
        pushToast({
          kind: 'info',
          title: 'Không có đủ câu hỏi phù hợp',
          description: 'Thử bỏ lọc "Chỉ lấy câu hay sai" hoặc chọn thêm chương.',
        });
        return;
      }
      setActiveExam({
        ...res,
        questions: res.questions.map((q) => ({ ...q, options: parseOptionsArray(q.options) })),
      });
      setExamQIdx(0);
      setExamAnswers({});
      setExamFlags({});
      setRemainingSec(res.duration_sec || examMinutes * 60);
    } catch (e) {
      pushToast({
        kind: 'error',
        title: 'Không thể tạo đề thi',
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setExamStarting(false);
    }
  };

  const handleSubmitExam = async (auto = false) => {
    if (!activeExam || examSubmitting) return;
    setExamSubmitting(true);
    try {
      const elapsed = Math.max(1, (activeExam.duration_sec || examMinutes * 60) - remainingSec);
      const answers = activeExam.questions.map((q) => ({
        question_id: q.id,
        selected: examAnswers[q.id] ?? [],
      }));
      const res = await api.submitQuizAttempt(activeExam.attempt_id, {
        answers,
        duration_sec: elapsed,
      });
      setExamResult(res);
      setReviewWrongOnly(false);
      loadMeta(activeSubject);
      loadSubjects(false);
      pushToast({
        kind: 'success',
        title: auto ? 'Hết giờ — Đã tự động nộp bài' : 'Đã nộp bài thi thử',
        description: `Điểm: ${Number(res.score).toFixed(2)}/10 (${res.correct_count}/${res.total_count} câu đúng)`,
      });
    } catch (e) {
      pushToast({
        kind: 'error',
        title: 'Lỗi khi nộp bài thi',
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setExamSubmitting(false);
    }
  };

  const handleCheckMistake = async (qId: number) => {
    const selected = mistakePicked[qId] ?? [];
    if (selected.length === 0) return;
    try {
      const res = await api.checkQuizSingle({ question_id: qId, selected });
      setMistakeCheck((prev) => ({ ...prev, [qId]: res }));
      loadSubjects(false);
    } catch (e) {
      pushToast({
        kind: 'error',
        title: 'Lỗi kiểm tra câu hỏi',
        description: e instanceof Error ? e.message : undefined,
      });
    }
  };

  const handleMasterMistake = async (qId: number) => {
    try {
      await api.masterQuizMistake(qId);
      setMistakes((prev) => prev.filter((m) => (m.id ?? m.question_id ?? m.question?.id) !== qId));
      loadMeta(activeSubject);
      loadSubjects(false);
      pushToast({ kind: 'success', title: 'Đã đánh dấu "Đã thuộc"' });
    } catch (e) {
      pushToast({
        kind: 'error',
        title: 'Không thể cập nhật',
        description: e instanceof Error ? e.message : undefined,
      });
    }
  };

  const filteredReview = useMemo(() => {
    if (!examResult?.review) return [];
    return reviewWrongOnly
      ? examResult.review.filter((r) => !r.is_correct)
      : examResult.review;
  }, [examResult, reviewWrongOnly]);

  if (subjectsLoading) {
    return (
      <div className="space-y-4">
        <SkeletonCard lines={2} />
        <SkeletonCard lines={4} />
      </div>
    );
  }

  if (subjectsError) {
    return <ErrorBanner message={subjectsError} onRetry={() => loadSubjects(true)} />;
  }

  if (subjects.length === 0) {
    return (
      <EmptyState
        icon={<Layers className="w-5 h-5" />}
        title="Chưa có ngân hàng câu hỏi trắc nghiệm nào"
        description="Hãy nạp bộ câu hỏi trắc nghiệm JSON tại trang Quản lý dữ liệu (/data)."
        action={
          <Link to="/data" className="btn-primary text-xs">
            Đi tới Quản lý dữ liệu
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-200/80 dark:border-[#30363D]">
        <div>
          <p className="section-label">Ngân hàng trắc nghiệm · {subjectDisplayName}</p>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-[#F0F6FC] mt-1">
            Trắc nghiệm &amp; Thi thử Random đề
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {meta ? (
              <span className="tabular-nums-mono">
                {meta.total} câu hỏi trên {meta.chapters?.length ?? 0} chương · {meta.mistake_count} câu trong sổ tay sai
              </span>
            ) : (
              'Ôn luyện theo chương, thi thử tính giờ và theo dõi câu hay sai.'
            )}
          </p>
        </div>

        {/* Mode Tabs */}
        <div className="inline-flex flex-wrap items-center p-1 rounded-md bg-recessed-light dark:bg-recessed-dark border border-slate-200/80 dark:border-[#30363D]">
          {[
            { id: 'study' as const, label: 'Ôn theo chương', icon: BookOpen },
            { id: 'exam' as const, label: 'Thi thử Random', icon: Shuffle },
            {
              id: 'mistakes' as const,
              label: `Sổ tay câu sai${meta?.mistake_count ? ` (${meta.mistake_count})` : ''}`,
              icon: AlertCircle,
            },
            { id: 'history' as const, label: 'Lịch sử thi', icon: History },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => switchTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium transition-colors ${
                activeTab === id
                  ? 'bg-surface-light dark:bg-surface-dark text-slate-900 dark:text-[#F0F6FC] shadow-hairline'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Dynamic Subject Selector Strip */}
      <section aria-label="Chọn môn trắc nghiệm" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {subjects.map((subj) => {
          const isSelected = subj.subject.toLowerCase() === activeSubject.toLowerCase();
          return (
            <button
              key={subj.subject}
              type="button"
              onClick={() => handleSelectSubject(subj.subject)}
              aria-pressed={isSelected}
              className={`text-left p-3.5 rounded-lg border transition-colors flex flex-col justify-between gap-2 ${
                isSelected
                  ? 'border-accent bg-accent/[0.06] dark:bg-blue-500/10 shadow-hairline'
                  : 'border-slate-200/80 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark hover:border-slate-300 dark:hover:border-slate-500'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold border ${
                    isSelected
                      ? 'border-accent/40 bg-accent text-white'
                      : 'border-slate-200 dark:border-[#30363D] bg-recessed-light dark:bg-recessed-dark text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {subj.subject.toUpperCase()}
                </span>

                <div className="flex items-center gap-1.5">
                  {subj.mistake_count > 0 && (
                    <span className="px-1.5 py-0.5 rounded text-[10.5px] font-mono font-semibold bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30 tabular-nums-mono">
                      {subj.mistake_count} sai
                    </span>
                  )}
                  <span className="tabular-nums-mono text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {subj.question_count} câu
                  </span>
                </div>
              </div>

              <div>
                <div
                  className={`text-sm font-bold ${
                    isSelected
                      ? 'text-accent dark:text-blue-400'
                      : 'text-slate-900 dark:text-[#F0F6FC]'
                  }`}
                >
                  {subj.label}
                </div>
                {subj.description && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                    {subj.description}
                  </p>
                )}
              </div>

              <div className="flex items-center justify-between text-[11px] tabular-nums-mono text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200/60 dark:border-[#30363D]/60">
                <span>{subj.chapter_count} chương</span>
                <span>{subj.attempt_count} lượt thi</span>
              </div>
            </button>
          );
        })}
      </section>

      {metaLoading ? (
        <SkeletonCard lines={4} />
      ) : metaError ? (
        <ErrorBanner message={metaError} onRetry={() => loadMeta(activeSubject)} />
      ) : (
        <>
          {/* TAB 1: STUDY MODE */}
          {activeTab === 'study' && (
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
              {/* Chapter filter sidebar */}
              <aside className="card-editorial p-3 space-y-1">
                <div className="px-2 py-1.5 section-label">Chọn chương ôn luyện</div>
                <button
                  type="button"
                  onClick={() => setStudyChapter('all')}
                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded text-xs text-left transition-colors ${
                    studyChapter === 'all'
                      ? 'bg-accent/10 dark:bg-blue-500/15 text-accent dark:text-blue-400 font-semibold'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-recessed-light dark:hover:bg-recessed-dark'
                  }`}
                >
                  <span>Tất cả các chương</span>
                  <span className="tabular-nums-mono text-[11px]">{meta?.total ?? 0}</span>
                </button>
                {(meta?.chapters ?? []).map((ch) => (
                  <button
                    key={ch.name}
                    type="button"
                    onClick={() => setStudyChapter(ch.name)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded text-xs text-left transition-colors ${
                      studyChapter === ch.name
                        ? 'bg-accent/10 dark:bg-blue-500/15 text-accent dark:text-blue-400 font-semibold'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-recessed-light dark:hover:bg-recessed-dark'
                    }`}
                  >
                    <span className="line-clamp-2">{ch.name}</span>
                    <span className="tabular-nums-mono text-[11px] shrink-0 text-slate-400">
                      {ch.count}
                    </span>
                  </button>
                ))}
              </aside>

              {/* Question Card */}
              <div className="lg:col-span-3 space-y-4">
                {studyLoading ? (
                  <SkeletonCard lines={6} />
                ) : !currentStudyQ ? (
                  <EmptyState
                    title="Chưa có câu hỏi trong chương này"
                    description="Hãy chọn chương khác hoặc nạp bộ câu hỏi trắc nghiệm tại trang Quản lý dữ liệu."
                  />
                ) : (
                  <div className="card-editorial p-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-[#30363D]">
                      <div className="flex items-center gap-2">
                        <span className="tabular-nums-mono text-xs font-semibold px-2 py-0.5 rounded bg-recessed-light dark:bg-recessed-dark text-slate-700 dark:text-slate-300">
                          Câu {studyIdx + 1} / {studyTotal || studyQuestions.length}
                        </span>
                        {currentStudyQ.question_code && (
                          <span className="tabular-nums-mono text-xs text-slate-400">
                            {currentStudyQ.question_code}
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {currentStudyQ.chapter}
                      </span>
                    </div>

                    <div className="space-y-3">
                      <MarkdownView content={currentStudyQ.prompt_md} />
                      {currentStudyQ.code_snippet && (
                        <QuizCodeSnippet code={currentStudyQ.code_snippet} subject={activeSubject} />
                      )}
                      {isQuestionMulti(currentStudyQ) && (
                        <p className="text-xs text-accent dark:text-blue-400 font-medium">
                          Câu hỏi nhiều lựa chọn — hãy chọn tất cả đáp án đúng.
                        </p>
                      )}
                    </div>

                    <div className="space-y-2">
                      {currentStudyQ.options.map((opt, idx) => {
                        const isPicked = studyPicked.includes(idx);
                        const correctArr = parseNumberArray(studyCheck?.correct_answers);
                        const isCorrectOpt = studyCheck ? correctArr.includes(idx) : false;

                        let style =
                          'border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark hover:border-slate-300 dark:hover:border-slate-500';
                        if (studyCheck) {
                          if (isCorrectOpt) {
                            style =
                              'border-emerald-400 dark:border-emerald-500/60 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200';
                          } else if (isPicked && !isCorrectOpt) {
                            style =
                              'border-rose-400 dark:border-rose-500/60 bg-rose-50/70 dark:bg-rose-500/10 text-rose-900 dark:text-rose-200';
                          }
                        } else if (isPicked) {
                          style = 'border-accent dark:border-blue-500 bg-accent/5 dark:bg-blue-500/10';
                        }

                        return (
                          <button
                            key={idx}
                            type="button"
                            disabled={!!studyCheck}
                            onClick={() => {
                              if (isQuestionMulti(currentStudyQ)) {
                                setStudyPicked((prev) =>
                                  prev.includes(idx)
                                    ? prev.filter((x) => x !== idx)
                                    : [...prev, idx].sort((a, b) => a - b)
                                );
                              } else {
                                setStudyPicked([idx]);
                              }
                            }}
                            className={`w-full text-left px-4 py-3 rounded-md border text-sm flex items-start gap-3 transition-colors ${style}`}
                          >
                            <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 mt-0.5 shrink-0">
                              {String.fromCharCode(65 + idx)}.
                            </span>
                            <MarkdownView
                              content={opt}
                              className="flex-1 min-w-0 [&>p]:my-0 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 text-sm text-inherit leading-relaxed"
                            />
                            {studyCheck && isCorrectOpt && (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                            )}
                            {studyCheck && isPicked && !isCorrectOpt && (
                              <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {studyCheck && (
                      <div
                        className={`p-4 rounded-md border text-sm space-y-1.5 ${
                          studyCheck.is_correct
                            ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-500/10'
                            : 'border-rose-200 dark:border-rose-500/30 bg-rose-50/60 dark:bg-rose-500/10'
                        }`}
                      >
                        <p
                          className={`font-semibold text-xs ${
                            studyCheck.is_correct
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {studyCheck.is_correct
                            ? 'Chính xác!'
                            : 'Chưa đúng — câu hỏi đã được ghi vào Sổ tay câu sai.'}
                        </p>
                        {studyCheck.explanation_md && (
                          <MarkdownView
                            content={studyCheck.explanation_md}
                            className="text-xs [&>p]:my-1"
                          />
                        )}
                      </div>
                    )}

                    {/* Action footer */}
                    <div className="pt-3 border-t border-slate-200/80 dark:border-[#30363D] flex items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={studyIdx <= 0}
                        onClick={() => goStudyIdx(studyIdx - 1)}
                        className="btn-secondary text-xs"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Câu trước
                      </button>

                      <div className="flex items-center gap-2">
                        {!studyCheck ? (
                          <button
                            type="button"
                            disabled={studyPicked.length === 0 || studyChecking}
                            onClick={handleStudyCheck}
                            className="btn-primary text-xs"
                          >
                            {studyChecking ? 'Đang kiểm tra...' : 'Kiểm tra đáp án'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={
                              studyLoadingMore ||
                              (studyIdx >= studyQuestions.length - 1 &&
                                studyQuestions.length >= studyTotal)
                            }
                            onClick={() => goStudyIdx(studyIdx + 1)}
                            className="btn-primary text-xs"
                          >
                            {studyLoadingMore ? 'Đang tải thêm...' : 'Câu tiếp theo'}
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: MOCK EXAM */}
          {activeTab === 'exam' && (
            <>
              {/* Setup view */}
              {!activeExam && !examResult && (
                <div className="max-w-2xl mx-auto card-editorial p-6 space-y-6">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-[#F0F6FC]">
                      Cấu hình đề thi thử Random · {subjectDisplayName}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Hệ thống chọn ngẫu nhiên câu hỏi từ ngân hàng {subjectDisplayName}, tính giờ đếm ngược và chấm điểm chi tiết.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                    <div>
                      <label className="section-label block mb-2">Số lượng câu hỏi</label>
                      <div className="grid grid-cols-4 gap-2">
                        {[10, 20, 40, 60].map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setExamCount(c)}
                            className={`py-2 rounded-md border text-xs font-mono font-semibold transition-colors ${
                              examCount === c
                                ? 'border-accent bg-accent text-white'
                                : 'border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {c}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="section-label block mb-2">Thời gian làm bài (phút)</label>
                      <div className="grid grid-cols-4 gap-2">
                        {[15, 30, 45, 60].map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setExamMinutes(m)}
                            className={`py-2 rounded-md border text-xs font-mono font-semibold transition-colors ${
                              examMinutes === m
                                ? 'border-accent bg-accent text-white'
                                : 'border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {m}p
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Chapter multi-select */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label className="section-label">
                        Phạm vi chương (
                        {examChapters.length === 0
                          ? 'Tất cả'
                          : `${examChapters.length} chương đã chọn`}
                        )
                      </label>
                      {examChapters.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setExamChapters([])}
                          className="text-xs text-accent dark:text-blue-400 hover:underline"
                        >
                          Chọn tất cả
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-52 overflow-y-auto p-1">
                      {(meta?.chapters ?? []).map((ch) => {
                        const checked = examChapters.includes(ch.name);
                        return (
                          <label
                            key={ch.name}
                            className={`flex items-center gap-2 px-3 py-2 rounded-md border text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'border-accent bg-accent/5 dark:bg-blue-500/10 text-slate-900 dark:text-white'
                                : 'border-slate-200/80 dark:border-[#30363D] text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setExamChapters((prev) =>
                                  prev.includes(ch.name)
                                    ? prev.filter((x) => x !== ch.name)
                                    : [...prev, ch.name]
                                )
                              }
                              className="rounded border-slate-300 text-accent focus:ring-accent"
                            />
                            <span className="flex-1 truncate">{ch.name}</span>
                            <span className="tabular-nums-mono text-[11px] text-slate-400">
                              {ch.count}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  {/* Mistakes only toggle */}
                  <label className="flex items-center gap-2.5 p-3 rounded-md border border-slate-200 dark:border-[#30363D] bg-recessed-light/50 dark:bg-recessed-dark/50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={examMistakesOnly}
                      onChange={(e) => setExamMistakesOnly(e.target.checked)}
                      className="rounded border-slate-300 text-accent focus:ring-accent"
                    />
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                      Chỉ lấy các câu hay sai trong Sổ tay câu sai ({meta?.mistake_count ?? 0} câu)
                    </span>
                  </label>

                  <div className="pt-2 flex justify-end">
                    <button
                      type="button"
                      disabled={examStarting}
                      onClick={handleStartExam}
                      className="btn-primary"
                    >
                      <Play className="w-4 h-4" />
                      {examStarting ? 'Đang tạo đề...' : 'Bắt đầu làm bài thi'}
                    </button>
                  </div>
                </div>
              )}

              {/* Active Exam Interface */}
              {activeExam && !examResult && (
                <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
                  {/* Question Area */}
                  <div className="lg:col-span-3 card-editorial p-6 space-y-5">
                    {(() => {
                      const q = activeExam.questions[examQIdx];
                      if (!q) return null;
                      const picked = examAnswers[q.id] ?? [];
                      const isFlagged = !!examFlags[q.id];
                      return (
                        <>
                          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/80 dark:border-[#30363D]">
                            <div className="flex items-center gap-2">
                              <span className="tabular-nums-mono text-xs font-semibold px-2 py-0.5 rounded bg-accent/10 text-accent dark:text-blue-400">
                                Câu {examQIdx + 1} / {activeExam.questions.length}
                              </span>
                              <span className="text-xs text-slate-500 dark:text-slate-400">
                                {q.chapter}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setExamFlags((prev) => ({ ...prev, [q.id]: !prev[q.id] }))
                              }
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                                isFlagged
                                  ? 'border-amber-400 bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : 'border-slate-200 dark:border-[#30363D] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                              }`}
                            >
                              <Flag className="w-3.5 h-3.5" />
                              {isFlagged ? 'Đã gắn cờ' : 'Đánh dấu xem lại'}
                            </button>
                          </div>

                          <div className="space-y-3">
                            <MarkdownView content={q.prompt_md} />
                            {q.code_snippet && (
                              <QuizCodeSnippet code={q.code_snippet} subject={activeSubject} />
                            )}
                          </div>

                          <div className="space-y-2">
                            {q.options.map((opt, oIdx) => {
                              const selected = picked.includes(oIdx);
                              return (
                                <button
                                  key={oIdx}
                                  type="button"
                                  onClick={() => {
                                    setExamAnswers((prev) => {
                                      const cur = prev[q.id] ?? [];
                                      if (isQuestionMulti(q)) {
                                        return {
                                          ...prev,
                                          [q.id]: cur.includes(oIdx)
                                            ? cur.filter((x) => x !== oIdx)
                                            : [...cur, oIdx].sort((a, b) => a - b),
                                        };
                                      }
                                      return { ...prev, [q.id]: [oIdx] };
                                    });
                                  }}
                                  className={`w-full text-left px-4 py-3 rounded-md border text-sm flex items-start gap-3 transition-colors ${
                                    selected
                                      ? 'border-accent dark:border-blue-500 bg-accent/10 dark:bg-blue-500/15 text-slate-900 dark:text-white'
                                      : 'border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark hover:border-slate-300 dark:hover:border-slate-500'
                                  }`}
                                >
                                  <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 mt-0.5 shrink-0">
                                    {String.fromCharCode(65 + oIdx)}.
                                  </span>
                                  <MarkdownView
                                    content={opt}
                                    className="flex-1 min-w-0 [&>p]:my-0 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 text-sm text-inherit leading-relaxed"
                                  />
                                </button>
                              );
                            })}
                          </div>

                          <div className="pt-3 border-t border-slate-200/80 dark:border-[#30363D] flex items-center justify-between">
                            <button
                              type="button"
                              disabled={examQIdx <= 0}
                              onClick={() => setExamQIdx((i) => i - 1)}
                              className="btn-secondary text-xs"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                              Câu trước
                            </button>
                            <button
                              type="button"
                              disabled={examQIdx >= activeExam.questions.length - 1}
                              onClick={() => setExamQIdx((i) => i + 1)}
                              className="btn-secondary text-xs"
                            >
                              Câu tiếp
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  {/* Right Sidebar: Countdown + Question Navigator Grid */}
                  <aside className="card-editorial p-4 space-y-4 sticky top-20">
                    <div className="flex items-center justify-between pb-3 border-b border-slate-200/80 dark:border-[#30363D]">
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                        <Clock className="w-4 h-4" />
                        Còn lại
                      </span>
                      <span
                        className={`text-lg font-bold tabular-nums-mono ${
                          remainingSec < 120
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-900 dark:text-[#F0F6FC]'
                        }`}
                      >
                        {formatCountdown(remainingSec)}
                      </span>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs mb-2">
                        <span className="section-label">Danh sách câu hỏi</span>
                        <span className="tabular-nums-mono text-slate-500">
                          {Object.values(examAnswers).filter((a) => a.length > 0).length}/
                          {activeExam.questions.length}
                        </span>
                      </div>
                      <div className="grid grid-cols-5 gap-1.5">
                        {activeExam.questions.map((q, idx) => {
                          const answered = (examAnswers[q.id]?.length ?? 0) > 0;
                          const flagged = !!examFlags[q.id];
                          const isCurrent = idx === examQIdx;
                          return (
                            <button
                              key={q.id}
                              type="button"
                              onClick={() => setExamQIdx(idx)}
                              className={`relative h-8 rounded text-xs font-mono font-medium border transition-colors ${
                                isCurrent
                                  ? 'border-accent ring-1 ring-accent bg-accent text-white'
                                  : answered
                                  ? 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                                  : 'border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {idx + 1}
                              {flagged && (
                                <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-amber-500" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-200/80 dark:border-[#30363D] space-y-2">
                      <button
                        type="button"
                        disabled={examSubmitting}
                        onClick={() => handleSubmitExam(false)}
                        className="btn-primary w-full text-xs"
                      >
                        <Send className="w-3.5 h-3.5" />
                        {examSubmitting ? 'Đang chấm bài...' : 'Nộp bài thi'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveExam(null);
                          setExamResult(null);
                        }}
                        className="btn-ghost w-full text-xs text-slate-500"
                      >
                        Hủy bài thi
                      </button>
                    </div>
                  </aside>
                </div>
              )}

              {/* Exam Result Summary & Review */}
              {examResult && (
                <div className="space-y-5">
                  <div className="card-editorial p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <span className="section-label">Kết quả thi thử · {subjectDisplayName}</span>
                      <div className="flex items-baseline gap-3">
                        <span className="text-3xl font-bold tabular-nums-mono text-slate-900 dark:text-[#F0F6FC]">
                          {Number(examResult.score).toFixed(2)}
                        </span>
                        <span className="text-sm font-mono text-slate-500">/ 10 điểm</span>
                        <span className="text-sm font-medium text-emerald-600 dark:text-emerald-400 tabular-nums-mono">
                          ({examResult.correct_count}/{examResult.total_count} câu đúng)
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-slate-200 dark:border-[#30363D] text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={reviewWrongOnly}
                          onChange={(e) => setReviewWrongOnly(e.target.checked)}
                          className="rounded border-slate-300 text-accent"
                        />
                        Chỉ xem câu sai ({examResult.total_count - examResult.correct_count})
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveExam(null);
                          setExamResult(null);
                        }}
                        className="btn-primary text-xs"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Tạo đề mới
                      </button>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {filteredReview.map((item, idx) => {
                      const opts = parseOptionsArray(item.options);
                      const correct = parseNumberArray(item.correct_answers);
                      const picked = parseNumberArray(item.selected);
                      return (
                        <div key={item.question_id ?? idx} className="card-editorial p-5 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="tabular-nums-mono text-xs font-semibold text-slate-500">
                              Câu #{idx + 1} {item.question_code ? `· ${item.question_code}` : ''}
                            </span>
                            <span
                              className={`text-xs font-semibold inline-flex items-center gap-1 ${
                                item.is_correct
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {item.is_correct ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5" /> Đúng
                                </>
                              ) : (
                                <>
                                  <XCircle className="w-3.5 h-3.5" /> Sai
                                </>
                              )}
                            </span>
                          </div>

                          <MarkdownView content={item.prompt_md} />
                          {item.code_snippet && (
                            <QuizCodeSnippet code={item.code_snippet} subject={activeSubject} />
                          )}

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            {opts.map((opt, oIdx) => {
                              const isCor = correct.includes(oIdx);
                              const isSel = picked.includes(oIdx);
                              let cls =
                                'border-slate-200/80 dark:border-[#30363D] text-slate-700 dark:text-slate-300';
                              if (isCor)
                                cls =
                                  'border-emerald-400 dark:border-emerald-500/50 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200 font-medium';
                              else if (isSel)
                                cls =
                                  'border-rose-400 dark:border-rose-500/50 bg-rose-50/70 dark:bg-rose-500/10 text-rose-900 dark:text-rose-200';
                              return (
                                <div
                                  key={oIdx}
                                  className={`px-3 py-2 rounded border flex items-start gap-1.5 ${cls}`}
                                >
                                  <span className="font-mono font-semibold shrink-0">
                                    {String.fromCharCode(65 + oIdx)}.
                                  </span>
                                  <MarkdownView
                                    content={opt}
                                    className="flex-1 min-w-0 [&>p]:my-0 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 text-xs text-inherit leading-relaxed"
                                  />
                                </div>
                              );
                            })}
                          </div>

                          {item.explanation_md && (
                            <div className="p-3 rounded bg-recessed-light dark:bg-recessed-dark text-xs">
                              <MarkdownView content={item.explanation_md} className="text-xs [&>p]:my-0" />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {/* TAB 3: MISTAKE NOTEBOOK */}
          {activeTab === 'mistakes' && (
            <div className="space-y-4">
              {mistakesLoading ? (
                <SkeletonCard lines={5} />
              ) : mistakes.length === 0 ? (
                <EmptyState
                  icon={<CheckCircle2 className="w-5 h-5 text-emerald-500" />}
                  title={`Sổ tay câu sai (${subjectDisplayName}) đang trống`}
                  description="Tuyệt vời! Bạn không còn câu hỏi nào chưa nắm vững trong môn này. Các câu trả lời sai khi ôn tập hoặc thi thử sẽ tự động lưu tại đây."
                />
              ) : (
                mistakes.map((m) => {
                  const q = normalizeMistakeQuestion(m);
                  const picked = mistakePicked[q.id] ?? [];
                  const res = mistakeCheck[q.id];
                  const correctArr = parseNumberArray(res?.correct_answers);
                  const isMulti = isQuestionMulti(q);

                  return (
                    <div key={q.id} className="card-editorial p-5 space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70 dark:border-[#30363D]">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded text-[11px] font-mono font-semibold bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30">
                            Sai {m.wrong_count ?? q.wrong_count ?? 1} lần
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {q.chapter}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleMasterMistake(q.id)}
                          className="btn-secondary text-xs py-1 px-2.5 text-emerald-700 dark:text-emerald-400"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Đã thuộc
                        </button>
                      </div>

                      <MarkdownView content={q.prompt_md} />
                      {q.code_snippet && (
                        <QuizCodeSnippet code={q.code_snippet} subject={activeSubject} />
                      )}

                      <div className="space-y-1.5">
                        {q.options.map((opt, oIdx) => {
                          const isSel = picked.includes(oIdx);
                          const isCor = res ? correctArr.includes(oIdx) : false;
                          let cls =
                            'border-slate-200 dark:border-[#30363D] hover:border-slate-300 dark:hover:border-slate-500';
                          if (res) {
                            if (isCor)
                              cls =
                                'border-emerald-400 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200';
                            else if (isSel)
                              cls =
                                'border-rose-400 bg-rose-50/70 dark:bg-rose-500/10 text-rose-900 dark:text-rose-200';
                          } else if (isSel) {
                            cls = 'border-accent bg-accent/10 dark:bg-blue-500/15';
                          }
                          return (
                            <button
                              key={oIdx}
                              type="button"
                              onClick={() => {
                                setMistakeCheck((prev) => {
                                  const next = { ...prev };
                                  delete next[q.id];
                                  return next;
                                });
                                setMistakePicked((prev) => {
                                  const cur = prev[q.id] ?? [];
                                  if (isMulti) {
                                    return {
                                      ...prev,
                                      [q.id]: cur.includes(oIdx)
                                        ? cur.filter((x) => x !== oIdx)
                                        : [...cur, oIdx].sort((a, b) => a - b),
                                    };
                                  }
                                  return { ...prev, [q.id]: [oIdx] };
                                });
                              }}
                              className={`w-full text-left px-3.5 py-2 rounded border text-sm flex items-start gap-2.5 transition-colors ${cls}`}
                            >
                              <span className="font-mono text-xs font-semibold text-slate-500 mt-0.5 shrink-0">
                                {String.fromCharCode(65 + oIdx)}.
                              </span>
                              <MarkdownView
                                content={opt}
                                className="flex-1 min-w-0 [&>p]:my-0 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 text-sm text-inherit leading-relaxed"
                              />
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          disabled={picked.length === 0}
                          onClick={() => handleCheckMistake(q.id)}
                          className="btn-primary text-xs py-1.5"
                        >
                          Làm lại &amp; Kiểm tra
                        </button>
                        {res && (
                          <span
                            className={`text-xs font-semibold ${
                              res.is_correct
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {res.is_correct ? 'Bạn đã trả lời đúng!' : 'Vẫn chưa chính xác.'}
                          </span>
                        )}
                      </div>

                      {res?.explanation_md && (
                        <div className="p-3 rounded bg-recessed-light dark:bg-recessed-dark text-xs">
                          <MarkdownView content={res.explanation_md} className="text-xs [&>p]:my-0" />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 4: ATTEMPT HISTORY */}
          {activeTab === 'history' && (
            <>
              {attemptsLoading ? (
                <SkeletonCard lines={4} />
              ) : attempts.length === 0 ? (
                <EmptyState
                  icon={<History className="w-5 h-5" />}
                  title={`Chưa có lịch sử thi thử (${subjectDisplayName})`}
                  description="Hãy chuyển sang tab Thi thử Random để làm bài thi đầu tiên cho môn này."
                />
              ) : (
                <div className="card-editorial overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-200/80 dark:border-[#30363D] bg-recessed-light/70 dark:bg-recessed-dark/70 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-4 font-semibold">Lần thi</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Điểm số</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Số câu đúng</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Thời lượng</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Thời điểm</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-[#30363D]">
                        {attempts.map((a) => (
                          <tr
                            key={a.id}
                            className="hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]"
                          >
                            <td className="py-2.5 px-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                              #{a.id} · {(a.subject || activeSubject).toUpperCase()}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums-mono font-semibold text-slate-900 dark:text-[#F0F6FC]">
                              {Number(a.score ?? 0).toFixed(2)} / 10
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums-mono text-xs text-slate-600 dark:text-slate-400">
                              {a.correct_count} / {a.total_count ?? a.total_questions ?? 0}
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums-mono text-xs text-slate-500">
                              {a.duration_sec ? `${Math.round(a.duration_sec / 60)} phút` : '—'}
                            </td>
                            <td className="py-2.5 px-4 text-right tabular-nums-mono text-xs text-slate-500">
                              {new Date(
                                a.submitted_at || a.started_at || a.created_at || ''
                              ).toLocaleString('vi-VN')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
