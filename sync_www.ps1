$ErrorActionPreference = "Stop"
$mobileDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$rootDir = Split-Path -Parent $mobileDir
$srcWeb = Join-Path $rootDir "web"
$dstWww = Join-Path $mobileDir "www"

if (Test-Path $dstWww) { Remove-Item -Recurse -Force $dstWww }
New-Item -ItemType Directory -Force -Path $dstWww | Out-Null
Copy-Item -Path "$srcWeb\*" -Destination $dstWww -Recurse -Force
Write-Host "Synced web/ assets into mobile/www/" -ForegroundColor Green
