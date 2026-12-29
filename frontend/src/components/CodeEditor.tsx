import { useEffect, useRef, useState } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import type * as monacoNs from 'monaco-editor';
import { AlertTriangle, CheckCircle2, Minus, Plus, Sparkles, WrapText, XCircle } from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import type { SqlDatasetSchema, SqlDialect } from '../types/api';
import {
  clearIdeDiagnostics,
  ensureMonacoIdeConfigured,
  runIdeDiagnostics,
  setActiveSqlIdeContext,
  type MonacoEditorLanguage,
} from '../lib/monacoSetup';

ensureMonacoIdeConfigured();

const FONT_SIZE_KEY = 'stcode:ide:font-size';
const WRAP_KEY = 'stcode:ide:word-wrap';

function readStoredFontSize(): number {
  try {
    const n = Number(localStorage.getItem(FONT_SIZE_KEY));
    if (Number.isFinite(n) && n >= 12 && n <= 20) return n;
  } catch {
    // ignore
  }
  return 14;
}

function readStoredWrap(): boolean {
  try {
    const raw = localStorage.getItem(WRAP_KEY);
    if (raw === 'off') return false;
  } catch {
    // ignore
  }
  return true;
}

interface CodeEditorProps {
  language: MonacoEditorLanguage;
  languageLabel: string;
  value: string;
  onChange: (value: string) => void;
  sqlDialect?: SqlDialect;
  sqlSchema?: SqlDatasetSchema;
  onRunShortcut?: () => void;
  onSubmitShortcut?: () => void;
  onMountEditor?: (editor: monacoNs.editor.IStandaloneCodeEditor, monaco: typeof monacoNs) => void;
}

export function CodeEditor({
  language,
  languageLabel,
  value,
  onChange,
  sqlDialect = 'tsql',
  sqlSchema,
  onRunShortcut,
  onSubmitShortcut,
  onMountEditor,
}: CodeEditorProps) {
  const { theme } = useTheme();
  const editorRef = useRef<monacoNs.editor.IStandaloneCodeEditor | null>(null);
  const shortcutRef = useRef({ onRunShortcut, onSubmitShortcut });
  shortcutRef.current = { onRunShortcut, onSubmitShortcut };

  const [fontSize, setFontSize] = useState<number>(readStoredFontSize);
  const [wordWrap, setWordWrap] = useState<boolean>(readStoredWrap);
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number; selected: number }>({
    line: 1,
    col: 1,
    selected: 0,
  });
  const [diagCounts, setDiagCounts] = useState<{ errors: number; warnings: number }>({
    errors: 0,
    warnings: 0,
  });

  useEffect(() => {
    if (language === 'sql') {
      setActiveSqlIdeContext(sqlDialect, sqlSchema);
    }
  }, [language, sqlDialect, sqlSchema]);

  // Run lightweight offline diagnostics (bracket balance, missing imports, SQL dialect/NULL)
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const timer = window.setTimeout(() => {
      const model = editor.getModel();
      setDiagCounts(runIdeDiagnostics(model, language, sqlDialect));
    }, 320);
    return () => window.clearTimeout(timer);
  }, [value, language, sqlDialect]);

  useEffect(() => {
    return () => {
      clearIdeDiagnostics(editorRef.current?.getModel() ?? null);
    };
  }, []);

  const updateFontSize = (delta: number) => {
    setFontSize((prev) => {
      const next = Math.min(20, Math.max(12, prev + delta));
      try {
        localStorage.setItem(FONT_SIZE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleWrap = () => {
    setWordWrap((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(WRAP_KEY, next ? 'on' : 'off');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleFormat = () => {
    editorRef.current?.focus();
    editorRef.current?.getAction('editor.action.formatDocument')?.run();
  };

  const handleTriggerSuggest = () => {
    editorRef.current?.focus();
    editorRef.current?.trigger('ide-statusbar', 'editor.action.triggerSuggest', {});
  };

  const handleJumpNextMarker = () => {
    editorRef.current?.focus();
    editorRef.current?.getAction('editor.action.marker.next')?.run();
  };

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    editor.updateOptions({
      lightbulb: { enabled: monaco.editor.ShowLightbulbIconMode.On },
    });
    setDiagCounts(runIdeDiagnostics(editor.getModel(), language, sqlDialect));

    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      shortcutRef.current.onRunShortcut?.();
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.Enter, () => {
      shortcutRef.current.onSubmitShortcut?.();
    });

    const syncCursor = () => {
      const pos = editor.getPosition();
      const sel = editor.getSelection();
      const model = editor.getModel();
      const selected =
        sel && model && !sel.isEmpty() ? model.getValueInRange(sel).length : 0;
      setCursorPos({
        line: pos?.lineNumber ?? 1,
        col: pos?.column ?? 1,
        selected,
      });
    };

    syncCursor();
    editor.onDidChangeCursorPosition(syncCursor);
    editor.onDidChangeCursorSelection(syncCursor);

    onMountEditor?.(editor, monaco);
  };

  return (
    <div className="h-full w-full flex flex-col min-h-0 overflow-hidden bg-canvas-light dark:bg-canvas-dark">
      {/* Monaco Editor Canvas */}
      <div className="flex-1 min-h-0 relative overflow-hidden">
        <div className="absolute inset-0">
          <Editor
            height="100%"
            language={language}
            value={value}
            onChange={(val) => onChange(val ?? '')}
            onMount={handleMount}
            theme={theme === 'dark' ? 'vs-dark' : 'light'}
            options={{
              fontFamily: '"JetBrains Mono", Consolas, monospace',
              fontSize,
              lineHeight: Math.round(fontSize * 1.58),
              fontLigatures: true,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              automaticLayout: true,
              tabSize: 4,
              insertSpaces: true,
              detectIndentation: false,
              wordWrap: wordWrap ? 'on' : 'off',
              padding: { top: 10, bottom: 10 },
              // Modern IDE Editing Ergonomics
              autoClosingBrackets: 'always',
              autoClosingQuotes: 'always',
              autoClosingOvertype: 'always',
              autoClosingDelete: 'always',
              autoSurround: 'languageDefined',
              autoIndent: 'full',
              formatOnPaste: true,
              formatOnType: true,
              matchBrackets: 'always',
              bracketPairColorization: { enabled: true },
              guides: {
                bracketPairs: true,
                indentation: true,
                highlightActiveIndentation: true,
              },
              // Context-Aware IntelliSense (no noise in strings/comments, no duplicate text tokens)
              quickSuggestions: { other: true, comments: false, strings: false },
              quickSuggestionsDelay: 70,
              suggestOnTriggerCharacters: true,
              acceptSuggestionOnEnter: 'on',
              tabCompletion: 'on',
              snippetSuggestions: 'inline',
              parameterHints: { enabled: true, cycle: true },
              hover: { enabled: 'on', delay: 220 },
              occurrencesHighlight: 'singleFile',
              wordBasedSuggestions: 'off',
              suggest: {
                showKeywords: true,
                showSnippets: false,
                showFunctions: true,
                showMethods: true,
                showVariables: true,
                showClasses: true,
                showFields: true,
                showModules: true,
                preview: true,
                filterGraceful: true,
              },
              // Visual polish & Navigation
              stickyScroll: { enabled: true },
              folding: true,
              showFoldingControls: 'mouseover',
              smoothScrolling: true,
              cursorSmoothCaretAnimation: 'on',
              cursorBlinking: 'smooth',
              mouseWheelZoom: true,
              renderLineHighlight: 'all',
              renderWhitespace: 'selection',
              roundedSelection: true,
              scrollbar: {
                verticalScrollbarSize: 10,
                horizontalScrollbarSize: 10,
              },
            }}
          />
        </div>
      </div>

      {/* Compact VS Code-style IDE Status Footer */}
      <div className="h-6 px-2.5 border-t border-slate-200/80 dark:border-[#30363D] bg-recessed-light/80 dark:bg-recessed-dark/90 flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0 select-none">
        <div className="flex items-center gap-3 min-w-0">
          <span className="tabular-nums-mono whitespace-nowrap">
            Ln {cursorPos.line}, Col {cursorPos.col}
            {cursorPos.selected > 0 ? ` (${cursorPos.selected} chọn)` : ''}
          </span>
          <span className="hidden sm:inline text-slate-400 dark:text-slate-500">Spaces: 4</span>
          <span className="hidden md:inline text-slate-400 dark:text-slate-500">UTF-8</span>
          <span className="hidden lg:inline text-slate-600 dark:text-slate-300 font-medium truncate">
            {languageLabel}
          </span>
          {diagCounts.errors > 0 || diagCounts.warnings > 0 ? (
            <button
              type="button"
              onClick={handleJumpNextMarker}
              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors ${
                diagCounts.errors > 0
                  ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-500/10'
                  : 'text-amber-600 dark:text-amber-400 hover:bg-amber-500/10'
              }`}
              title="Nhấn để nhảy tới lỗi / cảnh báo tiếp theo (hỗ trợ Ctrl+. sửa nhanh)"
            >
              {diagCounts.errors > 0 ? (
                <XCircle className="w-3 h-3" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-3 h-3" aria-hidden="true" />
              )}
              <span>
                {diagCounts.errors > 0 ? `${diagCounts.errors} lỗi` : ''}
                {diagCounts.errors > 0 && diagCounts.warnings > 0 ? ' · ' : ''}
                {diagCounts.warnings > 0 ? `${diagCounts.warnings} cảnh báo` : ''}
              </span>
            </button>
          ) : value.trim().length > 0 ? (
            <span className="hidden md:inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
              <span>Ổn</span>
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleTriggerSuggest}
            className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
            title="Mở gợi ý IntelliSense (Ctrl+Space)"
          >
            <span>Ctrl+Space gợi ý</span>
          </button>

          <button
            type="button"
            onClick={handleFormat}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08] hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
            title="Định dạng mã nguồn (Shift+Alt+F)"
          >
            <Sparkles className="w-3 h-3" />
            <span className="hidden sm:inline">Định dạng</span>
          </button>

          <button
            type="button"
            onClick={toggleWrap}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded transition-colors ${
              wordWrap
                ? 'text-accent dark:text-blue-400 bg-accent/10 dark:bg-blue-500/15'
                : 'hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08]'
            }`}
            title={wordWrap ? 'Tắt tự xuống dòng' : 'Bật tự xuống dòng'}
          >
            <WrapText className="w-3 h-3" />
            <span className="hidden md:inline">Wrap</span>
          </button>

          <div className="inline-flex items-center border border-slate-200/90 dark:border-[#30363D] rounded overflow-hidden">
            <button
              type="button"
              onClick={() => updateFontSize(-1)}
              className="px-1 py-0.5 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08]"
              title="Giảm cỡ chữ"
              aria-label="Giảm cỡ chữ"
            >
              <Minus className="w-2.5 h-2.5" />
            </button>
            <span className="px-1.5 text-[10.5px] tabular-nums-mono">{fontSize}px</span>
            <button
              type="button"
              onClick={() => updateFontSize(1)}
              className="px-1 py-0.5 hover:bg-slate-900/[0.06] dark:hover:bg-white/[0.08]"
              title="Tăng cỡ chữ"
              aria-label="Tăng cỡ chữ"
            >
              <Plus className="w-2.5 h-2.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
