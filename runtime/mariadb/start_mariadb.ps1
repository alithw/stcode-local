param(
    [int]$Port = 3307
)
$ErrorActionPreference = 'Stop'
$BaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BinDir = Join-Path $BaseDir "bin"
$DataDir = Join-Path $BaseDir "data"
$IniFile = Join-Path $BaseDir "my.ini"
$PidFile = Join-Path $BaseDir "mariadb.pid"
$Mariadbd = Join-Path $BinDir "mariadbd.exe"
$MariadbClient = Join-Path $BinDir "mariadb.exe"
$InstallDb = Join-Path $BinDir "mariadb-install-db.exe"

if ((-not (Test-Path $Mariadbd)) -or (-not (Test-Path $MariadbClient))) {
    Write-Error "Portable MariaDB binaries not found in $BinDir. Run .\setup.ps1 from the repository root first."
    exit 1
}

# Check if already listening on port
$listening = $false
try {
    $client = New-Object System.Net.Sockets.TcpClient
    $iar = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    $wait = $iar.AsyncWaitHandle.WaitOne(300, $false)
    if ($wait -and $client.Connected) {
        $listening = $true
        $client.EndConnect($iar)
    }
    $client.Close()
} catch {
    $listening = $false
}

if ($listening) {
    Write-Output "MariaDB is already running on 127.0.0.1:$Port"
    exit 0
}

# Initialize data directory if needed
if (-not (Test-Path (Join-Path $DataDir "mysql"))) {
    Write-Output "Initializing MariaDB data directory at $DataDir ..."
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
    & $InstallDb "--datadir=$DataDir" "--port=$Port" "--default-user" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Write-Error "mariadb-install-db.exe failed with exit code $LASTEXITCODE"
        exit 1
    }
}

Write-Output "Starting portable MariaDB on 127.0.0.1:$Port ..."
$proc = Start-Process -FilePath $Mariadbd `
    -ArgumentList @(
        "--defaults-file=$IniFile",
        "--basedir=$BaseDir",
        "--datadir=$DataDir",
        "--port=$Port",
        "--bind-address=127.0.0.1",
        "--console"
    ) `
    -WindowStyle Hidden `
    -PassThru

Set-Content -Path $PidFile -Value $proc.Id

# Wait up to 15s for readiness
$ready = $false
$prevPref = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    & $MariadbClient -h 127.0.0.1 -P $Port -u root --skip-ssl -e "SELECT 1;" 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
        $ready = $true
        break
    }
}
$ErrorActionPreference = $prevPref

if (-not $ready) {
    Write-Error "MariaDB failed to start on 127.0.0.1:$Port. Check $DataDir\mariadb_error.log"
    exit 1
}

Write-Output "Portable MariaDB started successfully (PID $($proc.Id)) on 127.0.0.1:$Port"
