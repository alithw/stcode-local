import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type * as monacoNs from 'monaco-editor';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Code2,
  Database,
  Eye,
  EyeOff,
  FolderOpen,
  Home,
  Info,
  KeyRound,
  Lightbulb,
  Moon,
  Play,
  Search,
  Sparkles,
  Sun,
  Table2,
  Terminal,
  X,
} from 'lucide-react';
import { api, parseDatasetSchema } from '../api/client';
import { useLayoutControls } from '../components/Layout';
import { useToast } from '../contexts/ToastContext';
import type { SqlDataset, SqlDialect, SqlExecuteResponse } from '../types/api';
import { formatRuntimeSec } from '../lib/codeExplanation';
import { SQL_LAB_CHALLENGES, type SqlLabChallenge } from '../data/sqlLabChallenges';
import { CodeEditor } from '../components/CodeEditor';
import { SqlResultGrid } from '../components/SqlResultGrid';
import { EmptyState, ErrorBanner, SkeletonCard } from '../components/EmptyState';
import { HorizontalSplitPane, VerticalEditorSplit } from '../components/ResizableSplitPane';
import { HighlightedCode } from '../components/HighlightedCode';
import { DifficultyBadge } from '../components/VerdictBadge';

type SqlLabLeftTab = 'tasks' | 'schema';

const DIALECT_HINTS: Record<SqlDialect, { label: string; engine: string; hints: string }> = {
  tsql: {
    label: 'T-SQL',
    engine: 'SQL Server 2025',
    hints:
      'Giới hạn dòng: SELECT TOP 10 ... · Ngày hiện tại: GETDATE() · Nối chuỗi: CONCAT(a, b) hoặc + · Chuỗi Unicode: N\'...\' · Khóa tự tăng: IDENTITY(1,1)',
  },
  mysql: {
    label: 'MySQL',
    engine: 'MariaDB Portable',
    hints:
      'Giới hạn dòng: ... LIMIT 10 · Ngày hiện tại: NOW() / CURDATE() · Nối chuỗi: CONCAT(a, b) · Khóa tự tăng: AUTO_INCREMENT · Nhóm chuỗi: GROUP_CONCAT(...)',
  },
};

const SQL_TYPE_BADGE: Record<SqlLabChallenge['sqlType'], string> = {
  SELECT: 'bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-400 border-blue-200 dark:border-blue-500/30',
  INSERT: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-500/30',
  UPDATE: 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-500/30',
  DELETE: 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-500/30',
};

export function SqlLabPage() {
  const { pushToast } = useToast();
  const { openCommandPalette, theme, toggleTheme } = useLayoutControls();
  const [searchParams, setSearchParams] = useSearchParams();

  const [datasets, setDatasets] = useState<SqlDataset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [dialect, setDialect] = useState<SqlDialect>('tsql');
  const [selectedSlug, setSelectedSlug] = useState<string>(searchParams.get('dataset') || '');
  const [leftTab, setLeftTab] = useState<SqlLabLeftTab>('tasks');
  const [expandedTables, setExpandedTables] = useState<Record<string, boolean>>({});
  const [activeChallengeId, setActiveChallengeId] = useState<string | null>(null);
  const [revealedSamples, setRevealedSamples] = useState<Record<string, boolean>>({});

  const [sql, setSql] = useState<string>('');
  const [executing, setExecuting] = useState(false);
  const [result, setResult] = useState<SqlExecuteResponse | null>(null);
  const [resultOpen, setResultOpen] = useState(true);

  const editorRef = useRef<monacoNs.editor.IStandaloneCodeEditor | null>(null);
  const sqlFileInputRef = useRef<HTMLInputElement | null>(null);

  const handleOpenSqlFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      pushToast({ kind: 'error', title: 'File quá lớn', description: 'Giới hạn tối đa 2 MB.' });
      return;
    }
    try {
      const raw = await file.text();
      if (raw.includes('\0')) {
        pushToast({
          kind: 'error',
          title: 'Định dạng file không hợp lệ',
          description: 'Vui lòng chọn file văn bản (.sql hoặc .txt).',
        });
        return;
      }
      const cleaned = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      setSql(cleaned);
      pushToast({
        kind: 'success',
        title: `Đã mở file ${file.name}`,
        description: `${cleaned.split('\n').length} dòng SQL đã nạp vào trình soạn thảo.`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Không thể đọc file',
        description: err instanceof Error ? err.message : 'Lỗi đọc file cục bộ',
      });
    }
  };
  const stateRef = useRef({ selectedSlug, dialect, sql });
  stateRef.current = { selectedSlug, dialect, sql };

  const loadDatasets = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.getSqlDatasets();
      setDatasets(list);
      const paramSlug = searchParams.get('dataset');
      const initial = list.find((d) => d.slug === paramSlug) ?? list[0];
      if (initial) {
        setSelectedSlug(initial.slug);
        const schema = parseDatasetSchema(initial.schema_json);
        const expanded: Record<string, boolean> = {};
        schema.tables.forEach((t, i) => {
          expanded[t.name] = i < 3;
        });
        setExpandedTables(expanded);
        setSql('');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể tải danh sách SQL Dataset');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDatasets();
  }, []);

  const activeDataset = useMemo(
    () => datasets.find((d) => d.slug === selectedSlug) ?? datasets[0] ?? null,
    [datasets, selectedSlug]
  );

  const schema = useMemo(
    () => parseDatasetSchema(activeDataset?.schema_json),
    [activeDataset?.schema_json]
  );

  const challenges = useMemo(
    () => (activeDataset ? SQL_LAB_CHALLENGES[activeDataset.slug] ?? [] : []),
    [activeDataset]
  );

  const activeChallenge = useMemo(
    () => challenges.find((c) => c.id === activeChallengeId) ?? null,
    [challenges, activeChallengeId]
  );

  const activeChallengeIdx = useMemo(
    () => (activeChallenge ? challenges.findIndex((c) => c.id === activeChallenge.id) : -1),
    [challenges, activeChallenge]
  );

  const handleSelectDataset = (slug: string) => {
    setSelectedSlug(slug);
    setResult(null);
    setActiveChallengeId(null);
    const next = new URLSearchParams(searchParams);
    next.set('dataset', slug);
    setSearchParams(next, { replace: true });

    const ds = datasets.find((d) => d.slug === slug);
    if (ds) {
      const s = parseDatasetSchema(ds.schema_json);
      const expanded: Record<string, boolean> = {};
      s.tables.forEach((t, i) => {
        expanded[t.name] = i < 3;
      });
      setExpandedTables(expanded);
      setSql('');
    }
  };

  const handleDialectChange = (nextDialect: SqlDialect) => {
    setDialect(nextDialect);
    if (activeChallenge && sql === activeChallenge.starterSql[dialect]) {
      setSql(activeChallenge.starterSql[nextDialect]);
      return;
    }
    const trimmed = sql.trim();
    const tsqlMatch = trimmed.match(
      /^((?:\s*--[^\r\n]*\r?\n)*)\s*SELECT\s+TOP\s+(\d+)\s+\*\s+FROM\s+(\w+)\s*;?\s*$/i
    );
    const mysqlMatch = trimmed.match(
      /^((?:\s*--[^\r\n]*\r?\n)*)\s*SELECT\s+\*\s+FROM\s+(\w+)\s+LIMIT\s+(\d+)\s*;?\s*$/i
    );
    if (nextDialect === 'mysql' && tsqlMatch) {
      const prefix = tsqlMatch[1] ?? '';
      setSql(`${prefix}SELECT *\nFROM ${tsqlMatch[3]}\nLIMIT ${tsqlMatch[2]};\n`);
    } else if (nextDialect === 'tsql' && mysqlMatch) {
      const prefix = mysqlMatch[1] ?? '';
      setSql(`${prefix}SELECT TOP ${mysqlMatch[3]} *\nFROM ${mysqlMatch[2]};\n`);
    }
  };

  const executeSqlQuery = useCallback(
    async (queryToRun: string) => {
      const cur = stateRef.current;
      if (!cur.selectedSlug || !queryToRun.trim()) {
        pushToast({ kind: 'info', title: 'Hãy nhập câu truy vấn SQL trước khi chạy' });
        return;
      }
      setResultOpen(true);
      setExecuting(true);
      try {
        const res = await api.executeSql({
          dataset_slug: cur.selectedSlug,
          dialect: cur.dialect,
          sql: queryToRun,
        });
        setResult(res);
      } catch (e) {
        setResult({
          ok: false,
          columns: [],
          rows: [],
          row_count: 0,
          runtime_ms: 0,
          error: e instanceof Error ? e.message : 'Lỗi thực thi SQL',
        });
      } finally {
        setExecuting(false);
      }
    },
    [pushToast]
  );

  const handleExecute = useCallback(() => {
    executeSqlQuery(stateRef.current.sql);
  }, [executeSqlQuery]);

  const insertIdentifier = (text: string) => {
    const editor = editorRef.current;
    if (!editor) {
      setSql((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${text}`);
      return;
    }
    const selection = editor.getSelection();
    if (selection) {
      editor.executeEdits('schema-insert', [
        { range: selection, text, forceMoveMarkers: true },
      ]);
      editor.focus();
    }
  };

  const insertQuickSelect = (tableName: string) => {
    const query =
      dialect === 'tsql'
        ? `SELECT TOP 20 *\nFROM ${tableName};\n`
        : `SELECT *\nFROM ${tableName}\nLIMIT 20;\n`;
    setSql(query);
  };

  const handleLoadChallenge = (challenge: SqlLabChallenge, useSample = false) => {
    setActiveChallengeId(challenge.id);
    const nextSql = useSample ? challenge.sampleSql[dialect] : challenge.starterSql[dialect];
    setSql(nextSql);
    editorRef.current?.focus();
    pushToast({
      kind: 'info',
      title: useSample ? `Đã nạp câu mẫu: ${challenge.title}` : `Đã nạp đề: ${challenge.title}`,
      description: 'Nhấn Chạy truy vấn (Ctrl+Enter) để kiểm chứng trên sandbox cô lập.',
    });
  };

  if (loading) {
    return (
      <div className="p-6 max-w-5xl mx-auto w-full space-y-4">
        <SkeletonCard lines={4} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 max-w-3xl mx-auto w-full">
        <ErrorBanner message={error} onRetry={loadDatasets} />
      </div>
    );
  }

  if (datasets.length === 0) {
    return (
      <div className="p-6 max-w-3xl mx-auto w-full">
        <EmptyState
          icon={<Database className="w-5 h-5" />}
          title="Chưa có SQL Dataset nào"
          description="Hãy nạp dữ liệu mẫu tại mục Quản lý dữ liệu (/data)."
          action={
            <Link to="/data" className="btn-primary text-xs">
              Đi tới Quản lý dữ liệu
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
      {/* Top Toolbar */}
      <div
        role="toolbar"
        aria-label="Thanh điều khiển SQL Lab"
        className="px-3 py-2 border-b border-slate-200/80 dark:border-[#30363D] bg-surface-light dark:bg-surface-dark flex flex-wrap items-center justify-between gap-3 shrink-0"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/"
            className="btn-ghost px-2 py-1 text-xs shrink-0"
            title="Quay lại Menu chính"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <Home className="w-3.5 h-3.5 hidden sm:inline" aria-hidden="true" />
            <span>Menu chính</span>
          </Link>

          <span role="separator" aria-orientation="vertical" className="h-4 w-px bg-slate-200 dark:bg-[#30363D]" />

          {/* Dialect Toggle */}
          <div className="inline-flex items-center p-0.5 rounded-md bg-recessed-light dark:bg-recessed-dark border border-slate-200/90 dark:border-[#30363D]">
            {(['tsql', 'mysql'] as SqlDialect[]).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => handleDialectChange(d)}
                className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                  dialect === d
                    ? 'bg-accent text-white shadow-hairline'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {d === 'tsql' ? 'T-SQL (SQL Server 2025)' : 'MySQL (MariaDB)'}
              </button>
            ))}
          </div>

          {/* Dataset Selector */}
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-slate-400" />
            <select
              value={selectedSlug}
              onChange={(e) => handleSelectDataset(e.target.value)}
              aria-label="Chọn bộ dữ liệu SQL"
              className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-canvas-dark text-slate-800 dark:text-slate-200 focus:outline-none focus:border-accent"
            >
              {datasets.map((ds) => (
                <option key={ds.slug} value={ds.slug}>
                  {ds.name} ({ds.slug})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={sqlFileInputRef}
            type="file"
            accept=".sql,.txt,application/sql,text/plain"
            onChange={handleOpenSqlFile}
            className="sr-only"
            aria-label="Mở file SQL"
          />
          <button
            type="button"
            onClick={() => sqlFileInputRef.current?.click()}
            className="btn-secondary text-xs py-1.5"
            title="Mở câu lệnh SQL từ file trên máy"
          >
            <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Mở file</span>
          </button>
          <Link to="/practice?subject=sql" className="btn-secondary text-xs py-1.5">
            <Code2 className="w-3.5 h-3.5" />
            Bài tập SQL
          </Link>
          <button
            type="button"
            disabled={executing}
            onClick={handleExecute}
            className="btn-primary text-xs py-1.5"
            title="Thực thi truy vấn (Ctrl+Enter)"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{executing ? 'Đang chạy...' : 'Chạy truy vấn'}</span>
            <kbd className="hidden sm:inline-flex ml-1 px-1 py-0.5 text-[10px] font-mono rounded bg-white/15 text-white/90">
              Ctrl↵
            </kbd>
          </button>

          <span role="separator" aria-orientation="vertical" className="h-4 w-px bg-slate-200 dark:bg-[#30363D] hidden sm:inline-block" />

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

      {/* Purpose & Dialect Hint Strip */}
      <div className="px-4 py-1.5 border-b border-slate-200/80 dark:border-[#30363D] bg-recessed-light/60 dark:bg-recessed-dark/60 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11.5px] text-slate-600 dark:text-slate-400 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-accent dark:text-blue-400 shrink-0" />
          <span className="truncate">
            <strong className="text-slate-800 dark:text-slate-200">
              SQL Lab là Sandbox SQL tự do ({DIALECT_HINTS[dialect].label})
            </strong>{' '}
            — mỗi lần chạy dùng CSDL tạm cô lập tự reset sau khi chạy, dùng để khám phá bảng, thử{' '}
            <code className="font-mono">SELECT / INSERT / UPDATE / DELETE</code> và kiểm chứng ý tưởng trước khi nộp bài.
          </span>
        </div>

        <div className="hidden xl:flex items-center gap-1.5 shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
          <Info className="w-3 h-3 text-accent dark:text-blue-400 shrink-0" />
          <span className="font-semibold text-slate-700 dark:text-slate-300">
            {DIALECT_HINTS[dialect].label}:
          </span>
          <span>{DIALECT_HINTS[dialect].hints}</span>
        </div>
      </div>

      {/* Main Layout: Draggable Horizontal Split Pane */}
      <HorizontalSplitPane
        storageKey="stcode:split:sqllab-h"
        defaultLeftPct={34}
        minLeftPct={22}
        maxLeftPct={58}
        left={
          <>
            {/* Left Pane Header: 2 Switch Tabs */}
            <div className="px-3 py-2 border-b border-slate-200/80 dark:border-[#30363D] bg-recessed-light/50 dark:bg-recessed-dark/50 space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center p-0.5 rounded-md bg-surface-light dark:bg-canvas-dark border border-slate-200 dark:border-[#30363D]">
                  <button
                    type="button"
                    onClick={() => setLeftTab('tasks')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                      leftTab === 'tasks'
                        ? 'bg-accent text-white shadow-hairline'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Lightbulb className="w-3.5 h-3.5" />
                    <span>Đề gợi ý &amp; Bài mẫu</span>
                    <span
                      className={`tabular-nums-mono text-[10.5px] px-1.5 rounded ${
                        leftTab === 'tasks'
                          ? 'bg-white/20 text-white'
                          : 'bg-recessed-light dark:bg-recessed-dark text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {challenges.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLeftTab('schema')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                      leftTab === 'schema'
                        ? 'bg-accent text-white shadow-hairline'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span>Lược đồ bảng</span>
                    <span
                      className={`tabular-nums-mono text-[10.5px] px-1.5 rounded ${
                        leftTab === 'schema'
                          ? 'bg-white/20 text-white'
                          : 'bg-recessed-light dark:bg-recessed-dark text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {schema.tables.length}
                    </span>
                  </button>
                </div>
              </div>

              {activeDataset?.description && (
                <p className="text-[11.5px] text-slate-500 dark:text-slate-400 line-clamp-2">
                  {activeDataset.description}
                </p>
              )}
            </div>

            {/* Left Scrollable Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
              {leftTab === 'tasks' ? (
                challenges.length === 0 ? (
                  <EmptyState
                    icon={<Lightbulb className="w-5 h-5" />}
                    title="Chưa có đề gợi ý cho dataset này"
                    description="Hãy chuyển sang tab Lược đồ bảng để xem cấu trúc bảng và viết truy vấn tự do."
                  />
                ) : (
                  <>
                    <div className="px-3 py-2 rounded-md border border-blue-200/70 dark:border-blue-500/25 bg-blue-50/50 dark:bg-blue-500/[0.06] text-[11.5px] text-slate-700 dark:text-slate-300 flex items-center justify-between gap-2">
                      <span>
                        Chưa biết viết gì? Nạp một đề bên dưới để thử nghiệm từng bước, hoặc xem{' '}
                        <button
                          type="button"
                          onClick={() => setLeftTab('schema')}
                          className="font-semibold text-accent dark:text-blue-400 hover:underline"
                        >
                          Lược đồ {schema.tables.length} bảng
                        </button>
                        .
                      </span>
                    </div>

                    {challenges.map((ch, idx) => {
                      const isActive = ch.id === activeChallengeId;
                      const isSampleOpen = !!revealedSamples[ch.id];

                      return (
                        <div
                          key={ch.id}
                          className={`rounded-lg border p-3 space-y-2.5 transition-colors ${
                            isActive
                              ? 'border-accent bg-accent/[0.04] dark:bg-blue-500/[0.07]'
                              : 'border-slate-200/80 dark:border-[#30363D] bg-canvas-light/60 dark:bg-canvas-dark/50'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5">
                              <span className="tabular-nums-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-recessed-light dark:bg-recessed-dark text-slate-700 dark:text-slate-300">
                                #{idx + 1}
                              </span>
                              <span
                                className={`text-[10.5px] font-mono font-semibold px-1.5 py-0.5 rounded border ${SQL_TYPE_BADGE[ch.sqlType]}`}
                              >
                                {ch.sqlType}
                              </span>
                              <DifficultyBadge difficulty={ch.difficulty} />
                            </div>
                            {ch.practiceCode && (
                              <Link
                                to={`/practice/${encodeURIComponent(ch.practiceCode)}`}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-accent dark:text-blue-400 hover:underline"
                                title="Mở bài tập chấm điểm tự động tương ứng"
                              >
                                <span>{ch.practiceCode}</span>
                                <ArrowRight className="w-3 h-3" />
                              </Link>
                            )}
                          </div>

                          <div>
                            <h3 className="text-xs font-bold text-slate-900 dark:text-[#F0F6FC]">
                              {ch.title}
                            </h3>
                            <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">
                              {ch.requirement}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1.5">
                              <strong className="text-slate-600 dark:text-slate-300">Gợi ý:</strong>{' '}
                              {ch.hint}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => handleLoadChallenge(ch, false)}
                              className="btn-primary text-[11px] py-1 px-2.5"
                            >
                              <Code2 className="w-3 h-3" />
                              Nạp đề vào Editor
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setRevealedSamples((prev) => ({
                                  ...prev,
                                  [ch.id]: !prev[ch.id],
                                }))
                              }
                              className="btn-secondary text-[11px] py-1 px-2.5"
                            >
                              {isSampleOpen ? (
                                <>
                                  <EyeOff className="w-3 h-3" />
                                  Ẩn câu mẫu
                                </>
                              ) : (
                                <>
                                  <Eye className="w-3 h-3" />
                                  Xem câu mẫu
                                </>
                              )}
                            </button>

                            {ch.practiceCode && (
                              <Link
                                to={`/practice/${encodeURIComponent(ch.practiceCode)}`}
                                className="btn-ghost text-[11px] py-1 px-2 text-accent dark:text-blue-400"
                              >
                                Mở bài chấm điểm →
                              </Link>
                            )}
                          </div>

                          {isSampleOpen && (
                            <div className="pt-2 border-t border-slate-200/70 dark:border-[#30363D] space-y-2">
                              <div className="space-y-1">
                                <div className="flex items-center justify-between text-[10.5px] font-mono uppercase text-slate-500 dark:text-slate-400">
                                  <span>T-SQL (SQL Server)</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDialect('tsql');
                                      setActiveChallengeId(ch.id);
                                      setSql(ch.sampleSql.tsql);
                                    }}
                                    className="text-accent dark:text-blue-400 hover:underline normal-case font-sans font-medium"
                                  >
                                    Dùng T-SQL này
                                  </button>
                                </div>
                                <pre className="p-2.5 rounded border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-[#0D1117] font-mono text-[11.5px] overflow-x-auto text-slate-800 dark:text-slate-200">
                                  <HighlightedCode code={ch.sampleSql.tsql} language="sql" />
                                </pre>
                              </div>

                              <div className="space-y-1">
                                <div className="flex items-center justify-between text-[10.5px] font-mono uppercase text-slate-500 dark:text-slate-400">
                                  <span>MySQL (MariaDB)</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDialect('mysql');
                                      setActiveChallengeId(ch.id);
                                      setSql(ch.sampleSql.mysql);
                                    }}
                                    className="text-accent dark:text-blue-400 hover:underline normal-case font-sans font-medium"
                                  >
                                    Dùng MySQL này
                                  </button>
                                </div>
                                <pre className="p-2.5 rounded border border-slate-200 dark:border-[#30363D] bg-surface-light dark:bg-[#0D1117] font-mono text-[11.5px] overflow-x-auto text-slate-800 dark:text-slate-200">
                                  <HighlightedCode code={ch.sampleSql.mysql} language="sql" />
                                </pre>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </>
                )
              ) : (
                <div className="space-y-1.5">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 px-1 pb-1">
                    Nhấp vào tên bảng/cột để chèn vào Editor, hoặc bấm{' '}
                    <code className="font-mono">SELECT</code> để xem nhanh 20 dòng đầu.
                  </p>
                  {schema.tables.map((tbl) => {
                    const isOpen = !!expandedTables[tbl.name];
                    return (
                      <div
                        key={tbl.name}
                        className="rounded-md border border-slate-200/70 dark:border-[#30363D]/80 overflow-hidden"
                      >
                        <div className="flex items-center justify-between px-2 py-1.5 bg-recessed-light/60 dark:bg-recessed-dark/60 hover:bg-recessed-light dark:hover:bg-recessed-dark">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTables((prev) => ({
                                ...prev,
                                [tbl.name]: !prev[tbl.name],
                              }))
                            }
                            className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
                          >
                            {isOpen ? (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                            <Table2 className="w-3.5 h-3.5 text-accent dark:text-blue-400 shrink-0" />
                            <span
                              onClick={(e) => {
                                e.stopPropagation();
                                insertIdentifier(tbl.name);
                              }}
                              className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200 hover:text-accent dark:hover:text-blue-400 truncate"
                              title={`Chèn tên bảng ${tbl.name}`}
                            >
                              {tbl.name}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => insertQuickSelect(tbl.name)}
                            className="text-[10px] font-mono px-1.5 py-0.5 rounded text-slate-500 hover:bg-surface-light dark:hover:bg-surface-dark hover:text-accent shrink-0"
                            title={`Xem 20 dòng đầu của ${tbl.name}`}
                          >
                            SELECT
                          </button>
                        </div>

                        {isOpen && (
                          <div className="divide-y divide-slate-200/50 dark:divide-[#30363D]/50 bg-surface-light dark:bg-surface-dark">
                            {tbl.columns.map((col) => (
                              <button
                                key={col.name}
                                type="button"
                                onClick={() => insertIdentifier(col.name)}
                                className="w-full px-3 py-1.5 text-left hover:bg-slate-900/[0.02] dark:hover:bg-white/[0.03] flex items-center justify-between gap-2 group"
                                title={col.note || `Chèn cột ${col.name}`}
                              >
                                <div className="flex items-center gap-1.5 min-w-0">
                                  {col.pk ? (
                                    <KeyRound className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                                  ) : (
                                    <span className="w-3 shrink-0" />
                                  )}
                                  <span className="font-mono text-xs text-slate-700 dark:text-slate-300 group-hover:text-accent dark:group-hover:text-blue-400 truncate">
                                    {col.name}
                                  </span>
                                  {col.fk && (
                                    <span className="text-[9.5px] font-mono px-1 rounded bg-blue-50 dark:bg-blue-500/10 text-accent dark:text-blue-400 shrink-0">
                                      FK
                                    </span>
                                  )}
                                </div>
                                <span className="font-mono text-[10.5px] text-slate-400 shrink-0">
                                  {col.type}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        }
        right={
          <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
            {/* Compact Active Challenge Requirement Banner */}
            {activeChallenge && (
              <div className="px-3.5 py-2 border-b border-blue-200/80 dark:border-blue-500/25 bg-blue-50/60 dark:bg-blue-500/[0.07] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-bold text-accent dark:text-blue-400 shrink-0">
                      Đề #{activeChallengeIdx + 1}:
                    </span>
                    <span className="font-semibold text-slate-900 dark:text-[#F0F6FC] truncate">
                      {activeChallenge.title}
                    </span>
                  </div>
                  <p className="text-[11.5px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                    {activeChallenge.requirement}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleLoadChallenge(activeChallenge, true)}
                    className="btn-secondary text-[11px] py-1 px-2"
                  >
                    Nạp câu mẫu
                  </button>
                  {activeChallenge.practiceCode && (
                    <Link
                      to={`/practice/${encodeURIComponent(activeChallenge.practiceCode)}`}
                      className="btn-ghost text-[11px] py-1 px-2 text-accent dark:text-blue-400"
                    >
                      Mở bài chấm điểm →
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveChallengeId(null)}
                    className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white"
                    title="Đóng thẻ yêu cầu"
                    aria-label="Đóng thẻ yêu cầu"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* SQL Editor + Draggable/Collapsible Bottom Tabular Result Grid */}
            <VerticalEditorSplit
              storageKey="stcode:split:sqllab-v"
              defaultBottomPct={45}
              minBottomPx={140}
              maxBottomPct={72}
              isOpen={resultOpen}
              onToggleOpen={setResultOpen}
              bodyClassName="flex flex-col min-h-0"
              top={
                <CodeEditor
                  language="sql"
                  languageLabel={dialect === 'mysql' ? 'MySQL (MariaDB)' : 'T-SQL (SQL Server)'}
                  value={sql}
                  onChange={setSql}
                  sqlDialect={dialect}
                  sqlSchema={schema}
                  onRunShortcut={handleExecute}
                  onMountEditor={(ed) => {
                    editorRef.current = ed;
                  }}
                />
              }
              bottomHeader={
                <div className="flex items-center gap-2 min-w-0">
                  <Terminal className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                    Kết quả truy vấn
                  </span>
                  <span className="px-1.5 py-0.5 rounded text-[10.5px] font-mono bg-surface-light dark:bg-canvas-dark border border-slate-200 dark:border-[#30363D] text-slate-500 dark:text-slate-400 shrink-0">
                    {DIALECT_HINTS[dialect].label}
                  </span>
                  {executing ? (
                    <span className="text-[11px] text-accent dark:text-blue-400 truncate">
                      Đang thực thi...
                    </span>
                  ) : result ? (
                    result.ok ? (
                      <span className="text-[11px] tabular-nums-mono text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {result.row_count} dòng · {formatRuntimeSec(result.runtime_ms)}
                      </span>
                    ) : (
                      <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400 whitespace-nowrap">
                        Lỗi thực thi
                      </span>
                    )
                  ) : null}
                </div>
              }
              bottomBody={
                executing ? (
                  <div className="flex-1 flex items-center justify-center p-6 text-xs text-slate-500 dark:text-slate-400">
                    Đang thực thi trên {DIALECT_HINTS[dialect].engine} trong sandbox cô lập...
                  </div>
                ) : !result ? (
                  <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-xs text-slate-500 dark:text-slate-400 space-y-3">
                    <Sparkles className="w-5 h-5 text-accent/70 dark:text-blue-400/70" />
                    <div className="space-y-1 max-w-lg">
                      <p className="font-medium text-slate-700 dark:text-slate-300">
                        Chưa biết viết gì? Chọn một đề gợi ý bên trái hoặc thử ngay:
                      </p>
                      <p>
                        Mỗi lần chạy dùng CSDL tạm cô lập tự reset sau khi chạy — an toàn với{' '}
                        <code className="font-mono">SELECT</code>, <code className="font-mono">INSERT</code>,{' '}
                        <code className="font-mono">UPDATE</code>, <code className="font-mono">DELETE</code>.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {challenges[0] && (
                        <button
                          type="button"
                          onClick={() => handleLoadChallenge(challenges[0], false)}
                          className="btn-primary text-xs py-1.5 px-3"
                        >
                          <Lightbulb className="w-3.5 h-3.5" />
                          Thử đề #1: {challenges[0].title}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setLeftTab('schema')}
                        className="btn-secondary text-xs py-1.5 px-3"
                      >
                        <Table2 className="w-3.5 h-3.5" />
                        Xem Lược đồ bảng
                      </button>
                    </div>
                  </div>
                ) : !result.ok ? (
                  <div className="p-4 overflow-auto">
                    <div className="p-3.5 rounded-md border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-rose-800 dark:text-rose-300">
                          Lỗi thực thi SQL ({DIALECT_HINTS[dialect].label})
                        </p>
                        <pre className="mt-1.5 font-mono text-xs text-rose-900 dark:text-rose-200 whitespace-pre-wrap break-words">
                          {result.error || 'Truy vấn không hợp lệ'}
                        </pre>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex-1 min-h-0 flex flex-col">
                    <SqlResultGrid
                      columns={result.columns ?? []}
                      rows={result.rows ?? []}
                      rowCount={result.row_count}
                      runtimeMs={result.runtime_ms}
                      maxHeightClass="flex-1 min-h-0"
                    />
                  </div>
                )
              }
            />
          </div>
        }
      />
    </div>
  );
}
