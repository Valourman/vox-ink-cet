param(
  [switch]$KeepLatestOnly = $false
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

Write-Host '[rebuild:local] 1/4 校验音频素材...' -ForegroundColor Cyan
node scripts/check-assets.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host '[rebuild:local] 2/4 类型检查与构建 out/...' -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host '[rebuild:local] 3/4 打包 win-unpacked...' -ForegroundColor Cyan
$outputRel = 'release/latest'
$lockTargets = @(
  (Join-Path $ProjectRoot 'release\latest\win-unpacked\VoxInk.exe'),
  (Join-Path $ProjectRoot 'release\latest\win-unpacked\resources\app.asar')
)

# 若 release/latest 已被占用（例如正在运行旧版本或 app.asar 被句柄锁定），自动切换带时间戳的输出目录
$useTimestampDir = $false
foreach ($lockTarget in $lockTargets) {
  if (Test-Path $lockTarget) {
    $fs = $null
    try {
      $fs = [System.IO.File]::Open($lockTarget, 'Open', 'ReadWrite', 'None')
    } catch {
      $useTimestampDir = $true
    } finally {
      if ($null -ne $fs) { $fs.Dispose() }
    }
    if ($useTimestampDir) { break }
  }
}

if ($useTimestampDir) {
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $outputRel = "release/$stamp"
  Write-Host "[rebuild:local] 检测到 release/latest 已被占用，改用目录: $outputRel" -ForegroundColor Yellow
}

npx electron-builder --win --dir --config.compression=store --publish=never --config.directories.output=$outputRel
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$builtUnpackedDir = Join-Path $ProjectRoot ($outputRel.Replace('/', '\') + '\win-unpacked')
$builtExe = Join-Path $builtUnpackedDir 'VoxInk.exe'
if (-not (Test-Path $builtExe)) {
  throw "[rebuild:local] 未找到构建产物: $builtExe"
}

Write-Host '[rebuild:local] 4/4 更新桌面快捷方式与滚动清理旧构建...' -ForegroundColor Cyan
$desktop = [Environment]::GetFolderPath('Desktop')
$shortcutPath = Join-Path $desktop '声墨四六级.lnk'
if (Test-Path $desktop) {
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = $builtExe
  $shortcut.WorkingDirectory = $builtUnpackedDir
  $iconPath = Join-Path $ProjectRoot 'resources\icon.ico'
  if (Test-Path $iconPath) {
    $shortcut.IconLocation = $iconPath
  }
  $shortcut.Save()
  Write-Host "[rebuild:local] 已更新快捷方式: $shortcutPath -> $builtExe" -ForegroundColor Green
} else {
  Write-Host "[rebuild:local] 未找到桌面目录 ($desktop)，跳过快捷方式更新" -ForegroundColor Yellow
}

# 滚动保留最近 2 份本地构建目录（仅清理 latest 与时间戳目录，避免误删正式发版目录如 release/0.1.0）
$releaseRoot = Join-Path $ProjectRoot 'release'
if (Test-Path $releaseRoot) {
  $currentOutAbs = (Resolve-Path (Join-Path $ProjectRoot $outputRel)).Path
  $keepCount = if ($KeepLatestOnly) { 1 } else { 2 }
  $dirs = Get-ChildItem -Path $releaseRoot -Directory |
    Where-Object { $_.Name -eq 'latest' -or $_.Name -match '^\d{8}-\d{6}$' } |
    Sort-Object LastWriteTime -Descending
  $kept = @($currentOutAbs)
  foreach ($d in $dirs) {
    $full = $d.FullName
    if ($full -eq $currentOutAbs) { continue }
    if ($kept.Count -lt $keepCount) {
      $kept += $full
    } else {
      try {
        Remove-Item -Path $full -Recurse -Force -ErrorAction Stop
        Write-Host "[rebuild:local] 已清理旧产物: $full" -ForegroundColor DarkGray
      } catch {
        Write-Host "[rebuild:local] 跳过占用目录: $full ($($_.Exception.Message))" -ForegroundColor Yellow
      }
    }
  }
}

Write-Host "[rebuild:local] 完成！当前可用产物: $builtExe" -ForegroundColor Green
