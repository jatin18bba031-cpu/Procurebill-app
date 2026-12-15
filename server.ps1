param(
    [int]$Port = 8765,
    [switch]$OpenBrowser,
    [switch]$Lan
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$BinDir = Join-Path $ProjectRoot "bin"
$ExePath = Join-Path $BinDir "ProcurementServer.exe"
$SrcDir = Join-Path $ProjectRoot "src"
$CscPath = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

if (-not (Test-Path $BinDir)) { New-Item -ItemType Directory -Force -Path $BinDir | Out-Null }

$needsBuild = -not (Test-Path $ExePath)
if (-not $needsBuild) {
    $exeTime = (Get-Item $ExePath).LastWriteTimeUtc
    $newerSrc = Get-ChildItem -Path $SrcDir -Filter "*.cs" | Where-Object { $_.LastWriteTimeUtc -gt $exeTime }
    if ($newerSrc) { $needsBuild = $true }
}

if ($needsBuild) {
    Write-Host "Compiling backend server..." -ForegroundColor Cyan
    & $CscPath /nologo /target:exe /out:"$ExePath" `
        /reference:System.dll `
        /reference:System.Core.dll `
        /reference:System.Drawing.dll `
        /reference:System.Xml.dll `
        /reference:System.Xml.Linq.dll `
        /reference:System.IO.Compression.dll `
        /reference:System.IO.Compression.FileSystem.dll `
        /reference:System.Web.Extensions.dll `
        "$SrcDir\*.cs"
    if ($LASTEXITCODE -ne 0) {
        throw "Compilation failed with exit code $LASTEXITCODE"
    }
}

if ($OpenBrowser) {
    Start-Job -ScriptBlock {
        param($p)
        Start-Sleep -Seconds 1
        Start-Process "http://127.0.0.1:$p/"
    } -ArgumentList $Port | Out-Null
}

$serverArgs = @("--root=$ProjectRoot", "--port=$Port")
if ($Lan) { $serverArgs += "--lan" }
& $ExePath @serverArgs
