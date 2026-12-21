import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Code2,
  HelpCircle,
  Home,
  ListTree,
  Lock,
  Moon,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  X,
  XCircle,
} from 'lucide-react';
import { api, parseNumberArray, parseOptionsArray } from '../api/client';
import { useLayoutControls } from '../components/Layout';
import type {
  CheckpointQuiz,
  CourseDetail,
  JudgeLanguage,
  JudgeRunResponse,
  JudgeSubmitResponse,
  LessonDetail,
  LessonQuizState,
  ProblemDetail,
} from '../types/api';
import { formatMemoryKb, formatRuntimeForLanguage } from '../lib/codeExplanation';
import { useToast } from '../contexts/ToastContext';
import { MarkdownView } from '../components/MarkdownView';
import { ErrorBanner, SkeletonCard } from '../components/EmptyState';
import { DifficultyBadge, LessonTypeBadge, resolveLessonType, StatusIcon } from '../components/VerdictBadge';
import { HorizontalSplitPane } from '../components/ResizableSplitPane';
import {
  CodeRunnerPanel,
  codeStorageKey,
  getStarterTemplate,
  parseSupportedDialects,
  type ConsoleTab,
} from '../components/CodeRunnerPanel';
import { ProblemStatementView } from '../components/ProblemStatementView';
import { HighlightedCode } from '../components/HighlightedCode';

type LeftMode = 'theory' | 'problem';
type StepNumber = 1 | 2;

function getQuizCorrect(q: CheckpointQuiz): number[] {
  if (q.correct_answers?.length) return parseNumberArray(q.correct_answers);
  if (q.correct?.length) return parseNumberArray(q.correct);
  if (q.answer !== undefined) return [q.answer];
  return [];
}

function lessonQuizStorageKey(slug: string): string {
  return `stcode:lesson-quiz:${slug}`;
}

function emptyQuizState(): LessonQuizState {
  return {
    selectedAnswers: {},
    checkedQuiz: {},
    passedQuiz: {},
    wrongAttempted: {},
  };
}

function normalizeQuizState(raw: unknown): LessonQuizState {
  if (!raw || typeof raw !== 'object') return emptyQuizState();
  const obj = raw as Record<string, unknown>;
  const selectedAnswers: Record<number, number[]> = {};
  const checkedQuiz: Record<number, boolean> = {};
  const passedQuiz: Record<number, boolean> = {};
  const wrongAttempted: Record<number, boolean> = {};

  if (obj.selectedAnswers && typeof obj.selectedAnswers === 'object') {
    for (const [k, v] of Object.entries(obj.selectedAnswers as Record<string, unknown>)) {
      const idx = Number(k);
      if (!Number.isNaN(idx) && Array.isArray(v)) {
        selectedAnswers[idx] = v.map((x) => Number(x)).filter((n) => !Number.isNaN(n));
      }
    }
  }
  const copyBoolMap = (src: unknown, dst: Record<number, boolean>) => {
    if (!src || typeof src !== 'object') return;
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      const idx = Number(k);
      if (!Number.isNaN(idx) && Boolean(v)) {
        dst[idx] = true;
      }
    }
  };
  copyBoolMap(obj.checkedQuiz, checkedQuiz);
  copyBoolMap(obj.passedQuiz, passedQuiz);
  copyBoolMap(obj.wrongAttempted, wrongAttempted);
  return { selectedAnswers, checkedQuiz, passedQuiz, wrongAttempted };
}

function loadLocalQuizState(slug: string): LessonQuizState | null {
  try {
    const raw = localStorage.getItem(lessonQuizStorageKey(slug));
    if (!raw) return null;
    return normalizeQuizState(JSON.parse(raw));
  } catch {
    return null;
  }
}

function saveLocalQuizState(slug: string, state: LessonQuizState) {
  try {
    localStorage.setItem(lessonQuizStorageKey(slug), JSON.stringify(state));
  } catch {
    // ignore quota errors
  }
}

function defaultLanguageForProblem(problem: ProblemDetail): JudgeLanguage {
  if (problem.subject === 'java') return 'java';
  if (problem.subject === 'sql') {
    const dialects = parseSupportedDialects(problem);
    return dialects.includes('tsql') ? 'tsql' : (dialects[0] ?? 'tsql');
  }
  return 'python';
}

export function LessonPage() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const { openCommandPalette, theme, toggleTheme } = useLayoutControls();

  const [detail, setDetail] = useState<LessonDetail | null>(null);
  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Slide-over curriculum drawer
  const [tocOpen, setTocOpen] = useState(false);
  const [collapsedModules, setCollapsedModules] = useState<Record<number, boolean>>({});
  const [savingProgress, setSavingProgress] = useState(false);

  // 2-step & 2-pane workspace state
  const [activeStep, setActiveStep] = useState<StepNumber>(1);
  const [leftMode, setLeftMode] = useState<LeftMode>('theory');
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const readingQuizRef = useRef<HTMLElement | null>(null);

  // Step 1: Checkpoint quiz state
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number[]>>({});
  const [checkedQuiz, setCheckedQuiz] = useState<Record<number, boolean>>({});
  const [passedQuiz, setPassedQuiz] = useState<Record<number, boolean>>({});
  const [wrongAttempted, setWrongAttempted] = useState<Record<number, boolean>>({});

  // Step 2: Linked problem & interactive runner state
  const [activeProblemCode, setActiveProblemCode] = useState<string>('');
  const [activeProblem, setActiveProblem] = useState<ProblemDetail | null>(null);
  const [problemLoading, setProblemLoading] = useState(false);
  const [problemError, setProblemError] = useState<string | null>(null);

  const [language, setLanguage] = useState<JudgeLanguage>('python');
  const [sourceCode, setSourceCode] = useState('');
  const [consoleOpen, setConsoleOpen] = useState(true);
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>('samples');
  const [customInput, setCustomInput] = useState('');
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [runResult, setRunResult] = useState<JudgeRunResponse | null>(null);
  const [submitResult, setSubmitResult] = useState<JudgeSubmitResponse | null>(null);
  const [activeCaseIdx, setActiveCaseIdx] = useState(0);

  // Manual next-problem suggestion banner (no 5-second auto-advance)
  const [nextProblemSuggestion, setNextProblemSuggestion] = useState<string | null>(null);

  const loadProblemDetail = useCallback(async (problemCode: string) => {
    if (!problemCode) {
      setActiveProblem(null);
      return;
    }
    setProblemLoading(true);
    setProblemError(null);
    setRunResult(null);
    setSubmitResult(null);
    setActiveCaseIdx(0);
    try {
      const data = await api.getProblem(problemCode);
      setActiveProblem(data);
      const defaultLang = defaultLanguageForProblem(data);
      setLanguage(defaultLang);
      const saved = localStorage.getItem(codeStorageKey(data.code, defaultLang));
      setSourceCode(saved !== null ? saved : getStarterTemplate(data, defaultLang));
      const firstSample = (data.test_cases ?? []).find((t) => t.is_sample) ?? data.test_cases?.[0];
      setCustomInput(firstSample?.input_data ?? '');
    } catch (e) {
      setProblemError(e instanceof Error ? e.message : 'Không thể tải đề bài thực hành');
    } finally {
      setProblemLoading(false);
    }
  }, []);

  const loadLesson = useCallback(async () => {
    setNextProblemSuggestion(null);
    setLoading(true);
    setError(null);
    setTocOpen(false);
    setActiveStep(1);
    setLeftMode('theory');
    setSelectedAnswers({});
    setCheckedQuiz({});
    setPassedQuiz({});
    setWrongAttempted({});
    setActiveProblem(null);
    setActiveProblemCode('');
    setRunResult(null);
    setSubmitResult(null);

    try {
      const lessonData = await api.getLesson(slug);
      setDetail(lessonData);

      // Hydrate saved checkpoint quiz answers & pass/fail state (DB first, localStorage fallback)
      const dbQuizState = lessonData.progress?.quiz_state
        ? normalizeQuizState(lessonData.progress.quiz_state)
        : null;
      const localQuizState = loadLocalQuizState(slug);
      const hasAnyData = (s: LessonQuizState | null) =>
        !!s &&
        (Object.keys(s.selectedAnswers).length > 0 ||
          Object.keys(s.checkedQuiz).length > 0 ||
          Object.keys(s.passedQuiz).length > 0);
      const restored = hasAnyData(dbQuizState)
        ? dbQuizState!
        : hasAnyData(localQuizState)
        ? localQuizState!
        : emptyQuizState();
      setSelectedAnswers(restored.selectedAnswers);
      setCheckedQuiz(restored.checkedQuiz);
      setPassedQuiz(restored.passedQuiz);
      setWrongAttempted(restored.wrongAttempted);
      saveLocalQuizState(slug, restored);

      const linked = lessonData.problems ?? [];
      const lessonQuizzes = lessonData.checkpoint_quizzes ?? [];
      // If there are linked problems and no checkpoint quizzes, open code pane right away alongside theory
      if (linked.length > 0 && lessonQuizzes.length === 0) {
        setActiveStep(2);
        setLeftMode('theory');
      }

      if (linked.length > 0) {
        const preferred = linked.find((p) => p.status !== 'ac') ?? linked[0];
        setActiveProblemCode(preferred.code);
        loadProblemDetail(preferred.code);
      }

      if (lessonData.course_slug) {
        try {
          const courseData = await api.getCourse(lessonData.course_slug);
          setCourse(courseData);
        } catch {
          // course tree is optional enhancement
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể tải bài học');
    } finally {
      setLoading(false);
    }
  }, [slug, loadProblemDetail]);

  useEffect(() => {
    loadLesson();
  }, [loadLesson]);

  // Close TOC drawer on Escape
  useEffect(() => {
    if (!tocOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTocOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tocOpen]);

  // Auto-save active problem code to localStorage
  useEffect(() => {
    if (!activeProblem) return;
    const id = window.setTimeout(() => {
      try {
        localStorage.setItem(codeStorageKey(activeProblem.code, language), sourceCode);
      } catch {
        // ignore quota errors
      }
    }, 250);
    return () => window.clearTimeout(id);
  }, [activeProblem, language, sourceCode]);

  const handleSelectLinkedProblem = useCallback(
    (problemCode: string) => {
      setNextProblemSuggestion(null);
      if (problemCode === activeProblemCode) return;
      setActiveProblemCode(problemCode);
      loadProblemDetail(problemCode);
    },
    [activeProblemCode, loadProblemDetail]
  );

  const handleLanguageChange = (nextLang: JudgeLanguage) => {
    if (!activeProblem) return;
    setLanguage(nextLang);
    const saved = localStorage.getItem(codeStorageKey(activeProblem.code, nextLang));
    setSourceCode(saved !== null ? saved : getStarterTemplate(activeProblem, nextLang));
  };

  const handleLoadSkeleton = (skeleton: string) => {
    setSourceCode(skeleton);
    pushToast({ kind: 'info', title: 'Đã nạp khung code gợi ý vào Editor' });
    if (step2Unlocked && activeStep !== 2) {
      setActiveStep(2);
    }
  };

  const handleLoadSolution = (solutionCode: string) => {
    setSourceCode(solutionCode);
    pushToast({ kind: 'info', title: 'Đã nạp lời giải mẫu vào Editor' });
    if (step2Unlocked && activeStep !== 2) {
      setActiveStep(2);
    }
  };

  const saveProgress = useCallback(
    async (
      completed: boolean,
      quizScore?: number,
      silentToast = false,
      quizStateOverride?: LessonQuizState
    ) => {
      if (!detail) return;
      setSavingProgress(true);
      try {
        await api.saveLessonProgress(detail.lesson.slug, {
          completed,
          ...(quizScore !== undefined ? { quiz_score: quizScore } : {}),
          ...(quizStateOverride !== undefined ? { quiz_state: quizStateOverride } : {}),
        });
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                progress: {
                  completed,
                  quiz_score: quizScore ?? prev.progress?.quiz_score ?? null,
                  quiz_state: quizStateOverride ?? prev.progress?.quiz_state ?? null,
                },
              }
            : prev
        );
        setCourse((prev) =>
          prev
            ? {
                ...prev,
                modules: prev.modules.map((m) => ({
                  ...m,
                  lessons: m.lessons.map((l) =>
                    l.slug === detail.lesson.slug
                      ? { ...l, completed, quiz_score: quizScore ?? l.quiz_score }
                      : l
                  ),
                })),
              }
            : prev
        );
        if (!silentToast) {
          pushToast({
            kind: 'success',
            title: completed ? 'Đã hoàn thành bài học!' : 'Đã đặt lại trạng thái hoàn thành',
            description:
              completed && quizScore !== undefined ? `Điểm Trắc nghiệm: ${quizScore}%` : undefined,
          });
        }
      } catch (e) {
        pushToast({
          kind: 'error',
          title: 'Không thể lưu tiến độ',
          description: e instanceof Error ? e.message : undefined,
        });
      } finally {
        setSavingProgress(false);
      }
    },
    [detail, pushToast]
  );

  const quizzes = detail?.checkpoint_quizzes ?? [];
  const linkedProblems = detail?.problems ?? [];
  const isReadingOnly = linkedProblems.length === 0;
  const resolvedLessonType = resolveLessonType(
    detail?.lesson.lesson_type,
    linkedProblems.length
  );
  const isCompletedInDb = !!detail?.progress?.completed;

  const passedQuizCount = quizzes.reduce((acc, _, idx) => acc + (passedQuiz[idx] ? 1 : 0), 0);
  const step1Complete = quizzes.length === 0 || passedQuizCount === quizzes.length;
  const step2Unlocked = step1Complete || isCompletedInDb;
  const acProblemCount = linkedProblems.filter((p) => p.status === 'ac').length;
  // Require ALL linked coding problems to reach AC (especially when > 1 problem)
  const step2Complete =
    linkedProblems.length === 0 || linkedProblems.every((p) => p.status === 'ac');
  const lessonRequirementsMet = (step1Complete && step2Complete) || isCompletedInDb;

  // Reset scroll position to top when switching to a different lesson slug
  useEffect(() => {
    if (!loading && detail) {
      scrollContainerRef.current?.scrollTo({ top: 0 });
    }
  }, [slug, loading, detail?.lesson.slug]);

  useEffect(() => {
    if (!step2Unlocked) {
      setLeftMode('theory');
    }
  }, [step2Unlocked]);

  const computeQuizScore = useCallback(
    (nextWrongMap: Record<number, boolean>, totalQ: number): number => {
      if (totalQ === 0) return 100;
      let firstTryCorrect = 0;
      for (let i = 0; i < totalQ; i++) {
        if (!nextWrongMap[i]) firstTryCorrect++;
      }
      return Math.round((firstTryCorrect / totalQ) * 100);
    },
    []
  );

  const persistQuizSnapshot = useCallback(
    (
      nextState: LessonQuizState,
      completedFlag: boolean,
      quizScore?: number,
      silentToast = true
    ) => {
      if (!detail) return;
      saveLocalQuizState(detail.lesson.slug, nextState);
      void saveProgress(completedFlag, quizScore, silentToast, nextState);
    },
    [detail, saveProgress]
  );

  const toggleOption = (qIdx: number, optIdx: number, isMulti: boolean) => {
    if (checkedQuiz[qIdx]) return;
    const cur = selectedAnswers[qIdx] ?? [];
    const nextPicked = isMulti
      ? cur.includes(optIdx)
        ? cur.filter((x) => x !== optIdx)
        : [...cur, optIdx].sort((a, b) => a - b)
      : [optIdx];
    const nextSelected = { ...selectedAnswers, [qIdx]: nextPicked };
    setSelectedAnswers(nextSelected);

    const snapshot: LessonQuizState = {
      selectedAnswers: nextSelected,
      checkedQuiz,
      passedQuiz,
      wrongAttempted,
    };
    persistQuizSnapshot(snapshot, isCompletedInDb, undefined, true);
  };

  const handleCheckQuestion = async (qIdx: number) => {
    const q = quizzes[qIdx];
    if (!q) return;
    const expected = [...getQuizCorrect(q)].sort((a, b) => a - b);
    const picked = [...(selectedAnswers[qIdx] ?? [])].sort((a, b) => a - b);
    const isRight =
      expected.length > 0 &&
      expected.length === picked.length &&
      expected.every((v, i) => v === picked[i]);

    const nextChecked = { ...checkedQuiz, [qIdx]: true };
    const nextPassed = { ...passedQuiz, [qIdx]: isRight };
    const nextWrong = isRight ? wrongAttempted : { ...wrongAttempted, [qIdx]: true };

    setCheckedQuiz(nextChecked);
    setPassedQuiz(nextPassed);
    if (!isRight) {
      setWrongAttempted(nextWrong);
    }

    const nextPassedCount = quizzes.reduce((acc, _, idx) => acc + (nextPassed[idx] ? 1 : 0), 0);
    const allPassedNow = quizzes.length > 0 && nextPassedCount === quizzes.length;
    const nextCompleted = (allPassedNow && step2Complete) || (isCompletedInDb && allPassedNow);
    const score = allPassedNow ? computeQuizScore(nextWrong, quizzes.length) : undefined;
    const snapshot: LessonQuizState = {
      selectedAnswers,
      checkedQuiz: nextChecked,
      passedQuiz: nextPassed,
      wrongAttempted: nextWrong,
    };
    if (detail) {
      saveLocalQuizState(detail.lesson.slug, snapshot);
    }

    const justCompleted = nextCompleted && !isCompletedInDb;
    await saveProgress(nextCompleted, score, !justCompleted, snapshot);

    if (allPassedNow && linkedProblems.length > 0) {
      pushToast({
        kind: 'success',
        title: 'Đã đạt 100% Trắc nghiệm',
        description: 'Phần 2. Code đã mở khóa — nhấn "Sang 2. Code" khi bạn sẵn sàng.',
      });
    }
  };

  const handleRetryQuestion = (qIdx: number) => {
    const nextChecked = { ...checkedQuiz };
    delete nextChecked[qIdx];
    const nextPassed = { ...passedQuiz };
    delete nextPassed[qIdx];
    const nextSelected = { ...selectedAnswers, [qIdx]: [] };
    setCheckedQuiz(nextChecked);
    setPassedQuiz(nextPassed);
    setSelectedAnswers(nextSelected);

    const snapshot: LessonQuizState = {
      selectedAnswers: nextSelected,
      checkedQuiz: nextChecked,
      passedQuiz: nextPassed,
      wrongAttempted,
    };
    persistQuizSnapshot(snapshot, false, undefined, true);
  };

  const handleResetAllQuizzes = () => {
    const fresh = emptyQuizState();
    setSelectedAnswers(fresh.selectedAnswers);
    setCheckedQuiz(fresh.checkedQuiz);
    setPassedQuiz(fresh.passedQuiz);
    setWrongAttempted(fresh.wrongAttempted);
    persistQuizSnapshot(fresh, false, undefined, true);
    pushToast({
      kind: 'info',
      title: 'Đã đặt lại toàn bộ câu trắc nghiệm',
      description: 'Trạng thái bài học đã chuyển về Chưa hoàn thành.',
    });
  };

  const goToStep2 = () => {
    if (!step2Unlocked) {
      pushToast({
        kind: 'info',
        title: 'Phần 2. Code đang khóa',
        description: 'Hãy hoàn thành đúng tất cả câu hỏi ở 1. Trắc nghiệm để mở khóa 2. Code.',
      });
      return;
    }
    setActiveStep(2);
    setLeftMode('problem');
  };

  const handleRun = useCallback(
    async (useCustom = false) => {
      if (!activeProblem) return;
      setRunning(true);
      setConsoleOpen(true);
      setConsoleTab(useCustom && activeProblem.subject !== 'sql' ? 'custom' : 'samples');
      setActiveCaseIdx(0);
      try {
        const res = await api.runJudge({
          problem_code: activeProblem.code,
          language,
          code: sourceCode,
          ...(useCustom && activeProblem.subject !== 'sql' ? { custom_input: customInput } : {}),
        });
        setRunResult(res);
      } catch (e) {
        pushToast({
          kind: 'error',
          title: 'Lỗi khi chạy thử',
          description: e instanceof Error ? e.message : 'Không thể kết nối trình chấm',
        });
      } finally {
        setRunning(false);
      }
    },
    [activeProblem, language, sourceCode, customInput, pushToast]
  );

  const handleSubmit = useCallback(async () => {
    if (!activeProblem || !detail) return;
    setSubmitting(true);
    setConsoleOpen(true);
    setConsoleTab('verdict');
    setActiveCaseIdx(0);
    try {
      const res = await api.submitJudge({
        problem_code: activeProblem.code,
        language,
        code: sourceCode,
      });
      setSubmitResult(res);

      if (res.verdict === 'AC') {
        const nextProblems = detail.problems.map((p) =>
          p.code === activeProblem.code ? { ...p, status: 'ac' as const } : p
        );
        const allProblemsAc =
          nextProblems.length === 0 || nextProblems.every((p) => p.status === 'ac');
        const curIdx = nextProblems.findIndex((p) => p.code === activeProblem.code);
        const nextPending =
          nextProblems.slice(curIdx + 1).find((p) => p.status !== 'ac') ??
          nextProblems.slice(0, curIdx).find((p) => p.status !== 'ac') ??
          null;

        setActiveProblem((prev) => (prev ? { ...prev, status: 'ac' } : prev));
        setDetail((prev) => (prev ? { ...prev, problems: nextProblems } : prev));

        const memLabel = formatMemoryKb(res.memory_kb);
        const timeLabel = formatRuntimeForLanguage(res.runtime_ms, language);
        const perfSummary = memLabel
          ? `Thời gian: ${timeLabel} · Bộ nhớ: ${memLabel}`
          : `Thời gian chạy: ${timeLabel}`;

        if (nextPending) {
          setNextProblemSuggestion(nextPending.code);
          pushToast({
            kind: 'success',
            title: `Accepted ${activeProblem.code} (${res.passed_count}/${res.total_count} test)`,
            description: `${perfSummary} · Còn bài ${nextPending.code} trong bài học này.`,
          });
        } else {
          setNextProblemSuggestion(null);
          pushToast({
            kind: 'success',
            title: `Accepted (${res.passed_count}/${res.total_count} test)`,
            description: perfSummary,
          });
        }

        if (step1Complete && allProblemsAc && !isCompletedInDb) {
          await saveProgress(true, computeQuizScore(wrongAttempted, quizzes.length), false, {
            selectedAnswers,
            checkedQuiz,
            passedQuiz,
            wrongAttempted,
          });
        }
      } else {
        const memLabel = formatMemoryKb(res.memory_kb);
        const timeLabel = formatRuntimeForLanguage(res.runtime_ms, language);
        setDetail((prev) =>
          prev
            ? {
                ...prev,
                problems: prev.problems.map((p) =>
                  p.code === activeProblem.code && p.status !== 'ac'
                    ? { ...p, status: 'attempted' }
                    : p
                ),
              }
            : prev
        );
        pushToast({
          kind: 'error',
          title: `Kết quả: ${res.verdict} (${res.passed_count}/${res.total_count} test)`,
          description: res.compile_error
            ? 'Có lỗi biên dịch'
            : memLabel
            ? `Thời gian: ${timeLabel} · Bộ nhớ: ${memLabel}`
            : `Thời gian: ${timeLabel} · Kiểm tra chi tiết test sai bên dưới`,
        });
      }
    } catch (e) {
      pushToast({
        kind: 'error',
        title: 'Lỗi khi nộp bài',
        description: e instanceof Error ? e.message : 'Không thể kết nối trình chấm',
      });
    } finally {
      setSubmitting(false);
    }
  }, [
    activeProblem,
    detail,
    language,
    sourceCode,
    pushToast,
    step1Complete,
    isCompletedInDb,
    saveProgress,
    computeQuizScore,
    wrongAttempted,
    quizzes.length,
  ]);

  const handleFinishAndNext = async () => {
    if (!detail || !lessonRequirementsMet) return;
    if (!isCompletedInDb) {
      await saveProgress(true, computeQuizScore(wrongAttempted, quizzes.length), true);
    }
    if (detail.next_slug) {
      navigate(`/lessons/${detail.next_slug}`);
    } else {
      navigate(`/courses/${detail.course_slug}`);
    }
  };

  if (loading) {
    return (
      <div className="p-6 max-w-5xl mx-auto w-full space-y-4">
        <SkeletonCard lines={2} />
        <SkeletonCard lines={8} />
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="p-6 max-w-3xl mx-auto w-full">
        <ErrorBanner message={error ?? 'Không tìm thấy bài học'} onRetry={loadLesson} />
      </div>
    );
  }

  const renderQuizCards = () => (
    <div className="space-y-4">
      {quizzes.map((q, qIdx) => {
        const options = parseOptionsArray(q.options);
        const correctAns = getQuizCorrect(q);
        const isMulti = q.multi_select ?? q.is_multi ?? correctAns.length > 1;
        const picked = selectedAnswers[qIdx] ?? [];
        const isChecked = !!checkedQuiz[qIdx];
        const isRight = !!passedQuiz[qIdx];

        return (
          <div
            key={q.id ?? q.question_code ?? qIdx}
            className={`card-editorial p-4 space-y-3 ${
              isChecked
                ? isRight
                  ? 'border-emerald-300/80 dark:border-emerald-500/35'
                  : 'border-rose-300/80 dark:border-rose-500/35'
                : ''
            }`}
          >
            <div className="flex items-start gap-2.5">
              <span
                className={`tabular-nums-mono text-xs font-semibold px-1.5 py-0.5 rounded shrink-0 mt-0.5 ${
                  isRight
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'bg-recessed-light dark:bg-recessed-dark text-slate-600 dark:text-slate-300'
                }`}
              >
                Q{qIdx + 1}
              </span>
              <div className="flex-1 min-w-0 text-sm font-medium text-slate-900 dark:text-[#F0F6FC] space-y-2">
                <MarkdownView
                  content={q.prompt_md || q.prompt || q.question || ''}
                  className="[&>p]:my-0"
                />
                {q.code_snippet && (
                  <pre className="p-3 rounded-md border border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark font-mono text-xs font-normal overflow-x-auto text-slate-800 dark:text-slate-200">
                    <HighlightedCode code={q.code_snippet} hintLanguage={course?.subject} />
                  </pre>
                )}
                {isMulti && (
                  <span className="text-[11px] font-normal text-accent dark:text-blue-400">
                    (Chọn nhiều đáp án đúng)
                  </span>
                )}
              </div>
            </div>

            <div className="space-y-2 pl-0 sm:pl-7">
              {options.map((opt, oIdx) => {
                const isSelected = picked.includes(oIdx);
                const isCorrectOpt = correctAns.includes(oIdx);
                let optStyle =
                  'border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark hover:border-slate-300 dark:hover:border-slate-500';
                if (isChecked) {
                  if (isRight && isCorrectOpt) {
                    optStyle =
                      'border-emerald-400 dark:border-emerald-500/60 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-900 dark:text-emerald-200';
                  } else if (!isRight && isSelected) {
                    optStyle =
                      'border-rose-400 dark:border-rose-500/60 bg-rose-50/70 dark:bg-rose-500/10 text-rose-900 dark:text-rose-200';
                  }
                } else if (isSelected) {
                  optStyle =
                    'border-accent dark:border-blue-500 bg-accent/5 dark:bg-blue-500/10';
                }

                return (
                  <button
                    key={oIdx}
                    type="button"
                    disabled={isChecked}
                    onClick={() => toggleOption(qIdx, oIdx, isMulti)}
                    className={`w-full text-left px-3.5 py-2.5 rounded-md border text-sm flex items-start gap-2.5 transition-colors ${optStyle}`}
                  >
                    <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 mt-0.5 shrink-0">
                      {String.fromCharCode(65 + oIdx)}.
                    </span>
                    <MarkdownView
                      content={opt}
                      className="flex-1 min-w-0 [&>p]:my-0 [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 text-sm text-inherit leading-relaxed"
                    />
                    {isChecked && isRight && isCorrectOpt && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    )}
                    {isChecked && !isRight && isSelected && (
                      <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    )}
                  </button>
                );
              })}

              <div className="pt-1">
                {!isChecked ? (
                  <button
                    type="button"
                    disabled={picked.length === 0}
                    onClick={() => handleCheckQuestion(qIdx)}
                    className="btn-primary text-xs py-1.5"
                  >
                    Kiểm tra đáp án
                  </button>
                ) : (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p
                        className={`text-xs font-semibold flex items-center gap-1.5 ${
                          isRight
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }`}
                      >
                        {isRight ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Chính xác!
                          </>
                        ) : (
                          <>
                            <XCircle className="w-3.5 h-3.5" />
                            Chưa chính xác — hãy xem lại lý thuyết và thử chọn lại.
                          </>
                        )}
                      </p>

                      {!isRight && (
                        <button
                          type="button"
                          onClick={() => handleRetryQuestion(qIdx)}
                          className="btn-secondary text-xs py-1 px-2.5"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Làm lại câu này
                        </button>
                      )}
                    </div>

                    {(q.explanation || q.explanation_md) && (
                      <div className="p-3 rounded-md bg-recessed-light dark:bg-recessed-dark border border-slate-200/80 dark:border-[#30363D] text-xs text-slate-700 dark:text-slate-300">
                        <MarkdownView
                          content={q.explanation_md || q.explanation || ''}
                          className="text-xs [&>p]:my-0"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  const lockedCtaLabel = isReadingOnly
    ? 'Hoàn thành kiểm tra nhanh'
    : quizzes.length === 0
    ? 'Đạt AC bài thực hành'
    : 'Mở khi 1 & 2 hoàn thành';

  return (
    <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
      {/* Slide-Over Curriculum Drawer (Overlay — never squeezes 2-pane split) */}
      {tocOpen && course && (
        <div
          className="fixed inset-0 z-50 flex bg-slate-950/40 backdrop-blur-[1px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setTocOpen(false);
          }}
        >
          <aside className="w-80 max-w-[85vw] h-full bg-surface-light dark:bg-surface-dark border-r border-slate-200 dark:border-[#30363D] flex flex-col shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-200/80 dark:border-[#30363D] flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <p className="section-label">Mục lục khóa học</p>
                <Link
                  to={`/courses/${course.slug}`}
                  onClick={() => setTocOpen(false)}
                  className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC] hover:text-accent dark:hover:text-blue-400 truncate block mt-0.5"
                >
                  {course.title}
                </Link>
              </div>
              <button
                type="button"
                onClick={() => setTocOpen(false)}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-recessed-light dark:hover:bg-recessed-dark shrink-0"
                aria-label="Đóng mục lục"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1.5">
              {(course.modules ?? []).map((mod, mIdx) => {
                const isCol = !!collapsedModules[mIdx];
                return (
                  <div key={mod.id ?? mIdx}>
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedModules((prev) => ({ ...prev, [mIdx]: !prev[mIdx] }))
                      }
                      className="w-full flex items-center gap-1.5 px-2 py-1.5 rounded text-left text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-recessed-light dark:hover:bg-recessed-dark"
                    >
                      {isCol ? (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span className="truncate">{mod.title}</span>
                    </button>
                    {!isCol && (
                      <div className="mt-0.5 ml-3 pl-2 border-l border-slate-200/80 dark:border-[#30363D] space-y-1">
                        {(mod.lessons ?? []).map((les) => {
                          const active = les.slug === detail.lesson.slug;
                          return (
                            <Link
                              key={les.slug}
                              to={`/lessons/${les.slug}`}
                              onClick={() => setTocOpen(false)}
                              className={`block px-2 py-1.5 rounded text-xs transition-colors ${
                                active
                                  ? 'bg-accent/10 dark:bg-blue-500/15 text-accent dark:text-blue-400 font-medium'
                                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.04]'
                              }`}
                            >
                              <div className="flex items-start gap-2">
                                {les.completed ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                                ) : (
                                  <Circle className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 shrink-0 mt-0.5" />
                                )}
                                <span className="line-clamp-2 leading-snug">{les.title}</span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 pl-5 mt-1">
                                <LessonTypeBadge
                                  lessonType={les.lesson_type}
                                  problemCount={les.problem_count}
                                  size="xs"
                                />
                                {(les.quiz_count ?? 0) > 0 && (
                                  <span className="text-[10.5px] font-mono tabular-nums-mono px-1.5 py-0.5 rounded border border-indigo-200/80 dark:border-indigo-500/25 bg-indigo-50/70 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">
                                    {les.quiz_count} quiz
                                  </span>
                                )}
                                {(les.problem_count ?? 0) > 0 && (
                                  <span className="text-[10.5px] font-mono tabular-nums-mono px-1.5 py-0.5 rounded border border-slate-200/80 dark:border-[#30363D] bg-recessed-light dark:bg-recessed-dark text-slate-600 dark:text-slate-300">
                                    {les.problem_count} bài
                                  </span>
                                )}
                                {les.estimated_minutes && (
                                  <span className="text-[10.5px] tabular-nums-mono text-slate-400">
                                    {les.estimated_minutes}p
                                  </span>
                                )}
                              </div>
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {/* Top Compact Bar */}
      <div className="px-3 py-1.5 min-h-[48px] border-b border-slate-200/80 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark flex flex-wrap items-center justify-between gap-2 shrink-0">
        {/* Left: [Home] + [Mục lục] + Breadcrumb */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Link
            to="/"
            className="btn-ghost p-1.5 text-xs shrink-0"
            title="Về Menu chính"
            aria-label="Về Menu chính"
          >
            <Home className="w-4 h-4" aria-hidden="true" />
          </Link>

          <button
            type="button"
            onClick={() => setTocOpen(true)}
            disabled={!course}
            className="btn-secondary text-xs py-1 px-2.5 shrink-0"
            title="Mở mục lục khóa học"
          >
            <ListTree className="w-3.5 h-3.5 text-accent dark:text-blue-400" />
            <span>Mục lục</span>
          </button>

          <nav
            aria-label="Breadcrumb bài học"
            className="hidden sm:flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 min-w-0"
          >
            <Link
              to={`/courses/${detail.course_slug}`}
              className="hover:text-accent dark:hover:text-blue-400 truncate max-w-[160px]"
            >
              {course?.title || detail.course_title || detail.course_slug}
            </Link>
            <span className="shrink-0">/</span>
            <span className="hidden xl:inline truncate max-w-[160px]">{detail.module_title}</span>
            <span className="hidden xl:inline shrink-0">/</span>
            <span className="font-semibold text-slate-900 dark:text-[#F0F6FC] truncate">
              {detail.lesson.title}
            </span>
          </nav>
        </div>

        {/* Center: Pure Reading Status Pills OR 2-Step Progress Pill Stepper */}
        <div className="flex items-center gap-1.5 shrink-0">
          {isReadingOnly ? (
            <>
              <LessonTypeBadge lessonType="reading" problemCount={0} size="sm" />
              {quizzes.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    readingQuizRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                    step1Complete || isCompletedInDb
                      ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                      : 'border-slate-200 dark:border-[#30363D] text-slate-600 dark:text-slate-300 hover:border-accent hover:text-accent dark:hover:text-blue-400'
                  }`}
                >
                  {step1Complete || isCompletedInDb ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Kiểm tra nhanh</span>
                  <span className="tabular-nums-mono text-[10.5px] px-1.5 py-0.5 rounded bg-surface-light/80 dark:bg-canvas-dark/80 border border-slate-200/70 dark:border-[#30363D]">
                    {step1Complete ? `${quizzes.length}/${quizzes.length}` : `${passedQuizCount}/${quizzes.length}`}
                  </span>
                </button>
              )}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setActiveStep(1)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                  activeStep === 1
                    ? 'border-accent bg-accent/10 dark:bg-blue-500/15 text-accent dark:text-blue-400'
                    : step1Complete
                    ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'border-slate-200 dark:border-[#30363D] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {step1Complete ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>1. Trắc nghiệm</span>
                {quizzes.length > 0 && (
                  <span className="tabular-nums-mono text-[10.5px] px-1.5 py-0.5 rounded bg-surface-light/80 dark:bg-canvas-dark/80 border border-slate-200/70 dark:border-[#30363D]">
                    {step1Complete ? `${quizzes.length}/${quizzes.length}` : `${passedQuizCount}/${quizzes.length}`} đúng
                  </span>
                )}
              </button>

              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />

              <button
                type="button"
                onClick={goToStep2}
                title={
                  step2Unlocked
                    ? 'Chuyển sang 2. Code'
                    : 'Hoàn thành 1. Trắc nghiệm để mở khóa 2. Code'
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                  !step2Unlocked
                    ? 'border-slate-200 dark:border-[#30363D] bg-recessed-light/60 dark:bg-recessed-dark/60 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                    : activeStep === 2
                    ? 'border-accent bg-accent/10 dark:bg-blue-500/15 text-accent dark:text-blue-400'
                    : step2Complete
                    ? 'border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'border-slate-200 dark:border-[#30363D] text-slate-700 dark:text-slate-300 hover:border-accent'
                }`}
              >
                {!step2Unlocked ? (
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                ) : step2Complete ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <Code2 className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>2. Code</span>
                {linkedProblems.length > 1 ? (
                  <span
                    className={`tabular-nums-mono text-[10.5px] font-semibold px-1.5 py-0.5 rounded ${
                      step2Complete
                        ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                        : 'bg-recessed-light dark:bg-canvas-dark text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-[#30363D]'
                    }`}
                  >
                    {acProblemCount}/{linkedProblems.length} AC
                  </span>
                ) : (
                  linkedProblems.length === 1 &&
                  step2Complete && (
                    <span className="tabular-nums-mono text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
                      AC
                    </span>
                  )
                )}
              </button>
            </>
          )}
        </div>

        {/* Right: DB status badge + Prev + Next/Completion button */}
        <div className="flex items-center gap-1.5 shrink-0">
          {isCompletedInDb && (
            <button
              type="button"
              disabled={savingProgress}
              onClick={() => saveProgress(false)}
              title="Bài học đã lưu hoàn thành — nhấp để bỏ đánh dấu và ôn lại"
              className="hidden md:inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:opacity-80"
            >
              <CheckCircle2 className="w-3 h-3" />
              <span>Đã lưu</span>
            </button>
          )}

          {detail.prev_slug && (
            <Link
              to={`/lessons/${detail.prev_slug}`}
              className="btn-ghost text-xs py-1 px-2"
              title="Bài trước"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </Link>
          )}

          <button
            type="button"
            disabled={!lessonRequirementsMet || savingProgress}
            onClick={handleFinishAndNext}
            title={
              lessonRequirementsMet
                ? detail.next_slug
                  ? 'Hoàn thành & chuyển sang bài tiếp theo'
                  : 'Hoàn thành khóa học'
                : lockedCtaLabel
            }
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              lessonRequirementsMet
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-hairline'
                : 'bg-recessed-light dark:bg-recessed-dark border border-slate-200 dark:border-[#30363D] text-slate-400 dark:text-slate-500 cursor-not-allowed'
            }`}
          >
            {!lessonRequirementsMet && <Lock className="w-3.5 h-3.5 shrink-0" />}
            <span>
              {lessonRequirementsMet
                ? detail.next_slug
                  ? 'Hoàn thành & Sang bài tiếp theo'
                  : 'Hoàn thành khóa học'
                : lockedCtaLabel}
            </span>
            {lessonRequirementsMet && <ArrowRight className="w-3.5 h-3.5 shrink-0" />}
          </button>

          <span role="separator" aria-orientation="vertical" className="h-4 w-px bg-slate-200 dark:bg-[#30363D] mx-0.5 hidden sm:inline-block" />

          <button
            type="button"
            onClick={openCommandPalette}
            className="btn-ghost p-1.5 shrink-0"
            title="Tìm nhanh (Ctrl+K)"
            aria-label="Tìm nhanh"
          >
            <Search className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            className="btn-ghost p-1.5 shrink-0"
            title={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
            aria-label="Chuyển giao diện sáng tối"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" aria-hidden="true" /> : <Moon className="w-4 h-4" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* Main Content: Centered Pure Reading Mode OR 2-Pane Split Workspace */}
      {isReadingOnly ? (
        <div
          ref={scrollContainerRef}
          className="flex-1 min-h-0 overflow-y-auto bg-canvas-light dark:bg-canvas-dark select-text"
        >
          <article className="max-w-3xl mx-auto px-5 py-7 space-y-8">
            <header className="pb-5 border-b border-slate-200/80 dark:border-[#30363D]">
              <div className="flex flex-wrap items-center gap-2">
                <p className="section-label">{detail.module_title}</p>
                <LessonTypeBadge lessonType="reading" problemCount={0} size="xs" />
              </div>
              <h1 className="text-2xl sm:text-[26px] font-bold text-slate-900 dark:text-[#F0F6FC] mt-2 leading-tight">
                {detail.lesson.title}
              </h1>
              <div className="flex flex-wrap items-center gap-3 mt-2.5 text-xs text-slate-500 dark:text-slate-400">
                {detail.lesson.estimated_minutes && (
                  <span className="inline-flex items-center gap-1 tabular-nums-mono">
                    <Clock className="w-3.5 h-3.5" />
                    Khoảng {detail.lesson.estimated_minutes} phút đọc
                  </span>
                )}
                {detail.progress?.quiz_score != null && (
                  <span className="tabular-nums-mono text-emerald-600 dark:text-emerald-400 font-medium">
                    Điểm kiểm tra nhanh: {detail.progress.quiz_score}%
                  </span>
                )}
              </div>
            </header>

            <MarkdownView content={detail.lesson.content_md} />

            {quizzes.length > 0 && (
              <section
                ref={readingQuizRef}
                id="checkpoint-quizzes"
                className="pt-6 border-t border-slate-200/80 dark:border-[#30363D] space-y-4"
              >
                <div className="card-editorial p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="section-label">Kiểm tra nhanh</p>
                    <h2 className="text-base font-bold text-slate-900 dark:text-[#F0F6FC] mt-0.5">
                      Củng cố kiến thức ({quizzes.length} câu)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Trả lời đúng {quizzes.length} câu ngắn bên dưới để hoàn thành bài đọc (có thể thử lại ngay nếu chọn nhầm).
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {(Object.keys(selectedAnswers).length > 0 || Object.keys(checkedQuiz).length > 0) && (
                      <button
                        type="button"
                        onClick={handleResetAllQuizzes}
                        className="btn-ghost text-xs py-1 px-2 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                        title="Xóa đáp án đã lưu và làm lại trắc nghiệm"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Làm lại
                      </button>
                    )}
                    <div className="text-right shrink-0">
                      <div className="flex items-center justify-end gap-1.5">
                        <span
                          className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded border ${
                            step1Complete
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {step1Complete ? 'Đã hoàn thành' : 'Chưa hoàn thành'}
                        </span>
                        <span className="tabular-nums-mono text-sm font-bold text-slate-900 dark:text-[#F0F6FC]">
                          {passedQuizCount} / {quizzes.length} đúng
                        </span>
                      </div>
                      <div className="w-32 h-1.5 rounded-full bg-slate-200 dark:bg-[#21262D] overflow-hidden mt-1.5 ml-auto">
                        <div
                          className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
                          style={{ width: `${(passedQuizCount / quizzes.length) * 100}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {renderQuizCards()}
              </section>
            )}

            {/* Completion CTA Footer */}
            <footer className="pt-4 pb-6 border-t border-slate-200/80 dark:border-[#30363D] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                {detail.prev_slug ? (
                  <Link
                    to={`/lessons/${detail.prev_slug}`}
                    className="btn-secondary text-xs py-2 px-3"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Bài trước</span>
                  </Link>
                ) : (
                  <Link
                    to={`/courses/${detail.course_slug}`}
                    className="btn-secondary text-xs py-2 px-3"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Tổng quan khóa học</span>
                  </Link>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:justify-end">
                {!lessonRequirementsMet && quizzes.length > 0 && (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Còn {quizzes.length - passedQuizCount} câu kiểm tra nhanh cần hoàn thành
                  </span>
                )}
                <button
                  type="button"
                  disabled={!lessonRequirementsMet || savingProgress}
                  onClick={handleFinishAndNext}
                  className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-sm font-semibold transition-colors ${
                    lessonRequirementsMet
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-hairline'
                      : 'bg-recessed-light dark:bg-recessed-dark border border-slate-200 dark:border-[#30363D] text-slate-400 dark:text-slate-500 cursor-not-allowed'
                  }`}
                >
                  {!lessonRequirementsMet && <Lock className="w-4 h-4 shrink-0" />}
                  <span>
                    {detail.next_slug
                      ? 'Hoàn thành & Sang bài tiếp theo'
                      : 'Hoàn thành khóa học'}
                  </span>
                  {lessonRequirementsMet && <ArrowRight className="w-4 h-4 shrink-0" />}
                </button>
              </div>
            </footer>
          </article>
        </div>
      ) : (
        <HorizontalSplitPane
          storageKey="stcode:split:lesson-h"
          defaultLeftPct={46}
          minLeftPct={30}
          maxLeftPct={66}
          left={
            <>
              {/* Left Switch Bar */}
              <div className="h-10 px-3 border-b border-slate-200/80 dark:border-[#30363D] bg-recessed-light/60 dark:bg-recessed-dark/60 flex items-center justify-between gap-2 shrink-0">
                <div className="inline-flex items-center p-0.5 rounded-md bg-surface-light dark:bg-canvas-dark border border-slate-200 dark:border-[#30363D]">
                  <button
                    type="button"
                    onClick={() => setLeftMode('theory')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                      leftMode === 'theory'
                        ? 'bg-accent text-white shadow-hairline'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Lý thuyết &amp; Ví dụ</span>
                  </button>

                  <button
                    type="button"
                    disabled={!step2Unlocked}
                    onClick={() => {
                      if (step2Unlocked) setLeftMode('problem');
                    }}
                    title={
                      step2Unlocked
                        ? 'Xem Đề bài & Gợi ý thực hành'
                        : 'Hoàn thành 1. Trắc nghiệm để mở khóa Đề bài & Gợi ý'
                    }
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                      !step2Unlocked
                        ? 'text-slate-400 dark:text-slate-500 opacity-55 cursor-not-allowed'
                        : leftMode === 'problem'
                        ? 'bg-accent text-white shadow-hairline'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {!step2Unlocked ? (
                      <Lock className="w-3 h-3 shrink-0" />
                    ) : (
                      <Code2 className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>Đề bài &amp; Gợi ý</span>
                    {activeProblemCode && (
                      <span
                        className={`tabular-nums-mono text-[10.5px] px-1.5 py-0.2 rounded ${
                          !step2Unlocked
                            ? 'bg-recessed-light/80 dark:bg-recessed-dark/80 text-slate-400 dark:text-slate-500'
                            : leftMode === 'problem'
                            ? 'bg-white/20 text-white'
                            : 'bg-recessed-light dark:bg-recessed-dark text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {activeProblemCode}
                      </span>
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                  {leftMode === 'theory' && detail.lesson.estimated_minutes ? (
                    <span className="inline-flex items-center gap-1 tabular-nums-mono">
                      <Clock className="w-3 h-3" />
                      {detail.lesson.estimated_minutes} phút
                    </span>
                  ) : null}
                  {leftMode === 'problem' && activeProblem ? (
                    <StatusIcon status={activeProblem.status} />
                  ) : null}
                </div>
              </div>

              {/* Left Scrollable Body */}
              <div
                ref={scrollContainerRef}
                className="flex-1 min-h-0 overflow-y-auto p-5 select-text"
              >
                {leftMode === 'theory' ? (
                  <div className="space-y-5">
                    <header className="pb-4 border-b border-slate-200/80 dark:border-[#30363D]">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="section-label">{detail.module_title}</p>
                        <LessonTypeBadge
                          lessonType={resolvedLessonType}
                          problemCount={linkedProblems.length}
                          size="xs"
                        />
                      </div>
                      <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-[#F0F6FC] mt-1.5">
                        {detail.lesson.title}
                      </h1>
                      <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-slate-500 dark:text-slate-400">
                        {detail.lesson.estimated_minutes && (
                          <span className="inline-flex items-center gap-1 tabular-nums-mono">
                            <Clock className="w-3.5 h-3.5" />
                            Khoảng {detail.lesson.estimated_minutes} phút đọc
                          </span>
                        )}
                        {detail.progress?.quiz_score != null && (
                          <span className="tabular-nums-mono text-emerald-600 dark:text-emerald-400 font-medium">
                            Điểm trắc nghiệm: {detail.progress.quiz_score}%
                          </span>
                        )}
                      </div>
                    </header>

                    <MarkdownView content={detail.lesson.content_md} />

                    {step2Unlocked && (
                      <div className="p-4 rounded-lg border border-slate-200/80 dark:border-[#30363D] bg-recessed-light/60 dark:bg-recessed-dark/60 flex flex-wrap items-center justify-between gap-3">
                        <div className="text-xs text-slate-600 dark:text-slate-300">
                          <span className="font-semibold text-slate-900 dark:text-[#F0F6FC]">
                            Bài thực hành áp dụng:
                          </span>{' '}
                          {linkedProblems.map((p) => p.code).join(', ')}
                        </div>
                        <button
                          type="button"
                          onClick={goToStep2}
                          className="btn-secondary text-xs py-1 px-2.5"
                        >
                          <Code2 className="w-3.5 h-3.5" />
                          Xem Đề bài &amp; Gợi ý
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Linked problem switcher pills */}
                    <div className="space-y-2 pb-3 border-b border-slate-200/80 dark:border-[#30363D]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="section-label">
                          Bài tập thực hành ({acProblemCount}/{linkedProblems.length} AC)
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                            {linkedProblems.length > 1
                              ? `Bắt buộc hoàn thành cả ${linkedProblems.length} bài`
                              : 'Đạt AC để hoàn thành phần 2. Code'}
                          </span>
                          {linkedProblems.length > 1 && (() => {
                            const curIdx = linkedProblems.findIndex((p) => p.code === activeProblemCode);
                            const nextItem =
                              linkedProblems[(curIdx + 1) % linkedProblems.length];
                            if (!nextItem || nextItem.code === activeProblemCode) return null;
                            return (
                              <button
                                type="button"
                                onClick={() => handleSelectLinkedProblem(nextItem.code)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-accent/40 text-accent dark:text-blue-400 bg-accent/5 dark:bg-blue-500/10 hover:bg-accent/15 transition-colors"
                                title={`Chuyển sang bài ${nextItem.code}`}
                              >
                                <span>Chuyển sang bài tiếp theo</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            );
                          })()}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {linkedProblems.map((p) => {
                          const selected = p.code === activeProblemCode;
                          return (
                            <button
                              key={p.code}
                              type="button"
                              onClick={() => handleSelectLinkedProblem(p.code)}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs transition-colors ${
                                selected
                                  ? 'border-accent bg-accent/10 dark:bg-blue-500/15 text-slate-900 dark:text-white font-medium'
                                  : 'border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-500'
                              }`}
                            >
                              <StatusIcon status={p.status ?? 'todo'} />
                              <span className="tabular-nums-mono font-semibold text-accent dark:text-blue-400">
                                {p.code}
                              </span>
                              <span className="max-w-[150px] truncate">{p.title}</span>
                              {p.difficulty && <DifficultyBadge difficulty={p.difficulty} />}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {problemLoading ? (
                      <SkeletonCard lines={6} />
                    ) : problemError || !activeProblem ? (
                      <ErrorBanner
                        message={problemError ?? 'Không thể tải đề bài'}
                        onRetry={() => loadProblemDetail(activeProblemCode)}
                      />
                    ) : (
                      <ProblemStatementView
                        problem={activeProblem}
                        activeLanguage={language}
                        showHints
                        showSolution
                        onLoadSkeleton={handleLoadSkeleton}
                        onLoadSolution={handleLoadSolution}
                        showPracticeLink
                      />
                    )}
                  </div>
                )}
              </div>
            </>
          }
          right={
            activeStep === 1 ? (
              /* RIGHT PANE — STEP 1: INTERACTIVE CHECKPOINT QUIZZES (IMMEDIATELY ACCESSIBLE) */
              <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
                {/* Step 1 Header Card */}
                <div className="card-editorial p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="section-label">1 / 2 · Kiểm tra nhanh</p>
                    <h2 className="text-base font-bold text-slate-900 dark:text-[#F0F6FC] mt-0.5">
                      Trắc nghiệm củng cố ({quizzes.length} câu)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {quizzes.length === 0
                        ? 'Bài học này không có câu hỏi trắc nghiệm — bạn có thể chuyển sang phần Code ngay.'
                        : 'Đọc lý thuyết bên trái và trả lời đúng các câu hỏi để mở khóa 2. Code (có thể làm lại ngay nếu chọn nhầm).'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    {(Object.keys(selectedAnswers).length > 0 || Object.keys(checkedQuiz).length > 0) && (
                      <button
                        type="button"
                        onClick={handleResetAllQuizzes}
                        className="btn-ghost text-xs py-1 px-2 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 shrink-0"
                        title="Xóa đáp án đã lưu và làm lại trắc nghiệm"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Làm lại
                      </button>
                    )}
                    {isCompletedInDb && quizzes.length > 0 && !step1Complete && (
                      <button
                        type="button"
                        onClick={goToStep2}
                        className="btn-secondary text-xs py-1.5 px-2.5 shrink-0"
                      >
                        <span>Sang 2. Code</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {quizzes.length > 0 && (
                      <div className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <span
                            className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded border ${
                              step1Complete
                                ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {step1Complete ? 'Đã hoàn thành' : 'Chưa hoàn thành'}
                          </span>
                          <span className="tabular-nums-mono text-sm font-bold text-slate-900 dark:text-[#F0F6FC]">
                            {passedQuizCount} / {quizzes.length} đúng
                          </span>
                        </div>
                        <div className="w-32 h-1.5 rounded-full bg-slate-200 dark:bg-[#21262D] overflow-hidden mt-1.5 ml-auto">
                          <div
                            className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300"
                            style={{
                              width: `${(passedQuizCount / quizzes.length) * 100}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {quizzes.length === 0 ? (
                  <div className="card-editorial p-6 text-center space-y-3">
                    <CheckCircle2 className="w-7 h-7 text-emerald-600 dark:text-emerald-400 mx-auto" />
                    <p className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC]">
                      Bài học này không có câu hỏi trắc nghiệm
                    </p>
                    <button type="button" onClick={goToStep2} className="btn-primary text-xs">
                      Sang 2. Code →
                    </button>
                  </div>
                ) : (
                  renderQuizCards()
                )}

                {/* Step 1 Pass Banner (Manual button — no auto-advance) */}
                {step1Complete && quizzes.length > 0 && (
                  <div className="p-4 rounded-lg border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5">
                      <Sparkles className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <div>
                        <p className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
                          Tuyệt vời! Bạn đã hoàn thành 1. Trắc nghiệm ({quizzes.length}/{quizzes.length} câu đúng)
                        </p>
                        <p className="text-xs text-emerald-800/80 dark:text-emerald-300/80 mt-0.5">
                          Đáp án đã được lưu tự động và phần 2. Code đã mở khóa. Nhấn nút bên phải khi bạn sẵn sàng chuyển sang code.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={goToStep2}
                      className="btn-primary text-xs shrink-0"
                    >
                      <span>Sang 2. Code</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* RIGHT PANE — STEP 2: INTERACTIVE MONACO CODE WORKSPACE */
              <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
                {nextProblemSuggestion && (
                  <div className="px-4 py-2 border-b border-emerald-300/70 dark:border-emerald-500/35 bg-emerald-50/85 dark:bg-emerald-500/15 flex flex-wrap items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-200">
                      <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>
                        Đã AC <strong>{activeProblem?.code}</strong> ({acProblemCount}/{linkedProblems.length} bài)! Còn bài tiếp theo: <strong>{nextProblemSuggestion}</strong>.
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setNextProblemSuggestion(null)}
                        className="btn-ghost text-xs py-1 px-2"
                      >
                        Đóng
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectLinkedProblem(nextProblemSuggestion)}
                        className="btn-primary text-xs py-1 px-2.5"
                      >
                        <span>Chuyển sang {nextProblemSuggestion}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
                {problemLoading ? (
                  <div className="p-6">
                    <SkeletonCard lines={6} />
                  </div>
                ) : problemError || !activeProblem ? (
                  <div className="p-6">
                    <ErrorBanner
                      message={problemError ?? 'Không thể tải trình soạn thảo cho bài tập'}
                      onRetry={() => loadProblemDetail(activeProblemCode)}
                    />
                  </div>
                ) : (
                  <CodeRunnerPanel
                    problem={activeProblem}
                    language={language}
                    onLanguageChange={handleLanguageChange}
                    sourceCode={sourceCode}
                    onSourceCodeChange={setSourceCode}
                    onResetTemplate={() => {
                      setSourceCode(getStarterTemplate(activeProblem, language));
                      pushToast({ kind: 'info', title: 'Đã xóa nội dung trình soạn thảo' });
                    }}
                    consoleOpen={consoleOpen}
                    onConsoleOpenChange={setConsoleOpen}
                    consoleTab={consoleTab}
                    onConsoleTabChange={setConsoleTab}
                    customInput={customInput}
                    onCustomInputChange={setCustomInput}
                    running={running}
                    submitting={submitting}
                    runResult={runResult}
                    submitResult={submitResult}
                    activeCaseIdx={activeCaseIdx}
                    setActiveCaseIdx={setActiveCaseIdx}
                    onRun={handleRun}
                    onSubmit={handleSubmit}
                    splitStorageKey="stcode:split:lesson-v"
                    showRunSubmitButtons
                  />
                )}
              </div>
            )
          }
        />
      )}
    </div>
  );
}
