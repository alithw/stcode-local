import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Check,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  History,
  Play,
  Send,
} from 'lucide-react';
import { api } from '../api/client';
import { useToast } from '../contexts/ToastContext';
import type {
  JudgeLanguage,
  JudgeRunResponse,
  JudgeSubmitResponse,
  ProblemDetail,
  SubmissionSummary,
} from '../types/api';
import { EmptyState, ErrorBanner, SkeletonCard } from '../components/EmptyState';
import { StatusIcon, VerdictBadge } from '../components/VerdictBadge';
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

type LeftTab = 'statement' | 'solution' | 'history';

export function ProblemWorkspacePage() {
  const { code = '' } = useParams();
  const { pushToast } = useToast();

  const [problem, setProblem] = useState<ProblemDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [language, setLanguage] = useState<JudgeLanguage>('python');
  const [sourceCode, setSourceCode] = useState('');
  const [leftTab, setLeftTab] = useState<LeftTab>('statement');
  const [solutionRevealed, setSolutionRevealed] = useState(false);

  const [submissions, setSubmissions] = useState<SubmissionSummary[]>([]);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [selectedSub, setSelectedSub] = useState<SubmissionSummary | null>(null);

  // Runner console state
  const [consoleOpen, setConsoleOpen] = useState(true);
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>('samples');
  const [customInput, setCustomInput] = useState('');
  const [running, setRunning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [runResult, setRunResult] = useState<JudgeRunResponse | null>(null);
  const [submitResult, setSubmitResult] = useState<JudgeSubmitResponse | null>(null);
  const [activeCaseIdx, setActiveCaseIdx] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadProblem = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSolutionRevealed(false);
    setRunResult(null);
    setSubmitResult(null);
    setSelectedSub(null);
    try {
      const data = await api.getProblem(code);
      setProblem(data);

      let defaultLang: JudgeLanguage = 'python';
      if (data.subject === 'java') defaultLang = 'java';
      else if (data.subject === 'sql') {
        const dialects = parseSupportedDialects(data);
        defaultLang = dialects.includes('tsql') ? 'tsql' : (dialects[0] ?? 'tsql');
      }
      setLanguage(defaultLang);

      const saved = localStorage.getItem(codeStorageKey(data.code, defaultLang));
      setSourceCode(saved !== null ? saved : getStarterTemplate(data, defaultLang));

      const firstSample = (data.test_cases ?? []).find((t) => t.is_sample) ?? data.test_cases?.[0];
      setCustomInput(firstSample?.input_data ?? '');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể tải đề bài');
    } finally {
      setLoading(false);
    }
  }, [code]);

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

  // Auto-save source code to localStorage
  useEffect(() => {
    if (!problem) return;
    const id = window.setTimeout(() => {
      try {
        localStorage.setItem(codeStorageKey(problem.code, language), sourceCode);
      } catch {
        // ignore quota errors
      }
    }, 250);
    return () => window.clearTimeout(id);
  }, [problem, language, sourceCode]);

  const handleLanguageChange = (nextLang: JudgeLanguage) => {
    if (!problem) return;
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
      setActiveCaseIdx(0);
      try {
        const res = await api.runJudge({
          problem_code: problem.code,
          language,
          code: sourceCode,
          ...(useCustom && problem.subject !== 'sql' ? { custom_input: customInput } : {}),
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
    [problem, language, sourceCode, customInput, pushToast]
  );

  const handleSubmit = useCallback(async () => {
    if (!problem) return;
    setSubmitting(true);
    setConsoleOpen(true);
    setConsoleTab('verdict');
    setActiveCaseIdx(0);
    try {
      const res = await api.submitJudge({
        problem_code: problem.code,
        language,
        code: sourceCode,
      });
      setSubmitResult(res);
      setProblem((prev) =>
        prev
          ? {
              ...prev,
              status: res.verdict === 'AC' ? 'ac' : prev.status === 'ac' ? 'ac' : 'attempted',
            }
          : prev
      );
      if (res.verdict === 'AC') {
        pushToast({
          kind: 'success',
          title: `Accepted (${res.passed_count}/${res.total_count} test)`,
          description: `Thời gian chạy: ${res.runtime_ms} ms`,
        });
      } else {
        pushToast({
          kind: 'error',
          title: `Kết quả: ${res.verdict} (${res.passed_count}/${res.total_count} test)`,
          description: res.compile_error ? 'Có lỗi biên dịch' : 'Kiểm tra chi tiết test sai bên dưới',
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

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore
    }
  };

  const handleInspectSubmission = async (sub: SubmissionSummary) => {
    try {
      const full = await api.getSubmission(sub.id);
      setSelectedSub(full);
      if (full.code) {
        setSourceCode(full.code);
      }
      if (
        full.language === 'python' ||
        full.language === 'java' ||
        full.language === 'tsql' ||
        full.language === 'mysql'
      ) {
        setLanguage(full.language);
      }
      if (full.results?.length) {
        setSubmitResult({
          submission_id: full.id,
          verdict: full.verdict,
          passed_count: full.passed_count,
          total_count: full.total_count,
          runtime_ms: full.runtime_ms,
          compile_error: full.compile_error,
          results: full.results,
        });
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

  return (
    <div className="h-[calc(100vh-3.5rem)] overflow-hidden flex flex-col">
      {/* Compact Workspace Toolbar */}
      <div className="h-11 px-3 border-b border-slate-200/80 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            to={`/practice?subject=${problem.subject}`}
            className="btn-ghost px-2 py-1 text-xs shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Danh sách
          </Link>
          <span className="h-4 w-px bg-slate-200 dark:bg-[#30363D]" />
          <StatusIcon status={problem.status} />
          <span className="tabular-nums-mono text-xs font-semibold text-accent dark:text-blue-400 shrink-0">
            {problem.code}
          </span>
          <h1 className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC] truncate">
            {problem.title}
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={running || submitting}
            onClick={() => handleRun(consoleTab === 'custom')}
            className="btn-secondary text-xs py-1.5 px-3"
            title="Chạy thử mẫu (Ctrl+Enter)"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Đang chạy...' : 'Chạy thử'}</span>
            <kbd className="kbd-badge hidden md:inline-flex ml-1 text-[10px]">Ctrl↵</kbd>
          </button>

          <button
            type="button"
            disabled={running || submitting}
            onClick={handleSubmit}
            className="btn-primary text-xs py-1.5 px-3"
            title="Nộp bài chấm toàn bộ test (Ctrl+Shift+Enter)"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{submitting ? 'Đang chấm...' : 'Nộp bài'}</span>
            <kbd className="hidden md:inline-flex ml-1 px-1 py-0.5 text-[10px] font-mono rounded bg-white/15 text-white/90">
              Ctrl⇧↵
            </kbd>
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
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
            </div>

            {/* Left Tab Content */}
            <div className="flex-1 min-h-0 overflow-y-auto p-5 select-text">
              {leftTab === 'statement' && (
                <ProblemStatementView problem={problem} activeLanguage={language} showHints />
              )}

              {leftTab === 'solution' && (
                <div className="space-y-4">
                  {!problem.reference_solution ? (
                    <EmptyState
                      icon={<EyeOff className="w-5 h-5" />}
                      title="Chưa có lời giải tham khảo"
                      description="Bài tập này chưa có lời giải mẫu đi kèm trong cơ sở dữ liệu."
                    />
                  ) : !solutionRevealed ? (
                    <div className="relative rounded-lg border border-slate-200 dark:border-[#30363D] overflow-hidden p-6">
                      <pre className="font-mono text-xs select-none blur-md opacity-45 pointer-events-none max-h-64 overflow-hidden">
                        {problem.reference_solution}
                      </pre>
                      <div className="absolute inset-0 flex flex-col items-center justify-center bg-surface-light/70 dark:bg-surface-dark/70 backdrop-blur-[2px] p-4 text-center">
                        <EyeOff className="w-6 h-6 text-slate-400 mb-2" />
                        <p className="text-sm font-semibold text-slate-900 dark:text-[#F0F6FC]">
                          Lời giải tham khảo đang được ẩn
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs">
                          Hãy tự suy nghĩ và cài đặt trước khi xem lời giải để ghi nhớ tốt hơn.
                        </p>
                        <button
                          type="button"
                          onClick={() => setSolutionRevealed(true)}
                          className="btn-primary text-xs mt-4"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Hiện lời giải tham khảo
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono text-slate-500 dark:text-slate-400 uppercase">
                          Ngôn ngữ: {problem.reference_lang || problem.subject}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleCopy('ref-sol', problem.reference_solution || '')}
                            className="btn-secondary text-xs py-1 px-2.5"
                          >
                            {copiedId === 'ref-sol' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            Sao chép
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSourceCode(problem.reference_solution || '');
                              pushToast({
                                kind: 'info',
                                title: 'Đã chép lời giải vào trình soạn thảo',
                              });
                            }}
                            className="btn-primary text-xs py-1 px-2.5"
                          >
                            Nạp vào Editor
                          </button>
                          <button
                            type="button"
                            onClick={() => setSolutionRevealed(false)}
                            className="btn-ghost text-xs py-1 px-2"
                          >
                            Ẩn
                          </button>
                        </div>
                      </div>
                      <pre className="p-4 rounded-lg border border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark font-mono text-xs leading-relaxed overflow-x-auto text-slate-800 dark:text-slate-200">
                        <HighlightedCode
                          code={problem.reference_solution}
                          language={problem.reference_lang || problem.subject}
                          hintLanguage={problem.subject}
                        />
                      </pre>
                    </div>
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
                              {sub.passed_count}/{sub.total_count} test
                            </span>
                            <span className="font-mono text-[11px] uppercase text-slate-400">
                              {sub.language}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 text-xs tabular-nums-mono text-slate-500 dark:text-slate-400 shrink-0">
                            <span>{sub.runtime_ms} ms</span>
                            <span>
                              {new Date(sub.created_at).toLocaleString('vi-VN', {
                                day: '2-digit',
                                month: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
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
              pushToast({ kind: 'info', title: 'Đã khôi phục mã mẫu mặc định' });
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
