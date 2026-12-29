import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Clock, Cpu, FileCode2, FolderOpen, Play, Send, Terminal, Trash2 } from 'lucide-react';
import { parseDatasetSchema } from '../api/client';
import { useToast } from '../contexts/ToastContext';
import { formatMemoryKb, formatRuntimeMs, formatRuntimeSec } from '../lib/codeExplanation';
import { CodeEditor } from './CodeEditor';
import type { MonacoEditorLanguage } from '../lib/monacoSetup';
import type {
  JudgeLanguage,
  JudgeRunResponse,
  JudgeSubmitResponse,
  JudgeTestResult,
  ProblemDetail,
  SqlDialect,
} from '../types/api';
import { CodeDiffViewer } from './CodeDiffViewer';
import { SqlResultGrid } from './SqlResultGrid';
import { VerdictBadge } from './VerdictBadge';
import { VerticalEditorSplit } from './ResizableSplitPane';

export type ConsoleTab = 'samples' | 'custom' | 'verdict';

export interface LanguageMeta {
  id: JudgeLanguage;
  label: string;
  shortLabel: string;
  monaco: MonacoEditorLanguage;
  fileAccept: string;
}

export const LANGUAGE_META: Record<JudgeLanguage, LanguageMeta> = {
  cpp: {
    id: 'cpp',
    label: 'C++17 (G++)',
    shortLabel: 'C++17',
    monaco: 'cpp',
    fileAccept: '.cpp,.cc,.cxx,.hpp,.hh,.h,.txt,text/x-c++src,text/plain',
  },
  c: {
    id: 'c',
    label: 'C11 (GCC)',
    shortLabel: 'C11',
    monaco: 'c',
    fileAccept: '.c,.h,.txt,text/x-csrc,text/plain',
  },
  python: {
    id: 'python',
    label: 'Python 3',
    shortLabel: 'Python 3',
    monaco: 'python',
    fileAccept: '.py,.txt,text/x-python,text/plain',
  },
  java: {
    id: 'java',
    label: 'Java 17',
    shortLabel: 'Java',
    monaco: 'java',
    fileAccept: '.java,.txt,text/x-java-source,text/plain',
  },
  javascript: {
    id: 'javascript',
    label: 'JavaScript (Node)',
    shortLabel: 'JavaScript',
    monaco: 'javascript',
    fileAccept: '.js,.mjs,.cjs,.txt,text/javascript,text/plain',
  },
  go: {
    id: 'go',
    label: 'Go',
    shortLabel: 'Go',
    monaco: 'go',
    fileAccept: '.go,.txt,text/plain',
  },
  rust: {
    id: 'rust',
    label: 'Rust',
    shortLabel: 'Rust',
    monaco: 'rust',
    fileAccept: '.rs,.txt,text/plain',
  },
  tsql: {
    id: 'tsql',
    label: 'T-SQL (SQL Server)',
    shortLabel: 'T-SQL',
    monaco: 'sql',
    fileAccept: '.sql,.txt,application/sql,text/plain',
  },
  mysql: {
    id: 'mysql',
    label: 'MySQL (MariaDB)',
    shortLabel: 'MySQL',
    monaco: 'sql',
    fileAccept: '.sql,.txt,application/sql,text/plain',
  },
};

export const DEFAULT_DSA_LANGUAGES: JudgeLanguage[] = [
  'cpp',
  'c',
  'python',
  'java',
  'javascript',
  'go',
  'rust',
];

export function normalizeJudgeLanguage(raw?: string | null): JudgeLanguage | null {
  if (!raw) return null;
  const norm = raw.trim().toLowerCase();
  if (norm === 'c') return 'c';
  if (norm === 'cpp' || norm === 'c++' || norm === 'cxx' || norm === 'cc') return 'cpp';
  if (norm === 'python' || norm === 'python3' || norm === 'py') return 'python';
  if (norm === 'java') return 'java';
  if (norm === 'javascript' || norm === 'js' || norm === 'node' || norm === 'nodejs') {
    return 'javascript';
  }
  if (norm === 'go' || norm === 'golang') return 'go';
  if (norm === 'rust' || norm === 'rs') return 'rust';
  if (norm === 'tsql' || norm === 't-sql') return 'tsql';
  if (norm === 'mysql' || norm === 'mariadb') return 'mysql';
  return null;
}

export function getAllowedLanguages(problem: ProblemDetail): JudgeLanguage[] {
  if (Array.isArray(problem.allowed_languages) && problem.allowed_languages.length > 0) {
    const unique: JudgeLanguage[] = [];
    for (const raw of problem.allowed_languages) {
      const normalized = normalizeJudgeLanguage(raw);
      if (normalized && !unique.includes(normalized)) {
        unique.push(normalized);
      }
    }
    if (unique.length > 0) return unique;
  }
  if (problem.subject === 'dsa') return [...DEFAULT_DSA_LANGUAGES];
  if (problem.subject === 'java') return ['java'];
  if (problem.subject === 'sql') return parseSupportedDialects(problem);
  return ['python'];
}

export function codeStorageKey(code: string, lang: JudgeLanguage): string {
  return `stcode:code:${code}:${lang}`;
}

export function parseSupportedDialects(problem: ProblemDetail): SqlDialect[] {
  if (Array.isArray(problem.supported_dialects) && problem.supported_dialects.length > 0) {
    return problem.supported_dialects;
  }
  if (problem.supported_dialects_json) {
    try {
      const parsed = JSON.parse(problem.supported_dialects_json);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      // fallback
    }
  }
  return ['tsql', 'mysql'];
}

// Clean empty editor by default — no forced boilerplate or setup templates
export function getStarterTemplate(_problem: ProblemDetail, _language: JudgeLanguage): string {
  return '';
}

export function getOptionalStarterCode(problem: ProblemDetail): string | null {
  return problem.starter_code?.trim() ? problem.starter_code : null;
}

export function SqlExpectedOrPre({ raw, isSql }: { raw: string; isSql: boolean }) {
  if (isSql && raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.columns) && Array.isArray(parsed?.rows)) {
        return (
          <div className="border border-slate-200/70 dark:border-[#30363D] rounded overflow-hidden">
            <SqlResultGrid columns={parsed.columns} rows={parsed.rows} maxHeightClass="max-h-48" />
          </div>
        );
      }
    } catch {
      // fall through to pre
    }
  }
  return (
    <pre className="font-mono text-xs whitespace-pre-wrap break-words bg-canvas-light dark:bg-canvas-dark p-2 rounded border border-slate-200/60 dark:border-[#30363D] max-h-48 overflow-auto">
      {raw || '(trống)'}
    </pre>
  );
}

export function JudgeResultPanel({
  verdict,
  runtimeMs,
  memoryKb,
  timeLimitMs,
  memoryLimitMb,
  passedCount,
  totalCount,
  compileError,
  results,
  activeCaseIdx,
  setActiveCaseIdx,
  isSql,
  onLoadToCustomInput,
}: {
  verdict: string;
  runtimeMs: number;
  memoryKb?: number | null;
  timeLimitMs?: number;
  memoryLimitMb?: number;
  passedCount?: number;
  totalCount?: number;
  compileError?: string | null;
  results: JudgeTestResult[];
  activeCaseIdx: number;
  setActiveCaseIdx: React.Dispatch<React.SetStateAction<number>>;
  isSql: boolean;
  onLoadToCustomInput?: (input: string) => void;
}) {
  const safeIdx = Math.min(activeCaseIdx, Math.max(0, (results?.length ?? 1) - 1));
  const active = results?.[safeIdx];
  const formattedTotalMem = formatMemoryKb(memoryKb);
  const formattedActiveMem = formatMemoryKb(active?.memory_kb);

  return (
    <div className="space-y-3">
      {/* Header summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70 dark:border-[#30363D]">
        <div className="flex items-center gap-2.5">
          <VerdictBadge verdict={verdict} />
          {passedCount !== undefined && totalCount !== undefined && (
            <span className="text-xs font-medium tabular-nums-mono text-slate-700 dark:text-slate-300">
              Đạt {passedCount} / {totalCount} test
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums-mono text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>
              {isSql ? formatRuntimeMs(runtimeMs) : formatRuntimeSec(runtimeMs)}
              {timeLimitMs
                ? ` / ${isSql ? formatRuntimeMs(timeLimitMs) : formatRuntimeSec(timeLimitMs)}`
                : ''}
            </span>
          </span>
          {!isSql && (formattedTotalMem || memoryLimitMb) && (
            <span className="inline-flex items-center gap-1">
              <Cpu className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
              <span>
                {formattedTotalMem ?? '—'}
                {memoryLimitMb ? ` / ${memoryLimitMb} MB` : ''}
              </span>
            </span>
          )}
        </div>
      </div>

      {compileError && (
        <div className="p-3 rounded-md border border-amber-300/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10">
          <p className="text-xs font-semibold text-amber-800 dark:text-amber-300 mb-1">
            Lỗi biên dịch / Cú pháp
          </p>
          <pre className="font-mono text-xs text-amber-900 dark:text-amber-200 whitespace-pre-wrap break-words max-h-40 overflow-auto">
            {compileError}
          </pre>
        </div>
      )}

      {/* Case pills */}
      {results && results.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {results.map((r, i) => (
              <button
                key={r.idx ?? i}
                type="button"
                onClick={() => setActiveCaseIdx(i)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-mono border transition-colors ${
                  safeIdx === i
                    ? 'border-accent bg-accent/10 dark:bg-blue-500/15 text-slate-900 dark:text-white'
                    : 'border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark text-slate-600 dark:text-slate-400'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    r.status === 'AC' || r.status === 'OK'
                      ? 'bg-emerald-500'
                      : r.status === 'MLE'
                      ? 'bg-purple-500'
                      : r.status === 'TLE' || r.status === 'CE'
                      ? 'bg-amber-500'
                      : 'bg-rose-500'
                  }`}
                />
                Test #{r.idx ?? i + 1}
              </button>
            ))}
          </div>

          {active && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <VerdictBadge verdict={active.status} size="xs" />
                {active.runtime_ms !== undefined && (
                  <span className="inline-flex items-center gap-1 tabular-nums-mono text-slate-500 dark:text-slate-400">
                    <Clock className="w-3 h-3 text-slate-400" aria-hidden="true" />
                    {isSql ? formatRuntimeMs(active.runtime_ms) : formatRuntimeSec(active.runtime_ms)}
                  </span>
                )}
                {!isSql && formattedActiveMem && (
                  <span className="inline-flex items-center gap-1 tabular-nums-mono text-slate-500 dark:text-slate-400">
                    <Cpu className="w-3 h-3 text-slate-400" aria-hidden="true" />
                    {formattedActiveMem}
                  </span>
                )}
              </div>

              {active.error && (
                <pre className="p-2.5 rounded border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 font-mono text-xs text-rose-800 dark:text-rose-300 whitespace-pre-wrap break-words">
                  {active.error}
                </pre>
              )}

              {isSql && active.columns && active.rows ? (
                <div className="space-y-2">
                  <div className="border border-slate-200/80 dark:border-[#30363D] rounded-md overflow-hidden">
                    <div className="px-3 py-1 bg-recessed-light dark:bg-recessed-dark text-[11px] font-semibold text-slate-500">
                      Bảng kết quả thực tế (Actual)
                    </div>
                    <SqlResultGrid
                      columns={active.columns}
                      rows={active.rows}
                      maxHeightClass="max-h-48"
                    />
                  </div>
                  {active.status !== 'AC' && active.expected && (
                    <div className="border border-slate-200/80 dark:border-[#30363D] rounded-md overflow-hidden">
                      <div className="px-3 py-1 bg-recessed-light dark:bg-recessed-dark text-[11px] font-semibold text-slate-500">
                        Bảng kết quả chuẩn (Expected)
                      </div>
                      <SqlExpectedOrPre raw={active.expected} isSql />
                    </div>
                  )}
                </div>
              ) : (
                <>
                  {active.input !== undefined && active.input !== '' && (
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Input
                        </div>
                        {onLoadToCustomInput && (
                          <button
                            type="button"
                            onClick={() => onLoadToCustomInput(active.input ?? '')}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark text-accent dark:text-blue-400 hover:bg-accent/10 dark:hover:bg-blue-500/15 transition-colors"
                          >
                            <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                            Đưa vào Custom Input
                          </button>
                        )}
                      </div>
                      <pre className="p-2 rounded border border-slate-200/80 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark font-mono text-xs max-h-28 overflow-auto whitespace-pre-wrap">
                        {active.input}
                      </pre>
                    </div>
                  )}
                  <CodeDiffViewer expected={active.expected} actual={active.actual} />
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface CodeRunnerPanelProps {
  problem: ProblemDetail;
  language: JudgeLanguage;
  onLanguageChange: (lang: JudgeLanguage) => void;
  sourceCode: string;
  onSourceCodeChange: (code: string) => void;
  onResetTemplate: () => void;
  consoleOpen: boolean;
  onConsoleOpenChange: (open: boolean) => void;
  consoleTab: ConsoleTab;
  onConsoleTabChange: (tab: ConsoleTab) => void;
  customInput: string;
  onCustomInputChange: (val: string) => void;
  running: boolean;
  submitting: boolean;
  runResult: JudgeRunResponse | null;
  submitResult: JudgeSubmitResponse | null;
  activeCaseIdx: number;
  setActiveCaseIdx: React.Dispatch<React.SetStateAction<number>>;
  onRun: (useCustom?: boolean) => void;
  onSubmit: () => void;
  splitStorageKey?: string;
  showRunSubmitButtons?: boolean;
}

export function CodeRunnerPanel({
  problem,
  language,
  onLanguageChange,
  sourceCode,
  onSourceCodeChange,
  onResetTemplate,
  consoleOpen,
  onConsoleOpenChange,
  consoleTab,
  onConsoleTabChange,
  customInput,
  onCustomInputChange,
  running,
  submitting,
  runResult,
  submitResult,
  activeCaseIdx,
  setActiveCaseIdx,
  onRun,
  onSubmit,
  splitStorageKey = 'stcode:split:runner-v',
  showRunSubmitButtons = false,
}: CodeRunnerPanelProps) {
  const { pushToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [draggingFile, setDraggingFile] = useState(false);

  const supportedDialects = parseSupportedDialects(problem);
  const allowedLanguages = getAllowedLanguages(problem);
  const langMeta = LANGUAGE_META[language] ?? LANGUAGE_META.cpp;
  const monacoLanguage = langMeta.monaco;
  const fileAccept = langMeta.fileAccept;
  const starterCodeForCurrentLang =
    problem.subject !== 'dsa' ||
    language === (normalizeJudgeLanguage(problem.reference_lang) ?? 'cpp')
      ? getOptionalStarterCode(problem)
      : null;

  const loadCodeFromFile = async (file: File) => {
    const MAX_CODE_BYTES = 2 * 1024 * 1024;
    if (file.size > MAX_CODE_BYTES) {
      pushToast({
        kind: 'error',
        title: 'File quá lớn',
        description: `Giới hạn tối đa 2 MB (file đã chọn: ${(file.size / (1024 * 1024)).toFixed(1)} MB).`,
      });
      return;
    }
    try {
      const raw = await file.text();
      if (raw.includes('\0')) {
        pushToast({
          kind: 'error',
          title: 'Định dạng file không hợp lệ',
          description: 'Vui lòng chọn file mã nguồn văn bản (.cpp, .c, .py, .java, .js, .go, .rs, .sql, .txt).',
        });
        return;
      }
      // Strip UTF-8 BOM and normalize line endings so Python/Java compilers never choke on \ufeff
      const cleaned = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      onSourceCodeChange(cleaned);
      pushToast({
        kind: 'success',
        title: `Đã mở file ${file.name}`,
        description: `${cleaned.split('\n').length} dòng đã nạp vào trình soạn thảo.`,
      });
    } catch (e) {
      pushToast({
        kind: 'error',
        title: 'Không thể đọc file',
        description: e instanceof Error ? e.message : 'Lỗi đọc file cục bộ',
      });
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input value so re-opening the exact same file after external edits still triggers onChange
    e.target.value = '';
    if (file) {
      void loadCodeFromFile(file);
    }
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!draggingFile) setDraggingFile(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setDraggingFile(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.files?.length) return;
    e.preventDefault();
    setDraggingFile(false);
    const file = e.dataTransfer.files[0];
    if (file) {
      void loadCodeFromFile(file);
    }
  };

  const latestRef = useRef({ consoleTab, onRun, onSubmit });
  latestRef.current = { consoleTab, onRun, onSubmit };

  // Global keyboard shortcuts outside Monaco (Ctrl+Enter run, Ctrl+Shift+Enter submit)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.target instanceof HTMLElement && e.target.closest('.monaco-editor')) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey) latestRef.current.onSubmit();
        else latestRef.current.onRun(latestRef.current.consoleTab === 'custom');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleLoadToCustomInput = (inputVal: string) => {
    onCustomInputChange(inputVal);
    onConsoleTabChange('custom');
    onConsoleOpenChange(true);
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden bg-canvas-light dark:bg-canvas-dark"
    >
      {draggingFile && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-accent/10 dark:bg-blue-500/15 border-2 border-dashed border-accent dark:border-blue-400 backdrop-blur-[1px]">
          <div className="px-4 py-2.5 rounded-lg bg-surface-light dark:bg-surface-dark border border-accent/40 shadow-lg flex items-center gap-2 text-xs font-semibold text-accent dark:text-blue-400">
            <FolderOpen className="w-4 h-4" aria-hidden="true" />
            Thả file mã nguồn vào đây để nạp vào trình soạn thảo
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept={fileAccept}
        onChange={handleFileInputChange}
        className="sr-only"
        aria-label="Mở mã nguồn từ file"
      />

      {/* Editor Header Bar */}
      <div className="h-10 px-3 border-b border-slate-200/80 dark:border-[#30363D] bg-recessed-light/60 dark:bg-recessed-dark/60 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {problem.subject === 'sql' ? (
            <div className="inline-flex items-center p-0.5 rounded bg-surface-light dark:bg-canvas-dark border border-slate-200 dark:border-[#30363D]">
              {(['tsql', 'mysql'] as SqlDialect[]).map((d) => {
                const enabled = supportedDialects.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    disabled={!enabled}
                    onClick={() => onLanguageChange(d)}
                    className={`px-2.5 py-0.5 rounded text-xs font-mono font-medium transition-colors ${
                      language === d
                        ? 'bg-accent text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-40'
                    }`}
                  >
                    {d === 'tsql' ? 'T-SQL (SQL Server)' : 'MySQL (MariaDB)'}
                  </button>
                );
              })}
            </div>
          ) : allowedLanguages.length > 1 ? (
            <select
              aria-label="Chọn ngôn ngữ lập trình"
              value={language}
              onChange={(e) => onLanguageChange(e.target.value as JudgeLanguage)}
              className="branded-select px-2.5 py-1 rounded text-xs font-mono font-semibold bg-surface-light dark:bg-canvas-dark border border-slate-200 dark:border-[#30363D] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-accent cursor-pointer shrink-0"
            >
              {allowedLanguages.map((lang) => (
                <option key={lang} value={lang}>
                  {LANGUAGE_META[lang]?.label ?? lang}
                </option>
              ))}
            </select>
          ) : (
            <span className="px-2.5 py-1 rounded text-xs font-mono font-semibold bg-surface-light dark:bg-canvas-dark border border-slate-200 dark:border-[#30363D] text-slate-700 dark:text-slate-200 shrink-0">
              {problem.subject === 'python'
                ? 'Python 3.13'
                : problem.subject === 'java'
                  ? 'Java 17 (OOP)'
                  : langMeta.label}
            </span>
          )}
          <span className="text-[11px] text-slate-400 hidden xl:inline truncate">
            Tự động lưu cục bộ
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {starterCodeForCurrentLang && !sourceCode.trim() && (
            <button
              type="button"
              onClick={() => onSourceCodeChange(starterCodeForCurrentLang)}
              className="btn-ghost text-xs py-1 px-2 text-accent dark:text-blue-400"
              title="Tùy chọn: chèn khung gợi ý cho người mới"
            >
              <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Khung gợi ý</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-ghost text-xs py-1 px-2"
            title="Mở mã nguồn từ file trên máy (hoặc kéo thả file vào vùng code)"
          >
            <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Mở file</span>
          </button>

          <button
            type="button"
            onClick={onResetTemplate}
            disabled={!sourceCode}
            className="btn-ghost text-xs py-1 px-2 disabled:opacity-40"
            title="Xóa sạch nội dung trình soạn thảo"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Xóa code</span>
          </button>

          {showRunSubmitButtons && (
            <>
              <button
                type="button"
                disabled={running || submitting}
                onClick={() => onRun(consoleTab === 'custom')}
                className="btn-secondary text-xs py-1 px-2.5"
                title="Chạy thử mẫu (Ctrl+Enter)"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{running ? 'Đang chạy...' : 'Chạy thử'}</span>
              </button>

              <button
                type="button"
                disabled={running || submitting}
                onClick={onSubmit}
                className="btn-primary text-xs py-1 px-2.5"
                title="Nộp bài chấm toàn bộ test (Ctrl+Shift+Enter)"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{submitting ? 'Đang chấm...' : 'Nộp bài'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Monaco Editor + Resizable/Collapsible Bottom Console */}
      <VerticalEditorSplit
        storageKey={splitStorageKey}
        defaultBottomPct={40}
        minBottomPx={140}
        maxBottomPct={72}
        isOpen={consoleOpen}
        onToggleOpen={onConsoleOpenChange}
        top={
          <CodeEditor
            language={monacoLanguage}
            languageLabel={langMeta.label}
            value={sourceCode}
            onChange={onSourceCodeChange}
            sqlDialect={language === 'mysql' ? 'mysql' : 'tsql'}
            sqlSchema={
              language === 'tsql' || language === 'mysql'
                ? parseDatasetSchema(problem.sql_dataset?.schema_json)
                : undefined
            }
            onRunShortcut={() => latestRef.current.onRun(latestRef.current.consoleTab === 'custom')}
            onSubmitShortcut={() => latestRef.current.onSubmit()}
          />
        }
        bottomHeader={
          <div className="flex items-center gap-1">
            <Terminal className="w-3.5 h-3.5 text-slate-400 mr-1 shrink-0" />
            {[
              { id: 'samples' as const, label: 'Sample Tests' },
              ...(problem.subject !== 'sql' ? [{ id: 'custom' as const, label: 'Custom Input' }] : []),
              { id: 'verdict' as const, label: 'Submission Verdict' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  onConsoleTabChange(tab.id);
                  onConsoleOpenChange(true);
                }}
                className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                  consoleTab === tab.id
                    ? 'bg-surface-light dark:bg-surface-dark text-slate-900 dark:text-[#F0F6FC] shadow-hairline'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        }
        bottomBody={
          <>
            {consoleTab === 'custom' && problem.subject !== 'sql' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Dữ liệu đầu vào tùy chỉnh (
                    {problem.input_mode === 'file'
                      ? problem.input_filename || 'DATA.in'
                      : problem.input_mode === 'multi_file'
                        ? 'multi-file JSON'
                        : 'stdin'}
                    )
                  </label>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => onRun(true)}
                    className="btn-secondary text-xs py-1 px-2.5 shrink-0"
                  >
                    <Play className="w-3 h-3" />
                    Chạy với Custom Input
                  </button>
                </div>
                <textarea
                  value={customInput}
                  onChange={(e) => onCustomInputChange(e.target.value)}
                  rows={4}
                  placeholder="Nhập dữ liệu test tùy chỉnh..."
                  className="w-full p-2.5 rounded-md border border-slate-200 dark:border-[#30363D] bg-canvas-light dark:bg-canvas-dark font-mono text-xs focus:outline-none focus:border-accent"
                />
                {runResult && (
                  <JudgeResultPanel
                    verdict={runResult.verdict}
                    runtimeMs={runResult.runtime_ms}
                    memoryKb={runResult.memory_kb}
                    timeLimitMs={problem.time_limit_ms}
                    memoryLimitMb={problem.memory_limit_mb}
                    compileError={runResult.compile_error}
                    results={runResult.results}
                    activeCaseIdx={activeCaseIdx}
                    setActiveCaseIdx={setActiveCaseIdx}
                    isSql={false}
                  />
                )}
              </div>
            )}

            {consoleTab === 'samples' && (
              <>
                {running ? (
                  <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    Đang biên dịch và thực thi trên các test mẫu...
                  </div>
                ) : !runResult ? (
                  <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    Nhấn <strong className="text-slate-700 dark:text-slate-200">Chạy thử</strong> (
                    <kbd className="kbd-badge">Ctrl+Enter</kbd>) để kiểm tra trên các test mẫu.
                  </div>
                ) : (
                  <JudgeResultPanel
                    verdict={runResult.verdict}
                    runtimeMs={runResult.runtime_ms}
                    memoryKb={runResult.memory_kb}
                    timeLimitMs={problem.time_limit_ms}
                    memoryLimitMb={problem.memory_limit_mb}
                    compileError={runResult.compile_error}
                    results={runResult.results}
                    activeCaseIdx={activeCaseIdx}
                    setActiveCaseIdx={setActiveCaseIdx}
                    isSql={problem.subject === 'sql'}
                    onLoadToCustomInput={problem.subject !== 'sql' ? handleLoadToCustomInput : undefined}
                  />
                )}
              </>
            )}

            {consoleTab === 'verdict' && (
              <>
                {submitting ? (
                  <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    Đang chấm toàn bộ {problem.test_case_count} test case...
                  </div>
                ) : !submitResult ? (
                  <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    Nhấn <strong className="text-slate-700 dark:text-slate-200">Nộp bài</strong> (
                    <kbd className="kbd-badge">Ctrl+Shift+Enter</kbd>) để chấm toàn bộ bộ test và lưu
                    kết quả.
                  </div>
                ) : (
                  <JudgeResultPanel
                    verdict={submitResult.verdict}
                    runtimeMs={submitResult.runtime_ms}
                    memoryKb={submitResult.memory_kb}
                    timeLimitMs={problem.time_limit_ms}
                    memoryLimitMb={problem.memory_limit_mb}
                    passedCount={submitResult.passed_count}
                    totalCount={submitResult.total_count}
                    compileError={submitResult.compile_error}
                    results={submitResult.results}
                    activeCaseIdx={activeCaseIdx}
                    setActiveCaseIdx={setActiveCaseIdx}
                    isSql={problem.subject === 'sql'}
                    onLoadToCustomInput={problem.subject !== 'sql' ? handleLoadToCustomInput : undefined}
                  />
                )}
              </>
            )}
          </>
        }
      />
    </div>
  );
}
