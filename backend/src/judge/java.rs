use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use regex::Regex;
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

use crate::judge::win_limits::WinJobObject;
use crate::judge::{
    aggregate_verdict, b64_decode, b64_encode, compare_outputs, run_command_with_limits,
    sanitize_sandbox_filename, sanitize_sandbox_rel_path, JudgeOptions, JudgeTestInput,
    TempSandboxDir, MAX_OUTPUT_BYTES,
};
use crate::models::{JudgeRunResponse, TestCaseRunResult};

#[derive(Debug, Clone)]
pub struct JavaSourceInfo {
    pub package_name: Option<String>,
    pub file_class_name: String,
    pub main_class_name: String,
    pub public_class_name: Option<String>,
    pub has_main: bool,
    pub top_level_types: Vec<String>,
    pub top_level_type_spans: Vec<(String, usize, usize)>,
}

/// Replace Java comments and string/char literals with ASCII spaces while preserving
/// exact byte offsets and newlines so spans map 1:1 back to `src`.
fn mask_java_comments_and_strings(src: &str) -> String {
    let bytes = src.as_bytes();
    let len = bytes.len();
    let mut out = Vec::with_capacity(len);
    let mut i = 0;
    while i < len {
        if i + 1 < len && bytes[i] == b'/' && bytes[i + 1] == b'/' {
            out.push(b' ');
            out.push(b' ');
            i += 2;
            while i < len && bytes[i] != b'\n' {
                out.push(b' ');
                i += 1;
            }
        } else if i + 1 < len && bytes[i] == b'/' && bytes[i + 1] == b'*' {
            out.push(b' ');
            out.push(b' ');
            i += 2;
            while i < len {
                if i + 1 < len && bytes[i] == b'*' && bytes[i + 1] == b'/' {
                    out.push(b' ');
                    out.push(b' ');
                    i += 2;
                    break;
                }
                out.push(if bytes[i] == b'\n' { b'\n' } else { b' ' });
                i += 1;
            }
        } else if i + 2 < len && bytes[i] == b'"' && bytes[i + 1] == b'"' && bytes[i + 2] == b'"' {
            out.extend_from_slice(b"   ");
            i += 3;
            while i < len {
                if i + 2 < len && bytes[i] == b'"' && bytes[i + 1] == b'"' && bytes[i + 2] == b'"'
                {
                    out.extend_from_slice(b"   ");
                    i += 3;
                    break;
                }
                if bytes[i] == b'\\' && i + 1 < len {
                    out.push(b' ');
                    out.push(if bytes[i + 1] == b'\n' { b'\n' } else { b' ' });
                    i += 2;
                } else {
                    out.push(if bytes[i] == b'\n' { b'\n' } else { b' ' });
                    i += 1;
                }
            }
        } else if bytes[i] == b'"' {
            out.push(b' ');
            i += 1;
            while i < len {
                if bytes[i] == b'"' {
                    out.push(b' ');
                    i += 1;
                    break;
                }
                if bytes[i] == b'\n' {
                    out.push(b'\n');
                    i += 1;
                    break;
                }
                if bytes[i] == b'\\' && i + 1 < len {
                    out.push(b' ');
                    out.push(if bytes[i + 1] == b'\n' { b'\n' } else { b' ' });
                    i += 2;
                } else {
                    out.push(b' ');
                    i += 1;
                }
            }
        } else if bytes[i] == b'\'' {
            out.push(b' ');
            i += 1;
            while i < len {
                if bytes[i] == b'\'' {
                    out.push(b' ');
                    i += 1;
                    break;
                }
                if bytes[i] == b'\n' {
                    out.push(b'\n');
                    i += 1;
                    break;
                }
                if bytes[i] == b'\\' && i + 1 < len {
                    out.push(b' ');
                    out.push(if bytes[i + 1] == b'\n' { b'\n' } else { b' ' });
                    i += 2;
                } else {
                    out.push(b' ');
                    i += 1;
                }
            }
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).to_string())
}

fn find_java_decl_start(masked: &str, keyword_pos: usize) -> usize {
    let bytes = masked.as_bytes();
    let mut start = keyword_pos;
    loop {
        let mut ws = start;
        while ws > 0 && bytes[ws - 1].is_ascii_whitespace() {
            ws -= 1;
        }
        let mut tok_start = ws;
        while tok_start > 0
            && (bytes[tok_start - 1].is_ascii_alphanumeric()
                || bytes[tok_start - 1] == b'_'
                || bytes[tok_start - 1] == b'-')
        {
            tok_start -= 1;
        }
        if tok_start == ws {
            break;
        }
        let tok = &masked[tok_start..ws];
        let is_mod = matches!(
            tok,
            "public"
                | "protected"
                | "private"
                | "abstract"
                | "final"
                | "static"
                | "strictfp"
                | "sealed"
                | "non-sealed"
        );
        if is_mod {
            start = tok_start;
        } else {
            break;
        }
    }
    start
}

pub fn inspect_java_source(src: &str) -> JavaSourceInfo {
    let cleaned = mask_java_comments_and_strings(src);

    let pkg_re = Regex::new(r"(?m)^\s*package\s+([A-Za-z_][A-Za-z0-9_.]*)\s*;").unwrap();
    let package_name = pkg_re
        .captures(&cleaned)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string());

    let public_type_re = Regex::new(
        r"\bpublic\s+(?:(?:final|abstract|sealed|non-sealed|strictfp)\s+)*(?:class|interface|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)\b",
    )
    .unwrap();
    let public_class_name = public_type_re
        .captures(&cleaned)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string());

    // Find all top-level type declarations at brace depth 0 and detect which contains main()
    let type_decl_re = Regex::new(
        r"\b(?:class|interface|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)\b",
    )
    .unwrap();
    let main_re = Regex::new(
        r"\b(?:public\s+(?:final\s+|synchronized\s+)*static|static\s+(?:final\s+|synchronized\s+)*public)\s+(?:final\s+|synchronized\s+)*void\s+main\s*\(",
    )
    .unwrap();

    let mut top_level_classes: Vec<(String, usize, usize, usize)> = Vec::new();
    let mut depth: i32 = 0;
    let mut paren_depth: i32 = 0;
    let chars: Vec<(usize, char)> = cleaned.char_indices().collect();
    let cleaned_bytes = cleaned.as_bytes();
    let mut idx = 0;
    while idx < chars.len() {
        let (byte_pos, ch) = chars[idx];
        if depth == 0 && paren_depth == 0 {
            let preceded_by_dot = byte_pos > 0 && cleaned_bytes[byte_pos - 1] == b'.';
            if !preceded_by_dot {
                if let Some(m) = type_decl_re.find_at(&cleaned, byte_pos) {
                    if m.start() == byte_pos {
                        if let Some(cap) = type_decl_re.captures(&cleaned[byte_pos..]) {
                            let name = cap[1].to_string();
                            let decl_start = find_java_decl_start(&cleaned, byte_pos);
                            // Advance to opening brace of this type
                            let mut j = idx;
                            while j < chars.len() && chars[j].1 != '{' {
                                j += 1;
                            }
                            if j < chars.len() {
                                let start_body = chars[j].0;
                                let mut d = 0i32;
                                let mut k = j;
                                while k < chars.len() {
                                    if chars[k].1 == '{' {
                                        d += 1;
                                    } else if chars[k].1 == '}' {
                                        d -= 1;
                                        if d == 0 {
                                            let end_body = chars[k].0;
                                            top_level_classes.push((
                                                name,
                                                decl_start,
                                                start_body,
                                                end_body,
                                            ));
                                            idx = k;
                                            break;
                                        }
                                    }
                                    k += 1;
                                }
                            }
                        }
                    }
                }
            }
        }
        match ch {
            '{' => depth += 1,
            '}' => depth = (depth - 1).max(0),
            '(' => paren_depth += 1,
            ')' => paren_depth = (paren_depth - 1).max(0),
            _ => {}
        }
        idx += 1;
    }

    let class_with_main = top_level_classes
        .iter()
        .find(|(_, _, start, end)| main_re.is_match(&cleaned[*start..=*end]))
        .map(|(name, _, _, _)| name.clone());

    let has_main = class_with_main.is_some() || main_re.is_match(&cleaned);
    let top_level_types: Vec<String> = top_level_classes
        .iter()
        .map(|(n, _, _, _)| n.clone())
        .collect();
    let top_level_type_spans: Vec<(String, usize, usize)> = top_level_classes
        .iter()
        .map(|(n, decl_start, _, end_body)| (n.clone(), *decl_start, *end_body + 1))
        .collect();

    let first_class = top_level_types.first().cloned();

    let main_class_name = class_with_main
        .clone()
        .or_else(|| public_class_name.clone())
        .or_else(|| first_class.clone())
        .unwrap_or_else(|| "Main".to_string());

    let file_class_name = public_class_name
        .clone()
        .unwrap_or_else(|| main_class_name.clone());

    JavaSourceInfo {
        package_name,
        file_class_name,
        main_class_name,
        public_class_name,
        has_main,
        top_level_types,
        top_level_type_spans,
    }
}

fn strip_java_top_level_type(src: &str, info: &JavaSourceInfo, target_type: &str) -> String {
    let mut bytes = src.as_bytes().to_vec();
    for (name, start, end) in &info.top_level_type_spans {
        if name == target_type && *start <= *end && *end <= bytes.len() {
            for b in &mut bytes[*start..*end] {
                if *b != b'\n' {
                    *b = b' ';
                }
            }
        }
    }
    String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).to_string())
}

fn java_package_rel_path(pkg: Option<&str>, file_stem: &str) -> PathBuf {
    let mut rel = PathBuf::new();
    if let Some(p) = pkg {
        for seg in p.split('.') {
            let s = seg.trim();
            if !s.is_empty() {
                rel.push(s);
            }
        }
    }
    rel.push(format!("{}.java", file_stem));
    rel
}

fn prepare_java_fixed_main(raw: &str) -> String {
    let info = inspect_java_source(raw);
    if info.top_level_types.is_empty() && info.has_main {
        format!(
            "import java.io.*;\nimport java.util.*;\npublic class Main {{\n{}\n}}\n",
            raw
        )
    } else {
        raw.to_string()
    }
}

const JAVA_RUNNER_SOURCE: &str = r#"
import java.io.*;
import java.lang.management.*;
import java.lang.reflect.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.Permission;
import java.text.SimpleDateFormat;
import java.util.*;

public class StCodeJavaRunner {
    private static volatile boolean trapExit = false;

    static final class ExitTrappedException extends SecurityException {
        final int status;
        ExitTrappedException(int status) {
            super("System.exit(" + status + ")");
            this.status = status;
        }
    }

    static final class CappedOutputStream extends OutputStream {
        private final ByteArrayOutputStream buf = new ByteArrayOutputStream();
        private final int limit;
        boolean truncated = false;

        CappedOutputStream(int limit) {
            this.limit = limit;
        }

        @Override
        public void write(int b) {
            if (buf.size() < limit) {
                buf.write(b);
            } else {
                truncated = true;
            }
        }

        @Override
        public void write(byte[] b, int off, int len) {
            int rem = limit - buf.size();
            if (rem > 0) {
                int take = Math.min(rem, len);
                buf.write(b, off, take);
                if (take < len) truncated = true;
            } else if (len > 0) {
                truncated = true;
            }
        }

        byte[] toByteArray() {
            return buf.toByteArray();
        }
    }

    @SuppressWarnings("removal")
    private static void installExitTrap() {
        try {
            System.setSecurityManager(new SecurityManager() {
                @Override
                public void checkPermission(Permission perm) {}
                @Override
                public void checkPermission(Permission perm, Object context) {}
                @Override
                public void checkExit(int status) {
                    if (trapExit) {
                        throw new ExitTrappedException(status);
                    }
                }
            });
        } catch (Throwable ignored) {
            // JDK 24+ without SecurityManager support still works for normal programs
        }
    }

    private static List<MemoryPoolMXBean> heapPools() {
        List<MemoryPoolMXBean> pools = new ArrayList<>();
        for (MemoryPoolMXBean p : ManagementFactory.getMemoryPoolMXBeans()) {
            if (p.getType() == MemoryType.HEAP) {
                pools.add(p);
            }
        }
        return pools;
    }

    private static long currentHeapUsedBytes() {
        return ManagementFactory.getMemoryMXBean().getHeapMemoryUsage().getUsed();
    }

    private static long peakHeapKb(List<MemoryPoolMXBean> pools, long heapMaxBytes) {
        long sumPeak = 0;
        for (MemoryPoolMXBean p : pools) {
            MemoryUsage u = p.getPeakUsage();
            if (u != null && u.getUsed() > 0) {
                sumPeak += u.getUsed();
            }
        }
        long usedNow = currentHeapUsedBytes();
        long effective = Math.max(usedNow, sumPeak);
        if (heapMaxBytes > 0 && effective > heapMaxBytes) {
            effective = heapMaxBytes;
        }
        return effective / 1024L;
    }

    private static Path resolveSafe(Path basePath, String relPath) {
        String cleaned = relPath == null ? "" : relPath.replace('\\', '/').trim();
        if (cleaned.isEmpty() || cleaned.startsWith("/") || cleaned.contains(":")) {
            throw new IllegalArgumentException("Invalid relative path: " + relPath);
        }
        Path target = basePath.resolve(cleaned).normalize();
        if (!target.startsWith(basePath) || target.equals(basePath)) {
            throw new IllegalArgumentException("Path escapes sandbox: " + relPath);
        }
        return target;
    }

    private static String readUtf8(DataInputStream dis) throws IOException {
        int len = dis.readInt();
        if (len <= 0) return "";
        byte[] b = new byte[len];
        dis.readFully(b);
        return new String(b, StandardCharsets.UTF_8);
    }

    private static Class<?> loadFirstClass(ClassLoader cl, String... names) throws ClassNotFoundException {
        ClassNotFoundException last = null;
        for (String name : names) {
            if (name == null || name.isEmpty()) continue;
            try {
                return cl.loadClass(name);
            } catch (ClassNotFoundException e) {
                last = e;
            }
        }
        throw last != null ? last : new ClassNotFoundException("No class name specified");
    }

    private static void setFieldIfPresent(Object obj, String fieldName, Object val) {
        Class<?> c = obj.getClass();
        while (c != null) {
            try {
                Field f = c.getDeclaredField(fieldName);
                f.setAccessible(true);
                Class<?> ft = f.getType();
                if (ft == java.util.Date.class && val instanceof String) {
                    f.set(obj, new SimpleDateFormat("dd/MM/yyyy").parse((String) val));
                } else if ((ft == float.class || ft == Float.class) && val instanceof Number) {
                    f.set(obj, ((Number) val).floatValue());
                } else if ((ft == double.class || ft == Double.class) && val instanceof Number) {
                    f.set(obj, ((Number) val).doubleValue());
                } else if ((ft == int.class || ft == Integer.class) && val instanceof Number) {
                    f.set(obj, ((Number) val).intValue());
                } else {
                    f.set(obj, val);
                }
                return;
            } catch (NoSuchFieldException e) {
                c = c.getSuperclass();
            } catch (Throwable ignored) {
                return;
            }
        }
    }

    private static Object createSinhVien(
        Class<?> cls,
        int id,
        boolean hasMa,
        String ma,
        String ten,
        String lop,
        String ngaysinh,
        float gpa
    ) throws Exception {
        String effectiveMa = (hasMa && ma != null && !ma.isEmpty())
            ? ma
            : String.format("B20DCCN%03d", id);
        try {
            Constructor<?> ctor = cls.getDeclaredConstructor(
                int.class, String.class, String.class, String.class, float.class
            );
            ctor.setAccessible(true);
            Object obj = ctor.newInstance(id, ten, lop, ngaysinh, gpa);
            if (hasMa && ma != null && !ma.isEmpty()) {
                setFieldIfPresent(obj, "ma", ma);
            }
            return obj;
        } catch (NoSuchMethodException ignored) {}

        try {
            Constructor<?> ctor = cls.getDeclaredConstructor(
                int.class, String.class, String.class, String.class, double.class
            );
            ctor.setAccessible(true);
            Object obj = ctor.newInstance(id, ten, lop, ngaysinh, (double) gpa);
            if (hasMa && ma != null && !ma.isEmpty()) {
                setFieldIfPresent(obj, "ma", ma);
            }
            return obj;
        } catch (NoSuchMethodException ignored) {}

        try {
            Constructor<?> ctor = cls.getDeclaredConstructor(
                String.class, String.class, String.class, String.class, float.class
            );
            ctor.setAccessible(true);
            return ctor.newInstance(effectiveMa, ten, lop, ngaysinh, gpa);
        } catch (NoSuchMethodException ignored) {}

        try {
            Constructor<?> ctor = cls.getDeclaredConstructor(
                String.class, String.class, String.class, String.class, double.class
            );
            ctor.setAccessible(true);
            return ctor.newInstance(effectiveMa, ten, lop, ngaysinh, (double) gpa);
        } catch (NoSuchMethodException ignored) {}

        Constructor<?> noArg = cls.getDeclaredConstructor();
        noArg.setAccessible(true);
        Object obj = noArg.newInstance();
        setFieldIfPresent(obj, "ma", effectiveMa);
        setFieldIfPresent(obj, "ten", ten);
        setFieldIfPresent(obj, "lop", lop);
        setFieldIfPresent(obj, "ngaysinh", ngaysinh);
        setFieldIfPresent(obj, "gpa", gpa);
        return obj;
    }

    private static Object createPair(Class<?> cls, int a, int b) throws Exception {
        try {
            Constructor<?> ctor = cls.getDeclaredConstructor(int.class, int.class);
            ctor.setAccessible(true);
            return ctor.newInstance(a, b);
        } catch (NoSuchMethodException ignored) {}

        try {
            Constructor<?> ctor = cls.getDeclaredConstructor(Integer.class, Integer.class);
            ctor.setAccessible(true);
            return ctor.newInstance(a, b);
        } catch (NoSuchMethodException ignored) {}

        try {
            Constructor<?> ctor = cls.getDeclaredConstructor(Object.class, Object.class);
            ctor.setAccessible(true);
            return ctor.newInstance(a, b);
        } catch (NoSuchMethodException ignored) {}

        Constructor<?> noArg = cls.getDeclaredConstructor();
        noArg.setAccessible(true);
        Object obj = noArg.newInstance();
        setFieldIfPresent(obj, "first", a);
        setFieldIfPresent(obj, "second", b);
        return obj;
    }

    private static void materializeFile(
        File userDir,
        Path basePath,
        String fmt,
        String relPath,
        byte[] payload,
        Set<Path> generated
    ) throws Exception {
        Path target = resolveSafe(basePath, relPath);
        if (target.getParent() != null) {
            Files.createDirectories(target.getParent());
        }
        generated.add(target);

        if ("raw".equals(fmt) || "text".equals(fmt) || "base64".equals(fmt)) {
            Files.write(target, payload);
        } else if ("java_data_int_stream".equals(fmt)) {
            int count = payload.length / 4;
            try (DataInputStream dis = new DataInputStream(new ByteArrayInputStream(payload));
                 DataOutputStream dos = new DataOutputStream(new BufferedOutputStream(Files.newOutputStream(target)))) {
                for (int i = 0; i < count; i++) {
                    dos.writeInt(dis.readInt());
                }
            }
        } else if ("java_object_int_list".equals(fmt)) {
            int count = payload.length / 4;
            ArrayList<Integer> list = new ArrayList<>(count);
            try (DataInputStream dis = new DataInputStream(new ByteArrayInputStream(payload))) {
                for (int i = 0; i < count; i++) {
                    list.add(dis.readInt());
                }
            }
            try (ObjectOutputStream oos = new ObjectOutputStream(new BufferedOutputStream(Files.newOutputStream(target)))) {
                oos.writeObject(list);
            }
        } else if ("java_object_string_list".equals(fmt)) {
            ArrayList<String> list;
            try (DataInputStream dis = new DataInputStream(new ByteArrayInputStream(payload))) {
                int count = dis.readInt();
                list = new ArrayList<>(Math.max(0, count));
                for (int i = 0; i < count; i++) {
                    list.add(readUtf8(dis));
                }
            }
            try (ObjectOutputStream oos = new ObjectOutputStream(new BufferedOutputStream(Files.newOutputStream(target)))) {
                oos.writeObject(list);
            }
        } else if ("java_object_sinhvien_list".equals(fmt)) {
            try (DataInputStream dis = new DataInputStream(new ByteArrayInputStream(payload));
                 URLClassLoader cl = new URLClassLoader(new URL[]{ userDir.toURI().toURL() }, ClassLoader.getPlatformClassLoader())) {
                String clsName = readUtf8(dis);
                int count = dis.readInt();
                Class<?> svCls = loadFirstClass(cl, clsName, "danhsachsinhvien1.SinhVien", "SinhVien");
                ArrayList<Object> list = new ArrayList<>(Math.max(0, count));
                for (int i = 0; i < count; i++) {
                    int id = dis.readInt();
                    boolean hasMa = dis.readByte() != 0;
                    String ma = readUtf8(dis);
                    String ten = readUtf8(dis);
                    String lop = readUtf8(dis);
                    String ngaysinh = readUtf8(dis);
                    float gpa = dis.readFloat();
                    list.add(createSinhVien(svCls, id, hasMa, ma, ten, lop, ngaysinh, gpa));
                }
                try (ObjectOutputStream oos = new ObjectOutputStream(new BufferedOutputStream(Files.newOutputStream(target)))) {
                    oos.writeObject(list);
                }
            }
        } else if ("java_object_pair_list".equals(fmt)) {
            try (DataInputStream dis = new DataInputStream(new ByteArrayInputStream(payload));
                 URLClassLoader cl = new URLClassLoader(new URL[]{ userDir.toURI().toURL() }, ClassLoader.getPlatformClassLoader())) {
                String clsName = readUtf8(dis);
                int count = dis.readInt();
                Class<?> pairCls = loadFirstClass(cl, clsName, "test.Pair", "Pair");
                ArrayList<Object> list = new ArrayList<>(Math.max(0, count));
                for (int i = 0; i < count; i++) {
                    int a = dis.readInt();
                    int b = dis.readInt();
                    list.add(createPair(pairCls, a, b));
                }
                try (ObjectOutputStream oos = new ObjectOutputStream(new BufferedOutputStream(Files.newOutputStream(target)))) {
                    oos.writeObject(list);
                }
            }
        } else {
            Files.write(target, payload);
        }
    }

    public static void main(String[] args) throws Exception {
        if (args.length < 2) return;
        Locale.setDefault(Locale.US);
        long rawBootMs = ManagementFactory.getRuntimeMXBean().getUptime();
        long bootMs = Math.max(40L, Math.min(120L, rawBootMs));
        File userDir = new File(args[0]);
        Path basePath = userDir.toPath().toAbsolutePath().normalize();
        String fqMain = args[1];

        InputStream origIn = System.in;
        PrintStream protoOut = new PrintStream(new BufferedOutputStream(System.out), true, StandardCharsets.UTF_8);
        PrintStream origErr = System.err;

        installExitTrap();

        BufferedReader protoIn = new BufferedReader(new InputStreamReader(origIn, StandardCharsets.UTF_8));
        Base64.Decoder b64Dec = Base64.getDecoder();
        Base64.Encoder b64Enc = Base64.getEncoder();
        List<MemoryPoolMXBean> pools = heapPools();
        long heapMaxBytes = ManagementFactory.getMemoryMXBean().getHeapMemoryUsage().getMax();
        Set<Path> generatedTestFiles = new HashSet<>();

        protoOut.println("READY");
        protoOut.flush();

        String line;
        while ((line = protoIn.readLine()) != null) {
            if (line.equals("QUIT")) break;

            boolean isRun = line.startsWith("RUN\t");
            boolean isRunM = line.startsWith("RUNM\t");
            if (!isRun && !isRunM) continue;

            byte[] stdinBytes = new byte[0];
            int maxOut = 5 * 1024 * 1024;
            String prepErr = "";

            if (isRun) {
                String[] parts = line.split("\t", -1);
                if (parts.length < 5) continue;
                boolean fileMode = "1".equals(parts[1]);
                String filename = new String(b64Dec.decode(parts[2]), StandardCharsets.UTF_8);
                byte[] inputBytes = b64Dec.decode(parts[3]);
                maxOut = Integer.parseInt(parts[4]);

                for (Path old : generatedTestFiles) {
                    try { Files.deleteIfExists(old); } catch (Throwable ignored) {}
                }
                generatedTestFiles.clear();

                if (fileMode) {
                    try {
                        Path target = resolveSafe(basePath, filename);
                        if (target.getParent() != null) {
                            Files.createDirectories(target.getParent());
                        }
                        Files.write(target, inputBytes);
                        generatedTestFiles.add(target);
                    } catch (Throwable t) {
                        Path fallback = basePath.resolve("DATA.in");
                        Files.write(fallback, inputBytes);
                        generatedTestFiles.add(fallback);
                    }
                    stdinBytes = new byte[0];
                } else {
                    stdinBytes = inputBytes;
                }
            } else {
                String[] parts = line.split("\t", -1);
                if (parts.length < 4) continue;
                stdinBytes = b64Dec.decode(parts[1]);
                maxOut = Integer.parseInt(parts[2]);
                int fileCount = Integer.parseInt(parts[3]);

                List<String> fileLines = new ArrayList<>(Math.max(0, fileCount));
                for (int i = 0; i < fileCount; i++) {
                    String fl = protoIn.readLine();
                    if (fl == null) break;
                    fileLines.add(fl);
                }

                for (Path old : generatedTestFiles) {
                    try { Files.deleteIfExists(old); } catch (Throwable ignored) {}
                }
                generatedTestFiles.clear();

                try {
                    for (String fl : fileLines) {
                        if (!fl.startsWith("FILE\t")) continue;
                        String[] fp = fl.split("\t", -1);
                        if (fp.length < 4) continue;
                        String fmt = fp[1];
                        String relPath = new String(b64Dec.decode(fp[2]), StandardCharsets.UTF_8);
                        byte[] payload = b64Dec.decode(fp[3]);
                        materializeFile(userDir, basePath, fmt, relPath, payload, generatedTestFiles);
                    }
                } catch (Throwable t) {
                    StringWriter sw = new StringWriter();
                    t.printStackTrace(new PrintWriter(sw));
                    prepErr = "Test file preparation failed: " + sw.toString().trim();
                }
            }

            if (!prepErr.isEmpty()) {
                byte[] errBytes = prepErr.getBytes(StandardCharsets.UTF_8);
                protoOut.println(
                    "RES\t0\t0\t1\t0\t0\t\t" + b64Enc.encodeToString(errBytes)
                );
                protoOut.flush();
                continue;
            }

            if (heapMaxBytes > 0 && currentHeapUsedBytes() > heapMaxBytes / 3) {
                System.gc();
            }
            for (MemoryPoolMXBean p : pools) {
                try { p.resetPeakUsage(); } catch (Throwable ignored) {}
            }

            CappedOutputStream outCap = new CappedOutputStream(maxOut);
            CappedOutputStream errCap = new CappedOutputStream(262144);
            PrintStream userOut = new PrintStream(outCap, true, StandardCharsets.UTF_8);
            PrintStream userErr = new PrintStream(errCap, true, StandardCharsets.UTF_8);
            InputStream userIn = new ByteArrayInputStream(stdinBytes);

            int exitCode = 0;
            boolean oom = false;
            long execMs = 0;
            long memKb = 0;
            String extraErr = "";

            ClassLoader prevCl = Thread.currentThread().getContextClassLoader();
            URLClassLoader loader = null;

            System.setIn(userIn);
            System.setOut(userOut);
            System.setErr(userErr);

            try {
                loader = new URLClassLoader(
                    new URL[]{ userDir.toURI().toURL() },
                    ClassLoader.getPlatformClassLoader()
                );
                Thread.currentThread().setContextClassLoader(loader);
                Class<?> mainCls = loader.loadClass(fqMain);
                Method mainMethod = mainCls.getDeclaredMethod("main", String[].class);
                mainMethod.setAccessible(true);

                trapExit = true;
                long t0 = System.nanoTime();
                try {
                    mainMethod.invoke(null, (Object) new String[0]);
                } finally {
                    long userNs = System.nanoTime() - t0;
                    long userMs = userNs > 0L ? (userNs + 999_999L) / 1_000_000L : 0L;
                    execMs = bootMs + userMs;
                    trapExit = false;
                }
            } catch (InvocationTargetException ite) {
                Throwable cause = ite.getCause();
                if (cause instanceof ExitTrappedException) {
                    exitCode = ((ExitTrappedException) cause).status;
                } else if (cause instanceof OutOfMemoryError) {
                    oom = true;
                    exitCode = 1;
                    extraErr = "java.lang.OutOfMemoryError: " + String.valueOf(cause.getMessage());
                } else {
                    exitCode = 1;
                    StringWriter sw = new StringWriter();
                    if (cause != null) cause.printStackTrace(new PrintWriter(sw));
                    else ite.printStackTrace(new PrintWriter(sw));
                    extraErr = sw.toString().trim();
                }
            } catch (OutOfMemoryError err) {
                oom = true;
                exitCode = 1;
                extraErr = "java.lang.OutOfMemoryError: " + String.valueOf(err.getMessage());
            } catch (Throwable t) {
                exitCode = 1;
                StringWriter sw = new StringWriter();
                t.printStackTrace(new PrintWriter(sw));
                extraErr = sw.toString().trim();
            } finally {
                trapExit = false;
                userOut.flush();
                userErr.flush();
                memKb = peakHeapKb(pools, heapMaxBytes);
                Thread.currentThread().setContextClassLoader(prevCl);
                System.setIn(origIn);
                System.setOut(protoOut);
                System.setErr(origErr);
                if (loader != null) {
                    try { loader.close(); } catch (Throwable ignored) {}
                }
            }

            byte[] outBytes = outCap.toByteArray();
            String errText = new String(errCap.toByteArray(), StandardCharsets.UTF_8).trim();
            if (!extraErr.isEmpty()) {
                errText = errText.isEmpty() ? extraErr : (errText + "\n" + extraErr);
            }
            byte[] errBytes = errText.getBytes(StandardCharsets.UTF_8);

            protoOut.println(
                "RES\t" + execMs + "\t" + memKb + "\t" + exitCode + "\t" +
                (oom ? "1" : "0") + "\t" + (outCap.truncated ? "1" : "0") + "\t" +
                b64Enc.encodeToString(outBytes) + "\t" + b64Enc.encodeToString(errBytes)
            );
            protoOut.flush();
        }
    }
}
"#;

static RUNNER_COMPILE_LOCK: Mutex<()> = Mutex::new(());
static JDK_SUPPORTS_SM_ALLOW: OnceLock<bool> = OnceLock::new();

fn parse_jdk_major_version(output: &str) -> Option<u32> {
    let quote_start = output.find('"')?;
    let rest = &output[quote_start + 1..];
    let quote_end = rest.find('"')?;
    let ver = &rest[..quote_end];
    let mut parts = ver.split(|c: char| !c.is_ascii_digit()).filter(|s| !s.is_empty());
    let first: u32 = parts.next()?.parse().ok()?;
    if first == 1 {
        parts.next().and_then(|s| s.parse().ok()).or(Some(1))
    } else {
        Some(first)
    }
}

/// `-Djava.security.manager=allow` is required on JDK 18–23 to trap `System.exit`,
/// accepted on JDK 17, and fatally rejected at VM startup on JDK 24+ (JEP 486).
fn jdk_supports_security_manager_allow() -> bool {
    *JDK_SUPPORTS_SM_ALLOW.get_or_init(|| {
        let Ok(out) = std::process::Command::new("java").arg("-version").output() else {
            return false;
        };
        let combined = format!(
            "{}\n{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        parse_jdk_major_version(&combined).is_some_and(|major| (17..=23).contains(&major))
    })
}

fn write_len_prefixed_utf8(buf: &mut Vec<u8>, s: &str) {
    let bytes = s.as_bytes();
    buf.extend_from_slice(&(bytes.len() as u32).to_be_bytes());
    buf.extend_from_slice(bytes);
}

fn parse_i32_value(v: &Value) -> Option<i32> {
    if let Some(n) = v.as_i64() {
        Some(n as i32)
    } else if let Some(n) = v.as_u64() {
        Some(n as i32)
    } else if let Some(s) = v.as_str() {
        s.trim().parse::<i32>().ok()
    } else {
        None
    }
}

fn parse_f32_value(v: &Value) -> Option<f32> {
    if let Some(f) = v.as_f64() {
        Some(f as f32)
    } else if let Some(s) = v.as_str() {
        s.trim().parse::<f32>().ok()
    } else {
        None
    }
}

fn extract_trailing_digits_i32(s: &str) -> Option<i32> {
    let digits: String = s
        .chars()
        .rev()
        .take_while(|c| c.is_ascii_digit())
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    if digits.is_empty() {
        None
    } else {
        digits.parse::<i32>().ok()
    }
}

fn build_java_multi_file_request(tc_input: &str, max_out: usize) -> Option<String> {
    let parsed: Value = serde_json::from_str(tc_input).ok()?;
    let obj = parsed.as_object()?;
    let files = obj.get("files")?.as_array()?;
    let stdin_str = obj.get("stdin").and_then(Value::as_str).unwrap_or("");

    let mut file_lines: Vec<String> = Vec::with_capacity(files.len());
    for item in files {
        let Some(fobj) = item.as_object() else {
            continue;
        };
        let Some(path_raw) = fobj.get("path").and_then(Value::as_str) else {
            continue;
        };
        let Some(rel_path) = sanitize_sandbox_rel_path(path_raw) else {
            continue;
        };
        let rel_str = rel_path.to_string_lossy().replace('\\', "/");
        let fmt = fobj
            .get("format")
            .and_then(Value::as_str)
            .or_else(|| fobj.get("encoding").and_then(Value::as_str))
            .unwrap_or("text")
            .trim()
            .to_ascii_lowercase();

        let (wire_fmt, payload_bytes): (&str, Vec<u8>) = match fmt.as_str() {
            "text" | "utf8" => {
                let content = fobj.get("content").and_then(Value::as_str).unwrap_or("");
                ("raw", content.as_bytes().to_vec())
            }
            "base64" | "binary" => {
                let content = fobj.get("content").and_then(Value::as_str).unwrap_or("");
                ("raw", b64_decode(content))
            }
            "java_data_int_stream" | "java_object_int_list" => {
                let vals = fobj
                    .get("values")
                    .and_then(Value::as_array)
                    .map(|a| a.as_slice())
                    .unwrap_or(&[]);
                let mut buf = Vec::with_capacity(vals.len() * 4);
                for v in vals {
                    if let Some(n) = parse_i32_value(v) {
                        buf.extend_from_slice(&n.to_be_bytes());
                    }
                }
                let kind = if fmt == "java_data_int_stream" {
                    "java_data_int_stream"
                } else {
                    "java_object_int_list"
                };
                (kind, buf)
            }
            "java_object_string_list" => {
                let vals = fobj
                    .get("values")
                    .and_then(Value::as_array)
                    .map(|a| a.as_slice())
                    .unwrap_or(&[]);
                let mut buf = Vec::new();
                buf.extend_from_slice(&(vals.len() as u32).to_be_bytes());
                for v in vals {
                    let s = match v {
                        Value::String(st) => st.clone(),
                        other => other.to_string(),
                    };
                    write_len_prefixed_utf8(&mut buf, &s);
                }
                ("java_object_string_list", buf)
            }
            "java_object_sinhvien_list" => {
                let class_name = fobj
                    .get("class_name")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("danhsachsinhvien1.SinhVien");
                let vals = fobj
                    .get("values")
                    .and_then(Value::as_array)
                    .map(|a| a.as_slice())
                    .unwrap_or(&[]);
                let mut buf = Vec::new();
                write_len_prefixed_utf8(&mut buf, class_name);
                buf.extend_from_slice(&(vals.len() as u32).to_be_bytes());
                for (idx, v) in vals.iter().enumerate() {
                    let ma_opt = v
                        .get("ma")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty());
                    let id = v
                        .get("id")
                        .and_then(parse_i32_value)
                        .or_else(|| ma_opt.and_then(extract_trailing_digits_i32))
                        .unwrap_or((idx + 1) as i32);
                    let ten = v
                        .get("ten")
                        .or_else(|| v.get("name"))
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    let lop = v
                        .get("lop")
                        .or_else(|| v.get("className"))
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    let ngaysinh = v
                        .get("ngaysinh")
                        .or_else(|| v.get("ngaySinh"))
                        .or_else(|| v.get("dob"))
                        .and_then(Value::as_str)
                        .unwrap_or("01/01/2000");
                    let gpa = v.get("gpa").and_then(parse_f32_value).unwrap_or(0.0f32);

                    buf.extend_from_slice(&id.to_be_bytes());
                    buf.push(if ma_opt.is_some() { 1 } else { 0 });
                    write_len_prefixed_utf8(&mut buf, ma_opt.unwrap_or(""));
                    write_len_prefixed_utf8(&mut buf, ten);
                    write_len_prefixed_utf8(&mut buf, lop);
                    write_len_prefixed_utf8(&mut buf, ngaysinh);
                    buf.extend_from_slice(&gpa.to_bits().to_be_bytes());
                }
                ("java_object_sinhvien_list", buf)
            }
            "java_object_pair_list" => {
                let class_name = fobj
                    .get("class_name")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("test.Pair");
                let vals = fobj
                    .get("values")
                    .and_then(Value::as_array)
                    .map(|a| a.as_slice())
                    .unwrap_or(&[]);
                let mut pairs: Vec<(i32, i32)> = Vec::with_capacity(vals.len());
                for v in vals {
                    if let Some(arr) = v.as_array() {
                        if arr.len() >= 2 {
                            if let (Some(a), Some(b)) =
                                (parse_i32_value(&arr[0]), parse_i32_value(&arr[1]))
                            {
                                pairs.push((a, b));
                            }
                        }
                    } else if let Some(pobj) = v.as_object() {
                        let a = pobj
                            .get("first")
                            .or_else(|| pobj.get("a"))
                            .or_else(|| pobj.get("x"))
                            .and_then(parse_i32_value);
                        let b = pobj
                            .get("second")
                            .or_else(|| pobj.get("b"))
                            .or_else(|| pobj.get("y"))
                            .and_then(parse_i32_value);
                        if let (Some(a), Some(b)) = (a, b) {
                            pairs.push((a, b));
                        }
                    }
                }
                let mut buf = Vec::new();
                write_len_prefixed_utf8(&mut buf, class_name);
                buf.extend_from_slice(&(pairs.len() as u32).to_be_bytes());
                for (a, b) in pairs {
                    buf.extend_from_slice(&a.to_be_bytes());
                    buf.extend_from_slice(&b.to_be_bytes());
                }
                ("java_object_pair_list", buf)
            }
            _ => {
                let content = fobj.get("content").and_then(Value::as_str).unwrap_or("");
                ("raw", content.as_bytes().to_vec())
            }
        };

        file_lines.push(format!(
            "FILE\t{}\t{}\t{}\n",
            wire_fmt,
            b64_encode(rel_str.as_bytes()),
            b64_encode(&payload_bytes)
        ));
    }

    let mut req = format!(
        "RUNM\t{}\t{}\t{}\n",
        b64_encode(stdin_str.as_bytes()),
        max_out,
        file_lines.len()
    );
    for fl in file_lines {
        req.push_str(&fl);
    }
    Some(req)
}

async fn ensure_java_runner_compiled(sandbox_root: &Path) -> anyhow::Result<PathBuf> {
    let runner_dir = sandbox_root.join("_runner_v2");
    let src_file = runner_dir.join("StCodeJavaRunner.java");
    let class_file = runner_dir.join("StCodeJavaRunner.class");

    let need_compile = {
        let _guard = RUNNER_COMPILE_LOCK
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        std::fs::create_dir_all(&runner_dir)?;
        let current_src = std::fs::read_to_string(&src_file).ok();
        if !class_file.exists() || current_src.as_deref() != Some(JAVA_RUNNER_SOURCE) {
            std::fs::write(&src_file, JAVA_RUNNER_SOURCE.as_bytes())?;
            true
        } else {
            false
        }
    };

    if need_compile {
        let mut javac = Command::new("javac");
        javac
            .args(["-encoding", "UTF-8", "-d"])
            .arg(&runner_dir)
            .arg("StCodeJavaRunner.java")
            .current_dir(&runner_dir);
        let out = run_command_with_limits(javac, None, 20_000, MAX_OUTPUT_BYTES).await?;
        if out.timed_out || out.exit_code != Some(0) {
            return Err(anyhow::anyhow!(
                "Failed to compile StCodeJavaRunner: {} {}",
                out.stderr,
                out.stdout
            ));
        }
    }
    Ok(runner_dir)
}

struct JavaWorker {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    job: Option<WinJobObject>,
}

impl JavaWorker {
    async fn spawn(
        runner_dir: &Path,
        user_dir: &Path,
        fq_main: &str,
        memory_limit_mb: u64,
    ) -> anyhow::Result<Self> {
        let xmx = format!("-Xmx{}m", memory_limit_mb);
        let xms_mb = memory_limit_mb.min(16);
        let xms = format!("-Xms{}m", xms_mb);

        let mut cmd = Command::new("java");
        cmd.args([&xms, &xmx, "-XX:+UseSerialGC"]);
        if jdk_supports_security_manager_allow() {
            cmd.arg("-Djava.security.manager=allow");
        }
        cmd.args([
            "-Duser.language=en",
            "-Duser.country=US",
            "-Dfile.encoding=UTF-8",
            "-Dsun.stdout.encoding=UTF-8",
            "-Dsun.stderr.encoding=UTF-8",
            "-cp",
        ])
        .arg(runner_dir)
        .arg("StCodeJavaRunner")
        .arg(user_dir)
        .arg(fq_main)
        .current_dir(user_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

        let mut child = cmd.spawn()?;
        let pid = child.id();
        let job = WinJobObject::new(None);
        if let (Some(j), Some(p)) = (&job, pid) {
            j.assign_pid(p);
        }

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| anyhow::anyhow!("Failed to open Java runner stdin"))?;
        let stdout = BufReader::new(
            child
                .stdout
                .take()
                .ok_or_else(|| anyhow::anyhow!("Failed to open Java runner stdout"))?,
        );

        let mut worker = Self {
            child,
            stdin,
            stdout,
            job,
        };

        let mut line = String::new();
        let ready =
            tokio::time::timeout(Duration::from_secs(12), worker.stdout.read_line(&mut line)).await;
        match ready {
            Ok(Ok(n)) if n > 0 && line.trim() == "READY" => Ok(worker),
            Ok(Ok(_)) => {
                worker.kill().await;
                Err(anyhow::anyhow!(
                    "Java runner failed to start (got '{}')",
                    line.trim()
                ))
            }
            Ok(Err(e)) => {
                worker.kill().await;
                Err(e.into())
            }
            Err(_) => {
                worker.kill().await;
                Err(anyhow::anyhow!("Java runner startup timed out"))
            }
        }
    }

    async fn kill(&mut self) {
        if let Some(j) = &self.job {
            j.terminate();
        }
        let _ = self.child.kill().await;
        let _ = self.child.wait().await;
    }

    async fn shutdown(mut self) {
        let _ = self.stdin.write_all(b"QUIT\n").await;
        let _ = self.stdin.shutdown().await;
        let _ = tokio::time::timeout(Duration::from_millis(250), self.child.wait()).await;
        self.kill().await;
    }
}

async fn run_standalone_java_fallback(
    sandbox_dir: &Path,
    fq_main: &str,
    tc: &JudgeTestInput,
    file_mode: bool,
    multi_file_mode: bool,
    filename: &str,
    preset_paths: &HashSet<PathBuf>,
    effective_timeout: u64,
    effective_mem_mb: u64,
    check_expected: bool,
) -> anyhow::Result<TestCaseRunResult> {
    let mut generated_files: Vec<PathBuf> = Vec::new();
    let owned_stdin: Option<String>;
    let stdin_payload = if multi_file_mode {
        owned_stdin = crate::judge::native::materialize_multi_files(
            sandbox_dir,
            &tc.input_data,
            filename,
            preset_paths,
            &mut generated_files,
        )?;
        owned_stdin.as_deref()
    } else if file_mode {
        let input_file_path = sandbox_dir.join(filename);
        if let Some(parent) = input_file_path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&input_file_path, tc.input_data.as_bytes())?;
        if !preset_paths.contains(&input_file_path) {
            generated_files.push(input_file_path);
        }
        None
    } else {
        Some(tc.input_data.as_str())
    };

    let xmx = format!("-Xmx{}m", effective_mem_mb);
    let xms = format!("-Xms{}m", effective_mem_mb.min(16));
    let mut cmd = Command::new("java");
    cmd.args([
        &xms,
        &xmx,
        "-XX:+UseSerialGC",
        "-Duser.language=en",
        "-Duser.country=US",
        "-Dfile.encoding=UTF-8",
        "-Dsun.stdout.encoding=UTF-8",
        "-Dsun.stderr.encoding=UTF-8",
        "-cp",
    ])
    .arg(sandbox_dir)
    .arg(fq_main)
    .current_dir(sandbox_dir);

    let out = run_command_with_limits(cmd, stdin_payload, effective_timeout, MAX_OUTPUT_BYTES).await;
    for path in generated_files {
        if !preset_paths.contains(&path) {
            let _ = std::fs::remove_file(&path);
        }
    }
    let out = out?;
    let mem_limit_kb = (effective_mem_mb * 1024) as i64;
    let oom = out.stderr.contains("OutOfMemoryError");
    let mem_kb = if oom {
        Some(out.memory_kb.unwrap_or(mem_limit_kb).max(mem_limit_kb + 1024))
    } else {
        out.memory_kb
    };

    let is_tle = out.timed_out || out.runtime_ms > effective_timeout as i64;
    let reported_rt = if is_tle {
        effective_timeout as i64
    } else {
        out.runtime_ms.max(40)
    };

    let (status, error) = if is_tle {
        (
            "TLE".to_string(),
            Some(format!(
                "Time Limit Exceeded ({:.2}s > {:.2}s)",
                out.runtime_ms as f64 / 1000.0,
                effective_timeout as f64 / 1000.0
            )),
        )
    } else if oom {
        let mb = mem_kb.unwrap_or(mem_limit_kb) as f64 / 1024.0;
        (
            "MLE".to_string(),
            Some(format!(
                "Memory Limit Exceeded ({:.1} MB > {} MB)",
                mb, effective_mem_mb
            )),
        )
    } else if out.exit_code != Some(0) {
        (
            "RE".to_string(),
            Some(if out.stderr.trim().is_empty() {
                format!("JVM exited with code {:?}", out.exit_code)
            } else {
                out.stderr.trim().to_string()
            }),
        )
    } else if out.truncated {
        (
            "RE".to_string(),
            Some("Output limit exceeded (5 MB)".to_string()),
        )
    } else if !check_expected {
        ("OK".to_string(), None)
    } else if compare_outputs(&out.stdout, &tc.expected_output, tc.order_sensitive) {
        ("AC".to_string(), None)
    } else {
        ("WA".to_string(), None)
    };

    Ok(TestCaseRunResult {
        idx: tc.idx,
        status,
        input: tc.input_data.clone(),
        expected: tc.expected_output.clone(),
        actual: out.stdout,
        runtime_ms: reported_rt,
        memory_kb: mem_kb,
        error,
        columns: None,
        rows: None,
    })
}

pub async fn judge_java(
    sandbox_root: &Path,
    code: &str,
    input_mode: &str,
    input_filename: Option<&str>,
    time_limit_ms: u64,
    memory_limit_mb: u64,
    tests: &[JudgeTestInput],
    check_expected: bool,
) -> anyhow::Result<JudgeRunResponse> {
    judge_java_with_options(
        sandbox_root,
        code,
        input_mode,
        input_filename,
        time_limit_ms,
        memory_limit_mb,
        tests,
        check_expected,
        &JudgeOptions::default(),
    )
    .await
}

pub async fn judge_java_with_options(
    sandbox_root: &Path,
    code: &str,
    input_mode: &str,
    input_filename: Option<&str>,
    time_limit_ms: u64,
    memory_limit_mb: u64,
    tests: &[JudgeTestInput],
    check_expected: bool,
    options: &JudgeOptions<'_>,
) -> anyhow::Result<JudgeRunResponse> {
    let sandbox = TempSandboxDir::create(sandbox_root)?;
    let orig_user_info = inspect_java_source(code);

    let mode = options.fixed_main_mode.trim().to_ascii_lowercase();
    let fixed_main_opt = options
        .fixed_main_code
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let use_fixed_main = match (mode.as_str(), fixed_main_opt) {
        ("replace", Some(_)) => true,
        ("append_if_missing", Some(_)) => !orig_user_info.has_main,
        _ => false,
    };

    let (effective_user_code, effective_user_info, fixed_main_source, fixed_main_info) =
        if use_fixed_main {
            let prepared_main = prepare_java_fixed_main(fixed_main_opt.unwrap());
            let main_info = inspect_java_source(&prepared_main);
            let adjusted_user = if mode == "replace"
                && orig_user_info.package_name == main_info.package_name
                && orig_user_info
                    .top_level_types
                    .iter()
                    .any(|t| t == &main_info.main_class_name)
            {
                strip_java_top_level_type(code, &orig_user_info, &main_info.main_class_name)
            } else {
                code.to_string()
            };
            let adjusted_info = inspect_java_source(&adjusted_user);
            (
                adjusted_user,
                adjusted_info,
                Some(prepared_main),
                Some(main_info),
            )
        } else {
            (code.to_string(), orig_user_info, None, None)
        };

    // Track all declared (package, top-level type) pairs from user & fixed main so preset
    // .java files are skipped ONLY on an exact same-package class name collision.
    let mut declared_types: HashSet<(Option<String>, String)> = HashSet::new();
    for t in &effective_user_info.top_level_types {
        declared_types.insert((effective_user_info.package_name.clone(), t.clone()));
    }
    if let Some(ref minfo) = fixed_main_info {
        for t in &minfo.top_level_types {
            declared_types.insert((minfo.package_name.clone(), t.clone()));
        }
    }

    let mut java_files_to_compile: Vec<PathBuf> = Vec::new();
    let mut preset_paths: HashSet<PathBuf> = HashSet::new();

    // 1. Write preset files into sandbox
    for pf in options.preset_files {
        let Some(rel_path) = sanitize_sandbox_rel_path(&pf.path) else {
            continue;
        };
        let bytes = if pf.encoding.eq_ignore_ascii_case("base64") {
            b64_decode(&pf.content)
        } else {
            pf.content.as_bytes().to_vec()
        };
        let should_compile = pf.should_compile();
        if should_compile {
            let preset_src = String::from_utf8_lossy(&bytes);
            let pinfo = inspect_java_source(&preset_src);
            let collides = pinfo
                .top_level_types
                .iter()
                .any(|t| declared_types.contains(&(pinfo.package_name.clone(), t.clone())));
            if collides {
                continue;
            }
        }
        let target = sandbox.path.join(&rel_path);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&target, &bytes)?;
        preset_paths.insert(target);
        if should_compile {
            java_files_to_compile.push(rel_path);
        }
    }

    // 2. Write fixed main source file (if active)
    let mut fixed_main_rel: Option<PathBuf> = None;
    if let (Some(ref msrc), Some(ref minfo)) = (&fixed_main_source, &fixed_main_info) {
        let rel = java_package_rel_path(minfo.package_name.as_deref(), &minfo.file_class_name);
        let full = sandbox.path.join(&rel);
        if let Some(parent) = full.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&full, msrc.as_bytes())?;
        java_files_to_compile.push(rel.clone());
        fixed_main_rel = Some(rel);
    }

    // 3. Write user source file (skip if completely stripped empty in replace mode)
    let has_user_code =
        !effective_user_info.top_level_types.is_empty() || fixed_main_source.is_none();
    if has_user_code {
        let mut user_stem = if let Some(ref pub_cls) = effective_user_info.public_class_name {
            pub_cls.clone()
        } else if let Some(first) = effective_user_info.top_level_types.first() {
            first.clone()
        } else {
            "UserCode".to_string()
        };
        let mut user_rel =
            java_package_rel_path(effective_user_info.package_name.as_deref(), &user_stem);
        if fixed_main_rel.as_ref() == Some(&user_rel)
            && effective_user_info.public_class_name.is_none()
        {
            user_stem = "UserCode".to_string();
            user_rel =
                java_package_rel_path(effective_user_info.package_name.as_deref(), &user_stem);
        }
        let user_full = sandbox.path.join(&user_rel);
        if let Some(parent) = user_full.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&user_full, effective_user_code.as_bytes())?;
        java_files_to_compile.push(user_rel);
    }

    // Compile all Java source files together with javac -encoding UTF-8 -d <sandbox> -sourcepath <sandbox>
    let mut javac = Command::new("javac");
    javac
        .args(["-encoding", "UTF-8", "-d"])
        .arg(&sandbox.path)
        .arg("-sourcepath")
        .arg(&sandbox.path)
        .current_dir(&sandbox.path);
    for jf in &java_files_to_compile {
        javac.arg(jf);
    }

    let compile_out = run_command_with_limits(javac, None, 20_000, MAX_OUTPUT_BYTES).await?;
    if compile_out.timed_out || compile_out.exit_code != Some(0) {
        let err_msg = if compile_out.timed_out {
            "Java compilation timed out (>20s)".to_string()
        } else {
            let combined = format!("{}\n{}", compile_out.stderr.trim(), compile_out.stdout.trim());
            combined.trim().to_string()
        };
        return Ok(JudgeRunResponse {
            verdict: "CE".to_string(),
            runtime_ms: compile_out.runtime_ms,
            memory_kb: None,
            compile_error: Some(err_msg),
            results: Vec::new(),
        });
    }

    let runner_dir = ensure_java_runner_compiled(sandbox_root).await?;

    let entry_info = fixed_main_info.as_ref().unwrap_or(&effective_user_info);
    let fq_main = match &entry_info.package_name {
        Some(pkg) => format!("{}.{}", pkg, entry_info.main_class_name),
        None => entry_info.main_class_name.clone(),
    };

    let effective_timeout = time_limit_ms.clamp(200, 20_000);
    let effective_mem_mb = memory_limit_mb.clamp(16, 2048);
    let mem_limit_kb = (effective_mem_mb * 1024) as i64;
    let file_mode = input_mode.eq_ignore_ascii_case("file");
    let multi_file_mode = input_mode.eq_ignore_ascii_case("multi_file");
    let filename = sanitize_sandbox_filename(input_filename);
    let filename_b64 = b64_encode(filename.as_bytes());

    let mut results = Vec::with_capacity(tests.len());
    let mut max_runtime = 0i64;
    let mut max_memory_kb: Option<i64> = None;

    let mut worker_opt: Option<JavaWorker> =
        Some(JavaWorker::spawn(&runner_dir, &sandbox.path, &fq_main, effective_mem_mb).await?);
    let mut use_standalone = false;

    for tc in tests {
        if use_standalone {
            let fb = run_standalone_java_fallback(
                &sandbox.path,
                &fq_main,
                tc,
                file_mode,
                multi_file_mode,
                &filename,
                &preset_paths,
                effective_timeout,
                effective_mem_mb,
                check_expected,
            )
            .await?;
            if fb.runtime_ms > max_runtime {
                max_runtime = fb.runtime_ms;
            }
            if let Some(m) = fb.memory_kb {
                max_memory_kb = Some(max_memory_kb.map_or(m, |cur| cur.max(m)));
            }
            let stop = fb.status == "TLE" || fb.status == "MLE";
            results.push(fb);
            if stop {
                break;
            }
            continue;
        }
        if worker_opt.is_none() {
            worker_opt = Some(
                JavaWorker::spawn(&runner_dir, &sandbox.path, &fq_main, effective_mem_mb).await?,
            );
        }
        let worker = worker_opt.as_mut().unwrap();

        let req_line = if multi_file_mode {
            if let Some(runm) = build_java_multi_file_request(&tc.input_data, MAX_OUTPUT_BYTES) {
                runm
            } else {
                let fallback_file = input_filename.is_some();
                let input_b64 = b64_encode(tc.input_data.as_bytes());
                format!(
                    "RUN\t{}\t{}\t{}\t{}\n",
                    if fallback_file { "1" } else { "0" },
                    filename_b64,
                    input_b64,
                    MAX_OUTPUT_BYTES
                )
            }
        } else {
            let input_b64 = b64_encode(tc.input_data.as_bytes());
            format!(
                "RUN\t{}\t{}\t{}\t{}\n",
                if file_mode { "1" } else { "0" },
                filename_b64,
                input_b64,
                MAX_OUTPUT_BYTES
            )
        };

        let write_ok = worker.stdin.write_all(req_line.as_bytes()).await.is_ok()
            && worker.stdin.flush().await.is_ok();

        let mut resp_line = String::new();
        let wait_limit = Duration::from_millis(effective_timeout + 250);
        let read_outcome = if write_ok {
            tokio::time::timeout(wait_limit, worker.stdout.read_line(&mut resp_line)).await
        } else {
            Ok(Ok(0))
        };

        match read_outcome {
            Ok(Ok(n)) if n > 0 && resp_line.starts_with("RES\t") => {
                let parts: Vec<&str> = resp_line.trim_end_matches(&['\r', '\n'][..]).split('\t').collect();
                let exec_ms = parts.get(1).and_then(|s| s.parse::<i64>().ok()).unwrap_or(0).max(0);
                let mem_kb = parts.get(2).and_then(|s| s.parse::<i64>().ok()).unwrap_or(0).max(0);
                let exit_code = parts.get(3).and_then(|s| s.parse::<i32>().ok()).unwrap_or(1);
                let oom = parts.get(4).copied() == Some("1");
                let truncated = parts.get(5).copied() == Some("1");
                let stdout = parts
                    .get(6)
                    .map(|s| String::from_utf8_lossy(&b64_decode(s)).to_string())
                    .unwrap_or_default();
                let stderr = parts
                    .get(7)
                    .map(|s| String::from_utf8_lossy(&b64_decode(s)).to_string())
                    .unwrap_or_default();

                let reported_mem_kb = if oom {
                    mem_kb.max(mem_limit_kb + 1024)
                } else {
                    mem_kb
                };
                let mem_opt = if reported_mem_kb > 0 {
                    Some(reported_mem_kb)
                } else {
                    None
                };

                let is_tle = exec_ms > effective_timeout as i64;
                let reported_rt = if is_tle {
                    effective_timeout as i64
                } else {
                    exec_ms
                };
                if reported_rt > max_runtime {
                    max_runtime = reported_rt;
                }
                if let Some(m) = mem_opt {
                    max_memory_kb = Some(max_memory_kb.map_or(m, |cur| cur.max(m)));
                }

                let (status, error, should_stop) = if oom || mem_kb > mem_limit_kb {
                    let mb = reported_mem_kb as f64 / 1024.0;
                    (
                        "MLE".to_string(),
                        Some(format!(
                            "Memory Limit Exceeded ({:.1} MB > {} MB)",
                            mb, effective_mem_mb
                        )),
                        true,
                    )
                } else if is_tle {
                    (
                        "TLE".to_string(),
                        Some(format!(
                            "Time Limit Exceeded ({:.2}s > {:.2}s)",
                            exec_ms as f64 / 1000.0,
                            effective_timeout as f64 / 1000.0
                        )),
                        true,
                    )
                } else if exit_code != 0 {
                    (
                        "RE".to_string(),
                        Some(if stderr.trim().is_empty() {
                            format!("JVM exited with code {}", exit_code)
                        } else {
                            stderr.trim().to_string()
                        }),
                        false,
                    )
                } else if truncated {
                    (
                        "RE".to_string(),
                        Some("Output limit exceeded (5 MB)".to_string()),
                        false,
                    )
                } else if !check_expected {
                    ("OK".to_string(), None, false)
                } else if compare_outputs(&stdout, &tc.expected_output, tc.order_sensitive) {
                    ("AC".to_string(), None, false)
                } else {
                    ("WA".to_string(), None, false)
                };

                results.push(TestCaseRunResult {
                    idx: tc.idx,
                    status,
                    input: tc.input_data.clone(),
                    expected: tc.expected_output.clone(),
                    actual: stdout,
                    runtime_ms: reported_rt,
                    memory_kb: mem_opt,
                    error,
                    columns: None,
                    rows: None,
                });

                if should_stop {
                    if let Some(mut w) = worker_opt.take() {
                        w.kill().await;
                    }
                    break;
                }
            }
            Err(_) => {
                if let Some(mut w) = worker_opt.take() {
                    w.kill().await;
                }
                let rt = effective_timeout as i64;
                if rt > max_runtime {
                    max_runtime = rt;
                }
                results.push(TestCaseRunResult {
                    idx: tc.idx,
                    status: "TLE".to_string(),
                    input: tc.input_data.clone(),
                    expected: tc.expected_output.clone(),
                    actual: String::new(),
                    runtime_ms: rt,
                    memory_kb: None,
                    error: Some(format!(
                        "Time Limit Exceeded (>{:.2}s)",
                        effective_timeout as f64 / 1000.0
                    )),
                    columns: None,
                    rows: None,
                });
                break;
            }
            Ok(Ok(_)) | Ok(Err(_)) => {
                let exit_code = worker.child.wait().await.ok().and_then(|s| s.code());
                if let Some(mut w) = worker_opt.take() {
                    w.kill().await;
                }
                if exit_code == Some(0) {
                    // User code invoked System.exit(0) (e.g. on JDK 24+ without SecurityManager)
                    use_standalone = true;
                    let fb = run_standalone_java_fallback(
                        &sandbox.path,
                        &fq_main,
                        tc,
                        file_mode,
                        multi_file_mode,
                        &filename,
                        &preset_paths,
                        effective_timeout,
                        effective_mem_mb,
                        check_expected,
                    )
                    .await?;
                    if fb.runtime_ms > max_runtime {
                        max_runtime = fb.runtime_ms;
                    }
                    if let Some(m) = fb.memory_kb {
                        max_memory_kb = Some(max_memory_kb.map_or(m, |cur| cur.max(m)));
                    }
                    let stop = fb.status == "TLE" || fb.status == "MLE";
                    results.push(fb);
                    if stop {
                        break;
                    }
                } else {
                    results.push(TestCaseRunResult {
                        idx: tc.idx,
                        status: "RE".to_string(),
                        input: tc.input_data.clone(),
                        expected: tc.expected_output.clone(),
                        actual: String::new(),
                        runtime_ms: 0,
                        memory_kb: None,
                        error: Some(format!(
                            "JVM terminated unexpectedly (code {:?})",
                            exit_code
                        )),
                        columns: None,
                        rows: None,
                    });
                }
            }
        }
    }

    if let Some(w) = worker_opt {
        w.shutdown().await;
    }

    let verdict = if check_expected {
        aggregate_verdict(&results)
    } else if results.iter().any(|r| r.status == "MLE") {
        "MLE".to_string()
    } else if results.iter().any(|r| r.status == "TLE") {
        "TLE".to_string()
    } else if results.iter().any(|r| r.status == "RE") {
        "RE".to_string()
    } else {
        "OK".to_string()
    };

    Ok(JudgeRunResponse {
        verdict,
        runtime_ms: max_runtime,
        memory_kb: max_memory_kb,
        compile_error: None,
        results,
    })
}

#[cfg(test)]
mod b64_tests {
    use super::*;

    #[test]
    fn roundtrip_b64_utf8() {
        for s in ["", "a", "ab", "abc", "Xin chào PTIT 2026!\n123 456\r\n"] {
            let enc = b64_encode(s.as_bytes());
            let dec = b64_decode(&enc);
            assert_eq!(dec, s.as_bytes());
        }
    }

    #[test]
    fn parse_jdk_major_version_handles_legacy_and_modern_strings() {
        assert_eq!(
            parse_jdk_major_version("java version \"1.8.0_401\"\nJava(TM) SE"),
            Some(8)
        );
        assert_eq!(
            parse_jdk_major_version("openjdk version \"17.0.10\" 2024-01-16"),
            Some(17)
        );
        assert_eq!(
            parse_jdk_major_version("openjdk version \"21.0.2\" 2024-01-16 LTS"),
            Some(21)
        );
        assert_eq!(
            parse_jdk_major_version("java version \"25.0.4.1\" 2026-08-18 LTS"),
            Some(25)
        );
        assert_eq!(parse_jdk_major_version("unavailable"), None);
    }
}
