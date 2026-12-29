import type { SqlDatasetSchema, SqlDialect } from '../types/api';

export type IdeLanguage =
  | 'c'
  | 'cpp'
  | 'python'
  | 'java'
  | 'javascript'
  | 'go'
  | 'rust'
  | 'sql';

export interface IdeQuickFix {
  title: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  text: string;
}

export interface IdeDiagnostic {
  severity: 'error' | 'warning' | 'info';
  message: string;
  code: string;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  quickFix?: IdeQuickFix;
}

export interface MaskResult {
  masked: string;
  rawLines: string[];
  maskedLines: string[];
  bracketErrors: IdeDiagnostic[];
}

export interface PythonFieldInfo {
  name: string;
  type: string;
  line: number;
  column: number;
}

export interface PythonMethodInfo {
  name: string;
  params: string[];
  signature: string;
  line: number;
  column: number;
  isStatic: boolean;
}

export interface PythonClassInfo {
  name: string;
  line: number;
  column: number;
  indent: number;
  fields: Map<string, PythonFieldInfo>;
  methods: Map<string, PythonMethodInfo>;
}

export interface PythonFuncInfo {
  name: string;
  params: string[];
  signature: string;
  line: number;
  column: number;
}

export interface PythonVarInfo {
  name: string;
  type: string;
  line: number;
  column: number;
  source: 'var' | 'param' | 'loop' | 'alias';
}

export interface PythonImportInfo {
  alias: string;
  module: string;
  symbol?: string;
  line: number;
  column: number;
}

export interface PythonAnalysis {
  imports: Map<string, PythonImportInfo>;
  importedModules: Set<string>;
  classes: Map<string, PythonClassInfo>;
  functions: Map<string, PythonFuncInfo>;
  variables: Map<string, PythonVarInfo>;
  enclosingClass: string | null;
}

export interface JavaFieldInfo {
  name: string;
  type: string;
  fullType: string;
  isStatic: boolean;
  line: number;
  column: number;
}

export interface JavaMethodInfo {
  name: string;
  returnType: string;
  params: string[];
  signature: string;
  isStatic: boolean;
  line: number;
  column: number;
}

export interface JavaClassInfo {
  name: string;
  line: number;
  column: number;
  fields: Map<string, JavaFieldInfo>;
  methods: Map<string, JavaMethodInfo>;
}

export interface JavaVarInfo {
  name: string;
  type: string;
  fullType: string;
  line: number;
  column: number;
  source: 'var' | 'param' | 'field';
}

export interface JavaAnalysis {
  importedSimpleNames: Set<string>;
  importedWildcards: Set<string>;
  insertImportLine: number;
  classes: Map<string, JavaClassInfo>;
  variables: Map<string, JavaVarInfo>;
  enclosingClass: string | null;
}

export interface SqlCteInfo {
  name: string;
  columns: string[];
  line: number;
  column: number;
}

export interface SqlAliasInfo {
  alias: string;
  tableName: string;
  line: number;
  column: number;
}

export type SqlClauseContext = 'table' | 'column' | 'general';

export interface SqlAnalysis {
  ctes: Map<string, SqlCteInfo>;
  aliases: Map<string, SqlAliasInfo>;
  referencedTables: string[];
  clauseContext: SqlClauseContext;
}

function offsetToLineCol(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lastNl = -1;
  const limit = Math.min(offset, text.length);
  for (let i = 0; i < limit; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastNl = i;
    }
  }
  return { line, column: limit - lastNl };
}

/**
 * Single O(n) pass that masks comments & string literals with spaces (preserving \n and
 * exact character indices) while validating balanced brackets (), [], {}.
 */
export function maskStringsAndComments(
  code: string,
  lang: IdeLanguage
): MaskResult {
  const n = code.length;
  const out = new Array<string>(n);
  const stack: Array<{ ch: string; line: number; col: number }> = [];
  const bracketErrors: IdeDiagnostic[] = [];
  const matching: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  const isCCommentLang =
    lang === 'java' ||
    lang === 'c' ||
    lang === 'cpp' ||
    lang === 'javascript' ||
    lang === 'go' ||
    lang === 'rust';

  let i = 0;
  let line = 1;
  let col = 1;

  const advance = (ch: string, maskedChar: string, idx: number) => {
    out[idx] = ch === '\n' ? '\n' : ch === '\r' ? '\r' : maskedChar;
    if (ch === '\n') {
      line++;
      col = 1;
    } else {
      col++;
    }
  };

  while (i < n) {
    const ch = code[i];
    const next = i + 1 < n ? code[i + 1] : '';

    // Line comments
    if (
      (lang === 'python' && ch === '#') ||
      (isCCommentLang && ch === '/' && next === '/') ||
      (lang === 'sql' && ch === '-' && next === '-')
    ) {
      while (i < n && code[i] !== '\n') {
        advance(code[i], ' ', i);
        i++;
      }
      continue;
    }

    // Block comments /* ... */
    if ((isCCommentLang || lang === 'sql') && ch === '/' && next === '*') {
      advance(code[i], ' ', i);
      advance(code[i + 1], ' ', i + 1);
      i += 2;
      while (i < n) {
        if (code[i] === '*' && i + 1 < n && code[i + 1] === '/') {
          advance(code[i], ' ', i);
          advance(code[i + 1], ' ', i + 1);
          i += 2;
          break;
        }
        advance(code[i], ' ', i);
        i++;
      }
      continue;
    }

    // Backtick template/raw strings in JavaScript and Go
    if ((lang === 'javascript' || lang === 'go') && ch === '`') {
      advance(code[i], ' ', i);
      i++;
      while (i < n) {
        if (lang === 'javascript' && code[i] === '\\' && i + 1 < n) {
          advance(code[i], ' ', i);
          advance(code[i + 1], ' ', i + 1);
          i += 2;
          continue;
        }
        if (code[i] === '`') {
          advance(code[i], ' ', i);
          i++;
          break;
        }
        advance(code[i], ' ', i);
        i++;
      }
      continue;
    }

    // Python triple-quoted strings
    if (
      lang === 'python' &&
      (ch === '"' || ch === "'") &&
      code[i + 1] === ch &&
      code[i + 2] === ch
    ) {
      const q = ch;
      advance(code[i], ' ', i);
      advance(code[i + 1], ' ', i + 1);
      advance(code[i + 2], ' ', i + 2);
      i += 3;
      while (i < n) {
        if (code[i] === '\\' && i + 1 < n) {
          advance(code[i], ' ', i);
          advance(code[i + 1], ' ', i + 1);
          i += 2;
          continue;
        }
        if (code[i] === q && code[i + 1] === q && code[i + 2] === q) {
          advance(code[i], ' ', i);
          advance(code[i + 1], ' ', i + 1);
          advance(code[i + 2], ' ', i + 2);
          i += 3;
          break;
        }
        advance(code[i], ' ', i);
        i++;
      }
      continue;
    }

    // C++14 digit separators (e.g., 1'000'000) should not open a char literal
    if (
      lang === 'cpp' &&
      ch === "'" &&
      i > 0 &&
      /[0-9a-fA-F]/.test(code[i - 1]) &&
      i + 1 < n &&
      /[0-9a-fA-F]/.test(code[i + 1])
    ) {
      advance(ch, ch, i);
      i++;
      continue;
    }

    // Rust single quotes: distinguish char literals ('a', '\n') from lifetimes ('a, 'static)
    if (lang === 'rust' && ch === "'") {
      const isEscapedChar = next === '\\';
      const isSimpleChar = !isEscapedChar && i + 2 < n && code[i + 1] !== '\n' && code[i + 2] === "'";
      if (!isEscapedChar && !isSimpleChar) {
        advance(ch, ch, i);
        i++;
        continue;
      }
    }

    // Standard single/double quoted strings
    if (ch === '"' || ch === "'") {
      const q = ch;
      advance(code[i], ' ', i);
      i++;
      while (i < n) {
        if (lang === 'sql' && q === "'" && code[i] === "'" && code[i + 1] === "'") {
          advance(code[i], ' ', i);
          advance(code[i + 1], ' ', i + 1);
          i += 2;
          continue;
        }
        if (lang !== 'sql' && code[i] === '\\' && i + 1 < n) {
          advance(code[i], ' ', i);
          advance(code[i + 1], ' ', i + 1);
          i += 2;
          continue;
        }
        if (code[i] === q) {
          advance(code[i], ' ', i);
          i++;
          break;
        }
        if (code[i] === '\n' && lang !== 'sql') {
          break;
        }
        advance(code[i], ' ', i);
        i++;
      }
      continue;
    }

    // Track brackets outside strings & comments
    if (ch === '(' || ch === '[' || ch === '{') {
      if (lang !== 'sql' || ch === '(') {
        stack.push({ ch, line, col });
      }
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (lang !== 'sql' || ch === ')') {
        const expected = matching[ch];
        const top = stack[stack.length - 1];
        if (!top) {
          bracketErrors.push({
            severity: 'error',
            code: 'unmatched-bracket',
            message: `Dấu '${ch}' thừa (không có dấu mở tương ứng).`,
            startLine: line,
            startColumn: col,
            endLine: line,
            endColumn: col + 1,
          });
        } else if (top.ch !== expected) {
          bracketErrors.push({
            severity: 'error',
            code: 'mismatched-bracket',
            message: `Dấu '${ch}' không khớp với '${top.ch}' ở dòng ${top.line}.`,
            startLine: line,
            startColumn: col,
            endLine: line,
            endColumn: col + 1,
          });
          stack.pop();
        } else {
          stack.pop();
        }
      }
    }

    advance(ch, ch, i);
    i++;
  }

  for (const unclosed of stack) {
    bracketErrors.push({
      severity: 'error',
      code: 'unclosed-bracket',
      message: `Dấu mở '${unclosed.ch}' chưa được đóng.`,
      startLine: unclosed.line,
      startColumn: unclosed.col,
      endLine: unclosed.line,
      endColumn: unclosed.col + 1,
    });
  }

  const masked = out.join('');
  return {
    masked,
    rawLines: code.split(/\r?\n/),
    maskedLines: masked.split(/\r?\n/),
    bracketErrors,
  };
}

function splitParams(raw: string): string[] {
  const result: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of raw) {
    if (ch === '(' || ch === '[' || ch === '{' || ch === '<') depth++;
    else if (ch === ')' || ch === ']' || ch === '}' || ch === '>') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      const t = cur.trim();
      if (t) result.push(t);
      cur = '';
    } else {
      cur += ch;
    }
  }
  const last = cur.trim();
  if (last) result.push(last);
  return result;
}

const PY_KEYWORDS = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break', 'class',
  'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from', 'global',
  'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return',
  'try', 'while', 'with', 'yield',
]);

function inferPythonExprType(
  rawExpr: string,
  classes: Map<string, PythonClassInfo>,
  variables: Map<string, PythonVarInfo>
): string {
  const e = rawExpr.trim();
  if (!e) return 'Any';
  if (/^(?:[fFrRbBuU]{0,2})(?:"[^"]*"|'[^']*'|"""[\s\S]*"""|'''[\s\S]*''')/.test(e)) return 'str';
  if (/^(?:input|str|chr|repr)\s*\(/.test(e)) return 'str';
  if (/\.(?:strip|lstrip|rstrip|lower|upper|title|capitalize|replace|join|format|zfill)\s*\(/.test(e)) {
    return 'str';
  }
  if (e.startsWith('[') || /^(?:list|sorted|reversed)\s*\(/.test(e)) return 'list';
  if (/\.(?:split|rsplit|splitlines|readlines)\s*\(/.test(e)) return 'list';
  if (/^dict\s*\(/.test(e)) return 'dict';
  if (e.startsWith('{')) {
    if (e === '{}' || e.includes(':')) return 'dict';
    return 'set';
  }
  if (/^set\s*\(/.test(e)) return 'set';
  if (/^tuple\s*\(/.test(e)) return 'tuple';
  if (/^(?:collections\.)?Counter\s*\(/.test(e)) return 'Counter';
  if (/^(?:collections\.)?defaultdict\s*\(/.test(e)) return 'defaultdict';
  if (/^(?:collections\.)?deque\s*\(/.test(e)) return 'deque';
  if (/^Decimal\s*\(/.test(e)) return 'Decimal';
  if (/^open\s*\(/.test(e)) return 'file';
  if (/^(?:True|False|bool\s*\()/.test(e)) return 'bool';
  if (/^-?\d+\.\d+(?:[eE][+-]?\d+)?$/.test(e) || /^float\s*\(/.test(e)) return 'float';
  if (/^-?\d+(?:_\d+)*$/.test(e) || /^(?:int|len|ord|abs|round)\s*\(/.test(e)) return 'int';

  const ctorMatch = /^([A-Za-z_]\w*)\s*\(/.exec(e);
  if (ctorMatch && classes.has(ctorMatch[1])) {
    return ctorMatch[1];
  }

  const varRef = /^([A-Za-z_]\w*)$/.exec(e);
  if (varRef && variables.has(varRef[1])) {
    return variables.get(varRef[1])!.type;
  }
  return 'Any';
}

export function analyzePython(code: string, cursorLine = 1): PythonAnalysis {
  const { rawLines, maskedLines } = maskStringsAndComments(code, 'python');
  const imports = new Map<string, PythonImportInfo>();
  const importedModules = new Set<string>();
  const classes = new Map<string, PythonClassInfo>();
  const functions = new Map<string, PythonFuncInfo>();
  const variables = new Map<string, PythonVarInfo>();

  let currentClass: PythonClassInfo | null = null;
  let enclosingClass: string | null = null;
  let prevLineWasStatic = false;

  for (let idx = 0; idx < maskedLines.length; idx++) {
    const lineNo = idx + 1;
    const maskedLine = maskedLines[idx];
    const rawLine = rawLines[idx] ?? '';
    const trimmed = maskedLine.trim();
    if (!trimmed) continue;

    const indent = maskedLine.length - maskedLine.trimStart().length;

    // Close class scope if dedented back to or above class header
    if (currentClass && indent <= currentClass.indent && !trimmed.startsWith('@')) {
      currentClass = null;
    }
    if (currentClass && lineNo <= cursorLine) {
      enclosingClass = currentClass.name;
    } else if (!currentClass && lineNo <= cursorLine) {
      enclosingClass = null;
    }

    if (trimmed.startsWith('@staticmethod')) {
      prevLineWasStatic = true;
      continue;
    }

    // 1. Imports
    const importMatch = /^import\s+(.+)$/.exec(trimmed);
    if (importMatch) {
      for (const part of importMatch[1].split(',')) {
        const m = /^([A-Za-z_][\w.]*)(?:\s+as\s+([A-Za-z_]\w*))?$/.exec(part.trim());
        if (m) {
          const mod = m[1];
          const rootMod = mod.split('.')[0];
          const alias = m[2] || rootMod;
          importedModules.add(mod);
          importedModules.add(rootMod);
          imports.set(alias, {
            alias,
            module: mod,
            line: lineNo,
            column: rawLine.indexOf(alias) + 1,
          });
        }
      }
      prevLineWasStatic = false;
      continue;
    }

    const fromMatch = /^from\s+([A-Za-z_][\w.]*)\s+import\s+(.+)$/.exec(trimmed);
    if (fromMatch) {
      const mod = fromMatch[1];
      importedModules.add(mod);
      importedModules.add(mod.split('.')[0]);
      const targets = fromMatch[2].replace(/[()]/g, '');
      for (const part of targets.split(',')) {
        const m = /^([A-Za-z_]\w*|\*)(?:\s+as\s+([A-Za-z_]\w*))?$/.exec(part.trim());
        if (m && m[1] !== '*') {
          const sym = m[1];
          const alias = m[2] || sym;
          imports.set(alias, {
            alias,
            module: mod,
            symbol: sym,
            line: lineNo,
            column: Math.max(1, rawLine.indexOf(alias) + 1),
          });
        }
      }
      prevLineWasStatic = false;
      continue;
    }

    // 2. Class definitions
    const classMatch = /^class\s+([A-Za-z_]\w*)/.exec(trimmed);
    if (classMatch) {
      const name = classMatch[1];
      const info: PythonClassInfo = {
        name,
        line: lineNo,
        column: rawLine.indexOf(name) + 1,
        indent,
        fields: new Map(),
        methods: new Map(),
      };
      classes.set(name, info);
      currentClass = info;
      if (lineNo <= cursorLine) enclosingClass = name;
      prevLineWasStatic = false;
      continue;
    }

    // 3. Function / method definitions
    const defMatch = /^(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/.exec(trimmed);
    if (defMatch) {
      const name = defMatch[1];
      const rawParamList = splitParams(defMatch[2]);
      const col = rawLine.indexOf(name) + 1;

      if (currentClass && indent > currentClass.indent) {
        const visibleParams = prevLineWasStatic
          ? rawParamList
          : rawParamList.filter((p, pi) => !(pi === 0 && (p === 'self' || p === 'cls')));
        currentClass.methods.set(name, {
          name,
          params: visibleParams,
          signature: `${name}(${visibleParams.join(', ')})`,
          line: lineNo,
          column: col,
          isStatic: prevLineWasStatic,
        });
      } else {
        functions.set(name, {
          name,
          params: rawParamList,
          signature: `${name}(${rawParamList.join(', ')})`,
          line: lineNo,
          column: col,
        });
      }

      // Register parameters as local variables when cursor is at or after this def
      for (const rawP of rawParamList) {
        const cleanP = rawP.replace(/^\*+/, '').split('=')[0].trim();
        const [pName, pHint] = cleanP.split(':').map((s) => s.trim());
        if (pName && pName !== 'self' && pName !== 'cls' && /^[A-Za-z_]\w*$/.test(pName)) {
          if (!variables.has(pName) || lineNo <= cursorLine) {
            variables.set(pName, {
              name: pName,
              type: pHint || 'Any',
              line: lineNo,
              column: Math.max(1, rawLine.indexOf(pName) + 1),
              source: 'param',
            });
          }
        }
      }
      prevLineWasStatic = false;
      continue;
    }
    prevLineWasStatic = false;

    // 4. self.attr = expr inside class
    if (currentClass) {
      const selfAttr = /^self\.([A-Za-z_]\w*)(?:\s*:\s*([A-Za-z_][\w[\], ]*))?\s*=\s*(.+)$/.exec(trimmed);
      if (selfAttr) {
        const attrName = selfAttr[1];
        const rawAssignIdx = rawLine.indexOf('=');
        const rawRhs = rawAssignIdx >= 0 ? rawLine.slice(rawAssignIdx + 1) : '';
        const inferred = selfAttr[2]?.trim() || inferPythonExprType(rawRhs, classes, variables);
        currentClass.fields.set(attrName, {
          name: attrName,
          type: inferred,
          line: lineNo,
          column: Math.max(1, rawLine.indexOf(attrName) + 1),
        });
        continue;
      }
    }

    // 5. for target in iterable:
    const forMatch = /^for\s+(.+?)\s+in\s+(.+?)\s*:/.exec(trimmed);
    if (forMatch) {
      const targets = forMatch[1].replace(/[()]/g, '').split(',');
      const iterExpr = forMatch[2].trim();
      const inferredLoopType = iterExpr.startsWith('range(') ? 'int' : 'Any';
      for (const t of targets) {
        const v = t.trim();
        if (v && v !== '_' && /^[A-Za-z_]\w*$/.test(v) && !PY_KEYWORDS.has(v)) {
          variables.set(v, {
            name: v,
            type: inferredLoopType,
            line: lineNo,
            column: Math.max(1, rawLine.indexOf(v) + 1),
            source: 'loop',
          });
        }
      }
      continue;
    }

    // 6. with ... as alias: / except ... as alias:
    const asMatch = /\bas\s+([A-Za-z_]\w*)\s*:/.exec(trimmed);
    if (asMatch) {
      const alias = asMatch[1];
      const inferred = /^with\s+open\s*\(/.test(trimmed) ? 'file' : 'Any';
      variables.set(alias, {
        name: alias,
        type: inferred,
        line: lineNo,
        column: Math.max(1, rawLine.indexOf(alias) + 1),
        source: 'alias',
      });
      continue;
    }

    // 7. Variable assignments: a = expr | a: int = expr | a, b = expr
    const eqIdx = trimmed.search(/(?<![=!<>+\-*/%&|^:])=(?!=)/);
    if (eqIdx > 0) {
      const lhs = trimmed.slice(0, eqIdx).trim();
      const rawEqIdx = rawLine.indexOf('=');
      const rawRhs = rawEqIdx >= 0 ? rawLine.slice(rawEqIdx + 1).trim() : '';

      // Single annotated var: x: list[int] = ...
      const typedSingle = /^([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)/.exec(lhs);
      if (typedSingle && !PY_KEYWORDS.has(typedSingle[1])) {
        const vName = typedSingle[1];
        variables.set(vName, {
          name: vName,
          type: typedSingle[2],
          line: lineNo,
          column: Math.max(1, rawLine.indexOf(vName) + 1),
          source: 'var',
        });
        continue;
      }

      // Single or tuple unpacking: a = ... or a, b = map(int, ...)
      if (/^[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*$/.test(lhs)) {
        const names = lhs.split(',').map((s) => s.trim());
        const mapIntMatch = /^map\s*\(\s*(int|float|str)\b/.exec(rawRhs);
        const singleType =
          names.length === 1
            ? inferPythonExprType(rawRhs, classes, variables)
            : mapIntMatch
              ? mapIntMatch[1]
              : 'Any';
        for (const vName of names) {
          if (vName === '_' || PY_KEYWORDS.has(vName)) continue;
          variables.set(vName, {
            name: vName,
            type: singleType,
            line: lineNo,
            column: Math.max(1, rawLine.indexOf(vName) + 1),
            source: 'var',
          });
        }
      }
    }
  }

  return {
    imports,
    importedModules,
    classes,
    functions,
    variables,
    enclosingClass,
  };
}

const PY_STDLIB_MODULES = [
  'math', 'sys', 're', 'heapq', 'bisect', 'itertools', 'collections', 'functools', 'json', 'datetime',
];

const PY_AUTO_IMPORTS: Record<string, { module: string; statement: string }> = {
  Counter: { module: 'collections', statement: 'from collections import Counter\n' },
  defaultdict: { module: 'collections', statement: 'from collections import defaultdict\n' },
  deque: { module: 'collections', statement: 'from collections import deque\n' },
  Decimal: { module: 'decimal', statement: 'from decimal import Decimal\n' },
  Fraction: { module: 'fractions', statement: 'from fractions import Fraction\n' },
  cmp_to_key: { module: 'functools', statement: 'from functools import cmp_to_key\n' },
  lru_cache: { module: 'functools', statement: 'from functools import lru_cache\n' },
};

export function diagnosePython(code: string): IdeDiagnostic[] {
  if (!code.trim()) return [];
  const { rawLines, maskedLines, bracketErrors } = maskStringsAndComments(code, 'python');
  const analysis = analyzePython(code, rawLines.length);
  const diags: IdeDiagnostic[] = [...bracketErrors];

  let hasSpaceIndent = false;
  let hasTabIndent = false;

  for (let idx = 0; idx < rawLines.length; idx++) {
    const lineNo = idx + 1;
    const raw = rawLines[idx];
    const masked = maskedLines[idx];
    const trimmed = masked.trim();

    // Mixed tabs & spaces
    const leadMatch = /^([ \t]+)/.exec(raw);
    if (leadMatch && trimmed) {
      const ws = leadMatch[1];
      if (ws.includes('\t')) hasTabIndent = true;
      if (ws.includes(' ')) hasSpaceIndent = true;
      if (ws.includes('\t') && ws.includes(' ')) {
        diags.push({
          severity: 'error',
          code: 'py-mixed-indent',
          message: 'Lẫn lộn Tab và Space trong cùng dòng thụt lề (dễ gây TabError).',
          startLine: lineNo,
          startColumn: 1,
          endLine: lineNo,
          endColumn: ws.length + 1,
        });
      }
    }

    // input("prompt") causes WA on automated judge
    const inputPrompt = /\binput\s*\(\s*(?:[fFrR]?["'][^"']+["'])\s*\)/.exec(raw);
    if (inputPrompt && masked.slice(inputPrompt.index, inputPrompt.index + 5) === 'input') {
      const startCol = inputPrompt.index + 1;
      const endCol = startCol + inputPrompt[0].length;
      diags.push({
        severity: 'warning',
        code: 'py-input-prompt',
        message:
          'Không nên truyền chuỗi nhắc trong input("...") — máy chấm sẽ tính chuỗi này vào stdout và chấm WA.',
        startLine: lineNo,
        startColumn: startCol,
        endLine: lineNo,
        endColumn: endCol,
        quickFix: {
          title: 'Đổi thành input() không tham số',
          startLine: lineNo,
          startColumn: startCol,
          endLine: lineNo,
          endColumn: endCol,
          text: 'input()',
        },
      });
    }

    // Missing ':' on single-line block statements
    if (
      /^(?:def|class|if|elif|else|for|while|try|except|finally|with)\b/.test(trimmed) &&
      !trimmed.endsWith(':') &&
      !trimmed.endsWith('\\')
    ) {
      const opens = (trimmed.match(/[([{]/g) || []).length;
      const closes = (trimmed.match(/[)\]}]/g) || []).length;
      if (opens === closes) {
        diags.push({
          severity: 'error',
          code: 'py-missing-colon',
          message: "Thiếu dấu ':' ở cuối dòng khai báo khối lệnh Python.",
          startLine: lineNo,
          startColumn: raw.trimEnd().length,
          endLine: lineNo,
          endColumn: raw.trimEnd().length + 1,
          quickFix: {
            title: "Thêm dấu ':' ở cuối dòng",
            startLine: lineNo,
            startColumn: raw.trimEnd().length + 1,
            endLine: lineNo,
            endColumn: raw.trimEnd().length + 1,
            text: ':',
          },
        });
      }
    }

    // Missing stdlib module import (e.g. math.gcd without import math)
    const modUsageRe = /\b([a-z_]\w*)\.[A-Za-z_]\w*/g;
    let m: RegExpExecArray | null;
    while ((m = modUsageRe.exec(masked)) !== null) {
      const modName = m[1];
      if (
        PY_STDLIB_MODULES.includes(modName) &&
        !analysis.importedModules.has(modName) &&
        !analysis.imports.has(modName) &&
        !analysis.variables.has(modName)
      ) {
        const startCol = m.index + 1;
        diags.push({
          severity: 'warning',
          code: `py-missing-import-${modName}`,
          message: `Chưa import thư viện '${modName}'.`,
          startLine: lineNo,
          startColumn: startCol,
          endLine: lineNo,
          endColumn: startCol + modName.length,
          quickFix: {
            title: `Thêm 'import ${modName}' lên đầu file`,
            startLine: 1,
            startColumn: 1,
            endLine: 1,
            endColumn: 1,
            text: `import ${modName}\n`,
          },
        });
      }
    }

    // Missing common from-import symbols (Counter, deque, Decimal, ...)
    const callRe = /(?<![.\w])([A-Za-z_]\w*)\s*\(/g;
    while ((m = callRe.exec(masked)) !== null) {
      const sym = m[1];
      const spec = PY_AUTO_IMPORTS[sym];
      if (
        spec &&
        !analysis.imports.has(sym) &&
        !analysis.classes.has(sym) &&
        !analysis.functions.has(sym) &&
        !analysis.variables.has(sym)
      ) {
        const startCol = m.index + 1;
        diags.push({
          severity: 'warning',
          code: `py-missing-symbol-${sym}`,
          message: `'${sym}' cần được import từ '${spec.module}'.`,
          startLine: lineNo,
          startColumn: startCol,
          endLine: lineNo,
          endColumn: startCol + sym.length,
          quickFix: {
            title: `Thêm '${spec.statement.trim()}'`,
            startLine: 1,
            startColumn: 1,
            endLine: 1,
            endColumn: 1,
            text: spec.statement,
          },
        });
      }
    }
  }

  if (hasSpaceIndent && hasTabIndent && !diags.some((d) => d.code === 'py-mixed-indent')) {
    diags.push({
      severity: 'warning',
      code: 'py-mixed-indent-file',
      message: 'File dùng lẫn lộn Tab và Space để thụt lề — nên dùng thống nhất 4 dấu cách.',
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 2,
    });
  }

  return deduplicateDiagnostics(diags);
}

const JAVA_NON_TYPES = new Set([
  'return', 'throw', 'new', 'else', 'case', 'package', 'import', 'if', 'for', 'while',
  'switch', 'catch', 'try', 'finally', 'do', 'class', 'interface', 'enum', 'extends',
  'implements', 'public', 'private', 'protected', 'static', 'final', 'abstract', 'void',
  'synchronized', 'super', 'this', 'break', 'continue', 'assert',
]);

function normalizeJavaBaseType(fullType: string): string {
  const trimmed = fullType.trim();
  if (trimmed.endsWith('[]')) return 'Array';
  const genericIdx = trimmed.indexOf('<');
  const base = (genericIdx >= 0 ? trimmed.slice(0, genericIdx) : trimmed).trim();
  const lastDot = base.lastIndexOf('.');
  return lastDot >= 0 ? base.slice(lastDot + 1) : base;
}

export function analyzeJava(code: string, cursorLine = 1): JavaAnalysis {
  const { rawLines, maskedLines } = maskStringsAndComments(code, 'java');
  const importedSimpleNames = new Set<string>();
  const importedWildcards = new Set<string>();
  const classes = new Map<string, JavaClassInfo>();
  const variables = new Map<string, JavaVarInfo>();

  let insertImportLine = 1;
  let braceDepth = 0;
  const classStack: Array<{ info: JavaClassInfo; bodyDepth: number }> = [];
  let enclosingClass: string | null = null;

  for (let idx = 0; idx < maskedLines.length; idx++) {
    const lineNo = idx + 1;
    const maskedLine = maskedLines[idx];
    const rawLine = rawLines[idx] ?? '';
    const trimmed = maskedLine.trim();

    if (trimmed) {
      // Package / Import lines
      if (/^package\s+[\w.]+\s*;/.test(trimmed)) {
        insertImportLine = lineNo + 1;
      }
      const imp = /^import\s+(?:static\s+)?([\w.]+(?:\.\*)?)\s*;/.exec(trimmed);
      if (imp) {
        const target = imp[1];
        insertImportLine = lineNo + 1;
        if (target.endsWith('.*')) {
          importedWildcards.add(target);
        } else {
          const simple = target.split('.').pop();
          if (simple) importedSimpleNames.add(simple);
        }
      }

      // Class / interface / enum declaration
      const clsMatch = /\b(?:class|interface|enum|record)\s+([A-Za-z_]\w*)/.exec(trimmed);
      if (clsMatch) {
        const name = clsMatch[1];
        const info: JavaClassInfo = {
          name,
          line: lineNo,
          column: Math.max(1, rawLine.indexOf(name) + 1),
          fields: new Map(),
          methods: new Map(),
        };
        classes.set(name, info);
        classStack.push({ info, bodyDepth: braceDepth + 1 });

        // Handle single-line class bodies like: class Item { private String id; int getId() { ... } }
        const openBraceIdx = trimmed.indexOf('{', clsMatch.index);
        if (openBraceIdx >= 0 && openBraceIdx + 1 < trimmed.length) {
          const inlineBody = trimmed.slice(openBraceIdx + 1).replace(/\}\s*$/, '').trim();
          const inlineFieldRe =
            /(?:(?:public|private|protected|static|final)\s+)*([A-Za-z_][\w$.<>[\], ?]*)\s+([A-Za-z_]\w*(?:\s*=\s*[^;{}]+)?(?:\s*,\s*[A-Za-z_]\w*(?:\s*=\s*[^;{}]+)?)*)\s*;/g;
          let fm: RegExpExecArray | null;
          while ((fm = inlineFieldRe.exec(inlineBody)) !== null) {
            if (JAVA_NON_TYPES.has(fm[1]) || fm[0].includes('(')) continue;
            const fullType = fm[1].trim();
            const baseType = normalizeJavaBaseType(fullType);
            const isStatic = /\bstatic\b/.test(fm[0]);
            for (const part of fm[2].split(',')) {
              const nm = /^([A-Za-z_]\w*)/.exec(part.trim());
              if (nm && !JAVA_NON_TYPES.has(nm[1])) {
                const fName = nm[1];
                const col = Math.max(1, rawLine.indexOf(fName) + 1);
                info.fields.set(fName, { name: fName, type: baseType, fullType, isStatic, line: lineNo, column: col });
                variables.set(fName, { name: fName, type: baseType, fullType, line: lineNo, column: col, source: 'field' });
              }
            }
          }
          const inlineMethodRe =
            /(?:(?:public|private|protected|static|final)\s+)*([A-Za-z_][\w$.<>[\], ?]*)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*\{/g;
          let mm: RegExpExecArray | null;
          while ((mm = inlineMethodRe.exec(inlineBody)) !== null) {
            if (JAVA_NON_TYPES.has(mm[1]) || JAVA_NON_TYPES.has(mm[2])) continue;
            const returnType = mm[1].trim();
            const mName = mm[2];
            const params = splitParams(mm[3]);
            const isStatic = /\bstatic\b/.test(mm[0]);
            info.methods.set(mName, {
              name: mName,
              returnType,
              params,
              signature: `${returnType} ${mName}(${params.join(', ')})`,
              isStatic,
              line: lineNo,
              column: Math.max(1, rawLine.indexOf(mName) + 1),
            });
          }
        }
      }

      const activeClass = classStack[classStack.length - 1];
      if (activeClass && lineNo <= cursorLine) {
        enclosingClass = activeClass.info.name;
      }

      // Method declaration (directly inside a class body: braceDepth === activeClass.bodyDepth)
      if (activeClass && braceDepth === activeClass.bodyDepth) {
        const methodRe =
          /^(?:(?:public|private|protected|static|final|abstract|synchronized|default)\s+)*([A-Za-z_][\w$.<>[\], ?]*)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/;
        const mMatch = methodRe.exec(trimmed);
        if (
          mMatch &&
          !JAVA_NON_TYPES.has(mMatch[1]) &&
          !JAVA_NON_TYPES.has(mMatch[2]) &&
          !trimmed.includes('=')
        ) {
          const returnType = mMatch[1].trim();
          const mName = mMatch[2];
          const params = splitParams(mMatch[3]);
          const isStatic = /\bstatic\b/.test(trimmed);
          activeClass.info.methods.set(mName, {
            name: mName,
            returnType,
            params,
            signature: `${returnType} ${mName}(${params.join(', ')})`,
            isStatic,
            line: lineNo,
            column: Math.max(1, rawLine.indexOf(mName) + 1),
          });
          // Register method parameters as variables
          for (const rawP of params) {
            const pMatch = /(?:final\s+)?([A-Za-z_][\w$.<>[\], ?]*)\s+([A-Za-z_]\w*)$/.exec(
              rawP.trim()
            );
            if (pMatch && !JAVA_NON_TYPES.has(pMatch[1])) {
              const pFullType = pMatch[1].trim();
              const pName = pMatch[2];
              variables.set(pName, {
                name: pName,
                type: normalizeJavaBaseType(pFullType),
                fullType: pFullType,
                line: lineNo,
                column: Math.max(1, rawLine.indexOf(pName) + 1),
                source: 'param',
              });
            }
          }
        } else {
          // Field declaration inside class body
          const fieldRe =
            /^(?:(?:public|private|protected|static|final|volatile|transient)\s+)*([A-Za-z_][\w$.<>[\], ?]*)\s+([A-Za-z_]\w*(?:\s*=\s*[^;]+)?(?:\s*,\s*[A-Za-z_]\w*(?:\s*=\s*[^;]+)?)*)\s*;/;
          const fMatch = fieldRe.exec(trimmed);
          if (fMatch && !JAVA_NON_TYPES.has(fMatch[1])) {
            const fullType = fMatch[1].trim();
            const baseType = normalizeJavaBaseType(fullType);
            const isStatic = /\bstatic\b/.test(trimmed);
            for (const part of fMatch[2].split(',')) {
              const nameMatch = /^([A-Za-z_]\w*)/.exec(part.trim());
              if (nameMatch && !JAVA_NON_TYPES.has(nameMatch[1])) {
                const fName = nameMatch[1];
                const col = Math.max(1, rawLine.indexOf(fName) + 1);
                activeClass.info.fields.set(fName, {
                  name: fName,
                  type: baseType,
                  fullType,
                  isStatic,
                  line: lineNo,
                  column: col,
                });
                variables.set(fName, {
                  name: fName,
                  type: baseType,
                  fullType,
                  line: lineNo,
                  column: col,
                  source: 'field',
                });
              }
            }
          }
        }
      }

      // Local variable declarations & for/catch declarations inside methods
      if (!activeClass || braceDepth > activeClass.bodyDepth) {
        // for (Type v : ...) or for (Type v = ...; ...)
        const forDecl =
          /\bfor\s*\(\s*(?:final\s+)?([A-Za-z_][\w$.<>[\], ?]*)\s+([A-Za-z_]\w*)\s*(?:=|:)/.exec(
            trimmed
          );
        if (forDecl && !JAVA_NON_TYPES.has(forDecl[1])) {
          const fullType = forDecl[1].trim();
          const vName = forDecl[2];
          variables.set(vName, {
            name: vName,
            type: normalizeJavaBaseType(fullType),
            fullType,
            line: lineNo,
            column: Math.max(1, rawLine.indexOf(vName) + 1),
            source: 'var',
          });
        }

        // catch (Exception e)
        const catchDecl = /\bcatch\s*\(\s*([A-Za-z_][\w$.| ]*)\s+([A-Za-z_]\w*)\s*\)/.exec(trimmed);
        if (catchDecl) {
          const fullType = catchDecl[1].trim();
          const vName = catchDecl[2];
          variables.set(vName, {
            name: vName,
            type: normalizeJavaBaseType(fullType),
            fullType,
            line: lineNo,
            column: Math.max(1, rawLine.indexOf(vName) + 1),
            source: 'var',
          });
        }

        // Standard local declaration: Type x = ..., y = ...;
        const localRe =
          /^(?:final\s+)?([A-Za-z_][\w$.<>[\], ?]*)\s+([A-Za-z_]\w*(?:\s*=\s*[^;]+)?(?:\s*,\s*[A-Za-z_]\w*(?:\s*=\s*[^;]+)?)*)\s*;/;
        const lMatch = localRe.exec(trimmed);
        if (lMatch && !JAVA_NON_TYPES.has(lMatch[1])) {
          const fullType = lMatch[1].trim();
          const baseType = normalizeJavaBaseType(fullType);
          // Split by commas at depth 0 so generic/ctor commas don't break multi-var decls
          for (const decl of splitParams(lMatch[2])) {
            const vMatch = /^([A-Za-z_]\w*)/.exec(decl.trim());
            if (vMatch && !JAVA_NON_TYPES.has(vMatch[1])) {
              const vName = vMatch[1];
              variables.set(vName, {
                name: vName,
                type: baseType,
                fullType,
                line: lineNo,
                column: Math.max(1, rawLine.indexOf(vName) + 1),
                source: 'var',
              });
            }
          }
        }
      }
    }

    // Update brace depth at end of line
    for (const ch of maskedLine) {
      if (ch === '{') braceDepth++;
      else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        while (classStack.length > 0 && braceDepth < classStack[classStack.length - 1].bodyDepth) {
          classStack.pop();
        }
      }
    }
  }

  return {
    importedSimpleNames,
    importedWildcards,
    insertImportLine,
    classes,
    variables,
    enclosingClass,
  };
}

const JAVA_IMPORT_MAP: Record<string, { pkg: string; fqcn: string }> = {
  Scanner: { pkg: 'java.util', fqcn: 'java.util.Scanner' },
  ArrayList: { pkg: 'java.util', fqcn: 'java.util.ArrayList' },
  LinkedList: { pkg: 'java.util', fqcn: 'java.util.LinkedList' },
  List: { pkg: 'java.util', fqcn: 'java.util.List' },
  HashMap: { pkg: 'java.util', fqcn: 'java.util.HashMap' },
  TreeMap: { pkg: 'java.util', fqcn: 'java.util.TreeMap' },
  LinkedHashMap: { pkg: 'java.util', fqcn: 'java.util.LinkedHashMap' },
  Map: { pkg: 'java.util', fqcn: 'java.util.Map' },
  HashSet: { pkg: 'java.util', fqcn: 'java.util.HashSet' },
  TreeSet: { pkg: 'java.util', fqcn: 'java.util.TreeSet' },
  Set: { pkg: 'java.util', fqcn: 'java.util.Set' },
  PriorityQueue: { pkg: 'java.util', fqcn: 'java.util.PriorityQueue' },
  Queue: { pkg: 'java.util', fqcn: 'java.util.Queue' },
  ArrayDeque: { pkg: 'java.util', fqcn: 'java.util.ArrayDeque' },
  Deque: { pkg: 'java.util', fqcn: 'java.util.Deque' },
  Stack: { pkg: 'java.util', fqcn: 'java.util.Stack' },
  Arrays: { pkg: 'java.util', fqcn: 'java.util.Arrays' },
  Collections: { pkg: 'java.util', fqcn: 'java.util.Collections' },
  Comparator: { pkg: 'java.util', fqcn: 'java.util.Comparator' },
  Locale: { pkg: 'java.util', fqcn: 'java.util.Locale' },
  BigInteger: { pkg: 'java.math', fqcn: 'java.math.BigInteger' },
  BigDecimal: { pkg: 'java.math', fqcn: 'java.math.BigDecimal' },
  File: { pkg: 'java.io', fqcn: 'java.io.File' },
  BufferedReader: { pkg: 'java.io', fqcn: 'java.io.BufferedReader' },
  InputStreamReader: { pkg: 'java.io', fqcn: 'java.io.InputStreamReader' },
  PrintWriter: { pkg: 'java.io', fqcn: 'java.io.PrintWriter' },
  IOException: { pkg: 'java.io', fqcn: 'java.io.IOException' },
  FileNotFoundException: { pkg: 'java.io', fqcn: 'java.io.FileNotFoundException' },
  LocalDate: { pkg: 'java.time', fqcn: 'java.time.LocalDate' },
  LocalDateTime: { pkg: 'java.time', fqcn: 'java.time.LocalDateTime' },
  DateTimeFormatter: { pkg: 'java.time.format', fqcn: 'java.time.format.DateTimeFormatter' },
};

export function diagnoseJava(code: string): IdeDiagnostic[] {
  if (!code.trim()) return [];
  const { rawLines, maskedLines, bracketErrors } = maskStringsAndComments(code, 'java');
  const analysis = analyzeJava(code, rawLines.length);
  const diags: IdeDiagnostic[] = [...bracketErrors];

  const stringVarNames = new Set<string>();
  for (const v of analysis.variables.values()) {
    if (v.type === 'String') stringVarNames.add(v.name);
  }

  for (let idx = 0; idx < maskedLines.length; idx++) {
    const lineNo = idx + 1;
    const masked = maskedLines[idx];
    const raw = rawLines[idx];
    const trimmed = masked.trim();
    if (!trimmed || trimmed.startsWith('import ') || trimmed.startsWith('package ')) continue;

    // 1. Comparing String with == or != (excluding null)
    const strEqRe = /\b([A-Za-z_]\w*)\s*(==|!=)\s*("[^"]*"|[A-Za-z_]\w*)/g;
    let m: RegExpExecArray | null;
    while ((m = strEqRe.exec(raw)) !== null) {
      const lhs = m[1];
      const op = m[2];
      const rhs = m[3];
      // Verify the operator isn't inside a comment/string via masked line
      const opOffset = m.index + m[0].indexOf(op);
      if (masked.slice(opOffset, opOffset + 2) !== op) continue;
      if (lhs === 'null' || rhs === 'null') continue;
      const rhsIsStrLiteral = rhs.startsWith('"');
      if (stringVarNames.has(lhs) || stringVarNames.has(rhs) || rhsIsStrLiteral) {
        const startCol = m.index + 1;
        const endCol = startCol + m[0].length;
        const replacement = op === '==' ? `${lhs}.equals(${rhs})` : `!${lhs}.equals(${rhs})`;
        diags.push({
          severity: 'warning',
          code: 'java-string-equals',
          message: `So sánh nội dung String trong Java nên dùng .equals() thay vì '${op}'.`,
          startLine: lineNo,
          startColumn: startCol,
          endLine: lineNo,
          endColumn: endCol,
          quickFix: {
            title: `Đổi thành ${replacement}`,
            startLine: lineNo,
            startColumn: startCol,
            endLine: lineNo,
            endColumn: endCol,
            text: replacement,
          },
        });
      }
    }

    // 2. Missing Java stdlib imports
    const identRe = /(?<![.\w])([A-Z][A-Za-z0-9_]*)\b/g;
    while ((m = identRe.exec(masked)) !== null) {
      const sym = m[1];
      const spec = JAVA_IMPORT_MAP[sym];
      if (!spec) continue;
      if (analysis.classes.has(sym)) continue;
      if (
        analysis.importedSimpleNames.has(sym) ||
        analysis.importedWildcards.has(`${spec.pkg}.*`)
      ) {
        continue;
      }
      const startCol = m.index + 1;
      diags.push({
        severity: 'warning',
        code: `java-missing-import-${sym}`,
        message: `Lớp '${sym}' chưa được import (${spec.fqcn}).`,
        startLine: lineNo,
        startColumn: startCol,
        endLine: lineNo,
        endColumn: startCol + sym.length,
        quickFix: {
          title: `Thêm 'import ${spec.fqcn};'`,
          startLine: analysis.insertImportLine,
          startColumn: 1,
          endLine: analysis.insertImportLine,
          endColumn: 1,
          text: `import ${spec.fqcn};\n`,
        },
      });
    }
  }

  return deduplicateDiagnostics(diags);
}

const SQL_CLAUSE_STOPWORDS = new Set([
  'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS',
  'JOIN', 'ON', 'USING', 'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC', 'DESC', 'LIMIT', 'OFFSET',
  'UNION', 'INTERSECT', 'EXCEPT', 'SET', 'VALUES', 'INTO', 'AND', 'OR', 'NOT', 'AS', 'WHEN',
  'THEN', 'ELSE', 'END', 'CASE', 'TOP', 'WITH', 'UPDATE', 'DELETE', 'INSERT', 'CREATE',
]);

export function analyzeSql(
  code: string,
  schema: SqlDatasetSchema,
  cursorOffset = code.length
): SqlAnalysis {
  const { masked } = maskStringsAndComments(code, 'sql');
  const ctes = new Map<string, SqlCteInfo>();
  const aliases = new Map<string, SqlAliasInfo>();
  const referencedSet = new Set<string>();

  const tableCanonicalByLower = new Map<string, string>();
  for (const t of schema.tables) {
    tableCanonicalByLower.set(t.name.toLowerCase(), t.name);
  }

  // 1. Extract CTE definitions: WITH cte1 (c1, c2) AS (SELECT ...), cte2 AS (...)
  const cteRe =
    /(?:\bWITH(?:\s+RECURSIVE)?|,)\s*([A-Za-z_]\w*)\s*(?:\(([^)]*)\))?\s+AS\s*\(\s*SELECT\b([\s\S]*?)\bFROM\b/gi;
  let m: RegExpExecArray | null;
  while ((m = cteRe.exec(masked)) !== null) {
    const cteName = m[1];
    if (SQL_CLAUSE_STOPWORDS.has(cteName.toUpperCase())) continue;
    const explicitCols = m[2]
      ? m[2]
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean)
      : [];
    const projectedCols: string[] = [];
    if (explicitCols.length === 0 && m[3]) {
      for (const expr of splitParams(m[3])) {
        const asAlias = /\bAS\s+([A-Za-z_]\w*)\s*$/i.exec(expr);
        if (asAlias) {
          projectedCols.push(asAlias[1]);
        } else {
          const bareCol = /(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)\s*$/.exec(expr);
          if (bareCol && !SQL_CLAUSE_STOPWORDS.has(bareCol[1].toUpperCase())) {
            projectedCols.push(bareCol[1]);
          }
        }
      }
    }
    const loc = offsetToLineCol(code, m.index + m[0].indexOf(cteName));
    ctes.set(cteName.toLowerCase(), {
      name: cteName,
      columns: explicitCols.length > 0 ? explicitCols : projectedCols,
      line: loc.line,
      column: loc.column,
    });
    tableCanonicalByLower.set(cteName.toLowerCase(), cteName);
  }

  // 2. Extract referenced tables & aliases from FROM / JOIN / UPDATE / INTO
  const tblRefRe =
    /\b(?:FROM|JOIN|UPDATE|INTO)\s+(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)(?:\s+(?:AS\s+)?([A-Za-z_]\w*))?/gi;
  while ((m = tblRefRe.exec(masked)) !== null) {
    const rawTable = m[1];
    if (SQL_CLAUSE_STOPWORDS.has(rawTable.toUpperCase())) continue;
    const canonical = tableCanonicalByLower.get(rawTable.toLowerCase()) ?? rawTable;
    referencedSet.add(canonical);

    const maybeAlias = m[2];
    if (maybeAlias && !SQL_CLAUSE_STOPWORDS.has(maybeAlias.toUpperCase())) {
      const loc = offsetToLineCol(code, m.index + m[0].lastIndexOf(maybeAlias));
      aliases.set(maybeAlias.toLowerCase(), {
        alias: maybeAlias,
        tableName: canonical,
        line: loc.line,
        column: loc.column,
      });
    }
  }

  // 3. Determine active clause before cursorOffset
  const beforeCursor = masked.slice(0, Math.max(0, Math.min(cursorOffset, masked.length)));
  let clauseContext: SqlClauseContext = 'general';
  const clauseRe =
    /\b(SELECT|FROM|INNER\s+JOIN|LEFT\s+(?:OUTER\s+)?JOIN|RIGHT\s+(?:OUTER\s+)?JOIN|FULL\s+(?:OUTER\s+)?JOIN|CROSS\s+JOIN|JOIN|WHERE|ON|GROUP\s+BY|HAVING|ORDER\s+BY|UPDATE|INTO|SET)\b/gi;
  let lastClause = '';
  while ((m = clauseRe.exec(beforeCursor)) !== null) {
    lastClause = m[1].replace(/\s+/g, ' ').toUpperCase();
  }
  if (
    lastClause === 'FROM' ||
    lastClause.endsWith('JOIN') ||
    lastClause === 'UPDATE' ||
    lastClause === 'INTO'
  ) {
    clauseContext = 'table';
  } else if (
    lastClause === 'SELECT' ||
    lastClause === 'WHERE' ||
    lastClause === 'ON' ||
    lastClause === 'GROUP BY' ||
    lastClause === 'HAVING' ||
    lastClause === 'ORDER BY' ||
    lastClause === 'SET'
  ) {
    clauseContext = 'column';
  }

  return {
    ctes,
    aliases,
    referencedTables: Array.from(referencedSet),
    clauseContext,
  };
}

export function diagnoseSql(code: string, dialect: SqlDialect): IdeDiagnostic[] {
  if (!code.trim()) return [];
  const { masked, bracketErrors } = maskStringsAndComments(code, 'sql');
  const diags: IdeDiagnostic[] = [...bracketErrors];

  // 1. = NULL / != NULL / <> NULL
  const nullEqRe = /(=|!=|<>)\s*NULL\b/gi;
  let m: RegExpExecArray | null;
  while ((m = nullEqRe.exec(masked)) !== null) {
    const start = offsetToLineCol(code, m.index);
    const end = offsetToLineCol(code, m.index + m[0].length);
    const isEq = m[1] === '=';
    const replacement = isEq ? 'IS NULL' : 'IS NOT NULL';
    diags.push({
      severity: 'warning',
      code: 'sql-null-equality',
      message: `So sánh với NULL bằng '${m[1]}' luôn trả về UNKNOWN — hãy dùng ${replacement}.`,
      startLine: start.line,
      startColumn: start.column,
      endLine: end.line,
      endColumn: end.column,
      quickFix: {
        title: `Đổi thành ${replacement}`,
        startLine: start.line,
        startColumn: start.column,
        endLine: end.line,
        endColumn: end.column,
        text: replacement,
      },
    });
  }

  // 2. UPDATE / DELETE without WHERE (per semicolon-delimited statement)
  let stmtOffset = 0;
  for (const stmt of masked.split(';')) {
    const trimmed = stmt.trim();
    if (
      (/^\bUPDATE\b[\s\S]+\bSET\b/i.test(trimmed) || /^\bDELETE\s+FROM\b/i.test(trimmed)) &&
      !/\bWHERE\b/i.test(trimmed)
    ) {
      const kwIdx = stmt.search(/\b(?:UPDATE|DELETE)\b/i);
      const start = offsetToLineCol(code, stmtOffset + Math.max(0, kwIdx));
      diags.push({
        severity: 'warning',
        code: 'sql-dml-no-where',
        message: 'Câu lệnh UPDATE/DELETE chưa có mệnh đề WHERE — sẽ tác động toàn bộ bảng!',
        startLine: start.line,
        startColumn: start.column,
        endLine: start.line,
        endColumn: start.column + 6,
      });
    }
    stmtOffset += stmt.length + 1;
  }

  // 3. Dialect mismatch checks with Quick Fixes
  if (dialect === 'mysql') {
    const mysqlMismatches: Array<{
      re: RegExp;
      msg: string;
      fixTitle?: string;
      fixText?: string;
    }> = [
      {
        re: /\bISNULL\s*\(/gi,
        msg: 'ISNULL(a, b) là cú pháp T-SQL; trong MySQL hãy dùng IFNULL(a, b) hoặc COALESCE(a, b).',
        fixTitle: 'Đổi sang IFNULL(',
        fixText: 'IFNULL(',
      },
      {
        re: /\bGETDATE\s*\(\s*\)/gi,
        msg: 'GETDATE() là hàm của T-SQL; trong MySQL hãy dùng NOW().',
        fixTitle: 'Đổi sang NOW()',
        fixText: 'NOW()',
      },
      {
        re: /\bSTRING_AGG\s*\(/gi,
        msg: 'STRING_AGG là cú pháp T-SQL; trong MySQL hãy dùng GROUP_CONCAT(...).',
      },
      {
        re: /\bSELECT\s+(?:DISTINCT\s+)?(TOP\s+\d+)\b/gi,
        msg: 'SELECT TOP N là cú pháp T-SQL; trong MySQL hãy dùng LIMIT N ở cuối câu lệnh.',
      },
    ];
    for (const rule of mysqlMismatches) {
      while ((m = rule.re.exec(masked)) !== null) {
        const start = offsetToLineCol(code, m.index);
        const end = offsetToLineCol(code, m.index + m[0].length);
        diags.push({
          severity: 'warning',
          code: 'sql-dialect-mismatch',
          message: rule.msg,
          startLine: start.line,
          startColumn: start.column,
          endLine: end.line,
          endColumn: end.column,
          quickFix:
            rule.fixTitle && rule.fixText
              ? {
                  title: rule.fixTitle,
                  startLine: start.line,
                  startColumn: start.column,
                  endLine: end.line,
                  endColumn: end.column,
                  text: rule.fixText,
                }
              : undefined,
        });
      }
    }
  } else {
    const tsqlMismatches: Array<{
      re: RegExp;
      msg: string;
      fixTitle?: string;
      fixText?: string;
    }> = [
      {
        re: /\bIFNULL\s*\(/gi,
        msg: 'IFNULL(a, b) là cú pháp MySQL; trong T-SQL hãy dùng ISNULL(a, b) hoặc COALESCE(a, b).',
        fixTitle: 'Đổi sang ISNULL(',
        fixText: 'ISNULL(',
      },
      {
        re: /\bNOW\s*\(\s*\)/gi,
        msg: 'NOW() là hàm của MySQL; trong T-SQL hãy dùng GETDATE().',
        fixTitle: 'Đổi sang GETDATE()',
        fixText: 'GETDATE()',
      },
      {
        re: /\bCURDATE\s*\(\s*\)/gi,
        msg: 'CURDATE() là hàm của MySQL; trong T-SQL hãy dùng CAST(GETDATE() AS DATE).',
        fixTitle: 'Đổi sang CAST(GETDATE() AS DATE)',
        fixText: 'CAST(GETDATE() AS DATE)',
      },
      {
        re: /\bGROUP_CONCAT\s*\(/gi,
        msg: 'GROUP_CONCAT là cú pháp MySQL; trong T-SQL hãy dùng STRING_AGG(col, sep).',
      },
      {
        re: /\bLIMIT\s+\d+\b/gi,
        msg: 'LIMIT N là cú pháp MySQL; trong T-SQL hãy dùng SELECT TOP N hoặc OFFSET ... FETCH NEXT.',
      },
    ];
    for (const rule of tsqlMismatches) {
      while ((m = rule.re.exec(masked)) !== null) {
        const start = offsetToLineCol(code, m.index);
        const end = offsetToLineCol(code, m.index + m[0].length);
        diags.push({
          severity: 'warning',
          code: 'sql-dialect-mismatch',
          message: rule.msg,
          startLine: start.line,
          startColumn: start.column,
          endLine: end.line,
          endColumn: end.column,
          quickFix:
            rule.fixTitle && rule.fixText
              ? {
                  title: rule.fixTitle,
                  startLine: start.line,
                  startColumn: start.column,
                  endLine: end.line,
                  endColumn: end.column,
                  text: rule.fixText,
                }
              : undefined,
        });
      }
    }
  }

  return deduplicateDiagnostics(diags);
}

function deduplicateDiagnostics(diags: IdeDiagnostic[]): IdeDiagnostic[] {
  const seen = new Set<string>();
  const out: IdeDiagnostic[] = [];
  for (const d of diags) {
    const key = `${d.code}:${d.startLine}:${d.startColumn}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

const CPP_STL_HEADER_MAP: Record<string, string> = {
  vector: 'vector',
  queue: 'queue',
  priority_queue: 'queue',
  stack: 'stack',
  deque: 'deque',
  set: 'set',
  multiset: 'set',
  map: 'map',
  unordered_map: 'unordered_map',
  unordered_set: 'unordered_set',
  sort: 'algorithm',
  lower_bound: 'algorithm',
  upper_bound: 'algorithm',
};

export function diagnoseCFamily(
  code: string,
  lang: 'c' | 'cpp' | 'javascript' | 'go' | 'rust'
): IdeDiagnostic[] {
  if (!code.trim()) return [];
  const { rawLines, maskedLines, masked, bracketErrors } = maskStringsAndComments(code, lang);
  const diags: IdeDiagnostic[] = [...bracketErrors];

  if (lang === 'c' || lang === 'cpp') {
    // gets() was removed in C11 / C++14 and fails compilation under GCC/G++
    const getsRe = /\bgets\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = getsRe.exec(masked)) !== null) {
      const start = offsetToLineCol(code, m.index);
      diags.push({
        severity: 'error',
        code: 'c-removed-gets',
        message:
          lang === 'cpp'
            ? 'Hàm gets() đã bị loại bỏ trong C++17 (gây lỗi CE) — hãy dùng getline(cin, s).'
            : 'Hàm gets() đã bị loại bỏ trong C11 (gây lỗi CE) — hãy dùng fgets(buf, sizeof(buf), stdin).',
        startLine: start.line,
        startColumn: start.column,
        endLine: start.line,
        endColumn: start.column + 4,
      });
    }

    // Gather #include headers
    const includedHeaders = new Set<string>();
    let lastIncludeLine = 0;
    for (let idx = 0; idx < rawLines.length; idx++) {
      const inc = /^\s*#\s*include\s*[<"]([^>"]+)[>"]/.exec(rawLines[idx]);
      if (inc) {
        includedHeaders.add(inc[1].trim());
        lastIncludeLine = idx + 1;
      }
    }
    const insertIncludeLine = lastIncludeLine + 1;

    if (lang === 'c') {
      const hasStdio = includedHeaders.has('stdio.h');
      if (!hasStdio) {
        const ioMatch = /\b(?:printf|scanf|puts|fgets|getchar|putchar)\s*\(/.exec(masked);
        if (ioMatch) {
          const start = offsetToLineCol(code, ioMatch.index);
          diags.push({
            severity: 'warning',
            code: 'c-missing-stdio',
            message: 'Chưa có #include <stdio.h> cho hàm nhập/xuất chuẩn C.',
            startLine: start.line,
            startColumn: start.column,
            endLine: start.line,
            endColumn: start.column + ioMatch[0].indexOf('('),
            quickFix: {
              title: 'Thêm #include <stdio.h>',
              startLine: insertIncludeLine,
              startColumn: 1,
              endLine: insertIncludeLine,
              endColumn: 1,
              text: '#include <stdio.h>\n',
            },
          });
        }
      }
    }

    if (lang === 'cpp') {
      const hasBits = includedHeaders.has('bits/stdc++.h');
      if (!hasBits) {
        if (!includedHeaders.has('iostream')) {
          const ioMatch = /(?<![.\w>])\b(?:cin|cout|cerr)\b/.exec(masked);
          if (ioMatch) {
            const start = offsetToLineCol(code, ioMatch.index);
            diags.push({
              severity: 'warning',
              code: 'cpp-missing-iostream',
              message: `Biểu tượng '${ioMatch[0]}' cần #include <iostream> hoặc #include <bits/stdc++.h>.`,
              startLine: start.line,
              startColumn: start.column,
              endLine: start.line,
              endColumn: start.column + ioMatch[0].length,
              quickFix: {
                title: 'Thêm #include <bits/stdc++.h>',
                startLine: insertIncludeLine,
                startColumn: 1,
                endLine: insertIncludeLine,
                endColumn: 1,
                text: '#include <bits/stdc++.h>\n',
              },
            });
          }
        }

        const stlRe =
          /(?<![.\w>])\b(vector|queue|priority_queue|stack|deque|set|multiset|map|unordered_map|unordered_set|sort|lower_bound|upper_bound)\b/g;
        const reportedHeaders = new Set<string>();
        for (let idx = 0; idx < maskedLines.length; idx++) {
          const lineMasked = maskedLines[idx];
          let sm: RegExpExecArray | null;
          while ((sm = stlRe.exec(lineMasked)) !== null) {
            const sym = sm[1];
            const header = CPP_STL_HEADER_MAP[sym];
            if (!header || includedHeaders.has(header) || reportedHeaders.has(header)) continue;
            reportedHeaders.add(header);
            const startCol = sm.index + 1;
            diags.push({
              severity: 'warning',
              code: `cpp-missing-header-${header}`,
              message: `'${sym}' cần #include <${header}> (hoặc #include <bits/stdc++.h>).`,
              startLine: idx + 1,
              startColumn: startCol,
              endLine: idx + 1,
              endColumn: startCol + sym.length,
              quickFix: {
                title: `Thêm #include <${header}>`,
                startLine: insertIncludeLine,
                startColumn: 1,
                endLine: insertIncludeLine,
                endColumn: 1,
                text: `#include <${header}>\n`,
              },
            });
          }
        }
      }
    }
  }

  if (lang === 'go') {
    const fmtUse = /\bfmt\.[A-Z]\w*/.exec(masked);
    if (fmtUse && !/["`]fmt["`]/.test(code)) {
      const start = offsetToLineCol(code, fmtUse.index);
      diags.push({
        severity: 'warning',
        code: 'go-missing-fmt',
        message: 'Gói "fmt" được sử dụng nhưng chưa được import.',
        startLine: start.line,
        startColumn: start.column,
        endLine: start.line,
        endColumn: start.column + 3,
      });
    }
  }

  return deduplicateDiagnostics(diags);
}
