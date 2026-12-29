<#
.SYNOPSIS
  Builds a Microsoft Store-ready .msix package for TruePrint (including the Windows 11
  modern first-level right-click menu DLL).

.EXAMPLE
  # Build for Microsoft Store upload (using values from Partner Center -> Product identity):
  .\msix\build-msix.ps1 -IdentityName "TomodachiChile.TruePrint" -PublisherId "CN=XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX"

.EXAMPLE
  # Build with default local test identity:
  .\msix\build-msix.ps1
#>
param(
    [string]$IdentityName = "TomodachiChile.TruePrint",
    [string]$PublisherId = "CN=TomodachiChile",
    [string]$Version = "0.2.5.0"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$StageDir = Join-Path $PSScriptRoot "staging"
$OutMsix  = Join-Path $PSScriptRoot "TruePrint_${Version}_x64.msix"

Write-Host "==> 1/4 Building TruePrint app (release)..." -ForegroundColor Cyan
Push-Location $RepoRoot
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
npx.cmd tauri build --no-bundle
if ($LASTEXITCODE -ne 0) { throw "Tauri release build failed." }
Pop-Location

Write-Host "==> 2/4 Building Windows 11 Context Menu DLL (trueprint_shell.dll)..." -ForegroundColor Cyan
Push-Location (Join-Path $RepoRoot "src-tauri\shell-ext")
cargo build --release
if ($LASTEXITCODE -ne 0) { throw "Shell extension DLL build failed." }
Pop-Location

Write-Host "==> 3/4 Staging MSIX package files..." -ForegroundColor Cyan
if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

Copy-Item (Join-Path $RepoRoot "src-tauri\target\release\trueprint.exe") (Join-Path $StageDir "trueprint.exe")
Copy-Item (Join-Path $RepoRoot "src-tauri\shell-ext\target\release\trueprint_shell.dll") (Join-Path $StageDir "trueprint_shell.dll")
Copy-Item -Recurse (Join-Path $PSScriptRoot "Assets") (Join-Path $StageDir "Assets")

$manifest = Get-Content (Join-Path $PSScriptRoot "AppxManifest.xml") -Raw
$manifest = $manifest.Replace("__STORE_IDENTITY_NAME__", $IdentityName)
$manifest = $manifest.Replace("__STORE_PUBLISHER_ID__", $PublisherId)
$manifest = $manifest -replace 'Version="[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+"', "Version=`"$Version`""
Set-Content -Path (Join-Path $StageDir "AppxManifest.xml") -Value $manifest -Encoding UTF8

Write-Host "==> 4/4 Packaging MSIX with makeappx.exe..." -ForegroundColor Cyan
$makeappx = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin\*\x64\makeappx.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending |
    Select-Object -First 1

if (-not $makeappx) {
    Write-Warning "makeappx.exe not found in Windows Kits 10. Install the Windows 10/11 SDK to run makeappx.exe."
    Write-Host "Staged folder is ready at: $StageDir" -ForegroundColor Yellow
    exit 0
}

if (Test-Path $OutMsix) { Remove-Item -Force $OutMsix }
& $makeappx.FullName pack /d $StageDir /p $OutMsix /o
if ($LASTEXITCODE -ne 0) { throw "makeappx pack failed." }

Write-Host "`nSUCCESS! Microsoft Store package created at:" -ForegroundColor Green
Write-Host "  $OutMsix" -ForegroundColor White
