import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Grid,
  History,
  Home,
  Info,
  Layers,
  Lightbulb,
  Minus,
  Moon,
  Play,
  Plus,
  RotateCcw,
  Search,
  Send,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X,
  XCircle,
} from 'lucide-react';
import { api, parseNumberArray, parseOptionsArray } from '../api/client';
import { useToast } from '../contexts/ToastContext';
import { useLayoutControls } from '../components/Layout';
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
import {
  createQuizShortcutController,
  type QuizShortcutAction,
} from '../lib/quizShortcuts';

type QuizSessionMode = 'study' | 'mistakes' | 'bookmarks' | 'exam';

const STUDY_PAGE_SIZE = 200;
const LAST_IDX_PREFIX = 'stcode:quiz:lastIdx:';
const EXAM_CUSTOM_PREFIX = 'stcode:quiz:examCustom:';
const MAX_EXAM_QUESTIONS = 200;

function examCustomKey(subject: string): string {
  return `${EXAM_CUSTOM_PREFIX}${subject.toLowerCase()}`;
}

function loadSavedExamCustom(subject: string): {
  chapterCounts: Record<string, number>;
  shuffleQuestions: boolean;
} {
  try {
    const raw = window.localStorage.getItem(examCustomKey(subject));
    if (!raw) return { chapterCounts: {}, shuffleQuestions: true };
    const parsed = JSON.parse(raw) as {
      chapterCounts?: Record<string, unknown>;
      shuffleQuestions?: unknown;
    };
    const chapterCounts: Record<string, number> = {};
    if (parsed.chapterCounts && typeof parsed.chapterCounts === 'object') {
      for (const [k, v] of Object.entries(parsed.chapterCounts)) {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) {
          chapterCounts[k] = Math.floor(n);
        }
      }
    }
    return {
      chapterCounts,
      shuffleQuestions:
        typeof parsed.shuffleQuestions === 'boolean' ? parsed.shuffleQuestions : true,
    };
  } catch {
    return { chapterCounts: {}, shuffleQuestions: true };
  }
}

function saveExamCustom(
  subject: string,
  chapterCounts: Record<string, number>,
  shuffleQuestions: boolean
): void {
  if (!subject) return;
  try {
    window.localStorage.setItem(
      examCustomKey(subject),
      JSON.stringify({ chapterCounts, shuffleQuestions })
    );
  } catch {
    // ignore storage errors
  }
}

function lastIdxKey(subject: string, chapter: string): string {
  return `${LAST_IDX_PREFIX}${subject.toLowerCase()}:${chapter}`;
}

function clearSubjectLastIdxKeys(subject: string, chapter?: string): void {
  try {
    if (chapter && chapter !== 'all') {
      window.localStorage.removeItem(lastIdxKey(subject, chapter));
      return;
    }
    const prefix = `${LAST_IDX_PREFIX}${subject.toLowerCase()}:`;
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(prefix)) toRemove.push(k);
    }
    for (const k of toRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // ignore storage access errors
  }
}

function formatCountdown(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function isQuestionMulti(q: { multi_select?: boolean; is_multi?: boolean }): boolean {
  return Boolean(q.multi_select ?? q.is_multi);
}

function optionLetter(idx: number): string {
  return String.fromCharCode(65 + idx);
}

function normalizeMistakeQuestion(m: QuizMistakeItem): QuizQuestion {
  if (m.question) {
    return {
      ...m.question,
      options: parseOptionsArray(m.question.options),
      wrong_count: m.wrong_count ?? m.question.wrong_count,
      bookmarked: m.bookmarked ?? m.question.bookmarked,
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
    bookmarked: m.bookmarked,
  };
}

/**
 * Splits an explicit "Mẹo" / "Lưu ý" / "Ghi nhớ" section out of explanation_md
 * ONLY when both a main explanation and a tip section genuinely exist in the text.
 */
function splitExplanationAndTip(raw?: string | null): { main: string; tip: string | null } {
  const text = (raw ?? '').trim();
  if (!text) return { main: '', tip: null };

  const match = text.match(
    /(?:^|\n)(?:\s*(?:#{1,4}\s*)?(?:[*_]{1,2})?(?:⚡\s*|💡\s*)?(?:Mẹo(?:\s+làm\s+nhanh|\s+giải\s+nhanh|\s+nhớ)?|Lưu\s+ý|Ghi\s+nhớ|Tip)(?:[*_]{1,2})?\s*[:\-–—]?[^\n]*)/i
  );
  if (!match || match.index === undefined) {
    return { main: text, tip: null };
  }

  const mainPart = text.slice(0, match.index).trim();
  const tipPart = text.slice(match.index).trim();
  if (!mainPart || !tipPart) {
    return { main: text, tip: null };
  }
  return { main: mainPart, tip: tipPart };
}

function QuizCodeSnippet({ code, subject }: { code: string; subject: string }) {
  return (
    <pre className="p-4 rounded-lg border border-slate-200 dark:border-[#222B40] bg-slate-50 dark:bg-[#0D1321] font-mono text-[13px] leading-relaxed overflow-x-auto text-slate-800 dark:text-slate-200">
      <HighlightedCode code={code} hintLanguage={subject} />
    </pre>
  );
}

export function QuizPage() {
  const { pushToast } = useToast();
  const { openCommandPalette, paletteOpen, theme, toggleTheme } = useLayoutControls();
  const [searchParams, setSearchParams] = useSearchParams();

  // URL-derived navigation state
  const urlSubject = searchParams.get('subject')?.trim().toLowerCase() || '';
  const inSession = searchParams.get('session') === '1';
  const rawMode = searchParams.get('mode') || 'study';
  const sessionMode: QuizSessionMode =
    rawMode === 'mistakes' || rawMode === 'bookmarks' || rawMode === 'exam' ? rawMode : 'study';
  const urlChapter = searchParams.get('chapter') || 'all';

  // Stage 1: Subjects list
  const [subjects, setSubjects] = useState<QuizSubjectInfo[]>([]);
  const [subjectsLoading, setSubjectsLoading] = useState(true);
  const [subjectsError, setSubjectsError] = useState<string | null>(null);

  // Stage 2: Selected subject meta & history
  const [meta, setMeta] = useState<QuizMetaResponse | null>(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [attempts, setAttempts] = useState<QuizAttemptSummary[]>([]);
  const [attemptsLoading, setAttemptsLoading] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showExamConfig, setShowExamConfig] = useState(false);

  // Inline 2-step reset confirmation key: 'subject' | 'session' | `chapter:${name}` | null
  const [confirmResetKey, setConfirmResetKey] = useState<string | null>(null);
  const [resettingKey, setResettingKey] = useState<string | null>(null);

  // Stage 3: Study / Mistakes / Bookmarks session state
  const [sessionQuestions, setSessionQuestions] = useState<QuizQuestion[]>([]);
  const [sessionTotal, setSessionTotal] = useState(0);
  const [sessionIdx, setSessionIdx] = useState(0);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionLoadingMore, setSessionLoadingMore] = useState(false);
  const [sessionPicks, setSessionPicks] = useState<Record<number, number[]>>({});
  const [sessionChecks, setSessionChecks] = useState<Record<number, QuizCheckSingleResponse>>({});
  const [sessionChecking, setSessionChecking] = useState(false);
  const [bookmarksMap, setBookmarksMap] = useState<Record<number, boolean>>({});
  const [bookmarkBusyId, setBookmarkBusyId] = useState<number | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const mapPopoverRef = useRef<HTMLDivElement>(null);
  const [chapterMenuOpen, setChapterMenuOpen] = useState(false);
  const chapterMenuRef = useRef<HTMLDivElement>(null);

  // Stage 3: Exam state
  const [examCount, setExamCount] = useState(20);
  const [examMinutes, setExamMinutes] = useState(30);
  const [examChapters, setExamChapters] = useState<string[]>([]);
  const [examAdvanced, setExamAdvanced] = useState(false);
  const [examChapterCounts, setExamChapterCounts] = useState<Record<string, number>>({});
  const [examShuffleQuestions, setExamShuffleQuestions] = useState(true);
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

  const loadSubjects = useCallback(async (initial = false) => {
    if (initial) {
      setSubjectsLoading(true);
      setSubjectsError(null);
    }
    try {
      const list = await api.getQuizSubjects();
      setSubjects(list);
    } catch (e) {
      if (initial) {
        setSubjectsError(
          e instanceof Error ? e.message : 'Không thể tải danh sách môn trắc nghiệm'
        );
      }
    } finally {
      if (initial) setSubjectsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSubjects(true);
  }, [loadSubjects]);

  // Deep-link compatibility:
  // 1) /quiz?tab=mistakes (from Dashboard) -> jump straight into mistakes focus session
  // 2) /quiz?subject=<subj>&chapter=<ch> (from CommandPalette) -> jump into chapter focus session
  useEffect(() => {
    if (subjectsLoading || subjects.length === 0) return;

    const legacyTab = searchParams.get('tab');
    if (legacyTab === 'mistakes' && !inSession) {
      const targetSubject =
        urlSubject ||
        subjects.find((s) => s.mistake_count > 0)?.subject ||
        subjects[0]?.subject ||
        '';
      if (targetSubject) {
        const next = new URLSearchParams();
        next.set('subject', targetSubject);
        next.set('session', '1');
        next.set('mode', 'mistakes');
        setSearchParams(next, { replace: true });
      }
      return;
    }

    if (urlSubject && urlChapter !== 'all' && !inSession) {
      const next = new URLSearchParams();
      next.set('subject', urlSubject);
      next.set('session', '1');
      next.set('mode', 'study');
      next.set('chapter', urlChapter);
      setSearchParams(next, { replace: true });
    }
  }, [subjectsLoading, subjects, searchParams, urlSubject, urlChapter, inSession, setSearchParams]);

  const loadMeta = useCallback(async (subject: string) => {
    if (!subject) return;
    setMetaLoading(true);
    setMetaError(null);
    try {
      const m = await api.getQuizMeta(subject);
      setMeta(m);
    } catch (e) {
      setMetaError(e instanceof Error ? e.message : 'Không thể tải thông tin học phần');
    } finally {
      setMetaLoading(false);
    }
  }, []);

  const loadAttempts = useCallback(async (subject: string) => {
    if (!subject) return;
    setAttemptsLoading(true);
    try {
      const data = await api.getQuizAttempts(subject);
      setAttempts(data);
    } catch {
      setAttempts([]);
    } finally {
      setAttemptsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!urlSubject) {
      setMeta(null);
      setAttempts([]);
      setExamAdvanced(false);
      setExamChapterCounts({});
      setExamShuffleQuestions(true);
      return;
    }
    const saved = loadSavedExamCustom(urlSubject);
    setExamAdvanced(false);
    setExamChapterCounts(saved.chapterCounts);
    setExamShuffleQuestions(saved.shuffleQuestions);
    loadMeta(urlSubject);
    loadAttempts(urlSubject);
  }, [urlSubject, loadMeta, loadAttempts]);

  // Reset UI toggles when subject or stage changes
  useEffect(() => {
    setConfirmResetKey(null);
    setMapOpen(false);
    setChapterMenuOpen(false);
  }, [urlSubject, inSession, sessionMode, urlChapter]);

  // Close Question Map and Chapter Selector popovers on outside click
  useEffect(() => {
    if (!mapOpen && !chapterMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (mapOpen && mapPopoverRef.current && !mapPopoverRef.current.contains(target)) {
        setMapOpen(false);
      }
      if (chapterMenuOpen && chapterMenuRef.current && !chapterMenuRef.current.contains(target)) {
        setChapterMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [mapOpen, chapterMenuOpen]);

  // Load Focus Session questions for study / mistakes / bookmarks
  useEffect(() => {
    if (!inSession || !urlSubject || sessionMode === 'exam') return;
    let cancelled = false;

    (async () => {
      setSessionLoading(true);
      setSessionQuestions([]);
      setSessionTotal(0);
      setSessionPicks({});
      setSessionChecks({});
      setSessionIdx(0);

      try {
        if (sessionMode === 'mistakes') {
          const rawList = await api.getQuizMistakes(urlSubject);
          if (cancelled) return;
          const normalized = rawList.map(normalizeMistakeQuestion);
          const bm: Record<number, boolean> = {};
          for (const q of normalized) {
            bm[q.id] = Boolean(q.bookmarked);
          }
          setSessionQuestions(normalized);
          setSessionTotal(normalized.length);
          setBookmarksMap(bm);
          setSessionIdx(0);
          return;
        }

        const res = await api.getQuizQuestions({
          subject: urlSubject,
          chapter: sessionMode === 'study' ? urlChapter : 'all',
          bookmarked_only: sessionMode === 'bookmarks' ? true : undefined,
          limit: STUDY_PAGE_SIZE,
          offset: 0,
        });
        if (cancelled) return;

        const items = (res.items ?? []).map((q) => ({
          ...q,
          options: parseOptionsArray(q.options),
        }));

        const initPicks: Record<number, number[]> = {};
        const initChecks: Record<number, QuizCheckSingleResponse> = {};
        const initBookmarks: Record<number, boolean> = {};

        for (const q of items) {
          initBookmarks[q.id] = Boolean(q.bookmarked);
          if (q.study_selected && q.study_selected.length > 0 && q.correct_answers) {
            initPicks[q.id] = q.study_selected;
            initChecks[q.id] = {
              is_correct: Boolean(q.study_is_correct),
              correct_answers: q.correct_answers,
              explanation_md: q.explanation_md ?? '',
            };
          }
        }

        let startIdx = 0;
        if (sessionMode === 'study' && items.length > 0) {
          let savedIdx: number | null = null;
          try {
            const raw = window.localStorage.getItem(lastIdxKey(urlSubject, urlChapter));
            if (raw !== null) {
              const parsed = Number.parseInt(raw, 10);
              if (!Number.isNaN(parsed) && parsed >= 0 && parsed < items.length) {
                savedIdx = parsed;
              }
            }
          } catch {
            // ignore storage errors
          }

          if (savedIdx !== null) {
            startIdx = savedIdx;
          } else {
            const firstUnanswered = items.findIndex((q) => !initChecks[q.id]);
            startIdx = firstUnanswered >= 0 ? firstUnanswered : 0;
          }
        }

        setSessionQuestions(items);
        setSessionTotal(res.total ?? items.length);
        setSessionPicks(initPicks);
        setSessionChecks(initChecks);
        setBookmarksMap(initBookmarks);
        setSessionIdx(startIdx);
      } catch (e) {
        if (!cancelled) {
          pushToast({
            kind: 'error',
            title: 'Không thể tải danh sách câu hỏi',
            description: e instanceof Error ? e.message : undefined,
          });
        }
      } finally {
        if (!cancelled) setSessionLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [inSession, urlSubject, sessionMode, urlChapter, pushToast]);

  // Persist current question index in study mode
  useEffect(() => {
    if (!inSession || sessionMode !== 'study' || !urlSubject || sessionQuestions.length === 0) {
      return;
    }
    try {
      window.localStorage.setItem(lastIdxKey(urlSubject, urlChapter), String(sessionIdx));
    } catch {
      // ignore storage errors
    }
  }, [inSession, sessionMode, urlSubject, urlChapter, sessionIdx, sessionQuestions.length]);

  const loadMoreSessionQuestions = useCallback(async (): Promise<QuizQuestion[]> => {
    if (
      !urlSubject ||
      sessionMode === 'mistakes' ||
      sessionMode === 'exam' ||
      sessionLoadingMore ||
      sessionQuestions.length >= sessionTotal
    ) {
      return [];
    }
    setSessionLoadingMore(true);
    try {
      const res = await api.getQuizQuestions({
        subject: urlSubject,
        chapter: sessionMode === 'study' ? urlChapter : 'all',
        bookmarked_only: sessionMode === 'bookmarks' ? true : undefined,
        limit: STUDY_PAGE_SIZE,
        offset: sessionQuestions.length,
      });
      const more = (res.items ?? []).map((q) => ({
        ...q,
        options: parseOptionsArray(q.options),
      }));
      setSessionQuestions((prev) => [...prev, ...more]);
      setSessionTotal(res.total ?? sessionTotal);
      setBookmarksMap((prev) => {
        const next = { ...prev };
        for (const q of more) next[q.id] = Boolean(q.bookmarked);
        return next;
      });
      setSessionPicks((prev) => {
        const next = { ...prev };
        for (const q of more) {
          if (q.study_selected && q.study_selected.length > 0 && q.correct_answers && !next[q.id]) {
            next[q.id] = q.study_selected;
          }
        }
        return next;
      });
      setSessionChecks((prev) => {
        const next = { ...prev };
        for (const q of more) {
          if (q.study_selected && q.study_selected.length > 0 && q.correct_answers && !next[q.id]) {
            next[q.id] = {
              is_correct: Boolean(q.study_is_correct),
              correct_answers: q.correct_answers,
              explanation_md: q.explanation_md ?? '',
            };
          }
        }
        return next;
      });
      return more;
    } catch {
      // ignore transient pagination error
      return [];
    } finally {
      setSessionLoadingMore(false);
    }
  }, [urlSubject, sessionMode, urlChapter, sessionLoadingMore, sessionQuestions.length, sessionTotal]);

  // Exam countdown timer
  const handleSubmitExam = useCallback(
    async (auto = false) => {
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
        if (urlSubject) {
          loadMeta(urlSubject);
          loadAttempts(urlSubject);
        }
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
    },
    [
      activeExam,
      examSubmitting,
      examMinutes,
      remainingSec,
      examAnswers,
      urlSubject,
      loadMeta,
      loadAttempts,
      loadSubjects,
      pushToast,
    ]
  );

  useEffect(() => {
    if (!inSession || sessionMode !== 'exam' || !activeExam || examResult) return;
    if (remainingSec <= 0) {
      handleSubmitExam(true);
      return;
    }
    const id = window.setInterval(() => {
      setRemainingSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [inSession, sessionMode, activeExam, examResult, remainingSec <= 0, handleSubmitExam]);

  // Navigation helpers
  const goStage1 = useCallback(() => {
    setActiveExam(null);
    setExamResult(null);
    setShowExamConfig(false);
    setShowHistory(false);
    setSearchParams(new URLSearchParams());
  }, [setSearchParams]);

  const goStage2 = useCallback(
    (subject: string, opts?: { openExam?: boolean }) => {
      setExamChapters([]);
      setShowExamConfig(Boolean(opts?.openExam));
      if (!opts?.openExam) {
        setActiveExam(null);
        setExamResult(null);
      }
      const next = new URLSearchParams();
      next.set('subject', subject);
      setSearchParams(next);
    },
    [setSearchParams]
  );

  const enterFocusSession = useCallback(
    (subject: string, mode: QuizSessionMode, chapter = 'all') => {
      const next = new URLSearchParams();
      next.set('subject', subject);
      next.set('session', '1');
      next.set('mode', mode);
      if (mode === 'study' && chapter && chapter !== 'all') {
        next.set('chapter', chapter);
      }
      setSearchParams(next);
    },
    [setSearchParams]
  );

  const scrollToBottomOnMobile = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (!window.matchMedia('(max-width: 1023px)').matches) return;
    const behavior: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 'instant'
      : 'smooth';
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const targetTop = Math.max(
          document.documentElement.scrollHeight,
          document.body.scrollHeight
        );
        window.scrollTo({ top: targetTop, behavior });
      });
    });
  }, []);

  // Actions: Check answer, Retry question, Bookmark, Master mistake, Reset progress, Start Exam
  const submitSingleAnswer = useCallback(
    async (question: QuizQuestion, selected: number[]) => {
      if (selected.length === 0 || sessionChecking) return;
      setSessionChecking(true);
      try {
        const res = await api.checkQuizSingle({
          question_id: question.id,
          selected,
        });
        setSessionChecks((prev) => ({ ...prev, [question.id]: res }));
        scrollToBottomOnMobile();
        if (urlSubject) loadMeta(urlSubject);
        loadSubjects(false);
      } catch (e) {
        pushToast({
          kind: 'error',
          title: 'Lỗi kiểm tra đáp án',
          description: e instanceof Error ? e.message : undefined,
        });
      } finally {
        setSessionChecking(false);
      }
    },
    [sessionChecking, scrollToBottomOnMobile, urlSubject, loadMeta, loadSubjects, pushToast]
  );

  const handleOptionSelect = useCallback(
    (question: QuizQuestion, oIdx: number) => {
      if (sessionMode === 'exam') {
        if (examResult) return;
        const multi = isQuestionMulti(question);
        setExamAnswers((prev) => {
          const cur = prev[question.id] ?? [];
          const next = multi
            ? cur.includes(oIdx)
              ? cur.filter((x) => x !== oIdx)
              : [...cur, oIdx]
            : [oIdx];
          return { ...prev, [question.id]: next };
        });
        if (!multi) {
          scrollToBottomOnMobile();
        }
        return;
      }

      if (sessionChecks[question.id] || sessionChecking) return;

      const multi = isQuestionMulti(question);
      if (!multi) {
        const picked = [oIdx];
        setSessionPicks((prev) => ({ ...prev, [question.id]: picked }));
        submitSingleAnswer(question, picked);
      } else {
        setSessionPicks((prev) => {
          const cur = prev[question.id] ?? [];
          const next = cur.includes(oIdx) ? cur.filter((x) => x !== oIdx) : [...cur, oIdx];
          return { ...prev, [question.id]: next };
        });
      }
    },
    [sessionMode, examResult, sessionChecks, sessionChecking, submitSingleAnswer, scrollToBottomOnMobile]
  );

  const handleRetrySingleQuestion = useCallback((questionId: number) => {
    setSessionChecks((prev) => {
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
    setSessionPicks((prev) => {
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
  }, []);

  const handleToggleBookmark = useCallback(
    async (questionId: number) => {
      if (sessionMode === 'exam') {
        setExamFlags((prev) => ({ ...prev, [questionId]: !prev[questionId] }));
        return;
      }
      if (bookmarkBusyId === questionId) return;
      setBookmarkBusyId(questionId);
      const prevVal = Boolean(bookmarksMap[questionId]);
      setBookmarksMap((prev) => ({ ...prev, [questionId]: !prevVal }));
      try {
        const res = await api.toggleQuizBookmark(questionId);
        setBookmarksMap((prev) => ({ ...prev, [questionId]: res.bookmarked }));
        if (urlSubject) loadMeta(urlSubject);
      } catch (e) {
        setBookmarksMap((prev) => ({ ...prev, [questionId]: prevVal }));
        pushToast({
          kind: 'error',
          title: 'Không thể cập nhật đánh dấu',
          description: e instanceof Error ? e.message : undefined,
        });
      } finally {
        setBookmarkBusyId(null);
      }
    },
    [sessionMode, bookmarkBusyId, bookmarksMap, urlSubject, loadMeta, pushToast]
  );

  const handleMasterMistake = useCallback(
    async (questionId: number) => {
      try {
        await api.masterQuizMistake(questionId);
        setSessionQuestions((prev) => {
          const filtered = prev.filter((q) => q.id !== questionId);
          setSessionIdx((curIdx) => Math.min(curIdx, Math.max(0, filtered.length - 1)));
          setSessionTotal(filtered.length);
          return filtered;
        });
        if (urlSubject) loadMeta(urlSubject);
        loadSubjects(false);
        pushToast({ kind: 'success', title: 'Đã đánh dấu thuộc câu này' });
      } catch (e) {
        pushToast({
          kind: 'error',
          title: 'Lỗi cập nhật sổ tay',
          description: e instanceof Error ? e.message : undefined,
        });
      }
    },
    [urlSubject, loadMeta, loadSubjects, pushToast]
  );

  const handleResetProgress = useCallback(
    async (targetKey: string, subject: string, chapter?: string) => {
      setResettingKey(targetKey);
      try {
        const res = await api.resetQuizProgress({
          subject,
          ...(chapter && chapter !== 'all' ? { chapter } : {}),
        });
        clearSubjectLastIdxKeys(subject, chapter);
        setConfirmResetKey(null);

        if (inSession && sessionMode === 'study') {
          setSessionChecks({});
          setSessionPicks({});
          setSessionIdx(0);
        }

        await loadMeta(subject);
        pushToast({
          kind: 'success',
          title: chapter && chapter !== 'all' ? `Đã làm mới phần "${chapter}"` : 'Đã làm mới tiến độ toàn môn',
          description:
            res.deleted_count > 0
              ? `Đã xóa lịch sử ${res.deleted_count} câu đã làm.`
              : 'Sẵn sàng làm lại từ câu 1.',
        });
      } catch (e) {
        pushToast({
          kind: 'error',
          title: 'Không thể làm mới tiến độ',
          description: e instanceof Error ? e.message : undefined,
        });
      } finally {
        setResettingKey(null);
      }
    },
    [inSession, sessionMode, loadMeta, pushToast]
  );

  const examCustomAllocations = useMemo(() => {
    if (!meta) return [] as Array<{ chapter: string; count: number }>;
    return meta.chapters
      .map((ch) => ({
        chapter: ch.name,
        count: Math.max(0, Math.min(ch.count, Math.floor(examChapterCounts[ch.name] ?? 0))),
      }))
      .filter((item) => item.count > 0);
  }, [meta, examChapterCounts]);

  const examCustomTotal = useMemo(
    () => examCustomAllocations.reduce((sum, item) => sum + item.count, 0),
    [examCustomAllocations]
  );

  const updateChapterExamCount = useCallback(
    (chapterName: string, maxChapterCount: number, rawNext: number) => {
      const clampedChapter = Math.max(
        0,
        Math.min(maxChapterCount, Number.isFinite(rawNext) ? Math.floor(rawNext) : 0)
      );
      setExamChapterCounts((prev) => {
        const currentVal = prev[chapterName] ?? 0;
        const otherTotal = (meta?.chapters ?? []).reduce((sum, ch) => {
          if (ch.name === chapterName) return sum;
          return sum + Math.max(0, Math.min(ch.count, Math.floor(prev[ch.name] ?? 0)));
        }, 0);
        const remainingGlobal = Math.max(0, MAX_EXAM_QUESTIONS - otherTotal);
        const finalVal = Math.min(clampedChapter, remainingGlobal);
        if (finalVal === currentVal) return prev;
        const next = { ...prev };
        if (finalVal <= 0) {
          delete next[chapterName];
        } else {
          next[chapterName] = finalVal;
        }
        saveExamCustom(urlSubject, next, examShuffleQuestions);
        return next;
      });
    },
    [meta, urlSubject, examShuffleQuestions]
  );

  const distributeExamCountsEvenly = useCallback(() => {
    if (!meta || meta.chapters.length === 0) return;
    const target = Math.min(
      examCount,
      MAX_EXAM_QUESTIONS,
      meta.chapters.reduce((sum, ch) => sum + ch.count, 0)
    );
    const next: Record<string, number> = {};
    let remaining = target;
    let progress = true;
    while (remaining > 0 && progress) {
      progress = false;
      for (const ch of meta.chapters) {
        if (remaining <= 0) break;
        const cur = next[ch.name] ?? 0;
        if (cur < ch.count) {
          next[ch.name] = cur + 1;
          remaining -= 1;
          progress = true;
        }
      }
    }
    setExamChapterCounts(next);
    saveExamCustom(urlSubject, next, examShuffleQuestions);
  }, [meta, examCount, urlSubject, examShuffleQuestions]);

  const handleStartExam = useCallback(async () => {
    if (!urlSubject) return;
    if (examAdvanced) {
      if (examCustomTotal <= 0) {
        pushToast({
          kind: 'info',
          title: 'Chưa chọn số câu hỏi',
          description: 'Hãy nhập số câu (> 0) cho ít nhất 1 phần kiến thức.',
        });
        return;
      }
      if (examCustomTotal > MAX_EXAM_QUESTIONS) {
        pushToast({
          kind: 'error',
          title: `Tổng số câu vượt quá giới hạn ${MAX_EXAM_QUESTIONS}`,
        });
        return;
      }
    }
    setExamStarting(true);
    setExamResult(null);
    try {
      const res = await api.createRandomExam(
        examAdvanced
          ? {
              subject: urlSubject,
              chapter_counts: examCustomAllocations,
              shuffle_questions: examShuffleQuestions,
              count: examCustomTotal,
              duration_sec: examMinutes * 60,
              mistakes_only: examMistakesOnly,
            }
          : {
              subject: urlSubject,
              ...(examChapters.length > 0 ? { chapters: examChapters } : {}),
              count: examCount,
              duration_sec: examMinutes * 60,
              mistakes_only: examMistakesOnly,
            }
      );
      if (!res.questions || res.questions.length === 0) {
        pushToast({
          kind: 'info',
          title: 'Không có đủ câu hỏi phù hợp',
          description: 'Thử bỏ lọc "Chỉ lấy câu hay sai" hoặc chọn thêm phần.',
        });
        return;
      }
      if (examAdvanced && res.questions.length < examCustomTotal) {
        pushToast({
          kind: 'info',
          title: `Đã tạo đề gồm ${res.questions.length}/${examCustomTotal} câu`,
          description: 'Một số phần không đủ câu hỏi khớp bộ lọc hiện tại.',
        });
      }
      setActiveExam({
        ...res,
        questions: res.questions.map((q) => ({ ...q, options: parseOptionsArray(q.options) })),
      });
      setExamQIdx(0);
      setExamAnswers({});
      setExamFlags({});
      setRemainingSec(res.duration_sec || examMinutes * 60);
      setShowExamConfig(false);
      enterFocusSession(urlSubject, 'exam');
    } catch (e) {
      pushToast({
        kind: 'error',
        title: 'Không thể tạo đề thi',
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setExamStarting(false);
    }
  }, [
    urlSubject,
    examAdvanced,
    examCustomAllocations,
    examCustomTotal,
    examShuffleQuestions,
    examChapters,
    examCount,
    examMinutes,
    examMistakesOnly,
    pushToast,
    enterFocusSession,
  ]);

  const scrollToTopOnMobile = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (!window.matchMedia('(max-width: 1023px)').matches) return;
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  const goToSessionIndex = useCallback(
    async (nextIdx: number) => {
      if (sessionMode === 'exam') {
        if (!activeExam) return;
        const clamped = Math.max(0, Math.min(activeExam.questions.length - 1, nextIdx));
        setExamQIdx(clamped);
        scrollToTopOnMobile();
        return;
      }
      if (nextIdx < 0) return;
      if (nextIdx >= sessionQuestions.length && sessionQuestions.length < sessionTotal) {
        await loadMoreSessionQuestions();
      }
      setSessionIdx(nextIdx);
      scrollToTopOnMobile();
    },
    [sessionMode, activeExam, sessionQuestions.length, sessionTotal, loadMoreSessionQuestions, scrollToTopOnMobile]
  );

  const goToNextUnanswered = useCallback(async () => {
    const list = sessionMode === 'exam' ? activeExam?.questions ?? [] : sessionQuestions;
    const isAnswered = (q: QuizQuestion) =>
      sessionMode === 'exam' ? (examAnswers[q.id]?.length ?? 0) > 0 : Boolean(sessionChecks[q.id]);

    const idxNow = sessionMode === 'exam' ? examQIdx : sessionIdx;
    for (let i = idxNow + 1; i < list.length; i++) {
      if (!isAnswered(list[i])) {
        goToSessionIndex(i);
        return;
      }
    }
    if (sessionMode !== 'exam' && sessionQuestions.length < sessionTotal) {
      const prevLen = sessionQuestions.length;
      const more = await loadMoreSessionQuestions();
      const nextUnansweredRel = more.findIndex(
        (q) =>
          !sessionChecks[q.id] &&
          !(q.study_selected && q.study_selected.length > 0 && q.correct_answers)
      );
      if (nextUnansweredRel >= 0) {
        setSessionIdx(prevLen + nextUnansweredRel);
        scrollToTopOnMobile();
        return;
      }
    }
    for (let i = 0; i < idxNow; i++) {
      if (!isAnswered(list[i])) {
        goToSessionIndex(i);
        return;
      }
    }
    if (list.length > 0) {
      pushToast({
        kind: 'info',
        title: 'Đã hoàn thành tất cả câu hỏi trong phiên này',
      });
    }
  }, [
    sessionMode,
    activeExam,
    sessionQuestions,
    sessionTotal,
    examAnswers,
    sessionChecks,
    examQIdx,
    sessionIdx,
    goToSessionIndex,
    loadMoreSessionQuestions,
    scrollToTopOnMobile,
    pushToast,
  ]);

  // Active question references for Stage 3
  const currentQuestionsList =
    sessionMode === 'exam' ? activeExam?.questions ?? [] : sessionQuestions;
  const currentIdx = sessionMode === 'exam' ? examQIdx : sessionIdx;
  const currentTotal =
    sessionMode === 'exam' ? activeExam?.questions.length ?? 0 : sessionTotal;
  const currentQ = currentQuestionsList[currentIdx] ?? null;
  const currentCheck =
    sessionMode !== 'exam' && currentQ ? sessionChecks[currentQ.id] ?? null : null;
  const currentPicked = currentQ
    ? sessionMode === 'exam'
      ? examAnswers[currentQ.id] ?? []
      : sessionPicks[currentQ.id] ?? []
    : [];
  const isCurrentBookmarked = currentQ
    ? sessionMode === 'exam'
      ? Boolean(examFlags[currentQ.id])
      : Boolean(bookmarksMap[currentQ.id])
    : false;

  // Stage 3 Keyboard shortcuts (IME-safe for both Telex & VNI)
  const shortcutHandlerRef = useRef<
    (action: QuizShortcutAction, meta: { isInteractiveTarget: boolean; repeat: boolean }) => void
  >(() => {});
  shortcutHandlerRef.current = (action, { isInteractiveTarget }) => {
    if (action.type === 'escape') {
      if (chapterMenuOpen) {
        setChapterMenuOpen(false);
      } else if (mapOpen) {
        setMapOpen(false);
      } else if (confirmResetKey) {
        setConfirmResetKey(null);
      }
      return;
    }

    if (chapterMenuOpen) return;

    if (action.type === 'map') {
      setChapterMenuOpen(false);
      setMapOpen((prev) => !prev);
      return;
    }

    if (action.type === 'unanswered') {
      void goToNextUnanswered();
      return;
    }

    if (!currentQ) return;

    if (action.type === 'flag') {
      handleToggleBookmark(currentQ.id);
      return;
    }

    if (action.type === 'retry') {
      if (sessionMode !== 'exam' && (currentCheck || currentPicked.length > 0)) {
        handleRetrySingleQuestion(currentQ.id);
      }
      return;
    }

    if (action.type === 'prev') {
      if (currentIdx > 0) {
        goToSessionIndex(currentIdx - 1);
      }
      return;
    }

    if (action.type === 'next') {
      if (currentIdx + 1 < currentTotal) {
        goToSessionIndex(currentIdx + 1);
      }
      return;
    }

    if (action.type === 'opt') {
      if (action.index >= 0 && action.index < currentQ.options.length) {
        handleOptionSelect(currentQ, action.index);
      }
      return;
    }

    if (action.type === 'submitOrNext' && !isInteractiveTarget && sessionMode !== 'exam') {
      if (!currentCheck && isQuestionMulti(currentQ) && currentPicked.length > 0 && action.key === 'Enter') {
        submitSingleAnswer(currentQ, currentPicked);
      } else if (currentCheck && currentIdx + 1 < currentTotal) {
        goToSessionIndex(currentIdx + 1);
      }
    }
  };

  useEffect(() => {
    if (!inSession || paletteOpen) return;
    if (sessionMode === 'exam' && examResult) return;

    const controller = createQuizShortcutController({
      onAction: (action, meta) => shortcutHandlerRef.current(action, meta),
      isEnabled: () => true,
    });

    const onKeyDown = (e: KeyboardEvent) => controller.handleKeyDown(e);
    const onKeyUp = (e: KeyboardEvent) => controller.handleKeyUp(e);
    const onReset = () => controller.reset();
    const onVisibility = () => {
      if (document.hidden) controller.reset();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onReset);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      controller.reset();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onReset);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [inSession, paletteOpen, sessionMode, examResult]);

  const activeSubjectInfo = useMemo(
    () => subjects.find((s) => s.subject.toLowerCase() === urlSubject) ?? null,
    [subjects, urlSubject]
  );
  const subjectDisplayName =
    activeSubjectInfo?.label || (urlSubject ? urlSubject.toUpperCase() : 'Trắc nghiệm');

  // =========================================================================
  // STAGE 3: DISTRACTION-FREE FOCUS QUIZ SESSION (?subject=...&session=1)
  // =========================================================================
  if (urlSubject && inSession) {
    const isAnsweredSplit = sessionMode !== 'exam' && Boolean(currentCheck);
    const containerWidthClass = isAnsweredSplit ? 'max-w-6xl' : 'max-w-3xl';
    const activeChapterLabel =
      currentQ?.chapter ||
      (sessionMode === 'study' && urlChapter !== 'all' ? urlChapter : subjectDisplayName);
    const totalSubjectQuestions = meta?.total ?? activeSubjectInfo?.question_count ?? 0;
    const isMultiChapterView = sessionMode !== 'study' || urlChapter === 'all';
    const handleSelectChapterScope = (targetChapter: string) => {
      setChapterMenuOpen(false);
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      if (sessionMode === 'study' && urlChapter === targetChapter) return;
      enterFocusSession(urlSubject, 'study', targetChapter);
    };

    const splitExp = currentCheck ? splitExplanationAndTip(currentCheck.explanation_md) : null;
    const correctLetters = currentCheck
      ? currentCheck.correct_answers.map(optionLetter).join(', ')
      : '';

    const examAnsweredCount = activeExam
      ? activeExam.questions.filter((q) => (examAnswers[q.id]?.length ?? 0) > 0).length
      : 0;

    return (
      <div className="flex-1 flex flex-col bg-[#F6F8FA] dark:bg-[#090D16] text-slate-900 dark:text-[#F0F6FC]">
        {/* Minimal Focus Mode Top Toolbar */}
        <div
          role="toolbar"
          aria-label="Thanh điều khiển phiên trắc nghiệm"
          className="sticky top-0 z-30 h-12 shrink-0 px-2.5 sm:px-5 border-b border-slate-200/80 dark:border-[#1E2638] bg-white/95 dark:bg-[#0D121F]/95 backdrop-blur flex items-center justify-between gap-1.5 md:grid md:grid-cols-[1fr_auto_1fr] md:gap-2"
        >
          {/* Left: Back to Subject Menu + Home + Live Chapter Selector */}
          <div role="group" aria-label="Điều hướng thoát phiên và chọn chương" className="flex items-center gap-1 sm:gap-1.5 min-w-0">
            <button
              type="button"
              onClick={() => goStage2(urlSubject)}
              aria-label="Menu phần"
              title="Quay lại menu phần"
              className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden lg:inline">Menu phần</span>
            </button>
            <Link
              to="/"
              aria-label="Về Menu chính"
              title="Về Menu chính"
              className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors shrink-0"
            >
              <Home className="w-4 h-4" aria-hidden="true" />
            </Link>
            <div
              role="separator"
              aria-orientation="vertical"
              className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-[#1E2638] mx-0.5 shrink-0"
            />

            {sessionMode === 'exam' ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 shrink-0">
                  Thi thử
                </span>
                <span
                  title={examResult ? `Kết quả thi thử · ${subjectDisplayName}` : activeChapterLabel}
                  className="text-xs font-medium text-slate-600 dark:text-slate-300 truncate"
                >
                  {examResult ? subjectDisplayName : activeChapterLabel}
                </span>
              </div>
            ) : (
              <div ref={chapterMenuRef} className="relative min-w-0 max-w-full">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={chapterMenuOpen}
                  aria-label={`Chọn chương hoặc tất cả (${activeChapterLabel})`}
                  title={`${activeChapterLabel} — Bấm để chọn chương hoặc Tất cả`}
                  onClick={() => {
                    setChapterMenuOpen((prev) => !prev);
                    setMapOpen(false);
                  }}
                  className={`inline-flex items-center gap-1.5 max-w-full min-w-0 px-2 py-1 rounded-md text-xs font-medium border transition-colors ${
                    chapterMenuOpen
                      ? 'bg-blue-500/10 border-blue-500/40 text-blue-700 dark:text-blue-300'
                      : 'bg-transparent border-transparent hover:bg-slate-100 dark:hover:bg-white/[0.06] hover:border-slate-200/80 dark:hover:border-[#242E44] text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {sessionMode === 'mistakes' ? (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-500/12 text-rose-600 dark:text-rose-400 shrink-0">
                      Câu sai
                    </span>
                  ) : sessionMode === 'bookmarks' ? (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/12 text-amber-700 dark:text-amber-300 shrink-0">
                      Đánh dấu
                    </span>
                  ) : urlChapter === 'all' ? (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-500/12 text-blue-600 dark:text-blue-400 shrink-0">
                      Tất cả
                    </span>
                  ) : null}
                  <span className="truncate">{activeChapterLabel}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${
                      chapterMenuOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {chapterMenuOpen && (
                  <div
                    role="listbox"
                    aria-label="Chọn chương hoặc tất cả"
                    className="fixed left-3 right-3 top-14 sm:absolute sm:left-0 sm:right-auto sm:top-full sm:mt-1.5 sm:w-[390px] max-h-[68vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-[#242E44] bg-white dark:bg-[#111726] shadow-xl p-1.5 z-50"
                  >
                    <div className="px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                      Chọn chương · {subjectDisplayName}
                    </div>

                    <button
                      type="button"
                      role="option"
                      aria-selected={sessionMode === 'study' && urlChapter === 'all'}
                      onClick={() => handleSelectChapterScope('all')}
                      className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs transition-colors ${
                        sessionMode === 'study' && urlChapter === 'all'
                          ? 'bg-blue-500/12 text-blue-700 dark:text-blue-300 font-semibold'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <Layers className="w-3.5 h-3.5 shrink-0 opacity-80" aria-hidden="true" />
                        <span className="truncate">Tất cả các chương</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 shrink-0 font-mono text-[11px] tabular-nums opacity-80">
                        <span>
                          {meta?.answered_count ?? 0}/{totalSubjectQuestions}
                        </span>
                        {sessionMode === 'study' && urlChapter === 'all' && (
                          <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                        )}
                      </span>
                    </button>

                    <div className="my-1.5 border-t border-slate-100 dark:border-[#1E2638]" />

                    {!meta ? (
                      <div className="px-2.5 py-3 text-xs text-slate-400">
                        Đang tải danh sách chương...
                      </div>
                    ) : meta.chapters.length === 0 ? (
                      <div className="px-2.5 py-3 text-xs text-slate-400">
                        Chưa có chương nào.
                      </div>
                    ) : (
                      <div className="space-y-0.5">
                        {meta.chapters.map((ch) => {
                          const isSelected = sessionMode === 'study' && urlChapter === ch.name;
                          const isCurrentViewing = !isSelected && currentQ?.chapter === ch.name;
                          const chAns = ch.answered_count ?? 0;
                          const isChDone = ch.count > 0 && chAns >= ch.count;

                          return (
                            <button
                              key={ch.name}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onClick={() => handleSelectChapterScope(ch.name)}
                              className={`w-full flex items-start justify-between gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs transition-colors ${
                                isSelected
                                  ? 'bg-blue-500/12 text-blue-700 dark:text-blue-300 font-semibold'
                                  : isCurrentViewing
                                    ? 'bg-slate-100/90 dark:bg-white/[0.06] text-slate-900 dark:text-white font-medium'
                                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.05]'
                              }`}
                            >
                              <span className="min-w-0 leading-snug">
                                <span>{ch.name}</span>
                                {isCurrentViewing && (
                                  <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-500/15 text-blue-600 dark:text-blue-400 align-middle">
                                    Đang xem
                                  </span>
                                )}
                              </span>
                              <span className="inline-flex items-center gap-1.5 shrink-0 font-mono text-[11px] tabular-nums pt-0.5">
                                <span
                                  className={
                                    isChDone
                                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                      : 'opacity-75'
                                  }
                                >
                                  {chAns}/{ch.count}
                                </span>
                                {isSelected && (
                                  <Check className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Center: Question Counter + Question Map Popover */}
          {!(sessionMode === 'exam' && examResult) && currentTotal > 0 ? (
            <div ref={mapPopoverRef} className="relative md:justify-self-center shrink-0">
              <button
                type="button"
                aria-pressed={mapOpen}
                aria-label="Mở bản đồ câu hỏi"
                onClick={() => {
                  setMapOpen((prev) => !prev);
                  setChapterMenuOpen(false);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-md text-xs font-semibold tabular-nums border transition-colors ${
                  mapOpen
                    ? 'bg-blue-500/15 border-blue-500/40 text-blue-600 dark:text-blue-400'
                    : 'bg-slate-100/80 dark:bg-[#151C2C] border-slate-200 dark:border-[#242E44] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <Grid className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  <span className="hidden sm:inline">Câu </span>
                  {currentIdx + 1} / {currentTotal}
                </span>
              </button>

              {mapOpen && (
                <div className="fixed left-3 right-3 top-14 sm:absolute sm:left-1/2 sm:right-auto sm:top-full sm:-translate-x-1/2 sm:mt-2 sm:w-[370px] max-h-[65vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-[#242E44] bg-white dark:bg-[#111726] shadow-xl p-3.5 z-50">
                  <div className="flex items-center justify-between mb-2.5">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Bản đồ câu hỏi ({currentQuestionsList.length}
                      {currentTotal > currentQuestionsList.length ? `/${currentTotal}` : ''})
                    </span>
                    <button
                      type="button"
                      aria-label="Đóng bản đồ câu hỏi"
                      onClick={() => setMapOpen(false)}
                      className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="grid grid-cols-7 sm:grid-cols-8 gap-1.5">
                    {currentQuestionsList.map((q, i) => {
                      const isCur = i === currentIdx;
                      const isFlagged =
                        sessionMode === 'exam' ? Boolean(examFlags[q.id]) : Boolean(bookmarksMap[q.id]);
                      const chk = sessionMode !== 'exam' ? sessionChecks[q.id] : undefined;
                      const examHasAns =
                        sessionMode === 'exam' && (examAnswers[q.id]?.length ?? 0) > 0;

                      let cellStyle =
                        'bg-slate-50 dark:bg-[#182032] border-slate-200 dark:border-[#253048] text-slate-600 dark:text-slate-300 hover:border-slate-400';
                      let statusLabel = 'Chưa trả lời';
                      if (chk?.is_correct || examHasAns) {
                        cellStyle =
                          'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300';
                        statusLabel = sessionMode === 'exam' ? 'Đã chọn đáp án' : 'Trả lời đúng';
                      } else if (chk && !chk.is_correct) {
                        cellStyle =
                          'bg-rose-500/15 border-rose-500/40 text-rose-700 dark:text-rose-300';
                        statusLabel = 'Trả lời sai';
                      }

                      return (
                        <button
                          key={q.id}
                          type="button"
                          title={`Câu ${i + 1}${isMultiChapterView && q.chapter ? ` · ${q.chapter}` : ''}: ${statusLabel}${isFlagged ? ' · Đã đánh dấu' : ''}`}
                          aria-label={`Chuyển đến câu ${i + 1} (${statusLabel})`}
                          onClick={() => {
                            goToSessionIndex(i);
                            setMapOpen(false);
                          }}
                          className={`relative h-8 rounded-md text-xs font-mono font-semibold border transition-colors ${cellStyle} ${
                            isCur ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-[#111726]' : ''
                          }`}
                        >
                          {i + 1}
                          {isFlagged && (
                            <span
                              aria-hidden="true"
                              className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-amber-400"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {sessionMode !== 'exam' && sessionQuestions.length < sessionTotal && (
                    <button
                      type="button"
                      disabled={sessionLoadingMore}
                      onClick={loadMoreSessionQuestions}
                      className="mt-3 w-full py-1.5 rounded-md border border-slate-200 dark:border-[#253048] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.04]"
                    >
                      {sessionLoadingMore
                        ? 'Đang tải thêm...'
                        : `Tải thêm câu (${sessionQuestions.length}/${sessionTotal})`}
                    </button>
                  )}

                  <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-[#1E2638] flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/30 border border-emerald-500/50" />
                      {sessionMode === 'exam' ? 'Đã chọn' : 'Đúng'}
                    </span>
                    {sessionMode !== 'exam' && (
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-rose-500/30 border border-rose-500/50" />
                        Sai
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-amber-400" />
                      Đánh dấu
                    </span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="hidden md:block" />
          )}

          {/* Right: Session actions (Reset / Exam timer+submit) + Quick Search + Theme */}
          <div role="group" aria-label="Công cụ phiên làm bài" className="flex items-center gap-1 sm:gap-1.5 shrink-0 md:justify-self-end">
            {sessionMode === 'study' && (
              confirmResetKey === 'session' ? (
                <div className="flex items-center gap-1 bg-rose-500/10 border border-rose-500/30 rounded-md px-2 py-0.5">
                  <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hidden md:inline">
                    Xóa tiến độ?
                  </span>
                  <button
                    type="button"
                    disabled={resettingKey === 'session'}
                    onClick={() => handleResetProgress('session', urlSubject, urlChapter)}
                    className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold"
                  >
                    {resettingKey === 'session' ? '...' : 'Xác nhận'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetKey(null)}
                    className="px-1.5 py-0.5 rounded text-[11px] text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    Hủy
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmResetKey('session')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors"
                  title="Làm lại phần này từ đầu"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="hidden md:inline">Làm lại</span>
                </button>
              )
            )}

            {sessionMode === 'exam' && activeExam && !examResult && (
              <>
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-mono text-xs font-bold tabular-nums border ${
                    remainingSec < 180
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-rose-400'
                      : 'bg-slate-100 dark:bg-[#151C2C] border-slate-200 dark:border-[#242E44] text-slate-800 dark:text-slate-200'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  {formatCountdown(remainingSec)}
                </span>
                <button
                  type="button"
                  disabled={examSubmitting}
                  onClick={() => handleSubmitExam(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{examSubmitting ? 'Đang nộp...' : `Nộp (${examAnsweredCount}/${activeExam.questions.length})`}</span>
                </button>
              </>
            )}

            <div
              role="separator"
              aria-orientation="vertical"
              className="h-4 w-px bg-slate-200 dark:bg-[#1E2638] mx-0.5"
            />
            <button
              type="button"
              onClick={openCommandPalette}
              aria-label="Tìm nhanh (Ctrl+K)"
              title="Tìm nhanh (Ctrl+K)"
              className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
              title={theme === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}
              className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Focus Session Body */}
        <div className="flex-1 flex flex-col justify-between px-4 sm:px-6 py-6 sm:py-8">
          {/* Exam Result Review View */}
          {sessionMode === 'exam' && examResult ? (
            <div className="w-full max-w-4xl mx-auto space-y-5">
              <div className="rounded-xl border border-slate-200 dark:border-[#1E2638] bg-white dark:bg-[#111726] p-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Kết quả bài thi thử · {subjectDisplayName}
                  </div>
                  <div className="mt-1 flex items-baseline gap-3">
                    <span className="text-4xl font-bold font-mono text-blue-600 dark:text-blue-400">
                      {Number(examResult.score).toFixed(2)}
                    </span>
                    <span className="text-sm text-slate-500 dark:text-slate-400">/ 10 điểm</span>
                    <span className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">
                      ({examResult.correct_count}/{examResult.total_count} câu đúng)
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    aria-pressed={reviewWrongOnly}
                    onClick={() => setReviewWrongOnly((v) => !v)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      reviewWrongOnly
                        ? 'bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-rose-400'
                        : 'border-slate-200 dark:border-[#242E44] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    {reviewWrongOnly ? 'Đang lọc câu sai' : 'Chỉ xem câu sai'}
                  </button>
                  <button
                    type="button"
                    onClick={() => goStage2(urlSubject, { openExam: true })}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                  >
                    <Shuffle className="w-3.5 h-3.5" aria-hidden="true" />
                    Tạo đề mới
                  </button>
                  <button
                    type="button"
                    onClick={() => goStage2(urlSubject)}
                    className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#242E44] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.04]"
                  >
                    Về menu phần
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {(examResult.review ?? [])
                  .filter((r) => (!reviewWrongOnly ? true : !r.is_correct))
                  .map((r, idx) => {
                    const opts = parseOptionsArray(r.options);
                    const sel = parseNumberArray(r.selected);
                    const cor = parseNumberArray(r.correct_answers);
                    return (
                      <div
                        key={r.question_id ?? idx}
                        className={`rounded-xl border p-5 bg-white dark:bg-[#111726] ${
                          r.is_correct
                            ? 'border-emerald-500/35'
                            : 'border-rose-500/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2.5">
                          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            Câu {idx + 1} {r.chapter ? `· ${r.chapter}` : ''}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-semibold ${
                              r.is_correct
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {r.is_correct ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Đúng
                              </>
                            ) : (
                              <>
                                <XCircle className="w-3.5 h-3.5" aria-hidden="true" /> Sai
                              </>
                            )}
                          </span>
                        </div>

                        <MarkdownView content={r.prompt_md} className="text-sm mb-3" />
                        {r.code_snippet && (
                          <div className="mb-3">
                            <QuizCodeSnippet code={r.code_snippet} subject={urlSubject} />
                          </div>
                        )}

                        <div className="space-y-1.5 mb-3">
                          {opts.map((opt, oIdx) => {
                            const isCor = cor.includes(oIdx);
                            const isSel = sel.includes(oIdx);
                            return (
                              <div
                                key={oIdx}
                                className={`px-3.5 py-2 rounded-lg text-xs border flex items-center gap-2.5 ${
                                  isCor
                                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 font-medium'
                                    : isSel
                                      ? 'bg-rose-500/10 border-rose-500/40 text-rose-700 dark:text-rose-300'
                                      : 'border-slate-200/80 dark:border-[#222B40] text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                <span
                                  className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${
                                    isCor
                                      ? 'bg-emerald-500 text-white'
                                      : isSel
                                        ? 'bg-rose-500 text-white'
                                        : 'bg-slate-200 dark:bg-[#1E2638] text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {optionLetter(oIdx)}
                                </span>
                                <MarkdownView
                                  content={opt}
                                  inline
                                  className="flex-1 min-w-0 leading-snug"
                                />
                                {isCor && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                                {!isCor && isSel && <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                              </div>
                            );
                          })}
                        </div>

                        {r.explanation_md && (
                          <div className="p-3.5 rounded-lg border border-blue-200 dark:border-blue-500/25 bg-blue-50/70 dark:bg-blue-950/30 text-xs">
                            <MarkdownView content={r.explanation_md} className="text-xs" />
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          ) : sessionMode === 'exam' && !activeExam ? (
            /* Fallback if user refreshed / navigated directly to ?mode=exam&session=1 */
            <div className="w-full max-w-xl mx-auto my-auto">
              <EmptyState
                icon={<Shuffle className="w-10 h-10" />}
                title="Chưa có đề thi nào đang chạy"
                description="Hãy cấu hình số câu, thời gian và các phần muốn thi từ menu học phần."
                action={
                  <button
                    type="button"
                    onClick={() => goStage2(urlSubject, { openExam: true })}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold"
                  >
                    <Play className="w-4 h-4" aria-hidden="true" />
                    Cấu hình đề thi mới
                  </button>
                }
              />
            </div>
          ) : sessionLoading ? (
            <div className="w-full max-w-3xl mx-auto my-auto">
              <SkeletonCard lines={7} />
            </div>
          ) : !currentQ ? (
            <div className="w-full max-w-xl mx-auto my-auto">
              <EmptyState
                icon={
                  sessionMode === 'mistakes' ? (
                    <CheckCircle2 className="w-10 h-10 text-emerald-500" />
                  ) : sessionMode === 'bookmarks' ? (
                    <Bookmark className="w-10 h-10" />
                  ) : (
                    <BookOpen className="w-10 h-10" />
                  )
                }
                title={
                  sessionMode === 'mistakes'
                    ? 'Không có câu sai nào cần ôn lại!'
                    : sessionMode === 'bookmarks'
                      ? 'Chưa có câu hỏi nào được đánh dấu'
                      : 'Chưa có câu hỏi nào trong phần này'
                }
                description={
                  sessionMode === 'mistakes'
                    ? 'Tuyệt vời! Bạn đã nắm vững toàn bộ câu hỏi đã từng làm sai.'
                    : sessionMode === 'bookmarks'
                      ? 'Bấm "Đánh dấu xem lại" hoặc phím F khi làm bài để lưu câu khó vào đây.'
                      : 'Quay lại menu phần để chọn một chương khác.'
                }
                action={
                  <button
                    type="button"
                    onClick={() => goStage2(urlSubject)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold"
                  >
                    <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                    Quay lại menu phần
                  </button>
                }
              />
            </div>
          ) : (
            /* Main Focused Question Card (1-col centered -> 2-col split on answer) */
            <>
              <div className="flex-1 flex items-start justify-center">
                <div
                  className={`w-full ${containerWidthClass} mx-auto transition-all duration-200 ${
                    isAnsweredSplit ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 items-start' : ''
                  }`}
                >
                  {/* Left Column (or centered single card): Question + Options + Result Banner */}
                  <div
                    className={`${
                      isAnsweredSplit ? 'lg:col-span-6' : 'w-full'
                    } rounded-xl border border-slate-200/90 dark:border-[#1E2638] bg-white dark:bg-[#111726] p-5 sm:p-7 shadow-sm`}
                  >
                    {/* Card Header: Câu X + compact question code + Bookmark toggle */}
                    <div className="flex items-center justify-between gap-2 mb-5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/20 shrink-0">
                          Câu {currentIdx + 1}
                        </span>
                        {currentQ.question_code && (
                          <span className="inline-flex items-center px-2 py-1 rounded-md font-mono text-[11px] font-medium bg-slate-100 dark:bg-[#1A2234] text-slate-500 dark:text-slate-400 border border-slate-200/80 dark:border-[#283146] truncate">
                            {currentQ.question_code}
                          </span>
                        )}
                        {sessionMode === 'mistakes' && currentQ.wrong_count ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-500/15 text-rose-600 dark:text-rose-400 shrink-0">
                            Sai {currentQ.wrong_count} lần
                          </span>
                        ) : null}
                      </div>

                      <button
                        type="button"
                        aria-pressed={isCurrentBookmarked}
                        disabled={bookmarkBusyId === currentQ.id}
                        title="Đánh dấu xem lại (phím F)"
                        onClick={() => handleToggleBookmark(currentQ.id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-md text-xs font-medium border transition-colors shrink-0 whitespace-nowrap ${
                          isCurrentBookmarked
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300'
                            : 'bg-transparent border-slate-200 dark:border-[#263046] text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-500'
                        }`}
                      >
                        {sessionMode === 'exam' ? (
                          <Flag className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Bookmark
                            className={`w-3.5 h-3.5 ${isCurrentBookmarked ? 'fill-current' : ''}`}
                            aria-hidden="true"
                          />
                        )}
                        <span>
                          {isCurrentBookmarked ? (
                            'Đã đánh dấu'
                          ) : (
                            <>
                              Đánh dấu<span className="hidden sm:inline"> xem lại</span>
                            </>
                          )}
                        </span>
                      </button>
                    </div>

                    {/* Question Prompt & Code Snippet */}
                    <div className="space-y-4 mb-6">
                      <MarkdownView
                        content={currentQ.prompt_md}
                        className="text-[15px] leading-relaxed text-slate-800 dark:text-slate-100"
                      />
                      {currentQ.code_snippet && (
                        <QuizCodeSnippet code={currentQ.code_snippet} subject={urlSubject} />
                      )}
                    </div>

                    {/* Options Section */}
                    <div>
                      <div className="flex items-center justify-between mb-2.5">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {isQuestionMulti(currentQ)
                            ? 'Chọn nhiều câu trả lời của bạn:'
                            : 'Chọn câu trả lời của bạn:'}
                        </span>
                        {isQuestionMulti(currentQ) && !currentCheck && sessionMode !== 'exam' && (
                          <span className="text-[11px] text-blue-600 dark:text-blue-400">
                            Chọn rồi bấm Kiểm tra
                          </span>
                        )}
                      </div>

                      <div className="space-y-2.5">
                        {currentQ.options.map((opt, oIdx) => {
                          const selected = currentPicked.includes(oIdx);
                          const isCorrectOpt = Boolean(
                            currentCheck && currentCheck.correct_answers.includes(oIdx)
                          );
                          const isWrongSelected = Boolean(currentCheck && selected && !isCorrectOpt);

                          let rowCls =
                            'bg-slate-50/70 dark:bg-[#0D1321]/70 border-slate-200 dark:border-[#222B40] text-slate-800 dark:text-slate-200 hover:border-blue-400/70 dark:hover:border-blue-500/50 hover:bg-blue-50/40 dark:hover:bg-[#151E32]';
                          let badgeCls =
                            'bg-slate-200/80 dark:bg-[#1E2638] text-slate-600 dark:text-slate-300';

                          if (currentCheck) {
                            if (isCorrectOpt) {
                              rowCls =
                                'bg-emerald-500/[0.10] dark:bg-emerald-500/[0.12] border-emerald-500/60 text-emerald-950 dark:text-emerald-100';
                              badgeCls = 'bg-emerald-500 text-white';
                            } else if (isWrongSelected) {
                              rowCls =
                                'bg-rose-500/[0.09] dark:bg-rose-500/[0.12] border-rose-500/60 text-rose-950 dark:text-rose-100';
                              badgeCls = 'bg-rose-500 text-white';
                            } else {
                              rowCls =
                                'bg-slate-50/40 dark:bg-[#0D1321]/40 border-slate-200/70 dark:border-[#1B2234] text-slate-500 dark:text-slate-400 opacity-75';
                              badgeCls =
                                'bg-slate-200/60 dark:bg-[#182032] text-slate-500 dark:text-slate-400';
                            }
                          } else if (selected) {
                            rowCls =
                              'bg-blue-500/10 border-blue-500/70 text-slate-900 dark:text-white';
                            badgeCls = 'bg-blue-600 text-white';
                          }

                          return (
                            <button
                              key={oIdx}
                              type="button"
                              disabled={Boolean(currentCheck) || sessionChecking}
                              onClick={() => handleOptionSelect(currentQ, oIdx)}
                              className={`w-full text-left px-4 py-3 rounded-lg border text-sm transition-colors flex items-center gap-3.5 disabled:cursor-default ${rowCls}`}
                            >
                              <span
                                className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 transition-colors ${badgeCls}`}
                              >
                                {optionLetter(oIdx)}
                              </span>
                              <MarkdownView
                                content={opt}
                                inline
                                className="flex-1 min-w-0 leading-snug"
                              />
                              {currentCheck && isCorrectOpt && (
                                <CheckCircle2
                                  className="w-4 h-4 text-emerald-500 shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                              {currentCheck && isWrongSelected && (
                                <XCircle
                                  className="w-4 h-4 text-rose-500 shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {/* Multi-select submit button */}
                      {sessionMode !== 'exam' && isQuestionMulti(currentQ) && !currentCheck && (
                        <div className="mt-4 flex justify-end">
                          <button
                            type="button"
                            disabled={currentPicked.length === 0 || sessionChecking}
                            onClick={() => submitSingleAnswer(currentQ, currentPicked)}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-45 text-white text-sm font-semibold transition-colors"
                          >
                            <Check className="w-4 h-4" aria-hidden="true" />
                            <span>{sessionChecking ? 'Đang kiểm tra...' : 'Kiểm tra đáp án'}</span>
                          </button>
                        </div>
                      )}

                      {/* Post-check status banner inside Left Card */}
                      {currentCheck && (
                        <div
                          className={`mt-5 px-4 py-3 rounded-lg border flex flex-wrap items-center justify-between gap-2.5 ${
                            currentCheck.is_correct
                              ? 'bg-emerald-500/[0.10] border-emerald-500/35 text-emerald-700 dark:text-emerald-300'
                              : 'bg-rose-500/[0.10] border-rose-500/35 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          <div className="flex items-center gap-2 text-sm font-semibold">
                            {currentCheck.is_correct ? (
                              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                            ) : (
                              <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                            )}
                            <span>
                              {currentCheck.is_correct
                                ? `Chính xác! Đáp án đúng là ${correctLetters}`
                                : `Chưa đúng! Đáp án chính xác là ${correctLetters}`}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              title="Làm lại câu này (phím R)"
                              onClick={() => handleRetrySingleQuestion(currentQ.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-white/80 dark:bg-white/[0.08] border border-current/20 hover:bg-white dark:hover:bg-white/[0.14] transition-colors"
                            >
                              <RotateCcw className="w-3 h-3" aria-hidden="true" />
                              Làm lại câu này
                            </button>
                            {sessionMode === 'mistakes' && (
                              <button
                                type="button"
                                onClick={() => handleMasterMistake(currentQ.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors"
                              >
                                <Check className="w-3 h-3" aria-hidden="true" />
                                Đã thuộc
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right Column: Detailed Explanation Panel (appears only after answering) */}
                  {isAnsweredSplit && splitExp && (
                    <aside
                      aria-label="Lời giải chi tiết"
                      className="lg:col-span-6 lg:sticky lg:top-16 rounded-xl border border-slate-200/90 dark:border-[#1E2638] bg-white dark:bg-[#111726] p-5 sm:p-6 shadow-sm space-y-4"
                    >
                      <div className="flex items-center gap-2 pb-3 border-b border-slate-100 dark:border-[#1E2638]">
                        <Info className="w-4 h-4 text-blue-500 shrink-0" aria-hidden="true" />
                        <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                          {splitExp.tip
                            ? 'Lời Giải Chi Tiết & Mẹo Giải Nhanh'
                            : 'Lời Giải Chi Tiết & Phân Tích'}
                        </h2>
                      </div>

                      {splitExp.main ? (
                        <div className="rounded-lg border border-blue-200/80 dark:border-blue-500/25 bg-blue-50/70 dark:bg-blue-950/30 p-4 sm:p-5 space-y-2.5">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-blue-700 dark:text-blue-400">
                            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Phương pháp giải chi tiết:</span>
                          </div>
                          <MarkdownView
                            content={splitExp.main}
                            className="text-[13.5px] leading-relaxed text-slate-800 dark:text-slate-200"
                          />
                        </div>
                      ) : (
                        <div className="rounded-lg border border-slate-200 dark:border-[#222B40] bg-slate-50 dark:bg-[#0D1321] p-4 text-xs text-slate-500 dark:text-slate-400">
                          Câu hỏi này chưa có giải thích chi tiết trong ngân hàng đề. Đáp án đúng là{' '}
                          <strong className="text-slate-800 dark:text-slate-200">{correctLetters}</strong>.
                        </div>
                      )}

                      {splitExp.tip && (
                        <div className="rounded-lg border border-amber-200 dark:border-amber-500/25 border-l-4 border-l-amber-400 bg-amber-50/70 dark:bg-amber-950/25 p-4 sm:p-5 space-y-2">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-amber-400">
                            <Lightbulb className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Mẹo làm nhanh / Lưu ý:</span>
                          </div>
                          <MarkdownView
                            content={splitExp.tip}
                            className="text-[13.5px] leading-relaxed text-slate-800 dark:text-slate-200"
                          />
                        </div>
                      )}
                    </aside>
                  )}
                </div>
              </div>

              {/* Compact Fixed-Width Bottom Navigation Bar */}
              <div className="w-full max-w-3xl mx-auto mt-4 pt-3 border-t border-slate-200/70 dark:border-[#1A2132] flex items-center justify-between gap-2.5">
                <button
                  type="button"
                  disabled={currentIdx <= 0}
                  title="Câu trước (Q hoặc ←)"
                  onClick={() => goToSessionIndex(currentIdx - 1)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#242E44] bg-white dark:bg-[#111726] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#192236] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Câu trước</span>
                </button>

                <div className="hidden md:flex items-center justify-center gap-x-2 lg:gap-x-2.5 text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap">
                  <span>
                    <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-[#242E44] font-mono text-[10px]">
                      1–5
                    </kbd>
                    /
                    <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-[#242E44] font-mono text-[10px]">
                      A–D
                    </kbd>{' '}
                    Chọn
                  </span>
                  <span>
                    <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-[#242E44] font-mono text-[10px]">
                      Q/E
                    </kbd>{' '}
                    Chuyển
                  </span>
                  <span>
                    <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-[#242E44] font-mono text-[10px]">
                      F
                    </kbd>{' '}
                    Đánh dấu
                  </span>
                  {sessionMode !== 'exam' && (
                    <span>
                      <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-[#242E44] font-mono text-[10px]">
                        R
                      </kbd>{' '}
                      Làm lại
                    </span>
                  )}
                  <span>
                    <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-[#242E44] font-mono text-[10px]">
                      T
                    </kbd>{' '}
                    Chưa làm
                  </span>
                  <span>
                    <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-[#242E44] font-mono text-[10px]">
                      M
                    </kbd>{' '}
                    Bản đồ
                  </span>
                </div>

                {sessionMode === 'exam' && currentIdx + 1 >= currentTotal ? (
                  <button
                    type="button"
                    disabled={examSubmitting}
                    onClick={() => handleSubmitExam(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{examSubmitting ? 'Đang nộp...' : 'Nộp bài thi'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={currentIdx + 1 >= currentTotal || sessionLoadingMore}
                    title="Câu tiếp theo (E hoặc →)"
                    onClick={() => goToSessionIndex(currentIdx + 1)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#242E44] bg-white dark:bg-[#111726] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#192236] disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>{sessionLoadingMore ? 'Đang tải...' : 'Câu tiếp theo'}</span>
                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // STAGE 1: SUBJECT SELECTION HUB (/quiz, no subject selected)
  // =========================================================================
  if (!urlSubject) {
    return (
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400 mb-1">
              Ngân hàng Trắc nghiệm
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-[#F0F6FC]">
              Chọn môn học để bắt đầu
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Mỗi môn được chia theo từng phần kiến thức, hỗ trợ lưu tiến độ làm bài, đánh dấu câu khó và thi thử random.
            </p>
          </div>
          <Link
            to="/data"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#30363D] text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.04]"
          >
            Nhập thêm bộ đề
          </Link>
        </div>

        {subjectsLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <SkeletonCard lines={4} />
            <SkeletonCard lines={4} />
            <SkeletonCard lines={4} />
          </div>
        ) : subjectsError ? (
          <ErrorBanner message={subjectsError} onRetry={() => loadSubjects(true)} />
        ) : subjects.length === 0 ? (
          <EmptyState
            icon={<Layers className="w-10 h-10" />}
            title="Chưa có môn trắc nghiệm nào"
            description="Hãy nhập dữ liệu câu hỏi ở trang Dữ liệu để bắt đầu ôn tập."
            action={
              <Link
                to="/data"
                className="px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-sm font-medium"
              >
                Đến trang Dữ liệu
              </Link>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {subjects.map((subj) => (
              <button
                key={subj.subject}
                type="button"
                onClick={() => goStage2(subj.subject)}
                className="group text-left rounded-xl border border-slate-200/90 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark p-5 hover:border-blue-500/60 dark:hover:border-blue-400/50 transition-all flex flex-col justify-between gap-4 shadow-hairline"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-md font-mono text-xs font-bold uppercase bg-blue-500/10 text-blue-600 dark:text-blue-400">
                      {subj.subject}
                    </span>
                    {subj.mistake_count > 0 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400">
                        <AlertCircle className="w-3 h-3" aria-hidden="true" />
                        {subj.mistake_count} hay sai
                      </span>
                    )}
                  </div>

                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-[#F0F6FC] group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                      {subj.label}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed line-clamp-2">
                      {subj.description}
                    </p>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-[#21262D] flex items-center justify-between text-xs">
                  <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400 font-mono">
                    <span>{subj.question_count} câu</span>
                    <span>·</span>
                    <span>{subj.chapter_count} phần</span>
                    {subj.attempt_count > 0 && (
                      <>
                        <span>·</span>
                        <span>{subj.attempt_count} lượt thi</span>
                      </>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400 group-hover:translate-x-0.5 transition-transform">
                    Vào phần
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // STAGE 2: SUBJECT CHAPTER / SECTION MENU (?subject=<subj>, no session=1)
  // =========================================================================
  const totalQ = meta?.total ?? activeSubjectInfo?.question_count ?? 0;
  const answeredTotal = meta?.answered_count ?? 0;
  const correctTotal = meta?.correct_count ?? 0;
  const bookmarkedTotal = meta?.bookmarked_count ?? 0;
  const mistakeTotal = meta?.mistake_count ?? activeSubjectInfo?.mistake_count ?? 0;
  const overallPct = totalQ > 0 ? Math.round((answeredTotal / totalQ) * 100) : 0;

  return (
    <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header bar with back to Stage 1 + subject summary + whole-subject Reset */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={goStage1}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Chọn môn khác</span>
          </button>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-[#F0F6FC]">
              {subjectDisplayName}
            </h1>
            <span className="px-2 py-0.5 rounded font-mono text-xs font-bold uppercase bg-blue-500/10 text-blue-600 dark:text-blue-400">
              {urlSubject}
            </span>
          </div>
          {activeSubjectInfo?.description && (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {activeSubjectInfo.description}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2">
          {answeredTotal > 0 &&
            (confirmResetKey === 'subject' ? (
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/35">
                <span className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  Xóa toàn bộ tiến độ môn?
                </span>
                <button
                  type="button"
                  disabled={resettingKey === 'subject'}
                  onClick={() => handleResetProgress('subject', urlSubject)}
                  className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                >
                  {resettingKey === 'subject' ? 'Đang xóa...' : 'Xác nhận'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmResetKey(null)}
                  className="px-2 py-1 rounded text-xs text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                >
                  Hủy
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmResetKey('subject')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#30363D] text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Làm lại toàn bộ môn
              </button>
            ))}
        </div>
      </div>

      {/* Overall progress summary strip */}
      <div className="rounded-xl border border-slate-200/90 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Tiến độ ôn tập:{' '}
              <span className="font-mono text-blue-600 dark:text-blue-400">
                {answeredTotal}/{totalQ}
              </span>{' '}
              ({overallPct}%)
            </span>
            <span className="text-emerald-600 dark:text-emerald-400 font-medium">
              Đúng: <strong className="font-mono">{correctTotal}</strong>
            </span>
            <span className="text-amber-600 dark:text-amber-400 font-medium">
              Đánh dấu: <strong className="font-mono">{bookmarkedTotal}</strong>
            </span>
            <span className="text-rose-600 dark:text-rose-400 font-medium">
              Hay sai: <strong className="font-mono">{mistakeTotal}</strong>
            </span>
          </div>
          <span className="text-slate-400 font-mono">
            {meta?.chapters.length ?? 0} phần kiến thức
          </span>
        </div>
        <div className="h-2 rounded-full bg-slate-100 dark:bg-[#21262D] overflow-hidden">
          <div
            className="h-full rounded-full bg-blue-500 transition-all duration-300"
            style={{ width: `${overallPct}%` }}
          />
        </div>
      </div>

      {/* Quick Mode Launchers */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => enterFocusSession(urlSubject, 'study', 'all')}
          className="text-left p-4 rounded-xl border border-slate-200/90 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark hover:border-blue-500/60 transition-colors flex items-start gap-3"
        >
          <div className="p-2 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 shrink-0">
            <BookOpen className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-white">Ôn tất cả</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Làm liên tục {totalQ} câu
            </div>
          </div>
        </button>

        <button
          type="button"
          aria-pressed={showExamConfig}
          onClick={() => {
            setShowExamConfig((v) => !v);
            setShowHistory(false);
          }}
          className={`text-left p-4 rounded-xl border transition-colors flex items-start gap-3 ${
            showExamConfig
              ? 'border-blue-500 bg-blue-500/[0.06]'
              : 'border-slate-200/90 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark hover:border-blue-500/60'
          }`}
        >
          <div className="p-2 rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 shrink-0">
            <Shuffle className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-white">Thi thử Random</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Trộn đề & bấm giờ chấm điểm
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => enterFocusSession(urlSubject, 'mistakes')}
          className="text-left p-4 rounded-xl border border-slate-200/90 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark hover:border-rose-500/60 transition-colors flex items-start gap-3"
        >
          <div className="p-2 rounded-lg bg-rose-500/10 text-rose-600 dark:text-rose-400 shrink-0">
            <AlertCircle className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              Sổ tay câu sai
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {mistakeTotal} câu cần luyện lại
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => enterFocusSession(urlSubject, 'bookmarks')}
          className="text-left p-4 rounded-xl border border-slate-200/90 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark hover:border-amber-500/60 transition-colors flex items-start gap-3"
        >
          <div className="p-2 rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400 shrink-0">
            <Bookmark className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              Câu đã đánh dấu
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {bookmarkedTotal} câu đã lưu xem lại
            </div>
          </div>
        </button>
      </div>

      {/* Collapsible Random Exam Builder */}
      {showExamConfig && (
        <div className="rounded-xl border border-blue-500/35 bg-surface-light dark:bg-surface-dark p-5 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Cấu hình đề thi thử — {subjectDisplayName}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Đề thi sẽ mở ở chế độ tập trung, không hiện đáp án cho đến khi nộp bài.
              </p>
            </div>
            <button
              type="button"
              aria-label="Đóng cấu hình đề thi"
              onClick={() => setShowExamConfig(false)}
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {examAdvanced ? (
              <div>
                <span className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">
                  Tổng số câu (Tùy chỉnh)
                </span>
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-blue-500/35 bg-blue-500/[0.07] text-xs">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      examCustomTotal === 0
                        ? 'text-amber-600 dark:text-amber-400'
                        : examCustomTotal > MAX_EXAM_QUESTIONS
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-blue-600 dark:text-blue-400'
                    }`}
                  >
                    {examCustomTotal} câu
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    ({examCustomAllocations.length} phần · tối đa {MAX_EXAM_QUESTIONS})
                  </span>
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">
                  Số câu hỏi
                </label>
                <div className="flex flex-wrap gap-2">
                  {[10, 20, 30, 40, 60].map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={examCount === n}
                      onClick={() => setExamCount(n)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-mono font-semibold border transition-colors ${
                        examCount === n
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'border-slate-200 dark:border-[#30363D] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.04]'
                      }`}
                    >
                      {n} câu
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">
                Thời gian làm bài
              </label>
              <div className="flex flex-wrap gap-2">
                {[15, 30, 45, 60].map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={examMinutes === m}
                    onClick={() => setExamMinutes(m)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-mono font-semibold border transition-colors ${
                      examMinutes === m
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'border-slate-200 dark:border-[#30363D] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-white/[0.04]'
                    }`}
                  >
                    {m} phút
                  </button>
                ))}
              </div>
            </div>
          </div>

          {meta && meta.chapters.length > 0 && (
            examAdvanced ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Phân bổ số câu cho từng phần (nhập 0 để bỏ qua phần đó)
                  </span>
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={distributeExamCountsEvenly}
                      className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                    >
                      Chia đều {examCount} câu
                    </button>
                    {examCustomTotal > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setExamChapterCounts({});
                          saveExamCustom(urlSubject, {}, examShuffleQuestions);
                        }}
                        className="text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:underline"
                      >
                        Đặt lại 0
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {meta.chapters.map((ch) => {
                    const val = Math.max(
                      0,
                      Math.min(ch.count, Math.floor(examChapterCounts[ch.name] ?? 0))
                    );
                    const isActive = val > 0;
                    return (
                      <div
                        key={ch.name}
                        className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg border transition-colors ${
                          isActive
                            ? 'border-blue-500/45 bg-blue-500/[0.06]'
                            : 'border-slate-200 dark:border-[#30363D] bg-slate-50/50 dark:bg-white/[0.02]'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-medium text-slate-800 dark:text-slate-200 leading-snug truncate" title={ch.name}>
                            {ch.name}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                            Tối đa {ch.count} câu
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={val <= 0}
                            aria-label={`Giảm số câu cho ${ch.name}`}
                            onClick={() => updateChapterExamCount(ch.name, ch.count, val - 1)}
                            className="w-7 h-7 rounded-md border border-slate-200 dark:border-[#30363D] bg-white dark:bg-[#111726] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                          >
                            <Minus className="w-3 h-3" aria-hidden="true" />
                          </button>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={ch.count}
                            aria-label={`Số câu cho ${ch.name}`}
                            value={val}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => {
                              const parsed = e.target.value === '' ? 0 : Number.parseInt(e.target.value, 10);
                              updateChapterExamCount(ch.name, ch.count, Number.isNaN(parsed) ? 0 : parsed);
                            }}
                            className="w-12 h-7 rounded-md border border-slate-200 dark:border-[#30363D] bg-white dark:bg-[#0D1117] text-center font-mono text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-blue-500 tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                          <button
                            type="button"
                            disabled={val >= ch.count || examCustomTotal >= MAX_EXAM_QUESTIONS}
                            aria-label={`Tăng số câu cho ${ch.name}`}
                            onClick={() => updateChapterExamCount(ch.name, ch.count, val + 1)}
                            className="w-7 h-7 rounded-md border border-slate-200 dark:border-[#30363D] bg-white dark:bg-[#111726] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06] disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                          >
                            <Plus className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={examShuffleQuestions}
                    onChange={(e) => {
                      const nextShuffle = e.target.checked;
                      setExamShuffleQuestions(nextShuffle);
                      saveExamCustom(urlSubject, examChapterCounts, nextShuffle);
                    }}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Trộn ngẫu nhiên thứ tự câu giữa các phần (bỏ tích để xếp theo từng phần)</span>
                </label>
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Giới hạn phần kiến thức (bỏ trống = trộn tất cả)
                  </span>
                  {examChapters.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setExamChapters([])}
                      className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Bỏ chọn ({examChapters.length})
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {meta.chapters.map((ch) => {
                    const checked = examChapters.includes(ch.name);
                    return (
                      <button
                        key={ch.name}
                        type="button"
                        aria-pressed={checked}
                        onClick={() =>
                          setExamChapters((prev) =>
                            prev.includes(ch.name)
                              ? prev.filter((x) => x !== ch.name)
                              : [...prev, ch.name]
                          )
                        }
                        className={`px-3 py-1 rounded-md text-xs border transition-colors ${
                          checked
                            ? 'bg-blue-500/15 border-blue-500/50 text-blue-700 dark:text-blue-300 font-medium'
                            : 'border-slate-200 dark:border-[#30363D] text-slate-600 dark:text-slate-400 hover:border-slate-300'
                        }`}
                      >
                        {ch.name} ({ch.count})
                      </button>
                    );
                  })}
                </div>
              </div>
            )
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-[#21262D]">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={examMistakesOnly}
                  onChange={(e) => setExamMistakesOnly(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Chỉ lấy các câu hay làm sai ({mistakeTotal} câu)</span>
              </label>

              {meta && meta.chapters.length > 0 && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-blue-600 dark:text-blue-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={examAdvanced}
                    onChange={(e) => setExamAdvanced(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span>Nâng cao: tùy chỉnh số câu từng phần</span>
                </label>
              )}
            </div>

            <button
              type="button"
              disabled={
                examStarting ||
                (examAdvanced && (examCustomTotal <= 0 || examCustomTotal > MAX_EXAM_QUESTIONS))
              }
              onClick={handleStartExam}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
            >
              <Play className="w-4 h-4" aria-hidden="true" />
              <span>
                {examStarting
                  ? 'Đang tạo đề...'
                  : examAdvanced
                    ? `Bắt đầu làm bài thi (${examCustomTotal} câu)`
                    : 'Bắt đầu làm bài thi'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Chapters / Sections List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Danh sách các phần học
          </h2>
          <button
            type="button"
            aria-pressed={showHistory}
            onClick={() => setShowHistory((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400"
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              Lịch sử thi ({attempts.length})
            </span>
          </button>
        </div>

        {metaLoading ? (
          <div className="space-y-2.5">
            <SkeletonCard lines={2} />
            <SkeletonCard lines={2} />
            <SkeletonCard lines={2} />
          </div>
        ) : metaError ? (
          <ErrorBanner message={metaError} onRetry={() => loadMeta(urlSubject)} />
        ) : !meta || meta.chapters.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="w-8 h-8" />}
            title="Chưa có phần câu hỏi nào"
            description="Môn này hiện chưa có chương/phần nào trong cơ sở dữ liệu."
          />
        ) : (
          <div className="space-y-2.5">
            {meta.chapters.map((ch, idx) => {
              const chAnswered = ch.answered_count ?? 0;
              const chCorrect = ch.correct_count ?? 0;
              const chBookmarked = ch.bookmarked_count ?? 0;
              const pct = ch.count > 0 ? Math.round((chAnswered / ch.count) * 100) : 0;
              const isDone = ch.count > 0 && chAnswered >= ch.count;
              const resetId = `chapter:${ch.name}`;
              const ctaLabel =
                chAnswered === 0 ? 'Bắt đầu' : isDone ? 'Xem lại' : 'Tiếp tục';

              return (
                <div
                  key={ch.name}
                  className="rounded-xl border border-slate-200/90 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark p-4 hover:border-blue-500/40 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-slate-100 dark:bg-[#21262D] text-slate-600 dark:text-slate-300">
                        Phần {idx + 1}
                      </span>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC] truncate">
                        {ch.name}
                      </h3>
                      {isDone && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          Hoàn thành
                        </span>
                      )}
                      {chBookmarked > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/12 text-amber-600 dark:text-amber-400">
                          <Bookmark className="w-3 h-3" aria-hidden="true" />
                          {chBookmarked}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="flex-1 max-w-xs h-1.5 rounded-full bg-slate-100 dark:bg-[#21262D] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            isDone ? 'bg-emerald-500' : 'bg-blue-500'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400 shrink-0">
                        {chAnswered}/{ch.count} câu ({pct}%)
                      </span>
                      {chAnswered > 0 && (
                        <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400 shrink-0">
                          Đúng {chCorrect}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Right controls: Per-chapter Reset + Enter Chapter */}
                  <div className="flex items-center gap-2 shrink-0">
                    {chAnswered > 0 &&
                      (confirmResetKey === resetId ? (
                        <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/10 border border-rose-500/35">
                          <button
                            type="button"
                            disabled={resettingKey === resetId}
                            onClick={() => handleResetProgress(resetId, urlSubject, ch.name)}
                            className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                          >
                            {resettingKey === resetId ? '...' : 'Xác nhận'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmResetKey(null)}
                            className="px-1.5 py-0.5 rounded text-xs text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmResetKey(resetId)}
                          title={`Làm lại phần ${ch.name}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#30363D] text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                        >
                          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Làm lại</span>
                        </button>
                      ))}

                    <button
                      type="button"
                      onClick={() => enterFocusSession(urlSubject, 'study', ch.name)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors"
                    >
                      <span>{ctaLabel}</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Collapsible Exam History Table */}
      {showHistory && (
        <div className="rounded-xl border border-slate-200/90 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Lịch sử thi thử · {subjectDisplayName}
            </h2>
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Ẩn
            </button>
          </div>
          {attemptsLoading ? (
            <SkeletonCard lines={3} />
          ) : attempts.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Bạn chưa hoàn thành bài thi thử nào cho môn này.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-[#30363D] text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-4 font-semibold">#</th>
                    <th className="py-2 pr-4 font-semibold">Điểm</th>
                    <th className="py-2 pr-4 font-semibold">Đúng / Tổng</th>
                    <th className="py-2 pr-4 font-semibold">Thời gian</th>
                    <th className="py-2 font-semibold">Thời điểm</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#21262D]">
                  {attempts.map((a) => {
                    const tot = a.total_count ?? a.total_questions ?? 0;
                    const ts = a.submitted_at || a.started_at || a.created_at || '';
                    return (
                      <tr key={a.id}>
                        <td className="py-2.5 pr-4 font-mono text-slate-400">#{a.id}</td>
                        <td className="py-2.5 pr-4 font-mono font-bold text-blue-600 dark:text-blue-400">
                          {Number(a.score).toFixed(2)} / 10
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-slate-700 dark:text-slate-200">
                          {a.correct_count}/{tot}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-slate-500 dark:text-slate-400">
                          {a.duration_sec ? formatCountdown(a.duration_sec) : '—'}
                        </td>
                        <td className="py-2.5 text-slate-500 dark:text-slate-400">
                          {ts ? new Date(ts).toLocaleString('vi-VN') : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
