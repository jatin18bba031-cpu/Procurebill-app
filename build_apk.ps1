param(
    [string]$CloudApiUrl = ""
)

$ErrorActionPreference = "Stop"
$MobileDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RootDir = Split-Path -Parent $MobileDir

Write-Host "1. Syncing web/ assets into mobile/www/..." -ForegroundColor Cyan
& (Join-Path $MobileDir "sync_www.ps1")

if (-not [string]::IsNullOrWhiteSpace($CloudApiUrl)) {
    Write-Host "2. Embedding Cloud Apps Script URL into mobile/www/app.js..." -ForegroundColor Cyan
    $appJsPath = Join-Path $MobileDir "www\app.js"
    $content = Get-Content -Raw -Path $appJsPath
    $content = $content -replace 'const DEFAULT_CLOUD_API_URL = "[^"]*";', ('const DEFAULT_CLOUD_API_URL = "' + $CloudApiUrl + '";')
    Set-Content -Path $appJsPath -Value $content -Encoding UTF8
}

$npm = Get-Command npm -ErrorAction SilentlyContinue
$java = Get-Command javac -ErrorAction SilentlyContinue
if (-not $npm -or -not $java) {
    throw "Local APK compilation requires Node.js, Java JDK 17+, and Android SDK. Push this folder to GitHub to build via .github/workflows/build-android-apk.yml, or install Android Studio/JDK/Node.js."
}

Push-Location $MobileDir
try {
    npm install
    if (-not (Test-Path (Join-Path $MobileDir "android"))) {
        npx cap add android
    }
    npx cap sync android
    Push-Location (Join-Path $MobileDir "android")
    try {
        .\gradlew.bat assembleDebug
        $apkSrc = Join-Path $MobileDir "android\app\build\outputs\apk\debug\app-debug.apk"
        $apkDst = Join-Path $RootDir "bin\ProcureBill-Mobile.apk"
        Copy-Item -Force $apkSrc $apkDst
        Write-Host "APK Built Successfully: $apkDst" -ForegroundColor Green
    } finally {
        Pop-Location
    }
} finally {
    Pop-Location
}
