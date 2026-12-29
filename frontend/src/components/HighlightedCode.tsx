import { useMemo } from 'react';
import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import plaintext from 'highlight.js/lib/languages/plaintext';
import python from 'highlight.js/lib/languages/python';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';

type SupportedLanguage =
  | 'c'
  | 'cpp'
  | 'go'
  | 'rust'
  | 'python'
  | 'java'
  | 'sql'
  | 'json'
  | 'bash'
  | 'javascript'
  | 'typescript'
  | 'xml'
  | 'plaintext';

let languagesRegistered = false;

function ensureLanguagesRegistered() {
  if (languagesRegistered) return;
  hljs.registerLanguage('c', c);
  hljs.registerLanguage('cpp', cpp);
  hljs.registerLanguage('go', go);
  hljs.registerLanguage('rust', rust);
  hljs.registerLanguage('python', python);
  hljs.registerLanguage('java', java);
  hljs.registerLanguage('sql', sql);
  hljs.registerLanguage('json', json);
  hljs.registerLanguage('bash', bash);
  hljs.registerLanguage('javascript', javascript);
  hljs.registerLanguage('typescript', typescript);
  hljs.registerLanguage('xml', xml);
  hljs.registerLanguage('plaintext', plaintext);
  languagesRegistered = true;
}

const LANGUAGE_ALIASES: Record<string, SupportedLanguage> = {
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cxx: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  dsa: 'cpp',
  go: 'go',
  golang: 'go',
  rust: 'rust',
  rs: 'rust',
  py: 'python',
  python: 'python',
  python3: 'python',
  java: 'java',
  sql: 'sql',
  tsql: 'sql',
  't-sql': 'sql',
  mysql: 'sql',
  mariadb: 'sql',
  sqlite: 'sql',
  postgres: 'sql',
  postgresql: 'sql',
  json: 'json',
  jsonc: 'json',
  sh: 'bash',
  shell: 'bash',
  bash: 'bash',
  zsh: 'bash',
  console: 'bash',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  node: 'javascript',
  nodejs: 'javascript',
  javascript: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  typescript: 'typescript',
  xml: 'xml',
  html: 'xml',
  svg: 'xml',
  txt: 'plaintext',
  text: 'plaintext',
  plain: 'plaintext',
  plaintext: 'plaintext',
};

export function normalizeHighlightLanguage(language?: string | null): SupportedLanguage | null {
  if (!language) return null;
  const cleaned = language.trim().toLowerCase();
  return LANGUAGE_ALIASES[cleaned] ?? null;
}

export function inferCodeLanguage(code: string): SupportedLanguage | null {
  const trimmed = code.trim();
  if (!trimmed) return null;

  if (
    /#include\s*<(?:bits\/stdc\+\+\.h|iostream|vector|algorithm|queue|stack|set|map|unordered_map|unordered_set|string|cmath|numeric|iomanip)>/.test(
      trimmed
    ) ||
    /\busing\s+namespace\s+std\b/.test(trimmed) ||
    /\b(?:std::|cin\s*>>|cout\s*<<|vector<|priority_queue<|unordered_map<|pair<)/.test(trimmed)
  ) {
    return 'cpp';
  }

  if (
    /#include\s*<(?:stdio\.h|stdlib\.h|string\.h|math\.h|stdbool\.h|limits\.h|ctype\.h)>/.test(
      trimmed
    ) ||
    (/\bint\s+main\s*\(/.test(trimmed) && /\b(?:printf|scanf|fgets|malloc)\s*\(/.test(trimmed))
  ) {
    return 'c';
  }

  if (
    /^\s*package\s+[a-z_]\w*/m.test(trimmed) &&
    (/\bfunc\s+\w+\s*\(/.test(trimmed) || /\bfmt\./.test(trimmed))
  ) {
    return 'go';
  }

  if (
    /\bfn\s+main\s*\(\s*\)/.test(trimmed) ||
    /\buse\s+std::/.test(trimmed) ||
    /\b(?:println!|eprintln!|vec!|let\s+mut\b)/.test(trimmed)
  ) {
    return 'rust';
  }

  if (
    /\b(public\s+class|System\.out|Scanner\b|ArrayList\b|HashMap\b|@Override)\b/.test(trimmed)
  ) {
    return 'java';
  }

  if (
    /\b(?:console\.log|process\.stdin|fs\.readFileSync)\b/.test(trimmed) ||
    /\b(?:const|let)\s+\w+\s*=\s*require\s*\(/.test(trimmed)
  ) {
    return 'javascript';
  }

  if (
    /^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|WITH)\b/im.test(trimmed) ||
    (/\b(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER)\b/i.test(trimmed) &&
      /\b(FROM|WHERE|INTO|TABLE|SET|VALUES|JOIN|GROUP\s+BY|ORDER\s+BY)\b/i.test(trimmed))
  ) {
    return 'sql';
  }

  if (
    /(\bdef\s+\w+\s*\(|\bimport\s+[\w.]+|\bfrom\s+[\w.]+\s+import\b|\bprint\s*\(|\belif\b|__name__\s*==)/.test(
      trimmed
    )
  ) {
    return 'python';
  }

  if (/^[\[{][\s\S]*"[^"\n]+"\s*:/.test(trimmed)) {
    return 'json';
  }

  if (/^\s*(?:#!\/bin\/(?:ba)?sh|\$\s+\S+)/m.test(trimmed)) {
    return 'bash';
  }

  return null;
}

export function resolveHighlightLanguage(
  code: string,
  language?: string | null,
  hintLanguage?: string | null
): SupportedLanguage {
  return (
    normalizeHighlightLanguage(language) ??
    normalizeHighlightLanguage(hintLanguage) ??
    inferCodeLanguage(code) ??
    'plaintext'
  );
}

interface HighlightedCodeProps {
  code: string;
  language?: string | null;
  hintLanguage?: string | null;
  className?: string;
}

export function HighlightedCode({
  code,
  language,
  hintLanguage,
  className = '',
}: HighlightedCodeProps) {
  const { resolvedLang, html } = useMemo(() => {
    ensureLanguagesRegistered();
    const resolved = resolveHighlightLanguage(code, language, hintLanguage);
    if (resolved === 'plaintext') {
      return { resolvedLang: resolved, html: null as string | null };
    }
    try {
      const result = hljs.highlight(code, {
        language: resolved,
        ignoreIllegals: true,
      });
      return { resolvedLang: resolved, html: result.value };
    } catch {
      return { resolvedLang: 'plaintext' as SupportedLanguage, html: null as string | null };
    }
  }, [code, language, hintLanguage]);

  const combinedClass = `hljs language-${resolvedLang} ${className}`.trim();

  if (html === null) {
    return <code className={combinedClass}>{code}</code>;
  }

  return <code className={combinedClass} dangerouslySetInnerHTML={{ __html: html }} />;
}
