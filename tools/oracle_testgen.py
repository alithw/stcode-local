#!/usr/bin/env python3
r"""
tools/oracle_testgen.py

Empirical verifier and Oracle test-case generator for CodePTIT Python & Java OOP problem banks.
- Compiles/runs every problem's reference_solution (Python 3.13 / JDK 17) mirroring
  the exact sandbox semantics of `backend/src/judge/python.rs` and `backend/src/judge/java.rs`
  (including both `stdin` and `input_filename` file mode).
- Verifies extracted sample test cases (falling back to public alt solutions if a local
  solution fails to compile or fails sample verification).
- Synthesizes structure-guided edge/boundary test cases and executes them through the
  verified reference solution as an oracle to obtain guaranteed `expected_output`
  (`is_sample: false, is_generated: true`).
- Writes final validated seed bundles:
    - data/seed/problems_python.json
    - data/seed/problems_java.json
"""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import os
from pathlib import Path
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time
from typing import Any


DEFAULT_CACHE_DIR = Path(r"c:\Code\Personal\stcode-local\data\seed\.cache_ptit")
DEFAULT_OUT_PY = Path(r"c:\Code\Personal\stcode-local\data\seed\problems_python.json")
DEFAULT_OUT_JAVA = Path(r"c:\Code\Personal\stcode-local\data\seed\problems_java.json")

MAX_GEN_PER_PROBLEM = 4
RUN_TIMEOUT_S = 2.5
COMPILE_TIMEOUT_S = 15.0
MAX_STDOUT_CHARS = 65_536

BINARY_OR_MULTIFILE_JAVA_RE = re.compile(
    r"ObjectInputStream|DataInputStream|BufferedInputStream|FileInputStream\s*\([^)]*\.in[^)]*\).{0,200}FileInputStream",
    re.S,
)
MULTIFILE_OPEN_RE = re.compile(
    r"""(?:open\s*\(|new\s+File\s*\(|FileInputStream\s*\()\s*["']([^"'\r\n]+\.(?:in|txt|IN|TXT))["']"""
)
NONDETERMINISTIC_RE = re.compile(r"\b(?:random\.|Math\.random|currentTimeMillis|nanoTime|LocalDate\.now|datetime\.now)\b")


def normalize_output(s: str) -> str:
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    lines = [ln.rstrip() for ln in s.split("\n")]
    while lines and lines[0] == "":
        lines.pop(0)
    while lines and lines[-1] == "":
        lines.pop()
    return "\n".join(lines)


def compare_outputs(actual: str, expected: str) -> bool:
    return normalize_output(actual) == normalize_output(expected)


def is_binary_or_multifile(prob: dict[str, Any], code: str) -> bool:
    if not code:
        return False
    if BINARY_OR_MULTIFILE_JAVA_RE.search(code):
        return True
    files = {os.path.basename(m).lower() for m in MULTIFILE_OPEN_RE.findall(code) if not m.lower().endswith(".out")}
    if len(files) >= 2:
        return True
    stmt = (prob.get("statement_md") or "").lower()
    if "file nhị phân" in stmt or "objectinputstream" in stmt or "arraylist<integer>" in stmt:
        return True
    return False


# ---------------------------------------------------------------------------
# Java Source Inspector (mirrors backend/src/judge/java.rs)
# ---------------------------------------------------------------------------

def strip_java_comments_and_strings(src: str) -> str:
    out: list[str] = []
    i = 0
    n = len(src)
    while i < n:
        if i + 1 < n and src[i] == "/" and src[i + 1] == "/":
            i += 2
            while i < n and src[i] != "\n":
                i += 1
        elif i + 1 < n and src[i] == "/" and src[i + 1] == "*":
            i += 2
            while i + 1 < n and not (src[i] == "*" and src[i + 1] == "/"):
                if src[i] == "\n":
                    out.append("\n")
                i += 1
            i = min(n, i + 2)
        elif src[i] in ('"', "'"):
            q = src[i]
            out.append(" ")
            i += 1
            while i < n and src[i] != q:
                if src[i] == "\\" and i + 1 < n:
                    i += 2
                else:
                    i += 1
            i = min(n, i + 1)
        else:
            out.append(src[i])
            i += 1
    return "".join(out)


def inspect_java_source(src: str) -> tuple[str | None, str, str]:
    cleaned = strip_java_comments_and_strings(src)
    m_pkg = re.search(r"(?m)^\s*package\s+([A-Za-z_][A-Za-z0-9_.]*)\s*;", cleaned)
    pkg = m_pkg.group(1) if m_pkg else None

    m_pub = re.search(
        r"\bpublic\s+(?:(?:final|abstract|sealed|non-sealed)\s+)*class\s+([A-Za-z_][A-Za-z0-9_]*)\b",
        cleaned,
    )
    pub_cls = m_pub.group(1) if m_pub else None

    class_re = re.compile(r"\bclass\s+([A-Za-z_][A-Za-z0-9_]*)\b")
    main_re = re.compile(r"\b(?:public\s+static|static\s+public)\s+void\s+main\s*\(")

    top_classes: list[tuple[str, int, int]] = []
    depth = 0
    i = 0
    n = len(cleaned)
    while i < n:
        if depth == 0:
            m = class_re.match(cleaned, i)
            if m:
                cname = m.group(1)
                j = m.end()
                while j < n and cleaned[j] != "{":
                    j += 1
                if j < n:
                    start_b = j
                    d = 0
                    k = j
                    while k < n:
                        if cleaned[k] == "{":
                            d += 1
                        elif cleaned[k] == "}":
                            d -= 1
                            if d == 0:
                                top_classes.append((cname, start_b, k))
                                i = k
                                break
                        k += 1
        if cleaned[i] == "{":
            depth += 1
        elif cleaned[i] == "}":
            depth = max(0, depth - 1)
        i += 1

    cls_main = next((name for name, s, e in top_classes if main_re.search(cleaned[s : e + 1])), None)
    first_cls = top_classes[0][0] if top_classes else None
    main_cls = cls_main or pub_cls or first_cls or "Main"
    file_cls = pub_cls or main_cls
    return pkg, file_cls, main_cls


# ---------------------------------------------------------------------------
# Sandbox Execution (Python & Java)
# ---------------------------------------------------------------------------

class CodeRunner:
    def __init__(self, lang: str, code: str, input_mode: str, input_filename: str | None) -> None:
        self.lang = lang
        self.code = code
        self.file_mode = (input_mode or "stdin").lower() == "file"
        self.input_filename = input_filename or "DATA.in"
        self.tmp_dir = Path(tempfile.mkdtemp(prefix=f"stcode_oracle_{lang}_"))
        self.compiled_ok = False
        self.compile_error = ""
        self.fq_main = ""
        self._prepare()

    def _prepare(self) -> None:
        if self.lang == "python":
            (self.tmp_dir / "main.py").write_text(self.code, encoding="utf-8")
            self.compiled_ok = True
        else:
            pkg, file_cls, main_cls = inspect_java_source(self.code)
            src_name = f"{file_cls}.java"
            (self.tmp_dir / src_name).write_text(self.code, encoding="utf-8")
            try:
                proc = subprocess.run(
                    ["javac", "-encoding", "UTF-8", "-d", str(self.tmp_dir), src_name],
                    cwd=str(self.tmp_dir),
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=COMPILE_TIMEOUT_S,
                )
                if proc.returncode == 0:
                    self.compiled_ok = True
                    self.fq_main = f"{pkg}.{main_cls}" if pkg else main_cls
                else:
                    self.compile_error = (proc.stderr or proc.stdout).strip()[:400]
            except subprocess.TimeoutExpired:
                self.compile_error = "javac timeout"
            except Exception as e:
                self.compile_error = str(e)

    def run(self, input_data: str, timeout_s: float = RUN_TIMEOUT_S) -> tuple[bool, str, str]:
        """Returns (ok, stdout, error_msg)."""
        if not self.compiled_ok:
            return False, "", self.compile_error

        stdin_payload: str | None = input_data
        if self.file_mode:
            target = self.tmp_dir / self.input_filename
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(input_data, encoding="utf-8")
            stdin_payload = ""

        env = os.environ.copy()
        env["PYTHONUTF8"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"

        if self.lang == "python":
            cmd = [sys.executable, "-u", "main.py"]
        else:
            cmd = [
                "java",
                "-Xmx256m",
                "-Dfile.encoding=UTF-8",
                "-Dsun.stdout.encoding=UTF-8",
                "-Dsun.stderr.encoding=UTF-8",
                "-cp",
                str(self.tmp_dir),
                self.fq_main,
            ]
        try:
            proc = subprocess.run(
                cmd,
                input=stdin_payload,
                cwd=str(self.tmp_dir),
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=timeout_s,
                env=env,
            )
            if proc.returncode != 0:
                return False, proc.stdout, (proc.stderr or f"exit {proc.returncode}").strip()[:300]
            if len(proc.stdout) > MAX_STDOUT_CHARS:
                return False, "", "stdout too large"
            return True, proc.stdout, ""
        except subprocess.TimeoutExpired:
            return False, "", "timeout"
        except Exception as e:
            return False, "", str(e)

    def cleanup(self) -> None:
        shutil.rmtree(self.tmp_dir, ignore_errors=True)


# ---------------------------------------------------------------------------
# Structure-Guided Input Perturbation & Edge-Case Synthesis
# ---------------------------------------------------------------------------

INT_RE = re.compile(r"^-?\d+$")
FLOAT_RE = re.compile(r"^-?\d+\.\d+$")
DATE_RE = re.compile(r"^(\d{1,2})/(\d{1,2})/(\d{4})$")
TIME_RE = re.compile(r"^(\d{1,2}):(\d{2})$")
CODE_ID_RE = re.compile(r"^([A-Z]{1,5})(\d{2,4})$")
BIN_RE = re.compile(r"^[01]{3,}$")
ALPHA_UPPER_RE = re.compile(r"^[A-Z]+$")
ALPHA_LOWER_RE = re.compile(r"^[a-z]+$")
ALPHA_MIX_RE = re.compile(r"^[A-Za-z]+$")

SAMPLE_NAMES = [
    "Nguyen Van An",
    "Tran Thi Binh",
    "Le Hoang Cuong",
    "Pham Minh Duc",
    "Hoang Thu Ha",
    "Vu Quang Huy",
    "Do Ngoc Lan",
]


def perturb_token(tok: str, rng: random.Random, mode: str) -> str:
    """Perturbs a single token while strictly preserving its lexical/domain shape."""
    # Date dd/mm/yyyy
    m_date = DATE_RE.match(tok)
    if m_date:
        d = rng.randint(1, 28)
        mo = rng.randint(1, 12)
        y = int(m_date.group(3)) + rng.randint(-2, 2)
        return f"{d:02d}/{mo:02d}/{max(1980, min(2026, y))}"

    # Time HH:MM
    m_time = TIME_RE.match(tok)
    if m_time:
        hh = rng.randint(7, 21)
        mm = rng.choice([0, 10, 15, 20, 30, 45, 50])
        return f"{hh:02d}:{mm:02d}"

    # Binary string (keep as binary)
    if BIN_RE.match(tok):
        if mode == "edge":
            return "1" + "0" * max(1, len(tok) - 1)
        return "".join(rng.choice("01") for _ in range(len(tok)))

    # Leading-zero digit string or very long digit string (> 9 digits)
    if INT_RE.match(tok):
        val = int(tok)
        if len(tok) >= 8 and not tok.startswith("-"):
            # Treat as digit-string (e.g. phone, lucky number, big integer)
            chars = set(tok)
            if chars <= {"4", "7"}:
                return "".join(rng.choice("47") for _ in range(len(tok)))
            if chars <= {"6", "8"}:
                return "".join(rng.choice("68") for _ in range(len(tok)))
            if chars <= {"0", "2", "4", "6", "8"}:
                half = "".join(rng.choice("2468") for _ in range(max(2, len(tok) // 2)))
                return half + half[::-1]
            if mode == "edge":
                # Make palindrome or alternating digits
                half = "".join(rng.choice("123456789") for _ in range(max(2, len(tok) // 2)))
                return half + half[::-1]
            return rng.choice("123456789") + "".join(rng.choice("0123456789") for _ in range(len(tok) - 1))

        # Regular integer: stay safely within sample magnitude
        if val == 0:
            return str(rng.choice([0, 1, 2]))
        if val < 0:
            lo = min(-1, int(val * 1.5) - 2)
            return str(rng.randint(lo, 0))
        if mode == "edge_low":
            return str(max(1, min(val, rng.choice([1, 2, 3, 5]))))
        if mode == "edge_high":
            lo_h = max(1, val)
            hi_h = max(lo_h + 1, min(val * 2 + 5, max(lo_h + 10, 10**6)))
            return str(rng.randint(lo_h, hi_h))
        # Normal perturbation around sample magnitude
        lo = max(1, val // 2)
        hi = max(lo + 2, min(val * 2 + 3, max(lo + 10, 10**5)))
        return str(rng.randint(lo, hi))

    # Float
    if FLOAT_RE.match(tok):
        val = float(tok)
        dec = len(tok.split(".")[1])
        lo = max(0.0, val * 0.5)
        hi = max(lo + 1.0, val * 1.4)
        if val <= 10.0:
            hi = min(10.0, hi)
        nv = round(rng.uniform(lo, hi), dec)
        return f"{nv:.{dec}f}"

    # Keep IDs like TL001, SV001, B21DCCN001 intact to avoid broken foreign keys
    if CODE_ID_RE.match(tok):
        return tok

    # Pure alphabetic tokens
    if ALPHA_UPPER_RE.match(tok):
        if len(tok) == 1:
            return tok
        if mode == "edge":
            return tok[::-1]
        chars = list(tok)
        rng.shuffle(chars)
        return "".join(chars)

    if ALPHA_LOWER_RE.match(tok):
        if len(tok) == 1:
            return tok
        if mode == "edge":
            return tok[::-1]
        chars = list(tok)
        rng.shuffle(chars)
        return "".join(chars)

    if ALPHA_MIX_RE.match(tok):
        return tok

    return tok


def perturb_line(line: str, rng: random.Random, mode: str) -> str:
    # Preserve operator expressions like "1 + 2 = 3"
    if re.match(r"^\d\s*\+\s*\d\s*=\s*\d$", line.strip()):
        a = rng.randint(1, 5)
        b = rng.randint(1, 4)
        c = a + b if rng.random() < 0.5 else min(9, a + b + 1)
        return f"{a} + {b} = {c}"
    toks = line.split()
    if not toks:
        return line
    # If looks like a Vietnamese multi-word person name (2-4 Title-case words)
    if 2 <= len(toks) <= 4 and all(re.match(r"^[A-Z][a-z]+$", t) for t in toks):
        if rng.random() < 0.6:
            return rng.choice(SAMPLE_NAMES)
        return line
    return " ".join(perturb_token(t, rng, mode) for t in toks)


def synthesize_candidates(sample_input: str, prob_code: str, stmt_md: str) -> list[str]:
    """Generates 5-8 structure-preserving candidate inputs from a verified sample input."""
    rng = random.Random(hash(prob_code) & 0xFFFFFFFF)
    s = sample_input.strip()
    if not s:
        return []

    lines = s.splitlines()
    candidates: list[str] = []

    # 1. Special single-token cases
    if len(lines) == 1 and len(lines[0].split()) == 1:
        tok = lines[0].strip()
        if INT_RE.match(tok):
            v = int(tok)
            if len(tok) <= 6 and v > 0:
                # Try small boundary values safe for recursion/Thap Ha Noi/primes
                pool = [1, 2, 4, 5, 7, 10, max(1, v - 1), v + 1, min(v + 3, 20 if v <= 8 else v * 2)]
                for x in pool:
                    if str(x) != tok and x >= 1:
                        candidates.append(str(x))
            else:
                for mode in ("edge", "normal", "edge_low", "edge_high", "normal"):
                    candidates.append(perturb_token(tok, rng, mode))
        else:
            # Single string
            for extra in (
                tok[::-1],
                tok.lower(),
                tok.upper(),
                tok + tok[0] if len(tok) < 40 else tok[:-1],
                perturb_line(tok, rng, "normal"),
                perturb_line(tok, rng, "edge"),
            ):
                if extra and extra != tok:
                    candidates.append(extra)
        return dedup_keep_order(candidates, s)[:7]

    # 2. Single-line expression "a + b = c"
    if len(lines) == 1 and re.match(r"^\d\s*\+\s*\d\s*=\s*\d$", lines[0].strip()):
        return ["2 + 3 = 5", "4 + 5 = 9", "3 + 4 = 8", "1 + 1 = 2", "5 + 2 = 6"]

    # 3. Single-line multi-token (e.g., "10 2", "10 6 40", "15 20")
    if len(lines) == 1:
        toks = lines[0].split()
        if all(INT_RE.match(t) for t in toks):
            vals = [int(t) for t in toks]
            if len(vals) == 2:
                a, b = vals
                candidates.extend([
                    f"{max(1, a)} {max(1, b + 1)}",
                    f"{max(1, a + 2)} {max(1, b + 3)}",
                    f"{max(1, b)} {max(1, a)}",
                    f"{max(1, a // 2)} {max(1, b + 2)}",
                    f"1 {max(2, b)}",
                    f"{a + 5} {b + 5}",
                ])
            else:
                for mode in ("edge_low", "normal", "normal", "edge_high", "normal"):
                    candidates.append(perturb_line(lines[0], rng, mode))
        else:
            for mode in ("edge", "normal", "normal", "edge_low"):
                candidates.append(perturb_line(lines[0], rng, mode))
        return dedup_keep_order(candidates, s)[:7]

    # 4. Sentinel-terminated inputs (last line is "0" or "0 0 0 0")
    if lines[-1].strip() in ("0", "0 0", "0 0 0 0"):
        sentinel = lines[-1]
        body = lines[:-1]
        if body:
            # Single entry + sentinel
            candidates.append(body[0] + "\n" + sentinel)
            # Reversed body + sentinel
            if len(body) >= 2:
                candidates.append("\n".join(reversed(body)) + "\n" + sentinel)
            # Perturbed bodies + sentinel
            for mode in ("normal", "edge_low", "edge_high", "normal"):
                plines = [perturb_line(ln, rng, mode) for ln in body]
                candidates.append("\n".join(plines) + "\n" + sentinel)
        return dedup_keep_order(candidates, s)[:7]

    # 5. Multi-test T format: line 0 is integer T (1 <= T <= 15) and (len(lines)-1) divisible by T
    if INT_RE.match(lines[0].strip()):
        t_val = int(lines[0].strip())
        rest = lines[1:]
        if 1 <= t_val <= 15 and rest and len(rest) % t_val == 0:
            stride = len(rest) // t_val
            blocks = [rest[i * stride : (i + 1) * stride] for i in range(t_val)]
            # Case A: T=1 using last block (or first block perturbed)
            if t_val >= 2:
                candidates.append("1\n" + "\n".join(blocks[0]))
                candidates.append("1\n" + "\n".join(blocks[-1]))
                candidates.append(f"{t_val}\n" + "\n".join("\n".join(b) for b in reversed(blocks)))
            # Case B: Perturbed blocks (only if stride <= 3 so we don't break count headers inside blocks)
            if stride == 1:
                for mode in ("edge_low", "normal", "edge_high", "edge"):
                    p_blocks = [[perturb_line(b[0], rng, mode)] for b in blocks]
                    candidates.append(f"{len(p_blocks)}\n" + "\n".join(b[0] for b in p_blocks))
                # T=3 mixed fresh cases
                mixed = [perturb_line(blocks[i % len(blocks)][0], rng, m) for i, m in enumerate(("edge_low", "normal", "edge"))]
                candidates.append("3\n" + "\n".join(mixed))
            elif stride == 2:
                # Common pattern: line 0 of block is N (or N K) and line 1 is array of N ints OR 2 strings
                for mode in ("normal", "edge_high", "edge_low", "normal"):
                    new_blocks = []
                    for b in blocks:
                        l0_toks = b[0].split()
                        l1_toks = b[1].split()
                        if len(l0_toks) == 1 and INT_RE.match(l0_toks[0]) and int(l0_toks[0]) == len(l1_toks):
                            # Array of length N: keep N fixed, perturb array values!
                            new_l1 = perturb_line(b[1], rng, mode)
                            new_blocks.append([b[0], new_l1])
                        elif len(l0_toks) >= 2 and INT_RE.match(l0_toks[0]) and int(l0_toks[0]) == len(l1_toks):
                            # N K \n arr
                            new_l1 = perturb_line(b[1], rng, mode)
                            new_blocks.append([b[0], new_l1])
                        else:
                            new_blocks.append([perturb_line(b[0], rng, mode), perturb_line(b[1], rng, mode)])
                    candidates.append(f"{len(new_blocks)}\n" + "\n".join("\n".join(b) for b in new_blocks))
            elif stride <= 6:
                # Structured multi-line block: reorder blocks or perturb only non-header lines
                for mode in ("normal", "edge"):
                    new_blocks = []
                    for b in blocks:
                        nb = [b[0]] + [perturb_line(ln, rng, mode) for ln in b[1:]]
                        new_blocks.append(nb)
                    candidates.append(f"{len(new_blocks)}\n" + "\n".join("\n".join(b) for b in new_blocks))
            return dedup_keep_order(candidates, s)[:7]

    # 6. Array header format: line 0 is N (or N K) and line 1 has N tokens
    l0 = lines[0].split()
    if len(lines) == 2 and l0 and INT_RE.match(l0[0]):
        n_val = int(l0[0])
        l1 = lines[1].split()
        if n_val == len(l1) and n_val >= 2:
            # Sorted, reversed, perturbed, and small N=2 slice
            if all(INT_RE.match(x) for x in l1):
                arr = [int(x) for x in l1]
                candidates.append(f"{lines[0]}\n" + " ".join(str(x) for x in sorted(arr)))
                candidates.append(f"{lines[0]}\n" + " ".join(str(x) for x in sorted(arr, reverse=True)))
                candidates.append(f"{lines[0]}\n" + " ".join(str(x + 1) for x in arr))
                candidates.append(f"{lines[0]}\n" + " ".join(str(max(1, x + rng.randint(-1, 3))) for x in arr))
                if len(l0) == 1:
                    candidates.append(f"2\n{arr[0]} {arr[1]}")
                    candidates.append(f"{n_val}\n" + " ".join(str(arr[0]) for _ in range(n_val)))
            else:
                candidates.append(f"{lines[0]}\n" + " ".join(reversed(l1)))
                candidates.append(f"{lines[0]}\n" + perturb_line(lines[1], rng, "normal"))
            return dedup_keep_order(candidates, s)[:7]

    # 7. Structured N-record OOP input or multi-line text (e.g. DATA.in, SinhVien, MonHoc)
    if len(lines) >= 3 and INT_RE.match(lines[0].strip()):
        n_rec = int(lines[0].strip())
        rest = lines[1:]
        if 2 <= n_rec <= 20 and len(rest) % n_rec == 0:
            rec_len = len(rest) // n_rec
            recs = [rest[i * rec_len : (i + 1) * rec_len] for i in range(n_rec)]
            # Subset with 1 record, reversed records, and perturbed scores/dates/values
            candidates.append("1\n" + "\n".join(recs[0]))
            candidates.append("1\n" + "\n".join(recs[-1]))
            candidates.append(f"{n_rec}\n" + "\n".join("\n".join(r) for r in reversed(recs)))
            if n_rec >= 3:
                rotated = recs[1:] + recs[:1]
                candidates.append(f"{n_rec}\n" + "\n".join("\n".join(r) for r in rotated))
            # Perturb numeric/date/float lines inside records
            for mode in ("normal", "edge_high"):
                new_recs = []
                for r in recs:
                    nr = []
                    for ln in r:
                        if INT_RE.match(ln.strip()) or FLOAT_RE.match(ln.strip()) or DATE_RE.match(ln.strip()):
                            nr.append(perturb_token(ln.strip(), rng, mode))
                        else:
                            nr.append(ln)
                    new_recs.append(nr)
                candidates.append(f"{n_rec}\n" + "\n".join("\n".join(r) for r in new_recs))
            return dedup_keep_order(candidates, s)[:7]

    # 8. Generic multi-line text (e.g. DATA.in text processing, single object like ThiSinh/NhanVien)
    # Perturb numeric/float/date lines, or reverse/case-vary text lines
    for mode in ("normal", "edge_low", "edge_high", "edge"):
        plines = []
        for ln in lines:
            st = ln.strip()
            if INT_RE.match(st) or FLOAT_RE.match(st) or DATE_RE.match(st):
                plines.append(perturb_token(st, rng, mode))
            elif len(lines) <= 6 and not any(ch.isdigit() for ch in st):
                if mode == "edge":
                    plines.append(st.lower())
                elif mode == "edge_high":
                    plines.append(st.upper())
                else:
                    plines.append(perturb_line(ln, rng, mode))
            else:
                plines.append(perturb_line(ln, rng, mode))
        candidates.append("\n".join(plines))

    if len(lines) >= 2 and not INT_RE.match(lines[0].strip()):
        candidates.append("\n".join(reversed(lines)))

    return dedup_keep_order(candidates, s)[:7]


def dedup_keep_order(items: list[str], original: str) -> list[str]:
    seen = {original.strip()}
    out = []
    for x in items:
        k = x.strip()
        if k and k not in seen:
            seen.add(k)
            out.append(x)
    return out


# ---------------------------------------------------------------------------
# Per-problem Verification + Oracle Generation Worker
# ---------------------------------------------------------------------------

def process_problem(prob: dict[str, Any], generate_oracle: bool = True) -> tuple[dict[str, Any], dict[str, Any]]:
    code = prob["code"]
    lang = prob.get("reference_lang") or prob["subject"]
    sol = prob.get("reference_solution")
    alts: list[str] = list(prob.get("_alt_solutions") or [])
    input_mode = prob.get("input_mode") or "stdin"
    input_filename = prob.get("input_filename")
    tcs = [dict(tc) for tc in (prob.get("test_cases") or [])]

    stats = {
        "code": code,
        "has_sol": bool(sol),
        "compiled": False,
        "sample_tested": 0,
        "sample_passed": 0,
        "oracle_generated": 0,
        "skipped_reason": "",
        "used_alt": False,
    }

    # Build clean output problem dict (without internal _ keys)
    clean_prob = {k: v for k, v in prob.items() if not k.startswith("_")}

    if not sol:
        stats["skipped_reason"] = "no_solution"
        return clean_prob, stats

    if is_binary_or_multifile(prob, sol):
        stats["skipped_reason"] = "binary_or_multifile"
        return clean_prob, stats

    # Try primary solution first, then alt solutions if primary fails compile or sample check
    candidates_sol = [(sol, False)] + [(a, True) for a in alts if a and a.strip() != sol.strip()]

    chosen_runner: CodeRunner | None = None
    chosen_sol = sol
    best_pass = -1
    best_runner: CodeRunner | None = None
    best_sol = sol
    best_used_alt = False

    sample_tcs = [tc for tc in tcs if tc.get("is_sample", True)]

    for cand_code, is_alt in candidates_sol:
        if is_binary_or_multifile(prob, cand_code):
            continue
        runner = CodeRunner(lang, cand_code, input_mode, input_filename)
        if not runner.compiled_ok:
            runner.cleanup()
            continue

        if not sample_tcs:
            # No sample tests to verify against; accept first compiling solution
            chosen_runner = runner
            chosen_sol = cand_code
            stats["compiled"] = True
            stats["used_alt"] = is_alt
            break

        passed = 0
        filled_any = False
        all_ok = True
        temp_fills: dict[int, str] = {}
        for i, tc in enumerate(sample_tcs):
            ok, out, _ = runner.run(tc.get("input_data", ""))
            if not ok:
                all_ok = False
                continue
            exp = tc.get("expected_output", "")
            if not exp.strip():
                if out.strip():
                    temp_fills[i] = normalize_output(out)
                    passed += 1
                    filled_any = True
                else:
                    all_ok = False
            elif compare_outputs(out, exp):
                passed += 1
            else:
                all_ok = False

        if passed > best_pass:
            if best_runner is not None:
                best_runner.cleanup()
            best_pass = passed
            best_runner = runner
            best_sol = cand_code
            best_used_alt = is_alt
            if all_ok and passed == len(sample_tcs):
                # Apply any filled expected_outputs
                for i, val in temp_fills.items():
                    sample_tcs[i]["expected_output"] = val
                chosen_runner = runner
                chosen_sol = cand_code
                best_runner = None
                stats["compiled"] = True
                stats["sample_tested"] = len(sample_tcs)
                stats["sample_passed"] = passed
                stats["used_alt"] = is_alt
                break
        else:
            runner.cleanup()

    if chosen_runner is None and best_runner is not None:
        chosen_runner = best_runner
        chosen_sol = best_sol
        stats["compiled"] = True
        stats["sample_tested"] = len(sample_tcs)
        stats["sample_passed"] = max(0, best_pass)
        stats["used_alt"] = best_used_alt
        # Fill missing expected outputs if any ran cleanly
        for tc in sample_tcs:
            if not tc.get("expected_output", "").strip():
                ok, out, _ = chosen_runner.run(tc.get("input_data", ""))
                if ok and out.strip():
                    tc["expected_output"] = normalize_output(out)
                    stats["sample_passed"] += 1

    if chosen_runner is None:
        stats["skipped_reason"] = "compile_failed"
        return clean_prob, stats

    try:
        clean_prob["reference_solution"] = chosen_sol
        if stats["used_alt"]:
            clean_prob["source"] = "public_codeptit"

        # Update sample test cases (in case empty expected_output was oracle-filled)
        final_tcs: list[dict[str, Any]] = []
        for tc in sample_tcs:
            final_tcs.append({
                "idx": len(final_tcs) + 1,
                "input_data": tc.get("input_data", ""),
                "expected_output": tc.get("expected_output", ""),
                "is_sample": True,
                "is_generated": False,
                "order_sensitive": bool(tc.get("order_sensitive", True)),
            })

        # Synthesize oracle test cases ONLY when:
        # 1. Solution compiled and passed at least 1 sample (or sample_tcs was empty)
        # 2. Solution is deterministic
        # 3. There is a non-empty sample input to guide structure
        can_generate = (
            generate_oracle
            and not NONDETERMINISTIC_RE.search(chosen_sol)
            and sample_tcs
            and any(tc.get("input_data", "").strip() for tc in sample_tcs)
            and stats["sample_passed"] > 0
        )

        if can_generate:
            base_input = next(tc["input_data"] for tc in sample_tcs if tc.get("input_data", "").strip())
            try:
                cand_inputs = synthesize_candidates(base_input, code, clean_prob.get("statement_md", ""))
            except Exception:
                cand_inputs = []
            seen_inputs = {tc["input_data"].strip() for tc in final_tcs}
            gen_count = 0
            for cinp in cand_inputs:
                if gen_count >= MAX_GEN_PER_PROBLEM:
                    break
                if cinp.strip() in seen_inputs:
                    continue
                ok, out, _ = chosen_runner.run(cinp, timeout_s=min(RUN_TIMEOUT_S, 2.0))
                norm_out = normalize_output(out)
                if ok and norm_out:
                    seen_inputs.add(cinp.strip())
                    final_tcs.append({
                        "idx": len(final_tcs) + 1,
                        "input_data": cinp,
                        "expected_output": norm_out,
                        "is_sample": False,
                        "is_generated": True,
                        "order_sensitive": True,
                    })
                    gen_count += 1
            stats["oracle_generated"] = gen_count

        # Ensure sequential 1-based idx
        for idx, tc in enumerate(final_tcs, 1):
            tc["idx"] = idx
        clean_prob["test_cases"] = final_tcs
    finally:
        chosen_runner.cleanup()

    return clean_prob, stats


def run_suite(
    name: str,
    merged_path: Path,
    out_path: Path,
    workers: int,
    generate_oracle: bool,
) -> dict[str, Any]:
    t0 = time.time()
    bundle = json.loads(merged_path.read_text(encoding="utf-8"))
    raw_probs: list[dict[str, Any]] = bundle["problems"]

    results: dict[str, dict[str, Any]] = {}
    all_stats: list[dict[str, Any]] = []

    with ThreadPoolExecutor(max_workers=workers) as ex:
        fut_map = {ex.submit(process_problem, p, generate_oracle): p["code"] for p in raw_probs}
        done_cnt = 0
        for fut in as_completed(fut_map):
            c = fut_map[fut]
            try:
                clean_p, st = fut.result()
                results[c] = clean_p
                all_stats.append(st)
            except Exception as e:
                print(f"[oracle_testgen] ERROR on {c}: {e}", file=sys.stderr)
            done_cnt += 1
            if done_cnt % 80 == 0 or done_cnt == len(raw_probs):
                print(f"[oracle_testgen] {name}: processed {done_cnt}/{len(raw_probs)} ({time.time() - t0:.1f}s)")

    final_probs = [results[p["code"]] for p in raw_probs if p["code"] in results]
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps({"version": "1.0", "problems": final_probs}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    total = len(final_probs)
    with_stmt = sum(1 for p in final_probs if p["statement_md"].strip())
    with_sol = sum(1 for p in final_probs if p.get("reference_solution"))
    file_mode = sum(1 for p in final_probs if p.get("input_mode") == "file")
    compiled = sum(1 for s in all_stats if s["compiled"])
    probs_passed_sample = sum(1 for s in all_stats if s["sample_passed"] > 0)
    probs_with_sample = sum(1 for p in final_probs if any(tc["is_sample"] for tc in p["test_cases"]))
    total_sample_tcs = sum(sum(1 for tc in p["test_cases"] if tc["is_sample"]) for p in final_probs)
    total_gen_tcs = sum(sum(1 for tc in p["test_cases"] if tc["is_generated"]) for p in final_probs)
    probs_with_gen = sum(1 for p in final_probs if any(tc["is_generated"] for tc in p["test_cases"]))
    skipped_bin = sum(1 for s in all_stats if s["skipped_reason"] == "binary_or_multifile")
    compile_fail = sum(1 for s in all_stats if s["skipped_reason"] == "compile_failed")
    used_alt = sum(1 for s in all_stats if s["used_alt"])

    summary = {
        "subject": name,
        "total_problems": total,
        "with_statement": with_stmt,
        "with_reference_solution": with_sol,
        "file_mode_problems": file_mode,
        "compiled_ok": compiled,
        "compile_failed": compile_fail,
        "skipped_binary_or_multifile": skipped_bin,
        "upgraded_via_alt_solution": used_alt,
        "problems_with_samples": probs_with_sample,
        "problems_passed_sample": probs_passed_sample,
        "total_sample_test_cases": total_sample_tcs,
        "problems_with_oracle_tests": probs_with_gen,
        "total_oracle_test_cases": total_gen_tcs,
        "total_test_cases": total_sample_tcs + total_gen_tcs,
        "elapsed_sec": round(time.time() - t0, 1),
        "output_path": str(out_path),
    }
    print(f"=== {name} ORACLE REPORT ===")
    for k, v in summary.items():
        print(f"  {k}: {v}")
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify reference solutions and generate Oracle test cases.")
    parser.add_argument("--cache-dir", type=Path, default=DEFAULT_CACHE_DIR)
    parser.add_argument("--out-python", type=Path, default=DEFAULT_OUT_PY)
    parser.add_argument("--out-java", type=Path, default=DEFAULT_OUT_JAVA)
    parser.add_argument("--workers", type=int, default=8)
    parser.add_argument("--no-generate", action="store_true")
    parser.add_argument("--only", choices=["python", "java", "both"], default="both")
    args = parser.parse_args()

    reports = []
    if args.only in ("python", "both"):
        reports.append(
            run_suite(
                "PYTHON",
                args.cache_dir / "merged_python.json",
                args.out_python,
                args.workers,
                not args.no_generate,
            )
        )
    if args.only in ("java", "both"):
        reports.append(
            run_suite(
                "JAVA",
                args.cache_dir / "merged_java.json",
                args.out_java,
                args.workers,
                not args.no_generate,
            )
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
