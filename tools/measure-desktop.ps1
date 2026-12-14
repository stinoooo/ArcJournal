<#
.SYNOPSIS
  Measures a desktop build of ArcJournal on Windows: cold launch to first
  window paint, and the idle private working set of the whole process tree.

.DESCRIPTION
  Each run starts the app with no copy of it running, times how long it takes
  until its window is visible, waits -IdleSeconds, then sums "Working Set -
  Private" over the app process and every process it started (Electron's
  renderer/GPU/utility processes, or the WebView2 processes of the Tauri
  build). The app is then closed and the next run starts.

  Both builds only show their window once the page has painted (Electron:
  ready-to-show; Tauri: shown on page load), so "window visible" is the first
  paint of the UI, not an empty frame.

  Run it signed out and leave the computer alone meanwhile: the window is real,
  and signing in during a run signs the real account in.

.EXAMPLE
  # Electron 2.x (keeps its profile out of the real %APPDATA%\ArcJournal)
  ./tools/measure-desktop.ps1 -Exe out\ArcJournal-win32-x64\arcjournal.exe -ExtraArgs "--user-data-dir=$env:TEMP\aj-measure"
  # Tauri
  ./tools/measure-desktop.ps1 -Exe src-tauri\target\release\arcjournal.exe
#>
param(
  [Parameter(Mandatory)] [string] $Exe,
  [string] $ExtraArgs = '',
  [int] $Runs = 5,
  [int] $IdleSeconds = 30,
  [int] $TimeoutSeconds = 120
)
$ErrorActionPreference = 'Stop'
$Exe = (Resolve-Path $Exe).Path

function Get-Tree([int] $RootId) {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CreationDate
  $own = [IO.Path]::GetFileName($Exe), 'msedgewebview2.exe'
  $born = @{}
  foreach ($p in $all) { $born[[int]$p.ProcessId] = $p.CreationDate }
  $ids = [System.Collections.Generic.HashSet[int]]::new()
  [void] $ids.Add($RootId)
  do {
    $added = $false
    foreach ($p in $all) {
      # Only the app's own processes: a browser opened by "Sign in" is a child
      # too, and Stop-Tree must never close it. Windows also reuses process ids,
      # so a real child never predates its parent.
      $parent = [int]$p.ParentProcessId
      if ($p.Name -notin $own) { continue }
      if ($ids.Contains($parent) -and $p.CreationDate -ge $born[$parent] -and $ids.Add([int]$p.ProcessId)) { $added = $true }
    }
  } while ($added)
  $all | Where-Object { $ids.Contains([int]$_.ProcessId) }
}

function Stop-Tree([int] $RootId) {
  $ids = (Get-Tree $RootId).ProcessId
  $ids | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
  # Helpers started after the tree was read (crash handler) run the same exe.
  Get-Process | Where-Object { $_.Path -eq $Exe } | Stop-Process -Force -ErrorAction SilentlyContinue
  # Wait until every process is gone, so the next run really starts cold.
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Process | Where-Object { $_.Path -eq $Exe -or $ids -contains $_.Id }) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 200 }
}

$launch = @(); $idle = @(); $counts = @()
for ($i = 1; $i -le $Runs; $i++) {
  $name = [IO.Path]::GetFileNameWithoutExtension($Exe)
  if (Get-Process | Where-Object { $_.Path -eq $Exe }) { throw "$name is already running; close it first." }

  $sw = [Diagnostics.Stopwatch]::StartNew()
  $proc = if ($ExtraArgs) { Start-Process -FilePath $Exe -ArgumentList $ExtraArgs -PassThru } else { Start-Process -FilePath $Exe -PassThru }
  # MainWindowHandle is only set for a visible, unowned top-level window.
  while ($true) {
    $p = Get-Process -Id $proc.Id -ErrorAction SilentlyContinue
    if (-not $p) { throw 'The app exited before showing a window.' }
    if ($p.MainWindowHandle -ne 0) { break }
    if ($sw.Elapsed.TotalSeconds -gt $TimeoutSeconds) { Stop-Tree $proc.Id; throw 'No window appeared.' }
    Start-Sleep -Milliseconds 5
  }
  $ms = [math]::Round($sw.Elapsed.TotalMilliseconds)

  Start-Sleep -Seconds $IdleSeconds
  $tree = Get-Tree $proc.Id
  $ids = $tree.ProcessId
  $perf = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $ids -contains [int]$_.IDProcess }
  $mb = [math]::Round((($perf | Measure-Object WorkingSetPrivate -Sum).Sum) / 1MB, 1)

  Write-Host ("run {0}: window after {1} ms, idle tree {2} MB private over {3} processes ({4})" -f $i, $ms, $mb, $tree.Count, (($tree.Name | Sort-Object -Unique) -join ', '))
  $launch += $ms; $idle += $mb; $counts += $tree.Count

  Stop-Tree $proc.Id
  Start-Sleep -Seconds 2
}

function Median($xs) { $s = $xs | Sort-Object; if ($s.Count % 2) { $s[[int][math]::Floor($s.Count / 2)] } else { ($s[$s.Count / 2 - 1] + $s[$s.Count / 2]) / 2 } }
Write-Host ''
Write-Host ("launch to window: first {0} ms, median {1} ms, min {2}, max {3} (n={4})" -f $launch[0], (Median $launch), ($launch | Measure-Object -Minimum).Minimum, ($launch | Measure-Object -Maximum).Maximum, $Runs)
Write-Host ("idle private working set: median {0} MB, min {1}, max {2} (n={3})" -f (Median $idle), ($idle | Measure-Object -Minimum).Minimum, ($idle | Measure-Object -Maximum).Maximum, $Runs)
