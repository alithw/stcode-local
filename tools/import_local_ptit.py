#!/usr/bin/env python3
r"""
tools/import_local_ptit.py

Read-only extractor for local CodePTIT Python and Java OOP files under C:\Code\PTIT.
Strictly avoids reading credentials, tokens, cookies, or scraping authenticated portals.

Outputs standardized intermediate JSON bundles:
  - <out_dir>/local_python.json
  - <out_dir>/local_java.json
"""

from __future__ import annotations

import argparse
import glob
import html
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import sys
import textwrap
import unicodedata
from typing import Any


DEFAULT_PTIT_ROOT = Path(r"C:\Code\PTIT")
DEFAULT_OUT_DIR = Path(r"c:\Code\Personal\stcode-local\data\seed\.cache_ptit")

# Known file extensions used by CodePTIT file-input problems
FILE_EXT_RE = re.compile(r"\b([A-Za-z][A-Za-z0-9_-]{0,30}\.(?:in|txt|dat|IN|TXT))\b")
CODE_FILE_OPEN_RE = re.compile(
    r"""(?:open\s*\(|new\s+File\s*\(|FileInputStream\s*\(|FileReader\s*\(|Paths\.get\s*\()\s*["']([^"'\r\n]+\.(?:in|txt|dat|IN|TXT))["']"""
)


def normalize_text(s: str) -> str:
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    s = s.replace("\u00a0", " ").replace("\u200b", "")
    return s


def normalize_title_key(s: str) -> str:
    s = unicodedata.normalize("NFC", str(s)).strip().upper()
    s = re.sub(r"[–—]", "-", s)
    s = re.sub(r"\s+", " ", s)
    return s


def normalize_memory_mb(raw_mem: Any, default_mb: int = 128) -> int:
    if raw_mem is None:
        return default_mb
    try:
        val = float(raw_mem)
    except (ValueError, TypeError):
        return default_mb
    if val <= 0:
        return default_mb
    # CodePTIT API sometimes stores KB (e.g. 65536 = 64 MB, 131072 = 128 MB, 262144 = 256 MB)
    if val >= 4096:
        val = val / 1024.0
    mb = int(round(val))
    return max(32, min(1024, mb))


def normalize_time_ms(raw_time: Any, default_ms: int = 2000) -> int:
    if raw_time is None:
        return default_ms
    try:
        val = float(raw_time)
    except (ValueError, TypeError):
        return default_ms
    if val <= 0:
        return default_ms
    if val <= 30:
        return int(round(val * 1000))
    return int(round(val))


def infer_difficulty(code: str, topic: str, subtopic: str, subject: str) -> str:
    t = f"{topic} {subtopic}".upper()
    c = code.upper()
    if any(k in t for k in ("NÂNG CAO", "KHÓ", "QUY HOẠCH ĐỘNG", "ĐỒ THỊ", "CÂY", "BÀI TẬP KHÓ")):
        return "hard"
    if any(k in t for k in ("CƠ BẢN", "BIẾN VÀ KIỂU DỮ LIỆU", "NHẬP XUẤT", "HELLO")):
        return "easy"
    if any(k in t for k in ("TRUNG BÌNH", "MẢNG", "DANH SÁCH", "TỪ ĐIỂN", "XÂU", "ĐỐI TƯỢNG", "VÀO RA FILE", "QUAN HỆ")):
        return "medium"
    if subject == "python":
        if c.startswith(("PY00", "PY0100", "PY0101", "PY0102", "PY0103", "PY0104", "PY0105")):
            return "easy"
        if c.startswith(("PYKT12", "PYKT13", "PYKT14", "PYKT20", "PY_TH3", "PY_TH4")):
            return "hard"
        if c.startswith(("PY_GK", "PY_TH2", "PY04", "PYKT")):
            return "medium"
        return "medium"
    else:
        if c in ("CHELLO", "HELLOFILE", "HELLOJAR") or c.startswith(("J0100", "J0101", "J0102")):
            return "easy"
        if c.startswith(("J06", "J08", "J0707", "J0708")):
            return "hard"
        return "medium"


def detect_input_mode(statement_md: str, reference_solution: str | None) -> tuple[str, str | None]:
    # 1. Check reference solution first (authoritative runtime behavior)
    if reference_solution:
        matches = CODE_FILE_OPEN_RE.findall(reference_solution)
        # Filter out output files like .out
        valid = [os.path.basename(m.strip()) for m in matches if not m.lower().endswith(".out")]
        if valid:
            return "file", valid[0]

    # 2. Check statement text for explicit input file mentions
    stmt = statement_md or ""
    if re.search(r"(?:file|tệp|văn bản|nhị phân)\s+[^\n]{0,40}\.(?:in|txt|IN|TXT)", stmt, re.I):
        m = FILE_EXT_RE.search(stmt)
        if m:
            fname = m.group(1)
            if fname.lower() not in ("main.in", "test.in") or "file" in stmt.lower():
                return "file", fname
    # Also check known exact PTIT input filenames in bold/backticks
    m2 = re.search(r"[`*\"']([A-Z][A-Z0-9_]{1,20}\.(?:in|IN|txt|TXT)|Hello\.txt)[`*\"']", stmt)
    if m2:
        return "file", m2.group(1)

    return "stdin", None


class PTITHtmlToMarkdown(HTMLParser):
    """Converts CodePTIT HTML problem statements into clean GitHub-flavored Markdown
    and extracts structured HTML tables (especially Input/Output sample tables)."""

    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []
        self.tables: list[list[list[str]]] = []
        self._in_table = False
        self._cur_table: list[list[str]] = []
        self._cur_row: list[str] = []
        self._in_cell = False
        self._cell_buf: list[str] = []
        self._in_strong = False
        self._in_sup = False
        self._in_sub = False
        self._in_pre = False
        self._skip_depth = 0

    def _emit(self, text: str) -> None:
        if self._skip_depth > 0:
            return
        if self._in_cell:
            self._cell_buf.append(text)
        elif not self._in_table:
            self.parts.append(text)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t in ("script", "style"):
            self._skip_depth += 1
            return
        if self._skip_depth > 0:
            return
        if t == "table":
            self._in_table = True
            self._cur_table = []
        elif t == "tr" and self._in_table:
            self._cur_row = []
        elif t in ("td", "th") and self._in_table:
            self._in_cell = True
            self._cell_buf = []
        elif t == "br":
            self._emit("\n")
        elif t in ("p", "div"):
            if self._in_cell:
                if self._cell_buf and not self._cell_buf[-1].endswith("\n"):
                    self._cell_buf.append("\n")
            else:
                self._emit("\n\n")
        elif t == "li":
            self._emit("\n- ")
        elif t in ("strong", "b") and not self._in_table:
            self._in_strong = True
            self._emit("**")
        elif t == "sup":
            self._in_sup = True
            self._emit("^")
        elif t == "sub":
            self._in_sub = True
            self._emit("_")
        elif t in ("pre", "code") and not self._in_table:
            self._in_pre = True
            self._emit("`" if t == "code" else "\n```\n")

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("script", "style"):
            self._skip_depth = max(0, self._skip_depth - 1)
            return
        if self._skip_depth > 0:
            return
        if t == "table" and self._in_table:
            self._in_table = False
            if self._cur_table:
                self.tables.append(self._cur_table)
                # Render non-IO info tables as markdown tables; IO tables are appended later cleanly
                if not is_io_table(self._cur_table):
                    self.parts.append("\n\n" + render_markdown_table(self._cur_table) + "\n\n")
            self._cur_table = []
        elif t == "tr" and self._in_table:
            if any(c.strip() for c in self._cur_row):
                self._cur_table.append(self._cur_row)
            self._cur_row = []
        elif t in ("td", "th") and self._in_table and self._in_cell:
            self._in_cell = False
            cell_txt = normalize_text("".join(self._cell_buf))
            cell_txt = re.sub(r"\n{3,}", "\n\n", cell_txt).strip("\n")
            # Strip trailing spaces on each line
            cell_txt = "\n".join(line.rstrip() for line in cell_txt.split("\n")).strip()
            self._cur_row.append(cell_txt)
            self._cell_buf = []
        elif t in ("strong", "b") and self._in_strong:
            self._in_strong = False
            self._emit("**")
        elif t == "sup" and self._in_sup:
            self._in_sup = False
        elif t == "sub" and self._in_sub:
            self._in_sub = False
        elif t in ("pre", "code") and self._in_pre:
            self._in_pre = False
            self._emit("`" if t == "code" else "\n```\n")

    def handle_data(self, data: str) -> None:
        if self._skip_depth > 0:
            return
        self._emit(html.unescape(data))


def is_io_table(rows: list[list[str]]) -> bool:
    if not rows or len(rows) < 2:
        return False
    hdr = [c.strip().lower() for c in rows[0]]
    if len(hdr) >= 2:
        has_in = any(
            h.startswith(("input", "dữ liệu vào", "file ", "data.in", "sv.in", "vanban.in", "test"))
            or h.endswith((".in", ".txt"))
            for h in hdr
        )
        has_out = any(h.startswith(("output", "kết quả", "dữ liệu ra")) for h in hdr)
        if has_in and has_out:
            return True
    # 1-column vertical table: Row 0=Input, Row 1=data, Row 2=Output, Row 3=data
    if len(rows) >= 4 and all(len(r) == 1 for r in rows[:4]):
        r0 = rows[0][0].strip().lower()
        r2 = rows[2][0].strip().lower()
        if (r0.startswith(("input", "dữ liệu vào", "file ")) or r0.endswith((".in", ".txt"))) and r2.startswith(
            ("output", "kết quả", "dữ liệu ra")
        ):
            return True
    return False


def render_markdown_table(rows: list[list[str]]) -> str:
    if not rows:
        return ""
    max_cols = max(len(r) for r in rows)
    norm_rows = [r + [""] * (max_cols - len(r)) for r in rows]
    def esc(c: str) -> str:
        return c.replace("|", "\\|").replace("\n", " ").strip()
    lines = [
        "| " + " | ".join(esc(c) for c in norm_rows[0]) + " |",
        "| " + " | ".join("---" for _ in range(max_cols)) + " |",
    ]
    for r in norm_rows[1:]:
        lines.append("| " + " | ".join(esc(c) for c in r) + " |")
    return "\n".join(lines)


def clean_io_block(text: str) -> str:
    text = normalize_text(text)
    lines = [ln.rstrip() for ln in text.split("\n")]
    # CodePTIT HTML tables put every line in its own <p>, producing alternating blank lines.
    # Collapse double-spaced lines when >= 60% of gaps are empty single lines.
    if len(lines) >= 3:
        non_empty = [ln for ln in lines if ln.strip() != ""]
        empty_count = len(lines) - len(non_empty)
        if non_empty and empty_count >= len(non_empty) - 1:
            lines = non_empty
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    return "\n".join(lines)


def extract_io_from_tables(tables: list[list[list[str]]]) -> list[tuple[str, str]]:
    samples: list[tuple[str, str]] = []
    for tbl in tables:
        if not is_io_table(tbl):
            continue
        # Handle 1-column vertical table: Input / <in> / Output / <out>
        if len(tbl) >= 4 and all(len(r) == 1 for r in tbl[:4]):
            r0 = tbl[0][0].strip().lower()
            r2 = tbl[2][0].strip().lower()
            if (r0.startswith(("input", "dữ liệu vào", "file ")) or r0.endswith((".in", ".txt"))) and r2.startswith(
                ("output", "kết quả", "dữ liệu ra")
            ):
                inp = clean_io_block(tbl[1][0])
                out = clean_io_block(tbl[3][0])
                if inp or out:
                    samples.append((inp, out))
                continue
        hdr = [c.strip().lower() for c in tbl[0]]
        in_idx = 0
        out_idx = 1
        for i, h in enumerate(hdr):
            if h.startswith(("output", "kết quả", "dữ liệu ra")):
                out_idx = i
            elif h.startswith(("input", "dữ liệu vào")) or h.endswith((".in", ".txt")):
                in_idx = i
        for row in tbl[1:]:
            if len(row) <= max(in_idx, out_idx):
                continue
            inp = clean_io_block(row[in_idx])
            out = clean_io_block(row[out_idx])
            if out or inp:
                samples.append((inp, out))
    return samples


def html_to_markdown_and_samples(raw_html: str) -> tuple[str, list[tuple[str, str]]]:
    parser = PTITHtmlToMarkdown()
    parser.feed(raw_html or "")
    parser.close()
    samples = extract_io_from_tables(parser.tables)
    md = normalize_text("".join(parser.parts))
    # Clean bold artifacts like **  ** or ****
    md = re.sub(r"\*\*\s*\*\*", "", md)
    md = re.sub(r"[ \t]+\n", "\n", md)
    md = re.sub(r"\n{3,}", "\n\n", md).strip()
    # Append sample blocks cleanly if not already rendered
    if samples:
        sample_md_parts = ["\n\n### Ví dụ"]
        for i, (inp, out) in enumerate(samples, 1):
            label = f" #{i}" if len(samples) > 1 else ""
            sample_md_parts.append(f"**Input{label}:**\n```text\n{inp}\n```\n**Output{label}:**\n```text\n{out}\n```")
        md = md + "\n\n".join(sample_md_parts)
    return md, samples


def strip_dlab_chrome(raw_text: str) -> tuple[str, int, int]:
    """Cleans DLab / CodePTIT copied page text into clean statement body + (time_ms, mem_mb)."""
    txt = normalize_text(raw_text)
    time_ms = 2000
    mem_mb = 128

    # Cut everything before "Đề bài: CODE — TITLE"
    m_hdr = re.search(r"Đề bài:\s*[A-Z0-9_]+\s*[—–-]\s*[^\n]+\n?", txt)
    if m_hdr:
        txt = txt[m_hdr.end():]

    # Parse limit line like "2s · 64.0 MB" or "1s · 146.5 MB"
    m_lim = re.match(r"\s*([0-9.]+)\s*s\s*[·•-]\s*([0-9.]+)\s*MB\s*\n?", txt, re.I)
    if m_lim:
        time_ms = normalize_time_ms(m_lim.group(1))
        mem_mb = normalize_memory_mb(m_lim.group(2))
        txt = txt[m_lim.end():]

    # Strip font zoom controls "A−\n16\nA+"
    txt = re.sub(r"^\s*A[−\-]\s*\n\s*\d+\s*\n\s*A\+\s*\n?", "", txt)

    # Cut footer starting from submission upload UI
    for stop in (
        "Tải lên file mã nguồn",
        "Lịch sử nộp của tôi",
        "Nộp bài\n",
        "\nPython 3\n",
        "\nJava\n",
    ):
        idx = txt.find(stop)
        if idx != -1:
            txt = txt[:idx]

    # Preserve tab-only lines so parse_dlab_table_samples can split Input\tOutput columns!
    txt = re.sub(r" +\n", "\n", txt)
    txt = re.sub(r"\n{3,}", "\n\n", txt).strip()
    return txt, time_ms, mem_mb


def parse_dlab_table_samples(tables: list[str] | None, body_text: str) -> list[tuple[str, str]]:
    """Extracts (input, output) samples from DLab scraped `tables` array or tab-separated text."""
    samples: list[tuple[str, str]] = []

    def try_parse_tab_block(t_norm: str) -> list[tuple[str, str]]:
        found: list[tuple[str, str]] = []
        m = re.search(
            r"(?:Input|File[^\t\n]*|[A-Z0-9_]+\.(?:in|txt))[^\t\n]*\s*\t\s*Output[^\n]*\n+(.*)",
            t_norm,
            re.S | re.I,
        )
        if m:
            rest = m.group(1)
            if "\t" in rest:
                left, right = rest.split("\t", 1)
                inp = clean_io_block(left)
                out = clean_io_block(right)
                if inp or out:
                    found.append((inp, out))
        return found

    if tables:
        for t in tables:
            t_norm = normalize_text(str(t))
            if "Thời gian\tNgôn ngữ" in t_norm or "Chưa có bài nộp" in t_norm:
                continue
            samples.extend(try_parse_tab_block(t_norm))
    if samples:
        return samples

    # Fallback: parse tab-separated Input/Output section inside body_text
    samples.extend(try_parse_tab_block(body_text))
    return samples


def format_dlab_statement_md(body_text: str, samples: list[tuple[str, str]]) -> str:
    # Remove the messy raw tab-separated Input/Output block at the tail if we extracted clean samples
    md = body_text
    if samples:
        m = re.search(r"\n+Ví dụ\s*:?\s*\n+.*$", md, re.S | re.I)
        if m and "\t" in m.group(0):
            md = md[:m.start()].rstrip()
        parts = [md, "\n### Ví dụ"]
        for i, (inp, out) in enumerate(samples, 1):
            label = f" #{i}" if len(samples) > 1 else ""
            parts.append(f"**Input{label}:**\n```text\n{inp}\n```\n**Output{label}:**\n```text\n{out}\n```")
        md = "\n\n".join(parts)
    md = re.sub(r"\n{3,}", "\n\n", md).strip()
    return md


def make_test_cases(samples: list[tuple[str, str]]) -> list[dict[str, Any]]:
    tcs = []
    for idx, (inp, out) in enumerate(samples, 1):
        if not inp and not out:
            continue
        tcs.append({
            "idx": idx,
            "input_data": inp,
            "expected_output": out,
            "is_sample": True,
            "is_generated": False,
            "order_sensitive": True,
        })
    return tcs


# ---------------------------------------------------------------------------
# Local Python custom folders: giua_ky, thuc_hanh_2, thuc_hanh_3, thuc_hanh_4
# ---------------------------------------------------------------------------

GIUA_KY_SPECS: dict[str, dict[str, Any]] = {
    "PY_GK_01": {
        "file": "bai1.py",
        "title": "ĐỔI CƠ SỐ",
        "topic": "THI GIỮA KỲ",
        "subtopic": "SỐ HỌC & HỆ CƠ SỐ",
        "difficulty": "easy",
        "statement_md": (
            "Cho số nguyên không âm $N$ ở hệ cơ số 10 và hệ cơ số $B$ ($2 \\le B \\le 36$). "
            "Hãy chuyển đổi số $N$ sang biểu diễn ở hệ cơ số $B$ (dùng các chữ số `0-9` và chữ cái in hoa `A-Z`).\n\n"
            "### Input\n"
            "- Dòng đầu ghi số bộ test $T$ ($1 \\le T \\le 100$).\n"
            "- Mỗi test gồm một dòng chứa hai số nguyên $N$ và $B$ ($0 \\le N \\le 10^{18}, 2 \\le B \\le 36$).\n\n"
            "### Output\n"
            "Với mỗi bộ test, in ra biểu diễn của $N$ trong hệ cơ số $B$ trên một dòng.\n\n"
            "### Ví dụ\n"
            "**Input:**\n```text\n3\n10 2\n255 16\n0 8\n```\n"
            "**Output:**\n```text\n1010\nFF\n0\n```"
        ),
        "samples": [("3\n10 2\n255 16\n0 8", "1010\nFF\n0")],
    },
    "PY_GK_02": {
        "file": "bai2.py",
        "title": "DÃY SỐ PHÙ HỢP",
        "topic": "THI GIỮA KỲ",
        "subtopic": "MẢNG & SẮP XẾP",
        "difficulty": "easy",
        "statement_md": (
            "Cho hai dãy số nguyên $A$ và $B$ cùng có $N$ phần tử. Dãy $A$ được gọi là phù hợp với dãy $B$ "
            "nếu sau khi sắp xếp lại các phần tử của cả hai dãy, ta có $A[i] \\le B[i]$ với mọi $0 \\le i < N$.\n\n"
            "### Input\n"
            "- Dòng đầu ghi số bộ test $T$.\n"
            "- Mỗi test gồm 3 dòng: dòng 1 ghi $N$, dòng 2 ghi $N$ số nguyên của dãy $A$, dòng 3 ghi $N$ số nguyên của dãy $B$.\n\n"
            "### Output\n"
            "Với mỗi test, in ra `YES` nếu dãy $A$ phù hợp với dãy $B$, ngược lại in ra `NO`.\n\n"
            "### Ví dụ\n"
            "**Input:**\n```text\n2\n4\n7 5 3 2\n5 4 8 7\n8\n7 5 3 2 5 105 45 10\n2 4 0 5 6 9 75 84\n```\n"
            "**Output:**\n```text\nYES\nNO\n```"
        ),
        "samples": [
            ("2\n4\n7 5 3 2\n5 4 8 7\n8\n7 5 3 2 5 105 45 10\n2 4 0 5 6 9 75 84", "YES\nNO")
        ],
    },
    "PY_GK_03": {
        "file": "bai3.py",
        "title": "ĐỈNH THẮT",
        "topic": "THI GIỮA KỲ",
        "subtopic": "ĐỒ THỊ CÓ HƯỚNG",
        "difficulty": "medium",
        "statement_md": (
            "Cho đồ thị có hướng $G = (V, E)$ gồm $N$ đỉnh và $M$ cạnh, cùng hai đỉnh $u, v$. "
            "Một đỉnh $x \\neq u, v$ được gọi là **đỉnh thắt** của cặp $(u, v)$ nếu mọi đường đi từ $u$ đến $v$ đều bắt buộc phải đi qua $x$ "
            "(tức khi xóa đỉnh $x$, không còn đường đi từ $u$ tới $v$). Nếu ban đầu không tồn tại đường đi từ $u$ đến $v$ thì kết quả là 0.\n\n"
            "### Input\n"
            "- Dòng đầu ghi số bộ test $T$.\n"
            "- Mỗi test gồm dòng đầu ghi 4 số nguyên $N, M, u, v$; tiếp theo là $M$ dòng, mỗi dòng ghi một cạnh có hướng $x \\to y$.\n\n"
            "### Output\n"
            "Với mỗi test, in ra số lượng đỉnh thắt của cặp $(u, v)$.\n\n"
            "### Ví dụ\n"
            "**Input:**\n```text\n2\n5 7 1 3\n1 2\n2 4\n2 5\n3 1\n3 2\n4 3\n5 4\n4 5 1 4\n1 2\n1 3\n2 3\n2 4\n3 4\n```\n"
            "**Output:**\n```text\n2\n0\n```"
        ),
        "samples": [
            ("2\n5 7 1 3\n1 2\n2 4\n2 5\n3 1\n3 2\n4 3\n5 4\n4 5 1 4\n1 2\n1 3\n2 3\n2 4\n3 4", "2\n0")
        ],
    },
    "PY_GK_04": {
        "file": "bai4.py",
        "title": "LỊCH CHIẾU PHIM",
        "topic": "THI GIỮA KỲ",
        "subtopic": "ĐỐI TƯỢNG & SẮP XẾP",
        "difficulty": "medium",
        "statement_md": (
            "Cho danh sách $N$ thể loại phim (mã tự động tăng `TL001`, `TL002`, ...) và danh sách $M$ bộ phim (mã tự động tăng `P001`, `P002`, ...). "
            "Mỗi bộ phim gồm: mã thể loại, ngày khởi chiếu (`dd/mm/yyyy`), tên phim và số tập phim.\n\n"
            "Hãy sắp xếp danh sách phim theo thứ tự:\n"
            "1. Ngày khởi chiếu tăng dần (sớm nhất trước)\n"
            "2. Nếu cùng ngày, sắp theo tên phim tăng dần từ điển\n"
            "3. Nếu trùng tên, sắp theo số tập giảm dần.\n\n"
            "### Input\n"
            "- Dòng đầu ghi $N$ và $M$.\n"
            "- $N$ dòng tiếp theo ghi tên các thể loại.\n"
            "- $M$ bộ phim, mỗi bộ phim gồm 4 dòng: mã thể loại, ngày khởi chiếu, tên phim, số tập.\n\n"
            "### Output\n"
            "Ghi danh sách phim đã sắp xếp, mỗi phim trên một dòng gồm: `Mã_phim Thể_loại Ngày_chiếu Tên_phim Số_tập`.\n\n"
            "### Ví dụ\n"
            "**Input:**\n```text\n2 3\nHai huoc\nTinh cam\nTL001\n25/11/2021\nPhim so 1\n10\nTL001\n04/12/2021\nPhim so 2\n15\nTL002\n25/11/2021\nPhim so 3\n5\n```\n"
            "**Output:**\n```text\nP001 Hai huoc 25/11/2021 Phim so 1 10\nP003 Tinh cam 25/11/2021 Phim so 3 5\nP002 Hai huoc 04/12/2021 Phim so 2 15\n```"
        ),
        "samples": [
            (
                "2 3\nHai huoc\nTinh cam\nTL001\n25/11/2021\nPhim so 1\n10\nTL001\n04/12/2021\nPhim so 2\n15\nTL002\n25/11/2021\nPhim so 3\n5",
                "P001 Hai huoc 25/11/2021 Phim so 1 10\nP003 Tinh cam 25/11/2021 Phim so 3 5\nP002 Hai huoc 04/12/2021 Phim so 2 15",
            )
        ],
    },
    "PY_GK_05": {
        "file": "bai5[TLE].py",
        "title": "HÌNH TRÒN NGOẠI TIẾP CHỨA K ĐIỂM",
        "topic": "THI GIỮA KỲ",
        "subtopic": "HÌNH HỌC PHẲNG",
        "difficulty": "hard",
        "statement_md": (
            "Cho $N$ điểm trên mặt phẳng tọa độ $Oxy$. Hãy xác định xem có tồn tại đường tròn ngoại tiếp của 3 điểm không thẳng hàng "
            "sao cho có đúng $K$ điểm nằm thực sự bên trong đường tròn đó (không tính các điểm nằm trên đường tròn) hay không.\n\n"
            "### Input\n"
            "- Dòng đầu ghi số bộ test $T$.\n"
            "- Mỗi test gồm $N$, dòng tiếp theo ghi $K$, và $N$ dòng sau mỗi dòng ghi tọa độ $(x_i, y_i)$.\n\n"
            "### Output\n"
            "Với mỗi bộ test, in ra `YES` nếu tồn tại đường tròn thỏa mãn, ngược lại in ra `NO`.\n\n"
            "### Ví dụ\n"
            "**Input:**\n```text\n2\n4\n1\n0 0\n5 0\n0 5\n1 1\n5\n2\n5 5\n5 -5\n-5 5\n-5 -5\n0 0\n```\n"
            "**Output:**\n```text\nYES\nNO\n```"
        ),
        "samples": [
            ("2\n4\n1\n0 0\n5 0\n0 5\n1 1\n5\n2\n5 5\n5 -5\n-5 5\n-5 -5\n0 0", "YES\nNO")
        ],
    },
}


def parse_docstring_python_file(filepath: Path, code: str, topic: str, default_subtopic: str) -> dict[str, Any]:
    raw = normalize_text(filepath.read_text(encoding="utf-8", errors="replace"))
    doc = ""
    sol = raw
    m = re.match(r"^\s*('''|\"\"\")(.*?)\1\s*(.*)$", raw, re.S)
    if m:
        doc = m.group(2).strip()
        sol = m.group(3).strip()

    # Extract title from first line of docstring
    title = code
    doc_lines = [ln.strip() for ln in doc.splitlines() if ln.strip()]
    if doc_lines:
        first = doc_lines[0]
        m_title = re.match(r"^BÀI\s*\d+\s*[:\-–—]\s*(.+)$", first, re.I)
        if m_title:
            title = m_title.group(1).strip()
        elif not re.match(r"^BÀI\s*\d+$", first, re.I):
            title = first[:80]
        else:
            # Infer title from second line
            second = doc_lines[1] if len(doc_lines) > 1 else first
            title = f"{topic} - {first}: {second[:55].rstrip('.,:')}"

    # Parse Sample Input / Output from docstring if present
    samples: list[tuple[str, str]] = []
    m_vd = re.search(r"Ví dụ\s*:?\s*\n+(.*)$", doc, re.S | re.I)
    if m_vd:
        vd = m_vd.group(1)
        if "\t" in vd:
            samples.extend(parse_dlab_table_samples(None, vd))
        if not samples:
            m_io = re.search(
                r"Input\s*:?\s*\n(.*?)\n\s*Output\s*:?\s*\n(.*)$",
                vd,
                re.S | re.I,
            )
            if m_io:
                inp = clean_io_block(m_io.group(1))
                out = clean_io_block(m_io.group(2))
                if inp or out:
                    samples.append((inp, out))

    statement_md = doc if doc else f"Bài tập thực hành `{code}`."
    input_mode, input_filename = detect_input_mode(statement_md, sol)
    return {
        "code": code,
        "subject": "python",
        "title": title,
        "topic": topic,
        "subtopic": default_subtopic,
        "difficulty": infer_difficulty(code, topic, default_subtopic, "python"),
        "statement_md": statement_md,
        "time_limit_ms": 2000,
        "memory_limit_mb": 128,
        "input_mode": input_mode,
        "input_filename": input_filename,
        "reference_solution": sol if sol else None,
        "reference_lang": "python",
        "source": "local_ptit",
        "test_cases": make_test_cases(samples),
    }


def extract_local_python(ptit_root: Path) -> list[dict[str, Any]]:
    py_dir = ptit_root / "py"
    exec_dir = py_dir / "execution"
    problems: dict[str, dict[str, Any]] = {}

    # 1. Load metadata from int13162_problems.json and scanned_course_problems.json
    meta_by_code: dict[str, dict[str, str]] = {}
    for mf in ("int13162_problems.json", "scanned_course_problems.json", "all_python_problems.json"):
        p = exec_dir / mf
        if not p.exists():
            continue
        try:
            rows = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(rows, list):
            continue
        for row in rows:
            if not isinstance(row, dict):
                continue
            code = str(row.get("code") or (row.get("tds", ["", ""])[1] if "tds" in row else "")).strip()
            if not re.match(r"^(PY|ICPC)[A-Z0-9_]+$", code):
                continue
            title = str(row.get("title") or (row.get("tds", ["", "", ""])[2] if "tds" in row else "")).strip()
            topic = str(row.get("topic") or (row.get("tds", ["", "", "", ""])[3] if "tds" in row else "")).strip()
            subtopic = str(row.get("subtopic") or (row.get("tds", ["", "", "", "", ""])[4] if "tds" in row else "")).strip()
            prev = meta_by_code.get(code, {})
            meta_by_code[code] = {
                "title": title or prev.get("title", code),
                "topic": topic or prev.get("topic", "BÀI TẬP PYTHON"),
                "subtopic": subtopic or prev.get("subtopic", "LẬP TRÌNH PYTHON"),
            }

    # 2. Extract verified statements from ALL local JSON/TXT caches in py/execution
    # ALWAYS key by actual code parsed from "Đề bài: <CODE> — <TITLE>"!
    stmts_by_code: dict[str, dict[str, Any]] = {}

    def consider_statement(code: str, title_found: str, raw_text: str, tables: list[str] | None) -> None:
        if not re.match(r"^(PY|ICPC)[A-Z0-9_]+$", code):
            return
        body, t_ms, m_mb = strip_dlab_chrome(raw_text)
        if len(body) < 35:
            return
        samples = parse_dlab_table_samples(tables, body)
        md = format_dlab_statement_md(body, samples)
        cur = stmts_by_code.get(code)
        # Prefer entry with samples, then longer clean markdown
        score = (len(samples) > 0, len(samples), len(md))
        if cur is None or score > cur["score"]:
            stmts_by_code[code] = {
                "title": title_found,
                "statement_md": md,
                "samples": samples,
                "time_limit_ms": t_ms,
                "memory_limit_mb": m_mb,
                "score": score,
            }

    if exec_dir.exists():
        for jf in sorted(exec_dir.glob("*.json")):
            try:
                data = json.loads(jf.read_text(encoding="utf-8"))
            except Exception:
                continue
            entries: list[tuple[str, Any]] = []
            if isinstance(data, dict):
                entries = list(data.items())
            elif isinstance(data, list):
                entries = [(str(i), x) for i, x in enumerate(data)]
            for _, val in entries:
                raw_txt = ""
                tables = None
                if isinstance(val, str):
                    raw_txt = val
                elif isinstance(val, dict):
                    raw_txt = str(val.get("statement") or val.get("text") or val.get("content") or "")
                    if isinstance(val.get("tables"), list):
                        tables = val["tables"]
                if "Đề bài:" not in raw_txt:
                    continue
                m = re.search(r"Đề bài:\s*([A-Z0-9_]+)\s*[—–-]\s*([^\n]+)", raw_txt)
                if m:
                    consider_statement(m.group(1).strip(), m.group(2).strip(), raw_txt, tables)

        # Also scan batch21_full_statements.txt if any extra codes exist there
        for tf in sorted(exec_dir.glob("*statements*.txt")):
            txt = tf.read_text(encoding="utf-8", errors="replace")
            matches = list(re.finditer(r"Đề bài:\s*([A-Z0-9_]+)\s*[—–-]\s*([^\n]+)", txt))
            for i, m in enumerate(matches):
                start = m.start()
                end = matches[i + 1].start() if i + 1 < len(matches) else len(txt)
                consider_statement(m.group(1).strip(), m.group(2).strip(), txt[start:end], None)

    # 3. Collect all local .py solution files in C:\Code\PTIT\py\
    sols_by_code: dict[str, str] = {}
    if py_dir.exists():
        for pf in sorted(py_dir.glob("*.py")):
            stem = pf.stem.strip()
            if re.match(r"^(PY|ICPC)[A-Z0-9_]+$", stem):
                code_txt = normalize_text(pf.read_text(encoding="utf-8", errors="replace")).strip()
                if code_txt:
                    sols_by_code[stem] = code_txt

    # 4. Assemble CodePTIT Python problems
    all_codes = sorted(set(meta_by_code.keys()) | set(stmts_by_code.keys()) | set(sols_by_code.keys()))
    for code in all_codes:
        meta = meta_by_code.get(code, {})
        st = stmts_by_code.get(code)
        sol = sols_by_code.get(code)
        title = meta.get("title") or (st["title"] if st else code)
        topic = meta.get("topic") or "BÀI TẬP PYTHON"
        subtopic = meta.get("subtopic") or "LẬP TRÌNH PYTHON"
        stmt_md = st["statement_md"] if st else ""
        samples = st["samples"] if st else []
        t_ms = st["time_limit_ms"] if st else 2000
        m_mb = st["memory_limit_mb"] if st else 128
        input_mode, input_filename = detect_input_mode(stmt_md, sol)
        problems[code] = {
            "code": code,
            "subject": "python",
            "title": title,
            "topic": topic,
            "subtopic": subtopic,
            "difficulty": infer_difficulty(code, topic, subtopic, "python"),
            "statement_md": stmt_md,
            "time_limit_ms": t_ms,
            "memory_limit_mb": m_mb,
            "input_mode": input_mode,
            "input_filename": input_filename,
            "reference_solution": sol,
            "reference_lang": "python",
            "source": "local_ptit",
            "test_cases": make_test_cases(samples),
        }

    # 5. Add local custom folders: giua_ky, thuc_hanh_2, thuc_hanh_3, thuc_hanh_4
    gk_dir = py_dir / "giua_ky"
    if gk_dir.exists():
        for code, spec in GIUA_KY_SPECS.items():
            fp = gk_dir / spec["file"]
            sol = normalize_text(fp.read_text(encoding="utf-8", errors="replace")).strip() if fp.exists() else None
            problems[code] = {
                "code": code,
                "subject": "python",
                "title": spec["title"],
                "topic": spec["topic"],
                "subtopic": spec["subtopic"],
                "difficulty": spec["difficulty"],
                "statement_md": spec["statement_md"],
                "time_limit_ms": 2000,
                "memory_limit_mb": 128,
                "input_mode": "stdin",
                "input_filename": None,
                "reference_solution": sol,
                "reference_lang": "python",
                "source": "local_ptit",
                "test_cases": make_test_cases(spec["samples"]),
            }

    for folder_name, prefix, topic_label, subtopic_label in (
        ("thuc_hanh_2", "PY_TH2", "THỰC HÀNH PYTHON 2", "LẬP TRÌNH HƯỚNG ĐỐI TƯỢNG"),
        ("thuc_hanh_3", "PY_TH3", "THỰC HÀNH PYTHON 3", "THUẬT TOÁN NÂNG CAO"),
        ("thuc_hanh_4", "PY_TH4", "THỰC HÀNH PYTHON 4", "THUẬT TOÁN NÂNG CAO"),
    ):
        fdir = py_dir / folder_name
        if not fdir.exists():
            continue
        for pf in sorted(fdir.glob("*.py")):
            m_num = re.search(r"(\d+)", pf.stem)
            num = int(m_num.group(1)) if m_num else 0
            code = f"{prefix}_{num:02d}"
            problems[code] = parse_docstring_python_file(pf, code, topic_label, subtopic_label)

    # Also cross-fill missing statements from thuc_hanh_2/3/4 if a standard PYKT code shares the exact problem
    th_aliases = {
        "PYKT14020": "PY_TH4_06",
        "PYKT2041": "PY_TH4_02",
        "PYKT2047": "PY_TH3_08",
        "PYKT2080": "PY_TH3_01",
    }
    for std_code, th_code in th_aliases.items():
        if std_code in problems and not problems[std_code]["statement_md"] and th_code in problems:
            problems[std_code]["statement_md"] = problems[th_code]["statement_md"]
            if not problems[std_code]["test_cases"]:
                problems[std_code]["test_cases"] = list(problems[th_code]["test_cases"])

    return [problems[k] for k in sorted(problems.keys())]


# ---------------------------------------------------------------------------
# Local Java OOP extraction
# ---------------------------------------------------------------------------

def parse_thuchanh_debai_md(md_path: Path, folder: Path, prefix: str, topic_label: str) -> list[dict[str, Any]]:
    if not md_path.exists():
        return []
    raw = normalize_text(md_path.read_text(encoding="utf-8", errors="replace"))
    sections = list(re.finditer(r"(?m)^##\s+BÀI\s+(\d+)\s*[:\-–—]\s*(.+)$", raw))
    out: list[dict[str, Any]] = []
    for i, m in enumerate(sections):
        num = int(m.group(1))
        title = m.group(2).strip()
        start = m.end()
        end = sections[i + 1].start() if i + 1 < len(sections) else len(raw)
        body = raw[start:end].strip()
        # Strip trailing horizontal rule
        body = re.sub(r"\n+---\s*$", "", body).strip()

        # Extract sample Input / Output code blocks inside section (supports indented markdown fences)
        samples: list[tuple[str, str]] = []
        blocks = re.findall(r"[ \t]*```(?:text|txt)?[ \t]*\n(.*?)\n[ \t]*```", body, re.S)
        # Pair Input/Output blocks
        if len(blocks) >= 2:
            for j in range(0, len(blocks) - 1, 2):
                inp = textwrap.dedent(blocks[j]).strip()
                out_s = textwrap.dedent(blocks[j + 1]).strip()
                samples.append((inp, out_s))

        sol_file = folder / f"bai{num}.java"
        sol = normalize_text(sol_file.read_text(encoding="utf-8", errors="replace")).strip() if sol_file.exists() else None
        code = f"{prefix}_{num:02d}"
        input_mode, input_filename = detect_input_mode(body, sol)
        out.append({
            "code": code,
            "subject": "java",
            "title": title,
            "topic": topic_label,
            "subtopic": "THỰC HÀNH JAVA OOP",
            "difficulty": infer_difficulty(code, topic_label, "THỰC HÀNH JAVA OOP", "java"),
            "statement_md": body,
            "time_limit_ms": 2000,
            "memory_limit_mb": 256,
            "input_mode": input_mode,
            "input_filename": input_filename,
            "reference_solution": sol,
            "reference_lang": "java",
            "source": "local_ptit",
            "test_cases": make_test_cases(samples),
        })
    return out


def extract_local_java(ptit_root: Path) -> list[dict[str, Any]]:
    java_dir = ptit_root / "java"
    oop_dir = ptit_root / "oop"
    problems: dict[str, dict[str, Any]] = {}

    # 1. Load rich HTML details (293 problems) + enriched sample I/O
    details_path = oop_dir / "execution" / "all_problem_details.json"
    enriched_path = oop_dir / "execution" / "enriched_problems.json"
    meta_path = java_dir / "int1332_problems.json"

    details: dict[str, Any] = json.loads(details_path.read_text(encoding="utf-8")) if details_path.exists() else {}
    enriched: dict[str, Any] = json.loads(enriched_path.read_text(encoding="utf-8")) if enriched_path.exists() else {}

    meta_by_code: dict[str, dict[str, str]] = {}
    if meta_path.exists():
        for row in json.loads(meta_path.read_text(encoding="utf-8")):
            if isinstance(row, dict) and row.get("code"):
                c = str(row["code"]).strip()
                meta_by_code[c] = {
                    "title": str(row.get("title", "")).strip(),
                    "topic": str(row.get("topic", "")).strip(),
                    "subtopic": str(row.get("subtopic", "")).strip(),
                }

    # 2. Load candidate statements (fallback text if any code missing from all_problem_details)
    cand_stmts: dict[str, tuple[str, list[tuple[str, str]], int, int]] = {}
    for cf in (java_dir / "int1332_candidate_statements.json", java_dir / "problem_statements.json"):
        if not cf.exists():
            continue
        d = json.loads(cf.read_text(encoding="utf-8"))
        if isinstance(d, dict):
            for k, v in d.items():
                txt = str(v)
                m = re.search(r"Đề bài:\s*([A-Z0-9_]+)\s*[—–-]", txt)
                actual_code = m.group(1).strip() if m else k
                body, t_ms, m_mb = strip_dlab_chrome(txt)
                samples = parse_dlab_table_samples(None, body)
                md = format_dlab_statement_md(body, samples)
                if len(md) > 30:
                    cand_stmts[actual_code] = (md, samples, t_ms, m_mb)

    # 3. Collect local .java reference solutions across java/, oop/, py/java/
    sols_by_code: dict[str, str] = {}
    for folder in (java_dir, oop_dir, ptit_root / "py" / "java"):
        if not folder.exists():
            continue
        for jf in sorted(folder.glob("*.java")):
            m = re.match(r"^(J\d+|CHELLO|HELLOFILE|HELLOJAR)", jf.stem)
            if not m:
                continue
            code = m.group(1)
            src = normalize_text(jf.read_text(encoding="utf-8", errors="replace")).strip()
            if src and (code not in sols_by_code or len(src) > len(sols_by_code[code])):
                sols_by_code[code] = src

    # 4. Assemble standard CodePTIT Java OOP problems
    all_codes = sorted(set(details.keys()) | set(meta_by_code.keys()) | set(sols_by_code.keys()))
    for code in all_codes:
        det = details.get(code)
        enr = enriched.get(code)
        meta = meta_by_code.get(code, {})
        sol = sols_by_code.get(code)

        title = (det.get("name") if det else None) or meta.get("title") or code
        topic = (det.get("group") if det else None) or meta.get("topic") or "NGÔN NGỮ JAVA"
        subtopic = (det.get("sub_group") if det else None) or meta.get("subtopic") or "LẬP TRÌNH JAVA OOP"
        t_ms = normalize_time_ms(det.get("time_limit") if det else 2, default_ms=2000)
        m_mb = normalize_memory_mb(det.get("memory_limit") if det else 256, default_mb=256)

        stmt_md = ""
        samples: list[tuple[str, str]] = []
        if det and det.get("content"):
            stmt_md, html_samples = html_to_markdown_and_samples(det["content"])
            samples = html_samples
        elif code in cand_stmts:
            stmt_md, samples, t_ms, m_mb = cand_stmts[code]

        # Enriched sample fallback if HTML table parser didn't find samples
        if not samples and enr:
            si = clean_io_block(enr.get("sampleInput") or "")
            so = clean_io_block(enr.get("sampleOutput") or "")
            if si or so:
                samples = [(si, so)]

        # Special well-known no-input problems
        if code == "CHELLO" and not samples:
            samples = [("", "Hello PTIT.")]
        elif code == "HELLOFILE" and not samples:
            samples = [("Hello PTIT.\nWelcome to Java OOP.", "Hello PTIT.\nWelcome to Java OOP.")]

        input_mode, input_filename = detect_input_mode(stmt_md, sol)
        if code == "HELLOFILE":
            input_mode, input_filename = "file", "Hello.txt"

        problems[code] = {
            "code": code,
            "subject": "java",
            "title": str(title).strip(),
            "topic": str(topic).strip(),
            "subtopic": str(subtopic).strip(),
            "difficulty": infer_difficulty(code, str(topic), str(subtopic), "java"),
            "statement_md": stmt_md,
            "time_limit_ms": t_ms,
            "memory_limit_mb": m_mb,
            "input_mode": input_mode,
            "input_filename": input_filename,
            "reference_solution": sol,
            "reference_lang": "java",
            "source": "local_ptit",
            "test_cases": make_test_cases(samples),
        }

    # 5. Add local custom Java thuchanh1 & thuchanh2
    for sub, prefix, topic_label in (
        ("thuchanh1", "J_TH1", "THỰC HÀNH JAVA 1"),
        ("thuchanh2", "J_TH2", "THỰC HÀNH JAVA 2"),
    ):
        folder = java_dir / sub
        for prob in parse_thuchanh_debai_md(folder / "debai.md", folder, prefix, topic_label):
            problems[prob["code"]] = prob

    return [problems[k] for k in sorted(problems.keys())]


def main() -> int:
    parser = argparse.ArgumentParser(description="Import local CodePTIT Python and Java problems read-only.")
    parser.add_argument("--ptit-root", type=Path, default=DEFAULT_PTIT_ROOT)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    py_probs = extract_local_python(args.ptit_root)
    java_probs = extract_local_java(args.ptit_root)

    py_out = args.out_dir / "local_python.json"
    java_out = args.out_dir / "local_java.json"
    py_out.write_text(json.dumps({"version": "1.0", "problems": py_probs}, ensure_ascii=False, indent=2), encoding="utf-8")
    java_out.write_text(json.dumps({"version": "1.0", "problems": java_probs}, ensure_ascii=False, indent=2), encoding="utf-8")

    def summarize(name: str, items: list[dict[str, Any]]) -> None:
        with_stmt = sum(1 for p in items if p["statement_md"].strip())
        with_sol = sum(1 for p in items if p["reference_solution"])
        with_tc = sum(1 for p in items if p["test_cases"])
        file_mode = sum(1 for p in items if p["input_mode"] == "file")
        print(
            f"[import_local_ptit] {name}: total={len(items)}, "
            f"with_statement={with_stmt}, with_solution={with_sol}, "
            f"with_samples={with_tc}, file_mode={file_mode}"
        )

    summarize("PYTHON", py_probs)
    summarize("JAVA", java_probs)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
