param(
    [int]$MariaDbPort = 3307,
    [switch]$Release,
    [switch]$ResetDb,
    [switch]$InstallSqlServer,
    [switch]$SkipVerify,
    [string]$MariaDbZipUrl = "https://archive.mariadb.org/mariadb-11.4.14/winx64-packages/mariadb-11.4.14-winx64.zip",
    [string]$MariaDbZipPath = ""
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "   STCode Local - Full Environment Setup" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

function Update-SessionPath {
    $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    $cargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
    $extraBins = @($cargoBin)
    foreach ($optBin in @("C:\msys64\ucrt64\bin", "C:\Program Files\Go\bin")) {
        if (Test-Path $optBin) {
            $extraBins += $optBin
        }
    }
    $parts = @()
    foreach ($chunk in (@($machinePath, $userPath) + $extraBins + @($env:PATH))) {
        if ($chunk) {
            $parts += ($chunk -split ';')
        }
    }
    $dedup = New-Object System.Collections.Generic.List[string]
    $seen = New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
    foreach ($p in $parts) {
        $trimmed = $p.Trim()
        if ($trimmed -and $seen.Add($trimmed)) {
            $dedup.Add($trimmed)
        }
    }
    $env:PATH = $dedup -join ';'
}

function Install-WingetPackage {
    param(
        [string]$PackageId,
        [string]$Label
    )
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "winget is not available to install $Label ($PackageId). Please install $Label manually and re-run .\setup.ps1."
    }
    Write-Host "[INSTALL] Installing $Label via winget ($PackageId)..." -ForegroundColor Yellow
    & winget install -e --id $PackageId --accept-package-agreements --accept-source-agreements --silent
    if ($LASTEXITCODE -ne 0) {
        throw "winget failed to install $Label ($PackageId) with exit code $LASTEXITCODE"
    }
    Update-SessionPath
}

function Test-RealPython {
    $cmd = Get-Command python -ErrorAction SilentlyContinue
    if (-not $cmd) { return $false }
    if ($cmd.Source -like "*\WindowsApps\python.exe") { return $false }
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $ver = & python -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')" 2>$null
    $ok = ($LASTEXITCODE -eq 0) -and ($ver -match '^\d+\.\d+')
    $ErrorActionPreference = $prevPref
    return $ok
}

function Test-CommandOk {
    param([string]$Exe, [string[]]$CmdArgs)
    if (-not (Get-Command $Exe -ErrorAction SilentlyContinue)) { return $false }
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    & $Exe @CmdArgs 2>$null | Out-Null
    $ok = ($LASTEXITCODE -eq 0)
    $ErrorActionPreference = $prevPref
    return $ok
}

function Get-FirstOutputLine {
    param([string]$Exe, [string[]]$CmdArgs)
    if (-not (Get-Command $Exe -ErrorAction SilentlyContinue)) { return $null }
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $lines = & $Exe @CmdArgs 2>&1
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prevPref
    if ($code -ne 0) { return $null }
    $first = $lines | ForEach-Object { $_.ToString().Trim() } | Where-Object { $_ } | Select-Object -First 1
    return $first
}

function Test-MsvcLinkerAvailable {
    $linkCmd = Get-Command "link.exe" -ErrorAction SilentlyContinue
    if ($linkCmd -and ($linkCmd.Source -notlike "*\Git\*") -and ($linkCmd.Source -notlike "*\msys64\*")) {
        return $true
    }
    $vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
    if (Test-Path $vswhere) {
        $prevPref = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        $vsPath = (& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null | Select-Object -First 1)
        $ErrorActionPreference = $prevPref
        if ($vsPath -and $vsPath.Trim()) {
            return $true
        }
    }
    return $false
}

function Get-RustGnuToolchainFallback {
    if (-not (Get-Command rustup -ErrorAction SilentlyContinue)) { return $null }
    if (-not (Test-CommandOk "gcc" @("--version"))) { return $null }
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $active = (& rustup show active-toolchain 2>$null | Select-Object -First 1)
    $installed = (& rustup toolchain list 2>$null)
    $ErrorActionPreference = $prevPref
    if ($active -and ($active -match '-gnu\b')) {
        return $null
    }
    if (Test-MsvcLinkerAvailable) {
        return $null
    }
    $hasGnu = $installed | Where-Object { $_ -match '^stable-x86_64-pc-windows-gnu\b' } | Select-Object -First 1
    if ($hasGnu) {
        return "+stable-x86_64-pc-windows-gnu"
    }
    return $null
}

# ----------------------------------------------------------------------------
# Step 1: Check / Install core toolchains (Rust, Node, pnpm, Python, JDK, sqlcmd)
# ----------------------------------------------------------------------------
Write-Host "`n[1/6] Checking core toolchains..." -ForegroundColor Cyan
Update-SessionPath

# Rust (cargo / rustc)
if (-not (Test-CommandOk "cargo" @("--version"))) {
    Install-WingetPackage -PackageId "Rustlang.Rustup" -Label "Rust (rustup)"
    if (Get-Command rustup -ErrorAction SilentlyContinue) {
        $prevPref = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        & rustup default stable 2>$null | Out-Null
        $ErrorActionPreference = $prevPref
    }
}
if (-not (Test-CommandOk "cargo" @("--version"))) {
    throw "cargo is still not available on PATH. Restart your terminal and re-run .\setup.ps1."
}
Write-Host "[OK] Rust: $(cargo --version)" -ForegroundColor Green

# Node.js
if (-not (Test-CommandOk "node" @("--version"))) {
    Install-WingetPackage -PackageId "OpenJS.NodeJS.LTS" -Label "Node.js LTS"
}
if (-not (Test-CommandOk "node" @("--version"))) {
    throw "node is not available on PATH. Restart your terminal and re-run .\setup.ps1."
}
Write-Host "[OK] Node.js: $(node --version)" -ForegroundColor Green

# pnpm
if (-not (Test-CommandOk "pnpm" @("--version"))) {
    Write-Host "[INSTALL] Enabling pnpm..." -ForegroundColor Yellow
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    if (Get-Command corepack -ErrorAction SilentlyContinue) {
        & corepack enable 2>$null | Out-Null
        & corepack prepare pnpm@latest --activate 2>$null | Out-Null
    }
    if (-not (Test-CommandOk "pnpm" @("--version"))) {
        & npm install -g pnpm
    }
    $ErrorActionPreference = $prevPref
    Update-SessionPath
}
if (-not (Test-CommandOk "pnpm" @("--version"))) {
    throw "pnpm installation failed. Install pnpm manually (npm install -g pnpm) and re-run .\setup.ps1."
}
Write-Host "[OK] pnpm: $(pnpm --version)" -ForegroundColor Green

# Python 3
if (-not (Test-RealPython)) {
    Install-WingetPackage -PackageId "Python.Python.3.13" -Label "Python 3.13"
    if (-not (Test-RealPython)) {
        $pyCand = Get-ChildItem -Path "$env:LOCALAPPDATA\Programs\Python\Python3*" -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
        if ($pyCand) {
            $env:PATH = "$($pyCand.FullName);$($pyCand.FullName)\Scripts;$env:PATH"
        }
    }
}
if (Test-RealPython) {
    Write-Host "[OK] Python: $(python --version)" -ForegroundColor Green
} else {
    Write-Host "[WARN] Python 3 not detected (Python judge disabled until Python 3 is on PATH)" -ForegroundColor Yellow
}

# Java JDK 17+
if ((-not (Test-CommandOk "javac" @("-version"))) -or (-not (Test-CommandOk "java" @("-version")))) {
    Install-WingetPackage -PackageId "EclipseAdoptium.Temurin.17.JDK" -Label "Eclipse Temurin JDK 17"
}
if (Test-CommandOk "javac" @("-version")) {
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $javacVer = (& javac -version 2>&1 | Select-Object -First 1)
    $ErrorActionPreference = $prevPref
    Write-Host "[OK] Java JDK: $javacVer" -ForegroundColor Green
} else {
    Write-Host "[WARN] javac not detected (Java judge disabled until JDK is on PATH)" -ForegroundColor Yellow
}

# sqlcmd CLI
if (-not (Get-Command sqlcmd -ErrorAction SilentlyContinue)) {
    try {
        Install-WingetPackage -PackageId "Microsoft.Sqlcmd" -Label "Microsoft Sqlcmd"
    } catch {
        Write-Host "[WARN] Could not auto-install sqlcmd: $_" -ForegroundColor Yellow
    }
}
if (Get-Command sqlcmd -ErrorAction SilentlyContinue) {
    Write-Host "[OK] sqlcmd ready" -ForegroundColor Green
} else {
    Write-Host "[WARN] sqlcmd not found (T-SQL judge unavailable without sqlcmd + SQL Server)" -ForegroundColor Yellow
}

# DSA Multi-Language Judge Toolchains (C, C++17, JavaScript/Node.js, Rust, Go — optional/non-fatal)
Write-Host "`nChecking DSA multi-language toolchains (C, C++, JS, Rust, Go)..." -ForegroundColor Cyan

$GccVer = Get-FirstOutputLine "gcc" @("--version")
if ($GccVer) {
    Write-Host "[OK] C (GCC): $GccVer" -ForegroundColor Green
} else {
    Write-Host "[WARN] gcc not detected (C judge disabled — optional)" -ForegroundColor Yellow
    Write-Host "       Install via MSYS2 UCRT64: pacman -S mingw-w64-ucrt-x86_64-gcc" -ForegroundColor DarkYellow
    Write-Host "       Or via winget:            winget install BrechtSanders.WinLibs.POSIX.UCRT" -ForegroundColor DarkYellow
}

$GppVer = Get-FirstOutputLine "g++" @("--version")
if ($GppVer) {
    Write-Host "[OK] C++17 (G++): $GppVer" -ForegroundColor Green
} else {
    Write-Host "[WARN] g++ not detected (C++17 judge disabled — optional)" -ForegroundColor Yellow
    Write-Host "       Install via MSYS2 UCRT64: pacman -S mingw-w64-ucrt-x86_64-gcc" -ForegroundColor DarkYellow
    Write-Host "       Or via winget:            winget install BrechtSanders.WinLibs.POSIX.UCRT" -ForegroundColor DarkYellow
}

$NodeVer = Get-FirstOutputLine "node" @("--version")
if ($NodeVer) {
    Write-Host "[OK] JavaScript (Node.js): $NodeVer" -ForegroundColor Green
} else {
    Write-Host "[WARN] node not detected (JavaScript judge disabled — optional)" -ForegroundColor Yellow
    Write-Host "       Install via winget: winget install OpenJS.NodeJS.LTS" -ForegroundColor DarkYellow
}

$RustcVer = Get-FirstOutputLine "rustc" @("--version")
if ($RustcVer) {
    Write-Host "[OK] Rust (rustc): $RustcVer" -ForegroundColor Green
} else {
    Write-Host "[WARN] rustc not detected (Rust judge disabled — optional)" -ForegroundColor Yellow
    Write-Host "       Install via winget: winget install Rustlang.Rustup" -ForegroundColor DarkYellow
}

$GoVer = Get-FirstOutputLine "go" @("version")
if ($GoVer) {
    Write-Host "[OK] Go: $GoVer" -ForegroundColor Green
} else {
    Write-Host "[WARN] go not detected (Go judge disabled — optional)" -ForegroundColor Yellow
    Write-Host "       Install via winget: winget install GoLang.Go (then restart your terminal)" -ForegroundColor DarkYellow
}

# ----------------------------------------------------------------------------
# Step 2: Portable MariaDB binaries + data directory initialization
# ----------------------------------------------------------------------------
Write-Host "`n[2/6] Setting up Portable MariaDB (127.0.0.1:$MariaDbPort)..." -ForegroundColor Cyan
$MariaDir = Join-Path $RootDir "runtime\mariadb"
$MariaBinDir = Join-Path $MariaDir "bin"
$MariadbdExe = Join-Path $MariaBinDir "mariadbd.exe"
$MariaClientExe = Join-Path $MariaBinDir "mariadb.exe"
$MariaStartScript = Join-Path $MariaDir "start_mariadb.ps1"

if ((-not (Test-Path $MariadbdExe)) -or (-not (Test-Path $MariaClientExe))) {
    New-Item -ItemType Directory -Path $MariaDir -Force | Out-Null
    $tempExtract = Join-Path $env:TEMP ("stcode_mariadb_extract_" + [guid]::NewGuid().ToString("N").Substring(0, 8))
    $tempZip = Join-Path $env:TEMP ("stcode_mariadb_" + [guid]::NewGuid().ToString("N").Substring(0, 8) + ".zip")
    $downloadedTempZip = $false

    try {
        if ($MariaDbZipPath -and (Test-Path $MariaDbZipPath)) {
            $zipToUse = $MariaDbZipPath
            Write-Host "Extracting MariaDB from local archive $zipToUse ..." -ForegroundColor Cyan
        } else {
            Write-Host "Downloading Portable MariaDB 11.4.14 Win64 (~93 MB)..." -ForegroundColor Cyan
            if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
                & curl.exe -fL --retry 3 -o $tempZip $MariaDbZipUrl
                if ($LASTEXITCODE -ne 0) {
                    throw "curl.exe failed to download MariaDB archive (exit code $LASTEXITCODE)"
                }
            } else {
                Invoke-WebRequest -Uri $MariaDbZipUrl -OutFile $tempZip -UseBasicParsing
            }
            $zipToUse = $tempZip
            $downloadedTempZip = $true
        }

        Write-Host "Extracting Portable MariaDB into $MariaDir ..." -ForegroundColor Cyan
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [System.IO.Compression.ZipFile]::ExtractToDirectory($zipToUse, $tempExtract)

        $foundExe = Get-ChildItem -Path $tempExtract -Filter "mariadbd.exe" -Recurse -File | Select-Object -First 1
        if (-not $foundExe) {
            throw "Extracted archive does not contain mariadbd.exe"
        }
        $pkgRoot = Split-Path -Parent (Split-Path -Parent $foundExe.FullName)

        $preserveNames = @("my.ini", "start_mariadb.ps1", "stop_mariadb.ps1", "data", "mariadb.pid")
        Get-ChildItem -Path $pkgRoot -Force | ForEach-Object {
            if ($preserveNames -contains $_.Name) { return }
            $dest = Join-Path $MariaDir $_.Name
            if (Test-Path $dest) {
                Remove-Item -Path $dest -Recurse -Force
            }
            Copy-Item -Path $_.FullName -Destination $dest -Recurse -Force
        }
        Write-Host "[OK] Portable MariaDB binaries installed at $MariaDir" -ForegroundColor Green
    } finally {
        if ($downloadedTempZip -and (Test-Path $tempZip)) {
            Remove-Item -Path $tempZip -Force -ErrorAction SilentlyContinue
        }
        if (Test-Path $tempExtract) {
            Remove-Item -Path $tempExtract -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
} else {
    Write-Host "[OK] Portable MariaDB binaries already present" -ForegroundColor Green
}

if (Test-Path $MariaStartScript) {
    & powershell -ExecutionPolicy Bypass -File $MariaStartScript -Port $MariaDbPort
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to initialize/start portable MariaDB on port $MariaDbPort"
    }
} else {
    throw "Missing $MariaStartScript"
}

# ----------------------------------------------------------------------------
# Step 3: SQL Server stcode_sandbox initialization (optional / non-fatal)
# ----------------------------------------------------------------------------
Write-Host "`n[3/6] Checking SQL Server sandbox (stcode_sandbox)..." -ForegroundColor Cyan
$MssqlReady = $false
$MssqlInstanceUsed = $null

function Initialize-MssqlSandbox {
    $candidates = @()
    if ($env:STCODE_MSSQL_SERVER) { $candidates += $env:STCODE_MSSQL_SERVER }
    $candidates += @("localhost", "localhost\SQLEXPRESS", "(localdb)\MSSQLLocalDB")
    $candidates = $candidates | Select-Object -Unique

    foreach ($inst in $candidates) {
        $prevPref = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        sqlcmd -S $inst -E -C -l 3 -t 5 -Q "IF DB_ID('stcode_sandbox') IS NULL CREATE DATABASE stcode_sandbox;" 2>$null | Out-Null
        $code = $LASTEXITCODE
        $ErrorActionPreference = $prevPref
        if ($code -eq 0) {
            return $inst
        }
    }
    return $null
}

if (Get-Command sqlcmd -ErrorAction SilentlyContinue) {
    # Attempt to start stopped MSSQL services if any exist
    $mssqlServices = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq 'MSSQLSERVER' -or $_.Name -like 'MSSQL$*' }
    foreach ($svc in $mssqlServices) {
        if ($svc.Status -ne 'Running') {
            try {
                Start-Service -Name $svc.Name -ErrorAction Stop
                Write-Host "[OK] Started Windows service $($svc.Name)" -ForegroundColor Green
            } catch {
                Write-Host "[WARN] Service $($svc.Name) is stopped (start as Administrator if you need T-SQL judge)" -ForegroundColor Yellow
            }
        }
    }

    $MssqlInstanceUsed = Initialize-MssqlSandbox
    if ((-not $MssqlInstanceUsed) -and $InstallSqlServer -and (-not $mssqlServices)) {
        try {
            Install-WingetPackage -PackageId "Microsoft.SQLServer.2022.Express" -Label "SQL Server 2022 Express"
            $MssqlInstanceUsed = Initialize-MssqlSandbox
        } catch {
            Write-Host "[WARN] SQL Server Express installation failed: $_" -ForegroundColor Yellow
        }
    }

    if ($MssqlInstanceUsed) {
        $MssqlReady = $true
        $env:STCODE_MSSQL_SERVER = $MssqlInstanceUsed
        Write-Host "[OK] SQL Server ($MssqlInstanceUsed) / stcode_sandbox ready" -ForegroundColor Green
    } else {
        Write-Host "[WARN] No reachable SQL Server instance found (Python, Java, MySQL/MariaDB, Courses & Quiz work normally)." -ForegroundColor Yellow
        Write-Host "       To install SQL Server Express for T-SQL judge, run: .\setup.ps1 -InstallSqlServer" -ForegroundColor DarkYellow
    }
}

# ----------------------------------------------------------------------------
# Step 4: Install frontend dependencies & build SPA bundle
# ----------------------------------------------------------------------------
Write-Host "`n[4/6] Installing frontend packages & building frontend/dist..." -ForegroundColor Cyan
$FrontendDir = Join-Path $RootDir "frontend"
Push-Location $FrontendDir
try {
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    pnpm install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[WARN] Frozen lockfile install failed; retrying with pnpm install..." -ForegroundColor Yellow
        pnpm install
    }
    $ErrorActionPreference = $prevPref
    if ($LASTEXITCODE -ne 0) {
        throw "pnpm install failed with exit code $LASTEXITCODE"
    }

    pnpm build
    if ($LASTEXITCODE -ne 0) {
        throw "pnpm build failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}
Write-Host "[OK] Frontend built at frontend/dist" -ForegroundColor Green

# ----------------------------------------------------------------------------
# Step 5: Build Rust backend
# ----------------------------------------------------------------------------
Write-Host "`n[5/6] Building Rust backend..." -ForegroundColor Cyan
$BackendDir = Join-Path $RootDir "backend"
$ProfileDir = if ($Release) { "release" } else { "debug" }
$BinPath = Join-Path $BackendDir "target\$ProfileDir\stcode-backend.exe"

$runningBackend = Get-Process -Name "stcode-backend" -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $BinPath }
if ($runningBackend) {
    Write-Host "[INFO] Stopping running stcode-backend.exe before rebuilding..." -ForegroundColor Yellow
    $runningBackend | Stop-Process -Force
    Start-Sleep -Milliseconds 300
}

$CargoToolchain = Get-RustGnuToolchainFallback
$CargoArgs = @()
if ($CargoToolchain) {
    Write-Host "[INFO] MSVC link.exe not detected; building Rust backend with $CargoToolchain (GCC linker)." -ForegroundColor Yellow
    $CargoArgs += $CargoToolchain
}
$CargoArgs += "build"
if ($Release) {
    $CargoArgs += "--release"
}

Push-Location $BackendDir
try {
    & cargo @CargoArgs
    if ($LASTEXITCODE -ne 0) {
        if (-not $CargoToolchain) {
            throw "cargo build failed with exit code $LASTEXITCODE. On Windows without Visual Studio C++ Build Tools (link.exe), install MSYS2 GCC and run: rustup toolchain install stable-x86_64-pc-windows-gnu"
        }
        throw "cargo $($CargoArgs -join ' ') failed with exit code $LASTEXITCODE"
    }
} finally {
    Pop-Location
}
Write-Host "[OK] Backend binary built at $BinPath" -ForegroundColor Green

# ----------------------------------------------------------------------------
# Step 6: Initialize & seed SQLite database (data/stcode.db)
# ----------------------------------------------------------------------------
Write-Host "`n[6/6] Initializing SQLite database..." -ForegroundColor Cyan
$DbPath = Join-Path $RootDir "data\stcode.db"
$SeedDir = Join-Path $RootDir "data\seed"

if ($ResetDb) {
    Write-Host "[WARN] -ResetDb specified: removing existing data/stcode.db* ..." -ForegroundColor Yellow
    foreach ($suffix in @("", "-shm", "-wal")) {
        $targetFile = "$DbPath$suffix"
        if (Test-Path $targetFile) {
            Remove-Item -Path $targetFile -Force
        }
    }
}

$seedOutput = & $BinPath --db $DbPath seed --path $SeedDir
if ($LASTEXITCODE -ne 0) {
    throw "Database seed failed with exit code $LASTEXITCODE"
}
Write-Host $seedOutput
Write-Host "[OK] SQLite database ready at $DbPath" -ForegroundColor Green

# ----------------------------------------------------------------------------
# Verification summary
# ----------------------------------------------------------------------------
if (-not $SkipVerify) {
    Write-Host "`n=== Setup Verification ===" -ForegroundColor Cyan
    Write-Host "  - MariaDB (127.0.0.1:$MariaDbPort): ready"
    if ($MssqlReady) {
        Write-Host "  - SQL Server ($MssqlInstanceUsed / stcode_sandbox): ready"
    } else {
        Write-Host "  - SQL Server: not connected (optional for T-SQL judge)"
    }
    Write-Host ("  - C (GCC): " + $(if ($GccVer) { $GccVer } else { "not installed (optional)" }))
    Write-Host ("  - C++17 (G++): " + $(if ($GppVer) { $GppVer } else { "not installed (optional)" }))
    Write-Host ("  - JavaScript (Node.js): " + $(if ($NodeVer) { $NodeVer } else { "not installed (optional)" }))
    Write-Host ("  - Rust (rustc): " + $(if ($RustcVer) { $RustcVer } else { "not installed (optional)" }))
    Write-Host ("  - Go: " + $(if ($GoVer) { $GoVer } else { "not installed (optional)" }))
    if (Test-RealPython) {
        $env:STCODE_VERIFY_DB = $DbPath
        $dbStats = @"
import os, sqlite3
conn = sqlite3.connect(os.environ['STCODE_VERIFY_DB'])
cur = conn.cursor()
for t in ('courses', 'modules', 'lessons', 'sql_datasets', 'problems', 'test_cases', 'quiz_questions'):
    print(f'  - {t}: {cur.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]}')
"@ | python -
        Remove-Item Env:STCODE_VERIFY_DB -ErrorAction SilentlyContinue
        Write-Host "SQLite content summary:" -ForegroundColor White
        if ($dbStats) {
            $dbStats | ForEach-Object { Write-Host $_ }
        }
    }
}

Write-Host "`n========================================" -ForegroundColor Green
Write-Host " Setup complete!" -ForegroundColor Green
Write-Host " Run .\start.ps1 to launch STCode Local on http://127.0.0.1:8080" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green
