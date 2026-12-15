use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;

use regex::Regex;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

use crate::judge::win_limits::WinJobObject;
use crate::judge::{
    aggregate_verdict, compare_text_output, run_command_with_limits, sanitize_sandbox_filename,
    JudgeTestInput, TempSandboxDir, MAX_OUTPUT_BYTES,
};
use crate::models::{JudgeRunResponse, TestCaseRunResult};

#[derive(Debug, Clone)]
pub struct JavaSourceInfo {
    pub package_name: Option<String>,
    pub file_class_name: String,
    pub main_class_name: String,
}

fn strip_java_comments_and_strings(src: &str) -> String {
    let bytes = src.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;
    while i < len {
        if i + 1 < len && bytes[i] == b'/' && bytes[i + 1] == b'/' {
            i += 2;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
        } else if i + 1 < len && bytes[i] == b'/' && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                if bytes[i] == b'\n' {
                    out.push('\n');
                }
                i += 1;
            }
            i = (i + 2).min(len);
        } else if bytes[i] == b'"' {
            out.push(' ');
            i += 1;
            while i < len && bytes[i] != b'"' {
                if bytes[i] == b'\\' && i + 1 < len {
                    i += 2;
                } else {
                    i += 1;
                }
            }
            i = (i + 1).min(len);
        } else if bytes[i] == b'\'' {
            out.push(' ');
            i += 1;
            while i < len && bytes[i] != b'\'' {
                if bytes[i] == b'\\' && i + 1 < len {
                    i += 2;
                } else {
                    i += 1;
                }
            }
            i = (i + 1).min(len);
        } else {
            out.push(bytes[i] as char);
            i += 1;
        }
    }
    out
}

pub fn inspect_java_source(src: &str) -> JavaSourceInfo {
    let cleaned = strip_java_comments_and_strings(src);

    let pkg_re = Regex::new(r"(?m)^\s*package\s+([A-Za-z_][A-Za-z0-9_.]*)\s*;").unwrap();
    let package_name = pkg_re
        .captures(&cleaned)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string());

    let public_class_re = Regex::new(
        r"\bpublic\s+(?:(?:final|abstract|sealed|non-sealed)\s+)*class\s+([A-Za-z_][A-Za-z0-9_]*)\b",
    )
    .unwrap();
    let public_class = public_class_re
        .captures(&cleaned)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_string());

    // Find all top-level class declarations with brace depth 0 and detect which contains main()
    let class_decl_re = Regex::new(
        r"\bclass\s+([A-Za-z_][A-Za-z0-9_]*)\b",
    )
    .unwrap();
    let main_re = Regex::new(
        r"\b(?:public\s+static|static\s+public)\s+void\s+main\s*\(",
    )
    .unwrap();

    let mut top_level_classes: Vec<(String, usize, usize)> = Vec::new();
    let mut depth: i32 = 0;
    let chars: Vec<(usize, char)> = cleaned.char_indices().collect();
    let mut idx = 0;
    while idx < chars.len() {
        let (byte_pos, ch) = chars[idx];
        if depth == 0 {
            if let Some(m) = class_decl_re.find_at(&cleaned, byte_pos) {
                if m.start() == byte_pos {
                    if let Some(cap) = class_decl_re.captures(&cleaned[byte_pos..]) {
                        let name = cap[1].to_string();
                        // Advance to opening brace of this class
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
                                        top_level_classes.push((name, start_body, end_body));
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
        if ch == '{' {
            depth += 1;
        } else if ch == '}' {
            depth = (depth - 1).max(0);
        }
        idx += 1;
    }

    let class_with_main = top_level_classes
        .iter()
        .find(|(_, start, end)| main_re.is_match(&cleaned[*start..=*end]))
        .map(|(name, _, _)| name.clone());

    let first_class = top_level_classes.first().map(|(n, _, _)| n.clone());

    let main_class_name = class_with_main
        .clone()
        .or_else(|| public_class.clone())
        .or_else(|| first_class.clone())
        .unwrap_or_else(|| "Main".to_string());

    let file_class_name = public_class.unwrap_or_else(|| main_class_name.clone());

    JavaSourceInfo {
        package_name,
        file_class_name,
        main_class_name,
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

    public static void main(String[] args) throws Exception {
        if (args.length < 2) return;
        Locale.setDefault(Locale.US);
        long rawBootMs = ManagementFactory.getRuntimeMXBean().getUptime();
        long bootMs = Math.max(40L, Math.min(120L, rawBootMs));
        File userDir = new File(args[0]);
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

        protoOut.println("READY");
        protoOut.flush();

        String line;
        while ((line = protoIn.readLine()) != null) {
            if (line.equals("QUIT")) break;
            if (!line.startsWith("RUN\t")) continue;

            String[] parts = line.split("\t", -1);
            if (parts.length < 5) continue;

            boolean fileMode = "1".equals(parts[1]);
            String filename = new String(b64Dec.decode(parts[2]), StandardCharsets.UTF_8);
            byte[] inputBytes = b64Dec.decode(parts[3]);
            int maxOut = Integer.parseInt(parts[4]);

            if (fileMode) {
                Path basePath = userDir.toPath().toAbsolutePath().normalize();
                Path target = basePath.resolve(filename).normalize();
                if (!target.startsWith(basePath)) {
                    target = basePath.resolve("DATA.in");
                }
                if (target.getParent() != null) {
                    Files.createDirectories(target.getParent());
                }
                Files.write(target, inputBytes);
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
            InputStream userIn = new ByteArrayInputStream(fileMode ? new byte[0] : inputBytes);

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

fn b64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i];
        let b1 = if i + 1 < input.len() { input[i + 1] } else { 0 };
        let b2 = if i + 2 < input.len() { input[i + 2] } else { 0 };
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if i + 1 < input.len() {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < input.len() {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

fn b64_decode(input: &str) -> Vec<u8> {
    fn val(b: u8) -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() * 3 / 4);
    let mut buf = [0u8; 4];
    let mut n = 0usize;
    for &b in bytes {
        if b == b'=' {
            break;
        }
        if let Some(v) = val(b) {
            buf[n] = v;
            n += 1;
            if n == 4 {
                out.push((buf[0] << 2) | (buf[1] >> 4));
                out.push((buf[1] << 4) | (buf[2] >> 2));
                out.push((buf[2] << 6) | buf[3]);
                n = 0;
            }
        }
    }
    if n == 2 {
        out.push((buf[0] << 2) | (buf[1] >> 4));
    } else if n == 3 {
        out.push((buf[0] << 2) | (buf[1] >> 4));
        out.push((buf[1] << 4) | (buf[2] >> 2));
    }
    out
}

async fn ensure_java_runner_compiled(sandbox_root: &Path) -> anyhow::Result<PathBuf> {
    let runner_dir = sandbox_root.join("_runner_v1");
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
        cmd.args([
            &xms,
            &xmx,
            "-XX:+UseSerialGC",
            "-Djava.security.manager=allow",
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
    let sandbox = TempSandboxDir::create(sandbox_root)?;
    let info = inspect_java_source(code);

    let source_filename = format!("{}.java", info.file_class_name);
    let source_path = sandbox.path.join(&source_filename);
    std::fs::write(&source_path, code.as_bytes())?;

    // Compile with javac -encoding UTF-8 -d <sandbox> <source_filename>
    let mut javac = Command::new("javac");
    javac
        .args(["-encoding", "UTF-8", "-d"])
        .arg(&sandbox.path)
        .arg(&source_filename)
        .current_dir(&sandbox.path);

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

    let fq_main = match &info.package_name {
        Some(pkg) => format!("{}.{}", pkg, info.main_class_name),
        None => info.main_class_name.clone(),
    };

    let effective_timeout = time_limit_ms.clamp(200, 20_000);
    let effective_mem_mb = memory_limit_mb.clamp(16, 2048);
    let mem_limit_kb = (effective_mem_mb * 1024) as i64;
    let file_mode = input_mode.eq_ignore_ascii_case("file");
    let filename = sanitize_sandbox_filename(input_filename);
    let filename_b64 = b64_encode(filename.as_bytes());

    let mut results = Vec::with_capacity(tests.len());
    let mut max_runtime = 0i64;
    let mut max_memory_kb: Option<i64> = None;

    let mut worker_opt: Option<JavaWorker> =
        Some(JavaWorker::spawn(&runner_dir, &sandbox.path, &fq_main, effective_mem_mb).await?);

    for tc in tests {
        if worker_opt.is_none() {
            worker_opt = Some(
                JavaWorker::spawn(&runner_dir, &sandbox.path, &fq_main, effective_mem_mb).await?,
            );
        }
        let worker = worker_opt.as_mut().unwrap();

        let input_b64 = b64_encode(tc.input_data.as_bytes());
        let req_line = format!(
            "RUN\t{}\t{}\t{}\t{}\n",
            if file_mode { "1" } else { "0" },
            filename_b64,
            input_b64,
            MAX_OUTPUT_BYTES
        );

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
                } else if compare_text_output(&stdout, &tc.expected_output) {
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
}
