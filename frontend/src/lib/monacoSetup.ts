import * as monaco from 'monaco-editor';
import { loader } from '@monaco-editor/react';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import type { SqlDatasetSchema, SqlDialect } from '../types/api';
import {
  analyzeJava,
  analyzePython,
  analyzeSql,
  diagnoseCFamily,
  diagnoseJava,
  diagnosePython,
  diagnoseSql,
  type IdeDiagnostic,
  type IdeLanguage,
} from './ideAnalyzer';

export type MonacoEditorLanguage = IdeLanguage;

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

const DIAGNOSTIC_OWNER = 'stcode-ide';

let ideInitialized = false;
let activeSqlDialect: SqlDialect = 'tsql';
let activeSqlSchema: SqlDatasetSchema = { tables: [] };
const diagnosticsByModelUri = new Map<string, IdeDiagnostic[]>();

export function setActiveSqlIdeContext(dialect: SqlDialect, schema?: SqlDatasetSchema) {
  activeSqlDialect = dialect;
  activeSqlSchema = schema ?? { tables: [] };
}

export function clearIdeDiagnostics(model: monaco.editor.ITextModel | null) {
  if (!model) return;
  diagnosticsByModelUri.delete(model.uri.toString());
  monaco.editor.setModelMarkers(model, DIAGNOSTIC_OWNER, []);
}

export function runIdeDiagnostics(
  model: monaco.editor.ITextModel | null,
  language: MonacoEditorLanguage,
  sqlDialect: SqlDialect = activeSqlDialect
): { errors: number; warnings: number } {
  if (!model || model.isDisposed()) return { errors: 0, warnings: 0 };
  const code = model.getValue();
  const diags =
    language === 'python'
      ? diagnosePython(code)
      : language === 'java'
        ? diagnoseJava(code)
        : language === 'sql'
          ? diagnoseSql(code, sqlDialect)
          : diagnoseCFamily(code, language);

  diagnosticsByModelUri.set(model.uri.toString(), diags);

  const markers: monaco.editor.IMarkerData[] = diags.map((d) => ({
    severity:
      d.severity === 'error'
        ? monaco.MarkerSeverity.Error
        : d.severity === 'warning'
          ? monaco.MarkerSeverity.Warning
          : monaco.MarkerSeverity.Info,
    message: d.message,
    code: d.code,
    startLineNumber: d.startLine,
    startColumn: d.startColumn,
    endLineNumber: d.endLine,
    endColumn: d.endColumn,
    source: 'STCode IDE',
  }));
  monaco.editor.setModelMarkers(model, DIAGNOSTIC_OWNER, markers);

  let errors = 0;
  let warnings = 0;
  for (const d of diags) {
    if (d.severity === 'error') errors++;
    else if (d.severity === 'warning') warnings++;
  }
  return { errors, warnings };
}

interface MemberSpec {
  name: string;
  insertText?: string;
  signature: string;
  detail: string;
  doc: string;
  isProperty?: boolean;
}

interface FuncSigSpec {
  label: string;
  params: string[];
  doc: string;
}

// =============================================================================
// Python Knowledge Tables (Clean, Contextual — ZERO setup boilerplate!)
// =============================================================================
const PY_TYPE_MEMBERS: Record<string, MemberSpec[]> = {
  str: [
    { name: 'strip', insertText: 'strip()', signature: 'strip(chars=None) -> str', detail: 'str', doc: 'Xóa khoảng trắng (hoặc ký tự chỉ định) ở đầu và cuối chuỗi.' },
    { name: 'split', insertText: 'split(${1})', signature: 'split(sep=None, maxsplit=-1) -> list[str]', detail: 'str', doc: 'Tách chuỗi thành danh sách. Không truyền sep để tách theo mọi khoảng trắng.' },
    { name: 'splitlines', insertText: 'splitlines()', signature: 'splitlines() -> list[str]', detail: 'str', doc: 'Tách chuỗi theo từng dòng.' },
    { name: 'join', insertText: 'join(${1:iterable})', signature: 'join(iterable) -> str', detail: 'str', doc: 'Nối các phần tử chuỗi trong iterable bằng chuỗi hiện tại.' },
    { name: 'lower', insertText: 'lower()', signature: 'lower() -> str', detail: 'str', doc: 'Chuyển toàn bộ chuỗi sang chữ thường.' },
    { name: 'upper', insertText: 'upper()', signature: 'upper() -> str', detail: 'str', doc: 'Chuyển toàn bộ chuỗi sang chữ hoa.' },
    { name: 'title', insertText: 'title()', signature: 'title() -> str', detail: 'str', doc: 'Viết hoa chữ cái đầu mỗi từ.' },
    { name: 'replace', insertText: 'replace(${1:old}, ${2:new})', signature: 'replace(old, new, count=-1) -> str', detail: 'str', doc: 'Thay thế chuỗi con old bằng new.' },
    { name: 'find', insertText: 'find(${1:sub})', signature: 'find(sub, start=0, end=len) -> int', detail: 'str', doc: 'Tìm vị trí đầu tiên của chuỗi con (trả -1 nếu không thấy).' },
    { name: 'count', insertText: 'count(${1:sub})', signature: 'count(sub) -> int', detail: 'str', doc: 'Đếm số lần xuất hiện của chuỗi con.' },
    { name: 'startswith', insertText: 'startswith(${1:prefix})', signature: 'startswith(prefix) -> bool', detail: 'str', doc: 'Kiểm tra chuỗi có bắt đầu bằng prefix không.' },
    { name: 'endswith', insertText: 'endswith(${1:suffix})', signature: 'endswith(suffix) -> bool', detail: 'str', doc: 'Kiểm tra chuỗi có kết thúc bằng suffix không.' },
    { name: 'isdigit', insertText: 'isdigit()', signature: 'isdigit() -> bool', detail: 'str', doc: 'Kiểm tra toàn bộ chuỗi là chữ số.' },
    { name: 'isalpha', insertText: 'isalpha()', signature: 'isalpha() -> bool', detail: 'str', doc: 'Kiểm tra toàn bộ chuỗi là chữ cái.' },
    { name: 'isalnum', insertText: 'isalnum()', signature: 'isalnum() -> bool', detail: 'str', doc: 'Kiểm tra chuỗi chỉ gồm chữ cái và chữ số.' },
    { name: 'zfill', insertText: 'zfill(${1:width})', signature: 'zfill(width) -> str', detail: 'str', doc: 'Đệm số 0 vào bên trái cho đủ độ dài width.' },
  ],
  list: [
    { name: 'append', insertText: 'append(${1:x})', signature: 'append(x) -> None', detail: 'list', doc: 'Thêm phần tử x vào cuối danh sách (O(1)).' },
    { name: 'extend', insertText: 'extend(${1:iterable})', signature: 'extend(iterable) -> None', detail: 'list', doc: 'Nối thêm toàn bộ phần tử từ iterable vào cuối.' },
    { name: 'insert', insertText: 'insert(${1:i}, ${2:x})', signature: 'insert(i, x) -> None', detail: 'list', doc: 'Chèn phần tử x vào vị trí chỉ số i.' },
    { name: 'pop', insertText: 'pop(${1})', signature: 'pop(index=-1) -> Any', detail: 'list', doc: 'Xóa và trả về phần tử tại vị trí index (mặc định cuối).' },
    { name: 'remove', insertText: 'remove(${1:x})', signature: 'remove(x) -> None', detail: 'list', doc: 'Xóa phần tử đầu tiên có giá trị bằng x.' },
    { name: 'sort', insertText: 'sort(${1})', signature: 'sort(key=None, reverse=False) -> None', detail: 'list', doc: 'Sắp xếp danh sách tại chỗ (Timsort O(N log N)).' },
    { name: 'reverse', insertText: 'reverse()', signature: 'reverse() -> None', detail: 'list', doc: 'Đảo ngược thứ tự danh sách tại chỗ.' },
    { name: 'index', insertText: 'index(${1:x})', signature: 'index(x) -> int', detail: 'list', doc: 'Trả về chỉ số đầu tiên của x trong danh sách.' },
    { name: 'count', insertText: 'count(${1:x})', signature: 'count(x) -> int', detail: 'list', doc: 'Đếm số lần xuất hiện của x.' },
    { name: 'copy', insertText: 'copy()', signature: 'copy() -> list', detail: 'list', doc: 'Tạo bản sao nông (shallow copy) của danh sách.' },
    { name: 'clear', insertText: 'clear()', signature: 'clear() -> None', detail: 'list', doc: 'Xóa toàn bộ phần tử trong danh sách.' },
  ],
  dict: [
    { name: 'get', insertText: 'get(${1:key}, ${2:default})', signature: 'get(key, default=None) -> Any', detail: 'dict', doc: 'Lấy giá trị theo khóa, trả về default nếu không tồn tại (không báo KeyError).' },
    { name: 'items', insertText: 'items()', signature: 'items() -> dict_items', detail: 'dict', doc: 'Trả về tập các cặp (key, value) để duyệt vòng lặp.' },
    { name: 'keys', insertText: 'keys()', signature: 'keys() -> dict_keys', detail: 'dict', doc: 'Trả về danh sách các khóa.' },
    { name: 'values', insertText: 'values()', signature: 'values() -> dict_values', detail: 'dict', doc: 'Trả về danh sách các giá trị.' },
    { name: 'pop', insertText: 'pop(${1:key}, ${2:default})', signature: 'pop(key, default) -> Any', detail: 'dict', doc: 'Xóa khóa và trả về giá trị tương ứng.' },
    { name: 'setdefault', insertText: 'setdefault(${1:key}, ${2:default})', signature: 'setdefault(key, default=None) -> Any', detail: 'dict', doc: 'Trả về giá trị của key; nếu chưa có thì gán default.' },
    { name: 'update', insertText: 'update(${1:other})', signature: 'update(other) -> None', detail: 'dict', doc: 'Gộp các cặp key-value từ dict khác.' },
    { name: 'clear', insertText: 'clear()', signature: 'clear() -> None', detail: 'dict', doc: 'Xóa toàn bộ mục trong từ điển.' },
  ],
  set: [
    { name: 'add', insertText: 'add(${1:x})', signature: 'add(x) -> None', detail: 'set', doc: 'Thêm phần tử x vào tập hợp (O(1)).' },
    { name: 'discard', insertText: 'discard(${1:x})', signature: 'discard(x) -> None', detail: 'set', doc: 'Xóa phần tử x nếu tồn tại (không ném lỗi nếu không có).' },
    { name: 'remove', insertText: 'remove(${1:x})', signature: 'remove(x) -> None', detail: 'set', doc: 'Xóa phần tử x (ném KeyError nếu không tồn tại).' },
    { name: 'union', insertText: 'union(${1:other})', signature: 'union(other) -> set', detail: 'set', doc: 'Hợp hai tập hợp (tương đương a | b).' },
    { name: 'intersection', insertText: 'intersection(${1:other})', signature: 'intersection(other) -> set', detail: 'set', doc: 'Giao hai tập hợp (tương đương a & b).' },
    { name: 'difference', insertText: 'difference(${1:other})', signature: 'difference(other) -> set', detail: 'set', doc: 'Hiệu hai tập hợp (tương đương a - b).' },
    { name: 'update', insertText: 'update(${1:iterable})', signature: 'update(iterable) -> None', detail: 'set', doc: 'Thêm nhiều phần tử vào tập hợp.' },
    { name: 'clear', insertText: 'clear()', signature: 'clear() -> None', detail: 'set', doc: 'Xóa toàn bộ phần tử.' },
  ],
  tuple: [
    { name: 'count', insertText: 'count(${1:x})', signature: 'count(x) -> int', detail: 'tuple', doc: 'Đếm số lần xuất hiện của x trong tuple.' },
    { name: 'index', insertText: 'index(${1:x})', signature: 'index(x) -> int', detail: 'tuple', doc: 'Tìm vị trí đầu tiên của x trong tuple.' },
  ],
  Counter: [
    { name: 'most_common', insertText: 'most_common(${1:n})', signature: 'most_common(n=None) -> list[tuple]', detail: 'Counter', doc: 'Trả về n phần tử xuất hiện nhiều nhất.' },
    { name: 'items', insertText: 'items()', signature: 'items() -> dict_items', detail: 'Counter', doc: 'Duyệt các cặp (phần tử, tần suất).' },
    { name: 'get', insertText: 'get(${1:key}, 0)', signature: 'get(key, default=0) -> int', detail: 'Counter', doc: 'Lấy tần suất của key.' },
    { name: 'update', insertText: 'update(${1:iterable})', signature: 'update(iterable) -> None', detail: 'Counter', doc: 'Cộng dồn thêm tần suất từ iterable.' },
    { name: 'total', insertText: 'total()', signature: 'total() -> int', detail: 'Counter', doc: 'Tổng tất cả số đếm.' },
  ],
  defaultdict: [
    { name: 'get', insertText: 'get(${1:key})', signature: 'get(key, default=None)', detail: 'defaultdict', doc: 'Lấy giá trị mà không tự tạo khóa mới.' },
    { name: 'items', insertText: 'items()', signature: 'items()', detail: 'defaultdict', doc: 'Duyệt các cặp (key, value).' },
    { name: 'keys', insertText: 'keys()', signature: 'keys()', detail: 'defaultdict', doc: 'Trả về các khóa.' },
    { name: 'values', insertText: 'values()', signature: 'values()', detail: 'defaultdict', doc: 'Trả về các giá trị.' },
  ],
  deque: [
    { name: 'append', insertText: 'append(${1:x})', signature: 'append(x)', detail: 'deque', doc: 'Thêm phần tử vào cuối hàng đợi O(1).' },
    { name: 'appendleft', insertText: 'appendleft(${1:x})', signature: 'appendleft(x)', detail: 'deque', doc: 'Thêm phần tử vào đầu hàng đợi O(1).' },
    { name: 'pop', insertText: 'pop()', signature: 'pop()', detail: 'deque', doc: 'Lấy và xóa phần tử cuối O(1).' },
    { name: 'popleft', insertText: 'popleft()', signature: 'popleft()', detail: 'deque', doc: 'Lấy và xóa phần tử đầu O(1) (dùng cho BFS).' },
    { name: 'clear', insertText: 'clear()', signature: 'clear()', detail: 'deque', doc: 'Xóa toàn bộ phần tử.' },
  ],
  file: [
    { name: 'read', insertText: 'read()', signature: 'read() -> str', detail: 'file', doc: 'Đọc toàn bộ nội dung tệp thành một chuỗi.' },
    { name: 'readline', insertText: 'readline()', signature: 'readline() -> str', detail: 'file', doc: 'Đọc một dòng từ tệp.' },
    { name: 'readlines', insertText: 'readlines()', signature: 'readlines() -> list[str]', detail: 'file', doc: 'Đọc toàn bộ các dòng thành danh sách.' },
    { name: 'write', insertText: 'write(${1:s})', signature: 'write(s) -> int', detail: 'file', doc: 'Ghi chuỗi s ra tệp.' },
    { name: 'close', insertText: 'close()', signature: 'close() -> None', detail: 'file', doc: 'Đóng tệp.' },
  ],
};

const PY_MODULE_MEMBERS: Record<string, MemberSpec[]> = {
  math: [
    { name: 'gcd', insertText: 'gcd(${1:a}, ${2:b})', signature: 'math.gcd(*integers) -> int', detail: 'math', doc: 'Ước chung lớn nhất (hỗ trợ nhiều đối số từ Python 3.9+).' },
    { name: 'lcm', insertText: 'lcm(${1:a}, ${2:b})', signature: 'math.lcm(*integers) -> int', detail: 'math', doc: 'Bội chung nhỏ nhất.' },
    { name: 'sqrt', insertText: 'sqrt(${1:x})', signature: 'math.sqrt(x) -> float', detail: 'math', doc: 'Căn bậc hai số thực.' },
    { name: 'isqrt', insertText: 'isqrt(${1:n})', signature: 'math.isqrt(n) -> int', detail: 'math', doc: 'Căn bậc hai nguyên chính xác tuyệt đối (tránh sai số float với số lớn).' },
    { name: 'ceil', insertText: 'ceil(${1:x})', signature: 'math.ceil(x) -> int', detail: 'math', doc: 'Làm tròn lên số nguyên gần nhất.' },
    { name: 'floor', insertText: 'floor(${1:x})', signature: 'math.floor(x) -> int', detail: 'math', doc: 'Làm tròn xuống số nguyên gần nhất.' },
    { name: 'comb', insertText: 'comb(${1:n}, ${2:k})', signature: 'math.comb(n, k) -> int', detail: 'math', doc: 'Tổ hợp chập k của n: C(n, k).' },
    { name: 'perm', insertText: 'perm(${1:n}, ${2:k})', signature: 'math.perm(n, k) -> int', detail: 'math', doc: 'Chỉnh hợp chập k của n: P(n, k).' },
    { name: 'factorial', insertText: 'factorial(${1:n})', signature: 'math.factorial(n) -> int', detail: 'math', doc: 'Tính giai thừa n!.' },
    { name: 'hypot', insertText: 'hypot(${1:dx}, ${2:dy})', signature: 'math.hypot(*coords) -> float', detail: 'math', doc: 'Tính khoảng cách Euclid √(dx² + dy²).' },
    { name: 'log', insertText: 'log(${1:x})', signature: 'math.log(x, base=e) -> float', detail: 'math', doc: 'Logarit tự nhiên hoặc theo cơ số base.' },
    { name: 'log2', insertText: 'log2(${1:x})', signature: 'math.log2(x) -> float', detail: 'math', doc: 'Logarit cơ số 2.' },
    { name: 'log10', insertText: 'log10(${1:x})', signature: 'math.log10(x) -> float', detail: 'math', doc: 'Logarit cơ số 10.' },
    { name: 'fabs', insertText: 'fabs(${1:x})', signature: 'math.fabs(x) -> float', detail: 'math', doc: 'Giá trị tuyệt đối dạng float.' },
    { name: 'pi', insertText: 'pi', signature: 'math.pi: float', detail: 'hằng số math', doc: 'Hằng số π ≈ 3.141592653589793.', isProperty: true },
    { name: 'inf', insertText: 'inf', signature: 'math.inf: float', detail: 'hằng số math', doc: 'Vô cùng dương (+∞).', isProperty: true },
  ],
  sys: [
    { name: 'stdin', insertText: 'stdin', signature: 'sys.stdin', detail: 'sys', doc: 'Luồng nhập chuẩn (stdin.read(), stdin.readline()).', isProperty: true },
    { name: 'stdout', insertText: 'stdout', signature: 'sys.stdout', detail: 'sys', doc: 'Luồng xuất chuẩn (stdout.write()).', isProperty: true },
    { name: 'setrecursionlimit', insertText: 'setrecursionlimit(${1:10000})', signature: 'sys.setrecursionlimit(limit)', detail: 'sys', doc: 'Tăng giới hạn độ sâu đệ quy (mặc định 1000).' },
    { name: 'exit', insertText: 'exit(${1:0})', signature: 'sys.exit(code=0)', detail: 'sys', doc: 'Thoát chương trình.' },
  ],
  'sys.stdin': [
    { name: 'read', insertText: 'read()', signature: 'sys.stdin.read() -> str', detail: 'sys.stdin', doc: 'Đọc toàn bộ dữ liệu đầu vào một lần.' },
    { name: 'readline', insertText: 'readline()', signature: 'sys.stdin.readline() -> str', detail: 'sys.stdin', doc: 'Đọc nhanh một dòng từ stdin (kèm \\n).' },
    { name: 'readlines', insertText: 'readlines()', signature: 'sys.stdin.readlines() -> list[str]', detail: 'sys.stdin', doc: 'Đọc toàn bộ các dòng thành list.' },
  ],
  'sys.stdout': [
    { name: 'write', insertText: 'write(${1:text})', signature: 'sys.stdout.write(s) -> int', detail: 'sys.stdout', doc: 'Ghi chuỗi ra stdout nhanh (không tự xuống dòng).' },
  ],
  collections: [
    { name: 'Counter', insertText: 'Counter(${1:iterable})', signature: 'collections.Counter(iterable)', detail: 'collections', doc: 'Đếm tần suất xuất hiện các phần tử.' },
    { name: 'defaultdict', insertText: 'defaultdict(${1:list})', signature: 'collections.defaultdict(default_factory)', detail: 'collections', doc: 'Từ điển tự khởi tạo giá trị mặc định cho khóa mới.' },
    { name: 'deque', insertText: 'deque(${1})', signature: 'collections.deque(iterable=())', detail: 'collections', doc: 'Hàng đợi hai đầu O(1).' },
  ],
  itertools: [
    { name: 'combinations', insertText: 'combinations(${1:iterable}, ${2:r})', signature: 'itertools.combinations(iterable, r)', detail: 'itertools', doc: 'Sinh tất cả tổ hợp độ dài r không lặp.' },
    { name: 'permutations', insertText: 'permutations(${1:iterable}, ${2:r})', signature: 'itertools.permutations(iterable, r=None)', detail: 'itertools', doc: 'Sinh tất cả hoán vị độ dài r.' },
    { name: 'product', insertText: 'product(${1:a}, ${2:b})', signature: 'itertools.product(*iterables, repeat=1)', detail: 'itertools', doc: 'Tích Descartes của các tập đầu vào.' },
    { name: 'accumulate', insertText: 'accumulate(${1:iterable})', signature: 'itertools.accumulate(iterable)', detail: 'itertools', doc: 'Mảng cộng dồn (Prefix Sum).' },
  ],
  heapq: [
    { name: 'heappush', insertText: 'heappush(${1:heap}, ${2:item})', signature: 'heapq.heappush(heap, item)', detail: 'heapq', doc: 'Đẩy phần tử vào min-heap O(log N).' },
    { name: 'heappop', insertText: 'heappop(${1:heap})', signature: 'heapq.heappop(heap)', detail: 'heapq', doc: 'Lấy phần tử nhỏ nhất khỏi min-heap O(log N).' },
    { name: 'heapify', insertText: 'heapify(${1:list})', signature: 'heapq.heapify(x)', detail: 'heapq', doc: 'Biến danh sách thành min-heap tại chỗ trong O(N).' },
  ],
  bisect: [
    { name: 'bisect_left', insertText: 'bisect_left(${1:a}, ${2:x})', signature: 'bisect.bisect_left(a, x) -> int', detail: 'bisect', doc: 'Tìm vị trí đầu tiên >= x trên mảng đã sắp xếp (lower_bound).' },
    { name: 'bisect_right', insertText: 'bisect_right(${1:a}, ${2:x})', signature: 'bisect.bisect_right(a, x) -> int', detail: 'bisect', doc: 'Tìm vị trí đầu tiên > x trên mảng đã sắp xếp (upper_bound).' },
  ],
  re: [
    { name: 'findall', insertText: 'findall(${1:pattern}, ${2:string})', signature: 're.findall(pattern, string) -> list', detail: 're', doc: 'Tìm tất cả các khớp không giao nhau của regex.' },
    { name: 'sub', insertText: 'sub(${1:pattern}, ${2:repl}, ${3:string})', signature: 're.sub(pattern, repl, string) -> str', detail: 're', doc: 'Thay thế mọi khớp regex bằng chuỗi repl.' },
    { name: 'search', insertText: 'search(${1:pattern}, ${2:string})', signature: 're.search(pattern, string)', detail: 're', doc: 'Tìm khớp đầu tiên ở bất kỳ đâu trong chuỗi.' },
    { name: 'match', insertText: 'match(${1:pattern}, ${2:string})', signature: 're.match(pattern, string)', detail: 're', doc: 'Kiểm tra khớp từ đầu chuỗi.' },
    { name: 'split', insertText: 'split(${1:pattern}, ${2:string})', signature: 're.split(pattern, string) -> list[str]', detail: 're', doc: 'Tách chuỗi theo biểu thức chính quy.' },
  ],
  functools: [
    { name: 'cmp_to_key', insertText: 'cmp_to_key(${1:mycmp})', signature: 'functools.cmp_to_key(func)', detail: 'functools', doc: 'Chuyển hàm so sánh 2 tham số thành key cho sorted()/list.sort().' },
    { name: 'lru_cache', insertText: 'lru_cache(maxsize=None)', signature: '@functools.lru_cache(maxsize=128)', detail: 'functools', doc: 'Ghi nhớ kết quả đệ quy (Memoization).' },
    { name: 'reduce', insertText: 'reduce(${1:fn}, ${2:iterable})', signature: 'functools.reduce(function, iterable)', detail: 'functools', doc: 'Gộp dồn iterable theo hàm hai ngôi.' },
  ],
  decimal: [
    { name: 'Decimal', insertText: 'Decimal(${1:"0"})', signature: 'decimal.Decimal(value="0")', detail: 'decimal', doc: 'Số thập phân chính xác cao (tránh sai số dấu phẩy động).' },
    { name: 'ROUND_HALF_UP', insertText: 'ROUND_HALF_UP', signature: 'decimal.ROUND_HALF_UP', detail: 'decimal', doc: 'Làm tròn chuẩn 0.5 lên trên.', isProperty: true },
  ],
  json: [
    { name: 'loads', insertText: 'loads(${1:s})', signature: 'json.loads(s)', detail: 'json', doc: 'Giải mã chuỗi JSON sang dict/list Python.' },
    { name: 'dumps', insertText: 'dumps(${1:obj})', signature: 'json.dumps(obj)', detail: 'json', doc: 'Chuyển đối tượng Python sang chuỗi JSON.' },
    { name: 'load', insertText: 'load(${1:fp})', signature: 'json.load(fp)', detail: 'json', doc: 'Đọc trực tiếp JSON từ tệp.' },
  ],
};

const PY_BUILTINS: Array<{ name: string; insert: string; sig: FuncSigSpec }> = [
  { name: 'print', insert: 'print(${1})', sig: { label: 'print(*values, sep=" ", end="\\n")', params: ['*values', 'sep=" "', 'end="\\n"'], doc: 'In giá trị ra stdout.' } },
  { name: 'input', insert: 'input()', sig: { label: 'input() -> str', params: [], doc: 'Đọc 1 dòng từ stdin (trả về str; tránh truyền chuỗi nhắc khi chấm tự động).' } },
  { name: 'len', insert: 'len(${1:obj})', sig: { label: 'len(obj) -> int', params: ['obj'], doc: 'Trả về số phần tử / độ dài của chuỗi, list, dict, set.' } },
  { name: 'range', insert: 'range(${1:n})', sig: { label: 'range(start, stop, step=1)', params: ['start', 'stop', 'step=1'], doc: 'Sinh dãy số nguyên cho vòng lặp for.' } },
  { name: 'int', insert: 'int(${1:x})', sig: { label: 'int(x, base=10) -> int', params: ['x', 'base=10'], doc: 'Ép kiểu sang số nguyên (hỗ trợ số nguyên lớn vô hạn).' } },
  { name: 'float', insert: 'float(${1:x})', sig: { label: 'float(x) -> float', params: ['x'], doc: 'Ép kiểu sang số thực.' } },
  { name: 'str', insert: 'str(${1:x})', sig: { label: 'str(object) -> str', params: ['object'], doc: 'Chuyển đổi sang chuỗi ký tự.' } },
  { name: 'bool', insert: 'bool(${1:x})', sig: { label: 'bool(x) -> bool', params: ['x'], doc: 'Chuyển đổi sang kiểu đúng/sai.' } },
  { name: 'list', insert: 'list(${1})', sig: { label: 'list(iterable=()) -> list', params: ['iterable'], doc: 'Tạo danh sách từ iterable.' } },
  { name: 'dict', insert: 'dict(${1})', sig: { label: 'dict(**kwargs) -> dict', params: ['**kwargs'], doc: 'Tạo từ điển ánh xạ key → value.' } },
  { name: 'set', insert: 'set(${1})', sig: { label: 'set(iterable=()) -> set', params: ['iterable'], doc: 'Tạo tập hợp loại bỏ phần tử trùng lặp.' } },
  { name: 'tuple', insert: 'tuple(${1})', sig: { label: 'tuple(iterable=()) -> tuple', params: ['iterable'], doc: 'Tạo bộ giá trị bất biến.' } },
  { name: 'sum', insert: 'sum(${1:iterable})', sig: { label: 'sum(iterable, start=0)', params: ['iterable', 'start=0'], doc: 'Tính tổng các phần tử số.' } },
  { name: 'min', insert: 'min(${1:iterable})', sig: { label: 'min(iterable, key=None)', params: ['iterable', 'key=None'], doc: 'Tìm giá trị nhỏ nhất.' } },
  { name: 'max', insert: 'max(${1:iterable})', sig: { label: 'max(iterable, key=None)', params: ['iterable', 'key=None'], doc: 'Tìm giá trị lớn nhất.' } },
  { name: 'abs', insert: 'abs(${1:x})', sig: { label: 'abs(x)', params: ['x'], doc: 'Giá trị tuyệt đối.' } },
  { name: 'round', insert: 'round(${1:number}, ${2:ndigits})', sig: { label: 'round(number, ndigits=None)', params: ['number', 'ndigits'], doc: 'Làm tròn số (lưu ý round() dùng Banker rounding với .5).' } },
  { name: 'pow', insert: 'pow(${1:base}, ${2:exp})', sig: { label: 'pow(base, exp, mod=None)', params: ['base', 'exp', 'mod=None'], doc: 'Tính lũy thừa; truyền tham số thứ 3 để lũy thừa đồng dư O(log exp).' } },
  { name: 'sorted', insert: 'sorted(${1:iterable})', sig: { label: 'sorted(iterable, key=None, reverse=False) -> list', params: ['iterable', 'key=None', 'reverse=False'], doc: 'Trả về danh sách mới đã được sắp xếp.' } },
  { name: 'reversed', insert: 'reversed(${1:seq})', sig: { label: 'reversed(seq)', params: ['seq'], doc: 'Trả về bộ lặp duyệt ngược.' } },
  { name: 'enumerate', insert: 'enumerate(${1:iterable})', sig: { label: 'enumerate(iterable, start=0)', params: ['iterable', 'start=0'], doc: 'Duyệt kèm chỉ số (i, value).' } },
  { name: 'zip', insert: 'zip(${1:iter1}, ${2:iter2})', sig: { label: 'zip(*iterables)', params: ['*iterables'], doc: 'Ghép song song từng phần tử từ nhiều iterable.' } },
  { name: 'map', insert: 'map(${1:func}, ${2:iterable})', sig: { label: 'map(func, iterable)', params: ['func', 'iterable'], doc: 'Áp dụng hàm func lên từng phần tử (vd map(int, input().split())).' } },
  { name: 'filter', insert: 'filter(${1:func}, ${2:iterable})', sig: { label: 'filter(func, iterable)', params: ['func', 'iterable'], doc: 'Lọc các phần tử thỏa điều kiện.' } },
  { name: 'any', insert: 'any(${1:iterable})', sig: { label: 'any(iterable) -> bool', params: ['iterable'], doc: 'Trả về True nếu có ít nhất 1 phần tử đúng.' } },
  { name: 'all', insert: 'all(${1:iterable})', sig: { label: 'all(iterable) -> bool', params: ['iterable'], doc: 'Trả về True nếu mọi phần tử đều đúng.' } },
  { name: 'ord', insert: 'ord(${1:c})', sig: { label: 'ord(c) -> int', params: ['c'], doc: 'Lấy mã Unicode/ASCII của ký tự.' } },
  { name: 'chr', insert: 'chr(${1:i})', sig: { label: 'chr(i) -> str', params: ['i'], doc: 'Chuyển mã Unicode/ASCII thành ký tự.' } },
  { name: 'divmod', insert: 'divmod(${1:a}, ${2:b})', sig: { label: 'divmod(a, b) -> (a // b, a % b)', params: ['a', 'b'], doc: 'Trả về đồng thời thương nguyên và số dư.' } },
  { name: 'open', insert: 'open(${1:"DATA.in"}, "r", encoding="utf-8")', sig: { label: 'open(file, mode="r", encoding=None)', params: ['file', 'mode="r"', 'encoding=None'], doc: 'Mở tệp tin (nên dùng với with open(...) as f).' } },
];

const PY_CORE_KEYWORDS = [
  'if', 'elif', 'else', 'for', 'while', 'def', 'class', 'return', 'in', 'not', 'and', 'or', 'is',
  'True', 'False', 'None', 'break', 'continue', 'pass', 'with', 'as', 'try', 'except', 'finally',
  'raise', 'import', 'from', 'lambda', 'yield', 'global', 'nonlocal', 'del', 'assert',
];

// =============================================================================
// Java Knowledge Tables (Type-Aware Members, Static APIs, Imports — NO setup boilerplate!)
// =============================================================================
const JAVA_TYPE_MEMBERS: Record<string, MemberSpec[]> = {
  Scanner: [
    { name: 'nextInt', insertText: 'nextInt()', signature: 'int nextInt()', detail: 'Scanner', doc: 'Đọc số nguyên int tiếp theo.' },
    { name: 'nextLong', insertText: 'nextLong()', signature: 'long nextLong()', detail: 'Scanner', doc: 'Đọc số nguyên 64-bit long.' },
    { name: 'nextDouble', insertText: 'nextDouble()', signature: 'double nextDouble()', detail: 'Scanner', doc: 'Đọc số thực double.' },
    { name: 'next', insertText: 'next()', signature: 'String next()', detail: 'Scanner', doc: 'Đọc một token chuỗi (tách theo khoảng trắng).' },
    { name: 'nextLine', insertText: 'nextLine()', signature: 'String nextLine()', detail: 'Scanner', doc: 'Đọc cả dòng đến ký tự xuống dòng. Lưu ý gọi thừa nextLine() sau nextInt()/nextDouble() để tránh trôi dòng.' },
    { name: 'hasNext', insertText: 'hasNext()', signature: 'boolean hasNext()', detail: 'Scanner', doc: 'Kiểm tra còn token nào trong luồng nhập không (dùng khi đọc tới EOF).' },
    { name: 'hasNextInt', insertText: 'hasNextInt()', signature: 'boolean hasNextInt()', detail: 'Scanner', doc: 'Kiểm tra token tiếp theo có phải số nguyên int không.' },
    { name: 'hasNextLine', insertText: 'hasNextLine()', signature: 'boolean hasNextLine()', detail: 'Scanner', doc: 'Kiểm tra còn dòng tiếp theo không.' },
    { name: 'close', insertText: 'close()', signature: 'void close()', detail: 'Scanner', doc: 'Đóng luồng đọc.' },
  ],
  String: [
    { name: 'length', insertText: 'length()', signature: 'int length()', detail: 'String', doc: 'Độ dài chuỗi (số ký tự).' },
    { name: 'charAt', insertText: 'charAt(${1:index})', signature: 'char charAt(int index)', detail: 'String', doc: 'Lấy ký tự tại chỉ số index (từ 0).' },
    { name: 'substring', insertText: 'substring(${1:beginIndex}, ${2:endIndex})', signature: 'String substring(int beginIndex, int endIndex)', detail: 'String', doc: 'Cắt chuỗi con từ beginIndex đến trước endIndex.' },
    { name: 'trim', insertText: 'trim()', signature: 'String trim()', detail: 'String', doc: 'Xóa khoảng trắng ở đầu và cuối chuỗi.' },
    { name: 'split', insertText: 'split(${1:"\\\\s+"})', signature: 'String[] split(String regex)', detail: 'String', doc: 'Tách chuỗi theo regex (dùng "\\\\s+" để tách theo mọi khoảng trắng).' },
    { name: 'equals', insertText: 'equals(${1:other})', signature: 'boolean equals(Object other)', detail: 'String', doc: 'So sánh nội dung 2 chuỗi (luôn dùng thay cho ==).' },
    { name: 'equalsIgnoreCase', insertText: 'equalsIgnoreCase(${1:other})', signature: 'boolean equalsIgnoreCase(String other)', detail: 'String', doc: 'So sánh nội dung chuỗi không phân biệt hoa/thường.' },
    { name: 'compareTo', insertText: 'compareTo(${1:other})', signature: 'int compareTo(String other)', detail: 'String', doc: 'So sánh thứ tự từ điển (<0, =0, >0).' },
    { name: 'toLowerCase', insertText: 'toLowerCase()', signature: 'String toLowerCase()', detail: 'String', doc: 'Chuyển sang chữ thường.' },
    { name: 'toUpperCase', insertText: 'toUpperCase()', signature: 'String toUpperCase()', detail: 'String', doc: 'Chuyển sang chữ hoa.' },
    { name: 'contains', insertText: 'contains(${1:s})', signature: 'boolean contains(CharSequence s)', detail: 'String', doc: 'Kiểm tra chứa chuỗi con.' },
    { name: 'indexOf', insertText: 'indexOf(${1:str})', signature: 'int indexOf(String str)', detail: 'String', doc: 'Tìm vị trí đầu tiên của chuỗi con (-1 nếu không có).' },
    { name: 'replace', insertText: 'replace(${1:target}, ${2:replacement})', signature: 'String replace(CharSequence target, CharSequence replacement)', detail: 'String', doc: 'Thay thế chuỗi con (không dùng regex).' },
    { name: 'startsWith', insertText: 'startsWith(${1:prefix})', signature: 'boolean startsWith(String prefix)', detail: 'String', doc: 'Kiểm tra tiền tố.' },
    { name: 'endsWith', insertText: 'endsWith(${1:suffix})', signature: 'boolean endsWith(String suffix)', detail: 'String', doc: 'Kiểm tra hậu tố.' },
    { name: 'isEmpty', insertText: 'isEmpty()', signature: 'boolean isEmpty()', detail: 'String', doc: 'Kiểm tra chuỗi rỗng (length == 0).' },
    { name: 'toCharArray', insertText: 'toCharArray()', signature: 'char[] toCharArray()', detail: 'String', doc: 'Chuyển chuỗi thành mảng ký tự char[].' },
  ],
  StringBuilder: [
    { name: 'append', insertText: 'append(${1:val})', signature: 'StringBuilder append(val)', detail: 'StringBuilder', doc: 'Nối thêm dữ liệu vào cuối O(1).' },
    { name: 'reverse', insertText: 'reverse()', signature: 'StringBuilder reverse()', detail: 'StringBuilder', doc: 'Đảo ngược chuỗi tại chỗ.' },
    { name: 'toString', insertText: 'toString()', signature: 'String toString()', detail: 'StringBuilder', doc: 'Chuyển sang String.' },
    { name: 'length', insertText: 'length()', signature: 'int length()', detail: 'StringBuilder', doc: 'Độ dài hiện tại.' },
    { name: 'charAt', insertText: 'charAt(${1:index})', signature: 'char charAt(int index)', detail: 'StringBuilder', doc: 'Lấy ký tự tại vị trí index.' },
    { name: 'setCharAt', insertText: 'setCharAt(${1:index}, ${2:ch})', signature: 'void setCharAt(int index, char ch)', detail: 'StringBuilder', doc: 'Thay đổi ký tự tại vị trí index.' },
    { name: 'deleteCharAt', insertText: 'deleteCharAt(${1:index})', signature: 'StringBuilder deleteCharAt(int index)', detail: 'StringBuilder', doc: 'Xóa ký tự tại vị trí index.' },
  ],
  Array: [
    { name: 'length', insertText: 'length', signature: 'final int length', detail: 'Array', doc: 'Số phần tử của mảng.', isProperty: true },
    { name: 'clone', insertText: 'clone()', signature: 'T[] clone()', detail: 'Array', doc: 'Tạo bản sao nông của mảng.' },
  ],
  ArrayList: [
    { name: 'add', insertText: 'add(${1:e})', signature: 'boolean add(E e)', detail: 'List', doc: 'Thêm phần tử vào cuối danh sách.' },
    { name: 'get', insertText: 'get(${1:index})', signature: 'E get(int index)', detail: 'List', doc: 'Lấy phần tử tại chỉ số index.' },
    { name: 'set', insertText: 'set(${1:index}, ${2:element})', signature: 'E set(int index, E element)', detail: 'List', doc: 'Gán lại phần tử tại chỉ số index.' },
    { name: 'remove', insertText: 'remove(${1:index})', signature: 'E remove(int index)', detail: 'List', doc: 'Xóa phần tử tại vị trí index hoặc theo giá trị.' },
    { name: 'size', insertText: 'size()', signature: 'int size()', detail: 'List', doc: 'Số phần tử hiện có.' },
    { name: 'isEmpty', insertText: 'isEmpty()', signature: 'boolean isEmpty()', detail: 'List', doc: 'Kiểm tra danh sách rỗng.' },
    { name: 'contains', insertText: 'contains(${1:o})', signature: 'boolean contains(Object o)', detail: 'List', doc: 'Kiểm tra phần tử có trong danh sách không.' },
    { name: 'indexOf', insertText: 'indexOf(${1:o})', signature: 'int indexOf(Object o)', detail: 'List', doc: 'Vị trí đầu tiên của phần tử (-1 nếu không có).' },
    { name: 'sort', insertText: 'sort(${1:comparator})', signature: 'void sort(Comparator<? super E> c)', detail: 'List', doc: 'Sắp xếp danh sách theo Comparator.' },
    { name: 'clear', insertText: 'clear()', signature: 'void clear()', detail: 'List', doc: 'Xóa toàn bộ phần tử.' },
  ],
  HashMap: [
    { name: 'put', insertText: 'put(${1:key}, ${2:value})', signature: 'V put(K key, V value)', detail: 'Map', doc: 'Thêm hoặc cập nhật cặp key-value.' },
    { name: 'get', insertText: 'get(${1:key})', signature: 'V get(Object key)', detail: 'Map', doc: 'Lấy giá trị theo key (trả null nếu không tồn tại).' },
    { name: 'getOrDefault', insertText: 'getOrDefault(${1:key}, ${2:defaultValue})', signature: 'V getOrDefault(Object key, V defaultValue)', detail: 'Map', doc: 'Lấy giá trị theo key, trả defaultValue nếu chưa có (rất gọn khi đếm tần suất).' },
    { name: 'containsKey', insertText: 'containsKey(${1:key})', signature: 'boolean containsKey(Object key)', detail: 'Map', doc: 'Kiểm tra khóa đã tồn tại chưa.' },
    { name: 'containsValue', insertText: 'containsValue(${1:val})', signature: 'boolean containsValue(Object value)', detail: 'Map', doc: 'Kiểm tra giá trị có tồn tại không.' },
    { name: 'remove', insertText: 'remove(${1:key})', signature: 'V remove(Object key)', detail: 'Map', doc: 'Xóa mục theo khóa.' },
    { name: 'keySet', insertText: 'keySet()', signature: 'Set<K> keySet()', detail: 'Map', doc: 'Tập hợp tất cả các khóa.' },
    { name: 'values', insertText: 'values()', signature: 'Collection<V> values()', detail: 'Map', doc: 'Tập hợp tất cả các giá trị.' },
    { name: 'entrySet', insertText: 'entrySet()', signature: 'Set<Map.Entry<K, V>> entrySet()', detail: 'Map', doc: 'Tập các cặp Entry (getKey(), getValue()).' },
    { name: 'size', insertText: 'size()', signature: 'int size()', detail: 'Map', doc: 'Số cặp key-value.' },
    { name: 'isEmpty', insertText: 'isEmpty()', signature: 'boolean isEmpty()', detail: 'Map', doc: 'Kiểm tra Map rỗng.' },
  ],
  HashSet: [
    { name: 'add', insertText: 'add(${1:e})', signature: 'boolean add(E e)', detail: 'Set', doc: 'Thêm phần tử vào tập hợp O(1).' },
    { name: 'contains', insertText: 'contains(${1:o})', signature: 'boolean contains(Object o)', detail: 'Set', doc: 'Kiểm tra phần tử có trong tập hợp không.' },
    { name: 'remove', insertText: 'remove(${1:o})', signature: 'boolean remove(Object o)', detail: 'Set', doc: 'Xóa phần tử khỏi tập hợp.' },
    { name: 'size', insertText: 'size()', signature: 'int size()', detail: 'Set', doc: 'Số phần tử duy nhất.' },
    { name: 'isEmpty', insertText: 'isEmpty()', signature: 'boolean isEmpty()', detail: 'Set', doc: 'Kiểm tra tập rỗng.' },
    { name: 'clear', insertText: 'clear()', signature: 'void clear()', detail: 'Set', doc: 'Xóa sạch tập hợp.' },
  ],
  PriorityQueue: [
    { name: 'offer', insertText: 'offer(${1:e})', signature: 'boolean offer(E e)', detail: 'Queue', doc: 'Thêm phần tử vào hàng đợi ưu tiên O(log N).' },
    { name: 'add', insertText: 'add(${1:e})', signature: 'boolean add(E e)', detail: 'Queue', doc: 'Thêm phần tử vào hàng đợi.' },
    { name: 'poll', insertText: 'poll()', signature: 'E poll()', detail: 'Queue', doc: 'Lấy và xóa phần tử đầu (trả null nếu rỗng).' },
    { name: 'peek', insertText: 'peek()', signature: 'E peek()', detail: 'Queue', doc: 'Xem phần tử đầu mà không xóa.' },
    { name: 'size', insertText: 'size()', signature: 'int size()', detail: 'Queue', doc: 'Số phần tử hiện có.' },
    { name: 'isEmpty', insertText: 'isEmpty()', signature: 'boolean isEmpty()', detail: 'Queue', doc: 'Kiểm tra rỗng.' },
  ],
  Stack: [
    { name: 'push', insertText: 'push(${1:item})', signature: 'E push(E item)', detail: 'Stack', doc: 'Đẩy phần tử lên đỉnh ngăn xếp.' },
    { name: 'pop', insertText: 'pop()', signature: 'E pop()', detail: 'Stack', doc: 'Lấy và xóa phần tử ở đỉnh.' },
    { name: 'peek', insertText: 'peek()', signature: 'E peek()', detail: 'Stack', doc: 'Xem phần tử ở đỉnh không xóa.' },
    { name: 'isEmpty', insertText: 'isEmpty()', signature: 'boolean isEmpty()', detail: 'Stack', doc: 'Kiểm tra ngăn xếp rỗng.' },
    { name: 'size', insertText: 'size()', signature: 'int size()', detail: 'Stack', doc: 'Số phần tử.' },
  ],
  BigInteger: [
    { name: 'add', insertText: 'add(${1:val})', signature: 'BigInteger add(BigInteger val)', detail: 'BigInteger', doc: 'Cộng hai số nguyên lớn.' },
    { name: 'subtract', insertText: 'subtract(${1:val})', signature: 'BigInteger subtract(BigInteger val)', detail: 'BigInteger', doc: 'Trừ hai số nguyên lớn.' },
    { name: 'multiply', insertText: 'multiply(${1:val})', signature: 'BigInteger multiply(BigInteger val)', detail: 'BigInteger', doc: 'Nhân hai số nguyên lớn.' },
    { name: 'divide', insertText: 'divide(${1:val})', signature: 'BigInteger divide(BigInteger val)', detail: 'BigInteger', doc: 'Chia nguyên hai số nguyên lớn.' },
    { name: 'mod', insertText: 'mod(${1:m})', signature: 'BigInteger mod(BigInteger m)', detail: 'BigInteger', doc: 'Chia lấy dư (luôn dương).' },
    { name: 'gcd', insertText: 'gcd(${1:val})', signature: 'BigInteger gcd(BigInteger val)', detail: 'BigInteger', doc: 'Ước chung lớn nhất.' },
    { name: 'abs', insertText: 'abs()', signature: 'BigInteger abs()', detail: 'BigInteger', doc: 'Giá trị tuyệt đối.' },
    { name: 'pow', insertText: 'pow(${1:exp})', signature: 'BigInteger pow(int exponent)', detail: 'BigInteger', doc: 'Lũy thừa số nguyên lớn.' },
    { name: 'compareTo', insertText: 'compareTo(${1:val})', signature: 'int compareTo(BigInteger val)', detail: 'BigInteger', doc: 'So sánh 2 BigInteger.' },
  ],
  BufferedReader: [
    { name: 'readLine', insertText: 'readLine()', signature: 'String readLine() throws IOException', detail: 'BufferedReader', doc: 'Đọc nhanh 1 dòng (trả null khi hết EOF).' },
    { name: 'close', insertText: 'close()', signature: 'void close()', detail: 'BufferedReader', doc: 'Đóng luồng.' },
  ],
};
// Share common interface/subclass member sets
JAVA_TYPE_MEMBERS.List = JAVA_TYPE_MEMBERS.ArrayList;
JAVA_TYPE_MEMBERS.LinkedList = JAVA_TYPE_MEMBERS.ArrayList;
JAVA_TYPE_MEMBERS.Map = JAVA_TYPE_MEMBERS.HashMap;
JAVA_TYPE_MEMBERS.TreeMap = JAVA_TYPE_MEMBERS.HashMap;
JAVA_TYPE_MEMBERS.LinkedHashMap = JAVA_TYPE_MEMBERS.HashMap;
JAVA_TYPE_MEMBERS.Set = JAVA_TYPE_MEMBERS.HashSet;
JAVA_TYPE_MEMBERS.TreeSet = JAVA_TYPE_MEMBERS.HashSet;
JAVA_TYPE_MEMBERS.Queue = JAVA_TYPE_MEMBERS.PriorityQueue;
JAVA_TYPE_MEMBERS.Deque = JAVA_TYPE_MEMBERS.PriorityQueue;
JAVA_TYPE_MEMBERS.ArrayDeque = JAVA_TYPE_MEMBERS.PriorityQueue;

const JAVA_STATIC_MEMBERS: Record<string, MemberSpec[]> = {
  System: [
    { name: 'out', insertText: 'out', signature: 'PrintStream System.out', detail: 'System', doc: 'Luồng xuất chuẩn.', isProperty: true },
    { name: 'in', insertText: 'in', signature: 'InputStream System.in', detail: 'System', doc: 'Luồng nhập chuẩn.', isProperty: true },
    { name: 'err', insertText: 'err', signature: 'PrintStream System.err', detail: 'System', doc: 'Luồng lỗi chuẩn.', isProperty: true },
    { name: 'currentTimeMillis', insertText: 'currentTimeMillis()', signature: 'long currentTimeMillis()', detail: 'System', doc: 'Thời gian hiện tại (ms).' },
    { name: 'exit', insertText: 'exit(${1:0})', signature: 'void exit(int status)', detail: 'System', doc: 'Kết thúc chương trình.' },
  ],
  'System.out': [
    { name: 'println', insertText: 'println(${1})', signature: 'void println(x)', detail: 'PrintStream', doc: 'In giá trị và xuống dòng.' },
    { name: 'print', insertText: 'print(${1})', signature: 'void print(x)', detail: 'PrintStream', doc: 'In giá trị không xuống dòng.' },
    { name: 'printf', insertText: 'printf("${1:%.2f}\\n", ${2:val})', signature: 'PrintStream printf(String format, Object... args)', detail: 'PrintStream', doc: 'In theo định dạng (vd %.2f, %d, %s).' },
  ],
  'System.err': [
    { name: 'println', insertText: 'println(${1})', signature: 'void println(x)', detail: 'PrintStream', doc: 'In thông báo lỗi ra stderr.' },
  ],
  Math: [
    { name: 'abs', insertText: 'abs(${1:a})', signature: 'Math.abs(a)', detail: 'Math', doc: 'Giá trị tuyệt đối.' },
    { name: 'max', insertText: 'max(${1:a}, ${2:b})', signature: 'Math.max(a, b)', detail: 'Math', doc: 'Giá trị lớn hơn trong 2 số.' },
    { name: 'min', insertText: 'min(${1:a}, ${2:b})', signature: 'Math.min(a, b)', detail: 'Math', doc: 'Giá trị nhỏ hơn trong 2 số.' },
    { name: 'sqrt', insertText: 'sqrt(${1:a})', signature: 'double Math.sqrt(double a)', detail: 'Math', doc: 'Căn bậc hai.' },
    { name: 'pow', insertText: 'pow(${1:a}, ${2:b})', signature: 'double Math.pow(double a, double b)', detail: 'Math', doc: 'Lũy thừa a^b (trả double).' },
    { name: 'ceil', insertText: 'ceil(${1:a})', signature: 'double Math.ceil(double a)', detail: 'Math', doc: 'Làm tròn lên.' },
    { name: 'floor', insertText: 'floor(${1:a})', signature: 'double Math.floor(double a)', detail: 'Math', doc: 'Làm tròn xuống.' },
    { name: 'round', insertText: 'round(${1:a})', signature: 'long Math.round(double a)', detail: 'Math', doc: 'Làm tròn số nguyên gần nhất.' },
    { name: 'PI', insertText: 'PI', signature: 'double Math.PI', detail: 'Math', doc: 'Hằng số π ≈ 3.141592653589793.', isProperty: true },
  ],
  Arrays: [
    { name: 'sort', insertText: 'sort(${1:arr})', signature: 'void Arrays.sort(a)', detail: 'Arrays', doc: 'Sắp xếp mảng tăng dần.' },
    { name: 'fill', insertText: 'fill(${1:arr}, ${2:val})', signature: 'void Arrays.fill(a, val)', detail: 'Arrays', doc: 'Gán cùng giá trị cho toàn mảng.' },
    { name: 'binarySearch', insertText: 'binarySearch(${1:arr}, ${2:key})', signature: 'int Arrays.binarySearch(a, key)', detail: 'Arrays', doc: 'Tìm kiếm nhị phân trên mảng đã sắp xếp.' },
    { name: 'copyOf', insertText: 'copyOf(${1:arr}, ${2:newLength})', signature: 'T[] Arrays.copyOf(original, newLength)', detail: 'Arrays', doc: 'Sao chép mảng với kích thước mới.' },
    { name: 'toString', insertText: 'toString(${1:arr})', signature: 'String Arrays.toString(a)', detail: 'Arrays', doc: 'Chuyển mảng sang chuỗi để in nhanh.' },
    { name: 'asList', insertText: 'asList(${1:items})', signature: 'List<T> Arrays.asList(T... a)', detail: 'Arrays', doc: 'Tạo List từ mảng/danh sách phần tử.' },
  ],
  Collections: [
    { name: 'sort', insertText: 'sort(${1:list})', signature: 'void Collections.sort(list)', detail: 'Collections', doc: 'Sắp xếp List theo Comparable hoặc Comparator.' },
    { name: 'reverse', insertText: 'reverse(${1:list})', signature: 'void Collections.reverse(list)', detail: 'Collections', doc: 'Đảo ngược thứ tự List.' },
    { name: 'reverseOrder', insertText: 'reverseOrder()', signature: 'Comparator<T> Collections.reverseOrder()', detail: 'Collections', doc: 'Bộ so sánh sắp xếp giảm dần.' },
    { name: 'max', insertText: 'max(${1:coll})', signature: 'T Collections.max(coll)', detail: 'Collections', doc: 'Phần tử lớn nhất trong Collection.' },
    { name: 'min', insertText: 'min(${1:coll})', signature: 'T Collections.min(coll)', detail: 'Collections', doc: 'Phần tử nhỏ nhất trong Collection.' },
    { name: 'frequency', insertText: 'frequency(${1:coll}, ${2:o})', signature: 'int Collections.frequency(c, o)', detail: 'Collections', doc: 'Đếm số lần xuất hiện của o.' },
    { name: 'swap', insertText: 'swap(${1:list}, ${2:i}, ${3:j})', signature: 'void Collections.swap(list, i, j)', detail: 'Collections', doc: 'Hoán đổi 2 phần tử tại vị trí i, j.' },
  ],
  Integer: [
    { name: 'parseInt', insertText: 'parseInt(${1:s})', signature: 'int Integer.parseInt(String s)', detail: 'Integer', doc: 'Chuyển chuỗi số sang int.' },
    { name: 'valueOf', insertText: 'valueOf(${1:s})', signature: 'Integer Integer.valueOf(String s)', detail: 'Integer', doc: 'Chuyển sang đối tượng Integer.' },
    { name: 'toString', insertText: 'toString(${1:i})', signature: 'String Integer.toString(int i)', detail: 'Integer', doc: 'Chuyển int sang String.' },
    { name: 'compare', insertText: 'compare(${1:x}, ${2:y})', signature: 'int Integer.compare(int x, int y)', detail: 'Integer', doc: 'So sánh an toàn 2 số int (không tràn số như x - y).' },
    { name: 'MAX_VALUE', insertText: 'MAX_VALUE', signature: 'int Integer.MAX_VALUE', detail: 'Integer', doc: '2^31 - 1 (2,147,483,647).', isProperty: true },
    { name: 'MIN_VALUE', insertText: 'MIN_VALUE', signature: 'int Integer.MIN_VALUE', detail: 'Integer', doc: '-2^31 (-2,147,483,648).', isProperty: true },
  ],
  Long: [
    { name: 'parseLong', insertText: 'parseLong(${1:s})', signature: 'long Long.parseLong(String s)', detail: 'Long', doc: 'Chuyển chuỗi số sang long.' },
    { name: 'compare', insertText: 'compare(${1:x}, ${2:y})', signature: 'int Long.compare(long x, long y)', detail: 'Long', doc: 'So sánh an toàn 2 số long.' },
    { name: 'MAX_VALUE', insertText: 'MAX_VALUE', signature: 'long Long.MAX_VALUE', detail: 'Long', doc: '2^63 - 1 (~9.22 × 10^18).', isProperty: true },
    { name: 'MIN_VALUE', insertText: 'MIN_VALUE', signature: 'long Long.MIN_VALUE', detail: 'Long', doc: '-2^63.', isProperty: true },
  ],
  Double: [
    { name: 'parseDouble', insertText: 'parseDouble(${1:s})', signature: 'double Double.parseDouble(String s)', detail: 'Double', doc: 'Chuyển chuỗi sang double.' },
    { name: 'compare', insertText: 'compare(${1:d1}, ${2:d2})', signature: 'int Double.compare(double d1, double d2)', detail: 'Double', doc: 'So sánh an toàn 2 số double.' },
  ],
  Character: [
    { name: 'isDigit', insertText: 'isDigit(${1:ch})', signature: 'boolean Character.isDigit(char ch)', detail: 'Character', doc: 'Kiểm tra ký tự có phải chữ số không.' },
    { name: 'isLetter', insertText: 'isLetter(${1:ch})', signature: 'boolean Character.isLetter(char ch)', detail: 'Character', doc: 'Kiểm tra ký tự có phải chữ cái không.' },
    { name: 'isWhitespace', insertText: 'isWhitespace(${1:ch})', signature: 'boolean Character.isWhitespace(char ch)', detail: 'Character', doc: 'Kiểm tra ký tự khoảng trắng.' },
    { name: 'toLowerCase', insertText: 'toLowerCase(${1:ch})', signature: 'char Character.toLowerCase(char ch)', detail: 'Character', doc: 'Chuyển ký tự sang chữ thường.' },
    { name: 'toUpperCase', insertText: 'toUpperCase(${1:ch})', signature: 'char Character.toUpperCase(char ch)', detail: 'Character', doc: 'Chuyển ký tự sang chữ hoa.' },
  ],
  String: [
    { name: 'format', insertText: 'format("${1:%.2f}", ${2:val})', signature: 'String String.format(String fmt, Object... args)', detail: 'String', doc: 'Định dạng chuỗi theo mẫu.' },
    { name: 'valueOf', insertText: 'valueOf(${1:val})', signature: 'String String.valueOf(val)', detail: 'String', doc: 'Chuyển giá trị bất kỳ sang String.' },
    { name: 'join', insertText: 'join(${1:" "}, ${2:elements})', signature: 'String String.join(delimiter, elements)', detail: 'String', doc: 'Nối nhiều chuỗi bằng dấu phân cách.' },
  ],
  Locale: [
    { name: 'setDefault', insertText: 'setDefault(Locale.US)', signature: 'void Locale.setDefault(Locale newLocale)', detail: 'Locale', doc: 'Đặt chuẩn định dạng số thập phân (dấu chấm).' },
    { name: 'US', insertText: 'US', signature: 'Locale Locale.US', detail: 'Locale', doc: 'Chuẩn dấu chấm thập phân (US).', isProperty: true },
  ],
};

const JAVA_IMPORT_SUGGESTIONS: Array<[string, string]> = [
  ['java.util.*', 'Toàn bộ Collections, Scanner, Arrays, Comparator'],
  ['java.util.Scanner', 'Đọc dữ liệu từ stdin / File'],
  ['java.util.ArrayList', 'Danh sách mảng động'],
  ['java.util.HashMap', 'Bảng băm O(1)'],
  ['java.util.TreeMap', 'Map tự sắp xếp theo khóa'],
  ['java.util.HashSet', 'Tập hợp không trùng lặp'],
  ['java.util.TreeSet', 'Tập hợp tự sắp xếp'],
  ['java.util.PriorityQueue', 'Hàng đợi ưu tiên (Heap)'],
  ['java.util.Arrays', 'Tiện ích sắp xếp/tìm kiếm mảng'],
  ['java.util.Collections', 'Tiện ích sắp xếp/đảo ngược Collection'],
  ['java.util.Comparator', 'Bộ so sánh tùy biến'],
  ['java.util.Locale', 'Chuẩn định dạng số (Locale.US)'],
  ['java.io.*', 'Đọc/ghi File (File, BufferedReader, PrintWriter)'],
  ['java.math.BigInteger', 'Số nguyên kích thước lớn'],
  ['java.math.BigDecimal', 'Số thập phân chính xác cao'],
  ['java.time.LocalDate', 'Ngày tháng chuẩn Java 8+'],
  ['java.time.format.DateTimeFormatter', 'Định dạng ngày giờ'],
];

const JAVA_CORE_CLASSES: Array<[string, string]> = [
  ['String', 'Chuỗi ký tự bất biến (java.lang)'],
  ['StringBuilder', 'Chuỗi có thể thay đổi hiệu năng cao'],
  ['System', 'I/O chuẩn: System.in, System.out'],
  ['Math', 'Hàm toán học: abs, max, min, sqrt, pow'],
  ['Scanner', 'Đọc dữ liệu đầu vào (java.util)'],
  ['ArrayList', 'Danh sách mảng động (java.util)'],
  ['HashMap', 'Bảng băm O(1) (java.util)'],
  ['TreeMap', 'Map tự sắp xếp (java.util)'],
  ['HashSet', 'Tập hợp duy nhất (java.util)'],
  ['TreeSet', 'Tập hợp tự sắp xếp (java.util)'],
  ['PriorityQueue', 'Hàng đợi ưu tiên (java.util)'],
  ['Arrays', 'Tiện ích xử lý mảng (java.util)'],
  ['Collections', 'Tiện ích xử lý Collection (java.util)'],
  ['Integer', 'Lớp bao kiểu int (parseInt, MAX_VALUE)'],
  ['Long', 'Lớp bao kiểu long (parseLong, MAX_VALUE)'],
  ['Double', 'Lớp bao kiểu double (parseDouble)'],
  ['Character', 'Tiện ích kiểm tra ký tự'],
  ['BigInteger', 'Số nguyên siêu lớn (java.math)'],
  ['File', 'Đại diện tệp tin (java.io)'],
  ['BufferedReader', 'Đọc luồng văn bản tốc độ cao (java.io)'],
  ['Comparator', 'Giao diện so sánh tùy biến (java.util)'],
  ['Locale', 'Cấu hình vùng/định dạng số (java.util)'],
];

const JAVA_CORE_KEYWORDS = [
  'public', 'private', 'protected', 'class', 'interface', 'abstract', 'extends', 'implements',
  'static', 'final', 'void', 'return', 'import', 'new', 'this', 'super', 'if', 'else', 'for',
  'while', 'do', 'switch', 'case', 'default', 'break', 'continue', 'try', 'catch', 'finally',
  'throws', 'throw', 'int', 'long', 'double', 'float', 'boolean', 'char', 'Override', 'null',
  'true', 'false', 'instanceof',
];

// =============================================================================
// SQL Knowledge Tables (Dialect-Pure Functions & Keywords)
// =============================================================================
const SQL_COMMON_FUNCTIONS: Array<{ name: string; insert: string; sig: FuncSigSpec }> = [
  { name: 'COUNT', insert: 'COUNT(${1:*})', sig: { label: 'COUNT(expr | *)', params: ['expr'], doc: 'Đếm số dòng (COUNT(*) đếm cả NULL; COUNT(col) bỏ qua NULL).' } },
  { name: 'SUM', insert: 'SUM(${1:col})', sig: { label: 'SUM(col)', params: ['col'], doc: 'Tính tổng cột số (bỏ qua NULL).' } },
  { name: 'AVG', insert: 'AVG(${1:col})', sig: { label: 'AVG(col)', params: ['col'], doc: 'Tính trung bình cộng (bỏ qua NULL).' } },
  { name: 'MIN', insert: 'MIN(${1:col})', sig: { label: 'MIN(col)', params: ['col'], doc: 'Giá trị nhỏ nhất.' } },
  { name: 'MAX', insert: 'MAX(${1:col})', sig: { label: 'MAX(col)', params: ['col'], doc: 'Giá trị lớn nhất.' } },
  { name: 'COALESCE', insert: 'COALESCE(${1:expr}, ${2:fallback})', sig: { label: 'COALESCE(val1, val2, ...)', params: ['val1', 'val2', '...'], doc: 'Trả về giá trị đầu tiên khác NULL (chuẩn chung T-SQL & MySQL).' } },
  { name: 'NULLIF', insert: 'NULLIF(${1:a}, ${2:b})', sig: { label: 'NULLIF(a, b)', params: ['a', 'b'], doc: 'Trả về NULL nếu a = b (dùng tránh chia cho 0).' } },
  { name: 'CAST', insert: 'CAST(${1:expr} AS ${2:DECIMAL(10,2)})', sig: { label: 'CAST(expr AS type)', params: ['expr AS type'], doc: 'Ép kiểu dữ liệu chuẩn SQL.' } },
  { name: 'ROUND', insert: 'ROUND(${1:num}, ${2:2})', sig: { label: 'ROUND(number, decimals)', params: ['number', 'decimals'], doc: 'Làm tròn số thập phân.' } },
  { name: 'CONCAT', insert: 'CONCAT(${1:a}, ${2:b})', sig: { label: 'CONCAT(str1, str2, ...)', params: ['str1', 'str2', '...'], doc: 'Nối chuỗi (an toàn với NULL).' } },
  { name: 'YEAR', insert: 'YEAR(${1:date_col})', sig: { label: 'YEAR(date)', params: ['date'], doc: 'Trích xuất năm từ cột ngày.' } },
  { name: 'MONTH', insert: 'MONTH(${1:date_col})', sig: { label: 'MONTH(date)', params: ['date'], doc: 'Trích xuất tháng (1–12).' } },
  { name: 'DAY', insert: 'DAY(${1:date_col})', sig: { label: 'DAY(date)', params: ['date'], doc: 'Trích xuất ngày trong tháng.' } },
  { name: 'ROW_NUMBER', insert: 'ROW_NUMBER() OVER (ORDER BY ${1:col})', sig: { label: 'ROW_NUMBER() OVER ([PARTITION BY ...] ORDER BY ...)', params: [], doc: 'Đánh số thứ tự 1, 2, 3... không trùng trong mỗi nhóm.' } },
  { name: 'RANK', insert: 'RANK() OVER (ORDER BY ${1:col} DESC)', sig: { label: 'RANK() OVER ([PARTITION BY ...] ORDER BY ...)', params: [], doc: 'Xếp hạng có nhảy bậc khi bằng điểm (1, 1, 3).' } },
  { name: 'DENSE_RANK', insert: 'DENSE_RANK() OVER (ORDER BY ${1:col} DESC)', sig: { label: 'DENSE_RANK() OVER ([PARTITION BY ...] ORDER BY ...)', params: [], doc: 'Xếp hạng liên tục không nhảy bậc (1, 1, 2).' } },
];

const SQL_TSQL_FUNCTIONS: Array<{ name: string; insert: string; sig: FuncSigSpec }> = [
  { name: 'TOP', insert: 'TOP ${1:10}', sig: { label: 'TOP n', params: ['n'], doc: 'T-SQL: giới hạn n dòng đầu tiên.' } },
  { name: 'GETDATE', insert: 'GETDATE()', sig: { label: 'GETDATE()', params: [], doc: 'T-SQL: ngày giờ hệ thống hiện tại.' } },
  { name: 'ISNULL', insert: 'ISNULL(${1:expr}, ${2:fallback})', sig: { label: 'ISNULL(expr, replacement)', params: ['expr', 'replacement'], doc: 'T-SQL: thay NULL bằng replacement.' } },
  { name: 'DATEDIFF', insert: 'DATEDIFF(${1:day}, ${2:start_date}, ${3:end_date})', sig: { label: 'DATEDIFF(datepart, startdate, enddate)', params: ['datepart', 'startdate', 'enddate'], doc: 'T-SQL: khoảng cách thời gian (end - start).' } },
  { name: 'DATEADD', insert: 'DATEADD(${1:day}, ${2:1}, ${3:date})', sig: { label: 'DATEADD(datepart, number, date)', params: ['datepart', 'number', 'date'], doc: 'T-SQL: cộng thêm thời gian.' } },
  { name: 'STRING_AGG', insert: "STRING_AGG(${1:col}, ', ')", sig: { label: 'STRING_AGG(expression, separator)', params: ['expression', 'separator'], doc: 'T-SQL: gộp nhiều giá trị chuỗi thành 1 chuỗi.' } },
  { name: 'LEN', insert: 'LEN(${1:str})', sig: { label: 'LEN(str)', params: ['str'], doc: 'T-SQL: độ dài chuỗi.' } },
];

const SQL_MYSQL_FUNCTIONS: Array<{ name: string; insert: string; sig: FuncSigSpec }> = [
  { name: 'LIMIT', insert: 'LIMIT ${1:10}', sig: { label: 'LIMIT count', params: ['count'], doc: 'MySQL: giới hạn số dòng trả về ở cuối truy vấn.' } },
  { name: 'NOW', insert: 'NOW()', sig: { label: 'NOW()', params: [], doc: 'MySQL: ngày giờ hệ thống hiện tại.' } },
  { name: 'CURDATE', insert: 'CURDATE()', sig: { label: 'CURDATE()', params: [], doc: 'MySQL: ngày hiện tại (YYYY-MM-DD).' } },
  { name: 'IFNULL', insert: 'IFNULL(${1:expr}, ${2:fallback})', sig: { label: 'IFNULL(expr, fallback)', params: ['expr', 'fallback'], doc: 'MySQL: thay NULL bằng fallback.' } },
  { name: 'DATEDIFF', insert: 'DATEDIFF(${1:end_date}, ${2:start_date})', sig: { label: 'DATEDIFF(end_date, start_date)', params: ['end_date', 'start_date'], doc: 'MySQL: số ngày chênh lệch (end_date - start_date).' } },
  { name: 'DATE_FORMAT', insert: "DATE_FORMAT(${1:date}, '%Y-%m-%d')", sig: { label: 'DATE_FORMAT(date, format)', params: ['date', 'format'], doc: 'MySQL: định dạng ngày tháng theo chuỗi format.' } },
  { name: 'GROUP_CONCAT', insert: "GROUP_CONCAT(${1:col} SEPARATOR ', ')", sig: { label: 'GROUP_CONCAT(expr SEPARATOR sep)', params: ['expr'], doc: 'MySQL: nối nhiều giá trị chuỗi trong nhóm.' } },
  { name: 'CHAR_LENGTH', insert: 'CHAR_LENGTH(${1:str})', sig: { label: 'CHAR_LENGTH(str)', params: ['str'], doc: 'MySQL: đếm số ký tự chuỗi (hỗ trợ Unicode).' } },
];

const SQL_TABLE_CLAUSE_KEYWORDS = [
  'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL OUTER JOIN', 'CROSS JOIN', 'ON', 'AS', 'WHERE',
  'GROUP BY', 'ORDER BY', 'SET',
];

const SQL_ALL_KEYWORDS = [
  'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'BETWEEN', 'LIKE',
  'IS NULL', 'IS NOT NULL', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL OUTER JOIN',
  'CROSS JOIN', 'ON', 'GROUP BY', 'HAVING', 'ORDER BY', 'ASC', 'DESC', 'UNION', 'UNION ALL',
  'INTERSECT', 'EXCEPT', 'EXISTS', 'NOT EXISTS', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'AS',
  'WITH', 'OVER', 'PARTITION BY', 'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM',
  'CREATE TABLE', 'ALTER TABLE', 'PRIMARY KEY', 'FOREIGN KEY', 'REFERENCES',
];

// =============================================================================
// Shared Helper: Active Call & Parameter Index Extraction for Signature Help
// =============================================================================
function findActiveCall(linePrefix: string): { callee: string; activeParam: number } | null {
  let depth = 0;
  let commas = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = linePrefix.length - 1; i >= 0; i--) {
    const ch = linePrefix[i];
    if (ch === "'" && !inDouble && linePrefix[i - 1] !== '\\') {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle && linePrefix[i - 1] !== '\\') {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;

    if (ch === ')' || ch === ']' || ch === '}') {
      depth++;
    } else if (ch === '(') {
      if (depth === 0) {
        const before = linePrefix.slice(0, i).trimEnd();
        const nameMatch = /([A-Za-z_][\w.]*)$/.exec(before);
        if (!nameMatch) return null;
        return { callee: nameMatch[1], activeParam: commas };
      }
      depth--;
    } else if (ch === '[' || ch === '{') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ',' && depth === 0) {
      commas++;
    }
  }
  return null;
}

function buildMemberSuggestions(
  members: MemberSpec[],
  range: monaco.IRange,
  sortPrefix = '0_'
): monaco.languages.CompletionItem[] {
  const K = monaco.languages.CompletionItemKind;
  const R = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
  return members.map((m) => ({
    label: m.name,
    kind: m.isProperty ? K.Property : K.Method,
    insertText: m.insertText ?? m.name,
    insertTextRules: m.insertText?.includes('$') ? R : undefined,
    detail: m.signature,
    documentation: m.doc,
    sortText: `${sortPrefix}${m.name}`,
    range,
  }));
}

function configureLanguageBehaviors() {
  monaco.languages.setLanguageConfiguration('python', {
    comments: { lineComment: '#', blockComment: ['"""', '"""'] },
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
        beforeText:
          /^\s*(?:def|class|if|elif|else|for|while|with|try|except|finally|match|case)\b.*:\s*(?:#.*)?$/,
        action: { indentAction: monaco.languages.IndentAction.Indent },
      },
      {
        beforeText: /^\s*(?:return|pass|break|continue|raise)\b.*$/,
        action: { indentAction: monaco.languages.IndentAction.Outdent },
      },
    ],
  });

  monaco.languages.setLanguageConfiguration('java', {
    comments: { lineComment: '//', blockComment: ['/*', '*/'] },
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

  const cFamilyBraceConfig = (includeBacktick = false): monaco.languages.LanguageConfiguration => ({
    comments: { lineComment: '//', blockComment: ['/*', '*/'] },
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
      ...(includeBacktick ? [{ open: '`', close: '`', notIn: ['string', 'comment'] }] : []),
      { open: '/*', close: ' */', notIn: ['string'] },
    ],
    surroundingPairs: [
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: '(', close: ')' },
      { open: '"', close: '"' },
      { open: "'", close: "'" },
      ...(includeBacktick ? [{ open: '`', close: '`' }] : []),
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

  monaco.languages.setLanguageConfiguration('c', cFamilyBraceConfig(false));
  monaco.languages.setLanguageConfiguration('cpp', cFamilyBraceConfig(false));
  monaco.languages.setLanguageConfiguration('rust', cFamilyBraceConfig(false));
  monaco.languages.setLanguageConfiguration('go', cFamilyBraceConfig(true));
  monaco.languages.setLanguageConfiguration('javascript', cFamilyBraceConfig(true));

  monaco.languages.setLanguageConfiguration('sql', {
    comments: { lineComment: '--', blockComment: ['/*', '*/'] },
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

// =============================================================================
// 1. Python IntelliSense (Completion + Hover + SignatureHelp + Definition)
// =============================================================================
function registerPythonIntelligence() {
  const K = monaco.languages.CompletionItemKind;
  const R = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

  monaco.languages.registerCompletionItemProvider('python', {
    triggerCharacters: ['.'],
    provideCompletionItems(model, position) {
      const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const word = model.getWordUntilPosition(position);
      const range: monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      // A. Context: `from <module> import ...`
      const fromImportMatch = /^\s*from\s+([A-Za-z_]\w*)\s+import\s+[\w,\s]*$/.exec(linePrefix);
      if (fromImportMatch) {
        const mod = fromImportMatch[1];
        const members = PY_MODULE_MEMBERS[mod] ?? [];
        return {
          suggestions: members.map((m) => ({
            label: m.name,
            kind: m.isProperty ? K.Constant : K.Function,
            insertText: m.name,
            detail: `${mod}.${m.name}`,
            documentation: m.doc,
            range,
          })),
        };
      }

      // B. Context: `import ...` or `from ...`
      if (/^\s*(?:import|from)\s+[A-Za-z_]*$/.test(linePrefix)) {
        const modNames = Object.keys(PY_MODULE_MEMBERS).filter((k) => !k.includes('.'));
        return {
          suggestions: modNames.map((mod) => ({
            label: mod,
            kind: K.Module,
            insertText: mod,
            detail: 'Thư viện chuẩn Python',
            range,
          })),
        };
      }

      const analysis = analyzePython(model.getValue(), position.lineNumber);

      // C. Context: dot member access `expr.`
      const dotMatch = /([A-Za-z_][\w.]*|\)|\])\.\w*$/.exec(linePrefix);
      if (dotMatch) {
        const rawReceiver = dotMatch[1];

        // 1) self. inside a class
        if (rawReceiver === 'self' && analysis.enclosingClass) {
          const cls = analysis.classes.get(analysis.enclosingClass);
          if (cls) {
            const suggestions: monaco.languages.CompletionItem[] = [];
            for (const f of cls.fields.values()) {
              suggestions.push({
                label: f.name,
                kind: K.Field,
                insertText: f.name,
                detail: `${cls.name}.${f.name}: ${f.type} (Ln ${f.line})`,
                sortText: `0_${f.name}`,
                range,
              });
            }
            for (const m of cls.methods.values()) {
              suggestions.push({
                label: m.name,
                kind: K.Method,
                insertText: m.params.length > 0 ? `${m.name}(\${1})` : `${m.name}()`,
                insertTextRules: R,
                detail: `${cls.name}.${m.signature} (Ln ${m.line})`,
                sortText: `1_${m.name}`,
                range,
              });
            }
            return { suggestions };
          }
        }

        // 2) Chained stdlib e.g. sys.stdin. / sys.stdout.
        if (PY_MODULE_MEMBERS[rawReceiver]) {
          return { suggestions: buildMemberSuggestions(PY_MODULE_MEMBERS[rawReceiver], range) };
        }

        // 3) Imported module or alias (e.g. math. or m.)
        const imp = analysis.imports.get(rawReceiver);
        if (imp && !imp.symbol && PY_MODULE_MEMBERS[imp.module]) {
          return { suggestions: buildMemberSuggestions(PY_MODULE_MEMBERS[imp.module], range) };
        }

        // 4) User-defined class static/instance methods (`ClassName.`)
        const clsDirect = analysis.classes.get(rawReceiver);
        if (clsDirect) {
          const suggestions: monaco.languages.CompletionItem[] = [];
          for (const m of clsDirect.methods.values()) {
            suggestions.push({
              label: m.name,
              kind: K.Method,
              insertText: m.params.length > 0 ? `${m.name}(\${1})` : `${m.name}()`,
              insertTextRules: R,
              detail: `${clsDirect.name}.${m.signature}`,
              sortText: `0_${m.name}`,
              range,
            });
          }
          return { suggestions };
        }

        // 5) User variable with inferred type (`s.`, `arr.`, `d.`, `sv.`)
        const vInfo = analysis.variables.get(rawReceiver);
        if (vInfo) {
          const userCls = analysis.classes.get(vInfo.type);
          if (userCls) {
            const suggestions: monaco.languages.CompletionItem[] = [];
            for (const f of userCls.fields.values()) {
              suggestions.push({
                label: f.name,
                kind: K.Field,
                insertText: f.name,
                detail: `${userCls.name}.${f.name}: ${f.type}`,
                sortText: `0_${f.name}`,
                range,
              });
            }
            for (const m of userCls.methods.values()) {
              if (m.name.startsWith('__') && m.name.endsWith('__')) continue;
              suggestions.push({
                label: m.name,
                kind: K.Method,
                insertText: m.params.length > 0 ? `${m.name}(\${1})` : `${m.name}()`,
                insertTextRules: R,
                detail: `${userCls.name}.${m.signature}`,
                sortText: `1_${m.name}`,
                range,
              });
            }
            return { suggestions };
          }
          if (PY_TYPE_MEMBERS[vInfo.type]) {
            return { suggestions: buildMemberSuggestions(PY_TYPE_MEMBERS[vInfo.type], range) };
          }
        }

        // 6) Quick expression chain inference: `input().` -> str, `.split().` -> list
        if (/\b(?:input|str)\s*\([^)]*\)\.\w*$/.test(linePrefix) || /["']\.\w*$/.test(linePrefix)) {
          return { suggestions: buildMemberSuggestions(PY_TYPE_MEMBERS.str, range) };
        }
        if (/\.split(?:lines)?\s*\([^)]*\)\.\w*$/.test(linePrefix) || /\]\.\w*$/.test(linePrefix)) {
          return { suggestions: buildMemberSuggestions(PY_TYPE_MEMBERS.list, range) };
        }

        // Strict isolation: NEVER leak global keywords/setup snippets after a dot!
        return { suggestions: [] };
      }

      // D. Normal expression position: User symbols FIRST, then clean built-ins, then keywords
      const suggestions: monaco.languages.CompletionItem[] = [];
      const seen = new Set<string>();

      for (const v of analysis.variables.values()) {
        seen.add(v.name);
        suggestions.push({
          label: v.name,
          kind: K.Variable,
          insertText: v.name,
          detail:
            v.source === 'param'
              ? `tham số (${v.type}) · Ln ${v.line}`
              : `biến (${v.type}) · Ln ${v.line}`,
          sortText: `0_${v.name}`,
          range,
        });
      }

      for (const fn of analysis.functions.values()) {
        seen.add(fn.name);
        suggestions.push({
          label: fn.name,
          kind: K.Function,
          insertText: fn.params.length > 0 ? `${fn.name}(\${1})` : `${fn.name}()`,
          insertTextRules: R,
          detail: `hàm tự viết · ${fn.signature} (Ln ${fn.line})`,
          sortText: `0_${fn.name}`,
          range,
        });
      }

      for (const cls of analysis.classes.values()) {
        seen.add(cls.name);
        suggestions.push({
          label: cls.name,
          kind: K.Class,
          insertText: cls.name,
          detail: `lớp tự viết · class ${cls.name} (Ln ${cls.line})`,
          sortText: `0_${cls.name}`,
          range,
        });
      }

      for (const imp of analysis.imports.values()) {
        if (seen.has(imp.alias)) continue;
        seen.add(imp.alias);
        suggestions.push({
          label: imp.alias,
          kind: imp.symbol ? K.Function : K.Module,
          insertText: imp.alias,
          detail: imp.symbol ? `từ ${imp.module}.${imp.symbol}` : `module ${imp.module}`,
          sortText: `0_${imp.alias}`,
          range,
        });
      }

      for (const b of PY_BUILTINS) {
        if (seen.has(b.name)) continue;
        seen.add(b.name);
        suggestions.push({
          label: b.name,
          kind: K.Function,
          insertText: b.insert,
          insertTextRules: b.insert.includes('$') ? R : undefined,
          detail: b.sig.label,
          documentation: b.sig.doc,
          sortText: `1_${b.name}`,
          range,
        });
      }

      for (const kw of PY_CORE_KEYWORDS) {
        if (seen.has(kw)) continue;
        suggestions.push({
          label: kw,
          kind: K.Keyword,
          insertText: kw,
          sortText: `2_${kw}`,
          range,
        });
      }

      return { suggestions };
    },
  });

  // Hover provider for Python
  monaco.languages.registerHoverProvider('python', {
    provideHover(model, position) {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const line = model.getLineContent(position.lineNumber);
      const before = line.slice(0, word.startColumn - 1);
      const analysis = analyzePython(model.getValue(), position.lineNumber);

      // Member hover `recv.word`
      const dotPrev = /([A-Za-z_][\w.]*)\.$/.exec(before);
      if (dotPrev) {
        const recv = dotPrev[1];
        const imp = analysis.imports.get(recv);
        const modKey = imp && !imp.symbol ? imp.module : recv;
        const modMem = PY_MODULE_MEMBERS[modKey]?.find((m) => m.name === word.word);
        if (modMem) {
          return {
            contents: [{ value: `\`\`\`python\n${modMem.signature}\n\`\`\`\n${modMem.doc}` }],
          };
        }
        const v = analysis.variables.get(recv);
        if (v) {
          const typeMem = PY_TYPE_MEMBERS[v.type]?.find((m) => m.name === word.word);
          if (typeMem) {
            return {
              contents: [{ value: `\`\`\`python\n(${v.type}) ${typeMem.signature}\n\`\`\`\n${typeMem.doc}` }],
            };
          }
          const cls = analysis.classes.get(v.type);
          const f = cls?.fields.get(word.word);
          if (f) {
            return { contents: [{ value: `\`\`\`python\n${cls!.name}.${f.name}: ${f.type}\n\`\`\`\nThuộc tính khai báo tại dòng ${f.line}.` }] };
          }
          const m = cls?.methods.get(word.word);
          if (m) {
            return { contents: [{ value: `\`\`\`python\ndef ${cls!.name}.${m.signature}\n\`\`\`\nPhương thức khai báo tại dòng ${m.line}.` }] };
          }
        }
      }

      const fn = analysis.functions.get(word.word);
      if (fn) {
        return {
          contents: [{ value: `\`\`\`python\ndef ${fn.signature}\n\`\`\`\nHàm tự viết (dòng ${fn.line}).` }],
        };
      }
      const cls = analysis.classes.get(word.word);
      if (cls) {
        const fList = Array.from(cls.fields.keys()).join(', ') || 'không có';
        return {
          contents: [{ value: `\`\`\`python\nclass ${cls.name}\n\`\`\`\nThuộc tính: \`${fList}\` · Dòng ${cls.line}.` }],
        };
      }
      const v = analysis.variables.get(word.word);
      if (v) {
        return {
          contents: [{ value: `\`\`\`python\n${v.name}: ${v.type}\n\`\`\`\nKhai báo tại dòng ${v.line}.` }],
        };
      }
      const builtin = PY_BUILTINS.find((b) => b.name === word.word);
      if (builtin) {
        return {
          contents: [{ value: `\`\`\`python\n${builtin.sig.label}\n\`\`\`\n${builtin.sig.doc}` }],
        };
      }
      return null;
    },
  });

  // Signature Help for Python
  monaco.languages.registerSignatureHelpProvider('python', {
    signatureHelpTriggerCharacters: ['(', ','],
    provideSignatureHelp(model, position) {
      const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const call = findActiveCall(linePrefix);
      if (!call) return null;

      const analysis = analyzePython(model.getValue(), position.lineNumber);
      let sig: FuncSigSpec | null = null;

      if (call.callee.includes('.')) {
        const parts = call.callee.split('.');
        const method = parts.pop()!;
        const recv = parts.join('.');
        const imp = analysis.imports.get(recv);
        const modKey = imp && !imp.symbol ? imp.module : recv;
        const modMem = PY_MODULE_MEMBERS[modKey]?.find((m) => m.name === method);
        if (modMem) {
          const pMatch = /\(([^)]*)\)/.exec(modMem.signature);
          sig = {
            label: modMem.signature,
            params: pMatch?.[1] ? pMatch[1].split(',').map((s) => s.trim()).filter(Boolean) : [],
            doc: modMem.doc,
          };
        } else {
          const clsName =
            recv === 'self'
              ? analysis.enclosingClass
              : analysis.variables.get(recv)?.type ?? recv;
          const userM = clsName ? analysis.classes.get(clsName)?.methods.get(method) : undefined;
          if (userM) {
            sig = { label: userM.signature, params: userM.params, doc: `Phương thức của lớp ${clsName}` };
          } else if (clsName && PY_TYPE_MEMBERS[clsName]) {
            const tm = PY_TYPE_MEMBERS[clsName].find((m) => m.name === method);
            if (tm) {
              const pMatch = /\(([^)]*)\)/.exec(tm.signature);
              sig = {
                label: tm.signature,
                params: pMatch?.[1] ? pMatch[1].split(',').map((s) => s.trim()).filter(Boolean) : [],
                doc: tm.doc,
              };
            }
          }
        }
      } else {
        const userFn = analysis.functions.get(call.callee);
        if (userFn) {
          sig = { label: userFn.signature, params: userFn.params, doc: `Hàm tự viết (dòng ${userFn.line})` };
        } else {
          const b = PY_BUILTINS.find((x) => x.name === call.callee);
          if (b) sig = b.sig;
        }
      }

      if (!sig) return null;
      return {
        value: {
          signatures: [
            {
              label: sig.label,
              documentation: sig.doc,
              parameters: sig.params.map((p) => ({ label: p })),
            },
          ],
          activeSignature: 0,
          activeParameter: Math.min(call.activeParam, Math.max(0, sig.params.length - 1)),
        },
        dispose() {},
      };
    },
  });

  // Go-to-Definition (F12 / Ctrl+Click) within current Python editor
  monaco.languages.registerDefinitionProvider('python', {
    provideDefinition(model, position) {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const analysis = analyzePython(model.getValue(), position.lineNumber);
      const target =
        analysis.functions.get(word.word) ??
        analysis.classes.get(word.word) ??
        analysis.variables.get(word.word) ??
        analysis.imports.get(word.word);
      if (!target) return null;
      return {
        uri: model.uri,
        range: new monaco.Range(target.line, target.column, target.line, target.column + word.word.length),
      };
    },
  });
}

// =============================================================================
// 2. Java IntelliSense (Completion + Hover + SignatureHelp + Definition)
// =============================================================================
function registerJavaIntelligence() {
  const K = monaco.languages.CompletionItemKind;
  const R = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

  monaco.languages.registerCompletionItemProvider('java', {
    triggerCharacters: ['.'],
    provideCompletionItems(model, position) {
      const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const word = model.getWordUntilPosition(position);
      const range: monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      // A. Context: `import ...`
      if (/^\s*import\s+[\w.*]*$/.test(linePrefix)) {
        const startOfPath = linePrefix.indexOf('import') + 6;
        const pathTrim = linePrefix.slice(startOfPath).trimStart();
        const pathStartCol = linePrefix.length - pathTrim.length + 1;
        const importRange: monaco.IRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: pathStartCol,
          endColumn: position.column,
        };
        return {
          suggestions: JAVA_IMPORT_SUGGESTIONS.map(([pkg, doc]) => ({
            label: pkg,
            kind: K.Module,
            insertText: `${pkg};`,
            detail: doc,
            range: importRange,
          })),
        };
      }

      const analysis = analyzeJava(model.getValue(), position.lineNumber);

      // B. Context: dot member access `expr.` (including chained calls like `sc.nextLine().` or `s.trim().`)
      const chainedDot = /\)\.\w*$/.test(linePrefix);
      if (chainedDot) {
        if (/\.(?:nextLine|next|toString|trim|substring|toLowerCase|toUpperCase|replace|format|valueOf)\s*\([^)]*\)\.\w*$/.test(linePrefix)) {
          return { suggestions: buildMemberSuggestions(JAVA_TYPE_MEMBERS.String, range) };
        }
        if (/\.(?:append|reverse|insert|deleteCharAt)\s*\([^)]*\)\.\w*$/.test(linePrefix)) {
          return { suggestions: buildMemberSuggestions(JAVA_TYPE_MEMBERS.StringBuilder, range) };
        }
        if (/\.split\s*\([^)]*\)\.\w*$/.test(linePrefix) || /\.toCharArray\s*\(\s*\)\.\w*$/.test(linePrefix)) {
          return { suggestions: buildMemberSuggestions(JAVA_TYPE_MEMBERS.Array, range) };
        }
        return { suggestions: [] };
      }
      if (/["']\.\w*$/.test(linePrefix)) {
        return { suggestions: buildMemberSuggestions(JAVA_TYPE_MEMBERS.String, range) };
      }

      const dotMatch = /([A-Za-z_][\w.]*)\.\w*$/.exec(linePrefix);
      if (dotMatch) {
        const recv = dotMatch[1];

        // 1) Static classes (`System.`, `System.out.`, `Math.`, `Arrays.`, `Collections.`, ...)
        if (JAVA_STATIC_MEMBERS[recv]) {
          return { suggestions: buildMemberSuggestions(JAVA_STATIC_MEMBERS[recv], range) };
        }

        // 2) `this.` inside user class
        if (recv === 'this' && analysis.enclosingClass) {
          const cls = analysis.classes.get(analysis.enclosingClass);
          if (cls) {
            const suggestions: monaco.languages.CompletionItem[] = [];
            for (const f of cls.fields.values()) {
              suggestions.push({
                label: f.name,
                kind: K.Field,
                insertText: f.name,
                detail: `${f.fullType} ${f.name} (Ln ${f.line})`,
                sortText: `0_${f.name}`,
                range,
              });
            }
            for (const m of cls.methods.values()) {
              suggestions.push({
                label: m.name,
                kind: K.Method,
                insertText: m.params.length > 0 ? `${m.name}(\${1})` : `${m.name}()`,
                insertTextRules: R,
                detail: `${m.signature} (Ln ${m.line})`,
                sortText: `1_${m.name}`,
                range,
              });
            }
            return { suggestions };
          }
        }

        // 3) User class static access (`ClassName.`)
        const directCls = analysis.classes.get(recv);
        if (directCls) {
          const suggestions: monaco.languages.CompletionItem[] = [];
          for (const f of directCls.fields.values()) {
            if (!f.isStatic) continue;
            suggestions.push({
              label: f.name,
              kind: K.Field,
              insertText: f.name,
              detail: `static ${f.fullType} ${f.name}`,
              sortText: `0_${f.name}`,
              range,
            });
          }
          for (const m of directCls.methods.values()) {
            if (!m.isStatic) continue;
            suggestions.push({
              label: m.name,
              kind: K.Method,
              insertText: m.params.length > 0 ? `${m.name}(\${1})` : `${m.name}()`,
              insertTextRules: R,
              detail: `static ${m.signature}`,
              sortText: `1_${m.name}`,
              range,
            });
          }
          return { suggestions };
        }

        // 4) Local variable / parameter / field (`sc.`, `s.`, `list.`, `map.`, `nums.`, `sv.`)
        const vInfo = analysis.variables.get(recv);
        if (vInfo) {
          const userCls = analysis.classes.get(vInfo.type);
          if (userCls) {
            const suggestions: monaco.languages.CompletionItem[] = [];
            for (const f of userCls.fields.values()) {
              suggestions.push({
                label: f.name,
                kind: K.Field,
                insertText: f.name,
                detail: `${f.fullType} ${userCls.name}.${f.name}`,
                sortText: `0_${f.name}`,
                range,
              });
            }
            for (const m of userCls.methods.values()) {
              suggestions.push({
                label: m.name,
                kind: K.Method,
                insertText: m.params.length > 0 ? `${m.name}(\${1})` : `${m.name}()`,
                insertTextRules: R,
                detail: `${m.signature}`,
                sortText: `1_${m.name}`,
                range,
              });
            }
            return { suggestions };
          }
          if (JAVA_TYPE_MEMBERS[vInfo.type]) {
            return { suggestions: buildMemberSuggestions(JAVA_TYPE_MEMBERS[vInfo.type], range) };
          }
        }

        // Strict isolation: never dump boilerplate or keywords after a dot
        return { suggestions: [] };
      }

      // C. Normal position: User variables/methods/classes FIRST, then clean core classes & keywords
      const suggestions: monaco.languages.CompletionItem[] = [];
      const seen = new Set<string>();

      for (const v of analysis.variables.values()) {
        seen.add(v.name);
        suggestions.push({
          label: v.name,
          kind: v.source === 'field' ? K.Field : K.Variable,
          insertText: v.name,
          detail: `${v.fullType} (${v.source === 'param' ? 'tham số' : v.source === 'field' ? 'thuộc tính' : 'biến'} · Ln ${v.line})`,
          sortText: `0_${v.name}`,
          range,
        });
      }

      if (analysis.enclosingClass) {
        const cls = analysis.classes.get(analysis.enclosingClass);
        if (cls) {
          for (const m of cls.methods.values()) {
            if (seen.has(m.name) || m.name === 'main') continue;
            seen.add(m.name);
            suggestions.push({
              label: m.name,
              kind: K.Method,
              insertText: m.params.length > 0 ? `${m.name}(\${1})` : `${m.name}()`,
              insertTextRules: R,
              detail: `${m.signature} (Ln ${m.line})`,
              sortText: `0_${m.name}`,
              range,
            });
          }
        }
      }

      for (const cls of analysis.classes.values()) {
        if (seen.has(cls.name)) continue;
        seen.add(cls.name);
        suggestions.push({
          label: cls.name,
          kind: K.Class,
          insertText: cls.name,
          detail: `lớp tự viết · class ${cls.name} (Ln ${cls.line})`,
          sortText: `0_${cls.name}`,
          range,
        });
      }

      for (const [clsName, doc] of JAVA_CORE_CLASSES) {
        if (seen.has(clsName)) continue;
        seen.add(clsName);
        suggestions.push({
          label: clsName,
          kind: K.Class,
          insertText: clsName,
          detail: doc,
          sortText: `1_${clsName}`,
          range,
        });
      }

      for (const kw of JAVA_CORE_KEYWORDS) {
        if (seen.has(kw)) continue;
        suggestions.push({
          label: kw,
          kind: K.Keyword,
          insertText: kw,
          sortText: `2_${kw}`,
          range,
        });
      }

      return { suggestions };
    },
  });

  // Hover provider for Java
  monaco.languages.registerHoverProvider('java', {
    provideHover(model, position) {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const line = model.getLineContent(position.lineNumber);
      const before = line.slice(0, word.startColumn - 1);
      const analysis = analyzeJava(model.getValue(), position.lineNumber);

      const dotPrev = /([A-Za-z_][\w.]*)\.$/.exec(before);
      if (dotPrev) {
        const recv = dotPrev[1];
        const staticMem = JAVA_STATIC_MEMBERS[recv]?.find((m) => m.name === word.word);
        if (staticMem) {
          return {
            contents: [{ value: `\`\`\`java\n${staticMem.signature}\n\`\`\`\n${staticMem.doc}` }],
          };
        }
        const v = analysis.variables.get(recv);
        if (v) {
          const typeMem = JAVA_TYPE_MEMBERS[v.type]?.find((m) => m.name === word.word);
          if (typeMem) {
            return {
              contents: [{ value: `\`\`\`java\n(${v.fullType}) ${typeMem.signature}\n\`\`\`\n${typeMem.doc}` }],
            };
          }
          const uCls = analysis.classes.get(v.type);
          const uField = uCls?.fields.get(word.word);
          if (uField) {
            return { contents: [{ value: `\`\`\`java\n${uField.fullType} ${uCls!.name}.${uField.name}\n\`\`\`\nKhai báo tại dòng ${uField.line}.` }] };
          }
          const uMeth = uCls?.methods.get(word.word);
          if (uMeth) {
            return { contents: [{ value: `\`\`\`java\n${uMeth.signature}\n\`\`\`\nPhương thức của ${uCls!.name} (dòng ${uMeth.line}).` }] };
          }
        }
      }

      const v = analysis.variables.get(word.word);
      if (v) {
        return {
          contents: [{ value: `\`\`\`java\n${v.fullType} ${v.name}\n\`\`\`\nKhai báo tại dòng ${v.line}.` }],
        };
      }
      const cls = analysis.classes.get(word.word);
      if (cls) {
        return {
          contents: [{ value: `\`\`\`java\nclass ${cls.name}\n\`\`\`\nKhai báo tại dòng ${cls.line} (${cls.fields.size} thuộc tính, ${cls.methods.size} phương thức).` }],
        };
      }
      if (analysis.enclosingClass) {
        const m = analysis.classes.get(analysis.enclosingClass)?.methods.get(word.word);
        if (m) {
          return { contents: [{ value: `\`\`\`java\n${m.signature}\n\`\`\`\nKhai báo tại dòng ${m.line}.` }] };
        }
      }
      const coreCls = JAVA_CORE_CLASSES.find(([c]) => c === word.word);
      if (coreCls) {
        return { contents: [{ value: `\`\`\`java\nclass ${coreCls[0]}\n\`\`\`\n${coreCls[1]}` }] };
      }
      return null;
    },
  });

  // Signature Help for Java
  monaco.languages.registerSignatureHelpProvider('java', {
    signatureHelpTriggerCharacters: ['(', ','],
    provideSignatureHelp(model, position) {
      const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const call = findActiveCall(linePrefix);
      if (!call) return null;

      const analysis = analyzeJava(model.getValue(), position.lineNumber);
      let sig: FuncSigSpec | null = null;

      if (call.callee.includes('.')) {
        const parts = call.callee.split('.');
        const method = parts.pop()!;
        const recv = parts.join('.');
        const staticMem = JAVA_STATIC_MEMBERS[recv]?.find((m) => m.name === method);
        if (staticMem) {
          const pm = /\(([^)]*)\)/.exec(staticMem.signature);
          sig = {
            label: staticMem.signature,
            params: pm?.[1] ? pm[1].split(',').map((s) => s.trim()).filter(Boolean) : [],
            doc: staticMem.doc,
          };
        } else {
          const typeName =
            recv === 'this'
              ? analysis.enclosingClass
              : analysis.variables.get(recv)?.type ?? recv;
          const userM = typeName ? analysis.classes.get(typeName)?.methods.get(method) : undefined;
          if (userM) {
            sig = { label: userM.signature, params: userM.params, doc: `Phương thức của ${typeName}` };
          } else if (typeName && JAVA_TYPE_MEMBERS[typeName]) {
            const tm = JAVA_TYPE_MEMBERS[typeName].find((m) => m.name === method);
            if (tm) {
              const pm = /\(([^)]*)\)/.exec(tm.signature);
              sig = {
                label: tm.signature,
                params: pm?.[1] ? pm[1].split(',').map((s) => s.trim()).filter(Boolean) : [],
                doc: tm.doc,
              };
            }
          }
        }
      } else if (analysis.enclosingClass) {
        const m = analysis.classes.get(analysis.enclosingClass)?.methods.get(call.callee);
        if (m) {
          sig = { label: m.signature, params: m.params, doc: `Phương thức khai báo tại dòng ${m.line}` };
        }
      }

      if (!sig) return null;
      return {
        value: {
          signatures: [
            {
              label: sig.label,
              documentation: sig.doc,
              parameters: sig.params.map((p) => ({ label: p })),
            },
          ],
          activeSignature: 0,
          activeParameter: Math.min(call.activeParam, Math.max(0, sig.params.length - 1)),
        },
        dispose() {},
      };
    },
  });

  // Go-to-Definition (F12 / Ctrl+Click) within current Java file
  monaco.languages.registerDefinitionProvider('java', {
    provideDefinition(model, position) {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const analysis = analyzeJava(model.getValue(), position.lineNumber);
      const enclosing = analysis.enclosingClass ? analysis.classes.get(analysis.enclosingClass) : null;
      const target =
        analysis.variables.get(word.word) ??
        analysis.classes.get(word.word) ??
        enclosing?.methods.get(word.word) ??
        enclosing?.fields.get(word.word);
      if (!target) return null;
      return {
        uri: model.uri,
        range: new monaco.Range(target.line, target.column, target.line, target.column + word.word.length),
      };
    },
  });
}

// =============================================================================
// 3. SQL IntelliSense (Alias + CTE + Clause-Aware Completion, Hover, Signature, Def)
// =============================================================================
function registerSqlIntelligence() {
  const K = monaco.languages.CompletionItemKind;
  const R = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

  monaco.languages.registerCompletionItemProvider('sql', {
    triggerCharacters: ['.'],
    provideCompletionItems(model, position) {
      const fullSql = model.getValue();
      const cursorOffset = model.getOffsetAt(position);
      const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const word = model.getWordUntilPosition(position);
      const range: monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      const analysis = analyzeSql(fullSql, activeSqlSchema, cursorOffset);

      // A. Context: `alias.` or `TableName.` or `CTEName.`
      const dotMatch = /([A-Za-z_]\w*)\.\w*$/.exec(linePrefix);
      if (dotMatch) {
        const prefixLower = dotMatch[1].toLowerCase();
        const aliasTarget = analysis.aliases.get(prefixLower)?.tableName ?? dotMatch[1];
        const targetLower = aliasTarget.toLowerCase();

        // 1) Schema table match
        const matchedTable = activeSqlSchema.tables.find(
          (t) => t.name.toLowerCase() === targetLower
        );
        if (matchedTable) {
          return {
            suggestions: matchedTable.columns.map((col, idx) => ({
              label: col.name,
              kind: K.Field,
              insertText: col.name,
              detail: `${matchedTable.name}.${col.name} (${col.type})${col.pk ? ' [PK]' : ''}${col.fk ? ` [FK → ${col.fk}]` : ''}`,
              documentation: col.note || undefined,
              sortText: `0_${String(idx).padStart(2, '0')}_${col.name}`,
              range,
            })),
          };
        }

        // 2) CTE match
        const matchedCte = analysis.ctes.get(targetLower);
        if (matchedCte) {
          return {
            suggestions: matchedCte.columns.map((colName, idx) => ({
              label: colName,
              kind: K.Field,
              insertText: colName,
              detail: `CTE ${matchedCte.name}.${colName}`,
              sortText: `0_${String(idx).padStart(2, '0')}_${colName}`,
              range,
            })),
          };
        }

        return { suggestions: [] };
      }

      const suggestions: monaco.languages.CompletionItem[] = [];
      const seen = new Set<string>();
      const dialectFuncs = activeSqlDialect === 'mysql' ? SQL_MYSQL_FUNCTIONS : SQL_TSQL_FUNCTIONS;

      // B. Context: After FROM / JOIN / UPDATE / INTO -> prioritize Tables & CTEs ONLY
      if (analysis.clauseContext === 'table') {
        for (const cte of analysis.ctes.values()) {
          seen.add(cte.name.toLowerCase());
          suggestions.push({
            label: cte.name,
            kind: K.Struct,
            insertText: cte.name,
            detail: `CTE (${cte.columns.length} cột · Ln ${cte.line})`,
            sortText: `0_${cte.name}`,
            range,
          });
        }
        for (const tbl of activeSqlSchema.tables) {
          if (seen.has(tbl.name.toLowerCase())) continue;
          seen.add(tbl.name.toLowerCase());
          suggestions.push({
            label: tbl.name,
            kind: K.Struct,
            insertText: tbl.name,
            detail: `Bảng (${tbl.columns.length} cột)${tbl.description ? ` — ${tbl.description}` : ''}`,
            sortText: `0_${tbl.name}`,
            range,
          });
        }
        for (const kw of SQL_TABLE_CLAUSE_KEYWORDS) {
          suggestions.push({
            label: kw,
            kind: K.Keyword,
            insertText: kw,
            sortText: `1_${kw}`,
            range,
          });
        }
        return { suggestions };
      }

      // C. Context: Column / Expression clause -> prioritize Aliases + Referenced Table Columns!
      for (const al of analysis.aliases.values()) {
        suggestions.push({
          label: al.alias,
          kind: K.Variable,
          insertText: al.alias,
          detail: `bí danh bảng ${al.tableName} (Ln ${al.line})`,
          sortText: `00_${al.alias}`,
          range,
        });
      }

      const referencedLower = new Set(analysis.referencedTables.map((t) => t.toLowerCase()));
      const hasReferenced = referencedLower.size > 0;

      // Referenced CTE columns
      for (const cte of analysis.ctes.values()) {
        if (!hasReferenced || referencedLower.has(cte.name.toLowerCase())) {
          for (const colName of cte.columns) {
            const key = `col:${cte.name}:${colName}`.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            suggestions.push({
              label: `${colName} (${cte.name})`,
              filterText: `${colName} ${cte.name}.${colName}`,
              kind: K.Field,
              insertText: colName,
              detail: `Cột CTE ${cte.name}`,
              sortText: `01_${colName}`,
              range,
            });
          }
        }
      }

      // Schema columns (referenced tables first at 01_, unreferenced tables at 15_ only if needed)
      for (const tbl of activeSqlSchema.tables) {
        const isRef = referencedLower.has(tbl.name.toLowerCase());
        if (hasReferenced && !isRef) continue;
        for (const col of tbl.columns) {
          suggestions.push({
            label: hasReferenced ? `${col.name} (${tbl.name})` : `${col.name} (${tbl.name})`,
            filterText: `${col.name} ${tbl.name}.${col.name}`,
            kind: K.Field,
            insertText: col.name,
            detail: `${tbl.name}.${col.name} · ${col.type}${col.pk ? ' · PK' : ''}${col.fk ? ` · FK → ${col.fk}` : ''}`,
            documentation: col.note || undefined,
            sortText: isRef ? `01_${col.name}` : `10_${col.name}`,
            range,
          });
        }
      }

      // Also include tables cleanly at tier 15_ in case user writes Table.Col in SELECT/WHERE
      for (const tbl of activeSqlSchema.tables) {
        suggestions.push({
          label: tbl.name,
          kind: K.Struct,
          insertText: tbl.name,
          detail: `Bảng (${tbl.columns.length} cột)`,
          sortText: `15_${tbl.name}`,
          range,
        });
      }

      // Dialect-valid functions (tier 20_)
      for (const fn of [...dialectFuncs, ...SQL_COMMON_FUNCTIONS]) {
        suggestions.push({
          label: fn.name,
          kind: K.Function,
          insertText: fn.insert,
          insertTextRules: fn.insert.includes('$') ? R : undefined,
          detail: fn.sig.label,
          documentation: fn.sig.doc,
          sortText: `20_${fn.name}`,
          range,
        });
      }

      // Clean SQL keywords (tier 30_, no giant boilerplate templates)
      for (const kw of SQL_ALL_KEYWORDS) {
        suggestions.push({
          label: kw,
          kind: K.Keyword,
          insertText: kw,
          sortText: `30_${kw}`,
          range,
        });
      }

      return { suggestions };
    },
  });

  // Hover provider for SQL
  monaco.languages.registerHoverProvider('sql', {
    provideHover(model, position) {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const wLower = word.word.toLowerCase();
      const wUpper = word.word.toUpperCase();
      const analysis = analyzeSql(model.getValue(), activeSqlSchema, model.getOffsetAt(position));

      // Alias hover
      const aliasInfo = analysis.aliases.get(wLower);
      if (aliasInfo) {
        const tbl = activeSqlSchema.tables.find(
          (t) => t.name.toLowerCase() === aliasInfo.tableName.toLowerCase()
        );
        const colsPreview = tbl
          ? tbl.columns.map((c) => `\`${c.name}\`${c.pk ? ' (PK)' : ''}`).join(', ')
          : '';
        return {
          contents: [
            {
              value: `**Bí danh \`${aliasInfo.alias}\`** → Bảng **\`${aliasInfo.tableName}\`** (dòng ${aliasInfo.line})${colsPreview ? `\n\nCột: ${colsPreview}` : ''}`,
            },
          ],
        };
      }

      // Table hover
      const tbl = activeSqlSchema.tables.find((t) => t.name.toLowerCase() === wLower);
      if (tbl) {
        const lines = tbl.columns.map(
          (c) => `- \`${c.name}\` *${c.type}*${c.pk ? ' **PK**' : ''}${c.fk ? ` → \`${c.fk}\`` : ''}`
        );
        return {
          contents: [
            {
              value: `**Bảng \`${tbl.name}\`**${tbl.description ? ` — ${tbl.description}` : ''}\n\n${lines.join('\n')}`,
            },
          ],
        };
      }

      // Column hover
      for (const t of activeSqlSchema.tables) {
        const col = t.columns.find((c) => c.name.toLowerCase() === wLower);
        if (col) {
          return {
            contents: [
              {
                value: `\`${t.name}.${col.name}\` (**${col.type}**)${col.pk ? ' · **PK**' : ''}${col.fk ? ` · FK → \`${col.fk}\`` : ''}${col.note ? `\n\n${col.note}` : ''}`,
              },
            ],
          };
        }
      }

      // SQL function hover
      const dialectFuncs = activeSqlDialect === 'mysql' ? SQL_MYSQL_FUNCTIONS : SQL_TSQL_FUNCTIONS;
      const fn = [...dialectFuncs, ...SQL_COMMON_FUNCTIONS].find((f) => f.name === wUpper);
      if (fn) {
        return {
          contents: [{ value: `\`\`\`sql\n${fn.sig.label}\n\`\`\`\n${fn.sig.doc}` }],
        };
      }
      return null;
    },
  });

  // Signature Help for SQL
  monaco.languages.registerSignatureHelpProvider('sql', {
    signatureHelpTriggerCharacters: ['(', ','],
    provideSignatureHelp(model, position) {
      const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const call = findActiveCall(linePrefix);
      if (!call) return null;

      const fnName = call.callee.toUpperCase();
      const dialectFuncs = activeSqlDialect === 'mysql' ? SQL_MYSQL_FUNCTIONS : SQL_TSQL_FUNCTIONS;
      const fn = [...dialectFuncs, ...SQL_COMMON_FUNCTIONS].find((f) => f.name === fnName);
      if (!fn) return null;

      return {
        value: {
          signatures: [
            {
              label: fn.sig.label,
              documentation: fn.sig.doc,
              parameters: fn.sig.params.map((p) => ({ label: p })),
            },
          ],
          activeSignature: 0,
          activeParameter: Math.min(call.activeParam, Math.max(0, fn.sig.params.length - 1)),
        },
        dispose() {},
      };
    },
  });

  // Go-to-Definition for SQL CTEs & Aliases
  monaco.languages.registerDefinitionProvider('sql', {
    provideDefinition(model, position) {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const analysis = analyzeSql(model.getValue(), activeSqlSchema, model.getOffsetAt(position));
      const target =
        analysis.ctes.get(word.word.toLowerCase()) ?? analysis.aliases.get(word.word.toLowerCase());
      if (!target) return null;
      return {
        uri: model.uri,
        range: new monaco.Range(target.line, target.column, target.line, target.column + word.word.length),
      };
    },
  });
}

// =============================================================================
// 3.5. Lightweight Multi-Language Intelligence (C, C++17 STL, JS, Go, Rust)
// =============================================================================
interface SimpleSymbolSpec {
  label: string;
  insertText: string;
  detail: string;
  doc: string;
  kind: 'function' | 'class' | 'keyword' | 'snippet' | 'module';
}

const CPP_HEADERS = [
  'bits/stdc++.h', 'iostream', 'vector', 'algorithm', 'queue', 'stack', 'deque',
  'set', 'map', 'unordered_map', 'unordered_set', 'string', 'cmath', 'numeric',
  'iomanip', 'cstring', 'climits', 'bitset', 'functional', 'tuple', 'fstream', 'sstream',
];

const CPP_SYMBOLS: SimpleSymbolSpec[] = [
  { label: 'bits/stdc++.h', insertText: '#include <bits/stdc++.h>\nusing namespace std;\n', detail: 'Header chuẩn thi đấu C++', doc: 'Gồm toàn bộ thư viện chuẩn C++ STL (GCC/G++).', kind: 'module' },
  { label: 'fastio', insertText: 'ios::sync_with_stdio(false);\ncin.tie(nullptr);', detail: 'Fast I/O C++', doc: 'Tắt đồng bộ C/C++ stdio để đọc/ghi cin/cout nhanh gấp nhiều lần.', kind: 'function' },
  { label: 'vector', insertText: 'vector<${1:int}>', detail: 'std::vector<T>', doc: 'Mảng động C++ STL truy cập O(1), push_back khấu hao O(1).', kind: 'class' },
  { label: 'string', insertText: 'string', detail: 'std::string', doc: 'Chuỗi ký tự động C++ STL (.size(), .substr(), .find()).', kind: 'class' },
  { label: 'pair', insertText: 'pair<${1:int}, ${2:int}>', detail: 'std::pair<T1, T2>', doc: 'Cặp 2 giá trị (.first, .second), tự hỗ trợ so sánh từ điển.', kind: 'class' },
  { label: 'queue', insertText: 'queue<${1:int}>', detail: 'std::queue<T>', doc: 'Hàng đợi FIFO (.push(), .pop(), .front(), .empty()) — dùng cho BFS.', kind: 'class' },
  { label: 'deque', insertText: 'deque<${1:int}>', detail: 'std::deque<T>', doc: 'Hàng đợi hai đầu O(1) (.push_front(), .push_back(), .pop_front(), .pop_back()).', kind: 'class' },
  { label: 'priority_queue', insertText: 'priority_queue<${1:int}>', detail: 'std::priority_queue<T>', doc: 'Heap nhị phân O(log N) (mặc định Max-Heap; dùng greater<T> cho Min-Heap).', kind: 'class' },
  { label: 'stack', insertText: 'stack<${1:int}>', detail: 'std::stack<T>', doc: 'Ngăn xếp LIFO (.push(), .pop(), .top(), .empty()).', kind: 'class' },
  { label: 'set', insertText: 'set<${1:int}>', detail: 'std::set<T>', doc: 'Tập hợp có thứ tự không trùng (Red-Black Tree, O(log N)).', kind: 'class' },
  { label: 'multiset', insertText: 'multiset<${1:int}>', detail: 'std::multiset<T>', doc: 'Tập hợp có thứ tự cho phép trùng phần tử O(log N).', kind: 'class' },
  { label: 'map', insertText: 'map<${1:int}, ${2:int}>', detail: 'std::map<K, V>', doc: 'Từ điển cân bằng có thứ tự theo khóa O(log N).', kind: 'class' },
  { label: 'unordered_map', insertText: 'unordered_map<${1:int}, ${2:int}>', detail: 'std::unordered_map<K, V>', doc: 'Bảng băm tra cứu trung bình O(1).', kind: 'class' },
  { label: 'unordered_set', insertText: 'unordered_set<${1:int}>', detail: 'std::unordered_set<T>', doc: 'Tập hợp bảng băm tra cứu trung bình O(1).', kind: 'class' },
  { label: 'bitset', insertText: 'bitset<${1:64}>', detail: 'std::bitset<N>', doc: 'Mảng bit kích thước cố định, tối ưu phép toán bit & DP trạng thái.', kind: 'class' },
  { label: 'sort', insertText: 'sort(${1:a}.begin(), ${1:a}.end())', detail: 'std::sort(first, last, comp?)', doc: 'Sắp xếp Introsort O(N log N).', kind: 'function' },
  { label: 'stable_sort', insertText: 'stable_sort(${1:a}.begin(), ${1:a}.end())', detail: 'std::stable_sort(first, last)', doc: 'Sắp xếp ổn định giữ thứ tự tương đối các phần tử bằng nhau.', kind: 'function' },
  { label: 'reverse', insertText: 'reverse(${1:a}.begin(), ${1:a}.end())', detail: 'std::reverse(first, last)', doc: 'Đảo ngược dãy tại chỗ trong O(N).', kind: 'function' },
  { label: 'lower_bound', insertText: 'lower_bound(${1:a}.begin(), ${1:a}.end(), ${2:x})', detail: 'std::lower_bound(first, last, val)', doc: 'Tìm iterator phần tử đầu tiên >= val trên dãy đã sắp xếp O(log N).', kind: 'function' },
  { label: 'upper_bound', insertText: 'upper_bound(${1:a}.begin(), ${1:a}.end(), ${2:x})', detail: 'std::upper_bound(first, last, val)', doc: 'Tìm iterator phần tử đầu tiên > val trên dãy đã sắp xếp O(log N).', kind: 'function' },
  { label: 'binary_search', insertText: 'binary_search(${1:a}.begin(), ${1:a}.end(), ${2:x})', detail: 'std::binary_search(first, last, val) -> bool', doc: 'Kiểm tra tồn tại val trên dãy đã sắp xếp O(log N).', kind: 'function' },
  { label: 'next_permutation', insertText: 'next_permutation(${1:a}.begin(), ${1:a}.end())', detail: 'std::next_permutation(first, last) -> bool', doc: 'Biến đổi dãy thành hoán vị kế tiếp theo thứ tự từ điển.', kind: 'function' },
  { label: 'prev_permutation', insertText: 'prev_permutation(${1:a}.begin(), ${1:a}.end())', detail: 'std::prev_permutation(first, last) -> bool', doc: 'Biến đổi dãy thành hoán vị liền trước theo thứ tự từ điển.', kind: 'function' },
  { label: 'gcd', insertText: 'gcd(${1:a}, ${2:b})', detail: 'std::gcd(a, b) (C++17)', doc: 'Ước chung lớn nhất (trong <numeric> hoặc <bits/stdc++.h>).', kind: 'function' },
  { label: 'lcm', insertText: 'lcm(${1:a}, ${2:b})', detail: 'std::lcm(a, b) (C++17)', doc: 'Bội chung nhỏ nhất (C++17).', kind: 'function' },
  { label: 'accumulate', insertText: 'accumulate(${1:a}.begin(), ${1:a}.end(), ${2:0LL})', detail: 'std::accumulate(first, last, init)', doc: 'Tính tổng dãy (truyền 0LL để tránh tràn int).', kind: 'function' },
  { label: 'memset', insertText: 'memset(${1:arr}, ${2:0}, sizeof(${1:arr}))', detail: 'memset(ptr, val, num)', doc: 'Gán từng byte bộ nhớ (dùng 0 hoặc -1 cho mảng int/long long).', kind: 'function' },
  { label: 'fill', insertText: 'fill(${1:a}.begin(), ${1:a}.end(), ${2:val})', detail: 'std::fill(first, last, val)', doc: 'Gán giá trị val cho mọi phần tử trong đoạn.', kind: 'function' },
  { label: 'getline', insertText: 'getline(cin, ${1:s})', detail: 'std::getline(istream, string)', doc: 'Đọc cả dòng có dấu cách (nhớ cin.ignore() sau khi đọc số).', kind: 'function' },
  { label: 'min', insertText: 'min(${1:a}, ${2:b})', detail: 'std::min(a, b)', doc: 'Trả về giá trị nhỏ hơn.', kind: 'function' },
  { label: 'max', insertText: 'max(${1:a}, ${2:b})', detail: 'std::max(a, b)', doc: 'Trả về giá trị lớn hơn.', kind: 'function' },
  { label: 'swap', insertText: 'swap(${1:a}, ${2:b})', detail: 'std::swap(a, b)', doc: 'Hoán đổi hai biến trong O(1).', kind: 'function' },
  { label: 'min_element', insertText: 'min_element(${1:a}.begin(), ${1:a}.end())', detail: 'std::min_element(first, last)', doc: 'Trả về iterator trỏ tới phần tử nhỏ nhất.', kind: 'function' },
  { label: 'max_element', insertText: 'max_element(${1:a}.begin(), ${1:a}.end())', detail: 'std::max_element(first, last)', doc: 'Trả về iterator trỏ tới phần tử lớn nhất.', kind: 'function' },
  { label: 'unique', insertText: 'unique(${1:a}.begin(), ${1:a}.end())', detail: 'std::unique(first, last)', doc: 'Dồn các phần tử trùng liên tiếp về cuối (kết hợp a.erase(...) sau khi sort).', kind: 'function' },
];

const CPP_STL_MEMBERS: MemberSpec[] = [
  { name: 'push_back', insertText: 'push_back(${1:val})', signature: 'void push_back(const T& val)', detail: 'STL', doc: 'Thêm phần tử vào cuối vector/string/deque.' },
  { name: 'emplace_back', insertText: 'emplace_back(${1:args})', signature: 'emplace_back(args...)', detail: 'STL', doc: 'Khởi tạo trực tiếp phần tử mới ở cuối container.' },
  { name: 'pop_back', insertText: 'pop_back()', signature: 'void pop_back()', detail: 'STL', doc: 'Xóa phần tử cuối cùng.' },
  { name: 'size', insertText: 'size()', signature: 'size_t size() const', detail: 'STL', doc: 'Số lượng phần tử hiện có.' },
  { name: 'empty', insertText: 'empty()', signature: 'bool empty() const', detail: 'STL', doc: 'Kiểm tra container có rỗng không.' },
  { name: 'begin', insertText: 'begin()', signature: 'iterator begin()', detail: 'STL', doc: 'Iterator trỏ tới phần tử đầu tiên.' },
  { name: 'end', insertText: 'end()', signature: 'iterator end()', detail: 'STL', doc: 'Iterator trỏ tới sau phần tử cuối cùng.' },
  { name: 'clear', insertText: 'clear()', signature: 'void clear()', detail: 'STL', doc: 'Xóa toàn bộ phần tử.' },
  { name: 'push', insertText: 'push(${1:val})', signature: 'void push(val)', detail: 'stack/queue/pq', doc: 'Đẩy phần tử vào stack/queue/priority_queue.' },
  { name: 'pop', insertText: 'pop()', signature: 'void pop()', detail: 'stack/queue/pq', doc: 'Loại bỏ phần tử ở đỉnh/đầu (không trả về giá trị).' },
  { name: 'top', insertText: 'top()', signature: 'T& top()', detail: 'stack/priority_queue', doc: 'Truy cập phần tử ở đỉnh stack hoặc priority_queue.' },
  { name: 'front', insertText: 'front()', signature: 'T& front()', detail: 'queue/deque/vector', doc: 'Truy cập phần tử đầu tiên.' },
  { name: 'back', insertText: 'back()', signature: 'T& back()', detail: 'vector/deque/string', doc: 'Truy cập phần tử cuối cùng.' },
  { name: 'insert', insertText: 'insert(${1:val})', signature: 'insert(val)', detail: 'set/map', doc: 'Chèn phần tử vào set/map.' },
  { name: 'erase', insertText: 'erase(${1:key})', signature: 'erase(key_or_it)', detail: 'STL', doc: 'Xóa phần tử theo khóa hoặc iterator.' },
  { name: 'find', insertText: 'find(${1:key})', signature: 'iterator find(key)', detail: 'set/map/string', doc: 'Tìm khóa (trả về .end() nếu không thấy).' },
  { name: 'count', insertText: 'count(${1:key})', signature: 'size_t count(key)', detail: 'set/map', doc: 'Đếm số lần xuất hiện của khóa.' },
  { name: 'lower_bound', insertText: 'lower_bound(${1:key})', signature: 'iterator lower_bound(key)', detail: 'set/map', doc: 'Tìm phần tử đầu tiên >= key trong O(log N).' },
  { name: 'upper_bound', insertText: 'upper_bound(${1:key})', signature: 'iterator upper_bound(key)', detail: 'set/map', doc: 'Tìm phần tử đầu tiên > key trong O(log N).' },
  { name: 'substr', insertText: 'substr(${1:pos}, ${2:len})', signature: 'string substr(pos, len)', detail: 'string', doc: 'Cắt chuỗi con bắt đầu từ pos với độ dài len.' },
  { name: 'resize', insertText: 'resize(${1:n})', signature: 'void resize(n, val?)', detail: 'vector/string', doc: 'Thay đổi kích thước container.' },
  { name: 'assign', insertText: 'assign(${1:n}, ${2:val})', signature: 'void assign(n, val)', detail: 'vector', doc: 'Gán lại n phần tử bằng val.' },
  { name: 'reserve', insertText: 'reserve(${1:n})', signature: 'void reserve(n)', detail: 'vector/unordered_map', doc: 'Cấp phát trước bộ nhớ để tránh cấp phát lại nhiều lần.' },
  { name: 'first', insertText: 'first', signature: 'T1 first', detail: 'pair', doc: 'Thành phần thứ nhất của pair.', isProperty: true },
  { name: 'second', insertText: 'second', signature: 'T2 second', detail: 'pair', doc: 'Thành phần thứ hai của pair.', isProperty: true },
];

const CPP_KEYWORDS = [
  'int', 'long', 'long long', 'unsigned', 'double', 'float', 'bool', 'char', 'void', 'auto',
  'const', 'constexpr', 'static', 'struct', 'class', 'public', 'private', 'return', 'for',
  'while', 'do', 'if', 'else', 'switch', 'case', 'break', 'continue', 'true', 'false',
  'nullptr', 'using', 'namespace', 'std', 'cin', 'cout', 'cerr', 'endl', 'sizeof', 'template',
  'typename', 'greater', 'less', 'INT_MAX', 'INT_MIN', 'LLONG_MAX', 'LLONG_MIN',
];

const C_HEADERS = ['stdio.h', 'stdlib.h', 'string.h', 'math.h', 'stdbool.h', 'limits.h', 'ctype.h', 'stdint.h'];

const C_SYMBOLS: SimpleSymbolSpec[] = [
  { label: 'printf', insertText: 'printf("${1:%d}\\n", ${2:x})', detail: 'int printf(const char *fmt, ...)', doc: 'In dữ liệu có định dạng ra stdout.', kind: 'function' },
  { label: 'scanf', insertText: 'scanf("${1:%d}", &${2:x})', detail: 'int scanf(const char *fmt, ...)', doc: 'Đọc dữ liệu có định dạng từ stdin (trả về số biến đọc được hoặc EOF).', kind: 'function' },
  { label: 'fgets', insertText: 'fgets(${1:buf}, sizeof(${1:buf}), stdin)', detail: 'char* fgets(char *s, int n, FILE *stream)', doc: 'Đọc an toàn 1 dòng văn bản (thay thế cho gets).', kind: 'function' },
  { label: 'puts', insertText: 'puts(${1:s})', detail: 'int puts(const char *s)', doc: 'In chuỗi kèm ký tự xuống dòng.', kind: 'function' },
  { label: 'malloc', insertText: 'malloc(${1:n} * sizeof(${2:int}))', detail: 'void* malloc(size_t size)', doc: 'Cấp phát động vùng nhớ trên heap.', kind: 'function' },
  { label: 'calloc', insertText: 'calloc(${1:n}, sizeof(${2:int}))', detail: 'void* calloc(size_t n, size_t size)', doc: 'Cấp phát động và khởi tạo toàn bộ byte bằng 0.', kind: 'function' },
  { label: 'free', insertText: 'free(${1:ptr})', detail: 'void free(void *ptr)', doc: 'Giải phóng bộ nhớ đã cấp phát động.', kind: 'function' },
  { label: 'qsort', insertText: 'qsort(${1:arr}, ${2:n}, sizeof(${3:int}), ${4:cmp})', detail: 'void qsort(base, nitems, size, compar)', doc: 'Sắp xếp mảng bằng hàm so sánh chuẩn C (<stdlib.h>).', kind: 'function' },
  { label: 'memset', insertText: 'memset(${1:arr}, ${2:0}, sizeof(${1:arr}))', detail: 'void* memset(ptr, val, num)', doc: 'Gán giá trị byte cho vùng nhớ (<string.h>).', kind: 'function' },
  { label: 'memcpy', insertText: 'memcpy(${1:dst}, ${2:src}, ${3:size})', detail: 'void* memcpy(dst, src, size)', doc: 'Sao chép vùng nhớ.', kind: 'function' },
  { label: 'strlen', insertText: 'strlen(${1:s})', detail: 'size_t strlen(const char *s)', doc: 'Độ dài chuỗi kết thúc bằng \\0.', kind: 'function' },
  { label: 'strcmp', insertText: 'strcmp(${1:a}, ${2:b})', detail: 'int strcmp(const char *a, const char *b)', doc: 'So sánh hai chuỗi theo thứ tự từ điển (<0, =0, >0).', kind: 'function' },
  { label: 'strcpy', insertText: 'strcpy(${1:dst}, ${2:src})', detail: 'char* strcpy(char *dst, const char *src)', doc: 'Sao chép chuỗi src sang dst.', kind: 'function' },
  { label: 'sqrt', insertText: 'sqrt(${1:x})', detail: 'double sqrt(double x)', doc: 'Căn bậc hai (<math.h>, link với -lm).', kind: 'function' },
  { label: 'llabs', insertText: 'llabs(${1:x})', detail: 'long long llabs(long long x)', doc: 'Giá trị tuyệt đối kiểu long long.', kind: 'function' },
  { label: 'freopen', insertText: 'freopen("${1:DATA.in}", "r", stdin)', detail: 'FILE* freopen(filename, mode, stream)', doc: 'Chuyển hướng stdin/stdout sang tệp tin.', kind: 'function' },
];

const C_KEYWORDS = [
  'int', 'long', 'long long', 'unsigned', 'double', 'float', 'char', 'void', 'bool', 'size_t',
  'const', 'static', 'struct', 'typedef', 'enum', 'return', 'for', 'while', 'do', 'if', 'else',
  'switch', 'case', 'break', 'continue', 'sizeof', 'NULL', 'EOF', 'true', 'false', 'INT_MAX', 'LLONG_MAX',
];

const JS_SYMBOLS: SimpleSymbolSpec[] = [
  { label: 'fs.readFileSync', insertText: "fs.readFileSync(0, 'utf8')", detail: 'fs.readFileSync(0, "utf8") -> string', doc: 'Đọc toàn bộ stdin trong Node.js một lần (rất nhanh cho bài nhiều test).', kind: 'function' },
  { label: 'console.log', insertText: 'console.log(${1})', detail: 'console.log(...data)', doc: 'In kết quả ra stdout kèm xuống dòng.', kind: 'function' },
  { label: 'Array.from', insertText: 'Array.from({ length: ${1:n} }, () => ${2:0})', detail: 'Array.from(iterable, mapFn?)', doc: 'Khởi tạo mảng có kích thước và giá trị ban đầu (an toàn cho mảng 2 chiều).', kind: 'function' },
  { label: 'Map', insertText: 'new Map()', detail: 'Map<K, V>', doc: 'Bảng băm giữ thứ tự chèn O(1) (.get(), .set(), .has(), .size).', kind: 'class' },
  { label: 'Set', insertText: 'new Set()', detail: 'Set<T>', doc: 'Tập hợp phần tử duy nhất O(1) (.add(), .has(), .delete(), .size).', kind: 'class' },
  { label: 'BigInt', insertText: 'BigInt(${1:x})', detail: 'BigInt(value)', doc: 'Số nguyên độ chính xác tùy ý (dùng cho số lớn hơn 2^53 - 1).', kind: 'function' },
  { label: 'Math.max', insertText: 'Math.max(${1:a}, ${2:b})', detail: 'Math.max(...values)', doc: 'Giá trị lớn nhất.', kind: 'function' },
  { label: 'Math.min', insertText: 'Math.min(${1:a}, ${2:b})', detail: 'Math.min(...values)', doc: 'Giá trị nhỏ nhất.', kind: 'function' },
  { label: 'Math.floor', insertText: 'Math.floor(${1:x})', detail: 'Math.floor(x)', doc: 'Làm tròn xuống số nguyên.', kind: 'function' },
  { label: 'Math.sqrt', insertText: 'Math.sqrt(${1:x})', detail: 'Math.sqrt(x)', doc: 'Căn bậc hai.', kind: 'function' },
  { label: 'Math.abs', insertText: 'Math.abs(${1:x})', detail: 'Math.abs(x)', doc: 'Giá trị tuyệt đối.', kind: 'function' },
  { label: 'parseInt', insertText: 'parseInt(${1:s}, 10)', detail: 'parseInt(string, radix)', doc: 'Chuyển chuỗi sang số nguyên theo cơ số radix.', kind: 'function' },
  { label: 'Number', insertText: 'Number(${1:x})', detail: 'Number(value)', doc: 'Ép kiểu sang số thực/nguyên IEEE-754.', kind: 'function' },
];

const JS_MEMBERS: MemberSpec[] = [
  { name: 'split', insertText: 'split(${1:/\\s+/})', signature: 'split(separator) -> string[]', detail: 'String', doc: 'Tách chuỗi thành mảng.' },
  { name: 'trim', insertText: 'trim()', signature: 'trim() -> string', detail: 'String', doc: 'Xóa khoảng trắng hai đầu chuỗi.' },
  { name: 'map', insertText: 'map(${1:(x) => x})', signature: 'map(callback) -> Array', detail: 'Array', doc: 'Ánh xạ từng phần tử sang mảng mới.' },
  { name: 'filter', insertText: 'filter(${1:(x) => Boolean(x)})', signature: 'filter(predicate) -> Array', detail: 'Array', doc: 'Lọc các phần tử thỏa điều kiện.' },
  { name: 'reduce', insertText: 'reduce(${1:(acc, x) => acc + x}, ${2:0})', signature: 'reduce(fn, init)', detail: 'Array', doc: 'Gộp mảng thành một giá trị.' },
  { name: 'sort', insertText: 'sort((a, b) => a - b)', signature: 'sort(compareFn)', detail: 'Array', doc: 'Sắp xếp tại chỗ (nhớ truyền (a, b) => a - b khi sắp xếp số!).' },
  { name: 'push', insertText: 'push(${1:x})', signature: 'push(...items) -> number', detail: 'Array', doc: 'Thêm phần tử vào cuối mảng O(1).' },
  { name: 'pop', insertText: 'pop()', signature: 'pop() -> T | undefined', detail: 'Array', doc: 'Lấy và xóa phần tử cuối mảng O(1).' },
  { name: 'join', insertText: 'join(${1:"\\n"})', signature: 'join(sep) -> string', detail: 'Array', doc: 'Nối các phần tử mảng thành chuỗi.' },
  { name: 'slice', insertText: 'slice(${1:start}, ${2:end})', signature: 'slice(start, end) -> Array', detail: 'Array/String', doc: 'Cắt đoạn con không làm đổi mảng gốc.' },
  { name: 'includes', insertText: 'includes(${1:x})', signature: 'includes(x) -> boolean', detail: 'Array/String', doc: 'Kiểm tra chứa phần tử / chuỗi con.' },
  { name: 'length', insertText: 'length', signature: 'length: number', detail: 'Array/String', doc: 'Số phần tử / độ dài chuỗi.', isProperty: true },
  { name: 'size', insertText: 'size', signature: 'size: number', detail: 'Map/Set', doc: 'Số phần tử trong Map/Set.', isProperty: true },
  { name: 'get', insertText: 'get(${1:key})', signature: 'get(key)', detail: 'Map', doc: 'Lấy giá trị theo khóa.' },
  { name: 'set', insertText: 'set(${1:key}, ${2:val})', signature: 'set(key, val)', detail: 'Map', doc: 'Gán cặp key-value.' },
  { name: 'has', insertText: 'has(${1:key})', signature: 'has(key) -> boolean', detail: 'Map/Set', doc: 'Kiểm tra tồn tại.' },
  { name: 'add', insertText: 'add(${1:val})', signature: 'add(val)', detail: 'Set', doc: 'Thêm phần tử vào Set.' },
];

const JS_KEYWORDS = [
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'of', 'in', 'while',
  'break', 'continue', 'switch', 'case', 'class', 'new', 'true', 'false', 'null', 'undefined',
  'try', 'catch', 'throw', 'typeof', 'require',
];

const GO_PKG_MEMBERS: Record<string, MemberSpec[]> = {
  fmt: [
    { name: 'Fscan', insertText: 'Fscan(${1:in}, &${2:x})', signature: 'fmt.Fscan(r io.Reader, a ...any)', detail: 'fmt', doc: 'Đọc nhanh token từ bufio.Reader.' },
    { name: 'Fprintln', insertText: 'Fprintln(${1:out}, ${2:val})', signature: 'fmt.Fprintln(w io.Writer, a ...any)', detail: 'fmt', doc: 'Ghi nhanh có đệm qua bufio.Writer.' },
    { name: 'Fprintf', insertText: 'Fprintf(${1:out}, "${2:%d}\\n", ${3:val})', signature: 'fmt.Fprintf(w, format, a...)', detail: 'fmt', doc: 'Ghi định dạng vào Writer.' },
    { name: 'Scan', insertText: 'Scan(&${1:x})', signature: 'fmt.Scan(a ...any)', detail: 'fmt', doc: 'Đọc giá trị từ stdin.' },
    { name: 'Println', insertText: 'Println(${1:val})', signature: 'fmt.Println(a ...any)', detail: 'fmt', doc: 'In giá trị kèm xuống dòng.' },
    { name: 'Printf', insertText: 'Printf("${1:%d}\\n", ${2:val})', signature: 'fmt.Printf(format, a ...any)', detail: 'fmt', doc: 'In có định dạng.' },
  ],
  bufio: [
    { name: 'NewReader', insertText: 'NewReader(os.Stdin)', signature: 'bufio.NewReader(rd io.Reader)', detail: 'bufio', doc: 'Tạo bộ đệm đọc nhanh.' },
    { name: 'NewWriter', insertText: 'NewWriter(os.Stdout)', signature: 'bufio.NewWriter(w io.Writer)', detail: 'bufio', doc: 'Tạo bộ đệm ghi nhanh (nhớ defer out.Flush()).' },
    { name: 'NewScanner', insertText: 'NewScanner(os.Stdin)', signature: 'bufio.NewScanner(r io.Reader)', detail: 'bufio', doc: 'Đọc từng dòng / token (tăng Buffer cho dòng dài).' },
  ],
  sort: [
    { name: 'Ints', insertText: 'Ints(${1:a})', signature: 'sort.Ints(x []int)', detail: 'sort', doc: 'Sắp xếp lát cắt []int tăng dần.' },
    { name: 'Slice', insertText: 'Slice(${1:a}, func(i, j int) bool { return ${1:a}[i] < ${1:a}[j] })', signature: 'sort.Slice(x any, less func(i, j int) bool)', detail: 'sort', doc: 'Sắp xếp lát cắt theo tiêu chí tùy chọn.' },
    { name: 'SearchInts', insertText: 'SearchInts(${1:a}, ${2:x})', signature: 'sort.SearchInts(a []int, x int) int', detail: 'sort', doc: 'Tìm kiếm nhị phân lower_bound trên []int.' },
  ],
  strings: [
    { name: 'Fields', insertText: 'Fields(${1:s})', signature: 'strings.Fields(s string) []string', detail: 'strings', doc: 'Tách chuỗi theo mọi khoảng trắng.' },
    { name: 'Split', insertText: 'Split(${1:s}, ${2:" "})', signature: 'strings.Split(s, sep string) []string', detail: 'strings', doc: 'Tách chuỗi theo dấu phân cách.' },
    { name: 'Join', insertText: 'Join(${1:parts}, ${2:" "})', signature: 'strings.Join(elems []string, sep string) string', detail: 'strings', doc: 'Nối mảng chuỗi.' },
    { name: 'TrimSpace', insertText: 'TrimSpace(${1:s})', signature: 'strings.TrimSpace(s string) string', detail: 'strings', doc: 'Xóa khoảng trắng ở đầu và cuối.' },
  ],
  strconv: [
    { name: 'Atoi', insertText: 'Atoi(${1:s})', signature: 'strconv.Atoi(s string) (int, error)', detail: 'strconv', doc: 'Chuyển chuỗi sang int.' },
    { name: 'ParseInt', insertText: 'ParseInt(${1:s}, 10, 64)', signature: 'strconv.ParseInt(s, base, bitSize) (int64, error)', detail: 'strconv', doc: 'Chuyển chuỗi sang int64.' },
    { name: 'Itoa', insertText: 'Itoa(${1:n})', signature: 'strconv.Itoa(i int) string', detail: 'strconv', doc: 'Chuyển int sang chuỗi.' },
  ],
  os: [
    { name: 'Stdin', insertText: 'Stdin', signature: 'os.Stdin *os.File', detail: 'os', doc: 'Luồng nhập chuẩn.', isProperty: true },
    { name: 'Stdout', insertText: 'Stdout', signature: 'os.Stdout *os.File', detail: 'os', doc: 'Luồng xuất chuẩn.', isProperty: true },
    { name: 'Open', insertText: 'Open("${1:DATA.in}")', signature: 'os.Open(name string) (*os.File, error)', detail: 'os', doc: 'Mở tệp tin để đọc.' },
  ],
};

const GO_SYMBOLS: SimpleSymbolSpec[] = [
  { label: 'make', insertText: 'make(${1:[]int}, ${2:n})', detail: 'make(Type, size)', doc: 'Khởi tạo slice, map hoặc channel.', kind: 'function' },
  { label: 'append', insertText: 'append(${1:slice}, ${2:val})', detail: 'append(slice, elems...)', doc: 'Thêm phần tử vào cuối slice.', kind: 'function' },
  { label: 'len', insertText: 'len(${1:x})', detail: 'len(v) int', doc: 'Số phần tử / độ dài slice, map, string.', kind: 'function' },
  { label: 'copy', insertText: 'copy(${1:dst}, ${2:src})', detail: 'copy(dst, src) int', doc: 'Sao chép phần tử giữa hai slice.', kind: 'function' },
  { label: 'delete', insertText: 'delete(${1:m}, ${2:key})', detail: 'delete(m, key)', doc: 'Xóa khóa khỏi map.', kind: 'function' },
  { label: 'fmt', insertText: 'fmt', detail: 'package fmt', doc: 'Nhập xuất có định dạng.', kind: 'module' },
  { label: 'bufio', insertText: 'bufio', detail: 'package bufio', doc: 'I/O có bộ đệm nhanh cho bài nhiều test.', kind: 'module' },
  { label: 'sort', insertText: 'sort', detail: 'package sort', doc: 'Sắp xếp và tìm kiếm nhị phân.', kind: 'module' },
  { label: 'strings', insertText: 'strings', detail: 'package strings', doc: 'Xử lý chuỗi ký tự.', kind: 'module' },
  { label: 'strconv', insertText: 'strconv', detail: 'package strconv', doc: 'Chuyển đổi chuỗi ↔ số.', kind: 'module' },
  { label: 'os', insertText: 'os', detail: 'package os', doc: 'Truy cập Stdin, Stdout, đọc tệp.', kind: 'module' },
];

const GO_KEYWORDS = [
  'package', 'import', 'func', 'var', 'const', 'type', 'struct', 'interface', 'map', 'chan',
  'for', 'range', 'if', 'else', 'switch', 'case', 'default', 'return', 'break', 'continue',
  'defer', 'go', 'int', 'int64', 'uint64', 'float64', 'string', 'bool', 'byte', 'rune',
  'error', 'nil', 'true', 'false',
];

const RUST_SYMBOLS: SimpleSymbolSpec[] = [
  { label: 'Vec', insertText: 'Vec::new()', detail: 'std::vec::Vec<T>', doc: 'Mảng động Rust (.push(), .pop(), .len(), .sort_unstable()).', kind: 'class' },
  { label: 'VecDeque', insertText: 'VecDeque::new()', detail: 'std::collections::VecDeque<T>', doc: 'Hàng đợi hai đầu O(1) (.push_back(), .pop_front()) — dùng cho BFS.', kind: 'class' },
  { label: 'BinaryHeap', insertText: 'BinaryHeap::new()', detail: 'std::collections::BinaryHeap<T>', doc: 'Max-Heap O(log N) (bọc std::cmp::Reverse cho Min-Heap).', kind: 'class' },
  { label: 'HashMap', insertText: 'HashMap::new()', detail: 'std::collections::HashMap<K, V>', doc: 'Bảng băm tra cứu trung bình O(1).', kind: 'class' },
  { label: 'HashSet', insertText: 'HashSet::new()', detail: 'std::collections::HashSet<T>', doc: 'Tập hợp bảng băm O(1).', kind: 'class' },
  { label: 'BTreeMap', insertText: 'BTreeMap::new()', detail: 'std::collections::BTreeMap<K, V>', doc: 'Map có thứ tự theo khóa O(log N).', kind: 'class' },
  { label: 'BTreeSet', insertText: 'BTreeSet::new()', detail: 'std::collections::BTreeSet<T>', doc: 'Set có thứ tự O(log N).', kind: 'class' },
  { label: 'println!', insertText: 'println!("${1:{}}", ${2:val})', detail: 'macro println!(...)', doc: 'In ra stdout kèm xuống dòng.', kind: 'function' },
  { label: 'vec!', insertText: 'vec![${1:0}; ${2:n}]', detail: 'macro vec![val; len]', doc: 'Khởi tạo Vec với n phần tử giống nhau.', kind: 'function' },
  { label: 'format!', insertText: 'format!("${1:{}}", ${2:val})', detail: 'macro format!(...)', doc: 'Tạo String theo định dạng.', kind: 'function' },
  { label: 'BufWriter', insertText: 'BufWriter::new(io::stdout().lock())', detail: 'std::io::BufWriter', doc: 'Ghi đệm stdout tốc độ cao cho lượng xuất lớn.', kind: 'class' },
];

const RUST_MEMBERS: MemberSpec[] = [
  { name: 'push', insertText: 'push(${1:val})', signature: 'fn push(&mut self, value: T)', detail: 'Vec/BinaryHeap', doc: 'Thêm phần tử.' },
  { name: 'pop', insertText: 'pop()', signature: 'fn pop(&mut self) -> Option<T>', detail: 'Vec/BinaryHeap', doc: 'Lấy và xóa phần tử cuối / lớn nhất.' },
  { name: 'push_back', insertText: 'push_back(${1:val})', signature: 'fn push_back(&mut self, value: T)', detail: 'VecDeque', doc: 'Thêm vào cuối hàng đợi.' },
  { name: 'pop_front', insertText: 'pop_front()', signature: 'fn pop_front(&mut self) -> Option<T>', detail: 'VecDeque', doc: 'Lấy và xóa phần tử đầu hàng đợi (BFS).' },
  { name: 'len', insertText: 'len()', signature: 'fn len(&self) -> usize', detail: 'Collection', doc: 'Số lượng phần tử.' },
  { name: 'is_empty', insertText: 'is_empty()', signature: 'fn is_empty(&self) -> bool', detail: 'Collection', doc: 'Kiểm tra rỗng.' },
  { name: 'sort_unstable', insertText: 'sort_unstable()', signature: 'fn sort_unstable(&mut self)', detail: 'slice', doc: 'Sắp xếp tại chỗ cực nhanh O(N log N).' },
  { name: 'binary_search', insertText: 'binary_search(&${1:x})', signature: 'fn binary_search(&self, x: &T) -> Result<usize, usize>', detail: 'slice', doc: 'Tìm kiếm nhị phân trên slice đã sắp xếp.' },
  { name: 'iter', insertText: 'iter()', signature: 'fn iter(&self)', detail: 'Collection', doc: 'Tạo iterator mượn từng phần tử.' },
  { name: 'collect', insertText: 'collect::<Vec<_>>()', signature: 'fn collect<B>(self) -> B', detail: 'Iterator', doc: 'Thu thập iterator thành collection.' },
  { name: 'parse', insertText: 'parse::<${1:i64}>().unwrap()', signature: 'fn parse<F: FromStr>(&self) -> Result<F, _>', detail: 'str', doc: 'Ép chuỗi sang kiểu số.' },
  { name: 'split_whitespace', insertText: 'split_whitespace()', signature: 'fn split_whitespace(&self)', detail: 'str', doc: 'Tách toàn bộ token theo khoảng trắng.' },
  { name: 'unwrap', insertText: 'unwrap()', signature: 'fn unwrap(self) -> T', detail: 'Option/Result', doc: 'Lấy giá trị bên trong Some/Ok.' },
  { name: 'unwrap_or', insertText: 'unwrap_or(${1:default})', signature: 'fn unwrap_or(self, default: T) -> T', detail: 'Option/Result', doc: 'Lấy giá trị hoặc giá trị mặc định.' },
  { name: 'entry', insertText: 'entry(${1:key}).or_insert(${2:0})', signature: 'fn entry(&mut self, key: K)', detail: 'Map', doc: 'Truy cập/chèn mục theo khóa gọn gàng.' },
  { name: 'insert', insertText: 'insert(${1:val})', signature: 'fn insert(...)', detail: 'Map/Set', doc: 'Chèn phần tử.' },
  { name: 'contains', insertText: 'contains(&${1:val})', signature: 'fn contains(&self, value: &T) -> bool', detail: 'Set/slice', doc: 'Kiểm tra chứa phần tử.' },
];

const RUST_KEYWORDS = [
  'fn', 'let', 'mut', 'const', 'pub', 'use', 'mod', 'struct', 'enum', 'impl', 'trait',
  'match', 'if', 'else', 'for', 'in', 'while', 'loop', 'break', 'continue', 'return',
  'as', 'where', 'self', 'Self', 'Option', 'Result', 'Some', 'None', 'Ok', 'Err',
  'usize', 'isize', 'i32', 'i64', 'i128', 'u32', 'u64', 'f64', 'bool', 'char', 'str', 'String',
  'true', 'false',
];

function registerSimpleLangIntelligence(
  langId: 'c' | 'cpp' | 'javascript' | 'go' | 'rust',
  symbols: SimpleSymbolSpec[],
  keywords: string[],
  members?: MemberSpec[],
  options?: {
    headers?: string[];
    pkgMembers?: Record<string, MemberSpec[]>;
  }
) {
  const K = monaco.languages.CompletionItemKind;
  const R = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
  const mapKind = (k: SimpleSymbolSpec['kind']) =>
    k === 'function'
      ? K.Function
      : k === 'class'
        ? K.Class
        : k === 'snippet'
          ? K.Snippet
          : k === 'module'
            ? K.Module
            : K.Keyword;

  monaco.languages.registerCompletionItemProvider(langId, {
    triggerCharacters: ['.', '>', '<'],
    provideCompletionItems(model, position) {
      const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const word = model.getWordUntilPosition(position);
      const range: monaco.IRange = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      // C/C++ #include <...> completion
      if (options?.headers && /^\s*#\s*include\s*<[\w/.+]*$/.test(linePrefix)) {
        const afterLt = linePrefix.lastIndexOf('<') + 2;
        const incRange: monaco.IRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: afterLt,
          endColumn: position.column,
        };
        const nextChar = model.getLineContent(position.lineNumber)[position.column - 1];
        const closeSuffix = nextChar === '>' ? '' : '>';
        return {
          suggestions: options.headers.map((h) => ({
            label: h,
            kind: K.Module,
            insertText: `${h}${closeSuffix}`,
            detail: 'Header chuẩn',
            range: incRange,
          })),
        };
      }

      // Go package member completion (fmt., bufio., sort., ...)
      if (options?.pkgMembers) {
        const pkgMatch = /([A-Za-z_]\w*)\.\w*$/.exec(linePrefix);
        if (pkgMatch && options.pkgMembers[pkgMatch[1]]) {
          return {
            suggestions: buildMemberSuggestions(options.pkgMembers[pkgMatch[1]], range),
          };
        }
      }

      // Member completion after `.` or `->`
      if (members && /(?:\.|->)\w*$/.test(linePrefix)) {
        return { suggestions: buildMemberSuggestions(members, range) };
      }

      const suggestions: monaco.languages.CompletionItem[] = [];
      const seen = new Set<string>();

      for (const s of symbols) {
        seen.add(s.label);
        suggestions.push({
          label: s.label,
          kind: mapKind(s.kind),
          insertText: s.insertText,
          insertTextRules: s.insertText.includes('$') ? R : undefined,
          detail: s.detail,
          documentation: s.doc,
          sortText: `0_${s.label}`,
          range,
        });
      }

      for (const kw of keywords) {
        if (seen.has(kw)) continue;
        seen.add(kw);
        suggestions.push({
          label: kw,
          kind: K.Keyword,
          insertText: kw,
          sortText: `1_${kw}`,
          range,
        });
      }

      return { suggestions };
    },
  });

  monaco.languages.registerHoverProvider(langId, {
    provideHover(model, position) {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const line = model.getLineContent(position.lineNumber);
      const before = line.slice(0, word.startColumn - 1);

      if (options?.pkgMembers) {
        const pm = /([A-Za-z_]\w*)\.$/.exec(before);
        if (pm && options.pkgMembers[pm[1]]) {
          const hit = options.pkgMembers[pm[1]].find((m) => m.name === word.word);
          if (hit) {
            return { contents: [{ value: `\`\`\`${langId}\n${hit.signature}\n\`\`\`\n${hit.doc}` }] };
          }
        }
      }

      if (members && /(?:\.|->)$/.test(before)) {
        const hit = members.find((m) => m.name === word.word);
        if (hit) {
          return { contents: [{ value: `\`\`\`${langId}\n${hit.signature}\n\`\`\`\n${hit.doc}` }] };
        }
      }

      const sym = symbols.find((s) => s.label === word.word || s.label === `${word.word}!`);
      if (sym) {
        return { contents: [{ value: `\`\`\`${langId}\n${sym.detail}\n\`\`\`\n${sym.doc}` }] };
      }
      return null;
    },
  });
}

function registerCFamilyIntelligence() {
  registerSimpleLangIntelligence('cpp', CPP_SYMBOLS, CPP_KEYWORDS, CPP_STL_MEMBERS, {
    headers: CPP_HEADERS,
  });
  registerSimpleLangIntelligence('c', C_SYMBOLS, C_KEYWORDS, undefined, {
    headers: C_HEADERS,
  });
  registerSimpleLangIntelligence('javascript', JS_SYMBOLS, JS_KEYWORDS, JS_MEMBERS);
  registerSimpleLangIntelligence('go', GO_SYMBOLS, GO_KEYWORDS, undefined, {
    pkgMembers: GO_PKG_MEMBERS,
  });
  registerSimpleLangIntelligence('rust', RUST_SYMBOLS, RUST_KEYWORDS, RUST_MEMBERS);
}

// =============================================================================
// 4. Quick Fix Code Action Provider (💡 Auto-import, = NULL -> IS NULL, Dialect)
// =============================================================================
function registerQuickFixes() {
  for (const lang of ['c', 'cpp', 'python', 'java', 'javascript', 'go', 'rust', 'sql'] as const) {
    monaco.languages.registerCodeActionProvider(lang, {
      provideCodeActions(model, range) {
        const diags = diagnosticsByModelUri.get(model.uri.toString()) ?? [];
        const actions: monaco.languages.CodeAction[] = [];

        for (const d of diags) {
          if (!d.quickFix) continue;
          const diagRange = new monaco.Range(d.startLine, d.startColumn, d.endLine, d.endColumn);
          if (!range.intersectRanges(diagRange)) continue;
          actions.push({
            title: d.quickFix.title,
            kind: 'quickfix',
            isPreferred: true,
            edit: {
              edits: [
                {
                  resource: model.uri,
                  textEdit: {
                    range: new monaco.Range(
                      d.quickFix.startLine,
                      d.quickFix.startColumn,
                      d.quickFix.endLine,
                      d.quickFix.endColumn
                    ),
                    text: d.quickFix.text,
                  },
                  versionId: model.getVersionId(),
                },
              ],
            },
          });
        }

        return { actions, dispose() {} };
      },
    });
  }
}

// =============================================================================
// 5. Document Formatters (Shift+Alt+F)
// =============================================================================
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

function formatBraceDocument(text: string, keepPreprocessorAtZero = false): string {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let indent = 0;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }
    if (keepPreprocessorAtZero && trimmed.startsWith('#')) {
      out.push(trimmed);
      continue;
    }
    const leadingCloses = trimmed.startsWith('}') ? 1 : 0;
    const currentIndent = Math.max(0, indent - leadingCloses);
    out.push(`${'    '.repeat(currentIndent)}${trimmed}`);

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

  for (const lang of ['java', 'javascript', 'go', 'rust'] as const) {
    monaco.languages.registerDocumentFormattingEditProvider(lang, {
      provideDocumentFormattingEdits(model) {
        return makeEdits(model, formatBraceDocument(model.getValue(), false));
      },
    });
  }

  for (const lang of ['c', 'cpp'] as const) {
    monaco.languages.registerDocumentFormattingEditProvider(lang, {
      provideDocumentFormattingEdits(model) {
        return makeEdits(model, formatBraceDocument(model.getValue(), true));
      },
    });
  }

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
  registerPythonIntelligence();
  registerJavaIntelligence();
  registerSqlIntelligence();
  registerCFamilyIntelligence();
  registerQuickFixes();
  registerDocumentFormatters();
}
