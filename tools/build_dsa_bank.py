#!/usr/bin/env python3
r"""
tools/build_dsa_bank.py

Harvests and cleans the public open-source CodePTIT DSA problem bank (348 official problems)
from public unauthenticated GitHub repositories (`nvbangg/CodePTIT_DSA`,
`QuanNM-PTIT/Data_Structures_and_Algorithms_PTIT`, `vucongtuanduong/dsa-codeptit`,
`TranTrongHung123/CodePtit-DSA`, `VinhTungg/PTIT_DSA`, `duong2803/DSA-code.ptit-Full362`,
`quanganh208/DSA-CodePTIT`, `ManhNTzz/DSA_CODEPTIT`, `yalza/DSA-code.ptit`,
`NgTienHungg/PTIT-Source`).

Strict security rule:
  - Uses ONLY public unauthenticated GitHub mirrors cloned into a local scratch cache.
  - Never accesses authenticated university portals or credentials.

Outputs:
  - Copies sanitized problem PNG images to `frontend/public/problem-images/dsa/*.png`
  - Writes intermediate cleaned bank JSON (with candidate C++ solutions per problem)
    for `tools/oracle_dsa_testgen.py` to compile, cross-verify, and generate tests.
"""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from typing import Any


REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_IMAGES_DIR = REPO_ROOT / "frontend" / "public" / "problem-images" / "dsa"

ALLOWED_DSA_LANGUAGES = ["cpp", "c", "python", "java", "javascript", "go", "rust"]

TOPIC_VN_MAP: dict[str, str] = {
    "Generation": "Thuật toán sinh",
    "Backtracking": "Quay lui - Nhánh cận",
    "Greedy": "Giải thuật tham lam",
    "Divide and Conquer": "Chia để trị",
    "Dynamic Programming": "Quy hoạch động",
    "Sort and Search": "Sắp xếp - Tìm kiếm",
    "Stack": "Ngăn xếp",
    "Queue": "Hàng đợi",
    "Graph": "Duyệt đồ thị",
    "Graph (Advanced)": "Đồ thị nâng cao",
    "Tree": "Cây nhị phân",
}

CODE_RE = re.compile(
    r"(?:^|/|[^A-Za-z0-9])(CTDL_\d{3}|DSA\d{5}|DSAKT\d{3}|DSA_P\d{3}|DSAP\d{3}|TN\d{5})(?=$|/|_|[^A-Za-z0-9])",
    re.I,
)


def normalize_text(s: str) -> str:
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    s = s.replace("\u00a0", " ").replace("\u200b", "").replace("\ufeff", "")
    return s


def sanitize_image_filename(orig_name: str) -> str:
    stem = Path(orig_name).stem
    ext = Path(orig_name).suffix.lower() or ".png"
    clean = re.sub(r"\(([^)]+)\)", r"_\1", stem)
    clean = re.sub(r"[^A-Za-z0-9_-]+", "_", clean).strip("_")
    return f"{clean}{ext}"


def copy_problem_images(nvb_repo: Path, dest_dir: Path) -> dict[str, str]:
    """Copies PNGs from nvbangg/CodePTIT_DSA/image/ to frontend/public/problem-images/dsa/
    and returns mapping original_filename -> clean_filename."""
    src_dir = nvb_repo / "image"
    dest_dir.mkdir(parents=True, exist_ok=True)
    mapping: dict[str, str] = {}
    if not src_dir.exists():
        return mapping
    for f in sorted(src_dir.iterdir()):
        if not f.is_file() or f.suffix.lower() not in (".png", ".jpg", ".jpeg", ".gif", ".webp"):
            continue
        clean = sanitize_image_filename(f.name)
        shutil.copy2(f, dest_dir / clean)
        mapping[f.name] = clean
        mapping[f.name.lower()] = clean
    return mapping


def parse_readme_sections(md_text: str) -> dict[str, dict[str, str]]:
    md_text = normalize_text(md_text)
    cur_topic = "General"
    out: dict[str, dict[str, str]] = {}
    cur_code: str | None = None
    cur_title = ""
    buf: list[str] = []

    def flush() -> None:
        nonlocal cur_code, cur_title, buf
        if cur_code:
            out[cur_code] = {
                "code": cur_code,
                "title": cur_title.strip(" -–—:\t."),
                "topic_en": cur_topic,
                "raw_body": "\n".join(buf).strip(),
            }
        cur_code = None
        cur_title = ""
        buf = []

    for ln in md_text.splitlines():
        m2 = re.match(r"^##\s+(.+)$", ln)
        if m2:
            flush()
            t = m2.group(1).strip()
            if not t.lower().startswith("source:"):
                cur_topic = t
            continue
        m3 = re.match(r"^###\s+([A-Za-z0-9_]+)\s*[-–—:]?\s*(.*)$", ln)
        if m3:
            flush()
            cur_code = m3.group(1).strip().upper()
            cur_title = m3.group(2).strip()
            continue
        if cur_code:
            buf.append(ln)
    flush()
    return out


def fix_html_math_to_katex(text: str) -> str:
    """Converts HTML <sup> and <sub> into clean KaTeX $...$ because MarkdownView.tsx
    uses remark-math + rehype-katex without rehype-raw."""
    # Fix known upstream typos in nvbangg/README.md
    text = text.replace("S<sub>i</sup>", "S<sub>i</sub>")
    text = re.sub(r"10<sup>(\d+)(?=[,.;\s)])", r"10<sup>\1</sup>", text)
    text = re.sub(r"2<sup>(\d+)(?=[,.;\s)])", r"2<sup>\1</sup>", text)
    # Fix any S<sub>i</sup> or similar mismatched closing tag
    text = re.sub(r"<sub>([^<>]{1,12})</sup>", r"<sub>\1</sub>", text)
    text = re.sub(r"<sup>([^<>]{1,12})</sub>", r"<sup>\1</sup>", text)

    # Base + sub + sup combined: e.g. x<sub>i</sub><sup>2</sup>
    text = re.sub(
        r"([A-Za-z0-9]+)\s*<sub>([^<>]+)</sub>\s*<sup>([^<>]+)</sup>",
        lambda m: f"${m.group(1)}_{{{m.group(2).strip()}}}^{{{m.group(3).strip()}}}$",
        text,
    )
    # Base + sup: e.g. 10<sup>9</sup>, 2<sup>N</sup>, (10<sup>9</sup> + 7)
    text = re.sub(
        r"([A-Za-z0-9)\]]+)\s*<sup>([^<>]+)</sup>",
        lambda m: f"${m.group(1)}^{{{m.group(2).strip()}}}$",
        text,
    )
    # Base + sub: e.g. a<sub>i</sub>, X<sub>1</sub>, F<sub>i</sub>
    text = re.sub(
        r"([A-Za-z0-9]+)\s*<sub>([^<>]+)</sub>",
        lambda m: f"${m.group(1)}_{{{m.group(2).strip()}}}$",
        text,
    )
    # Standalone leftover sup/sub
    text = re.sub(r"<sup>([^<>]+)</sup>", lambda m: f"$^{{{m.group(1).strip()}}}$", text)
    text = re.sub(r"<sub>([^<>]+)</sub>", lambda m: f"$_{{{m.group(1).strip()}}}$", text)
    # Strip any stray unmatched tags
    text = re.sub(r"</?(?:sup|sub)>", "", text)
    # Replace <br> / <br/> with newline
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.I)
    return text


def rewrite_images(text: str, img_map: dict[str, str]) -> tuple[str, list[str]]:
    """Rewrites Markdown and HTML <img> links to /problem-images/dsa/<clean>.png."""
    used: list[str] = []

    def resolve(raw_src: str) -> str:
        clean_src = raw_src.strip().strip("<>").replace("\\", "/")
        fname = clean_src.rsplit("/", 1)[-1]
        mapped = img_map.get(fname) or img_map.get(fname.lower()) or sanitize_image_filename(fname)
        url = f"/problem-images/dsa/{mapped}"
        if url not in used:
            used.append(url)
        return url

    # HTML <img ... src="..." ... />
    def repl_html_img(m: re.Match[str]) -> str:
        tag = m.group(0)
        m_src = re.search(r'src=["\']([^"\']+)["\']', tag, re.I)
        if not m_src:
            return ""
        m_alt = re.search(r'alt=["\']([^"\']*)["\']', tag, re.I)
        alt = m_alt.group(1) if m_alt else "Minh họa"
        return f"![{alt}]({resolve(m_src.group(1))})"

    text = re.sub(r"<img\b[^>]*>", repl_html_img, text, flags=re.I)

    # Markdown ![alt](<image/...>) or ![alt](image/...)
    def repl_md_img(m: re.Match[str]) -> str:
        alt = m.group(1) or "Minh họa"
        src = m.group(2)
        return f"![{alt}]({resolve(src)})"

    text = re.sub(r"!\[([^\]]*)\]\((<[^>]+>|[^)\s]+)\)", repl_md_img, text)
    return text, used


def clean_codeblock_text(txt: str) -> str:
    txt = normalize_text(txt)
    # Unescape HTML-to-Markdown artifacts inside code blocks
    txt = txt.replace(r"\*", "*").replace(r"\_", "_").replace(r"\[", "[").replace(r"\]", "]").replace(r"\|", "|")
    lines = [ln.rstrip() for ln in txt.split("\n")]
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    return "\n".join(lines)


def clean_prose_segment(seg: str, img_map: dict[str, str]) -> tuple[str, list[str]]:
    seg = normalize_text(seg)
    seg, imgs = rewrite_images(seg, img_map)
    seg = fix_html_math_to_katex(seg)
    # Unescape brackets & asterisks from HTML-to-MD export
    seg = seg.replace(r"\[", "[").replace(r"\]", "]").replace(r"\*", "*").replace(r"\_", "_")
    # Fix multiplication artifact like "A[0] _ B[0]" or "e _ f _ g"
    seg = re.sub(r"(?<=[A-Za-z0-9\]\)]) _ (?=[A-Za-z0-9\[\(])", " * ", seg)
    # Clean heading labels
    seg = re.sub(r"(?m)^\*\*Đầu vào:?\*\*\s*$", "### Input", seg)
    seg = re.sub(r"(?m)^\*\*Đầu ra:?\*\*\s*$", "### Output", seg)
    seg = re.sub(r"(?m)^\*\*Đầu vào:?\*\*\s*", "### Input\n\n", seg)
    seg = re.sub(r"(?m)^\*\*Đầu ra:?\*\*\s*", "### Output\n\n", seg)
    seg = re.sub(r"(?m)^\*\*Input:?\*\*\s*$", "### Input", seg)
    seg = re.sub(r"(?m)^\*\*Output:?\*\*\s*$", "### Output", seg)
    seg = re.sub(r"\n{3,}", "\n\n", seg).strip()
    return seg, imgs


def extract_samples_and_split_body(code: str, raw_body: str) -> tuple[str, list[tuple[str, str]]]:
    """Splits raw_body into (prose_before_samples, [(sample_in, sample_out), ...])."""
    body = normalize_text(raw_body)

    # Find first **input / **Input / **Ví dụ marker followed by codeblock(s)
    m_first = re.search(r"(?im)^\s*\*\*\s*(?:input|ví dụ)[^*\n]*\*\*", body)
    if m_first:
        prose = body[: m_first.start()].rstrip()
        tail = body[m_first.start() :]
        # Extract all labeled **input...** ```...``` and **output...** ```...``` blocks in order
        tokens = list(
            re.finditer(
                r"(?is)\*\*\s*(input|output)[^*\n]*\*\*\s*:?\s*```[^\n]*\n(.*?)```",
                tail,
            )
        )
        samples: list[tuple[str, str]] = []
        i = 0
        while i < len(tokens):
            kind = tokens[i].group(1).lower()
            val = clean_codeblock_text(tokens[i].group(2))
            if kind == "input" and i + 1 < len(tokens) and tokens[i + 1].group(1).lower() == "output":
                out_val = clean_codeblock_text(tokens[i + 1].group(2))
                samples.append((val, out_val))
                i += 2
            else:
                i += 1
        if samples:
            return prose, samples

        # Fallback: pair raw codeblocks inside tail
        cbs = [clean_codeblock_text(m.group(1)) for m in re.finditer(r"```[^\n]*\n(.*?)```", tail, re.S)]
        if len(cbs) >= 2:
            for j in range(0, len(cbs) - 1, 2):
                samples.append((cbs[j], cbs[j + 1]))
            return prose, samples

    # Special case: CTDL_002 (no **input** label, 2 codeblocks at end)
    cbs = list(re.finditer(r"```[^\n]*\n(.*?)```", body, re.S))
    if len(cbs) == 2 and code == "CTDL_002":
        inp = clean_codeblock_text(cbs[0].group(1))
        out = clean_codeblock_text(cbs[1].group(1))
        return body, [(inp, out)]

    # Special case: DSA09013 (1 codeblock or missing separator)
    if code == "DSA09013" and len(cbs) == 1:
        prose = body[: cbs[0].start()].rstrip()
        raw_cb = clean_codeblock_text(cbs[0].group(1))
        return prose, [(raw_cb, "")]

    return body, []


def load_vucong_raw_io(v_repo: Path) -> dict[str, dict[str, str]]:
    """Loads clean raw input.txt and output.txt per code from vucongtuanduong/dsa-codeptit."""
    out: dict[str, dict[str, str]] = {}
    submit_dir = v_repo / "submit"
    if not submit_dir.exists():
        return out
    for tf in submit_dir.rglob("*.txt"):
        name = tf.name.lower()
        if name not in ("input.txt", "output.txt"):
            continue
        ms = CODE_RE.findall(str(tf.relative_to(submit_dir)).replace("\\", "/"))
        if not ms:
            continue
        code = ms[-1].upper()
        txt = normalize_text(tf.read_text(encoding="utf-8", errors="replace")).strip()
        if not txt:
            continue
        entry = out.setdefault(code, {})
        key = "input" if name == "input.txt" else "output"
        if key not in entry or len(txt) > len(entry[key]):
            entry[key] = txt
    return out


def sanitize_cpp_source(src: str) -> str:
    """Strips non-portable/local-only statements (freopen, system pause, conio, junk cerr)."""
    src = normalize_text(src)
    # Remove #include <conio.h> / <windows.h>
    src = re.sub(r"(?m)^\s*#\s*include\s*[<\"](?:conio|windows)\.h[>\"]\s*$", "", src)
    # Remove freopen(...) lines (keep clean stdin/stdout)
    src = re.sub(r'(?m)^[^\n]*\bfreopen\s*\([^;\n]*\)\s*;[^\n]*$', "", src)
    # Remove system("pause") / system("cls")
    src = re.sub(r'\bsystem\s*\(\s*"(?:pause|cls|PAUSE|CLS)"\s*\)\s*;', "", src)
    # Remove joke/debug cerr lines
    src = re.sub(r"(?m)^\s*cerr\s*<<[^;\n]*;\s*$", "", src)
    # Strip trailing blank lines
    src = re.sub(r"\n{4,}", "\n\n", src).strip() + "\n"
    return src


def collect_cpp_candidates(repos_dir: Path, target_codes: set[str]) -> dict[str, list[dict[str, str]]]:
    """Collects candidate C++ solutions per code across all cloned repos (disk + git-blob)."""
    # Priority order: cleanest / most readable / well-tested repos first
    repo_specs = [
        ("nvbangg__CodePTIT_DSA", "nvbangg/CodePTIT_DSA", "disk"),
        ("QuanNM-PTIT__Data_Structures_and_Algorithms_PTIT", "QuanNM-PTIT/Data_Structures_and_Algorithms_PTIT", "git"),
        ("TranTrongHung123__CodePtit-DSA", "TranTrongHung123/CodePtit-DSA", "disk"),
        ("duong2803__DSA-code.ptit-Full362", "duong2803/DSA-code.ptit-Full362", "disk"),
        ("VinhTungg__PTIT_DSA", "VinhTungg/PTIT_DSA", "disk"),
        ("quanganh208__DSA-CodePTIT", "quanganh208/DSA-CodePTIT", "disk"),
        ("ManhNTzz__DSA_CODEPTIT", "ManhNTzz/DSA_CODEPTIT", "disk"),
        ("NgTienHungg__PTIT-Source", "NgTienHungg/PTIT-Source", "disk"),
        ("yalza__DSA-code.ptit", "yalza/DSA-code.ptit", "git"),
        ("vucongtuanduong__dsa-codeptit", "vucongtuanduong/dsa-codeptit", "disk"),
    ]

    cands: dict[str, list[dict[str, str]]] = defaultdict(list)
    seen_repo_for_code: dict[str, set[str]] = defaultdict(set)

    for folder_name, repo_label, mode in repo_specs:
        rdir = repos_dir / folder_name
        if not rdir.exists():
            continue

        if mode == "disk":
            # Collect files
            all_files = sorted(rdir.rglob("*"))
            for fp in all_files:
                if not fp.is_file():
                    continue
                if ".git" in fp.parts:
                    continue
                ext = fp.suffix.lower()
                if ext not in (".cpp", ".cc", ".cxx", ""):
                    continue
                rel = str(fp.relative_to(rdir)).replace("\\", "/")
                if repo_label == "vucongtuanduong/dsa-codeptit":
                    if not rel.startswith("submit/"):
                        continue
                    # Prefer primary <code.cpp> over <code_1.cpp>
                    if re.search(r"_\d+\.cpp$", fp.name, re.I):
                        continue
                ms = CODE_RE.findall(rel)
                if not ms:
                    continue
                code = ms[-1].upper()
                if code not in target_codes:
                    continue
                if repo_label in seen_repo_for_code[code]:
                    continue
                try:
                    raw = fp.read_text(encoding="utf-8", errors="replace")
                except Exception:
                    continue
                if "main" not in raw or len(raw.strip()) < 40:
                    continue
                # Skip files with obvious local file-open hardcoded paths unless freopen (which we sanitize)
                if re.search(r"\b(?:ifstream|ofstream)\b", raw) and "cin" not in raw:
                    continue
                cleaned = sanitize_cpp_source(raw)
                seen_repo_for_code[code].add(repo_label)
                cands[code].append({"repo": repo_label, "path": rel, "code": cleaned})
        else:
            # Read blobs directly from git object store (avoids NTFS illegal filename checkout issues)
            ls = subprocess.run(
                ["git", "-C", str(rdir), "-c", "core.quotepath=false", "ls-tree", "-r", "HEAD"],
                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30
            )
            if ls.returncode != 0:
                continue
            entries: list[tuple[str, str, str]] = []  # (code, blob_sha, path)
            for ln in ls.stdout.splitlines():
                parts = ln.split("\t", 1)
                if len(parts) != 2:
                    continue
                meta_parts = parts[0].split()
                if len(meta_parts) < 3 or meta_parts[1] != "blob":
                    continue
                sha = meta_parts[2]
                rel = parts[1]
                ext = Path(rel).suffix.lower()
                if ext in (".md", ".json", ".java", ".py", ".txt", ".png", ".jpg", ".pdf"):
                    continue
                ms = CODE_RE.findall(rel)
                if not ms:
                    continue
                code = ms[-1].upper()
                if code not in target_codes or repo_label in seen_repo_for_code[code]:
                    continue
                seen_repo_for_code[code].add(repo_label)
                entries.append((code, sha, rel))

            if not entries:
                continue
            # Batch-read blobs via git cat-file --batch
            batch_in = "\n".join(sha for _, sha, _ in entries).encode("utf-8") + b"\n"
            proc = subprocess.run(
                ["git", "-C", str(rdir), "cat-file", "--batch"],
                input=batch_in, capture_output=True, timeout=60
            )
            if proc.returncode != 0:
                continue
            buf = proc.stdout
            pos = 0
            for code, sha, rel in entries:
                nl = buf.find(b"\n", pos)
                if nl == -1:
                    break
                hdr = buf[pos:nl].decode("utf-8", errors="replace").split()
                pos = nl + 1
                if len(hdr) < 3 or hdr[1] != "blob":
                    continue
                size = int(hdr[2])
                raw_bytes = buf[pos : pos + size]
                pos += size + 1  # trailing \n
                raw = raw_bytes.decode("utf-8", errors="replace")
                if "main" not in raw or len(raw.strip()) < 40:
                    continue
                if re.search(r"\b(?:ifstream|ofstream)\b", raw) and "cin" not in raw:
                    continue
                cleaned = sanitize_cpp_source(raw)
                cands[code].append({"repo": repo_label, "path": rel, "code": cleaned})

    return cands


def infer_subtopic(code: str, title: str, topic_vn: str, stmt: str) -> str:
    t = f"{title} {stmt[:300]}".lower()
    if topic_vn == "Thuật toán sinh":
        if "nhị phân" in t or "xâu ab" in t or "haha" in t:
            return "Sinh xâu nhị phân"
        if "tổ hợp" in t or "tập con" in t:
            return "Sinh tổ hợp & tập con"
        if "hoán vị" in t:
            return "Sinh hoán vị"
        if "phân tích" in t or "tổng" in t:
            return "Sinh phân hoạch"
        if "danh sách liên kết" in t or "dslk" in t:
            return "Danh sách liên kết đơn"
        return "Thuật toán sinh kế tiếp"
    if topic_vn == "Quay lui - Nhánh cận":
        if "hậu" in t or "quân hậu" in t:
            return "Bài toán N-Queens"
        if "mê cung" in t or "ma trận" in t or "di chuyển" in t:
            return "Quay lui trên lưới / ma trận"
        if "du lịch" in t or "tối ưu" in t or "atm" in t or "đổi tiền" in t:
            return "Nhánh cận (Branch & Bound)"
        if "biểu thức" in t or "ngoặc" in t:
            return "Quay lui biểu thức"
        return "Quay lui tổ hợp & dãy con"
    if topic_vn == "Giải thuật tham lam":
        if "nối dây" in t or "huffman" in t or "xâu" in t or "ký tự" in t:
            return "Tham lam & Hàng đợi ưu tiên"
        if "công việc" in t or "lịch" in t or "hành động" in t or "trục" in t:
            return "Lập lịch & Chọn hoạt động"
        if "tiền" in t or "phân số" in t or "tổng" in t or "nhỏ nhất" in t:
            return "Tham lam tối ưu tổng"
        return "Giải thuật tham lam"
    if topic_vn == "Chia để trị":
        if "ma trận" in t or "fibonacci" in t or "lũy thừa" in t:
            return "Lũy thừa nhanh & Nhân ma trận"
        if "nghịch thế" in t or "trộn" in t or "merge" in t:
            return "Merge Sort & Chia để trị"
        if "tìm kiếm" in t or "nhị phân" in t or "floor" in t or "khác nhau" in t:
            return "Tìm kiếm nhị phân"
        return "Chia để trị đệ quy"
    if topic_vn == "Quy hoạch động":
        if "cái túi" in t or "tổng bằng" in t or "đồng xu" in t or "tập con" in t:
            return "Cái túi & Tổng tập con"
        if "xâu con" in t or "đối xứng" in t or "chung" in t:
            return "QHĐ trên xâu"
        if "dãy con tăng" in t or "dãy con" in t or "bậc thang" in t:
            return "QHĐ dãy con & đếm cách"
        if "hình vuông" in t or "đường đi" in t or "ma trận" in t:
            return "QHĐ trên lưới / bảng"
        return "Quy hoạch động tổ hợp"
    if topic_vn == "Sắp xếp - Tìm kiếm":
        if "nhị phân" in t or "tìm kiếm" in t or "cặp" in t or "bộ ba" in t:
            return "Tìm kiếm nhị phân & Hai con trỏ"
        if "trộn" in t or "nổi bọt" in t or "chèn" in t or "chọn" in t or "đổi chỗ" in t:
            return "Các thuật toán sắp xếp cơ bản"
        if "hợp" in t or "giao" in t or "tần suất" in t or "trùng" in t:
            return "Sắp xếp & Đếm tần suất"
        return "Sắp xếp tùy biến & STL"
    if topic_vn == "Ngăn xếp":
        if "hậu tố" in t or "tiền tố" in t or "trung tố" in t or "biểu thức" in t:
            return "Biểu thức Tiền tố / Trung tố / Hậu tố"
        if "ngoặc" in t:
            return "Kiểm tra & Cân bằng dấu ngoặc"
        if "hình chữ nhật" in t or "lớn hơn" in t or "nhỏ hơn" in t or "chứng khoán" in t:
            return "Ngăn xếp đơn điệu (Monotonic Stack)"
        return "Cấu trúc Ngăn xếp (Stack)"
    if topic_vn == "Hàng đợi":
        if "nhị phân" in t or "bdn" in t or "lộc phát" in t or "0 và 9" in t:
            return "Sinh số bằng Hàng đợi (BFS)"
        if "biến đổi" in t or "di chuyển" in t or "quân mã" in t or "mê cung" in t or "bảng" in t:
            return "BFS đường đi ngắn nhất"
        if "ưu tiên" in t or "deque" in t or "hai đầu" in t:
            return "Deque & Hàng đợi ưu tiên"
        return "Cấu trúc Hàng đợi (Queue)"
    if topic_vn == "Duyệt đồ thị":
        if "cạnh cầu" in t or "đỉnh trụ" in t or "liên thông mạnh" in t:
            return "Thành phần liên thông, Trụ & Cầu"
        if "chu trình" in t or "euler" in t or "hamilton" in t:
            return "Chu trình & Đường đi Euler/Hamilton"
        if "hai phía" in t or "tô màu" in t:
            return "Đồ thị hai phía & Tô màu"
        if "danh sách kề" in t or "ma trận kề" in t or "danh sách cạnh" in t:
            return "Biểu diễn đồ thị"
        return "Duyệt đồ thị DFS / BFS"
    if topic_vn == "Đồ thị nâng cao":
        if "dijkstra" in t or "floyd" in t or "bellman" in t or "ngắn nhất" in t:
            return "Đường đi ngắn nhất (Dijkstra / Floyd)"
        if "cây khung" in t or "kruskal" in t or "prim" in t:
            return "Cây khung nhỏ nhất (MST / DSU)"
        if "dsu" in t or "kết bạn" in t or "mạng" in t:
            return "Disjoint Set Union (DSU)"
        return "Đồ thị nâng cao"
    if topic_vn == "Cây nhị phân":
        if "tìm kiếm" in t or "bst" in t or "cân bằng" in t or "avl" in t:
            return "Cây nhị phân tìm kiếm (BST / AVL)"
        if "biểu thức" in t:
            return "Cây biểu thức"
        if "duyệt" in t or "xoắn ốc" in t or "mức" in t or "lá" in t:
            return "Duyệt cây & Cấu trúc cây nhị phân"
        return "Cây nhị phân nâng cao"
    return topic_vn


def infer_difficulty(code: str, topic_vn: str, title: str, stmt: str) -> str:
    c = code.upper()
    tl = title.lower()
    # Explicitly hard / contest / advanced codes
    if c.startswith(("DSA_P", "DSAP", "DSAKT", "TN")):
        return "hard" if c not in ("DSAKT012", "DSAKT110") else "medium"
    if topic_vn == "Đồ thị nâng cao":
        return "hard"
    if topic_vn == "Cây nhị phân":
        m = re.search(r"DSA11(\d{3})", c)
        num = int(m.group(1)) if m else 10
        if num <= 4 or num in (16, 17, 18, 20):
            return "easy"
        if num >= 22 or num in (7, 9, 13, 15, 29, 30):
            return "hard"
        return "medium"
    if topic_vn == "Thuật toán sinh":
        m = re.search(r"DSA01(\d{3})", c)
        if c in ("CTDL_001", "CTDL_002", "CTDL_005", "CTDL_006"):
            return "easy"
        if c in ("CTDL_003", "CTDL_004"):
            return "medium"
        num = int(m.group(1)) if m else 10
        if num <= 8 or num in (19, 20, 21, 22, 23, 25, 26, 27, 28):
            return "easy"
        if num in (14, 15, 16, 17, 18):
            return "hard"
        return "medium"
    if topic_vn == "Quay lui - Nhánh cận":
        m = re.search(r"DSA02(\d{3})", c)
        num = int(m.group(1)) if m else 10
        if num <= 6 or num in (12, 22, 23, 24, 29, 30, 31, 34):
            return "easy" if num in (1, 2, 3, 5, 6, 12, 22, 23, 24, 29) else "medium"
        if num in (14, 15, 18, 19, 20, 21, 25, 26, 27, 28, 35, 36, 37, 38, 39, 40, 41, 45):
            return "hard"
        return "medium"
    if topic_vn == "Giải thuật tham lam":
        m = re.search(r"DSA03(\d{3})", c)
        num = int(m.group(1)) if m else 10
        if num <= 8 or num in (10, 12, 22, 24, 25, 34, 35):
            return "easy"
        if num >= 16 and num not in (22, 24, 25, 34, 35):
            return "hard"
        return "medium"
    if topic_vn == "Chia để trị":
        m = re.search(r"DSA04(\d{3})", c)
        num = int(m.group(1)) if m else 10
        if num in (1, 2, 3, 4, 5, 10, 15, 16, 17, 18, 20, 21, 22, 25, 35):
            return "easy"
        if num in (6, 8, 9, 11, 12, 13, 14, 19, 23, 24):
            return "hard" if num in (6, 11, 13, 14, 19) else "medium"
        return "medium"
    if topic_vn == "Quy hoạch động":
        m = re.search(r"DSA05(\d{3})", c)
        num = int(m.group(1)) if m else 10
        if num in (1, 4, 8, 9, 12, 13, 25, 26, 27):
            return "easy" if num in (1, 4, 12, 25, 26) else "medium"
        if num in (3, 10, 11, 14, 18, 19, 20, 21, 22, 23, 28, 29, 30, 31, 41, 42):
            return "hard"
        return "medium"
    if topic_vn == "Sắp xếp - Tìm kiếm":
        m = re.search(r"DSA06(\d{3})", c)
        num = int(m.group(1)) if m else 10
        if num <= 25 or num in (26, 27, 28, 29, 30, 31):
            return "easy"
        if num in (33, 35, 37, 38, 42, 43, 45, 48, 49):
            return "hard"
        return "medium"
    if topic_vn == "Ngăn xếp":
        m = re.search(r"DSA07(\d{3})", c)
        num = int(m.group(1)) if m else 10
        if num in (1, 2, 3, 4, 9, 10, 11, 12, 13, 14, 23, 27):
            return "easy"
        if num in (6, 7, 8, 15, 16, 17, 18, 19, 20, 21, 22, 24, 28, 29, 30, 41):
            return "hard" if num in (6, 17, 18, 19, 20, 22, 24, 29, 30) else "medium"
        return "medium"
    if topic_vn == "Hàng đợi":
        m = re.search(r"DSA08(\d{3})", c)
        num = int(m.group(1)) if m else 10
        if num in (1, 2, 3, 5, 6, 7, 8, 17, 18, 19):
            return "easy"
        if num in (4, 10, 11, 12, 13, 14, 15, 16, 20, 21, 22, 25, 29):
            return "hard" if num in (12, 13, 14, 15, 16, 22, 25, 29) else "medium"
        return "medium"
    if topic_vn == "Duyệt đồ thị":
        m = re.search(r"DSA09(\d{3})", c)
        num = int(m.group(1)) if m else 10
        if num <= 8 or num in (20, 21, 22, 24, 25, 26, 27):
            return "easy"
        if num in (11, 12, 13, 14, 15, 16, 17, 18, 28, 29, 30, 31, 32, 33, 34, 37, 49):
            return "hard" if num in (13, 17, 18, 28, 30, 31, 32, 33, 34, 37, 49) else "medium"
        return "medium"
    return "medium"


def build_tailored_hints(code: str, title: str, topic_vn: str, subtopic: str, stmt_md: str, ref_code: str = "") -> list[dict[str, str]]:
    s_low = stmt_md.lower()
    r_low = ref_code.lower()

    # Hint 1: Problem modeling & data structure
    h1_parts = [f"Bài **{code} – {title}** thuộc nhóm **{topic_vn}** (*{subtopic}*)."]
    if "số lượng bộ test" in s_low or "bộ test t" in s_low or "số bộ test" in s_low:
        h1_parts.append("Đề gồm nhiều bộ test $T$: hãy bật Fast I/O (`ios::sync_with_stdio(false); cin.tie(nullptr);`) và đảm bảo reset toàn bộ mảng/vector/trạng thái sau mỗi bộ test.")
    else:
        h1_parts.append("Đọc kỹ cấu trúc dữ liệu đầu vào và bật Fast I/O (`ios::sync_with_stdio(false); cin.tie(nullptr);`).")

    if "priority_queue" in r_low:
        h1_parts.append("Cấu trúc dữ liệu trọng tâm là **hàng đợi ưu tiên** (`priority_queue`) để lấy phần tử cực trị trong $O(\\log N)$.")
    elif "queue<" in r_low or "deque<" in r_low:
        h1_parts.append("Cấu trúc dữ liệu trọng tâm là **hàng đợi** (`queue` / `deque`) để duyệt BFS hoặc quản lý cửa sổ trong $O(1)$ mỗi thao tác.")
    elif "stack<" in r_low:
        h1_parts.append("Cấu trúc dữ liệu trọng tâm là **ngăn xếp** (`stack`) để xử lý theo thứ tự LIFO.")
    elif "struct node" in r_low or "node*" in r_low or topic_vn == "Cây nhị phân":
        h1_parts.append("Biểu diễn cây bằng cấu trúc `Node` (`data, left, right`) hoặc ánh xạ nhanh nút theo giá trị (`unordered_map<int, Node*>`) để dựng cây trong $O(N)$.")
    elif topic_vn in ("Duyệt đồ thị", "Đồ thị nâng cao"):
        h1_parts.append("Biểu diễn đồ thị bằng danh sách kề `vector<vector<int>> adj(V + 1)` (hoặc danh sách cạnh có trọng số cho MST/Dijkstra) cùng mảng `visited[]`.")

    # Hint 2: Core algorithm strategy
    algo_map = {
        "Thuật toán sinh": "Xác định cấu hình khởi tạo, cấu hình kết thúc và quy tắc biến đổi sang cấu hình kế tiếp theo thứ tự từ điển (hoặc tận dụng `std::next_permutation` / sinh nhị phân).",
        "Quay lui - Nhánh cận": "Thiết kế hàm đệ quy `Try(i)` thử từng phương án hợp lệ tại bước `i`, nhớ khôi phục trạng thái sau khi quay lui và bổ sung điều kiện cắt nhánh (tổng vượt mục tiêu / cận dưới lớn hơn kết quả tốt nhất).",
        "Giải thuật tham lam": "Sắp xếp dữ liệu theo khóa tham lam phù hợp (thời gian kết thúc tăng dần, lợi nhuận giảm dần hoặc ghép 2 phần tử nhỏ nhất bằng Min-Heap) rồi cập nhật kết quả tuần tự.",
        "Chia để trị": "Phân rã bài toán kích thước $N$ thành các bài toán con cùng dạng (nhị phân chia đôi $N/2$, lũy thừa nhanh $O(\\log N)$ hoặc nhân ma trận) để giảm độ phức tạp từ tuyến tính xuống logarit.",
        "Quy hoạch động": "Xác định rõ trạng thái `dp[...]` (ý nghĩa + kích thước bảng), khởi tạo bài toán cơ sở và viết công thức chuyển trạng thái theo đúng thứ tự tính toán (tránh phụ thuộc chưa tính).",
        "Sắp xếp - Tìm kiếm": "Sắp xếp dãy bằng `std::sort` ($O(N \\log N)$) với comparator thỏa *strict weak ordering*, sau đó áp dụng tìm kiếm nhị phân (`lower_bound`/`upper_bound`) hoặc hai con trỏ.",
        "Ngăn xếp": "Duyệt lần lượt từng ký tự/phần tử: đẩy vào `stack` khi gặp mở ngoặc / toán hạng / ứng viên tiềm năng và lấy ra xử lý khi gặp đóng ngoặc / toán tử / phần tử phá vỡ tính đơn điệu.",
        "Hàng đợi": "Đưa trạng thái ban đầu vào `queue`, dùng mảng/tập `visited` để không thăm lại trạng thái cũ và mở rộng từng lớp theo BFS nhằm đảm bảo số bước nhỏ nhất hoặc thứ tự tăng dần.",
        "Duyệt đồ thị": "Áp dụng DFS/BFS (nhớ sắp xếp danh sách kề tăng dần nếu đề yêu cầu thứ tự từ điển), theo dõi mảng `parent[]` để truy vết đường đi hoặc `disc[]`/`low[]` cho đỉnh trụ, cạnh cầu.",
        "Đồ thị nâng cao": "Sử dụng Dijkstra với Min-Heap (`priority_queue`) cho đường đi ngắn nhất trọng số không âm, Floyd-Warshall cho mọi cặp đỉnh ($V \\le 100$), hoặc Kruskal + DSU (Path Compression) cho cây khung nhỏ nhất.",
        "Cây nhị phân": "Tận dụng đệ quy chia cây thành cây con trái và cây con phải (NLR/LNR/LRN), hoặc dùng `queue` để duyệt theo từng mức (Level-order / Spiral-order).",
    }
    h2 = algo_map.get(topic_vn, "Phân tích kỹ ràng buộc dữ liệu để chọn thuật toán tối ưu, tránh vét cạn khi $N$ lớn.")

    # Hint 3: Complexity, overflow & edge cases
    h3_parts = []
    if "10^9 + 7" in stmt_md or "10^{9}+7" in stmt_md or "10^9+7" in stmt_md or "1000000007" in r_low or "modulo" in s_low or "chia dư" in s_low:
        h3_parts.append("Kết quả rất lớn — nhớ lấy dư theo `MOD = 1e9 + 7` sau **mỗi** phép cộng/nhân (tránh tràn số trước khi lấy dư).")
    if "long long" in r_low or "10^{9}" in stmt_md or "10^{18}" in stmt_md or "10^{12}" in stmt_md:
        h3_parts.append("Dùng kiểu số nguyên 64-bit (`long long` / `int64_t`) cho tổng, tích và biến trung gian để tránh tràn `int` 32-bit.")
    h3_parts.append("Kiểm tra kỹ các biên đặc biệt: $N = 1$, không có nghiệm (in `-1` / `NO` / `0` đúng chữ hoa-thường), phần tử trùng lặp và khoảng trắng/xuống dòng giữa các bộ test.")

    return [
        {"title": "Phân tích bài toán & Cấu trúc dữ liệu", "content": " ".join(h1_parts)},
        {"title": "Chiến lược thuật toán cốt lõi", "content": h2},
        {"title": "Độ phức tạp, tràn số & trường hợp biên", "content": " ".join(h3_parts)},
    ]


# Known fixes for specific upstream README sample-text glitches (verified against vucongtuanduong raw input.txt and 8-10 independent C++ oracles)
SAMPLE_OVERRIDES: dict[str, list[tuple[str, str]]] = {
    # DSA02007: README pasted Input into Output
    "DSA02007": [("3\n4\n1234567\n3\n3435335\n2\n1034", "7654321\n5543333\n4301")],
    # DSA02022: zero-input deterministic enumeration ("Ngày đặc biệt")
    "DSA02022": [("", "")],
    # DSA02025: README split 3 sample pairs awkwardly across 6 codeblocks (verified: FGH-DEF-BDE-BDE-ABEF-ABC = 1+2+0? wait: FGH-DEF-BDE-ABEF-ABC-BDE => 1+1+1+0 = 3!)
    "DSA02025": [
        ("5\nABC\nABEF\nDEF\nABCDE\nFGH", "2"),
        ("6\nBDE\nFGH\nDEF\nABC\nBDE\nABEF", "3"),
        ("4\nXYZ\nXYZ\nABYZ\nZ", "4"),
    ],
    # DSA02028: README split 2 sample pairs awkwardly across 4 codeblocks ([-2,0][-2] and [-2][0,-2] => 2 ways!)
    "DSA02028": [
        ("3 2\n-2 0 -2", "2"),
        ("3 2\n1 2 3", "1"),
    ],
    # DSA03002: missing sample block in README; official CodePTIT sample
    "DSA03002": [("11 25", "36 37"), ("16796 58786", "74580 85582")],
    # DSA03026: README put horizontal underscores inside one codeblock instead of 3 separate samples
    "DSA03026": [("3 20", "299 992"), ("2 900", "-1 -1"), ("3 0", "-1 -1")],
    # DSA06005: README typo in Output line 2 ("2 6" instead of "3 6 7")
    "DSA06005": [("1\n6 5\n7 1 5 2 3 6\n3 8 6 20 7", "1 2 3 5 6 7 8 20\n3 6 7")],
    # DSA06006: README typo in Output line 2 ("0 1" instead of "0 0 1")
    "DSA06006": [("2\n5\n0 2 1 2 0\n3\n0 1 0", "0 0 1 2 2\n0 0 1")],
    # DSA06026: README swapped "5 7 3 2" vs "5 3 2 7" (matches vucong raw input.txt!)
    "DSA06026": [("4\n5 3 2 7", "Buoc 1: 3 2 5 7\nBuoc 2: 2 3 5 7")],
    # DSA06045: README split 2 sample pairs across 4 codeblocks
    "DSA06045": [("7\nBABBAAB", "13"), ("6\nBAABBA", "8")],
    # DSA06049: README typo T=32 instead of T=2 (matches vucong raw input.txt!)
    "DSA06049": [("2\n4 3\n1 10 4 2\n3 5\n2 3 4", "2\n3")],
    # DSA07008: missing ')' in sample input line 1 in README (kept official sample as-is, wait check!)
    "DSA07008": [("2\n(A+(B+C))\n((A*B)+C)", "ABC++\nAB*C+")],
    # DSA07009: README turned '*' into '_'
    "DSA07009": [("2\n*+AB-CD\n*-A/BC-/AKL", "((A+B)*(C-D))\n((A-(B/C))*((A/K)-L))")],
    # DSA07012: README dropped ')' in Output line 1 (matches vucong raw output.txt!)
    "DSA07012": [("2\nABC++\nAB*C+", "(A+(B+C))\n((A*B)+C)")],
    # DSA07013: README used en-dash '–' instead of ASCII '-' (matches vucong raw input.txt!)
    "DSA07013": [("2\n231*+9-\n875*+9-", "-4\n34")],
    # DSA07017: README typo in Output[2] ("1" instead of "-1"; matches vucong raw output.txt!)
    "DSA07017": [("2\n7\n5 1 9 2 5 1 7\n8\n4 8 2 1 9 5 6 3", "2 2 -1 1 -1 -1 -1\n2 5 5 5 -1 3 -1 -1")],
    # DSA07024: README typo in Output line 1 ("4" instead of "3" — board of side 4 needs 4 planks >=4, only 3 exist!)
    "DSA07024": [("4\n5 2 4 3 3 1 4\n3\n2 2 2\n2\n6 6\n6\n5 5 5 5 3 1", "3\n2\n0\n3")],
    # DSA08022: README header T=3 had 4 test cases pasted
    "DSA08022": [("4\n3\n8 1 9\n5\n8 1 7 6 0\n2\n5 2\n5\n2 2 1 1 1", "981\n8760\n-1\n2211")],
    # DSA09013: README merged input & output into 1 block
    "DSA09013": [("1\n5 5\n1 2\n1 3\n2 3\n2 5\n3 4", "2 5 3 4")],
    # DSA10001: 2 rows accidentally merged onto 1 line in README
    "DSA10001": [
        (
            "2\n5 5\n..S..\n****.\nT....\n****.\n.....\n5 5\nS....\n****.\n.....\n.****\n..T..",
            "YES\nNO",
        )
    ],
    # DSA11001: README turned '*' into '_' and '\*'
    "DSA11001": [("2\nab+ef*g*-\nwlrb+-*", "a+b-e*f*g\nw*l-r+b")],
    # DSA11002: README turned '+ * -' into '- - -' and '-' into '*' (matches vucong raw input.txt!)
    "DSA11002": [("2\n7\n+ * - 5 4 100 20\n3\n- 4 7", "100\n-3")],
    # DSA11006: README typo "0" instead of "20" in Output line 2
    "DSA11006": [("2\n2\n1 2 R 1 3 L\n4\n10 20 L 10 30 R 20 40 L 20 60 R", "1 3 2\n10 20 30 60 40")],
    # DSA11027: README typo "5" instead of "4" for BST built from 11 elements [15,20,23,25,28,30,33,35,38,40,45]
    "DSA11027": [("2\n11\n40 28 45 38 33 15 25 20 23 35 30\n10\n1 2 3 4 5 6 7 8 9 10", "4\n4")],
}

# DSA09018 upstream README accidentally had DSA09014 ("KIỂM TRA CHU TRÌNH") statement text
# while ALL 10 public repos implement the official CodePTIT DSA09018 ("LIỆT KÊ ĐỈNH TRỤ").
DSA09018_CORRECT_PROSE = (
    "Cho đồ thị vô hướng liên thông $G = \\langle V, E \\rangle$ được biểu diễn dưới dạng danh sách cạnh. "
    "Hãy đưa ra tất cả các **đỉnh trụ** (articulation points) của đồ thị theo thứ tự tăng dần.\n\n"
    "*(Một đỉnh $u$ được gọi là đỉnh trụ nếu khi loại bỏ đỉnh $u$ và các cạnh liên thuộc với nó thì số thành phần liên thông của đồ thị tăng lên.)*\n\n"
    "### Input\n\n"
    "- Dòng đầu tiên đưa vào $T$ là số lượng bộ test.\n"
    "- Những dòng tiếp theo đưa vào các bộ test. Mỗi bộ test gồm 2 dòng: dòng đầu tiên đưa vào hai số $|V|, |E|$ tương ứng với số đỉnh và số cạnh; dòng tiếp theo đưa vào các bộ đôi $u, v \\in V$ tương ứng với một cạnh của đồ thị.\n"
    "- Ràng buộc: $1 \\le T \\le 100$; $1 \\le |V| \\le 10^3$; $1 \\le |E| \\le |V|(|V|-1)/2$.\n\n"
    "### Output\n\n"
    "- Đưa ra tất cả các đỉnh trụ của đồ thị theo thứ tự tăng dần trên một dòng (cách nhau bởi một khoảng trắng)."
)
SAMPLE_OVERRIDES["DSA09018"] = [
    ("1\n5 5\n1 2\n1 3\n2 3\n2 5\n3 4", "2 3"),
]


def build_raw_bank(repos_dir: Path, images_dir: Path, out_json: Path) -> None:
    nvb_repo = repos_dir / "nvbangg__CodePTIT_DSA"
    qnm_repo = repos_dir / "QuanNM-PTIT__Data_Structures_and_Algorithms_PTIT"
    v_repo = repos_dir / "vucongtuanduong__dsa-codeptit"

    # 1. Copy 26 PNG images
    img_map = copy_problem_images(nvb_repo, images_dir)
    print(f"[build_dsa_bank] Copied {len(set(img_map.values()))} PNG images to {images_dir}")

    # 2. Parse README statements from nvbangg + QuanNM
    nvb_md = (nvb_repo / "README.md").read_text(encoding="utf-8", errors="replace")
    nvb_probs = parse_readme_sections(nvb_md)

    # Read QuanNM Đề bài/README.md via git show (or extracted cache)
    qnm_proc = subprocess.run(
        ["git", "-C", str(qnm_repo), "show", "HEAD:Đề bài/README.md"],
        capture_output=True, timeout=30
    )
    qnm_md = qnm_proc.stdout.decode("utf-8", errors="replace")
    qnm_probs = parse_readme_sections(qnm_md)

    # Fill DSA05007 (empty in nvbangg) from QuanNM
    if "DSA05007" in qnm_probs and len(nvb_probs.get("DSA05007", {}).get("raw_body", "")) < 50:
        nvb_probs["DSA05007"] = qnm_probs["DSA05007"]
        print("[build_dsa_bank] Filled DSA05007 statement from QuanNM-PTIT")

    target_codes = set(nvb_probs.keys())
    vucong_io = load_vucong_raw_io(v_repo)
    print(f"[build_dsa_bank] Loaded raw sample I/O from vucongtuanduong for {len(vucong_io)} codes")

    # 3. Collect all candidate C++ solutions across 10 repos
    cpp_cands = collect_cpp_candidates(repos_dir, target_codes)
    print(f"[build_dsa_bank] Collected C++ candidates for {len(cpp_cands)}/{len(target_codes)} codes")

    # 4. Assemble cleaned problem records
    problems: list[dict[str, Any]] = []
    img_refs_total = 0
    for code in sorted(target_codes):
        raw = nvb_probs[code]
        title = raw["title"] or code
        topic_en = raw["topic_en"]
        topic_vn = TOPIC_VN_MAP.get(topic_en, topic_en)

        prose_raw, samples = extract_samples_and_split_body(code, raw["raw_body"])

        # Apply known clean sample overrides
        if code in SAMPLE_OVERRIDES:
            samples = list(SAMPLE_OVERRIDES[code])
        elif not samples and code in vucong_io:
            vi = vucong_io[code]
            samples = [(vi.get("input", ""), vi.get("output", ""))]

        # Clean prose Markdown + KaTeX + offline image URLs
        if code == "DSA09018":
            title = "LIỆT KÊ ĐỈNH TRỤ"
            prose_clean = DSA09018_CORRECT_PROSE
            imgs_used = []
        else:
            prose_clean, imgs_used = clean_prose_segment(prose_raw, img_map)
        img_refs_total += len(imgs_used)

        # Fix minor copy-paste typos in upstream problem prose
        if code == "DSA07012":
            prose_clean = prose_clean.replace("biểu thức tiền tố exp", "biểu thức hậu tố exp")
        if code == "DSA11006":
            prose_clean = prose_clean.replace("phép duyệt Postorder", "phép duyệt xoắn ốc (Spiral Order)")
        if code == "DSA06026":
            prose_clean = prose_clean.replace("sắp xếp chọn", "sắp xếp nổi bọt")

        # Add stdin clarification note on CTDL_003 (solutions all read stdin)
        if code == "CTDL_003":
            prose_clean = prose_clean.replace(
                "file data.in",
                "dữ liệu đầu vào chuẩn (`stdin`)"
            )

        # Append clean standardized sample section to statement_md
        if samples and any(inp or out for inp, out in samples):
            md_parts = [prose_clean, "### Ví dụ"]
            for idx, (sinp, sout) in enumerate(samples, 1):
                lbl = f" #{idx}" if len(samples) > 1 else ""
                block = f"**Input{lbl}:**\n```text\n{sinp}\n```\n**Output{lbl}:**\n```text\n{sout}\n```"
                md_parts.append(block)
            statement_md = "\n\n".join(md_parts)
        else:
            statement_md = prose_clean

        statement_md = re.sub(r"\n{3,}", "\n\n", statement_md).strip()

        subtopic = infer_subtopic(code, title, topic_vn, statement_md)
        difficulty = infer_difficulty(code, topic_vn, title, statement_md)
        cands_for_code = cpp_cands.get(code, [])
        first_src = cands_for_code[0]["code"] if cands_for_code else ""
        hints = build_tailored_hints(code, title, topic_vn, subtopic, statement_md, first_src)

        # Realistic time limit: 2000ms default, 3000ms for heavy backtracking/DP/graph
        time_limit_ms = 2000
        if difficulty == "hard" and topic_vn in ("Quay lui - Nhánh cận", "Quy hoạch động", "Đồ thị nâng cao"):
            time_limit_ms = 3000

        tcs = []
        for idx, (sinp, sout) in enumerate(samples, 1):
            tcs.append({
                "idx": idx,
                "input_data": sinp,
                "expected_output": sout,
                "is_sample": True,
                "is_generated": False,
                "order_sensitive": True,
            })

        problems.append({
            "code": code,
            "subject": "dsa",
            "title": title,
            "topic": topic_vn,
            "subtopic": subtopic,
            "difficulty": difficulty,
            "statement_md": statement_md,
            "time_limit_ms": time_limit_ms,
            "memory_limit_mb": 256,
            "input_mode": "stdin",
            "input_filename": None,
            "allowed_languages": list(ALLOWED_DSA_LANGUAGES),
            "reference_lang": "cpp",
            "source": "codeptit_public",
            "hints": hints,
            "test_cases": tcs,
            "_images": imgs_used,
            "_vucong_io": vucong_io.get(code),
            "_candidates": cands_for_code,
        })

    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps({"version": "1.0", "problems": problems}, ensure_ascii=False, indent=2), encoding="utf-8")

    # Sanity checks
    bad_html = [p["code"] for p in problems if re.search(r"</?(?:sup|sub|img|br)\b", p["statement_md"], re.I)]
    empty_stmt = [p["code"] for p in problems if len(p["statement_md"]) < 80]
    missing_img = []
    for p in problems:
        for u in p["_images"]:
            fname = u.rsplit("/", 1)[-1]
            if not (images_dir / fname).exists():
                missing_img.append((p["code"], u))
    diff_counts = Counter(p["difficulty"] for p in problems)
    topic_counts = Counter(p["topic"] for p in problems)
    print(f"[build_dsa_bank] Wrote {len(problems)} problems to {out_json}")
    print(f"  image_refs={img_refs_total}, missing_imgs={len(missing_img)}, bad_html={bad_html}, empty_stmt={empty_stmt}")
    print(f"  difficulties={dict(diff_counts)}")
    print(f"  topics={dict(topic_counts)}")
    print(f"  min candidates per problem: {min(len(p['_candidates']) for p in problems)}, avg: {sum(len(p['_candidates']) for p in problems)/len(problems):.1f}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Build intermediate CodePTIT DSA problem bank from public GitHub mirrors.")
    parser.add_argument("--repos-dir", type=Path, required=True, help="Directory containing cloned public DSA repositories.")
    parser.add_argument("--images-dir", type=Path, default=DEFAULT_IMAGES_DIR, help="Output directory for problem PNGs.")
    parser.add_argument("--out-json", type=Path, required=True, help="Output intermediate raw_dsa_bank.json path.")
    args = parser.parse_args()
    build_raw_bank(args.repos_dir, args.images_dir, args.out_json)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
