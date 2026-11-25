#!/usr/bin/env python3
r"""
tools/fetch_public_ptit.py

Fetches public, unauthenticated open-source CodePTIT Python & Java OOP solutions/metadata
from community GitHub repositories, enriches classic CodePTIT Python problem statements
and sample inputs, and merges cleanly with local data extracted by `tools/import_local_ptit.py`.

Strict security rule:
  - Uses ONLY public unauthenticated GitHub API / raw.githubusercontent.com endpoints
    and local files from `import_local_ptit.py`.
  - Never accesses authenticated university portals or credentials.
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
from pathlib import Path
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

# Allow importing helpers from tools/import_local_ptit.py
sys.path.insert(0, str(Path(__file__).resolve().parent))
import import_local_ptit as local_imp  # noqa: E402


DEFAULT_CACHE_DIR = Path(r"c:\Code\Personal\stcode-local\data\seed\.cache_ptit")

PUBLIC_JAVA_REPOS: list[tuple[str, str, str]] = [
    ("nyagami/Java-PTIT", "master", ""),
    ("NgTienHungg/PTIT-Source", "main", "CodePTIT - JAVA/"),
    ("nhhoang14/CodePTIT_Source", "main", "CodePTIT - JAVA/"),
    ("Lazygarde/Java_Code_PTIT", "main", ""),
]

PUBLIC_PYTHON_REPOS: list[tuple[str, str, str]] = [
    ("nyagami/Python-PTIT", "master", ""),
    ("nhhoang14/CodePTIT_Source", "main", "CodePTIT - PYTHON/"),
    ("QuanNM-PTIT/Python_PTIT", "main", ""),
]

CODE_EXTRACT_JAVA_RE = re.compile(r"^(J\d+|CHELLO|HELLOFILE|HELLOJAR)\b", re.I)
CODE_EXTRACT_PY_RE = re.compile(r"^(PY\d+|PYKT\d+|ICPC\d+)\b", re.I)


def http_get_text(url: str, timeout: int = 20) -> str | None:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "stcode-local-public-ptit-fetcher/1.0",
            "Accept": "application/vnd.github.v3+json, text/plain, */*",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read().decode("utf-8", errors="replace")
    except (urllib.error.URLError, TimeoutError, OSError):
        return None


def fetch_repo_tree(repo: str, branch: str, cache_dir: Path) -> list[str]:
    safe = repo.replace("/", "__") + f"__{branch}.tree.json"
    cache_file = cache_dir / "gh_trees" / safe
    cache_file.parent.mkdir(parents=True, exist_ok=True)
    if cache_file.exists():
        try:
            return json.loads(cache_file.read_text(encoding="utf-8"))
        except Exception:
            pass
    url = f"https://api.github.com/repos/{repo}/git/trees/{branch}?recursive=1"
    raw = http_get_text(url, timeout=25)
    if not raw:
        return []
    try:
        data = json.loads(raw)
        paths = [t["path"] for t in data.get("tree", []) if t.get("type") == "blob"]
        cache_file.write_text(json.dumps(paths, ensure_ascii=False), encoding="utf-8")
        return paths
    except Exception:
        return []


def fetch_raw_file(repo: str, branch: str, path: str, cache_dir: Path) -> str | None:
    safe_key = re.sub(r"[^A-Za-z0-9._-]+", "_", f"{repo}__{branch}__{path}")[:180]
    cache_file = cache_dir / "gh_raw" / safe_key
    cache_file.parent.mkdir(parents=True, exist_ok=True)
    if cache_file.exists():
        return cache_file.read_text(encoding="utf-8", errors="replace")
    encoded_path = "/".join(urllib.parse.quote(seg) for seg in path.split("/"))
    url = f"https://raw.githubusercontent.com/{repo}/{branch}/{encoded_path}"
    txt = http_get_text(url, timeout=20)
    if txt is not None:
        cache_file.write_text(txt, encoding="utf-8")
    return txt


def collect_public_solutions(
    repos: list[tuple[str, str, str]],
    needed_codes: set[str],
    code_re: re.Pattern[str],
    expected_ext: str,
    cache_dir: Path,
    max_per_code: int = 2,
) -> dict[str, list[tuple[str, str]]]:
    """Returns mapping: code -> [(repo_name, source_code), ...] for needed_codes."""
    # Map code -> list of (repo, branch, path) candidates
    candidates: dict[str, list[tuple[str, str, str]]] = {}
    for repo, branch, prefix in repos:
        paths = fetch_repo_tree(repo, branch, cache_dir)
        for p in paths:
            if prefix and not p.startswith(prefix):
                continue
            fname = p.rsplit("/", 1)[-1]
            # Accept files with expected ext OR extensionless files from Lazygarde repos
            if expected_ext and "." in fname and not fname.lower().endswith(expected_ext):
                continue
            m = code_re.match(fname)
            if not m:
                continue
            code = m.group(1).upper()
            if code not in needed_codes:
                continue
            lst = candidates.setdefault(code, [])
            if len(lst) < max_per_code and all(r != repo for r, _, _ in lst):
                lst.append((repo, branch, p))

    tasks: list[tuple[str, str, str, str]] = []
    for code, cands in candidates.items():
        for repo, branch, p in cands:
            tasks.append((code, repo, branch, p))

    fetched: dict[str, list[tuple[str, str]]] = {}
    if not tasks:
        return fetched

    with ThreadPoolExecutor(max_workers=10) as ex:
        fut_map = {
            ex.submit(fetch_raw_file, repo, branch, p, cache_dir): (code, repo)
            for code, repo, branch, p in tasks
        }
        for fut in as_completed(fut_map):
            code, repo = fut_map[fut]
            txt = fut.result()
            if txt and txt.strip():
                fetched.setdefault(code, []).append((repo, local_imp.normalize_text(txt).strip()))

    # Keep priority order matching `repos`
    repo_rank = {r: i for i, (r, _, _) in enumerate(repos)}
    for code in fetched:
        fetched[code].sort(key=lambda x: repo_rank.get(x[0], 99))
    return fetched


# ---------------------------------------------------------------------------
# Classic CodePTIT Python Problem Statements & Sample Inputs (117 problems)
# Every spec below matches the official CodePTIT Python curriculum and is
# cross-checked against the actual reference solutions in C:\Code\PTIT\py.
# Format: code -> (description, input_desc, output_desc, sample_input, sample_output_or_empty)
# (When sample_output is "", oracle_testgen.py computes and verifies it from the reference solution.)
# ---------------------------------------------------------------------------

PY_CLASSIC_SPECS: dict[str, tuple[str, str, str, str, str]] = {
    "ICPC0100": (
        "Một dãy số nguyên dương được gọi là **đẹp** nếu với mọi hai phần tử liền kề nhau $a, b$, ta có $\\max(a, b) \\le 2 \\cdot \\min(a, b)$. Hãy tìm số lượng số nguyên dương ít nhất cần chèn thêm vào dãy đã cho để thu được một dãy số đẹp.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm 2 dòng: dòng 1 ghi số nguyên $N$, dòng 2 ghi $N$ số nguyên dương của dãy.",
        "Với mỗi bộ test, in ra số phần tử ít nhất cần chèn thêm trên một dòng.",
        "3\n4\n4 2 10 1\n2\n1 3\n2\n6 1",
        "5\n1\n2",
    ),
    "ICPC0101": (
        "Cho dãy số nguyên $A$ gồm $N$ phần tử. Thực hiện thu gọn dãy số: nếu có hai phần tử đứng kề nhau mà tổng của chúng là số chẵn thì xóa bỏ cả hai phần tử đó. Lặp lại quá trình cho tới khi không thể thu gọn được nữa. Hãy cho biết độ dài còn lại của dãy.",
        "Dòng đầu ghi số nguyên dương $N$. Dòng thứ hai ghi $N$ số nguyên của dãy $A$.",
        "In ra một số nguyên duy nhất là số phần tử còn lại của dãy sau khi thu gọn.",
        "5\n2 3 4 5 6",
        "5",
    ),
    "ICPC0104": (
        "Cho xâu ký tự $S$ gồm chữ cái và chữ số. Các chữ số liên tiếp nhau tạo thành một số nguyên không âm. Hãy tìm **số nguyên nhỏ nhất** xuất hiện trong xâu $S$.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm một dòng chứa xâu $S$.",
        "Với mỗi test, in ra số nguyên nhỏ nhất tìm được trong xâu.",
        "2\n12ab29cd19\nab123gh456cd",
        "12\n123",
    ),
    "ICPC0105": (
        "Cho xâu ký tự $S$ gồm chữ cái và chữ số. Các chữ số liên tiếp nhau tạo thành một số nguyên không âm. Hãy tìm **số nguyên lớn nhất** xuất hiện trong xâu $S$.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm một dòng chứa xâu $S$.",
        "Với mỗi test, in ra số nguyên lớn nhất tìm được trong xâu.",
        "2\n12ab29cd19\nab123gh456cd",
        "29\n456",
    ),
    "ICPC0106": (
        "Cho xâu nhị phân $X$ và cơ số $B \\in \\{2, 4, 8, 16\\}$. Hãy chuyển đổi số nhị phân $X$ sang hệ cơ số $B$ (dùng chữ cái in hoa `A`–`F` cho hệ 16).",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm 2 dòng: dòng 1 ghi cơ số $B$, dòng 2 ghi xâu nhị phân $X$.",
        "Với mỗi bộ test, in ra giá trị sau khi đổi sang hệ cơ số $B$.",
        "2\n8\n10010100010010101\n2\n10010100010010101",
        "224225\n10010100010010101",
    ),
    "ICPC0107": (
        "Cho hai chữ số $p, q$ và hai số nguyên dương $X_1, X_2$. Khi thay mọi chữ số $p$ thành $q$ hoặc $q$ thành $p$ trong cả hai số, hãy tìm tổng nhỏ nhất và tổng lớn nhất có thể tạo được của $X_1 + X_2$.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi hai chữ số $p, q$, tiếp theo là hai số nguyên dương $X_1, X_2$.",
        "Với mỗi bộ test, in ra tổng nhỏ nhất và tổng lớn nhất cách nhau một khoảng trống.",
        "1\n5 6\n645\n666",
        "1100 1312",
    ),
    "ICPC0108": (
        "Cho dãy số nguyên $A$ gồm $N$ phần tử đôi một phân biệt. Hãy đếm số bộ ba chỉ số $(i, j, k)$ với $i < j < k$ sao cho $A[i] + A[j] + A[k] = 0$.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi $N$, dòng 2 ghi $N$ số nguyên của dãy $A$.",
        "Với mỗi test, in ra số lượng bộ ba có tổng bằng 0.",
        "2\n5\n0 -1 2 -3 1\n5\n1 -2 1 0 5",
        "2\n1",
    ),
    "ICPC0111": (
        "Cho dãy số nguyên $A$ gồm $N$ phần tử và số nguyên $d$. Hãy thực hiện xoay trái dãy $A$ đi $d$ vị trí và in ra kết quả.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi $N$ và $d$, dòng 2 ghi $N$ phần tử của dãy $A$.",
        "Với mỗi test, in ra dãy số sau khi xoay trái $d$ phần tử.",
        "2\n5 2\n1 2 3 4 5\n10 3\n2 4 6 8 10 12 14 16 18 20",
        "3 4 5 1 2\n8 10 12 14 16 18 20 2 4 6",
    ),
    "ICPC0112": (
        "Bộ ba số nguyên tố dạng $(p, p+2, p+6)$ hoặc $(p, p+4, p+6)$ được gọi là một **Prime-Triplet**. Cho số nguyên dương $N$, hãy đếm số lượng bộ ba Prime-Triplet mà tất cả các phần tử đều nhỏ hơn $N$.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$ ($N \\le 10^6$).",
        "Với mỗi bộ test, in ra số lượng bộ ba Prime-Triplet thỏa mãn.",
        "2\n15\n25",
        "2\n5",
    ),
    "ICPC0113": (
        "Một số nguyên tố $p$ được gọi là **Emirp Number** nếu số đảo ngược $q$ của nó cũng là số nguyên tố và $q \\neq p$. Cho số nguyên dương $N$, hãy liệt kê tất cả các cặp $(p, q)$ với $p < q < N$ theo thứ tự xuất hiện tăng dần của $p$.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$ ($N \\le 10^6$).",
        "Với mỗi test, liệt kê các cặp số thỏa mãn trên một dòng, cách nhau bởi dấu cách.",
        "2\n40\n100",
        "13 31 17 71\n13 31 17 71 37 73 79 97",
    ),
    "ICPC0114": (
        "Một số nguyên dương $N$ được gọi là **Perfect Prime** nếu thỏa mãn đồng thời: $N$ là số nguyên tố, số đảo ngược của $N$ là số nguyên tố, tổng các chữ số của $N$ là số nguyên tố, và mọi chữ số của $N$ đều là chữ số nguyên tố (`2, 3, 5, 7`).",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `Yes` nếu $N$ là Perfect Prime, ngược lại in ra `No`.",
        "3\n13\n753\n757",
        "No\nNo\nYes",
    ),
    "ICPC0115": (
        "Một số nguyên dương $N$ được gọi là **số Krish** (số mạnh) nếu tổng giai thừa các chữ số của nó bằng chính $N$ (ví dụ $145 = 1! + 4! + 5!$). Hãy kiểm tra xem $N$ có phải số Krish hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `Yes` nếu là số Krish, ngược lại in ra `No`.",
        "2\n145\n235",
        "Yes\nNo",
    ),
    "ICPC0116": (
        "Một số nguyên dương được gọi là **con số duyên nợ** nếu chữ số đầu tiên và chữ số cuối cùng của nó giống nhau. Hãy kiểm tra tính chất này cho từng số đã cho.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "2\n12345\n12341",
        "NO\nYES",
    ),
    "ICPC0117": (
        "Trong dịp Tết, Tí nhận được $N$ lời chúc mừng năm mới từ bạn bè. Hãy đếm xem có bao nhiêu lời chúc **khác nhau** trong danh sách.",
        "Dòng đầu ghi số nguyên dương $N$. $N$ dòng tiếp theo mỗi dòng ghi một lời chúc.",
        "In ra số lượng lời chúc khác nhau.",
        "4\nCHUC MUNG NAM MOI\nHAPPY NEW YEAR\nCHUC MUNG TUOI MOI\nCHUC MUNG NAM MOI",
        "3",
    ),
    "ICPC0118": (
        "Cho ngày sinh $d$ và tháng sinh $m$ của một người, hãy xác định tên **cung hoàng đạo** tương ứng (viết không dấu theo quy ước chuẩn: `Bach Duong`, `Kim Nguu`, `Song Tu`, `Cu Giai`, `Su Tu`, `Xu Nu`, `Thien Binh`, `Thien Yet`, `Nhan Ma`, `Ma Ket`, `Bao Binh`, `Song Ngu`).",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi hai số nguyên $d$ và $m$ trên một dòng.",
        "Với mỗi test, in ra tên cung hoàng đạo tương ứng.",
        "2\n5 5\n30 7",
        "Kim Nguu\nSu Tu",
    ),
    "PY00000": (
        "Viết chương trình in ra màn hình dòng chữ chào mừng `Welcome to python.`.",
        "Không có dữ liệu vào.",
        "In ra đúng một dòng `Welcome to python.`.",
        "",
        "Welcome to python.",
    ),
    "PY0005": (
        "Cho hai số nguyên $N, M$ và dãy $N$ số nguyên không âm $a_1, a_2, \\dots, a_N$. Hãy đếm số nghiệm nguyên $(x_1, x_2, \\dots, x_N)$ thỏa mãn $x_1 + x_2 + \\dots + x_N = M$ và $x_i \\ge a_i$ với mọi $i$. Kết quả lấy phần dư khi chia cho $10^9 + 7$.",
        "Dòng đầu ghi hai số nguyên $N, M$. Dòng tiếp theo ghi $N$ số nguyên $a_1, \\dots, a_N$.",
        "In ra số lượng nghiệm thỏa mãn theo modulo $10^9 + 7$.",
        "3 10\n1 2 3",
        "15",
    ),
    "PY01000": (
        "Viết chương trình nhập vào tên một người và in ra lời chào theo mẫu `Hello <Tên>!`.",
        "Một dòng duy nhất chứa tên $S$.",
        "In ra `Hello <S>!`.",
        "PTIT",
        "Hello PTIT!",
    ),
    "PY01001": (
        "Cho một số nguyên dương $N$. Hãy kiểm tra xem $N$ là số chẵn hay số lẻ.",
        "Một dòng duy nhất ghi số nguyên dương $N$ (không quá 5 chữ số).",
        "In ra `CHAN` nếu $N$ chẵn, ngược lại in ra `LE`.",
        "2",
        "CHAN",
    ),
    "PY01002": (
        "Cho một phép toán cộng dạng `a + b = c` với $a, b, c$ là các số nguyên dương một chữ số. Hãy kiểm tra phép cộng đó có đúng không.",
        "Một dòng duy nhất chứa biểu thức dạng `a + b = c`.",
        "In ra `YES` nếu phép cộng đúng, ngược lại in ra `NO`.",
        "1 + 2 = 3",
        "YES",
    ),
    "PY01003": (
        "Cho số nguyên dương $N$. Thực hiện làm tròn số tuần tự từ hàng đơn vị lên hàng cao nhất: nếu chữ số đang xét $\\ge 5$ thì làm tròn lên (cộng 1 vào hàng liền trước), ngược lại làm tròn xuống, và đặt chữ số đó thành `0`.",
        "Dòng đầu ghi số bộ test $T$. $T$ dòng tiếp theo mỗi dòng ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra kết quả sau khi làm tròn.",
        "3\n15\n14\n445",
        "20\n10\n500",
    ),
    "PY01004": (
        "Cho số nguyên dương $N$. Gọi $K$ là số lượng các số nguyên dương nhỏ hơn $N$ và nguyên tố cùng nhau với $N$ (tức $\\gcd(i, N) = 1$, $1 \\le i < N$). Hãy kiểm tra xem $K$ có phải là số nguyên tố hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` nếu $K$ là số nguyên tố, ngược lại in ra `NO`.",
        "2\n2\n3",
        "NO\nYES",
    ),
    "PY01005": (
        "Một số nguyên dương $N$ được gọi là **số may mắn** nếu tổng số lần xuất hiện của chữ số `4` và chữ số `7` trong $N$ bằng đúng `4` hoặc `7`. Hãy kiểm tra tính chất này.",
        "Một dòng duy nhất ghi số nguyên dương $N$ (không quá 18 chữ số).",
        "In ra `YES` nếu là số may mắn, ngược lại in ra `NO`.",
        "40047",
        "NO",
    ),
    "PY01006": (
        "Một số nguyên dương được gọi là **số may mắn - 2** nếu tất cả các chữ số của nó đều là `4` hoặc `7`. Hãy kiểm tra các số đã cho.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "3\n4477\n4047\n777444",
        "YES\nNO\nYES",
    ),
    "PY01007": (
        "Một người gửi tiết kiệm số tiền ban đầu là $N$ với lãi suất kép $X\\%$/năm. Hỏi sau ít nhất bao nhiêu năm thì tổng số tiền (cả gốc lẫn lãi) đạt ít nhất là $M$?",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi 3 số thực $N, X, M$ trên một dòng.",
        "Với mỗi bộ test, in ra số năm tối thiểu cần gửi.",
        "2\n200.00 6.5 300\n500 4 1000.00",
        "7\n18",
    ),
    "PY01008": (
        "Viết chương trình nhập vào một xâu ký tự $S$ và chuyển tất cả các chữ cái thường trong xâu thành chữ cái in hoa.",
        "Một dòng duy nhất chứa xâu ký tự $S$.",
        "In ra xâu $S$ đã chuyển toàn bộ sang chữ hoa.",
        "nguyen VAN Nam",
        "NGUYEN VAN NAM",
    ),
    "PY01009": (
        "Cho xâu ký tự $S$ chỉ gồm chữ cái in hoa và chữ cái in thường. Nếu số chữ cái in hoa lớn hơn hẳn số chữ cái in thường thì chuyển toàn bộ xâu sang chữ in hoa; ngược lại chuyển toàn bộ xâu sang chữ in thường.",
        "Một dòng duy nhất chứa xâu $S$.",
        "In ra xâu kết quả.",
        "vietHOA",
        "viethoa",
    ),
    "PY01010": (
        "Cho số nguyên dương $N$ có ít nhất 4 chữ số. Hãy kiểm tra xem hai chữ số đầu tiên và hai chữ số cuối cùng của $N$ có tạo thành cùng một số có 2 chữ số hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "3\n12321\n1234512\n10233211111",
        "NO\nYES\nNO",
    ),
    "PY01011": (
        "Cho số nguyên dương $N$. Hãy liệt kê tất cả các số nguyên dương nhỏ hơn $N$ thỏa mãn: là số thuận nghịch, có số chữ số chẵn, và mọi chữ số đều là chữ số chẵn (`0, 2, 4, 6, 8`).",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, liệt kê các số thỏa mãn theo thứ tự tăng dần trên một dòng.",
        "2\n30\n100",
        "22\n22 44 66 88",
    ),
    "PY01012": (
        "Cho hai xâu ký tự $S_1, S_2$ và vị trí nguyên dương $p$ (đánh số từ 1). Hãy chèn xâu $S_2$ vào trước vị trí thứ $p$ trong xâu $S_1$ và in ra xâu kết quả.",
        "Dòng 1 ghi xâu $S_1$, dòng 2 ghi xâu $S_2$, dòng 3 ghi số nguyên dương $p$.",
        "In ra xâu sau khi chèn.",
        "mon thcs2 hoc de\nngon ngu C.\n1",
        "ngon ngu C.mon thcs2 hoc de",
    ),
    "PY01013": (
        "Cho hai số nguyên dương $a$ và $b$. Hãy kiểm tra xem tổng các chữ số của ước chung lớn nhất $\\gcd(a, b)$ có phải là số nguyên tố hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi hai số nguyên dương $a, b$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "3\n28 42\n123 18\n550 55",
        "YES\nYES\nNO",
    ),
    "PY01014": (
        "Cho ba số nguyên dương $a, K, N$. Hãy liệt kê tất cả các số nguyên dương $b$ sao cho $a + b \\le N$ và $(a + b)$ chia hết cho $K$. Nếu không có số nào thì in ra `-1`.",
        "Một dòng duy nhất chứa ba số nguyên dương $a, K, N$.",
        "In ra các số $b$ thỏa mãn theo thứ tự tăng dần, cách nhau một dấu cách, hoặc `-1`.",
        "10 6 40",
        "2 8 14 20 26",
    ),
    "PY01015": (
        "Một số nguyên dương được gọi là **số không giảm** nếu xét từ trái sang phải, các chữ số luôn không giảm (chữ số đứng sau lớn hơn hoặc bằng chữ số đứng trước). Hãy kiểm tra tính chất này.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "2\n12345678\n12345321",
        "YES\nNO",
    ),
    "PY01016": (
        "Cho xâu mã hóa $S$ gồm các cặp ký tự liên tiếp `<chữ_cái><chữ_số>`, trong đó `<chữ_số>` cho biết số lần lặp của `<chữ_cái>` đó. Hãy giải mã và in ra xâu gốc.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một xâu mã hóa $S$.",
        "Với mỗi test, in ra xâu sau khi giải mã.",
        "2\nA8\nA2E1C4G3D1",
        "AAAAAAAA\nAAECCCCGGGD",
    ),
    "PY01017": (
        "Cho một xâu ký tự $S$. Hãy thực hiện nén Run-Length Encoding bằng cách thay mỗi đoạn ký tự giống nhau liên tiếp bằng `<số_lần_lặp><ký_tự>`.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một xâu ký tự $S$.",
        "Với mỗi test, in ra xâu đã mã hóa.",
        "3\nAACDDPQ\n11111147g\n1111111111",
        "2A1C2D1P1Q\n6114171g\n101",
    ),
    "PY01018": (
        "Cho bảng ký tự $P = \\texttt{ABCDEFGHIJKLMNOPQRSTUVWXYZ\\_.}$ gồm 28 ký tự. Với mỗi bộ test gồm số nguyên $K$ và xâu $S$, hãy thay mỗi ký tự $S[i]$ bằng ký tự đứng sau nó $K$ vị trí theo vòng tròn trong $P$, sau đó đảo ngược xâu kết quả. Chương trình kết thúc khi gặp `0`.",
        "Gồm nhiều dòng, mỗi dòng chứa số nguyên $K$ ($1 \\le K \\le 27$) và xâu $S$. Dòng cuối cùng ghi `0`.",
        "Với mỗi test, in ra xâu đã mã hóa trên một dòng.",
        "1 ABCD\n14 ROAD\n0",
        "EDCB\nRDG.",
    ),
    "PY01019": (
        "Cho xâu $S$ và xâu đảo ngược $R$ của $S$. Xâu $S$ được gọi là **thăng bằng** nếu với mọi $1 \\le i < |S|$, $|\\text{ord}(S[i]) - \\text{ord}(S[i-1])| = |\\text{ord}(R[i]) - \\text{ord}(R[i-1])|$. Hãy kiểm tra xâu $S$.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một xâu $S$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "2\nacxz\nbcxz",
        "YES\nNO",
    ),
    "PY01020": (
        "Một số nguyên dương được gọi là **số phát lộc** nếu hai chữ số cuối cùng của nó là `86`. Hãy kiểm tra tính chất này cho từng số đã cho.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "2\n1539786\n12345678",
        "YES\nNO",
    ),
    "PY01021": (
        "Cho xâu ký tự $S$ gồm chữ cái in hoa và chữ số. Hãy sắp xếp tất cả các chữ cái theo thứ tự từ điển tăng dần, sau đó nối vào cuối tổng giá trị của tất cả các chữ số có trong xâu.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một xâu $S$.",
        "Với mỗi test, in ra xâu kết quả.",
        "2\nAC2BEW3\nACCBA10D2EW30",
        "ABCEW5\nAABCCDEW6",
    ),
    "PY01022": (
        "Cho số nguyên $N$ (có thể có dấu `-` ở đầu và tối đa $10^5$ chữ số). Mỗi bước thay $N$ bằng tổng các ký tự chữ số của nó (tính theo `ord(c) - ord('0')`). Hỏi cần thực hiện bao nhiêu bước để $N$ chỉ còn 1 chữ số?",
        "Một dòng duy nhất chứa xâu biểu diễn số $N$.",
        "In ra số bước biến đổi.",
        "991",
        "3",
    ),
    "PY01023": (
        "Cho số nguyên dương $N$. Hãy phân tích $N$ thành thừa số nguyên tố theo định dạng `1 * p1^e1 * p2^e2 * ...`.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra dạng phân tích thừa số nguyên tố của $N$.",
        "3\n28\n100\n1234",
        "1 * 2^2 * 7^1\n1 * 2^2 * 5^2\n1 * 2^1 * 617^1",
    ),
    "PY01024": (
        "Cho số nguyên dương $N$. Kiểm tra xem $N$ có thỏa mãn đồng thời: tổng các chữ số chia hết cho 10 và hiệu giữa hai chữ số liên tiếp bất kỳ luôn bằng đúng 2 hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "3\n1353\n246864\n123435",
        "NO\nYES\nNO",
    ),
    "PY01025": (
        "Cho số nguyên dương $N$. Hãy định dạng số $N$ bằng cách chèn dấu phẩy `,` ngăn cách từng nhóm 3 chữ số tính từ phải sang trái.",
        "Một dòng duy nhất ghi số nguyên dương $N$.",
        "In ra chuỗi số đã chèn dấu phẩy.",
        "153920529",
        "153,920,529",
    ),
    "PY01026": (
        "Cho hai xâu ký tự $S_1$ và $S_2$. Hãy kiểm tra xem có thể sắp đặt lại các ký tự của xâu $S_1$ để thu được xâu $S_2$ (hai xâu là hoán vị của nhau) hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm 2 dòng chứa xâu $S_1$ và xâu $S_2$.",
        "Với mỗi test thứ $i$, in ra `Test i: YES` hoặc `Test i: NO`.",
        "2\ntesting\nintestg\nabc\naabbbcccc",
        "Test 1: YES\nTest 2: NO",
    ),
    "PY01027": (
        "Một số được gọi là **số lộc phát đẹp** nếu nó có thể được ghép từ các khối `6`, `68`, `688`. Cho một số nguyên dương dưới dạng xâu, hãy kiểm tra xem nó có phải số lộc phát đẹp hay không.",
        "Một dòng duy nhất ghi xâu số cần kiểm tra.",
        "In ra `YES` hoặc `NO`.",
        "6668868",
        "YES",
    ),
    "PY01028": (
        "Nhập vào một xâu ký tự gồm nhiều từ cách nhau bởi khoảng trắng. Hãy tách các từ và in mỗi từ trên một dòng.",
        "Một dòng duy nhất chứa xâu ký tự $S$.",
        "Mỗi từ trong xâu được in trên một dòng riêng biệt.",
        "Nhap vao mot xau",
        "Nhap\nvao\nmot\nxau",
    ),
    "PY01029": (
        "Cho số nguyên dương $N$. Gọi $M$ là số đảo ngược của $N$. Hãy kiểm tra xem $N$ và $M$ có nguyên tố cùng nhau ($\\gcd(N, M) = 1$) hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "2\n123\n997",
        "NO\nYES",
    ),
    "PY01030": (
        "Cho hai số nguyên dương $N$ và $K$ ($2 \\le K \\le 6$). Hãy liệt kê tất cả các số có đúng $K$ chữ số nguyên tố cùng nhau với $N$, in theo thứ tự tăng dần, mỗi dòng đúng 10 số cách nhau một dấu cách.",
        "Một dòng duy nhất chứa hai số nguyên dương $N$ và $K$.",
        "Liệt kê các số thỏa mãn, mỗi dòng tối đa 10 số.",
        "12 2",
        "11 13 17 19 23 25 29 31 35 37\n41 43 47 49 53 55 59 61 65 67\n71 73 77 79 83 85 89 91 95 97",
    ),
    "PY01031": (
        "Cho số nguyên không âm $N$ ở hệ cơ số 10 và hệ cơ số $B$ ($2 \\le B \\le 36$). Hãy đổi $N$ sang hệ cơ số $B$ (dùng `0-9` và `A-Z`).",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi hai số nguyên $N$ và $B$.",
        "Với mỗi test, in ra biểu diễn của $N$ ở hệ cơ số $B$.",
        "3\n10 2\n2021 2\n31 16",
        "1010\n11111100101\n1F",
    ),
    "PY01033": (
        "Cho hai số nguyên dương $L < R$. Hãy liệt kê tất cả các bộ ba số $(a, b, c)$ với $L \\le a < b < c \\le R$ sao cho từng cặp đôi một nguyên tố cùng nhau ($\\gcd(a,b)=\\gcd(b,c)=\\gcd(a,c)=1$), in theo định dạng `(a, b, c)`.",
        "Một dòng duy nhất chứa hai số nguyên dương $L$ và $R$.",
        "Mỗi bộ ba thỏa mãn in trên một dòng theo dạng `(a, b, c)`.",
        "15 20",
        "(15, 16, 17)\n(15, 16, 19)\n(15, 17, 19)\n(16, 17, 19)\n(17, 18, 19)\n(17, 19, 20)",
    ),
    "PY01036": (
        "Cho số nguyên dương $N$. Nếu $N$ lẻ hãy tính $S = 1 + \\frac{1}{3} + \\frac{1}{5} + \\dots + \\frac{1}{N}$; nếu $N$ chẵn hãy tính $S = \\frac{1}{2} + \\frac{1}{4} + \\dots + \\frac{1}{N}$. In kết quả lấy chính xác 6 chữ số sau dấu thập phân.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra tổng $S$ với 6 chữ số phần thập phân.",
        "2\n2\n3",
        "0.500000\n1.333333",
    ),
    "PY01038": (
        "Cho số nguyên dương $N$. Lặp tối đa 1000 lần: nếu $N$ chia hết cho 7 thì dừng và in ra $N$; ngược lại thay $N = N + \\text{reverse}(N)$. Nếu sau 1000 bước vẫn chưa tìm được thì in ra `-1`.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra số chia hết cho 7 đầu tiên đạt được hoặc `-1`.",
        "5\n1\n2\n3\n4\n999999",
        "77\n77\n9447438\n77\n999999",
    ),
    "PY01039": (
        "Một số nguyên dương được gọi là **số đẹp** nếu nó chỉ chứa đúng 2 chữ số khác nhau và các chữ số cách nhau 2 vị trí luôn giống nhau ($s[i] = s[i+2]$ với mọi $i$). Hãy kiểm tra tính chất này.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "3\n12121212\n343433\n78789989",
        "YES\nNO\nNO",
    ),
    "PY01041": (
        "Một số nguyên dương có ít nhất 3 chữ số được gọi là **số tăng giảm** nếu tồn tại một vị trí đỉnh $k$ ($0 < k < |s|-1$) sao cho các chữ số tăng ngặt từ vị trí $0$ đến $k$ và giảm ngặt từ vị trí $k$ đến hết.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "3\n12342\n23342\n5678961",
        "YES\nNO\nYES",
    ),
    "PY01042": (
        "Hệ cơ số 3 chỉ sử dụng các chữ số `0`, `1`, `2`. Hãy kiểm tra xem một chuỗi ký tự có biểu diễn một số hợp lệ trong hệ cơ số 3 hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một chuỗi ký tự $S$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "3\n1214AB\n10210221\n22222222",
        "NO\nYES\nYES",
    ),
    "PY01043": (
        "Cho số nguyên dương $N$. Hãy liệt kê tất cả các số nguyên dương nhỏ hơn $N$ là số thuận nghịch có số chữ số chẵn và tất cả các chữ số đều là chữ số chẵn (`0, 2, 4, 6, 8`).",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$ ($N \\le 10^6$).",
        "Với mỗi test, in ra các số thỏa mãn trên một dòng, cách nhau bởi dấu cách.",
        "2\n30\n100",
        "22\n22 44 66 88",
    ),
    "PY01045": (
        "Cho một xâu đối xứng (palindrome) $S$. Hãy tìm số bước tối đa có thể thực hiện để cắt xâu $S$ thành các xâu con (mỗi bước cắt 1 xâu thành 2 xâu không rỗng) — tức độ dài lớn nhất của cây nhị phân cắt xâu, bằng $|S| - 1$.",
        "Một dòng duy nhất chứa xâu $S$.",
        "In ra một số nguyên là kết quả bài toán.",
        "ababa",
        "4",
    ),
    "PY01046": (
        "Giải bài toán **Tháp Hà Nội** kinh điển với $N$ đĩa cần di chuyển từ cột `A` sang cột `C` thông qua cột trung gian `B`. In ra từng bước di chuyển theo định dạng `X -> Y`.",
        "Một dòng duy nhất ghi số nguyên dương $N$ ($1 \\le N \\le 10$).",
        "In ra các bước di chuyển tối ưu, mỗi bước trên một dòng dạng `A -> C`.",
        "3",
        "A -> C\nA -> B\nC -> B\nA -> C\nB -> A\nB -> C\nA -> C",
    ),
    "PY01047": (
        "Cho số nguyên dương $N$ (có ít nhất 4 chữ số). Hãy kiểm tra xem số tạo bởi **4 chữ số cuối cùng** của $N$ có phải là số nguyên tố hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "3\n12234323130097\n3443354654654654461123\n43543543434554659999",
        "YES\nYES\nNO",
    ),
    "PY01051": (
        "Cho số nguyên dương $N$ (có thể lên tới 500 chữ số). Hãy kiểm tra xem **tổng các chữ số** của $N$ có phải là một số thuận nghịch có từ 2 chữ số trở lên hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "2\n12341\n22222222222222222222",
        "YES\nNO",
    ),
    "PY01052": (
        "Cho số nguyên dương $N$ (có thể lên tới 500 chữ số). Hãy kiểm tra xem **tổng các chữ số** của $N$ có phải là số nguyên tố hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "2\n12341\n22222222222222222222",
        "YES\nNO",
    ),
    "PY01053": (
        "Cho số nguyên dương $N$ (có thể rất lớn, tới 500 chữ số). Hãy kiểm tra xem $N$ có chia hết cho 3 hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "2\n12341\n123456789123456789",
        "NO\nYES",
    ),
    "PY01054": (
        "Cho số nguyên dương $N$ (tới 500 chữ số). Hãy tính **tích các chữ số khác 0** của $N$.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra tích các chữ số khác 0 của $N$.",
        "2\n123410\n123456789123456789",
        "24\n131681894400",
    ),
    "PY01055": (
        "Một số nguyên dương được gọi là **số xen kẽ** nếu có số chữ số lẻ, chữ số đầu tiên khác chữ số thứ hai, và tất cả các chữ số ở vị trí chẵn (tính từ 0: vị trí 0, 2, 4, ...) đều bằng nhau.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "2\n2324272921262\n13141516",
        "YES\nNO",
    ),
    "PY01056": (
        "Cho số nguyên dương $N$. Kiểm tra xem $N$ có thỏa mãn: các vị trí chẵn (0, 2, 4, ...) chứa chữ số chẵn, các vị trí lẻ (1, 3, 5, ...) chứa chữ số lẻ, và tổng tất cả các chữ số là một số nguyên tố hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "2\n2345678521\n12121212121212",
        "YES\nNO",
    ),
    "PY01057": (
        "Cho số nguyên dương $N$. Kiểm tra xem mọi vị trí có chỉ số là số nguyên tố (tính từ 0: vị trí 2, 3, 5, 7, ...) đều chứa chữ số nguyên tố (`2, 3, 5, 7`), và mọi vị trí không phải số nguyên tố đều chứa chữ số không nguyên tố hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "2\n14239567\n2314514535353",
        "YES\nNO",
    ),
    "PY01058": (
        "Cho số nguyên dương $N$ (có ít nhất 4 chữ số). Hãy kiểm tra xem 4 chữ số cuối cùng của $N$ có tạo thành một số nguyên tố hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "3\n12234323130097\n3443354654654654461123\n43543543434554659999",
        "YES\nYES\nNO",
    ),
    "PY01059": (
        "Cho số nguyên dương $N$ (đánh chỉ số chữ số từ 0). Hãy tính: tổng các chữ số ở vị trí chẵn (0, 2, 4, ...) và tích các chữ số khác 0 ở vị trí lẻ (1, 3, 5, ...; nếu tất cả chữ số ở vị trí lẻ đều là 0 thì tích bằng 0).",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra tổng và tích cách nhau một dấu cách.",
        "3\n12345678\n20000\n22334455667788",
        "16 384\n2 0\n35 40320",
    ),
    "PY01060": (
        "Cho số nguyên dương $N$ (đánh chỉ số chữ số từ 0). Hãy tính: tích các chữ số khác 0 ở vị trí chẵn (0, 2, 4, ...; nếu toàn 0 thì bằng 0) và tổng các chữ số ở vị trí lẻ (1, 3, 5, ...).",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra tích và tổng cách nhau một dấu cách.",
        "3\n12345678\n20000\n22334455667788",
        "105 20\n2 0\n40320 35",
    ),
    "PY01061": (
        "Cho số nguyên dương $N$ (có ít nhất 4 chữ số). Hãy kiểm tra xem số tạo bởi 3 chữ số đầu tiên và số tạo bởi 3 chữ số cuối cùng của $N$ có đồng thời là số nguyên tố hay không.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra `YES` hoặc `NO`.",
        "3\n12743\n7337\n12345678901234",
        "YES\nYES\nNO",
    ),
    "PY02010": (
        "Cho danh sách $N$ số nguyên không âm có thể rất lớn (tới 100 chữ số, có thể có số 0 vô nghĩa ở đầu). Hãy tìm giá trị nhỏ nhất và giá trị lớn nhất trong dãy. Nếu tất cả các số bằng nhau thì in ra `BANG NHAU`. Dữ liệu kết thúc khi $N = 0$.",
        "Gồm nhiều bộ test, mỗi test bắt đầu bằng số $N$ tiếp theo là $N$ dòng ghi $N$ số nguyên. Kết thúc bằng `0`.",
        "Với mỗi test, in ra `<min> <max>` hoặc `BANG NHAU`.",
        "5\n1\n2\n3\n4\n5\n3\n001\n1\n01\n0",
        "1 5\nBANG NHAU",
    ),
    "PY02011": (
        "Cho dãy $N$ số nguyên $A$. Mỗi bước được tăng hoặc giảm một phần tử đi 1 đơn vị. Hãy chọn một giá trị $x$ có mặt trong dãy $A$ sao cho tổng chi phí $\\sum |A[i] - x|$ là nhỏ nhất. Nếu có nhiều giá trị cùng cho tổng nhỏ nhất, chọn giá trị xuất hiện đầu tiên trong dãy.",
        "Dòng đầu ghi $N$. Dòng tiếp theo ghi $N$ số nguyên của dãy $A$.",
        "In ra hai số: tổng số bước nhỏ nhất và giá trị được chọn.",
        "8\n13 5 8 7 9 15 26 34",
        "59 9",
    ),
    "PY02012": (
        "Cho dãy $N$ số nguyên $A$. Hãy sắp xếp các phần tử **chẵn tăng dần** và các phần tử **lẻ giảm dần**, nhưng giữ nguyên vị trí chẵn/lẻ ban đầu trong dãy.",
        "Dòng đầu ghi $N$. Tiếp theo là $N$ số nguyên của dãy $A$.",
        "In ra dãy sau khi sắp xếp trên một dòng.",
        "10\n1 2 3 4 5 6 7 7 9 6",
        "9 2 7 4 7 6 5 3 1 6",
    ),
    "PY02013": (
        "Với số nguyên dương $N$, ta lặp lại phép biến đổi Collatz: nếu $N$ chẵn thì $N = N/2$, nếu $N$ lẻ thì $N = 3N + 1$ cho đến khi $N = 1$. Hãy đếm tổng số giá trị xuất hiện trong quá trình biến đổi (tính cả $N$ ban đầu và số 1). Dữ liệu kết thúc khi $N = 0$.",
        "Gồm nhiều dòng, mỗi dòng ghi một số nguyên dương $N$. Dòng cuối ghi `0`.",
        "Với mỗi giá trị $N > 0$, in ra số lượng giá trị trong chuỗi biến đổi.",
        "1\n2\n3\n0",
        "1\n2\n8",
    ),
    "PY02014": (
        "Cho dãy $N$ số nguyên dương $A$. Mỗi bước được tăng hoặc giảm một phần tử đi 1 đơn vị. Tìm số bước lớn nhất trong số các phần tử để biến mỗi phần tử thành số nguyên tố gần nó nhất (tức $\\max_i \\min_{p \\in \\mathbb{P}} |A[i] - p|$).",
        "Dòng đầu ghi $N$. Dòng tiếp theo ghi $N$ số nguyên dương của dãy $A$.",
        "In ra kết quả là số bước tối thiểu cần thiết.",
        "8\n13 5 8 7 9 15 26 34",
        "3",
    ),
    "PY02015": (
        "Cho 4 số nguyên không âm $(a_0, a_1, a_2, a_3)$. Mỗi bước biến đổi bộ số thành $(|a_0-a_1|, |a_1-a_2|, |a_2-a_3|, |a_3-a_0|)$. Hỏi sau bao nhiêu bước thì cả 4 số bằng nhau? Dữ liệu kết thúc khi gặp `0 0 0 0`.",
        "Gồm nhiều dòng, mỗi dòng chứa 4 số nguyên. Dòng cuối cùng là `0 0 0 0`.",
        "Với mỗi bộ test, in ra số bước biến đổi.",
        "1 3 5 9\n4 3 2 1\n0 0 0 0",
        "6\n4",
    ),
    "PY02016": (
        "Cho dãy $N$ số nguyên $A$. Hãy tìm phần tử xuất hiện nhiều hơn $N/2$ lần trong dãy (nếu nhiều phần tử cùng đạt tần suất lớn nhất thì chọn phần tử nhỏ nhất). Nếu không tồn tại, in ra `NO`.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi $N$, dòng 2 ghi $N$ số nguyên.",
        "Với mỗi test, in ra giá trị thỏa mãn hoặc `NO`.",
        "2\n9\n3 3 4 2 4 4 2 4 4\n8\n3 3 4 2 4 4 2 4",
        "4\nNO",
    ),
    "PY02017": (
        "Cho dãy số nguyên $A$ gồm $N$ phần tử trong đó có duy nhất một giá trị xuất hiện với **tần suất lẻ**, tất cả các giá trị còn lại đều xuất hiện với tần suất chẵn. Hãy tìm giá trị xuất hiện lẻ lần đó.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi $N$, dòng 2 ghi $N$ số nguyên.",
        "Với mỗi test, in ra giá trị xuất hiện lẻ lần.",
        "2\n7\n1 2 3 2 3 1 3\n5\n1 1 3 3 2",
        "3\n2",
    ),
    "PY02018": (
        "Cho dãy $N$ số nguyên dương $A$. Hãy tìm số nguyên dương nhỏ nhất (từ 1 trở đi) không xuất hiện trong dãy $A$.",
        "Dòng đầu ghi $N$. Dòng tiếp theo ghi $N$ số nguyên dương.",
        "In ra số nguyên dương nhỏ nhất còn thiếu.",
        "3\n1 2 4",
        "3",
    ),
    "PY02019": (
        "Cho dãy $N$ số nguyên dương đôi một khác nhau. Hãy liệt kê tất cả các cặp $(a, b)$ với $a < b$ từ dãy sao cho $\\gcd(a, b) = 1$, sắp xếp theo thứ tự tăng dần của $a$, rồi đến $b$.",
        "Dòng đầu ghi $N$. Dòng tiếp theo ghi $N$ số nguyên dương.",
        "Mỗi cặp số nguyên tố cùng nhau in trên một dòng.",
        "5\n3 7 9 6 13",
        "3 7\n3 13\n6 7\n6 13\n7 9\n7 13\n9 13",
    ),
    "PY02020": (
        "Cho danh sách $N$ điểm số (số thực từ 0 đến 10). Hãy loại bỏ tất cả các giá trị bằng điểm nhỏ nhất và tất cả các giá trị bằng điểm lớn nhất, rồi tính điểm trung bình của các giá trị còn lại (lấy chính xác 2 chữ số sau dấu phẩy).",
        "Dòng đầu ghi $N$. Dòng tiếp theo ghi $N$ số thực.",
        "In ra điểm trung bình làm tròn đến 2 chữ số thập phân.",
        "6\n6.75 8 9.2 7.25 7.75 6.75",
        "7.67",
    ),
    "PY02021": (
        "Cho ba dãy số nguyên không giảm $A, B, C$ có độ dài lần lượt $N_1, N_2, N_3$. Hãy tìm giao (bao gồm bội số) của cả ba dãy số theo thứ tự tăng dần. Nếu không có phần tử chung, in ra `NO`.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi $N_1, N_2, N_3$, tiếp theo là 3 dòng chứa các phần tử của $A, B, C$.",
        "Với mỗi test, in ra các phần tử chung cách nhau bởi dấu cách, hoặc `NO`.",
        "2\n6 5 8\n1 5 10 20 40 80\n6 7 20 80 100\n3 4 15 20 30 70 80 120\n3 5 4\n1 5 5\n3 4 5 5 10\n5 5 10 20",
        "20 80\n5 5",
    ),
    "PY02022": (
        "Cho dãy $N$ số nguyên dương. Hãy liệt kê các **số nguyên tố** xuất hiện trong dãy cùng số lần xuất hiện của chúng, theo thứ tự xuất hiện lần đầu trong dãy.",
        "Dòng đầu ghi $N$. Dòng tiếp theo ghi $N$ số nguyên dương.",
        "Mỗi số nguyên tố in trên một dòng theo dạng `<giá_trị> <tần_suất>`.",
        "10\n2 4 7 5 7 8 9 3 7 2",
        "2 2\n7 3\n5 1\n3 1",
    ),
    "PY02023": (
        "Cho dãy $N$ số nguyên dương. Hãy sắp xếp dãy theo **tổng các chữ số tăng dần**; nếu tổng các chữ số bằng nhau thì sắp theo giá trị số tăng dần.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi $N$, dòng 2 ghi $N$ số nguyên dương.",
        "Với mỗi test, in ra dãy sau khi sắp xếp.",
        "1\n8\n143 43 22 99 7 9 1111 10000000",
        "10000000 22 1111 7 43 143 9 99",
    ),
    "PY02024": (
        "Cho dãy $N$ số nguyên dương. Hãy sắp xếp dãy theo **tích các chữ số tăng dần**; nếu tích các chữ số bằng nhau thì sắp theo giá trị số tăng dần.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi $N$, dòng 2 ghi $N$ số nguyên dương.",
        "Với mỗi test, in ra dãy sau khi sắp xếp.",
        "1\n8\n143 43 22 99 7 9 1111 10000000",
        "10000000 1111 22 7 9 43 143 99",
    ),
    "PY02025": (
        "Cho hai dãy số nguyên $A$ (gồm $N$ phần tử) và $B$ (gồm $M$ phần tử). Gọi tập hợp các giá trị phân biệt của $A$ và $B$ lần lượt là $S_A$ và $S_B$. Hãy liệt kê tăng dần 3 tập hợp: $S_A \\cap S_B$, $S_A \\setminus S_B$, và $S_B \\setminus S_A$.",
        "Dòng 1 ghi $N, M$. Dòng 2 ghi $N$ số của $A$. Dòng 3 ghi $M$ số của $B$.",
        "Gồm 3 dòng lần lượt là giao $S_A \\cap S_B$, hiệu $S_A \\setminus S_B$, và hiệu $S_B \\setminus S_A$ tăng dần.",
        "5 6\n1 2 3 4 5\n3 4 5 6 7 8",
        "3 4 5\n1 2\n6 7 8",
    ),
    "PY02026": (
        "Cho hai dãy số nguyên $A$ ($N$ phần tử) và $B$ ($M$ phần tử). Hãy kiểm tra xem tập hợp các giá trị phân biệt của $A$ có bằng tập hợp các giá trị phân biệt của $B$ hay không.",
        "Dòng 1 ghi $N, M$. Dòng 2 ghi $N$ số của $A$. Dòng 3 ghi $M$ số của $B$.",
        "In ra `YES` nếu hai tập hợp bằng nhau, ngược lại in ra `NO`.",
        "12 18\n1 2 3 4 5 1 2 3 5 4 1 2\n1 1 1 1 1 1 1 1 1 2 3 4 5 5 5 5 5 5",
        "YES",
    ),
    "PY02027": (
        "Cho $N$ dòng xâu ký tự chứa cả chữ cái và chữ số. Hãy trích xuất tất cả các số nguyên không âm xuất hiện trong $N$ dòng đó (loại bỏ số 0 vô nghĩa ở đầu), sắp xếp tăng dần và in mỗi số trên một dòng.",
        "Dòng đầu ghi $N$. $N$ dòng tiếp theo mỗi dòng ghi một xâu ký tự.",
        "In ra tất cả các số tìm được theo thứ tự tăng dần, mỗi số trên một dòng.",
        "3\nA129h\nG07bxjq3\nAaaaaaa4dd",
        "3\n4\n7\n129",
    ),
    "PY02028": (
        "Cho dãy $N$ số nguyên dương $A$. Hãy sắp xếp chỉ các **số nguyên tố** trong dãy theo thứ tự tăng dần, giữ nguyên vị trí của các phần tử không phải số nguyên tố.",
        "Dòng đầu ghi $N$. Dòng tiếp theo ghi $N$ số nguyên dương.",
        "In ra dãy sau khi sắp xếp.",
        "8\n4 6 3 8 7 2 5 9",
        "4 6 2 8 3 5 7 9",
    ),
    "PY02029": (
        "Có $M$ ứng viên được đánh số từ $1$ đến $M$ và $N$ phiếu bầu hợp lệ. Hãy tìm mã của ứng viên có số phiếu bầu **nhiều thứ hai** (nếu nhiều ứng viên cùng đứng thứ hai thì chọn mã nhỏ nhất). Nếu không tồn tại ứng viên đứng thứ hai (tất cả có số phiếu bằng nhau), in ra `NONE`.",
        "Dòng 1 ghi $N$ và $M$. Dòng 2 ghi $N$ số nguyên là mã ứng viên của từng phiếu bầu.",
        "In ra mã ứng viên có số phiếu nhiều thứ hai hoặc `NONE`.",
        "10 4\n2 3 1 2 3 4 1 2 3 2",
        "3",
    ),
    "PY02030": (
        "Cho dãy $N$ số nguyên dương $A$. Tạo dãy $B$ gồm các phần tử phân biệt của $A$ giữ nguyên thứ tự xuất hiện lần đầu. Hãy tìm chỉ số $i$ nhỏ nhất ($0 \\le i < |B| - 1$) sao cho tổng các phần tử $B[0..i]$ và tổng phần còn lại $B[i+1..|B|-1]$ đều là số nguyên tố. Nếu không tồn tại, in ra `NOT FOUND`.",
        "Dòng đầu ghi $N$. Dòng tiếp theo ghi $N$ số nguyên dương.",
        "In ra chỉ số $i$ nhỏ nhất thỏa mãn hoặc `NOT FOUND`.",
        "10\n3 6 7 3 4 7 3 6 4 4",
        "0",
    ),
    "PY02043": (
        "Cho xâu chữ số $S$ và xâu số $N$. Hãy đếm số lần xuất hiện **không giao nhau** của $N$ trong $S$ (tương đương `S.count(N)`).",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm 2 dòng: xâu $S$ và xâu $N$.",
        "Với mỗi test, in ra số lần xuất hiện không giao nhau của $N$ trong $S$.",
        "2\n1212121112211221121\n121\n2222222222322292\n2222",
        "3\n2",
    ),
    "PY02045": (
        "Cho số nguyên dương $N$ (có tới 200 chữ số). Lặp lại quá trình: tách $N$ làm hai nửa (nửa đầu gồm $\\lfloor L/2 \\rfloor$ chữ số, nửa sau gồm phần còn lại), tính tổng hai nửa và in ra tổng đó, cho tới khi $N$ chỉ còn 1 chữ số.",
        "Một dòng duy nhất chứa số nguyên dương $N$.",
        "In ra kết quả sau mỗi bước tách đôi và cộng trên từng dòng.",
        "123456",
        "579\n84\n12\n3",
    ),
    "PY02046": (
        "Cho dãy $N$ số nguyên dương $A$. Tạo dãy $B$ giữ lại các giá trị phân biệt theo thứ tự xuất hiện đầu tiên. Tìm chỉ số $i$ nhỏ nhất sao cho tổng từ $B[0]$ đến $B[i]$ và tổng phần còn lại của $B$ đều là số nguyên tố. Nếu không có, in ra `NOT FOUND`.",
        "Dòng đầu ghi $N$. Dòng tiếp theo ghi $N$ số nguyên dương.",
        "In ra chỉ số $i$ nhỏ nhất hoặc `NOT FOUND`.",
        "10\n3 6 7 3 4 7 3 6 4 4",
        "0",
    ),
    "PY02048": (
        "Cho $N$ số nguyên và số nguyên không âm $K$. Hai phần tử được xếp chung một nhóm nếu chênh lệch giữa chúng không vượt quá $K$ (bắc cầu qua các phần tử trung gian). Hãy tìm số nhóm ít nhất có thể chia.",
        "Dòng 1 ghi $N$ và $K$. Dòng 2 ghi $N$ số nguyên.",
        "In ra số lượng nhóm tối thiểu.",
        "7 1\n2 6 1 7 3 4 9",
        "3",
    ),
    "PY02049": (
        "Cho hai số nguyên dương $N$ và số nguyên tố $p$. Hãy tìm số mũ lớn nhất $x$ sao cho $p^x$ là ước của $N!$ (công thức Legendre).",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi hai số nguyên $N$ và $p$.",
        "Với mỗi test, in ra giá trị $x$ tìm được.",
        "3\n62 7\n76 2\n3 5",
        "9\n73\n0",
    ),
    "PY02050": (
        "Cho dãy chứng khoán gồm $N$ ngày với giá $A[0..N-1]$. Với mỗi ngày $i$, hãy tính độ dài đoạn liên tiếp dài nhất kết thúc tại ngày $i$ mà mọi phần tử trong đoạn đều $\\le A[i]$ (bài toán Stock Span).",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi $N$, dòng 2 ghi $N$ số nguyên.",
        "Với mỗi test, in ra $N$ số là độ dài đoạn liên tiếp tương ứng từng vị trí.",
        "1\n7\n100 80 60 70 60 75 85",
        "1 1 1 2 1 4 6",
    ),
    "PY02051": (
        "Cho ma trận vuông $B$ kích thước $N \\times N$ biết rằng $B[i][j] = A[i] + A[j]$ với mọi $i \\neq j$ và $B[i][i] = 0$. Hãy khôi phục lại dãy số nguyên dương $A$ ban đầu.",
        "Dòng đầu ghi $N$ ($2 \\le N \\le 1000$). $N$ dòng tiếp theo mô tả ma trận $B$.",
        "In ra $N$ số nguyên của dãy $A$ trên một dòng.",
        "4\n0 3 6 7\n3 0 5 6\n6 5 0 9\n7 6 9 0",
        "2 1 4 5",
    ),
    "PY02052": (
        "Cho ma trận vuông cấp $N$ và ngưỡng $K$. Tính tổng các phần tử thuộc nửa trên đường chéo chính ($i < j$) và tổng các phần tử thuộc nửa dưới đường chéo chính ($i > j$). Nếu độ chênh lệch tuyệt đối giữa hai tổng $\\le K$ thì ma trận cân đối (`YES`), ngược lại `NO`, và dòng thứ 2 in ra độ chênh lệch.",
        "Dòng 1 ghi $N$, $N$ dòng tiếp theo ghi ma trận, dòng cuối ghi $K$.",
        "Dòng 1 in `YES` hoặc `NO`; dòng 2 in độ chênh lệch tuyệt đối.",
        "5\n2 8 10 6 7\n6 3 2 6 9\n10 2 6 2 8\n9 9 7 9 8\n9 6 5 6 9\n5",
        "YES\n3",
    ),
    "PY02053": (
        "Cho ma trận vuông cấp $N$ và ngưỡng $K$. Tính tổng các phần tử thuộc nửa trên đường chéo phụ ($i + j < N - 1$) và nửa dưới đường chéo phụ ($i + j > N - 1$). Nếu độ chênh lệch tuyệt đối $\\le K$ in `YES`, ngược lại `NO`, và dòng thứ 2 in độ chênh lệch.",
        "Dòng 1 ghi $N$, $N$ dòng tiếp theo ghi ma trận, dòng cuối ghi $K$.",
        "Dòng 1 in `YES` hoặc `NO`; dòng 2 in độ chênh lệch tuyệt đối.",
        "5\n2 8 10 6 7\n6 3 2 6 9\n10 2 6 2 8\n9 9 7 9 8\n9 6 5 6 9\n5",
        "NO\n13",
    ),
    "PY02095": (
        "Cho hai trạng thái bàn cờ nhị phân $4 \\times 4$ (gồm 4 dòng, mỗi dòng 4 ký tự `0` hoặc `1`). Mỗi bước được hoán đổi hai ô kề cạnh (chung cạnh trên/dưới/trái/phải). Hãy tìm số bước hoán đổi ít nhất để biến trạng thái đầu thành trạng thái đích.",
        "Gồm 8 dòng: 4 dòng đầu là ma trận trạng thái ban đầu, 4 dòng sau là ma trận trạng thái đích.",
        "In ra số bước biến đổi tối thiểu.",
        "1111\n0000\n1110\n0010\n1010\n0101\n1010\n0101",
        "4",
    ),
    "PYKT099": (
        "Cho hai file văn bản `DATA1.in` và `DATA2.in`. Hãy tìm tập từ (không phân biệt hoa thường) chỉ xuất hiện ở `DATA1.in` mà không có ở `DATA2.in`, và tập từ chỉ xuất hiện ở `DATA2.in` mà không có ở `DATA1.in`, mỗi tập sắp xếp tăng dần theo thứ tự từ điển.",
        "Dữ liệu nằm trong hai file văn bản `DATA1.in` và `DATA2.in`.",
        "Dòng 1 in các từ chỉ có trong `DATA1.in`; dòng 2 in các từ chỉ có trong `DATA2.in`.",
        "lap trinh huong doi tuong\nngon ngu lap trinh python",
        "",
    ),
    "PYKT12005": (
        "Có $N$ người dân có thu nhập $a_1, \\dots, a_N$. Cần chọn hai nhóm dân cư không giao nhau có kích thước $C$ và $D$ sao cho tổng **thu nhập trung bình** của hai nhóm là lớn nhất có thể.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi $N, C, D$ và dòng 2 ghi $N$ số nguyên $a_i$.",
        "Với mỗi test, in ra tổng thu nhập trung bình lớn nhất với 6 chữ số sau dấu phẩy.",
        "2\n2 1 1\n1 5\n4 2 1\n1 4 2 3",
        "6.000000\n6.500000",
    ),
    "PYKT12006": (
        "Có $N$ món hàng cần mua. Món thứ $i$ có giá tuần này là $a_i$ và giá tuần sau là $b_i$. Bạn bắt buộc phải mua ít nhất $K$ món hàng trong tuần này (các món còn lại có thể mua tuần này hoặc tuần sau tùy rẻ hơn). Tính tổng số tiền nhỏ nhất cần trả.",
        "Dòng 1 ghi $N$ và $K$. Dòng 2 ghi $N$ giá $a_i$. Dòng 3 ghi $N$ giá $b_i$.",
        "In ra tổng chi phí tối thiểu.",
        "3 1\n5 4 6\n3 1 5",
        "10",
    ),
    "PYKT12011": (
        "Cho xâu nhị phân $S$ độ dài $N$ và khoảng cách $K$. Chọn ngẫu nhiên có thứ tự cặp chỉ số $(i, j)$ ($0 \\le i, j < N$). Tính xác suất (dưới dạng phân số tối giản `p/q`, hoặc `0/1`) để cả $S[i] = 1, S[j] = 1$ và $|i - j| \\le K$.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi $N, K$ và dòng 2 ghi xâu nhị phân $S$.",
        "Với mỗi test, in ra xác suất dưới dạng phân số tối giản.",
        "1\n4 3\n1011",
        "9/16",
    ),
    "PYKT12012": (
        "Cho hai số nguyên $A \\le B$. Chọn ngẫu nhiên một số nguyên $x \\in [A, B]$, sau đó chọn ngẫu nhiên một bit trong biểu diễn nhị phân của $x$ (tính từ bit 1 cao nhất). Tính xác suất chọn được bit `1`, in kết quả với 5 chữ số sau dấu phẩy.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi hai số nguyên $A$ và $B$.",
        "Với mỗi test, in ra xác suất với 5 chữ số phần thập phân.",
        "2\n1 3\n2 5",
        "",
    ),
    "PYKT13008": (
        "Cho hệ phương trình tuyến tính $A \\cdot x = b$ gồm $N$ phương trình và $N$ ẩn. Hãy giải hệ phương trình bằng khử Gauss. Nếu hệ có nghiệm duy nhất, in ra các nghiệm (số thực); ngược lại in ra `-1`.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi $N$, $N$ dòng tiếp theo ghi ma trận $A$, và dòng cuối ghi vector $b$.",
        "Với mỗi test, in ra nghiệm của hệ hoặc `-1`.",
        "1\n2\n1 1\n1 -1\n3 1",
        "",
    ),
    "PYKT13014": (
        "Cho dãy $N$ số nguyên và số nguyên dương $K$. Xét tất cả $\\binom{N}{K}$ tập con kích thước $K$, tính tổng của $(\\max - \\min)$ trên mọi tập con đó, lấy phần dư theo $10^9 + 7$.",
        "Dòng 1 ghi $N$ và $K$. Dòng 2 ghi $N$ số nguyên.",
        "In ra tổng chênh lệch theo modulo $10^9 + 7$.",
        "4 2\n1 2 3 4",
        "10",
    ),
    "PYKT13017": (
        "Cho số nguyên dương $N$. Hãy đếm số bộ ba số nguyên $(a, b, c)$ với $1 \\le a \\le b < N, 1 \\le c < N$ thỏa mãn $a^2 + b^2 \\equiv c^2 \\pmod N$.",
        "Một dòng duy nhất ghi số nguyên dương $N$.",
        "In ra số lượng bộ ba thỏa mãn.",
        "7",
        "",
    ),
    "PYKT13025": (
        "Có $N$ binh sĩ thuộc $K$ đơn vị khác nhau (mỗi người mang mã đơn vị từ $1$ đến $K$). Cần xếp các binh sĩ lên các chuyến xe chở cùng sức chứa tối thiểu $S$ sao cho mỗi đơn vị chỉ đi chung trên cùng 1 chuyến xe và mỗi chuyến chở tối đa 2 đơn vị. Hãy tìm giá trị nhỏ nhất của `(số chuyến xe) * (sức chứa xe)`.",
        "Dòng 1 ghi $N$ và $K$. Dòng 2 ghi $N$ số nguyên là mã đơn vị của từng người.",
        "In ra giá trị tối ưu nhỏ nhất.",
        "6 3\n1 2 3 1 2 3",
        "",
    ),
    "PYKT13026": (
        "Từ một tấm bìa chữ nhật kích thước $a \\times b$, cắt 4 hình vuông cạnh $h$ ở 4 góc để gấp thành hộp không nắp có thể tích $V(h) = h(a-2h)(b-2h)$. Chọn 3 thể tích phân biệt lớn nhất $V_1 > V_2 > V_3$. Tìm số nguyên dương nhỏ nhất $K \\in [L, R]$ sao cho $K \\equiv x \\pmod{V_1}, K \\equiv y \\pmod{V_2}, K \\equiv z \\pmod{V_3}$.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi 7 số nguyên $a, b, x, y, z, L, R$.",
        "Với mỗi test, in ra số nguyên $K$ nhỏ nhất thỏa mãn.",
        "1\n10 10 0 0 0 1 1000",
        "",
    ),
    "PYKT14003": (
        "Cho 12 số nguyên đặt vào 12 đỉnh của một ngôi sao 6 cánh (Hexagram). Hãy đếm số cách gán phân biệt (không tính các phép quay và đối xứng của ngôi sao) sao cho tổng 4 số trên cả 6 cạnh của ngôi sao đều bằng nhau.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi 12 số nguyên trên một dòng.",
        "Với mỗi test, in ra số cách xếp thỏa mãn.",
        "1\n3 17 15 18 11 22 12 23 21 7 9 13",
        "",
    ),
    "PYKT14006": (
        "Cho dãy $N$ số nguyên $a_1, \\dots, a_N$ và mục tiêu $M$. Hãy chèn các phép toán `+`, `-`, `*` vào giữa các số (giữ nguyên thứ tự ưu tiên nhân trước cộng/trừ, số âm đặt trong ngoặc đơn) để thu được biểu thức có giá trị bằng $M$. Liệt kê tất cả biểu thức thỏa mãn theo thứ tự `+`, `-`, `*`; nếu không có in ra `IMPOSSIBLE`.",
        "Dòng 1 ghi $N$ và $M$. Dòng 2 ghi $N$ số nguyên.",
        "In ra các biểu thức thỏa mãn (mỗi biểu thức một dòng) hoặc `IMPOSSIBLE`.",
        "3 6\n1 2 3",
        "1+2+3=6\n1*2*3=6",
    ),
    "PYKT14019": (
        "Đầu bếp cần nướng $N$ món ăn; món thứ $i$ có thời điểm hoàn hảo là $t_i$. Mỗi đơn vị thời gian nguyên dương $x = 1, 2, \\dots$ chỉ có thể lấy ra khỏi lò tối đa 1 món ăn, với độ lệch $|x - t_i|$. Tìm tổng độ lệch nhỏ nhất cho tất cả $N$ món.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test gồm dòng 1 ghi $N$, dòng 2 ghi $N$ số nguyên $t_i$.",
        "Với mỗi test, in ra tổng độ lệch nhỏ nhất.",
        "2\n6\n4 2 4 4 5 2\n7\n7 7 7 7 7 7 7",
        "4\n12",
    ),
    "PYKT14031": (
        "Cho trò chơi trí tuệ với $N$ vị trí nhị phân ban đầu (mỗi vị trí là `0` hoặc `1`), $M$ lượt biến đổi và tham số $K$. Hãy tính trạng thái kết quả theo quy tắc biến đổi bit của trò chơi.",
        "Dòng 1 ghi $N, M, K$. Tiếp theo là $N$ bit trạng thái ban đầu.",
        "In ra kết quả theo yêu cầu đề bài.",
        "3 1 1\n0 1 0",
        "",
    ),
    "PYKT2077": (
        "Một số được gọi là **số đặc biệt** nếu tổng các chữ số của nó là số nguyên tố. Cho số nguyên dương $N$ (có thể rất lớn), hãy đếm số cặp số nguyên dương $(x, y)$ sao cho cả $x$ và $y$ đều là số đặc biệt và $x + 2y = N$.",
        "Một dòng duy nhất ghi số nguyên dương $N$.",
        "In ra số lượng cặp $(x, y)$ thỏa mãn.",
        "10",
        "",
    ),
    "PYKT2079": (
        "Cho số nguyên dương $N$. Hãy đếm tổng số lần xuất hiện của chữ số `6` và chữ số `8` trong tất cả các số nguyên dương chia hết cho 8 không vượt quá $N$.",
        "Dòng đầu ghi số bộ test $T$. Mỗi test ghi một số nguyên dương $N$.",
        "Với mỗi test, in ra tổng số chữ số `6` và `8` thỏa mãn.",
        "2\n16\n88",
        "",
    ),
}


def format_classic_md(desc: str, inp_desc: str, out_desc: str, sample_in: str, sample_out: str) -> str:
    parts = [
        desc.strip(),
        f"### Input\n{inp_desc.strip()}",
        f"### Output\n{out_desc.strip()}",
    ]
    if sample_in or sample_out:
        ex = "### Ví dụ\n"
        if sample_in:
            ex += f"**Input:**\n```text\n{sample_in}\n```\n"
        if sample_out:
            ex += f"**Output:**\n```text\n{sample_out}\n```"
        parts.append(ex.strip())
    return "\n\n".join(parts)


def merge_and_enrich(
    ptit_root: Path,
    cache_dir: Path,
    out_dir: Path,
    skip_network: bool = False,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    local_py_path = cache_dir / "local_python.json"
    local_java_path = cache_dir / "local_java.json"
    if not local_py_path.exists() or not local_java_path.exists():
        cache_dir.mkdir(parents=True, exist_ok=True)
        py_local = local_imp.extract_local_python(ptit_root)
        java_local = local_imp.extract_local_java(ptit_root)
        local_py_path.write_text(json.dumps({"version": "1.0", "problems": py_local}, ensure_ascii=False, indent=2), encoding="utf-8")
        local_java_path.write_text(json.dumps({"version": "1.0", "problems": java_local}, ensure_ascii=False, indent=2), encoding="utf-8")
    else:
        py_local = json.loads(local_py_path.read_text(encoding="utf-8"))["problems"]
        java_local = json.loads(local_java_path.read_text(encoding="utf-8"))["problems"]

    # 1. Fetch public Java OOP solutions for missing Java codes (plus backup alts for all Java codes)
    java_by_code = {p["code"]: p for p in java_local}
    py_by_code = {p["code"]: p for p in py_local}

    java_needed = {c for c in java_by_code if not c.startswith("J_TH")}
    py_needed = {c for c in py_by_code if not c.startswith("PY_")}

    pub_java: dict[str, list[tuple[str, str]]] = {}
    pub_py: dict[str, list[tuple[str, str]]] = {}
    if not skip_network:
        print(f"[fetch_public_ptit] Fetching public Java solutions for up to {len(java_needed)} codes...")
        pub_java = collect_public_solutions(PUBLIC_JAVA_REPOS, java_needed, CODE_EXTRACT_JAVA_RE, ".java", cache_dir, max_per_code=2)
        print(f"[fetch_public_ptit] Fetched public Java solutions for {len(pub_java)} codes.")
        # Fetch public Python solutions for missing or fallback verification (focus on missing + known buggy local codes)
        py_priority_needed = {
            c for c, p in py_by_code.items()
            if (not p.get("reference_solution") or c in ("ICPC0104", "ICPC0105", "PY02052"))
            and not c.startswith("PY_")
        }
        # Also fetch public alts for any Python problem so oracle_testgen has fallback candidates
        print(f"[fetch_public_ptit] Fetching public Python solutions for {len(py_needed)} codes...")
        pub_py = collect_public_solutions(PUBLIC_PYTHON_REPOS, py_needed, CODE_EXTRACT_PY_RE, ".py", cache_dir, max_per_code=1)
        print(f"[fetch_public_ptit] Fetched public Python solutions for {len(pub_py)} codes (priority={len(py_priority_needed)}).")

    # 2. Merge public Java solutions
    java_filled = 0
    for code, prob in java_by_code.items():
        alts = [src for _, src in pub_java.get(code, [])]
        if not prob.get("reference_solution") and alts:
            prob["reference_solution"] = alts[0]
            prob["source"] = "public_codeptit"
            java_filled += 1
            alts = alts[1:]
        if alts:
            prob["_alt_solutions"] = alts
        # Re-detect input_mode now that we have reference_solution
        mode, fname = local_imp.detect_input_mode(prob["statement_md"], prob.get("reference_solution"))
        if code == "HELLOFILE":
            mode, fname = "file", "Hello.txt"
        prob["input_mode"] = mode
        prob["input_filename"] = fname

    # 3. Merge public Python solutions + enrich classic statements
    py_stmt_enriched = 0
    py_sol_filled = 0
    for code, prob in py_by_code.items():
        alts = [src for _, src in pub_py.get(code, [])]
        # Fix known local ICPC0104/PY02052 copy typos by preferring verified public solution if available
        if code in ("ICPC0104", "PY02052") and alts:
            old_local = prob.get("reference_solution")
            prob["reference_solution"] = alts[0]
            alts = ([old_local] if old_local else []) + alts[1:]
        elif not prob.get("reference_solution") and alts:
            prob["reference_solution"] = alts[0]
            prob["source"] = "public_codeptit"
            py_sol_filled += 1
            alts = alts[1:]
        if alts:
            prob["_alt_solutions"] = alts

        # Enrich missing classic statement + sample input
        if not prob["statement_md"].strip() and code in PY_CLASSIC_SPECS:
            desc, inp_d, out_d, s_in, s_out = PY_CLASSIC_SPECS[code]
            prob["statement_md"] = format_classic_md(desc, inp_d, out_d, s_in, s_out)
            py_stmt_enriched += 1
            if not prob["test_cases"] and (s_in or s_out):
                prob["test_cases"] = [
                    {
                        "idx": 1,
                        "input_data": s_in,
                        "expected_output": s_out,
                        "is_sample": True,
                        "is_generated": False,
                        "order_sensitive": True,
                    }
                ]

        # Re-detect input_mode
        mode, fname = local_imp.detect_input_mode(prob["statement_md"], prob.get("reference_solution"))
        prob["input_mode"] = mode
        prob["input_filename"] = fname

    py_merged = [py_by_code[k] for k in sorted(py_by_code.keys())]
    java_merged = [java_by_code[k] for k in sorted(java_by_code.keys())]

    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "merged_python.json").write_text(
        json.dumps({"version": "1.0", "problems": py_merged}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    (out_dir / "merged_java.json").write_text(
        json.dumps({"version": "1.0", "problems": java_merged}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    print(
        f"[fetch_public_ptit] PYTHON merged={len(py_merged)}, "
        f"with_stmt={sum(1 for p in py_merged if p['statement_md'].strip())}, "
        f"with_sol={sum(1 for p in py_merged if p.get('reference_solution'))} (+{py_sol_filled} public), "
        f"stmt_enriched={py_stmt_enriched}, "
        f"with_samples={sum(1 for p in py_merged if p['test_cases'])}"
    )
    print(
        f"[fetch_public_ptit] JAVA   merged={len(java_merged)}, "
        f"with_stmt={sum(1 for p in java_merged if p['statement_md'].strip())}, "
        f"with_sol={sum(1 for p in java_merged if p.get('reference_solution'))} (+{java_filled} public), "
        f"with_samples={sum(1 for p in java_merged if p['test_cases'])}"
    )
    return py_merged, java_merged


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch public CodePTIT repos and merge with local PTIT extraction.")
    parser.add_argument("--ptit-root", type=Path, default=local_imp.DEFAULT_PTIT_ROOT)
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_DIR)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_CACHE_DIR)
    parser.add_argument("--skip-network", action="store_true")
    args = parser.parse_args()
    merge_and_enrich(args.ptit_root, args.cache_dir, args.out_dir, skip_network=args.skip_network)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
