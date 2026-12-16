param(
  [int]$Parallel = 4,
  [switch]$DryRun
)

# 音频统一降码率：assets/raw/{cet4,cet6} 下所有 .m4a/.mp3 → Opus 24kbps 单声道 .opus
#
# 设计要点：
#   - 并发 $Parallel 路 ffmpeg（Start-Process，避免 PowerShell 把原生 stderr 当异常抛出）
#   - 时长误差 >100ms 视为不达标：删除产物、保留原文件，记 FAIL_DURATION
#   - 源文件损坏（partial file / decode error）：记 FAIL_ENCODE，保留原文件
#   - 已有可用 .opus（时长校验通过）时直接清理原文件，支持断点续跑
#   - 单个文件失败不中断整体，结尾输出 CSV 报告与失败清单

$ErrorActionPreference = 'Continue'
$ProjectRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$levels = @('cet4', 'cet6')
$report = New-Object System.Collections.ArrayList
$totalBefore = 0
$totalAfter = 0

function Get-DurationMs([string]$path) {
  $raw = & ffprobe -v quiet -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 $path 2>$null
  if (-not $raw) { return $null }
  try { return [math]::Round([double]($raw | Select-Object -First 1) * 1000) } catch { return $null }
}

function Get-DecodedDurationMs([string]$path) {
  $lines = & ffmpeg -hide_banner -nostdin -i $path -f null - 2>&1 | ForEach-Object { $_.ToString() }
  $text = $lines -join "`n"
  $matches = [regex]::Matches($text, 'time=(\d+):(\d+):(\d+(?:\.\d+)?)')
  if ($matches.Count -eq 0) { return $null }
  $last = $matches[$matches.Count - 1]
  try {
    $h = [int]$last.Groups[1].Value
    $m = [int]$last.Groups[2].Value
    $s = [double]$last.Groups[3].Value
    return [math]::Round(($h * 3600 + $m * 60 + $s) * 1000)
  } catch {
    return $null
  }
}

# 1. 收集待处理文件
$jobs = New-Object System.Collections.ArrayList
foreach ($level in $levels) {
  $dir = Join-Path $ProjectRoot "assets/raw/$level"
  if (-not (Test-Path $dir)) { continue }
  foreach ($f in (Get-ChildItem -Path $dir -Recurse -File | Where-Object { $_.Extension -in '.m4a', '.mp3' })) {
    [void]$jobs.Add($f)
  }
}

Write-Host ("[opus] 待处理 {0} 个文件，并发 {1}" -f $jobs.Count, $Parallel) -ForegroundColor Cyan

# 2. 分批并发转码
function Quote-ProcessArg([string]$arg) {
  if ($arg -match '[\s"]') {
    return '"' + ($arg -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
  }
  return $arg
}

$batchSize = [Math]::Max(1, $Parallel)
for ($i = 0; $i -lt $jobs.Count; $i += $batchSize) {
  $batch = $jobs[$i..([Math]::Min($i + $batchSize - 1, $jobs.Count - 1))]
  $procs = New-Object System.Collections.ArrayList

  foreach ($f in $batch) {
    $outPath = [System.IO.Path]::ChangeExtension($f.FullName, '.opus')
    $relative = $f.FullName.Substring($ProjectRoot.Length + 1).Replace('\', '/')

    if ($DryRun) {
      [void]$report.Add([pscustomobject]@{ File = $relative; Status = 'DRY_RUN'; BeforeKB = [math]::Round($f.Length / 1KB); AfterKB = 0; DeltaMs = $null })
      continue
    }

    # 断点续跑：若已存在同名 .opus 且时长校验通过（误差 <= 100ms），直接清理原文件
    if (Test-Path $outPath) {
      $existSrcMs = Get-DurationMs $f.FullName
      $existOutMs = Get-DurationMs $outPath
      if ($null -ne $existSrcMs -and $null -ne $existOutMs) {
        $existDelta = [math]::Abs($existOutMs - $existSrcMs)
        if ($existDelta -le 100) {
          $beforeKB = [math]::Round($f.Length / 1KB)
          $afterKB = [math]::Round((Get-Item $outPath).Length / 1KB)
          $totalBefore += $f.Length
          $totalAfter += (Get-Item $outPath).Length
          Remove-Item $f.FullName -Force
          [void]$report.Add([pscustomobject]@{ File = $relative; Status = 'SKIP_OK'; BeforeKB = $beforeKB; AfterKB = $afterKB; DeltaMs = $existDelta })
          Write-Host ("[opus] SKIP_OK {0}  {1} KB -> {2} KB (Δ{3}ms)" -f $relative, $beforeKB, $afterKB, $existDelta) -ForegroundColor DarkGray
          continue
        }
      }
      Remove-Item $outPath -Force
    }

    $argList = @(
      '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
      '-i', (Quote-ProcessArg $f.FullName),
      '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '24k', '-application', 'voip', '-vbr', 'off',
      (Quote-ProcessArg $outPath)
    )
    $p = Start-Process -FilePath 'ffmpeg' -ArgumentList $argList -NoNewWindow -PassThru -RedirectStandardError "$outPath.log"
    [void]$procs.Add([pscustomobject]@{ File = $f; Out = $outPath; Proc = $p })
  }

  foreach ($item in $procs) {
    $item.Proc.WaitForExit()
    # 注意：Start-Process 的 ExitCode 在某些 PowerShell 版本上读出来是 $null，
    # 用它判断会把成功的转码误判成失败（并把产物删掉）。这里改为「产物存在性 + 时长校验」，
    # 只有产物缺失或时长不符才算失败。
    $f = $item.File
    $outPath = $item.Out
    $relative = $f.FullName.Substring($ProjectRoot.Length + 1).Replace('\', '/')

    $srcMs = Get-DurationMs $f.FullName
    if (-not (Test-Path $outPath)) {
      $logTail = ''
      if (Test-Path "$outPath.log") {
        $rawLog = [string](Get-Content "$outPath.log" -Raw)
        $logTail = ($rawLog -replace '\s+', ' ').Trim()
        if ($logTail.Length -gt 160) { $logTail = $logTail.Substring(0, 160) }
        Remove-Item "$outPath.log" -Force
      }
      Write-Host ("[opus] FAIL_ENCODE {0} —— {1}" -f $relative, $logTail) -ForegroundColor Yellow
      [void]$report.Add([pscustomobject]@{ File = $relative; Status = 'FAIL_ENCODE'; BeforeKB = [math]::Round($f.Length / 1KB); AfterKB = 0; DeltaMs = $null })
      continue
    }
    if (Test-Path "$outPath.log") { Remove-Item "$outPath.log" -Force }

    $outMs = Get-DurationMs $outPath
    if ($null -eq $srcMs -or $null -eq $outMs) {
      Remove-Item $outPath -Force
      [void]$report.Add([pscustomobject]@{ File = $relative; Status = 'FAIL_VERIFY'; BeforeKB = [math]::Round($f.Length / 1KB); AfterKB = 0; DeltaMs = $null })
      continue
    }

    $delta = [math]::Abs($outMs - $srcMs)
    $status = 'OK'
    $reportedDelta = $delta
    if ($delta -gt 100) {
      $decodedMs = Get-DecodedDurationMs $f.FullName
      if ($null -ne $decodedMs) {
        $decodedDelta = [math]::Abs($outMs - $decodedMs)
        if ($decodedDelta -le 100) {
          $status = 'OK_DECODED_MATCH'
          $reportedDelta = $decodedDelta
        }
      }
      if ($status -ne 'OK_DECODED_MATCH') {
        Remove-Item $outPath -Force
        Write-Host ("[opus] FAIL_DURATION {0} Δ{1}ms" -f $relative, $delta) -ForegroundColor Yellow
        [void]$report.Add([pscustomobject]@{ File = $relative; Status = 'FAIL_DURATION'; BeforeKB = [math]::Round($f.Length / 1KB); AfterKB = 0; DeltaMs = $delta })
        continue
      }
    }

    $beforeKB = [math]::Round($f.Length / 1KB)
    $afterKB = [math]::Round((Get-Item $outPath).Length / 1KB)
    $totalBefore += $f.Length
    $totalAfter += (Get-Item $outPath).Length
    Remove-Item $f.FullName -Force
    [void]$report.Add([pscustomobject]@{ File = $relative; Status = $status; BeforeKB = $beforeKB; AfterKB = $afterKB; DeltaMs = $reportedDelta })
    if ($status -eq 'OK_DECODED_MATCH') {
      Write-Host ("[opus] OK_DECODED_MATCH {0}  {1} KB -> {2} KB (容器头={3}ms, 真实解码={4}ms, Δ{5}ms)" -f $relative, $beforeKB, $afterKB, $srcMs, $decodedMs, $reportedDelta) -ForegroundColor Cyan
    } else {
      Write-Host ("[opus] {0}  {1} KB -> {2} KB (Δ{3}ms)" -f $relative, $beforeKB, $afterKB, $reportedDelta) -ForegroundColor DarkGray
    }
  }
}

$reportPath = Join-Path $ProjectRoot 'release/opus-reencode-report.csv'
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $reportPath) | Out-Null
$report | Export-Csv -Path $reportPath -NoTypeInformation -Encoding UTF8

$okCount = ($report | Where-Object { $_.Status -in 'OK', 'OK_DECODED_MATCH' }).Count
$failCount = ($report | Where-Object { $_.Status -like 'FAIL*' }).Count
Write-Host ("[opus] 完成：成功 {0} 个，失败 {1} 个；本次 {2} MB -> {3} MB（节省 {4} MB）" -f `
  $okCount, $failCount, [math]::Round($totalBefore / 1MB, 2), [math]::Round($totalAfter / 1MB, 2), [math]::Round(($totalBefore - $totalAfter) / 1MB, 2)) -ForegroundColor Green
if ($failCount -gt 0) {
  Write-Host '[opus] 失败清单（原文件已保留）：' -ForegroundColor Yellow
  $report | Where-Object { $_.Status -like 'FAIL*' } | ForEach-Object { Write-Host ("  {0}  {1}" -f $_.Status, $_.File) -ForegroundColor Yellow }
}
Write-Host "[opus] 报告：$reportPath"
