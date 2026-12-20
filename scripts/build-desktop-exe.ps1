<#
.SYNOPSIS
  Build standalone Release Windows deliverables (Portable .exe + NSIS Setup .exe) for MELUNE Desktop locally.
  Zero MSVC / Zero UAC required (uses Rust stable-x86_64-pc-windows-gnullvm + portable llvm-mingw).
  Strictly local output only — NEVER pushes or publishes to GitHub.
#>
param(
  [switch]$SkipNsis
)

$ErrorActionPreference = 'Stop'

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$RepoRoot = (Resolve-Path (Join-Path $ProjectRoot '..')).Path
$ReleaseOutDir = Join-Path $RepoRoot 'releases\desktop'
$TauriConfPath = Join-Path $ProjectRoot 'src-tauri\tauri.conf.json'
$TauriConf = Get-Content $TauriConfPath -Raw | ConvertFrom-Json
$AppVersion = [string]$TauriConf.version
$ProductName = [string]$TauriConf.productName

# Resolve Rust & portable llvm-mingw toolchains
$CargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
$MingwRoot = Join-Path $env:LOCALAPPDATA 'melune-toolchain'
$MingwBinDir = $null
if (Test-Path $MingwRoot) {
  $found = Get-ChildItem -Path $MingwRoot -Directory -Filter 'llvm-mingw*' | Sort-Object Name -Descending | Select-Object -First 1
  if ($found) {
    $candidate = Join-Path $found.FullName 'bin'
    if (Test-Path $candidate) { $MingwBinDir = $candidate }
  }
}

$extraPaths = @()
if (Test-Path $CargoBin) { $extraPaths += $CargoBin }
if ($MingwBinDir) { $extraPaths += $MingwBinDir }
if ($extraPaths.Count -gt 0) {
  $env:PATH = ($extraPaths -join ';') + ';' + $env:PATH
}

$env:RUSTUP_TOOLCHAIN = 'stable-x86_64-pc-windows-gnullvm'
$env:TAURI_ENV_PLATFORM = 'windows'

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " MELUNE Desktop Local Release Packager (v$AppVersion)" -ForegroundColor Cyan
Write-Host " Toolchain : $env:RUSTUP_TOOLCHAIN" -ForegroundColor Gray
Write-Host " llvm-mingw: $(if ($MingwBinDir) { $MingwBinDir } else { 'PATH' })" -ForegroundColor Gray
Write-Host " Output Dir: $ReleaseOutDir" -ForegroundColor Gray
Write-Host "============================================================" -ForegroundColor Cyan

Push-Location $ProjectRoot
try {
  # Clear stale Cargo build-script icon resource cache so latest squircle icon.ico is ALWAYS embedded
  $CargoTargetRootPre = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $ProjectRoot 'src-tauri\target' }
  $StaleBuildDirs = Get-ChildItem -Path (Join-Path $CargoTargetRootPre 'release\build') -Directory -Filter 'melune-desktop-*' -ErrorAction SilentlyContinue
  foreach ($d in $StaleBuildDirs) {
    Remove-Item -Recurse -Force $d.FullName -ErrorAction SilentlyContinue
  }

  # 1 & 2. Build production frontend (dist/) + Release Rust binary + NSIS installer in one single LTO pass!
  if (-not $SkipNsis) {
    Write-Host "`n[1/3] Building frontend dist/, Release Rust binary & Windows NSIS Setup installer..." -ForegroundColor Yellow
    pnpm exec tauri build --bundles nsis
    if ($LASTEXITCODE -ne 0) { throw "Tauri NSIS Release build failed (exit $LASTEXITCODE)" }
  } else {
    Write-Host "`n[1/3] Building production frontend bundle (dist/)..." -ForegroundColor Yellow
    pnpm build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed (exit $LASTEXITCODE)" }
    Write-Host "`n[2/3] Compiling Release Rust binary (NSIS skipped)..." -ForegroundColor Yellow
    cargo build --release --manifest-path src-tauri/Cargo.toml
    if ($LASTEXITCODE -ne 0) { throw "Cargo Release build failed (exit $LASTEXITCODE)" }
  }

  $CargoTargetRoot = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $ProjectRoot 'src-tauri\target' }
  $TargetReleaseDir = Join-Path $CargoTargetRoot 'release'
  $ReleaseExe = Join-Path $TargetReleaseDir 'melune-desktop.exe'
  if (-not (Test-Path $ReleaseExe)) {
    throw "Expected Release binary not found at $ReleaseExe"
  }

  # Locate WebView2Loader.dll required by gnullvm dynamic linkage
  $WebView2Dll = Get-ChildItem -Path (Join-Path $TargetReleaseDir 'build') -Filter 'WebView2Loader.dll' -Recurse -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\x64\\WebView2Loader\.dll$' } |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if (-not $WebView2Dll) {
    $WebView2Dll = Get-ChildItem -Path (Join-Path $TargetReleaseDir 'build') -Filter 'WebView2Loader.dll' -Recurse -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending |
      Select-Object -First 1
  }
  if (-not $WebView2Dll) {
    throw "WebView2Loader.dll not found under $TargetReleaseDir\build"
  }

  # 3. Assemble Standalone Portable Folder
  Write-Host "`n[3/4] Assembling Portable Windows x64 package..." -ForegroundColor Yellow
  New-Item -ItemType Directory -Force -Path $ReleaseOutDir | Out-Null
  $PortableDirName = "$ProductName-v$AppVersion-Windows-x64-Portable"
  $PortableDir = Join-Path $ReleaseOutDir $PortableDirName
  if (Test-Path $PortableDir) {
    Remove-Item -Recurse -Force $PortableDir
  }
  New-Item -ItemType Directory -Force -Path $PortableDir | Out-Null

  $PortableExe = Join-Path $PortableDir "$ProductName.exe"
  Copy-Item -Path $ReleaseExe -Destination $PortableExe -Force
  Copy-Item -Path $WebView2Dll.FullName -Destination (Join-Path $PortableDir 'WebView2Loader.dll') -Force

  # Verify embedded Windows executable icon is genuinely the rounded-rectangle squircle (NOT legacy circular)
  Add-Type -AssemblyName System.Drawing
  $extIcon = [System.Drawing.Icon]::ExtractAssociatedIcon($PortableExe)
  try {
    $bmp = $extIcon.ToBitmap()
    try {
      $checkX = [int]([Math]::Round($bmp.Width * 0.18))
      $checkY = [int]([Math]::Round($bmp.Height * 0.18))
      $cornerPx = $bmp.GetPixel($checkX, $checkY)
      if ($cornerPx.A -lt 180) {
        throw "Embedded icon check FAILED: pixel ($checkX,$checkY) alpha=$($cornerPx.A) indicates stale circular icon!"
      }
      Write-Host ("  OK  Verified embedded squircle icon inside MELUNE.exe (inset corner RGBA={0},{1},{2},{3})" -f $cornerPx.R, $cornerPx.G, $cornerPx.B, $cornerPx.A) -ForegroundColor Green
    } finally {
      $bmp.Dispose()
    }
  } finally {
    $extIcon.Dispose()
  }

  $ReadmeText = @"
迷音 Mein Desktop v$AppVersion (Windows x64 绿色便携版)
============================================================

使用方式：
1. 直接双击 MELUNE.exe 即可启动，无需安装，无需终端或 Node/Vite 环境。
2. 请保持 WebView2Loader.dll 与 MELUNE.exe 位于同一目录下。
3. 本软件仅使用 Windows 系统自带的 Microsoft Edge WebView2 运行时，
   所有账号凭据通过 Windows 凭据管理器加密存储于本机，零第三方后端服务器。
4. PC 端更新通道已与 Android APK 物理隔离，本地测试期间不会弹出手机版更新提示。

快捷键速查：
- Space          播放 / 暂停
- Ctrl + ← / →   上一曲 / 下一曲
- Ctrl + ↑ / ↓   音量 +5% / -5%
- Ctrl + K / F   聚焦顶部全局搜索
- F11            全屏切换
- Esc            逐层收起菜单 / 侧栏 / 沉浸舞台
"@
  Set-Content -Path (Join-Path $PortableDir '使用说明.txt') -Value $ReadmeText -Encoding UTF8

  # Compress Portable folder into .zip deliverable
  $PortableZip = Join-Path $ReleaseOutDir "$PortableDirName.zip"
  if (Test-Path $PortableZip) {
    Remove-Item -Force $PortableZip
  }
  Compress-Archive -Path (Join-Path $PortableDir '*') -DestinationPath $PortableZip -CompressionLevel Optimal

  # 4. Copy NSIS Setup installer & compute SHA-256 checksums
  Write-Host "`n[4/4] Archiving deliverables and generating SHA256SUMS.txt..." -ForegroundColor Yellow
  $ArtifactsToHash = @($PortableExe, $PortableZip)

  if (-not $SkipNsis) {
    $NsisBundleDir = Join-Path $TargetReleaseDir 'bundle\nsis'
    $NsisExe = Get-ChildItem -Path $NsisBundleDir -Filter '*.exe' -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending |
      Select-Object -First 1
    if ($NsisExe) {
      $DestNsis = Join-Path $ReleaseOutDir "$ProductName-v$AppVersion-x64-setup.exe"
      Copy-Item -Path $NsisExe.FullName -Destination $DestNsis -Force
      $ArtifactsToHash += $DestNsis
    } else {
      Write-Warning "NSIS installer .exe was not found in $NsisBundleDir"
    }
  }

  $HashLines = @()
  foreach ($file in $ArtifactsToHash) {
    $hash = (Get-FileHash -Path $file -Algorithm SHA256).Hash.ToLowerInvariant()
    $relPath = $file.Substring($ReleaseOutDir.Length).TrimStart('\')
    $sizeMb = [Math]::Round((Get-Item $file).Length / 1MB, 2)
    $HashLines += "$hash  $relPath  ($sizeMb MB)"
    Write-Host ("  OK  {0} ({1} MB)" -f $relPath, $sizeMb) -ForegroundColor Green
  }
  Set-Content -Path (Join-Path $ReleaseOutDir 'SHA256SUMS.txt') -Value ($HashLines -join "`r`n") -Encoding UTF8

  Write-Host "`nLocal desktop Release packaging complete -> $ReleaseOutDir" -ForegroundColor Green
} finally {
  Pop-Location
}
