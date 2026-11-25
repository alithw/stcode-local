param(
    [int]$Port = 8080,
    [int]$MariaDbPort = 3307,
    [switch]$Release,
    [switch]$SkipSeed
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

Write-Host "=== STCode Local Launcher ===" -ForegroundColor Cyan

# 1. Detect SQL Server instance and ensure stcode_sandbox exists (non-fatal if MSSQL stopped)
function Resolve-MssqlInstance {
    param([string]$Preferred)
    $candidates = @()
    if ($Preferred) { $candidates += $Preferred }
    $candidates += @("localhost", "localhost\SQLEXPRESS", "(localdb)\MSSQLLocalDB")
    $candidates = $candidates | Select-Object -Unique

    foreach ($inst in $candidates) {
        $prevPref = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        sqlcmd -S $inst -E -C -l 2 -t 3 -Q "IF DB_ID('stcode_sandbox') IS NULL CREATE DATABASE stcode_sandbox;" 2>$null | Out-Null
        $code = $LASTEXITCODE
        $ErrorActionPreference = $prevPref
        if ($code -eq 0) {
            return $inst
        }
    }
    return $null
}

if (Get-Command sqlcmd -ErrorAction SilentlyContinue) {
    $mssqlInst = Resolve-MssqlInstance -Preferred $env:STCODE_MSSQL_SERVER
    if ($mssqlInst) {
        $env:STCODE_MSSQL_SERVER = $mssqlInst
        Write-Host "[OK] SQL Server ($mssqlInst) / stcode_sandbox ready" -ForegroundColor Green
    } else {
        Write-Host "[WARN] SQL Server not reachable (T-SQL judge disabled until MSSQLSERVER/SQLEXPRESS runs)" -ForegroundColor Yellow
    }
} else {
    Write-Host "[WARN] sqlcmd not found (run .\setup.ps1 if you want T-SQL judge)" -ForegroundColor Yellow
}

# 2. Ensure portable MariaDB is running on 127.0.0.1:$MariaDbPort
$MariaDir = Join-Path $RootDir "runtime\mariadb"
$MariaExe = Join-Path $MariaDir "bin\mariadbd.exe"
$MariaScript = Join-Path $MariaDir "start_mariadb.ps1"
if ((Test-Path $MariaExe) -and (Test-Path $MariaScript)) {
    & powershell -ExecutionPolicy Bypass -File $MariaScript -Port $MariaDbPort
} elseif (Test-Path $MariaScript) {
    Write-Host "[WARN] Portable MariaDB binaries not installed yet. Run .\setup.ps1 to download them." -ForegroundColor Yellow
} else {
    Write-Host "[WARN] Portable MariaDB script not found at $MariaScript" -ForegroundColor Yellow
}

# 3. Ensure frontend dist exists (build automatically if missing)
$FrontendDir = Join-Path $RootDir "frontend"
$FrontendIndex = Join-Path $FrontendDir "dist\index.html"
if (-not (Test-Path $FrontendIndex)) {
    if (Get-Command pnpm -ErrorAction SilentlyContinue) {
        Write-Host "Frontend build not found; building frontend..." -ForegroundColor Cyan
        Push-Location $FrontendDir
        try {
            if (-not (Test-Path (Join-Path $FrontendDir "node_modules"))) {
                pnpm install --frozen-lockfile
                if ($LASTEXITCODE -ne 0) {
                    pnpm install
                }
                if ($LASTEXITCODE -ne 0) {
                    throw "pnpm install failed with exit code $LASTEXITCODE"
                }
            }
            pnpm build
            if ($LASTEXITCODE -ne 0) {
                throw "pnpm build failed with exit code $LASTEXITCODE"
            }
        } finally {
            Pop-Location
        }
    } else {
        Write-Host "[WARN] frontend/dist/index.html missing and pnpm not found. Run .\setup.ps1 first." -ForegroundColor Yellow
    }
}

# 4. Build or locate Rust backend binary
$BackendDir = Join-Path $RootDir "backend"
$ProfileDir = if ($Release) { "release" } else { "debug" }
$BinPath = Join-Path $BackendDir "target\$ProfileDir\stcode-backend.exe"

$NeedsBuild = -not (Test-Path $BinPath)
if (-not $NeedsBuild) {
    $BinTime = (Get-Item $BinPath).LastWriteTimeUtc
    $NewerSrc = Get-ChildItem -Path (Join-Path $BackendDir "src"), (Join-Path $BackendDir "migrations"), (Join-Path $BackendDir "Cargo.toml") -Recurse -File -ErrorAction SilentlyContinue |
        Where-Object { $_.LastWriteTimeUtc -gt $BinTime } |
        Select-Object -First 1
    if ($NewerSrc) {
        $NeedsBuild = $true
    }
}

if ($NeedsBuild) {
    $runningBackend = Get-Process -Name "stcode-backend" -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $BinPath }
    if ($runningBackend) {
        Write-Host "[INFO] Stopping running stcode-backend.exe before rebuilding..." -ForegroundColor Yellow
        $runningBackend | Stop-Process -Force
        Start-Sleep -Milliseconds 300
    }
    Write-Host "Building Rust backend ($ProfileDir)..." -ForegroundColor Cyan
    Push-Location $BackendDir
    try {
        if ($Release) {
            cargo build --release
        } else {
            cargo build
        }
        if ($LASTEXITCODE -ne 0) {
            throw "cargo build failed with exit code $LASTEXITCODE"
        }
    } finally {
        Pop-Location
    }
}

# 5. Configure auto-seeding (backend serve initializes & seeds data/seed automatically if DB is missing or empty)
$SeedDir = Join-Path $RootDir "data\seed"
$env:STCODE_SEED_DIR = $SeedDir
if ($SkipSeed) {
    $env:STCODE_AUTO_SEED = "0"
} else {
    $env:STCODE_AUTO_SEED = "1"
}

# 6. Launch backend server
Write-Host "Starting STCode backend on http://127.0.0.1:$Port ..." -ForegroundColor Green
$env:STCODE_ROOT = $RootDir
$env:STCODE_PORT = "$Port"
$env:STCODE_MARIADB_PORT = "$MariaDbPort"
if ($SkipSeed) {
    & $BinPath --port $Port --no-auto-seed serve
} else {
    & $BinPath --port $Port serve
}
