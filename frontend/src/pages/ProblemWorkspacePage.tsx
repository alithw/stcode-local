import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileCode2,
  History,
  Home,
  List,
  Moon,
  Play,
  Search,
  Send,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../contexts/ToastContext';
import { useLayoutControls } from '../components/Layout';
import type {
  JudgeLanguage,
  JudgeRunResponse,
  JudgeSubmitResponse,
  ProblemDetail,
  ProblemListItem,
  SubmissionSummary,
} from '../types/api';
import { EmptyState, ErrorBanner, SkeletonCard } from '../components/EmptyState';
import {
  DifficultyBadge,
  getProblemRowTone,
  ProblemStatusBadge,
  VerdictBadge,
} from '../components/VerdictBadge';
import { HorizontalSplitPane } from '../components/ResizableSplitPane';
import {
  CodeRunnerPanel,
  codeStorageKey,
  getAllowedLanguages,
  getStarterTemplate,
  normalizeJudgeLanguage,
  type ConsoleTab,
} from '../components/CodeRunnerPanel';
import { ProblemStatementView, ReferenceSolutionView } from '../components/ProblemStatementView';
import {
  formatLanguageLabel,
  formatMemoryKb,
  formatRuntimeForLanguage,
  formatSubmissionTimestamp,
} from '../lib/codeExplanation';

type LeftTab = 'statement' | 'solution' | 'history';

function isValidLangForProblem(
  problem: ProblemDetail,
  candidate?: string | null
): candidate is JudgeLanguage {
  if (!candidate) return false;
  const norm = normalizeJudgeLanguage(candidate);
  if (!norm || norm !== candidate.trim().toLowerCase()) return false;
  return getAllowedLanguages(problem).includes(norm);
}

export function ProblemWorkspacePage() {
  const { code = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const { openCommandPalette, paletteOpen, theme, toggleTheme } = useLayoutControls();

  // Filter context preserved from PracticeListPage (used for prev/next & drawer)
  const navSubject = searchParams.get('subject') || undefined;
  const navTopic = searchParams.get('topic') || undefined;
  const navDifficulty = searchParams.get('difficulty') || undefined;
  const navStatus = searchParams.get('status') || undefined;
  const navSearch = searchParams.get('search') || undefined;
  const navPage = searchParams.get('page') || undefined;
  const navLimit = searchParams.get('limit') || undefined;

  const preservedQuery = useMemo(() => {
    const qs = new URLSearchParams();
    if (navSubject && navSubject !== 'all') qs.set('subject', navSubject);
    if (navTopic && navTopic !== 'all') qs.set('topic', navTopic);
    if (navDifficulty && navDifficulty !== 'all') qs.set('difficulty', navDifficulty);
    if (navStatus && navStatus !== 'all') qs.set('status', navStatus);
    if (navSearch?.trim()) qs.set('search', navSearch.trim());
    if (navPage && navPage !== '1') qs.set('page', navPage);
    if (navLimit) qs.set('limit', navLimit);
    const s = qs.toString();
    return s ? `?${s}` : '';
  }, [navSubject, navTopic, navDifficulty, navStatus, navSearch, navPage, navLimit]);

  const [problem, setProblem] = useState<ProblemDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [language, setLanguage] = useState<JudgeLanguage>('python');
  const [sourceCode, setSourceCode] = useState('');
  const [leftTab, setLeftTab] = useState<LeftTab>('statement');

  const [submissions, setSubmissions] = useState<SubmissionSummary[]>([]);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [selectedSub, setSelectedSub] = useState<SubmissionSummary | null>(null);

  // Quick slide-over Problem List Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerItems, setDrawerItems] = useState<ProblemListItem[]>([]);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [drawerQuery, setDrawerQuery] = useState('');

  // Runner console state
  const [consoleOpen, setConsoleOpen] = useState(true);
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>('samples');
  const [customInput, setCustomInput] = useState('');
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [runResult, setRunResult] = useState<JudgeRunResponse | null>(null);
  const [submitResult, setSubmitResult] = useState<JudgeSubmitResponse | null>(null);
  const [activeCaseIdx, setActiveCaseIdx] = useState(0);

  const loadProblem = useCallback(async () => {
    setLoading(true);
    setError(null);
    setRunResult(null);
    setSubmitResult(null);
    setSelectedSub(null);
    setActiveCaseIdx(0);
    try {
      const data = await api.getProblem(code, {
        subject: navSubject,
        topic: navTopic,
        difficulty: navDifficulty,
        status: navStatus,
        search: navSearch,
      });
      setProblem(data);

      const allowed = getAllowedLanguages(data);
      let defaultLang: JudgeLanguage = allowed[0] ?? 'python';
      if (data.subject === 'dsa') {
        defaultLang = allowed.includes('cpp') ? 'cpp' : (allowed[0] ?? 'cpp');
      } else if (data.subject === 'java') {
        defaultLang = 'java';
      } else if (data.subject === 'sql') {
        defaultLang = allowed.includes('tsql') ? 'tsql' : (allowed[0] ?? 'tsql');
      }

      const subLang = normalizeJudgeLanguage(data.latest_submission_lang);
      if (subLang && isValidLangForProblem(data, subLang)) {
        const draftForDefault = localStorage.getItem(codeStorageKey(data.code, defaultLang));
        if (draftForDefault === null) {
          defaultLang = subLang;
        }
      }
      setLanguage(defaultLang);

      const saved = localStorage.getItem(codeStorageKey(data.code, defaultLang));
      if (saved !== null) {
        setSourceCode(saved);
      } else if (
        data.latest_submission_code &&
        data.latest_submission_code.trim().length > 0 &&
        (!subLang || subLang === defaultLang)
      ) {
        setSourceCode(data.latest_submission_code);
      } else {
        setSourceCode(getStarterTemplate(data, defaultLang));
      }

      const firstSample = (data.test_cases ?? []).find((t) => t.is_sample) ?? data.test_cases?.[0];
      setCustomInput(firstSample?.input_data ?? '');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể tải đề bài');
    } finally {
      setLoading(false);
    }
  }, [code, navSubject, navTopic, navDifficulty, navStatus, navSearch]);

  useEffect(() => {
    loadProblem();
  }, [loadProblem]);

  const loadSubmissions = useCallback(async () => {
    if (!code) return;
    setLoadingSubs(true);
    try {
      const list = await api.getProblemSubmissions(code);
      setSubmissions(list);
    } catch {
      setSubmissions([]);
    } finally {
      setLoadingSubs(false);
    }
  }, [code]);

  useEffect(() => {
    if (leftTab === 'history') {
      loadSubmissions();
    }
  }, [leftTab, loadSubmissions]);

  // Load quick problem drawer list on open
  const loadDrawerProblems = useCallback(async () => {
    if (!problem) return;
    setDrawerLoading(true);
    try {
      const res = await api.getProblems({
        subject: navSubject || problem.subject,
        topic: navTopic,
        difficulty: navDifficulty,
        status: navStatus,
        limit: 500,
        page: 1,
      });
      setDrawerItems(res.items ?? []);
    } catch {
      setDrawerItems([]);
    } finally {
      setDrawerLoading(false);
    }
  }, [problem, navSubject, navTopic, navDifficulty, navStatus]);

  useEffect(() => {
    if (drawerOpen) {
      loadDrawerProblems();
    }
  }, [drawerOpen, loadDrawerProblems]);

  // Close drawer on Escape
  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const navigateToProblem = useCallback(
    (targetCode: string | null | undefined) => {
      if (!targetCode) return;
      setDrawerOpen(false);
      navigate(`/practice/${encodeURIComponent(targetCode)}${preservedQuery}`);
    },
    [navigate, preservedQuery]
  );

  // Alt+Left / Alt+Right keyboard navigation between prev/next problem
  useEffect(() => {
    if (!problem || paletteOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest('.monaco-editor'))
      ) {
        return;
      }
      if (e.key === 'ArrowLeft' && problem.prev_code) {
        e.preventDefault();
        navigateToProblem(problem.prev_code);
      } else if (e.key === 'ArrowRight' && problem.next_code) {
        e.preventDefault();
        navigateToProblem(problem.next_code);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [problem, paletteOpen, navigateToProblem]);

  const flushCodeDraft = useCallback(
    (targetProblemCode: string, targetLang: JudgeLanguage, codeText: string) => {
      try {
        localStorage.setItem(codeStorageKey(targetProblemCode, targetLang), codeText);
      } catch {
        // ignore quota errors
      }
    },
    []
  );

  // Auto-save source code to localStorage
  useEffect(() => {
    if (!problem) return;
    const id = window.setTimeout(() => {
      flushCodeDraft(problem.code, language, sourceCode);
    }, 250);
    return () => window.clearTimeout(id);
  }, [problem, language, sourceCode, flushCodeDraft]);

  const handleLanguageChange = (nextLang: JudgeLanguage) => {
    if (!problem) return;
    flushCodeDraft(problem.code, language, sourceCode);
    setLanguage(nextLang);
    const saved = localStorage.getItem(codeStorageKey(problem.code, nextLang));
    setSourceCode(saved !== null ? saved : getStarterTemplate(problem, nextLang));
  };

  const handleRun = useCallback(
    async (useCustom = false) => {
      if (!problem) return;
      setRunning(true);
      setConsoleOpen(true);
      setConsoleTab(useCustom && problem.subject !== 'sql' ? 'custom' : 'samples');
      try {
        const res = await api.runJudge({
          problem_code: problem.code,
          language,
          code: sourceCode,
          ...(useCustom && problem.subject !== 'sql' ? { custom_input: customInput } : {}),
        });
        setRunResult(res);
        const firstFail = res.results?.findIndex((r) => r.status !== 'AC' && r.status !== 'OK') ?? -1;
        setActiveCaseIdx(firstFail >= 0 ? firstFail : 0);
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
    [problem, language, sourceCode, customInput, pushToast]
  );

  const handleSubmit = useCallback(async () => {
    if (!problem) return;
    setSubmitting(true);
    setConsoleOpen(true);
    setConsoleTab('verdict');
    try {
      const res = await api.submitJudge({
        problem_code: problem.code,
        language,
        code: sourceCode,
      });
      setSubmitResult(res);
      const firstFail = res.results?.findIndex((r) => r.status !== 'AC' && r.status !== 'OK') ?? -1;
      setActiveCaseIdx(firstFail >= 0 ? firstFail : 0);

      setProblem((prev) =>
        prev
          ? {
              ...prev,
              status: res.verdict === 'AC' ? 'ac' : prev.status === 'ac' ? 'ac' : 'attempted',
              last_verdict: res.verdict === 'AC' || prev.status === 'ac' ? 'AC' : res.verdict,
            }
          : prev
      );
      if (res.verdict === 'AC') {
        const memLabel = formatMemoryKb(res.memory_kb);
        const timeLabel = formatRuntimeForLanguage(res.runtime_ms, language);
        pushToast({
          kind: 'success',
          title: `Accepted (${res.passed_count}/${res.total_count} test)`,
          description: memLabel
            ? `Thời gian: ${timeLabel} · Bộ nhớ: ${memLabel}`
            : `Thời gian chạy: ${timeLabel}`,
        });
      } else {
        const memLabel = formatMemoryKb(res.memory_kb);
        const timeLabel = formatRuntimeForLanguage(res.runtime_ms, language);
        pushToast({
          kind: 'error',
          title: `Kết quả: ${res.verdict} (${res.passed_count}/${res.total_count} test)`,
          description: res.compile_error
            ? 'Có lỗi biên dịch'
            : memLabel
            ? `Thời gian: ${timeLabel} · Bộ nhớ: ${memLabel}`
            : `Thời gian: ${timeLabel} · Đã mở test đầu tiên bị sai bên dưới`,
        });
      }
      loadSubmissions();
    } catch (e) {
      pushToast({
        kind: 'error',
        title: 'Lỗi khi nộp bài',
        description: e instanceof Error ? e.message : 'Không thể kết nối trình chấm',
      });
    } finally {
      setSubmitting(false);
    }
  }, [problem, language, sourceCode, pushToast, loadSubmissions]);

  const handleInspectSubmission = async (sub: SubmissionSummary) => {
    try {
      const full = await api.getSubmission(sub.id);
      setSelectedSub(full);
      const subLang = normalizeJudgeLanguage(full.language);
      if (problem && subLang && isValidLangForProblem(problem, subLang)) {
        if (subLang !== language) {
          flushCodeDraft(problem.code, language, sourceCode);
        }
        setLanguage(subLang);
      }
      if (full.code) {
        setSourceCode(full.code);
      }
      if (full.results?.length) {
        setSubmitResult({
          submission_id: full.id,
          verdict: full.verdict,
          passed_count: full.passed_count,
          total_count: full.total_count,
          runtime_ms: full.runtime_ms,
          memory_kb: full.memory_kb,
          compile_error: full.compile_error,
          results: full.results,
        });
        const firstFail = full.results.findIndex((r) => r.status !== 'AC' && r.status !== 'OK');
        setActiveCaseIdx(firstFail >= 0 ? firstFail : 0);
        setConsoleOpen(true);
        setConsoleTab('verdict');
      }
      pushToast({
        kind: 'info',
        title: `Đã nạp bài nộp #${full.id}`,
        description: `Trạng thái: ${full.verdict} (${full.passed_count}/${full.total_count})`,
      });
    } catch (e) {
      pushToast({
        kind: 'error',
        title: 'Không thể mở chi tiết bài nộp',
        description: e instanceof Error ? e.message : undefined,
      });
    }
  };

  const filteredDrawerItems = useMemo(() => {
    const q = drawerQuery.trim().toLowerCase();
    if (!q) return drawerItems;
    return drawerItems.filter(
      (item) =>
        item.code.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.topic.toLowerCase().includes(q)
    );
  }, [drawerItems, drawerQuery]);

  if (loading) {
    return (
      <div className="p-6 max-w-5xl mx-auto w-full space-y-4">
        <SkeletonCard lines={4} />
        <SkeletonCard lines={6} />
      </div>
    );
  }

  if (error || !problem) {
    return (
      <div className="p-6 max-w-3xl mx-auto w-full">
        <ErrorBanner
          title="Không thể tải bài tập"
          message={error ?? 'Không tìm thấy bài tập'}
          onRetry={loadProblem}
        />
      </div>
    );
  }

  const backListHref = preservedQuery
    ? `/practice${preservedQuery}`
    : `/practice?subject=${problem.subject}`;

  const activeVerdict = submitResult?.verdict ?? problem.last_verdict ?? null;

  return (
    <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
      {/* Slide-Over Quick Problem Drawer */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-slate-950/45 backdrop-blur-[1px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <aside className="w-96 max-w-[90vw] h-full bg-surface-light dark:bg-surface-dark border-r border-slate-200 dark:border-[#30363D] flex flex-col shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-200/80 dark:border-[#30363D] flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <p className="section-label">Danh sách bài tập</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums-mono">
                  {filteredDrawerItems.length} bài · {(navSubject || problem.subject).toUpperCase()}
                  {navTopic ? ` · ${navTopic}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-recessed-light dark:hover:bg-recessed-dark shrink-0"
                aria-label="Đóng danh sách bài"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-200/70 dark:border-[#30363D] shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  type="text"
                  value={drawerQuery}
                  onChange={(e) => setDrawerQuery(e.target.value)}
                  placeholder="Lọc theo mã bài, tên bài..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark text-slate-900 dark:text-[#F0F6FC] placeholder:text-slate-400 focus:outline-none focus:border-accent"
                />
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-200/60 dark:divide-[#30363D]/70">
              {drawerLoading ? (
                <div className="p-4 space-y-2 animate-pulse">
                  {Array.from({ length: 8 }).map((_, idx) => (
                    <div key={idx} className="h-9 rounded bg-slate-200/60 dark:bg-[#21262D]" />
                  ))}
                </div>
              ) : filteredDrawerItems.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Không tìm thấy bài tập phù hợp.
                </div>
              ) : (
                filteredDrawerItems.map((item) => {
                  const isCurrent = item.code === problem.code;
                  const tone = getProblemRowTone(item.status);
                  return (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => navigateToProblem(item.code)}
                      className={`w-full px-3 py-2.5 text-left flex items-center gap-2.5 transition-colors ${tone.rowClass} ${tone.firstCellClass} ${
                        isCurrent ? 'ring-1 ring-inset ring-accent/50 font-semibold' : ''
                      }`}
                    >
                      <div className="w-11 shrink-0">
                        <ProblemStatusBadge status={item.status} lastVerdict={item.last_verdict} size="xs" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="tabular-nums-mono text-xs font-semibold text-accent dark:text-blue-400 shrink-0">
                            {item.code}
                          </span>
                          <span className="text-xs text-slate-900 dark:text-[#F0F6FC] truncate">
                            {item.title}
                          </span>
                        </div>
                      </div>
                      <div className="shrink-0">
                        <DifficultyBadge difficulty={item.difficulty} />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Distraction-Free Focus Workspace Toolbar */}
      <div
        role="toolbar"
        aria-label="Thanh điều khiển bài tập"
        className="min-h-[48px] px-3 py-1.5 border-b border-slate-200/80 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark flex flex-wrap items-center justify-between gap-2 shrink-0"
      >
        {/* Left: Home + Back to List + Problem Picker Drawer Trigger */}
        <div role="group" aria-label="Điều hướng danh sách" className="flex items-center gap-1.5 min-w-0 flex-1">
          <Link
            to="/"
            className="btn-ghost p-1.5 text-xs shrink-0"
            title="Về Menu chính"
            aria-label="Về Menu chính"
          >
            <Home className="w-4 h-4" aria-hidden="true" />
          </Link>

          <Link
            to={backListHref}
            className="btn-ghost px-2 py-1 text-xs shrink-0"
            title="Quay lại danh sách bài tập"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Danh sách</span>
          </Link>

          <span role="separator" aria-orientation="vertical" className="h-4 w-px bg-slate-200 dark:bg-[#30363D] shrink-0" />

          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            aria-expanded={drawerOpen}
            aria-pressed={drawerOpen}
            className="inline-flex items-center gap-2 px-2 py-1 rounded-md hover:bg-recessed-light dark:hover:bg-recessed-dark transition-colors min-w-0 text-left"
            title="Mở nhanh danh sách bài tập cùng bộ lọc"
          >
            <List className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            <span className="tabular-nums-mono text-xs font-semibold text-accent dark:text-blue-400 shrink-0">
              {problem.code}
            </span>
            <h1 className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC] truncate">
              {problem.title}
            </h1>
            {problem.problem_index && problem.problem_total ? (
              <span className="hidden xl:inline text-[11px] tabular-nums-mono text-slate-400 shrink-0">
                ({problem.problem_index}/{problem.problem_total})
              </span>
            ) : null}
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
          </button>
        </div>

        {/* Center: Prev Problem + Verdict Status + Run & Submit + Next Problem */}
        <div role="group" aria-label="Chuyển bài và chấm bài" className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!problem.prev_code}
            onClick={() => navigateToProblem(problem.prev_code)}
            className="btn-secondary text-xs py-1.5 px-2.5"
            title={problem.prev_code ? `Bài trước: ${problem.prev_code} (Alt+←)` : 'Đã ở bài đầu tiên'}
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden md:inline">Bài trước</span>
          </button>

          {/* Status / Verdict Pill in center of runner bar */}
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-md border border-slate-200/80 dark:border-[#30363D] bg-recessed-light/70 dark:bg-recessed-dark/70">
            {activeVerdict ? (
              <>
                <VerdictBadge verdict={activeVerdict} size="xs" />
                {submitResult && (
                  <span className="hidden lg:inline tabular-nums-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {submitResult.passed_count}/{submitResult.total_count}
                  </span>
                )}
              </>
            ) : (
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 px-0.5">
                Chưa nộp
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={running || submitting}
            onClick={() => handleRun(consoleTab === 'custom')}
            className="btn-secondary text-xs py-1.5 px-3"
            title="Chạy thử mẫu (Ctrl+Enter)"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{running ? 'Đang chạy...' : 'Chạy thử'}</span>
            <kbd className="kbd-badge hidden xl:inline-flex ml-0.5 text-[10px]">Ctrl↵</kbd>
          </button>

          <button
            type="button"
            disabled={running || submitting}
            onClick={handleSubmit}
            className="btn-primary text-xs py-1.5 px-3"
            title="Nộp bài chấm toàn bộ test (Ctrl+Shift+Enter)"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{submitting ? 'Đang chấm...' : 'Nộp bài'}</span>
            <kbd className="hidden xl:inline-flex ml-0.5 px-1 py-0.5 text-[10px] font-mono rounded bg-white/15 text-white/90">
              Ctrl⇧↵
            </kbd>
          </button>

          {submitResult?.verdict === 'AC' && problem.next_code ? (
            <button
              type="button"
              onClick={() => navigateToProblem(problem.next_code)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-hairline transition-colors"
              title={`Chuyển ngay sang bài tiếp theo: ${problem.next_code} (Alt+→)`}
            >
              <span>Bài tiếp</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!problem.next_code}
              onClick={() => navigateToProblem(problem.next_code)}
              className="btn-secondary text-xs py-1.5 px-2.5"
              title={problem.next_code ? `Bài sau: ${problem.next_code} (Alt+→)` : 'Đã ở bài cuối cùng'}
            >
              <span className="hidden md:inline">Bài sau</span>
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Right: Command Palette & Theme Toggle */}
        <div role="group" aria-label="Tiện ích" className="flex items-center gap-1 shrink-0">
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
            {theme === 'dark' ? (
              <Sun className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Split Pane Body */}
      <HorizontalSplitPane
        storageKey="stcode:split:problem-h"
        defaultLeftPct={46}
        minLeftPct={28}
        maxLeftPct={68}
        left={
          <>
            {/* Left Tabs */}
            <div className="flex items-center gap-1 px-3 pt-2 border-b border-slate-200/80 dark:border-[#30363D] bg-recessed-light/60 dark:bg-recessed-dark/60 shrink-0">
              {[
                { id: 'statement' as const, label: 'Đề bài', icon: FileCode2 },
                { id: 'solution' as const, label: 'Lời giải tham khảo', icon: Eye },
                { id: 'history' as const, label: 'Lịch sử nộp bài', icon: History },
              ].map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLeftTab(id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
                    leftTab === id
                      ? 'border-accent text-accent dark:text-blue-400 bg-surface-light dark:bg-surface-dark rounded-t'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>

            {/* Left Tab Content */}
            <div className="flex-1 min-h-0 overflow-y-auto p-5 select-text">
              {leftTab === 'statement' && (
                <ProblemStatementView
                  problem={problem}
                  activeLanguage={language}
                  showHints
                  showSolution
                  onInsertFixedMain={(fixedCode) => {
                    const trimmedMain = fixedCode.trim();
                    if (!trimmedMain) return;
                    if (!sourceCode.trim()) {
                      setSourceCode(trimmedMain + '\n');
                      pushToast({
                        kind: 'info',
                        title: 'Đã chèn hàm main có sẵn vào trình soạn thảo',
                      });
                    } else if (sourceCode.includes(trimmedMain)) {
                      pushToast({
                        kind: 'info',
                        title: 'Hàm main có sẵn đã có trong trình soạn thảo',
                      });
                    } else {
                      setSourceCode(`${sourceCode.trimEnd()}\n\n${trimmedMain}\n`);
                      pushToast({
                        kind: 'info',
                        title: 'Đã ghép hàm main có sẵn vào cuối trình soạn thảo',
                      });
                    }
                  }}
                  onLoadSolution={(sol) => {
                    if (problem.subject === 'dsa') {
                      const refLang = normalizeJudgeLanguage(problem.reference_lang) ?? 'cpp';
                      if (isValidLangForProblem(problem, refLang) && refLang !== language) {
                        flushCodeDraft(problem.code, language, sourceCode);
                        setLanguage(refLang);
                      }
                    }
                    setSourceCode(sol);
                    pushToast({
                      kind: 'info',
                      title: 'Đã nạp lời giải mẫu vào trình soạn thảo',
                    });
                  }}
                />
              )}

              {leftTab === 'solution' && (
                <div className="space-y-4">
                  {!problem.reference_solution ? (
                    <EmptyState
                      icon={<EyeOff className="w-5 h-5" />}
                      title="Chưa có lời giải tham khảo"
                      description="Bài tập này chưa có lời giải mẫu đi kèm trong cơ sở dữ liệu."
                    />
                  ) : (
                    <ReferenceSolutionView
                      problem={problem}
                      activeLanguage={language}
                      onLoadSolution={(sol) => {
                        if (problem.subject === 'dsa') {
                          const refLang = normalizeJudgeLanguage(problem.reference_lang) ?? 'cpp';
                          if (isValidLangForProblem(problem, refLang) && refLang !== language) {
                            flushCodeDraft(problem.code, language, sourceCode);
                            setLanguage(refLang);
                          }
                        }
                        setSourceCode(sol);
                        pushToast({
                          kind: 'info',
                          title: 'Đã chép lời giải vào trình soạn thảo',
                        });
                      }}
                    />
                  )}
                </div>
              )}

              {leftTab === 'history' && (
                <div className="space-y-3">
                  {loadingSubs ? (
                    <SkeletonCard lines={4} />
                  ) : submissions.length === 0 ? (
                    <EmptyState
                      icon={<History className="w-5 h-5" />}
                      title="Chưa có lịch sử nộp bài"
                      description="Nhấn Nộp bài (Ctrl+Shift+Enter) để lưu và chấm bài tập này."
                    />
                  ) : (
                    <div className="divide-y divide-slate-200/80 dark:divide-[#30363D] border border-slate-200/80 dark:border-[#30363D] rounded-lg overflow-hidden">
                      {submissions.map((sub) => (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => handleInspectSubmission(sub)}
                          className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors ${
                            selectedSub?.id === sub.id
                              ? 'bg-accent/10 dark:bg-blue-500/15'
                              : 'hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.02]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <VerdictBadge verdict={sub.verdict} size="xs" />
                            <span className="tabular-nums-mono text-xs font-medium text-slate-700 dark:text-slate-300">
                              {sub.passed_count}/{sub.total_count}
                            </span>
                            <span className="text-xs text-slate-500 dark:text-slate-400">
                              {formatLanguageLabel(sub.language)}
                            </span>
                            <span className="tabular-nums-mono text-[11px] text-slate-400 truncate">
                              {formatSubmissionTimestamp(sub.created_at)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2.5 text-xs tabular-nums-mono text-slate-500 dark:text-slate-400 shrink-0">
                            <span className="text-slate-700 dark:text-slate-300">
                              {formatRuntimeForLanguage(sub.runtime_ms, sub.language)}
                            </span>
                            {formatMemoryKb(sub.memory_kb) && (
                              <span>{formatMemoryKb(sub.memory_kb)}</span>
                            )}
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark text-[11px] font-sans font-medium text-slate-600 dark:text-slate-300">
                              <Terminal className="w-3 h-3 text-slate-400" aria-hidden="true" />
                              Mã
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        }
        right={
          <CodeRunnerPanel
            problem={problem}
            language={language}
            onLanguageChange={handleLanguageChange}
            sourceCode={sourceCode}
            onSourceCodeChange={setSourceCode}
            onResetTemplate={() => {
              setSourceCode(getStarterTemplate(problem, language));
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
            splitStorageKey="stcode:split:problem-v"
          />
        }
      />
    </div>
  );
}
