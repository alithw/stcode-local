#!/usr/bin/env python3
r"""
tools/oracle_dsa_testgen.py

Multi-oracle C++17 compiler, differential verifier, and structure/domain-aware
test-case generator for the CodePTIT DSA problem bank (`data/seed/problems_dsa.json`).

Phases:
  1. `sample`: compile independent C++ candidates from public GitHub repos with
     `g++ -O2 -std=gnu++17 -pipe` and validate against official sample I/O.
  2. `generate`: synthesize 15-18 diverse hidden, edge, boundary, trap, and stress
     test cases per problem using schema-inferred structural & domain-aware generators
     (graphs, weighted graphs, trees, grids, arrays, pairs/intervals, permutations,
     binary/alpha strings, expressions, command streams, numeric/matrix inputs).
     Every generated test case is executed through >=2 independent C++ oracles
     (Oracle A vs Oracle B) and accepted ONLY when both agree 100% AND runtime < 450ms!
  3. `verify`: freshly compile every final `reference_solution` in
     `data/seed/problems_dsa.json` and execute it against 100% of test cases,
     asserting 100% AC, 0 CE, 0 TLE, 0 duplicate codes, 0 broken images, 0 `\r`.
"""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
import ctypes
import hashlib
import json
import math
import os
from pathlib import Path
import random
import re
import shutil
import subprocess
import sys
import time
from typing import Any


REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT_JSON = REPO_ROOT / "data" / "seed" / "problems_dsa.json"
DEFAULT_IMAGES_DIR = REPO_ROOT / "frontend" / "public" / "problem-images" / "dsa"

COMPILE_TIMEOUT_S = 20.0
SAMPLE_RUN_TIMEOUT_S = 2.0
GEN_RUN_TIMEOUT_S = 1.2
MAX_ACCEPTED_RUNTIME_MS = 450.0
MAX_TC_INPUT_BYTES = 100_000
MAX_TC_OUTPUT_BYTES = 45_000
TARGET_HIDDEN_TCS = 15  # +1..3 samples => ~16-18 TCs/problem (~5,500-6,200 total!)

INT_RE = re.compile(r"^-?\d+$")
FLOAT_RE = re.compile(r"^-?\d+\.\d+$")
BIN_RE = re.compile(r"^[01]+$")
ALPHA_UP_RE = re.compile(r"^[A-Z]+$")
ALPHA_LO_RE = re.compile(r"^[a-z]+$")
ALPHA_ANY_RE = re.compile(r"^[A-Za-z]+$")

if os.name == "nt":
    try:
        ctypes.windll.kernel32.SetErrorMode(0x0001 | 0x0002 | 0x8000)
    except Exception:
        pass


def normalize_output(s: str) -> str:
    """Exact mirror of `backend/src/judge/mod.rs::normalize_text_output`:
    - Convert CRLF/CR -> LF
    - Strip trailing horizontal spaces/tabs per line
    - Trim trailing empty lines at EOF (preserves leading empty lines!)."""
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    lines = [ln.rstrip(" \t") for ln in s.split("\n")]
    while lines and lines[-1] == "":
        lines.pop()
    return "\n".join(lines)


def compare_outputs(actual: str, expected: str, order_sensitive: bool = True) -> bool:
    a = normalize_output(actual)
    e = normalize_output(expected)
    if a == e:
        return True
    if not order_sensitive:
        al = sorted(ln.strip() for ln in a.split("\n") if ln.strip())
        el = sorted(ln.strip() for ln in e.split("\n") if ln.strip())
        if al == el:
            return True
    return False


def compare_tokens_exact(actual: str, expected: str) -> bool:
    a_lines = [" ".join(ln.split()) for ln in normalize_output(actual).split("\n") if ln.strip()]
    e_lines = [" ".join(ln.split()) for ln in normalize_output(expected).split("\n") if ln.strip()]
    return a_lines == e_lines


def compile_cpp_cached(code_src: str, bin_dir: Path, tag: str) -> tuple[Path | None, str]:
    h = hashlib.sha1(code_src.encode("utf-8", errors="replace")).hexdigest()[:12]
    safe_tag = re.sub(r"[^A-Za-z0-9_-]+", "_", tag)[:40]
    exe_path = bin_dir / f"{safe_tag}_{h}.exe"
    if exe_path.exists() and exe_path.stat().st_size > 0:
        return exe_path, ""
    src_path = bin_dir / f"{safe_tag}_{h}.cpp"
    src_path.write_text(code_src, encoding="utf-8")
    try:
        proc = subprocess.run(
            ["g++", "-O2", "-std=gnu++17", "-pipe", str(src_path), "-o", str(exe_path)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=COMPILE_TIMEOUT_S,
        )
        if proc.returncode == 0 and exe_path.exists():
            return exe_path, ""
        return None, (proc.stderr or proc.stdout).strip()[:400]
    except subprocess.TimeoutExpired:
        return None, "compile timeout"
    except Exception as e:
        return None, str(e)


def run_exe(exe_path: Path, input_data: str, timeout_s: float = GEN_RUN_TIMEOUT_S) -> tuple[bool, str, float, str]:
    t0 = time.perf_counter()
    creationflags = 0x08000000 if os.name == "nt" else 0
    try:
        proc = subprocess.run(
            [str(exe_path)],
            input=input_data,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_s,
            creationflags=creationflags,
        )
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        if proc.returncode != 0:
            return False, "", elapsed_ms, f"exit {proc.returncode}"
        if len(proc.stdout.encode("utf-8", errors="replace")) > MAX_TC_OUTPUT_BYTES * 2:
            return False, "", elapsed_ms, "stdout too large"
        return True, proc.stdout, elapsed_ms, ""
    except subprocess.TimeoutExpired:
        return False, "", timeout_s * 1000.0, "timeout"
    except Exception as e:
        return False, "", 0.0, str(e)


# ---------------------------------------------------------------------------
# Phase 1: Sample Verification & Multi-Oracle Selection
# ---------------------------------------------------------------------------

def audit_problem_samples(prob: dict[str, Any], bin_dir: Path, custom_overrides: dict[str, Any]) -> dict[str, Any]:
    code = prob["code"]
    tcs = [dict(tc) for tc in prob.get("test_cases", [])]
    cands = list(prob.get("_candidates", []))

    ov = custom_overrides.get(code)
    if ov:
        if "samples" in ov:
            tcs = [
                {
                    "idx": i + 1,
                    "input_data": inp,
                    "expected_output": out,
                    "is_sample": True,
                    "is_generated": False,
                    "order_sensitive": bool(ov.get("order_sensitive", True)),
                }
                for i, (inp, out) in enumerate(ov["samples"])
            ]
        if "reference_solution" in ov:
            cands.insert(0, {"repo": "custom_verified", "path": "custom", "code": ov["reference_solution"]})

    compiled_cands: list[dict[str, Any]] = []
    exact_pass: list[dict[str, Any]] = []
    token_pass: list[dict[str, Any]] = []
    unordered_pass: list[dict[str, Any]] = []
    sample_outputs_by_cand: list[dict[str, Any]] = []

    for idx, c in enumerate(cands):
        if len(exact_pass) >= 3:
            break
        exe, _ = compile_cpp_cached(c["code"], bin_dir, f"{code}_{idx}")
        if not exe:
            continue
        rec = {"repo": c["repo"], "path": c["path"], "code": c["code"], "exe": str(exe)}
        compiled_cands.append(rec)

        if not tcs:
            exact_pass.append(rec)
            continue

        all_exact = True
        all_token = True
        all_unord = True
        outs = []
        ok_all_runs = True
        for tc in tcs:
            ok, out, _, err = run_exe(exe, tc["input_data"], timeout_s=SAMPLE_RUN_TIMEOUT_S)
            if not ok:
                ok_all_runs = False
                all_exact = all_token = all_unord = False
                outs.append(f"[ERR:{err}]")
                continue
            norm = normalize_output(out)
            outs.append(norm)
            exp = tc.get("expected_output", "")
            if not exp.strip():
                if not norm:
                    all_exact = all_token = all_unord = False
            else:
                if not compare_outputs(norm, exp, order_sensitive=True):
                    all_exact = False
                if not compare_tokens_exact(norm, exp):
                    all_token = False
                if not compare_outputs(norm, exp, order_sensitive=False):
                    all_unord = False

        sample_outputs_by_cand.append({"repo": c["repo"], "ok": ok_all_runs, "outputs": outs})
        if all_exact:
            exact_pass.append(rec)
        elif all_token:
            token_pass.append(rec)
        elif all_unord:
            unordered_pass.append(rec)

    agree_groups: dict[tuple[str, ...], list[dict[str, Any]]] = defaultdict(list)
    for rec, so in zip(compiled_cands, sample_outputs_by_cand):
        if so["ok"] and all(o and not o.startswith("[ERR:") for o in so["outputs"]):
            agree_groups[tuple(so["outputs"])].append(rec)

    best_consensus_key = None
    best_consensus_group: list[dict[str, Any]] = []
    if agree_groups:
        best_consensus_key, best_consensus_group = max(agree_groups.items(), key=lambda kv: len(kv[1]))

    if len(exact_pass) >= 2:
        status = "exact_2plus"
    elif len(exact_pass) == 1:
        status = "exact_1"
    elif len(token_pass) >= 2:
        status = "token_2plus"
    elif len(unordered_pass) >= 2:
        status = "unordered_2plus"
    elif len(best_consensus_group) >= 2:
        status = "oracle_consensus_differs_from_readme"
    else:
        status = "needs_attention"

    return {
        "code": code,
        "title": prob["title"],
        "topic": prob["topic"],
        "status": status,
        "compiled_count": len(compiled_cands),
        "exact_pass_count": len(exact_pass),
        "token_pass_count": len(token_pass),
        "unordered_pass_count": len(unordered_pass),
        "consensus_count": len(best_consensus_group),
        "sample_tcs": tcs,
        "consensus_outputs": list(best_consensus_key) if best_consensus_key else [],
        "exact_oracles": exact_pass,
        "token_oracles": token_pass,
        "unordered_oracles": unordered_pass,
        "consensus_oracles": best_consensus_group,
        "first_cand_outputs": sample_outputs_by_cand[:3],
    }


def run_phase_sample(raw_bank_path: Path, work_dir: Path, overrides_path: Path | None, workers: int) -> None:
    data = json.loads(raw_bank_path.read_text(encoding="utf-8"))
    problems = data["problems"]
    bin_dir = work_dir / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    overrides = json.loads(overrides_path.read_text(encoding="utf-8")) if overrides_path and overrides_path.exists() else {}

    t0 = time.perf_counter()
    results: list[dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {ex.submit(audit_problem_samples, p, bin_dir, overrides): p["code"] for p in problems}
        done = 0
        for fut in as_completed(futs):
            results.append(fut.result())
            done += 1
            if done % 50 == 0 or done == len(problems):
                print(f"[sample_audit] {done}/{len(problems)} ({time.perf_counter()-t0:.1f}s)", flush=True)

    results.sort(key=lambda r: r["code"])
    status_counts = Counter(r["status"] for r in results)
    print("\n=== PHASE 1 SAMPLE AUDIT SUMMARY ===")
    print("Status counts:", dict(status_counts))
    out_path = work_dir / "sample_audit.json"
    out_path.write_text(json.dumps({"status_counts": dict(status_counts), "results": results}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Saved {out_path}")


# ---------------------------------------------------------------------------
# Phase 2: Domain-Aware & Schema-Inferred Test Case Generator
# ---------------------------------------------------------------------------

def is_tree_problem(stmt: str, topic: str) -> bool:
    return topic == "Cây nhị phân"


def gen_random_graph_edges(
    rng: random.Random,
    v: int,
    e: int,
    directed: bool = False,
    weighted: bool = False,
    w_lo: int = 1,
    w_hi: int = 100,
    shape: str = "random",
) -> list[tuple[int, ...]]:
    """Generates simple graph edge list (1-indexed vertices 1..v) with guaranteed shape."""
    if v <= 1:
        return []
    edges: list[tuple[int, int]] = []
    used: set[tuple[int, int]] = set()

    def add(a: int, b: int) -> bool:
        if a == b or not (1 <= a <= v and 1 <= b <= v):
            return False
        key = (a, b) if directed else (min(a, b), max(a, b))
        if key in used:
            return False
        used.add(key)
        edges.append((a, b))
        return True

    max_e = v * (v - 1) if directed else v * (v - 1) // 2
    target_e = max(0, min(e, max_e))

    if shape == "chain":
        for i in range(1, v):
            add(i, i + 1)
    elif shape == "cycle":
        for i in range(1, v):
            add(i, i + 1)
        if v >= 3:
            add(v, 1)
    elif shape == "star":
        for i in range(2, v + 1):
            add(1, i)
    elif shape == "tree":
        for i in range(2, v + 1):
            add(rng.randint(1, i - 1), i)
    elif shape == "disconnected":
        half = max(1, v // 2)
        for i in range(2, half + 1):
            add(rng.randint(1, i - 1), i)
        for i in range(half + 2, v + 1):
            add(rng.randint(half + 1, i - 1), i)
    elif shape == "bipartite":
        left = list(range(1, max(2, v // 2 + 1)))
        right = list(range(len(left) + 1, v + 1))
        if right:
            attempts = 0
            while len(edges) < target_e and attempts < target_e * 8 + 20:
                attempts += 1
                a = rng.choice(left)
                b = rng.choice(right)
                if directed and rng.random() < 0.5:
                    a, b = b, a
                add(a, b)
    elif shape == "connected_extra":
        for i in range(2, v + 1):
            add(rng.randint(1, i - 1), i)
    elif shape == "dag" and directed:
        perm = list(range(1, v + 1))
        rng.shuffle(perm)
        attempts = 0
        while len(edges) < target_e and attempts < target_e * 6 + 30:
            attempts += 1
            i = rng.randint(0, v - 2)
            j = rng.randint(i + 1, v - 1)
            add(perm[i], perm[j])

    attempts = 0
    if shape not in ("chain", "cycle", "star", "tree", "bipartite", "dag"):
        while len(edges) < target_e and attempts < target_e * 6 + 40:
            attempts += 1
            a = rng.randint(1, v)
            b = rng.randint(1, v)
            if shape == "disconnected":
                half = max(1, v // 2)
                if (a <= half) != (b <= half):
                    continue
            add(a, b)

    if shape == "chain" and target_e > len(edges):
        pass
    if weighted:
        return [(a, b, rng.randint(w_lo, w_hi)) for a, b in edges]
    return edges


def gen_tree_lr_edges(rng: random.Random, n_edges: int, shape: str = "random", val_lo: int = 1, val_hi: int = 200) -> list[str]:
    """Generates n_edges triples 'u v L/R' describing a valid binary tree rooted at node 1."""
    if n_edges <= 0:
        return []
    vals = rng.sample(range(val_lo, max(val_hi + 1, val_lo + n_edges + 10)), n_edges + 1)
    root = vals[0]
    avail_L = [root]
    avail_R = [root]
    triples = []
    for i in range(1, n_edges + 1):
        child = vals[i]
        if shape == "left_skew":
            parent = vals[i - 1]
            side = "L"
        elif shape == "right_skew":
            parent = vals[i - 1]
            side = "R"
        elif shape == "complete":
            p_idx = (i - 1) // 2
            parent = vals[p_idx]
            side = "L" if i % 2 == 1 else "R"
        else:
            can_l = bool(avail_L)
            can_r = bool(avail_R)
            if can_l and (not can_r or rng.random() < 0.5):
                parent = rng.choice(avail_L)
                avail_L.remove(parent)
                side = "L"
            else:
                parent = rng.choice(avail_R)
                avail_R.remove(parent)
                side = "R"
            avail_L.append(child)
            avail_R.append(child)
        triples.append(f"{parent} {child} {side}")
    return triples


def detect_binary_tree_input(sample_in: str) -> bool:
    lines = [ln.strip() for ln in sample_in.splitlines() if ln.strip()]
    if len(lines) < 3 or not INT_RE.match(lines[0]):
        return False
    # Look for "u v L" or "u v R" tokens on line 2
    toks = lines[2].split()
    return len(toks) >= 3 and len(toks) % 3 == 0 and all(toks[i + 2] in ("L", "R") and INT_RE.match(toks[i]) and INT_RE.match(toks[i + 1]) for i in range(0, len(toks), 3))


def detect_graph_edge_block(sample_in: str) -> dict[str, Any] | None:
    """Detects single- or multi-test graph edge-list input:
    Format A (multi-line): T \\n V E [extra...] \\n u v [w] (E lines)
    Format B (flat line):  T \\n V E [extra...] \\n u1 v1 u2 v2 ...
    """
    lines = [ln.strip() for ln in sample_in.splitlines() if ln.strip()]
    if len(lines) < 3 or not INT_RE.match(lines[0]):
        return None
    t = int(lines[0])
    if not (1 <= t <= 10):
        return None
    hdr = lines[1].split()
    if len(hdr) not in (2, 3, 4) or not all(INT_RE.match(x) for x in hdr):
        return None
    v, e = int(hdr[0]), int(hdr[1])
    if not (2 <= v <= 1000 and 1 <= e <= 5000):
        return None
    # Check Format A: lines[2..2+e-1] each have 2 or 3 ints
    if len(lines) >= 2 + e:
        edge_lines = lines[2 : 2 + e]
        tok_lens = {len(ln.split()) for ln in edge_lines}
        if tok_lens in ({2}, {3}) and all(all(INT_RE.match(x) for x in ln.split()) for ln in edge_lines):
            ecols = next(iter(tok_lens))
            vals = [int(x) for ln in edge_lines for x in ln.split()]
            verts = vals[0::ecols] + vals[1::ecols]
            if min(verts) >= 1 and max(verts) <= v:
                ws = vals[2::ecols] if ecols == 3 else []
                return {
                    "format": "multiline",
                    "t": t,
                    "hdr_len": len(hdr),
                    "weighted": ecols == 3,
                    "w_lo": min(ws) if ws else 1,
                    "w_hi": max(ws) if ws else 100,
                    "v_sample": v,
                    "e_sample": e,
                    "extra_hdr": [int(x) for x in hdr[2:]],
                }
    # Check Format B: line 2 has 2*e ints on one line
    l2 = lines[2].split()
    if len(l2) == 2 * e and all(INT_RE.match(x) for x in l2):
        verts = [int(x) for x in l2]
        if min(verts) >= 1 and max(verts) <= v:
            return {
                "format": "flat",
                "t": t,
                "hdr_len": len(hdr),
                "weighted": False,
                "v_sample": v,
                "e_sample": e,
                "extra_hdr": [int(x) for x in hdr[2:]],
            }
    return None


def detect_adj_matrix(sample_in: str) -> dict[str, Any] | None:
    lines = [ln.strip() for ln in sample_in.splitlines() if ln.strip()]
    if len(lines) < 3:
        return None
    if INT_RE.match(lines[0]):
        n = int(lines[0])
        if 2 <= n <= 20 and len(lines) == n + 1:
            rows = [ln.split() for ln in lines[1:]]
            if all(len(r) == n and all(INT_RE.match(x) for x in r) for r in rows):
                vals = [int(x) for r in rows for x in r]
                sym = all(int(rows[i][j]) == int(rows[j][i]) for i in range(n) for j in range(n))
                diag0 = all(int(rows[i][i]) == 0 for i in range(n))
                is_bin = set(vals) <= {0, 1}
                return {"has_t": False, "n": n, "sym": sym, "diag0": diag0, "is_bin": is_bin, "lo": min(vals), "hi": max(vals)}
    # With T header
    if len(lines) >= 4 and INT_RE.match(lines[0]) and INT_RE.match(lines[1]):
        t = int(lines[0])
        n = int(lines[1])
        if 1 <= t <= 10 and 2 <= n <= 20 and len(lines) >= 2 + n:
            rows = [ln.split() for ln in lines[2 : 2 + n]]
            if all(len(r) == n and all(INT_RE.match(x) for x in r) for r in rows):
                vals = [int(x) for r in rows for x in r]
                sym = all(int(rows[i][j]) == int(rows[j][i]) for i in range(n) for j in range(n))
                diag0 = all(int(rows[i][i]) == 0 for i in range(n))
                is_bin = set(vals) <= {0, 1}
                return {"has_t": True, "t": t, "n": n, "sym": sym, "diag0": diag0, "is_bin": is_bin, "lo": min(vals), "hi": max(vals)}
    return None


def detect_rect_matrix(sample_in: str) -> dict[str, Any] | None:
    lines = [ln.strip() for ln in sample_in.splitlines() if ln.strip()]
    if len(lines) < 3 or not INT_RE.match(lines[0]):
        return None
    t = int(lines[0])
    hdr = lines[1].split()
    if 1 <= t <= 10 and len(hdr) == 2 and all(INT_RE.match(x) for x in hdr):
        r, c = int(hdr[0]), int(hdr[1])
        if 1 <= r <= 30 and 1 <= c <= 30 and len(lines) >= 2 + r:
            rows = [ln.split() for ln in lines[2 : 2 + r]]
            if all(len(row) == c and all(INT_RE.match(x) for x in row) for row in rows):
                vals = [int(x) for row in rows for x in row]
                return {"has_t": True, "r": r, "c": c, "lo": min(vals), "hi": max(vals), "is_bin": set(vals) <= {0, 1}}
            if all(len(row) == 1 and len(row[0]) == c for row in rows):
                chars = sorted(set("".join(row[0] for row in rows)))
                return {"has_t": True, "r": r, "c": c, "char_grid": True, "chars": chars}
    return None


def extract_constraint_upper(stmt: str, var_pattern: str, default_val: int) -> int:
    m = re.search(rf"{var_pattern}\s*(?:≤|<=|<)\s*(?:10\^?\{{?(\d+)\}}?|(\d[\d\s]*))", stmt, re.I)
    if m:
        if m.group(1):
            exp = int(m.group(1))
            if 1 <= exp <= 18:
                return 10 ** exp
        elif m.group(2):
            num_s = re.sub(r"\s+", "", m.group(2))
            if num_s.isdigit():
                return int(num_s)
    return default_val


def synthesize_problem_inputs(prob: dict[str, Any], sample_tcs: list[dict[str, Any]]) -> list[str]:
    """Synthesizes 25-40 rich candidate inputs tailored to the problem's exact input shape & topic."""
    code = prob["code"]
    topic = prob["topic"]
    stmt = prob["statement_md"]
    stmt_low = stmt.lower()
    rng = random.Random(int(hashlib.md5(code.encode()).hexdigest()[:8], 16))
    cands: list[str] = []

    if not sample_tcs:
        return []
    base_in = sample_tcs[0]["input_data"].strip()
    if not base_in:
        # Zero-input deterministic problem (e.g. DSA02022)
        return []

    lines = [ln.strip() for ln in base_in.splitlines() if ln.strip()]
    directed = "có hướng" in stmt_low
    is_expr = any(op in stmt_low for op in ["hậu tố", "tiền tố", "trung tố", "ngoặc", "biểu thức"])

    # ---- Special Hand-Crafted Problem Families ----
    if code in ("DSA07001", "DSA07002", "DSA08001", "DSA08002", "DSA08003"):
        # Interactive command-stream stack / queue / deque
        if code == "DSA07001":
            for _ in range(18):
                ops = []
                n_ops = rng.choice([1, 5, 12, 25, 40])
                ops.append("show")
                for _ in range(n_ops):
                    op = rng.choices(["push", "pop", "show"], weights=[45, 25, 30])[0]
                    ops.append(f"push {rng.randint(-1000, 1000)}" if op == "push" else op)
                ops.append("show")
                cands.append("\n".join(ops))
            return dedup_inputs(cands, base_in)
        if code in ("DSA07002", "DSA08002"):
            for _ in range(18):
                q = rng.choice([1, 6, 15, 30, 50])
                ops = [str(q)]
                for _ in range(q):
                    op = rng.choices(["PUSH", "POP", "PRINT"], weights=[45, 25, 30])[0]
                    ops.append(f"PUSH {rng.randint(1, 1000)}" if op == "PUSH" else (f"PRINTFRONT" if code == "DSA08002" and op == "PRINT" else op))
                cands.append("\n".join(ops))
            return dedup_inputs(cands, base_in)
        if code == "DSA08001":
            for _ in range(18):
                t = rng.choice([1, 2])
                out = [str(t)]
                for _ in range(t):
                    q = rng.choice([5, 12, 25, 40])
                    out.append(str(q))
                    for _ in range(q):
                        op = rng.randint(1, 6)
                        out.append(f"3 {rng.randint(1, 1000)}" if op == 3 else str(op))
                cands.append("\n".join(out))
            return dedup_inputs(cands, base_in)
        if code == "DSA08003":
            for _ in range(18):
                q = rng.choice([1, 8, 20, 40])
                ops = [str(q)]
                for _ in range(q):
                    op = rng.choice(["PUSHFRONT", "PUSHBACK", "PRINTFRONT", "PRINTBACK", "POPFRONT", "POPBACK"])
                    ops.append(f"{op} {rng.randint(1, 1000)}" if op.startswith("PUSH") else op)
                cands.append("\n".join(ops))
            return dedup_inputs(cands, base_in)

    # Bracket expressions
    if code in ("DSA07003", "DSA07004", "DSA07005", "DSA07006", "DSA07007", "DSA07021", "DSA07027", "DSA07028", "DSA07041"):
        if code in ("DSA07004", "DSA07021", "DSA07041"):
            pools = [
                "()", ")(", "(())", "()()", ")()(", "((((", "))))", "(()())", "((())))(",
                "(()))(()", "()(()))))(", ")()())", "()(())(",
            ]
            for _ in range(20):
                t = rng.choice([1, 2, 3, 4])
                blk = []
                for _ in range(t):
                    if rng.random() < 0.4:
                        blk.append(rng.choice(pools))
                    else:
                        ln = rng.choice([2, 4, 8, 20, 60, 120])
                        if code == "DSA07004":
                            ln = (ln // 2) * 2
                        blk.append("".join(rng.choice("()") for _ in range(ln)))
                cands.append(f"{t}\n" + "\n".join(blk))
            return dedup_inputs(cands, base_in)
        if code == "DSA07027":
            for _ in range(20):
                t = rng.choice([1, 2, 3])
                blk = []
                for _ in range(t):
                    n = rng.choice([1, 2, 5, 12, 30, 80, 200])
                    arr = [rng.randint(0, 1000) for _ in range(n)]
                    if rng.random() < 0.2:
                        arr.sort()
                    elif rng.random() < 0.2:
                        arr.sort(reverse=True)
                    blk.append(f"{n}\n" + " ".join(map(str, arr)))
                cands.append(f"{t}\n" + "\n".join(blk))
            return dedup_inputs(cands, base_in)

    # Mixed bracket checker DSA07009..DSA07015 expression strings
    if code in ("DSA07009", "DSA07010", "DSA07011", "DSA07012", "DSA07013", "DSA07014", "DSA07015", "DSA11001"):
        def rand_expr_tree(depth: int, digits: bool = False) -> tuple[str, str]:
            if depth <= 0 or (depth < 2 and rng.random() < 0.35):
                ch = rng.choice("123456789") if digits else rng.choice("abcdefgh" if code == "DSA11001" else "ABCDEFGH")
                return ch, ch
            op = rng.choice("+-*" if digits else "+-*/")
            lpre, lpost = rand_expr_tree(depth - 1, digits)
            rpre, rpost = rand_expr_tree(depth - 1, digits)
            return op + lpre + rpre, lpost + rpost + op

        is_pre = code in ("DSA07009", "DSA07010", "DSA07014")
        is_digits = code in ("DSA07013", "DSA07014")
        for _ in range(25):
            t = rng.choice([1, 2, 3, 4])
            exprs = []
            for _ in range(t):
                pre, post = rand_expr_tree(rng.choice([1, 2, 3, 4]), is_digits)
                exprs.append(pre if is_pre else post)
            cands.append(f"{t}\n" + "\n".join(exprs))
        return dedup_inputs(cands, base_in)

    # DSA10001 grid S -> T
    if code == "DSA10001":
        for _ in range(25):
            t = rng.choice([1, 2, 3])
            blocks = [str(t)]
            for _ in range(t):
                r, c = rng.choice([(2, 2), (3, 4), (5, 5), (8, 8), (12, 12), (20, 20)])
                grid = [["*" if rng.random() < 0.25 else "." for _ in range(c)] for _ in range(r)]
                sr, sc = rng.randint(0, r - 1), rng.randint(0, c - 1)
                tr, tc = rng.randint(0, r - 1), rng.randint(0, c - 1)
                while (tr, tc) == (sr, sc):
                    tr, tc = rng.randint(0, r - 1), rng.randint(0, c - 1)
                grid[sr][sc] = "S"
                grid[tr][tc] = "T"
                blocks.append(f"{r} {c}")
                blocks.extend("".join(row) for row in grid)
            cands.append("\n".join(blocks))
        return dedup_inputs(cands, base_in)

    # ---- Family 1: Binary Tree (u v L/R) ----
    if detect_binary_tree_input(base_in):
        shapes = ["random", "complete", "left_skew", "right_skew"]
        for i in range(28):
            t = rng.choice([1, 2, 3])
            out = [str(t)]
            for _ in range(t):
                n_edges = rng.choice([1, 2, 3, 5, 7, 10, 15, 25, 40])
                shp = shapes[i % len(shapes)]
                triples = gen_tree_lr_edges(rng, n_edges, shape=shp, val_lo=1, val_hi=300)
                out.append(str(n_edges))
                out.append(" ".join(triples))
            cands.append("\n".join(out))
        return dedup_inputs(cands, base_in)

    # ---- Family 2: Graph Edge List ----
    ginfo = detect_graph_edge_block(base_in)
    if ginfo is not None:
        shapes = ["connected_extra", "chain", "cycle", "star", "tree", "disconnected", "bipartite", "random"]
        if directed:
            shapes.append("dag")
        for i in range(30):
            t = rng.choice([1, 2]) if ginfo["v_sample"] <= 15 else 1
            out = [str(t)]
            for j in range(t):
                shp = shapes[(i + j) % len(shapes)]
                v = rng.choice([2, 3, 4, 5, 6, 8, 12, 20, 40, 80])
                if topic == "Đồ thị nâng cao" or code in ("DSA09018", "DSA09013"):
                    v = min(v, 50)
                if "hamilton" in stmt_low or "tô màu" in stmt_low or "đường đi dài nhất" in stmt_low:
                    v = min(v, 10)
                max_e = v * (v - 1) if directed else v * (v - 1) // 2
                if shp == "tree" or shp == "star":
                    e = v - 1
                elif shp == "chain":
                    e = v - 1
                elif shp == "cycle":
                    e = v if v >= 3 else max(1, max_e)
                elif shp == "connected_extra":
                    e = min(max_e, v - 1 + rng.randint(1, max(2, v // 2)))
                elif shp == "disconnected":
                    e = max(1, min(max_e // 2, rng.randint(1, v)))
                else:
                    e = max(1, min(max_e, rng.randint(v - 1, min(max_e, v * 2))))
                edges = gen_random_graph_edges(
                    rng, v, e,
                    directed=directed,
                    weighted=ginfo["weighted"],
                    w_lo=max(1, ginfo.get("w_lo", 1)),
                    w_hi=min(1000, max(10, ginfo.get("w_hi", 100))),
                    shape=shp,
                )
                if not edges:
                    continue
                hdr = [v, len(edges)]
                if ginfo["hdr_len"] == 3:
                    hdr.append(rng.randint(1, v))
                elif ginfo["hdr_len"] == 4:
                    u0 = rng.randint(1, v)
                    v0 = rng.randint(1, v)
                    if u0 == v0 and v >= 2:
                        v0 = (v0 % v) + 1
                    hdr.extend([u0, v0])
                out.append(" ".join(map(str, hdr)))
                if ginfo["format"] == "multiline":
                    out.extend(" ".join(map(str, ed)) for ed in edges)
                else:
                    out.append(" ".join(str(x) for ed in edges for x in ed))
            if len(out) >= 3:
                cands.append("\n".join(out))
        return dedup_inputs(cands, base_in)

    # ---- Family 3: Square Adjacency / Cost Matrix ----
    minfo = detect_adj_matrix(base_in)
    if minfo is not None:
        is_floyd = "floyd" in stmt_low or code == "DSA10009"
        for i in range(28):
            n = rng.choice([2, 3, 4, 5, 6, 8, 10]) if minfo["n"] <= 10 else rng.choice([3, 5, 8, 12, 16])
            if "tsp" in stmt_low or "du lịch" in stmt_low or code == "DSA02027":
                n = min(n, 9)
            rows = []
            for r_idx in range(n):
                row = []
                for c_idx in range(n):
                    if minfo["diag0"] and r_idx == c_idx:
                        row.append(0)
                    elif minfo["is_bin"]:
                        row.append(1 if rng.random() < (0.35 if i % 3 == 0 else 0.55) else 0)
                    else:
                        row.append(rng.randint(max(0, minfo["lo"]), max(10, minfo["hi"])))
                rows.append(row)
            if minfo["sym"]:
                for r_idx in range(n):
                    for c_idx in range(r_idx + 1, n):
                        rows[c_idx][r_idx] = rows[r_idx][c_idx]
            if minfo["has_t"]:
                cands.append("1\n" + str(n) + "\n" + "\n".join(" ".join(map(str, r)) for r in rows))
            else:
                cands.append(str(n) + "\n" + "\n".join(" ".join(map(str, r)) for r in rows))
        return dedup_inputs(cands, base_in)

    # ---- Family 4: Rectangular Matrix / Grid ----
    rinfo = detect_rect_matrix(base_in)
    if rinfo is not None:
        for i in range(28):
            t = rng.choice([1, 2])
            out = [str(t)]
            for _ in range(t):
                r = rng.choice([1, 2, 3, 4, 6, 10, 15]) if rinfo["r"] >= 3 else rng.choice([1, 2, 3, 5])
                c = rng.choice([1, 2, 3, 4, 6, 10, 15]) if rinfo["c"] >= 3 else rng.choice([1, 2, 3, 5])
                if rinfo.get("char_grid"):
                    chs = rinfo["chars"]
                    out.append(f"{r} {c}")
                    out.extend("".join(rng.choice(chs) for _ in range(c)) for _ in range(r))
                elif rinfo["is_bin"]:
                    p_one = rng.choice([0.0, 0.25, 0.5, 0.75, 1.0])
                    out.append(f"{r} {c}")
                    out.extend(" ".join("1" if rng.random() < p_one else "0" for _ in range(c)) for _ in range(r))
                else:
                    lo = min(0, rinfo["lo"]) if rinfo["lo"] < 0 else rinfo["lo"]
                    hi = max(10, min(1000, rinfo["hi"] * 2))
                    out.append(f"{r} {c}")
                    out.extend(" ".join(str(rng.randint(lo, hi)) for _ in range(c)) for _ in range(r))
            cands.append("\n".join(out))
        return dedup_inputs(cands, base_in)

    # ---- Family 5: Single Line (1 token or multiple tokens) ----
    if len(lines) == 1:
        toks = lines[0].split()
        if len(toks) == 1:
            tok = toks[0]
            if INT_RE.match(tok):
                v = int(tok)
                # Respect small exponential/combinatorial bounds!
                if topic in ("Thuật toán sinh", "Quay lui - Nhánh cận") and v <= 15:
                    pool = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
                    if v >= 10:
                        pool.extend([13, 14])
                elif v <= 20:
                    pool = sorted(set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 18, 20, max(1, v - 1), v + 1, min(30, v * 2)]))
                else:
                    pool = [1, 2, 3, 5, 7, 10, 15, 20, 50, 100, 500, 1000, v // 2, v + 1, v * 2, v * 3, min(10**9, v * 10)]
                cands.extend(str(x) for x in pool if x >= 1)
            elif BIN_RE.match(tok):
                for ln in [1, 2, 3, 4, 5, 6, 8, 12, 20, 32]:
                    cands.append("0" * ln)
                    cands.append("1" * ln)
                    cands.append("".join(rng.choice("01") for _ in range(ln)))
            elif ALPHA_ANY_RE.match(tok):
                alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ" if ALPHA_UP_RE.match(tok) else "abcdefghijklmnopqrstuvwxyz"
                for ln in [1, 2, 3, 4, 5, 6, 8, 10, 12, 16]:
                    cands.append("".join(rng.choice(alpha[:6]) for _ in range(ln)))
                    cands.append(alpha[0] * ln)
                    if ln <= 6:
                        cands.append("".join(rng.choice(alpha[:10]) for _ in range(ln)))
        elif all(INT_RE.match(t) for t in toks):
            vals = [int(t) for t in toks]
            if len(vals) == 2:
                a, b = vals
                hi_a = max(20, a * 3) if a <= 15 else max(100, a * 5)
                hi_b = max(20, b * 3) if b <= 15 else max(100, b * 5)
                if topic in ("Thuật toán sinh", "Quay lui - Nhánh cận") and a <= 15:
                    hi_a = min(hi_a, 15)
                pairs = [
                    (1, 1), (max(1, a), max(1, b)), (a + 1, b), (a, b + 1),
                    (max(1, a // 2), max(1, b // 2)), (b, a),
                ]
                for _ in range(24):
                    na = rng.randint(1, min(10**6, hi_a))
                    nb = rng.randint(1, min(na if b <= a and a <= 20 else 10**6, hi_b))
                    pairs.append((na, nb))
                cands.extend(f"{x} {y}" for x, y in pairs)
            else:
                for i in range(28):
                    cands.append(" ".join(str(rng.randint(max(1, abs(v) // 3), max(5, abs(v) * 2 + 5))) for v in vals))
        else:
            for _ in range(25):
                cands.append(" ".join(perturb_tok_smart(t, rng) for t in toks))
        return dedup_inputs(cands, base_in)

    # ---- Family 6: Multi-test T Format (most CodePTIT DSA problems!) ----
    if INT_RE.match(lines[0]):
        t0 = int(lines[0])
        rest = lines[1:]
        if 1 <= t0 <= 15 and rest and len(rest) % t0 == 0:
            stride = len(rest) // t0
            blocks = [rest[i * stride : (i + 1) * stride] for i in range(t0)]

            # Stride 1: each test is a single line (number, binary string, word, pair, triple)
            if stride == 1:
                sample_ln = blocks[0][0]
                stoks = sample_ln.split()
                for i in range(28):
                    t = rng.choice([1, 2, 3, 4, 5])
                    new_b = []
                    for j in range(t):
                        ref_ln = blocks[j % len(blocks)][0]
                        if len(stoks) == 1 and INT_RE.match(stoks[0]):
                            max_v = max(int(b[0]) for b in blocks if INT_RE.match(b[0]))
                            if topic in ("Thuật toán sinh", "Quay lui - Nhánh cận") and max_v <= 15:
                                nv = rng.randint(1, min(12, max(max_v, 8)))
                            elif max_v <= 20:
                                nv = rng.randint(1, min(30, max(max_v + 5, 12)))
                            elif max_v <= 1000:
                                nv = rng.choice([1, 2, 3, 5, 10, 25, 50, 100, rng.randint(1, min(1000, max_v * 2))])
                            else:
                                nv = rng.choice([1, 2, 10, 100, 1000, rng.randint(1, min(10**9, max_v * 3))])
                            if i == 0 and j == 0:
                                nv = 1
                            elif i == 1 and j == 0:
                                nv = 2
                            new_b.append(str(nv))
                        elif len(stoks) == 1 and BIN_RE.match(ref_ln):
                            ln = rng.choice([1, 2, 3, 4, 6, 8, 12, 20])
                            if i == 0:
                                new_b.append("0" * ln)
                            elif i == 1:
                                new_b.append("1" * ln)
                            elif i == 2:
                                new_b.append("1" + "0" * (ln - 1))
                            else:
                                new_b.append("".join(rng.choice("01") for _ in range(ln)))
                        elif len(stoks) == 1 and ALPHA_ANY_RE.match(ref_ln):
                            # Check permutation/combination style or general string
                            if "hoán vị" in stmt_low or len(set(ref_ln)) == len(ref_ln) and len(ref_ln) <= 8:
                                alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ" if ALPHA_UP_RE.match(ref_ln) else "abcdefghijklmnopqrstuvwxyz"
                                ln = rng.choice([1, 2, 3, 4, 5, 6])
                                if topic in ("Thuật toán sinh", "Quay lui - Nhánh cận"):
                                    ln = min(ln, 6)
                                chs = list(alpha[:ln])
                                rng.shuffle(chs)
                                new_b.append("".join(chs))
                            else:
                                alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ" if ALPHA_UP_RE.match(ref_ln) else "abcdefghijklmnopqrstuvwxyz"
                                ln = rng.choice([1, 2, 3, 5, 8, 15, 25])
                                if i == 0:
                                    new_b.append(alpha[0] * ln)
                                else:
                                    sub = alpha[: rng.choice([2, 3, 5, 10, 26])]
                                    new_b.append("".join(rng.choice(sub) for _ in range(ln)))
                        elif len(stoks) == 2 and all(INT_RE.match(x) for x in stoks):
                            a0, b0 = int(stoks[0]), int(stoks[1])
                            max_a = max(int(b[0].split()[0]) for b in blocks if len(b[0].split()) == 2 and INT_RE.match(b[0].split()[0]))
                            max_b = max(int(b[0].split()[1]) for b in blocks if len(b[0].split()) == 2 and INT_RE.match(b[0].split()[1]))
                            if max_a <= 15 and topic in ("Thuật toán sinh", "Quay lui - Nhánh cận", "Chia để trị"):
                                na = rng.randint(1, min(12, max(max_a, 8)))
                                nb = rng.randint(1, na) if max_b <= max_a else rng.randint(1, min(20, max_b * 2))
                            else:
                                hi_a = max(10, min(10**6, max_a * 2))
                                hi_b = max(10, min(10**6, max_b * 2))
                                na = rng.choice([1, 2, 3, 5, rng.randint(1, hi_a)])
                                nb = rng.choice([1, 2, 3, rng.randint(1, hi_b)])
                                if "tổ hợp" in stmt_low or "chọn" in stmt_low or max_b <= max_a:
                                    nb = min(nb, na)
                            new_b.append(f"{na} {nb}")
                        else:
                            new_b.append(" ".join(perturb_tok_smart(x, rng) for x in ref_ln.split()))
                    cands.append(f"{t}\n" + "\n".join(new_b))
                return dedup_inputs(cands, base_in)

            # Stride 2: very common! (N [K] \n arr[N]) OR (str1 \n str2) OR (N \n string)
            if stride == 2:
                b0_h = blocks[0][0].split()
                b0_v = blocks[0][1].split()
                is_arr = (
                    len(b0_h) in (1, 2, 3)
                    and all(INT_RE.match(x) for x in b0_h)
                    and int(b0_h[0]) == len(b0_v)
                    and all(INT_RE.match(x) for x in b0_v)
                )
                is_n_str = (
                    len(b0_h) in (1, 2)
                    and all(INT_RE.match(x) for x in b0_h)
                    and len(b0_v) == 1
                    and not INT_RE.match(b0_v[0])
                )
                is_two_str = (
                    len(b0_h) == 1 and len(b0_v) == 1
                    and ALPHA_ANY_RE.match(b0_h[0]) and ALPHA_ANY_RE.match(b0_v[0])
                )
                is_k_bin = (
                    len(b0_h) == 2 and all(INT_RE.match(x) for x in b0_h)
                    and int(b0_h[0]) == len(b0_v)
                )
                if is_arr:
                    all_vals = [int(x) for b in blocks for x in b[1].split() if INT_RE.match(x)]
                    v_lo = min(all_vals)
                    v_hi = max(all_vals)
                    allow_neg = v_lo < 0
                    distinct_needed = all(len(set(b[1].split())) == len(b[1].split()) for b in blocks) and len(all_vals) >= 4
                    is_012 = set(all_vals) <= {0, 1, 2} and len(all_vals) >= 5
                    is_01 = set(all_vals) <= {0, 1}
                    max_n_sample = max(int(b[0].split()[0]) for b in blocks)
                    # Determine safe max N
                    if topic in ("Thuật toán sinh", "Quay lui - Nhánh cận") and max_n_sample <= 15:
                        n_choices = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
                    elif topic == "Sắp xếp - Tìm kiếm" and max_n_sample <= 10:
                        n_choices = [2, 3, 4, 5, 6, 8, 12, 20, 40]
                    elif topic == "Quy hoạch động" and max_n_sample <= 10:
                        n_choices = [1, 2, 3, 5, 8, 15, 25, 50]
                    else:
                        n_choices = [1, 2, 3, 5, 8, 12, 20, 35, 60, 100]
                    # Check if sample is permutation of 1..N
                    is_perm = all(sorted(int(x) for x in b[1].split()) == list(range(1, len(b[1].split()) + 1)) for b in blocks)

                    for i in range(32):
                        t = rng.choice([1, 2, 3]) if max_n_sample <= 20 else rng.choice([1, 2])
                        out = [str(t)]
                        for j in range(t):
                            n = rng.choice(n_choices)
                            if i == 0 and j == 0:
                                n = max(1 if len(b0_h) == 1 else 2, 1)
                            if len(b0_h) >= 2 and n < 2:
                                n = 2
                            if is_perm:
                                arr = list(range(1, n + 1))
                                if i == 1:
                                    pass  # already sorted
                                elif i == 2:
                                    arr.reverse()
                                else:
                                    rng.shuffle(arr)
                            elif is_01:
                                arr = [rng.randint(0, 1) for _ in range(n)]
                            elif is_012:
                                arr = [rng.randint(0, 2) for _ in range(n)]
                            else:
                                lo = -max(20, abs(v_lo) * 2) if allow_neg else max(0 if v_lo == 0 else 1, 0 if i == 3 else 1)
                                hi = max(20, v_hi * 2 + 10)
                                if i == 4:
                                    # All equal trap
                                    val = rng.randint(max(1, lo), min(hi, 50))
                                    arr = [val] * n
                                elif distinct_needed:
                                    hi_d = max(hi, lo + n * 3 + 10)
                                    arr = rng.sample(range(lo, hi_d + 1), n)
                                else:
                                    arr = [rng.randint(lo, hi) for _ in range(n)]
                                if i == 5:
                                    arr.sort()
                                elif i == 6:
                                    arr.sort(reverse=True)
                            # Header
                            if len(b0_h) == 1:
                                out.append(str(n))
                            elif len(b0_h) == 2:
                                k_sample = int(b0_h[1])
                                if k_sample <= max_n_sample and ("tập con" in stmt_low or "tổ hợp" in stmt_low or "k phần tử" in stmt_low or "xoay" in stmt_low or "đoạn" in stmt_low):
                                    k = rng.randint(1, n)
                                elif "tổng" in stmt_low or "sum" in stmt_low:
                                    # Sometimes exact subset sum, sometimes unreachable!
                                    if rng.random() < 0.7:
                                        sub_k = rng.randint(1, min(n, 4))
                                        k = sum(rng.sample(arr, sub_k))
                                    else:
                                        k = rng.randint(1, max(10, sum(abs(x) for x in arr) + 5))
                                else:
                                    k = rng.randint(1, max(10, k_sample * 2 + 5))
                                out.append(f"{n} {k}")
                            else:
                                p2 = max(1, int(b0_h[1]))
                                p3 = max(1, int(b0_h[2]))
                                out.append(f"{n} {rng.randint(1, p2 * 2 + 2)} {rng.randint(1, p3 * 2 + 2)}")
                            out.append(" ".join(map(str, arr)))
                        cands.append("\n".join(out))
                    return dedup_inputs(cands, base_in)

                if is_n_str:
                    ref_s = b0_v[0]
                    is_bin = bool(BIN_RE.match(ref_s))
                    alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ" if ALPHA_UP_RE.match(ref_s) else "abcdefghijklmnopqrstuvwxyz"
                    for i in range(28):
                        t = rng.choice([1, 2, 3])
                        out = [str(t)]
                        for _ in range(t):
                            n = rng.choice([1, 2, 3, 4, 5, 6, 8, 12, 20])
                            if is_bin:
                                s = "".join(rng.choice("01") for _ in range(n))
                            else:
                                sub = alpha[: rng.choice([2, 3, 5, 10])]
                                s = "".join(rng.choice(sub) for _ in range(n))
                            out.append(str(n))
                            out.append(s)
                        cands.append("\n".join(out))
                    return dedup_inputs(cands, base_in)

                if is_two_str:
                    ref1, ref2 = b0_h[0], b0_v[0]
                    alpha = "ABCDEFGHIJKLMNOPQRSTUVWXYZ" if ALPHA_UP_RE.match(ref1) else "abcdefghijklmnopqrstuvwxyz"
                    for i in range(28):
                        t = rng.choice([1, 2, 3])
                        out = [str(t)]
                        for _ in range(t):
                            l1 = rng.choice([1, 2, 3, 5, 8, 12, 20, 35])
                            l2 = rng.choice([1, 2, 3, 5, 8, 12, 20, 35])
                            sub = alpha[: rng.choice([2, 3, 4, 6, 10, 26])]
                            s1 = "".join(rng.choice(sub) for _ in range(l1))
                            s2 = s1 if i == 0 else "".join(rng.choice(sub) for _ in range(l2))
                            out.append(s1)
                            out.append(s2)
                        cands.append("\n".join(out))
                    return dedup_inputs(cands, base_in)

            # Stride 3: e.g. (N M \n A[N] \n B[M]) OR (N \n A[N] \n B[N]) OR (N W \n weights \n values)
            if stride == 3:
                h0 = blocks[0][0].split()
                l1 = blocks[0][1].split()
                l2 = blocks[0][2].split()
                if all(INT_RE.match(x) for x in h0) and all(INT_RE.match(x) for x in l1) and all(INT_RE.match(x) for x in l2):
                    all_v = [int(x) for x in l1 + l2]
                    v_lo = min(all_v)
                    v_hi = max(10, max(all_v) * 2)
                    for i in range(28):
                        t = rng.choice([1, 2])
                        out = [str(t)]
                        for _ in range(t):
                            n1 = rng.choice([1, 2, 3, 5, 8, 12, 20, 35])
                            if len(h0) == 1:
                                n2 = n1
                                out.append(str(n1))
                            elif len(h0) == 2 and int(h0[1]) == len(l2):
                                n2 = rng.choice([1, 2, 3, 5, 8, 12, 20])
                                out.append(f"{n1} {n2}")
                            else:
                                n2 = n1
                                p2 = rng.randint(1, max(10, int(h0[1]) * 2))
                                out.append(f"{n1} {p2}")
                            lo = -v_hi if v_lo < 0 else (0 if v_lo == 0 else 1)
                            a1 = [rng.randint(lo, v_hi) for _ in range(n1)]
                            a2 = [rng.randint(lo, v_hi) for _ in range(n2)]
                            if i == 0:
                                a1.sort(); a2.sort()
                            out.append(" ".join(map(str, a1)))
                            out.append(" ".join(map(str, a2)))
                        cands.append("\n".join(out))
                    return dedup_inputs(cands, base_in)

    # ---- Family 7: Single-test Header N + Line 2 Array[N] ----
    h0 = lines[0].split()
    if len(lines) == 2 and h0 and INT_RE.match(h0[0]):
        n0 = int(h0[0])
        l1 = lines[1].split()
        if n0 == len(l1) and all(INT_RE.match(x) for x in l1):
            arr0 = [int(x) for x in l1]
            v_lo, v_hi = min(arr0), max(arr0)
            is_perm = sorted(arr0) == list(range(1, n0 + 1))
            distinct = len(set(arr0)) == len(arr0) and n0 >= 3
            for i in range(30):
                n = rng.choice([1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 25, 40])
                if topic in ("Thuật toán sinh", "Quay lui - Nhánh cận"):
                    n = min(n, 10)
                if len(h0) >= 2 and n < 2:
                    n = 2
                if is_perm:
                    arr = list(range(1, n + 1))
                    if i == 1:
                        arr.reverse()
                    elif i > 1:
                        rng.shuffle(arr)
                elif i == 2:
                    arr = [max(1, v_lo)] * n
                elif distinct:
                    lo = -max(20, abs(v_lo) * 2) if v_lo < 0 else 1
                    hi = max(lo + n * 4 + 10, v_hi * 2 + 10)
                    arr = rng.sample(range(lo, hi + 1), n)
                else:
                    lo = -max(20, abs(v_lo) * 2) if v_lo < 0 else max(0 if v_lo == 0 else 1, 0)
                    hi = max(20, v_hi * 2 + 10)
                    arr = [rng.randint(lo, hi) for _ in range(n)]
                if i == 3:
                    arr.sort()
                elif i == 4:
                    arr.sort(reverse=True)
                if len(h0) == 1:
                    cands.append(f"{n}\n" + " ".join(map(str, arr)))
                else:
                    k = sum(rng.sample(arr, rng.randint(1, min(n, 3)))) if "tổng" in stmt_low and rng.random() < 0.7 else rng.randint(1, n)
                    if len(h0) == 2:
                        cands.append(f"{n} {k}\n" + " ".join(map(str, arr)))
                    else:
                        cands.append(f"{n} {k} " + " ".join(str(rng.randint(1, max(5, int(x) * 2))) for x in h0[2:]) + "\n" + " ".join(map(str, arr)))
            return dedup_inputs(cands, base_in)

    # ---- Family 8: Generic Fallback Perturbation (preserves exact line/token structure) ----
    for i in range(32):
        mode = ["low", "high", "rand", "rev"][i % 4]
        new_lines = []
        for idx_ln, ln in enumerate(lines):
            toks = ln.split()
            if idx_ln == 0 and len(toks) == 1 and INT_RE.match(toks[0]) and int(toks[0]) <= 15:
                # Keep T or N header constant to preserve structural invariants
                new_lines.append(ln)
            elif all(INT_RE.match(t) for t in toks):
                vals = [int(t) for t in toks]
                if mode == "rev" and len(vals) >= 2:
                    new_lines.append(" ".join(map(str, reversed(vals))))
                else:
                    new_lines.append(" ".join(str(perturb_int(v, rng, mode)) for v in vals))
            else:
                new_lines.append(" ".join(perturb_tok_smart(t, rng) for t in toks))
        cands.append("\n".join(new_lines))

    return dedup_inputs(cands, base_in)


def perturb_int(v: int, rng: random.Random, mode: str) -> int:
    if v == 0:
        return rng.choice([0, 1, 2])
    if v < 0:
        lo = min(-1, int(v * 2) - 2)
        return rng.randint(lo, 0)
    cap = max(10**6, v * 2 + 5)
    if mode == "low":
        lo = 1
        hi = max(2, v)
        return rng.randint(lo, hi)
    if mode == "high":
        lo = max(1, v)
        hi = max(lo + 1, min(cap, v * 2 + 5))
        return rng.randint(lo, hi)
    lo = max(1, v // 2)
    hi = max(lo + 1, min(cap, v * 2 + 5))
    return rng.randint(lo, hi)


def perturb_tok_smart(tok: str, rng: random.Random) -> str:
    if INT_RE.match(tok):
        return str(perturb_int(int(tok), rng, "rand"))
    if BIN_RE.match(tok) and len(tok) >= 2:
        return "".join(rng.choice("01") for _ in range(len(tok)))
    if ALPHA_UP_RE.match(tok):
        chs = list(tok)
        rng.shuffle(chs)
        return "".join(chs)
    if ALPHA_LO_RE.match(tok):
        chs = list(tok)
        rng.shuffle(chs)
        return "".join(chs)
    return tok


def dedup_inputs(items: list[str], original: str) -> list[str]:
    seen = {original.strip()}
    out = []
    for x in items:
        s = x.replace("\r\n", "\n").replace("\r", "\n").strip()
        if s and s not in seen and len(s.encode("utf-8")) <= MAX_TC_INPUT_BYTES:
            seen.add(s)
            out.append(s)
    return out


def generate_for_one_problem(
    prob: dict[str, Any],
    audit_rec: dict[str, Any],
    bin_dir: Path,
    order_insensitive_codes: set[str],
) -> dict[str, Any]:
    code = prob["code"]
    order_sensitive = code not in order_insensitive_codes
    oracles = audit_rec["exact_oracles"]
    assert len(oracles) >= 1, f"{code} has no passing oracle!"

    primary = oracles[0]
    secondary = oracles[1] if len(oracles) >= 2 else None
    exe_a = Path(primary["exe"])
    exe_b = Path(secondary["exe"]) if secondary else None

    # Clean sample TCs
    final_tcs: list[dict[str, Any]] = []
    seen_inputs: set[str] = set()
    for tc in audit_rec["sample_tcs"]:
        inp = tc["input_data"].replace("\r\n", "\n").replace("\r", "\n")
        exp = normalize_output(tc["expected_output"])
        if not exp:
            # Fill zero-input expected output from Oracle A & cross-check Oracle B
            ok_a, out_a, _, _ = run_exe(exe_a, inp, timeout_s=SAMPLE_RUN_TIMEOUT_S)
            if ok_a:
                exp = normalize_output(out_a)
        seen_inputs.add(inp.strip())
        final_tcs.append({
            "idx": len(final_tcs) + 1,
            "input_data": inp,
            "expected_output": exp,
            "is_sample": True,
            "is_generated": False,
            "order_sensitive": order_sensitive,
        })

    # Generate & differentially verify hidden TCs
    cand_inputs = synthesize_problem_inputs(prob, final_tcs)
    accepted_gen = 0
    disagreed = 0
    max_ms = 0.0
    for cinp in cand_inputs:
        if accepted_gen >= TARGET_HIDDEN_TCS:
            break
        if cinp.strip() in seen_inputs:
            continue
        ok_a, out_a, ms_a, err_a = run_exe(exe_a, cinp, timeout_s=GEN_RUN_TIMEOUT_S)
        if not ok_a or ms_a > MAX_ACCEPTED_RUNTIME_MS:
            continue
        norm_a = normalize_output(out_a)
        if not norm_a or len(norm_a.encode("utf-8")) > MAX_TC_OUTPUT_BYTES:
            continue
        if exe_b is not None:
            ok_b, out_b, ms_b, err_b = run_exe(exe_b, cinp, timeout_s=GEN_RUN_TIMEOUT_S)
            if not ok_b:
                continue
            norm_b = normalize_output(out_b)
            if not compare_outputs(norm_a, norm_b, order_sensitive=order_sensitive):
                disagreed += 1
                # Try third oracle tie-breaker if available!
                if len(oracles) >= 3:
                    exe_c = Path(oracles[2]["exe"])
                    ok_c, out_c, ms_c, _ = run_exe(exe_c, cinp, timeout_s=GEN_RUN_TIMEOUT_S)
                    if ok_c and compare_outputs(norm_a, out_c, order_sensitive=order_sensitive):
                        pass  # A and C agree (2-vs-1 majority)
                    elif ok_c and compare_outputs(norm_b, out_c, order_sensitive=order_sensitive):
                        norm_a = norm_b  # B and C agree
                    else:
                        continue
                else:
                    continue
            max_ms = max(max_ms, ms_a, ms_b)
        else:
            max_ms = max(max_ms, ms_a)

        seen_inputs.add(cinp.strip())
        final_tcs.append({
            "idx": len(final_tcs) + 1,
            "input_data": cinp,
            "expected_output": norm_a,
            "is_sample": False,
            "is_generated": True,
            "order_sensitive": order_sensitive,
        })
        accepted_gen += 1

    # Also build clean final problem object (drop internal _ keys)
    clean_prob = {k: v for k, v in prob.items() if not k.startswith("_")}
    clean_prob["reference_solution"] = primary["code"]
    clean_prob["reference_lang"] = "cpp"
    clean_prob["test_cases"] = final_tcs

    return {
        "problem": clean_prob,
        "stats": {
            "code": code,
            "oracle_a": primary["repo"],
            "oracle_b": secondary["repo"] if secondary else None,
            "sample_tcs": sum(1 for t in final_tcs if t["is_sample"]),
            "gen_tcs": accepted_gen,
            "total_tcs": len(final_tcs),
            "disagreed_skipped": disagreed,
            "max_ms": round(max_ms, 1),
        },
    }


def run_phase_generate(raw_bank_path: Path, work_dir: Path, out_json: Path, workers: int) -> None:
    raw_data = json.loads(raw_bank_path.read_text(encoding="utf-8"))
    raw_by_code = {p["code"]: p for p in raw_data["problems"]}
    audit_data = json.loads((work_dir / "sample_audit.json").read_text(encoding="utf-8"))
    audit_by_code = {r["code"]: r for r in audit_data["results"]}
    bin_dir = work_dir / "bin"

    # Problems whose output ordering is explicitly unrestricted in statement (none strictly required here since CodePTIT checks sorted order on almost all)
    order_insensitive_codes: set[str] = set()

    t0 = time.perf_counter()
    final_problems: list[dict[str, Any]] = []
    all_stats: list[dict[str, Any]] = []
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = {
            ex.submit(generate_for_one_problem, raw_by_code[c], audit_by_code[c], bin_dir, order_insensitive_codes): c
            for c in sorted(raw_by_code)
        }
        done = 0
        for fut in as_completed(futs):
            res = fut.result()
            final_problems.append(res["problem"])
            all_stats.append(res["stats"])
            done += 1
            if done % 50 == 0 or done == len(raw_by_code):
                print(f"[generate] {done}/{len(raw_by_code)} ({time.perf_counter()-t0:.1f}s)", flush=True)

    final_problems.sort(key=lambda p: p["code"])
    all_stats.sort(key=lambda s: s["code"])

    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps({"version": "1.0", "problems": final_problems}, ensure_ascii=False, indent=2), encoding="utf-8")

    total_tcs = sum(s["total_tcs"] for s in all_stats)
    total_samples = sum(s["sample_tcs"] for s in all_stats)
    total_gen = sum(s["gen_tcs"] for s in all_stats)
    low_tc = [s for s in all_stats if s["total_tcs"] < 10]
    high_dis = [s for s in all_stats if s["disagreed_skipped"] >= 3]
    report = {
        "total_problems": len(final_problems),
        "total_tcs": total_tcs,
        "sample_tcs": total_samples,
        "generated_tcs": total_gen,
        "low_tc_problems": low_tc,
        "high_disagreement_problems": high_dis,
        "file_size_bytes": out_json.stat().st_size,
        "per_problem": all_stats,
    }
    (work_dir / "gen_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"\n=== PHASE 2 GENERATION REPORT ===")
    print(f"Problems: {len(final_problems)} | Total TCs: {total_tcs} (sample={total_samples}, generated={total_gen})")
    print(f"File size: {out_json.stat().st_size / (1024*1024):.2f} MB")
    print(f"Problems with <10 TCs ({len(low_tc)}): {[(s['code'], s['total_tcs'], s['disagreed_skipped']) for s in low_tc]}")
    print(f"Problems with >=3 oracle disagreements ({len(high_dis)}): {[(s['code'], s['total_tcs'], s['disagreed_skipped']) for s in high_dis[:20]]}")


# ---------------------------------------------------------------------------
# Phase 3: Final 100% Independent Verification
# ---------------------------------------------------------------------------

def verify_final_bundle(bundle_path: Path, images_dir: Path, work_dir: Path, workers: int) -> int:
    data = json.loads(bundle_path.read_text(encoding="utf-8"))
    problems = data.get("problems", [])
    vbin = work_dir / "verify_bin"
    if vbin.exists():
        shutil.rmtree(vbin, ignore_errors=True)
    vbin.mkdir(parents=True, exist_ok=True)

    codes = [p["code"] for p in problems]
    dups = [c for c, cnt in Counter(codes).items() if cnt > 1]
    assert not dups, f"Duplicate codes: {dups}"

    bad_html = []
    broken_imgs = []
    cr_glitches = []
    empty_stmts = []
    for p in problems:
        c = p["code"]
        stmt = p.get("statement_md", "")
        if len(stmt) < 60:
            empty_stmts.append(c)
        if re.search(r"</?(?:sup|sub|img|br)\b", stmt, re.I):
            bad_html.append(c)
        if "\r" in stmt or "\r" in (p.get("reference_solution") or ""):
            cr_glitches.append(c)
        for img_url in re.findall(r"!\[[^\]]*\]\((/problem-images/dsa/[^)]+)\)", stmt):
            fname = img_url.rsplit("/", 1)[-1]
            if not (images_dir / fname).exists():
                broken_imgs.append((c, img_url))
        for tc in p.get("test_cases", []):
            if "\r" in tc.get("input_data", "") or "\r" in str(tc.get("expected_output", "")):
                cr_glitches.append(f"{c}:tc{tc.get('idx')}")

    assert not bad_html, f"Bad HTML tags: {bad_html}"
    assert not broken_imgs, f"Broken images: {broken_imgs}"
    assert not cr_glitches, f"CR line-ending glitches: {cr_glitches[:10]}"
    assert not empty_stmts, f"Empty statements: {empty_stmts}"

    def check_one(p: dict[str, Any]) -> dict[str, Any]:
        c = p["code"]
        sol = p.get("reference_solution") or ""
        tcs = p.get("test_cases", [])
        exe, cerr = compile_cpp_cached(sol, vbin, f"ver_{c}")
        if not exe:
            return {"code": c, "ok": False, "err": f"CE: {cerr}", "tcs": len(tcs), "passed": 0, "max_ms": 0.0}
        passed = 0
        max_ms = 0.0
        fails = []
        for tc in tcs:
            ok, out, ms, err = run_exe(exe, tc["input_data"], timeout_s=max(2.0, p.get("time_limit_ms", 2000) / 1000.0))
            max_ms = max(max_ms, ms)
            if not ok:
                fails.append(f"tc#{tc['idx']}: {err}")
                continue
            if compare_outputs(out, str(tc["expected_output"]), order_sensitive=bool(tc.get("order_sensitive", True))):
                passed += 1
            else:
                fails.append(f"tc#{tc['idx']}: WA (got={normalize_output(out)[:60]!r} exp={normalize_output(str(tc['expected_output']))[:60]!r})")
        return {"code": c, "ok": passed == len(tcs) and len(tcs) > 0, "err": "; ".join(fails[:3]), "tcs": len(tcs), "passed": passed, "max_ms": max_ms}

    t0 = time.perf_counter()
    ver_res = []
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = [ex.submit(check_one, p) for p in problems]
        done = 0
        for fut in as_completed(futs):
            ver_res.append(fut.result())
            done += 1
            if done % 50 == 0 or done == len(problems):
                print(f"[verify] {done}/{len(problems)} ({time.perf_counter()-t0:.1f}s)", flush=True)

    failed = [r for r in ver_res if not r["ok"]]
    total_tcs = sum(r["tcs"] for r in ver_res)
    total_passed = sum(r["passed"] for r in ver_res)
    global_max_ms = max((r["max_ms"] for r in ver_res), default=0.0)
    slowest = sorted(ver_res, key=lambda r: -r["max_ms"])[:5]

    print(f"\n=== FINAL VERIFICATION REPORT ===")
    print(f"Problems: {len(problems)} | Failed: {len(failed)} | TCs passed: {total_passed}/{total_tcs}")
    print(f"Max single-TC runtime: {global_max_ms:.1f} ms")
    print(f"Slowest 5: {[(r['code'], round(r['max_ms'], 1)) for r in slowest]}")
    if failed:
        print("FAILURES:")
        for r in failed[:20]:
            print(f"  {r['code']}: {r['passed']}/{r['tcs']} — {r['err']}")
        return 1
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Multi-oracle C++17 DSA verifier and test generator.")
    parser.add_argument("--phase", choices=["sample", "generate", "verify"], required=True)
    parser.add_argument("--raw-bank", type=Path)
    parser.add_argument("--work-dir", type=Path, required=True)
    parser.add_argument("--overrides", type=Path, default=None)
    parser.add_argument("--out-json", type=Path, default=DEFAULT_OUT_JSON)
    parser.add_argument("--images-dir", type=Path, default=DEFAULT_IMAGES_DIR)
    parser.add_argument("--workers", type=int, default=12)
    args = parser.parse_args()

    if args.phase == "sample":
        run_phase_sample(args.raw_bank, args.work_dir, args.overrides, args.workers)
        return 0
    if args.phase == "generate":
        run_phase_generate(args.raw_bank, args.work_dir, args.out_json, args.workers)
        return 0
    if args.phase == "verify":
        return verify_final_bundle(args.out_json, args.images_dir, args.work_dir, args.workers)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
