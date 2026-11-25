import * as monaco from 'monaco-editor';
import { loader } from '@monaco-editor/react';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import type { SqlDatasetSchema, SqlDialect } from '../types/api';

// Configure Monaco to run 100% locally offline without CDN dependencies
const globalSelf = self as unknown as {
  MonacoEnvironment?: { getWorker: () => Worker };
};
if (!globalSelf.MonacoEnvironment) {
  globalSelf.MonacoEnvironment = {
    getWorker() {
      return new editorWorker();
    },
  };
}
loader.config({ monaco });

let ideInitialized = false;
let activeSqlDialect: SqlDialect = 'tsql';
let activeSqlSchema: SqlDatasetSchema = { tables: [] };

export function setActiveSqlIdeContext(dialect: SqlDialect, schema?: SqlDatasetSchema) {
  activeSqlDialect = dialect;
  activeSqlSchema = schema ?? { tables: [] };
}

function configureLanguageBehaviors() {
  // Python: smart auto-closing, comments, and indent/outdent after ':' / return
  monaco.languages.setLanguageConfiguration('python', {
    comments: {
      lineComment: '#',
      blockComment: ['"""', '"""'],
    },
    brackets: [
      ['{', '}'],
      ['[', ']'],
      ['(', ')'],
    ],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"', notIn: ['string'] },
      { open: "'", close: "'", notIn: ['string', 'comment'] },
      { open: '"""', close: '"""', notIn: ['string', 'comment'] },
    ],
    surroundingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
      { open: "'", close: "'" },
    ],
    indentationRules: {
      increaseIndentPattern:
        /^\s*(?:def|class|if|elif|else|for|while|with|try|except|finally|match|case)\b.*:\s*(?:#.*)?$/,
      decreaseIndentPattern: /^\s*(?:elif|else|except|finally)\b.*:\s*(?:#.*)?$/,
    },
    onEnterRules: [
      {
        beforeText: /^\s*(?:def|class|if|elif|else|for|while|with|try|except|finally|match|case)\b.*:\s*(?:#.*)?$/,
        action: { indentAction: monaco.languages.IndentAction.Indent },
      },
      {
        beforeText: /^\s*(?:return|pass|break|continue|raise)\b.*$/,
        action: { indentAction: monaco.languages.IndentAction.Outdent },
      },
    ],
  });

  // Java: full brace pair splitting on Enter, auto-closing quotes/brackets, comments
  monaco.languages.setLanguageConfiguration('java', {
    comments: {
      lineComment: '//',
      blockComment: ['/*', '*/'],
    },
    brackets: [
      ['{', '}'],
      ['[', ']'],
      ['(', ')'],
    ],
    autoClosingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"', notIn: ['string'] },
      { open: "'", close: "'", notIn: ['string', 'comment'] },
      { open: '/*', close: ' */', notIn: ['string'] },
    ],
    surroundingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
      { open: "'", close: "'" },
      { open: '<', close: '>' },
    ],
    indentationRules: {
      increaseIndentPattern: /^.*\{[^}"']*$/,
      decreaseIndentPattern: /^\s*\}.*$/,
    },
    onEnterRules: [
      {
        beforeText: /^.*\{\s*$/,
        afterText: /^\s*\}/,
        action: { indentAction: monaco.languages.IndentAction.IndentOutdent },
      },
      {
        beforeText: /^.*\{\s*$/,
        action: { indentAction: monaco.languages.IndentAction.Indent },
      },
    ],
  });

  // SQL: auto-closing brackets, single/double quotes, backticks, and '--' / '/* */' comments
  monaco.languages.setLanguageConfiguration('sql', {
    comments: {
      lineComment: '--',
      blockComment: ['/*', '*/'],
    },
    brackets: [
      ['{', '}'],
      ['[', ']'],
      ['(', ')'],
    ],
    autoClosingPairs: [
      { open: '(', close: ')' },
      { open: '[', close: ']' },
      { open: '{', close: '}' },
      { open: "'", close: "'", notIn: ['string', 'comment'] },
      { open: '"', close: '"', notIn: ['string', 'comment'] },
      { open: '`', close: '`', notIn: ['string', 'comment'] },
    ],
    surroundingPairs: [
      { open: '(', close: ')' },
      { open: '[', close: ']' },
      { open: "'", close: "'" },
      { open: '"', close: '"' },
      { open: '`', close: '`' },
    ],
  });
}

function registerPythonCompletions() {
  const K = monaco.languages.CompletionItemKind;
  const R = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

  const snippets: Array<[string, string, string]> = [
    ['def', 'def ${1:func}(${2:args}):\n    ${0:pass}', 'Định nghĩa hàm Python'],
    ['class', 'class ${1:ClassName}:\n    def __init__(self, ${2:args}):\n        ${0:pass}', 'Định nghĩa lớp OOP'],
    ['for', 'for ${1:i} in range(${2:n}):\n    ${0:pass}', 'Vòng lặp for range'],
    ['ifmain', 'if __name__ == "__main__":\n    ${0:solve()}', 'Điểm vào chương trình Python'],
    [
      'readt',
      't = int(input())\nfor _ in range(t):\n    ${0:pass}',
      'Đọc T bộ test CodePTIT',
    ],
    [
      'readfast',
      'data = sys.stdin.read().strip().split()\nidx = 0\n${0}',
      'Đọc toàn bộ token nhanh từ stdin',
    ],
    [
      'readfile',
      'with open("${1:DATA.in}", "r", encoding="utf-8") as f:\n    lines = [line.strip() for line in f if line.strip()]\n${0}',
      'Đọc tệp văn bản (DATA.in)',
    ],
    ['Counter', 'collections.Counter(${1:iterable})', 'Đếm tần suất phần tử (import collections)'],
    ['defaultdict', 'collections.defaultdict(${1:list})', 'Từ điển giá trị mặc định'],
    ['deque', 'collections.deque(${1})', 'Hàng đợi hai đầu O(1)'],
    ['cmp_to_key', 'functools.cmp_to_key(${1:cmp_fn})', 'Hàm so sánh tùy biến cho sorted()'],
    ['Decimal', 'Decimal(${1:"0"})', 'Số thập phân chính xác (from decimal import Decimal)'],
  ];

  const libs: Array<[string, string, string]> = [
    ['import sys', 'import sys', 'Đọc stdin nhanh (sys.stdin.read)'],
    ['import math', 'import math', 'Toán học: gcd, lcm, isqrt, sqrt, comb, factorial'],
    ['import re', 'import re', 'Biểu thức chính quy (findall, sub, match)'],
    ['import heapq', 'import heapq', 'Hàng đợi ưu tiên (heappush, heappop)'],
    ['import bisect', 'import bisect', 'Tìm kiếm nhị phân (bisect_left, bisect_right)'],
    ['import itertools', 'import itertools', 'Sinh tổ hợp, hoán vị (combinations, permutations)'],
    ['from collections import Counter, defaultdict, deque', 'from collections import Counter, defaultdict, deque', 'Cấu trúc dữ liệu chuẩn'],
    ['from decimal import Decimal', 'from decimal import Decimal', 'Số thực chính xác cao'],
    ['from functools import cmp_to_key', 'from functools import cmp_to_key', 'So sánh đa tiêu chí'],
    ['math.gcd', 'math.gcd(${1:a}, ${2:b})', 'Ước chung lớn nhất'],
    ['math.lcm', 'math.lcm(${1:a}, ${2:b})', 'Bội chung nhỏ nhất'],
    ['math.isqrt', 'math.isqrt(${1:n})', 'Căn bậc hai nguyên'],
    ['sorted', 'sorted(${1:items}, key=lambda x: ${2:x})', 'Sắp xếp trả về danh sách mới'],
    ['enumerate', 'enumerate(${1:items})', 'Duyệt kèm chỉ số và giá trị'],
    ['print', 'print(${1})', 'In ra stdout'],
    ['input', 'input().strip()', 'Đọc 1 dòng từ stdin'],
    ['list(map(int, input().split()))', 'list(map(int, input().split()))', 'Đọc mảng số nguyên trên 1 dòng'],
  ];

  const keywords = [
    'and', 'as', 'assert', 'break', 'continue', 'elif', 'else', 'except', 'False', 'finally',
    'from', 'global', 'import', 'in', 'is', 'lambda', 'None', 'nonlocal', 'not', 'or', 'pass',
    'raise', 'return', 'True', 'try', 'while', 'with', 'yield', 'len', 'range', 'sum', 'min',
    'max', 'abs', 'pow', 'round', 'set', 'dict', 'tuple', 'int', 'float', 'str', 'bool', 'zip',
  ];

  monaco.languages.registerCompletionItemProvider('python', {
    triggerCharacters: ['.', '_'],
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      return {
        suggestions: [
          ...snippets.map(([label, insertText, detail]) => ({
            label,
            kind: K.Snippet,
            insertText,
            insertTextRules: R,
            detail,
            range,
          })),
          ...libs.map(([label, insertText, detail]) => ({
            label,
            kind: label.startsWith('import') || label.startsWith('from') ? K.Module : K.Function,
            insertText,
            insertTextRules: R,
            detail,
            range,
          })),
          ...keywords.map((kw) => ({
            label: kw,
            kind: K.Keyword,
            insertText: kw,
            range,
          })),
        ],
      };
    },
  });
}

function registerJavaCompletions() {
  const K = monaco.languages.CompletionItemKind;
  const R = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

  const snippets: Array<[string, string, string]> = [
    [
      'psvm',
      'public static void main(String[] args) throws Exception {\n    ${0}\n}',
      'Hàm main chuẩn Java',
    ],
    ['sout', 'System.out.println(${1});', 'In dòng ra stdout'],
    ['souf', 'System.out.printf("${1:%s}\\n", ${2});', 'In có định dạng'],
    ['fori', 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n    ${0}\n}', 'Vòng lặp for theo chỉ số'],
    ['foreach', 'for (${1:var} ${2:item} : ${3:list}) {\n    ${0}\n}', 'Vòng lặp for-each'],
    ['sc', 'Scanner sc = new Scanner(System.in);', 'Khởi tạo Scanner đọc stdin'],
    [
      'scfile',
      'Scanner sc = new Scanner(new File("${1:DATA.in}"));',
      'Khởi tạo Scanner đọc tệp (CodePTIT)',
    ],
    [
      'cls',
      'class ${1:Item} implements Comparable<${1:Item}> {\n    private String ${2:id};\n\n    public ${1:Item}(String ${2:id}) {\n        this.${2:id} = ${2:id};\n    }\n\n    @Override\n    public int compareTo(${1:Item} other) {\n        return this.${2:id}.compareTo(other.${2:id});\n    }\n\n    @Override\n    public String toString() {\n        return ${2:id};\n    }\n}',
      'Lớp đối tượng OOP với Comparable & toString',
    ],
  ];

  const classes: Array<[string, string, string]> = [
    ['Scanner', 'Scanner', 'java.util.Scanner'],
    ['ArrayList', 'ArrayList<${1:Integer}>', 'Danh sách mảng động (java.util)'],
    ['HashMap', 'HashMap<${1:String}, ${2:Integer}>', 'Bảng băm O(1) (java.util)'],
    ['TreeMap', 'TreeMap<${1:String}, ${2:Integer}>', 'Map tự sắp xếp theo khóa (java.util)'],
    ['HashSet', 'HashSet<${1:Integer}>', 'Tập hợp không trùng lặp (java.util)'],
    ['TreeSet', 'TreeSet<${1:Integer}>', 'Tập hợp tự sắp xếp (java.util)'],
    ['PriorityQueue', 'PriorityQueue<${1:Integer}>', 'Hàng đợi ưu tiên (java.util)'],
    ['Stack', 'Stack<${1:Integer}>', 'Ngăn xếp (java.util)'],
    ['BigInteger', 'BigInteger', 'Số nguyên lớn (java.math.BigInteger)'],
    ['BigDecimal', 'BigDecimal', 'Số thập phân chính xác (java.math.BigDecimal)'],
    ['StringBuilder', 'StringBuilder', 'Xâu có thể thay đổi hiệu năng cao'],
    ['Collections.sort', 'Collections.sort(${1:list});', 'Sắp xếp danh sách'],
    ['Arrays.sort', 'Arrays.sort(${1:arr});', 'Sắp xếp mảng'],
    ['Integer.parseInt', 'Integer.parseInt(${1:s})', 'Chuyển String sang int'],
    ['Long.parseLong', 'Long.parseLong(${1:s})', 'Chuyển String sang long'],
    ['String.format', 'String.format("${1:%.2f}", ${2:val})', 'Định dạng chuỗi'],
    ['LocalDate', 'LocalDate', 'java.time.LocalDate'],
    ['DateTimeFormatter', 'DateTimeFormatter', 'java.time.format.DateTimeFormatter'],
    ['ObjectInputStream', 'ObjectInputStream', 'Đọc đối tượng từ tệp nhị phân (.in)'],
  ];

  const keywords = [
    'public', 'private', 'protected', 'class', 'interface', 'abstract', 'extends', 'implements',
    'static', 'final', 'void', 'return', 'import', 'new', 'this', 'super', 'if', 'else', 'for',
    'while', 'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally', 'throws', 'throw',
    'int', 'long', 'double', 'float', 'boolean', 'char', 'String', 'Override', 'null', 'true', 'false',
  ];

  monaco.languages.registerCompletionItemProvider('java', {
    triggerCharacters: ['.'],
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      return {
        suggestions: [
          ...snippets.map(([label, insertText, detail]) => ({
            label,
            kind: K.Snippet,
            insertText,
            insertTextRules: R,
            detail,
            range,
          })),
          ...classes.map(([label, insertText, detail]) => ({
            label,
            kind: K.Class,
            insertText,
            insertTextRules: R,
            detail,
            range,
          })),
          ...keywords.map((kw) => ({
            label: kw,
            kind: K.Keyword,
            insertText: kw,
            range,
          })),
        ],
      };
    },
  });
}

function registerSqlCompletions() {
  const K = monaco.languages.CompletionItemKind;
  const R = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

  const baseKeywords = [
    'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'BETWEEN', 'LIKE',
    'IS NULL', 'IS NOT NULL', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL OUTER JOIN',
    'ON', 'GROUP BY', 'HAVING', 'ORDER BY', 'ASC', 'DESC', 'UNION', 'UNION ALL',
    'INTERSECT', 'EXCEPT', 'EXISTS', 'NOT EXISTS', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
    'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'CREATE TABLE', 'ALTER TABLE',
    'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'COALESCE', 'NULLIF', 'CAST', 'AS',
    'ROW_NUMBER()', 'RANK()', 'DENSE_RANK()', 'OVER', 'PARTITION BY', 'WITH',
  ];

  const tsqlOnly: Array<[string, string, string]> = [
    ['TOP', 'TOP ${1:10}', 'T-SQL: giới hạn số dòng trả về'],
    ['GETDATE()', 'GETDATE()', 'T-SQL: thời gian hệ thống hiện tại'],
    ['ISNULL', 'ISNULL(${1:expr}, ${2:fallback})', 'T-SQL: thay thế giá trị NULL'],
    ['DATEDIFF', 'DATEDIFF(${1:day}, ${2:start_date}, ${3:end_date})', 'T-SQL: chênh lệch ngày'],
    ['DATEADD', 'DATEADD(${1:day}, ${2:1}, ${3:date})', 'T-SQL: cộng thêm thời gian'],
    ['STRING_AGG', 'STRING_AGG(${1:col}, \', \')', 'T-SQL: nối giá trị nhiều dòng'],
    ['IDENTITY(1,1)', 'IDENTITY(1,1)', 'T-SQL: cột khóa tự tăng'],
  ];

  const mysqlOnly: Array<[string, string, string]> = [
    ['LIMIT', 'LIMIT ${1:10}', 'MySQL: giới hạn số dòng trả về'],
    ['NOW()', 'NOW()', 'MySQL: thời gian hệ thống hiện tại'],
    ['CURDATE()', 'CURDATE()', 'MySQL: ngày hiện tại'],
    ['IFNULL', 'IFNULL(${1:expr}, ${2:fallback})', 'MySQL: thay thế giá trị NULL'],
    ['DATEDIFF', 'DATEDIFF(${1:end_date}, ${2:start_date})', 'MySQL: số ngày (end - start)'],
    ['DATE_FORMAT', 'DATE_FORMAT(${1:date}, \'%Y-%m-%d\')', 'MySQL: định dạng ngày'],
    ['GROUP_CONCAT', 'GROUP_CONCAT(${1:col} SEPARATOR \', \')', 'MySQL: nối giá trị nhiều dòng'],
    ['AUTO_INCREMENT', 'AUTO_INCREMENT', 'MySQL: cột khóa tự tăng'],
  ];

  const snippets: Array<[string, string, string]> = [
    [
      'SELECT ... FROM ... WHERE',
      'SELECT ${1:*}\nFROM ${2:table_name}\nWHERE ${3:condition}\nORDER BY ${4:id};',
      'Mẫu truy vấn SELECT cơ bản',
    ],
    [
      'INNER JOIN',
      'INNER JOIN ${1:TableB} ${2:b} ON ${3:a.id} = ${2:b}.${4:id}',
      'Kết nối hai bảng theo khóa',
    ],
    [
      'LEFT JOIN',
      'LEFT JOIN ${1:TableB} ${2:b} ON ${3:a.id} = ${2:b}.${4:id}',
      'Kết nối trái giữ bản ghi bảng bên trái',
    ],
    [
      'WITH CTE',
      'WITH ${1:cte} AS (\n    SELECT ${2:*}\n    FROM ${3:table_name}\n)\nSELECT *\nFROM ${1:cte};',
      'Biểu thức bảng chung (CTE)',
    ],
    [
      'CASE WHEN',
      'CASE\n    WHEN ${1:cond} THEN ${2:val1}\n    ELSE ${3:val2}\nEND',
      'Biểu thức rẽ nhánh điều kiện',
    ],
  ];

  monaco.languages.registerCompletionItemProvider('sql', {
    triggerCharacters: ['.', ' '],
    provideCompletionItems(model, position) {
      const linePrefix = model
        .getLineContent(position.lineNumber)
        .slice(0, position.column - 1);
      const dotMatch = /(\w+)\.(\w*)$/.exec(linePrefix);
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      // If user typed "TableName.", suggest matching columns for that table first
      if (dotMatch) {
        const tablePrefix = dotMatch[1].toLowerCase();
        const matchedTable = activeSqlSchema.tables.find(
          (t) => t.name.toLowerCase() === tablePrefix
        );
        if (matchedTable) {
          return {
            suggestions: matchedTable.columns.map((col) => ({
              label: col.name,
              kind: K.Field,
              insertText: col.name,
              detail: `${matchedTable.name}.${col.name} (${col.type})${col.pk ? ' [PK]' : ''}${col.fk ? ` [FK → ${col.fk}]` : ''}`,
              documentation: col.note || undefined,
              range,
            })),
          };
        }
      }

      const schemaSuggestions: monaco.languages.CompletionItem[] = [];
      for (const tbl of activeSqlSchema.tables) {
        schemaSuggestions.push({
          label: tbl.name,
          kind: K.Struct,
          insertText: tbl.name,
          detail: `Bảng (${tbl.columns.length} cột)${tbl.description ? ` — ${tbl.description}` : ''}`,
          sortText: `0_${tbl.name}`,
          range,
        });
        for (const col of tbl.columns) {
          schemaSuggestions.push({
            label: `${col.name} (${tbl.name})`,
            filterText: `${col.name} ${tbl.name}.${col.name}`,
            kind: K.Field,
            insertText: col.name,
            detail: `${col.type}${col.pk ? ' · PK' : ''}${col.fk ? ` · FK → ${col.fk}` : ''}`,
            sortText: `1_${col.name}`,
            range,
          });
        }
      }

      const dialectItems = activeSqlDialect === 'mysql' ? mysqlOnly : tsqlOnly;

      return {
        suggestions: [
          ...schemaSuggestions,
          ...snippets.map(([label, insertText, detail]) => ({
            label,
            kind: K.Snippet,
            insertText,
            insertTextRules: R,
            detail,
            sortText: `2_${label}`,
            range,
          })),
          ...dialectItems.map(([label, insertText, detail]) => ({
            label,
            kind: K.Function,
            insertText,
            insertTextRules: R,
            detail,
            sortText: `3_${label}`,
            range,
          })),
          ...baseKeywords.map((kw) => ({
            label: kw,
            kind: K.Keyword,
            insertText: kw,
            sortText: `4_${kw}`,
            range,
          })),
        ],
      };
    },
  });
}

function formatSqlDocument(text: string): string {
  const clauseBreakRe =
    /\b(SELECT|FROM|WHERE|INNER\s+JOIN|LEFT\s+(?:OUTER\s+)?JOIN|RIGHT\s+(?:OUTER\s+)?JOIN|FULL\s+(?:OUTER\s+)?JOIN|CROSS\s+JOIN|JOIN|GROUP\s+BY|HAVING|ORDER\s+BY|UNION\s+ALL|UNION|INTERSECT|EXCEPT|VALUES|SET)\b/gi;

  const lines = text.split(/\r?\n/);
  const out: string[] = [];

  for (const raw of lines) {
    const trimmed = raw.trimEnd();
    if (!trimmed) {
      out.push('');
      continue;
    }
    if (trimmed.trimStart().startsWith('--')) {
      out.push(trimmed);
      continue;
    }
    // Uppercase SQL clauses outside single/double/backtick quotes
    let result = '';
    let i = 0;
    while (i < trimmed.length) {
      const ch = trimmed[i];
      if (ch === "'" || ch === '"' || ch === '`') {
        const q = ch;
        let j = i + 1;
        while (j < trimmed.length && trimmed[j] !== q) j++;
        result += trimmed.slice(i, Math.min(j + 1, trimmed.length));
        i = j + 1;
      } else {
        let j = i;
        while (j < trimmed.length && !`'"\``.includes(trimmed[j])) j++;
        const segment = trimmed.slice(i, j).replace(clauseBreakRe, (m) =>
          m.replace(/\s+/g, ' ').toUpperCase()
        );
        result += segment;
        i = j;
      }
    }
    out.push(result);
  }
  return out.join('\n').replace(/\n*$/, '\n');
}

function formatJavaDocument(text: string): string {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let indent = 0;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }
    const leadingCloses = trimmed.startsWith('}') ? 1 : 0;
    const currentIndent = Math.max(0, indent - leadingCloses);
    out.push(`${'    '.repeat(currentIndent)}${trimmed}`);

    // Count net braces outside strings/comments
    let clean = trimmed.replace(/\/\/.*$/, '');
    clean = clean.replace(/"(?:\\.|[^"\\])*"/g, '""').replace(/'(?:\\.|[^'\\])*'/g, "''");
    const opens = (clean.match(/\{/g) || []).length;
    const closes = (clean.match(/\}/g) || []).length;
    indent = Math.max(0, indent + opens - closes);
  }
  return out.join('\n').replace(/\n*$/, '\n');
}

function formatPythonDocument(text: string): string {
  const lines = text.split(/\r?\n/).map((line) => {
    const match = /^([ \t]*)(.*)$/.exec(line);
    if (!match) return line.trimEnd();
    const ws = match[1].replace(/\t/g, '    ');
    return `${ws}${match[2].trimEnd()}`;
  });
  return lines.join('\n').replace(/\n*$/, '\n');
}

function registerDocumentFormatters() {
  const makeEdits = (model: monaco.editor.ITextModel, formatted: string) => {
    const current = model.getValue();
    if (formatted === current) return [];
    return [{ range: model.getFullModelRange(), text: formatted }];
  };

  monaco.languages.registerDocumentFormattingEditProvider('sql', {
    provideDocumentFormattingEdits(model) {
      return makeEdits(model, formatSqlDocument(model.getValue()));
    },
  });

  monaco.languages.registerDocumentFormattingEditProvider('java', {
    provideDocumentFormattingEdits(model) {
      return makeEdits(model, formatJavaDocument(model.getValue()));
    },
  });

  monaco.languages.registerDocumentFormattingEditProvider('python', {
    provideDocumentFormattingEdits(model) {
      return makeEdits(model, formatPythonDocument(model.getValue()));
    },
  });
}

export function ensureMonacoIdeConfigured() {
  if (ideInitialized) return;
  ideInitialized = true;
  configureLanguageBehaviors();
  registerPythonCompletions();
  registerJavaCompletions();
  registerSqlCompletions();
  registerDocumentFormatters();
}
