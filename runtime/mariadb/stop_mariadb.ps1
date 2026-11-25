param(
    [int]$Port = 3307
)
$BaseDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AdminExe = Join-Path $BaseDir "bin\mariadb-admin.exe"
$PidFile = Join-Path $BaseDir "mariadb.pid"

if (Test-Path $AdminExe) {
    & $AdminExe -h 127.0.0.1 -P $Port -u root shutdown 2>$null | Out-Null
}
if (Test-Path $PidFile) {
    $pidVal = Get-Content $PidFile -ErrorAction SilentlyContinue
    if ($pidVal) {
        Stop-Process -Id ([int]$pidVal) -Force -ErrorAction SilentlyContinue
    }
    Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}
Write-Output "Portable MariaDB stopped."
