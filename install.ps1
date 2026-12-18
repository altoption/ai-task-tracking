# Install or upgrade AI Task Tracking on Windows 10/11 (x64). Run with -Help for options.
[CmdletBinding(PositionalBinding = $false)]
param(
  [Alias('y')][switch]$Yes,
  [switch]$DryRun,
  [switch]$FromSource,
  [string]$Version = '',
  [switch]$NoLaunch,
  [string[]]$Connect = @(),
  [string]$AppDir = '',
  [Alias('Home')][string]$DataHome = '',
  [Alias('h')][switch]$Help
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:Repo = 'altoption/ai-task-tracking'
$script:ApiUrl = "https://api.github.com/repos/$($script:Repo)"
$script:DownloadUrl = "https://github.com/$($script:Repo)/releases/download"
$script:MinBun = '1.4'
$script:AppExeName = 'AITaskTracking.exe'
$script:TmpDirs = [System.Collections.Generic.List[string]]::new()
$script:InstallLock = ''
$script:SwapOld = ''
$script:WasRunning = $false
$script:Opened = $false
$script:ExitCode = 0

function Show-Usage {
  @'
Install AI Task Tracking on Windows 10/11 (x64). Re-running it upgrades: the app is quit and
replaced, and reopened only if it was running; your data folder and settings stay.

  irm https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/install.ps1 | iex
  & ([scriptblock]::Create((irm https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/install.ps1))) [options]
  .\install.ps1 [options]

It checks Windows, WebView2 Runtime, and installed tools, shows what it will do, and asks once.
Then it installs the latest release (or builds from source when there is none, verification fails,
or -FromSource), adds <AppDir>\bin to User PATH, registers aitt://, Start Menu, and Add/Remove
Programs, runs `aitt setup`, and on a first install opens the app.

Options:
  -Yes              don't ask; take the defaults
  -DryRun           only show what was found and what would happen
  -FromSource       build from source even when a release is available
  -Version <tag>    that release (or source tag) instead of the latest, e.g. v0.2.0
  -NoLaunch         don't open the app, at the end or after a failure
  -Connect <tools>  connect these other agent tools (comma-separated, as in aitt setup --connect);
                    a scratch install connects none otherwise
  -AppDir <dir>     where the app goes (default: %LOCALAPPDATA%\AI Task Tracking). Any other folder
                    is a scratch install: no registry, User PATH, Start Menu, app settings, or
                    agent tools (unless -Connect)
  -Home <dir>       data folder (default: the one the app already uses, else asked; %USERPROFILE%\AITaskTracking)
  -Help             show this help and exit

Environment:
  AITT_HOME=<dir>     data folder (overridden by -Home)
  AITT_APP_DIR=<dir>  where the app goes (overridden by -AppDir)
'@
}

function Write-Warn([string]$Message) {
  [Console]::Error.WriteLine("! $Message")
}

function Write-Err([string]$Message) {
  [Console]::Error.WriteLine("x $Message")
}

function Test-IsWindowsHost {
  if ($env:OS -eq 'Windows_NT') { return $true }
  try {
    return [System.Runtime.InteropServices.RuntimeInformation]::IsOSPlatform(
      [System.Runtime.InteropServices.OSPlatform]::Windows
    )
  } catch {
    return $false
  }
}

function Get-UserProfileDir {
  if ($env:USERPROFILE) { return $env:USERPROFILE }
  return [Environment]::GetFolderPath('UserProfile')
}

function Get-LocalAppDataDir {
  if ($env:LOCALAPPDATA) { return $env:LOCALAPPDATA }
  $p = [Environment]::GetFolderPath('LocalApplicationData')
  if ($p) { return $p }
  return Join-Path (Get-UserProfileDir) 'AppData\Local'
}

function Get-DefaultAppDir {
  return Join-Path (Get-LocalAppDataDir) 'AI Task Tracking'
}

function Get-CanonicalDir([string]$PathValue) {
  $p = $PathValue.Trim() -replace '^\\\\\?\\', ''
  $homeDir = Get-UserProfileDir
  if ($p -eq '~') {
    $p = $homeDir
  } elseif ($p -match '^~[/\\](.*)$') {
    $p = Join-Path $homeDir $Matches[1]
  }
  $full = [System.IO.Path]::GetFullPath($p)
  if (Test-Path -LiteralPath $full) {
    try {
      $item = Get-Item -LiteralPath $full -ErrorAction Stop
      if ($item.PSObject.Properties['ResolvedTarget'] -and $item.ResolvedTarget) {
        $full = [System.IO.Path]::GetFullPath(([string]$item.ResolvedTarget) -replace '^\\\\\?\\', '')
      }
    } catch {}
  }
  $full = $full -replace '^\\\\\?\\', ''
  $full = $full.Replace('/', '\')
  if ($full -notmatch '^[A-Za-z]:\\$') {
    $full = $full.TrimEnd('\')
  }
  return $full
}

function Get-Sha256Hex([string]$Text) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Text)
    $hash = $sha.ComputeHash($bytes)
    return ([System.BitConverter]::ToString($hash) -replace '-', '').ToLowerInvariant()
  } finally {
    $sha.Dispose()
  }
}

function Get-QuitEventName([string]$TargetAppDir) {
  $canon = (Get-CanonicalDir $TargetAppDir).ToLowerInvariant()
  return "Local\AITT-Quit-$(Get-Sha256Hex $canon)"
}

function Test-ShouldRegister([string]$TargetAppDir) {
  $a = (Get-CanonicalDir $TargetAppDir).ToLowerInvariant()
  $b = (Get-CanonicalDir (Get-DefaultAppDir)).ToLowerInvariant()
  return $a -eq $b
}

function Test-VersionGe([string]$Actual, [string]$Required) {
  $aParts = ($Actual -replace '^v', '') -split '\.'
  $bParts = ($Required -replace '^v', '') -split '\.'
  for ($i = 0; $i -lt 3; $i++) {
    $aStr = if ($i -lt $aParts.Count) { ($aParts[$i] -replace '[^0-9].*$', '') } else { '0' }
    $bStr = if ($i -lt $bParts.Count) { ($bParts[$i] -replace '[^0-9].*$', '') } else { '0' }
    $aNum = if ($aStr) { [int]$aStr } else { 0 }
    $bNum = if ($bStr) { [int]$bStr } else { 0 }
    if ($aNum -gt $bNum) { return $true }
    if ($aNum -lt $bNum) { return $false }
  }
  return $true
}

function Test-Interactive {
  if ($Yes) { return $false }
  try {
    return (-not [Console]::IsInputRedirected) -and ([Environment]::UserInteractive)
  } catch {
    return $false
  }
}

function Read-Choice([string]$Prompt, [string]$Default) {
  if (-not (Test-Interactive)) { return $Default }
  $ans = Read-Host $Prompt
  if ([string]::IsNullOrWhiteSpace($ans)) { return $Default }
  return $ans.Trim()
}

function New-TempDir([string]$ParentDir = '', [string]$Prefix = 'aitt-install-') {
  $base = if ($ParentDir) { $ParentDir } else { [System.IO.Path]::GetTempPath() }
  if (-not (Test-Path -LiteralPath $base)) {
    New-Item -ItemType Directory -Force -Path $base | Out-Null
  }
  $dir = Join-Path $base ($Prefix + [Guid]::NewGuid().ToString('N').Substring(0, 10))
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $script:TmpDirs.Add($dir) | Out-Null
  return $dir
}

function Write-Utf8NoBom([string]$PathValue, [string]$Content) {
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($PathValue, $Content, $enc)
}

function Get-SettingsPath {
  return Join-Path (Get-DefaultAppDir) 'settings.json'
}

function Read-SettingsObject {
  $path = Get-SettingsPath
  if (-not (Test-Path -LiteralPath $path)) { return @{} }
  try {
    $raw = Get-Content -Raw -LiteralPath $path -Encoding UTF8
    $parsed = ConvertFrom-Json -InputObject $raw
    $map = @{}
    if ($null -ne $parsed) {
      foreach ($p in $parsed.PSObject.Properties) { $map[$p.Name] = $p.Value }
    }
    return $map
  } catch {
    return @{}
  }
}

function Write-SettingsAtomic([hashtable]$Data) {
  $path = Get-SettingsPath
  $dir = Split-Path -Parent $path
  if (-not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  $tmp = Join-Path $dir (".settings.$([Guid]::NewGuid().ToString('N').Substring(0, 8)).tmp")
  $json = ($Data | ConvertTo-Json -Depth 10) + "`n"
  Write-Utf8NoBom $tmp $json
  Move-Item -LiteralPath $tmp -Destination $path -Force
}

function Get-WindowsInfo {
  $major = [Environment]::OSVersion.Version.Major
  $build = [Environment]::OSVersion.Version.Build
  try {
    $cv = Get-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' -ErrorAction Stop
    if ($cv.PSObject.Properties['CurrentMajorVersionNumber']) { $major = [int]$cv.CurrentMajorVersionNumber }
    if ($cv.PSObject.Properties['CurrentBuildNumber']) { $build = [int]$cv.CurrentBuildNumber }
  } catch {}
  $arch = $env:PROCESSOR_ARCHITECTURE
  if ($env:PROCESSOR_ARCHITEW6432) { $arch = $env:PROCESSOR_ARCHITEW6432 }
  $isX64 = [Environment]::Is64BitOperatingSystem -and ($arch -eq 'AMD64')
  $name = if ($major -ge 10 -and $build -ge 22000) { "Windows 11 (build $build)" } elseif ($major -ge 10) { "Windows 10 (build $build)" } else { "Windows $major (build $build)" }
  return [pscustomobject]@{
    Major = $major
    Build = $build
    Arch  = if ($arch) { $arch } else { 'unknown' }
    IsX64 = $isX64
    Ok    = ($major -ge 10) -and $isX64
    Label = "$name ($(if ($arch) { $arch } else { 'unknown' }))"
  }
}

function Get-WebView2Version {
  $keys = @(
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
  )
  foreach ($k in $keys) {
    try {
      $pv = (Get-ItemProperty -Path $k -Name 'pv' -ErrorAction Stop).pv
      if (-not [string]::IsNullOrWhiteSpace($pv) -and $pv -ne '0.0.0.0') {
        return [string]$pv
      }
    } catch {}
  }
  return ''
}

function Find-CommandPath([string]$Name) {
  $cmd = Get-Command $Name -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($cmd -and $cmd.Source) { return [string]$cmd.Source }
  return ''
}

function Get-InstalledVersion([string]$TargetAppDir) {
  $aitt = Join-Path $TargetAppDir 'bin\aitt.exe'
  if (Test-Path -LiteralPath $aitt) {
    try {
      $out = & $aitt --version 2>$null
      if ($LASTEXITCODE -eq 0 -and $out) {
        $text = ([string]($out | Select-Object -First 1)).Trim()
        if ($text -match '(\d+\.\d+\.\d+[^\s]*)') { return $Matches[1] }
        return $text
      }
    } catch {}
  }
  $exe = Join-Path $TargetAppDir $script:AppExeName
  if (Test-Path -LiteralPath $exe) {
    try {
      $pv = (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion
      if ($pv) { return [string]$pv }
    } catch {}
    return '?'
  }
  return ''
}

function Get-AppPids([string]$TargetAppDir) {
  $prefix = ((Get-CanonicalDir $TargetAppDir).TrimEnd('\') + '\').ToLowerInvariant()
  $pids = [System.Collections.Generic.List[int]]::new()
  try {
    $procs = Get-CimInstance -ClassName Win32_Process -ErrorAction Stop | Where-Object { $_.ExecutablePath }
    foreach ($p in $procs) {
      $exe = ([string]$p.ExecutablePath).Replace('/', '\').ToLowerInvariant()
      if ($exe.StartsWith($prefix)) {
        $pids.Add([int]$p.ProcessId) | Out-Null
      }
    }
    return $pids.ToArray()
  } catch {
    foreach ($p in (Get-Process -ErrorAction SilentlyContinue)) {
      try {
        $path = $p.MainModule.FileName
        if ($path -and $path.Replace('/', '\').ToLowerInvariant().StartsWith($prefix)) {
          $pids.Add([int]$p.Id) | Out-Null
        }
      } catch {}
    }
    return $pids.ToArray()
  }
}

function Stop-RunningApp([string]$TargetAppDir, [int]$TimeoutSec = 90) {
  $pids = @(Get-AppPids $TargetAppDir)
  if ($pids.Count -eq 0) { return $true }
  $script:WasRunning = $true
  Write-Host 'quitting the running AI Task Tracking...'
  $eventName = Get-QuitEventName $TargetAppDir
  $ev = $null
  try {
    if ([System.Threading.EventWaitHandle]::TryOpenExisting($eventName, [ref]$ev)) {
      try { [void]$ev.Set() } finally { $ev.Dispose() }
    }
  } catch {
    Write-Warn "could not signal quit event ${eventName}: $($_.Exception.Message)"
  }
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    if (@(Get-AppPids $TargetAppDir).Count -eq 0) { return $true }
    Start-Sleep -Milliseconds 250
  }
  Write-Warn "$TargetAppDir is still running after $TimeoutSec s (a backup prompt may be waiting); answer it or quit from the system tray, then run the installer again."
  return $false
}

function Test-LockHolderAlive([string]$LockDir) {
  $pidFile = Join-Path $LockDir 'pid'
  if (-not (Test-Path -LiteralPath $pidFile)) { return $false }
  $rawPid = (Get-Content -Raw -LiteralPath $pidFile -ErrorAction SilentlyContinue)
  if (-not $rawPid) { return $false }
  $holderPid = 0
  if (-not [int]::TryParse($rawPid.Trim(), [ref]$holderPid)) { return $false }
  $proc = Get-Process -Id $holderPid -ErrorAction SilentlyContinue
  if (-not $proc) { return $false }
  $stampFile = Join-Path $LockDir 'start'
  if (Test-Path -LiteralPath $stampFile) {
    $want = ([string](Get-Content -Raw -LiteralPath $stampFile -ErrorAction SilentlyContinue)).Trim()
    try {
      $got = [string]$proc.StartTime.ToUniversalTime().Ticks
      if ($want -and $want -ne $got) { return $false }
    } catch {}
  }
  return $true
}

function Enter-InstallLock([string]$TargetAppDir) {
  $parent = Split-Path -Parent $TargetAppDir
  $shortHash = (Get-Sha256Hex ((Get-CanonicalDir $TargetAppDir).ToLowerInvariant())).Substring(0, 12)
  $lock = Join-Path $parent ".aitt-install-$shortHash.lock"
  $stale = "$lock.stale.$PID"
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    try {
      [System.IO.Directory]::CreateDirectory($parent) | Out-Null
      if (-not (Test-Path -LiteralPath $lock)) {
        New-Item -ItemType Directory -Path $lock -ErrorAction Stop | Out-Null
        $script:InstallLock = $lock
        try {
          $me = Get-Process -Id $PID -ErrorAction Stop
          Write-Utf8NoBom (Join-Path $lock 'start') ([string]$me.StartTime.ToUniversalTime().Ticks)
        } catch {}
        Write-Utf8NoBom (Join-Path $lock 'pid') ([string]$PID)
        return
      }
    } catch {}
    if (Test-LockHolderAlive $lock) {
      $holderPid = ([string](Get-Content -Raw -LiteralPath (Join-Path $lock 'pid') -ErrorAction SilentlyContinue)).Trim()
      throw "another install is running (pid $holderPid, lock $lock); try again when it is done. Nothing was replaced."
    }
    if (-not (Test-Path -LiteralPath (Join-Path $lock 'pid')) -and $attempt -eq 1) {
      Start-Sleep -Seconds 1
      continue
    }
    try {
      Move-Item -LiteralPath $lock -Destination $stale -ErrorAction Stop
      if (Test-LockHolderAlive $stale) {
        Move-Item -LiteralPath $stale -Destination $lock -ErrorAction SilentlyContinue
      } else {
        Remove-Item -LiteralPath $stale -Recurse -Force -ErrorAction SilentlyContinue
      }
    } catch {}
  }
  throw "could not take the install lock $lock. Nothing was replaced."
}

function Restore-StrandedInstall([string]$TargetAppDir, [switch]$CheckOnly) {
  if (Test-Path -LiteralPath $TargetAppDir) { return }
  $parent = Split-Path -Parent $TargetAppDir
  if (-not (Test-Path -LiteralPath $parent)) { return }
  $shortHash = (Get-Sha256Hex ((Get-CanonicalDir $TargetAppDir).ToLowerInvariant())).Substring(0, 12)
  $candidates = @(Get-ChildItem -LiteralPath $parent -Directory -Filter ".aitt-install-$shortHash-*" -ErrorAction SilentlyContinue |
    ForEach-Object { Join-Path $_.FullName 'previous' } |
    Where-Object { Test-Path -LiteralPath $_ } |
    Sort-Object { (Get-Item -LiteralPath $_).LastWriteTimeUtc } -Descending)
  if ($candidates.Count -eq 0) { return }
  $found = $candidates[0]
  if ($CheckOnly) {
    Write-Host "An earlier install was interrupted: its old app at $found would be put back."
    return
  }
  $hadLock = [bool]$script:InstallLock
  if (-not $hadLock) { Enter-InstallLock $TargetAppDir }
  if (-not (Test-Path -LiteralPath $TargetAppDir)) {
    try {
      [System.IO.Directory]::Move($found, $TargetAppDir)
      Write-Host 'An earlier install was interrupted: the old app was put back.'
    } catch {
      throw "an earlier install left the old app at $found and it could not be put back; move it to $TargetAppDir."
    }
  }
  if (-not $hadLock -and $script:InstallLock) {
    Remove-Item -LiteralPath $script:InstallLock -Recurse -Force -ErrorAction SilentlyContinue
    $script:InstallLock = ''
  }
}

function Remove-DeadStages([string]$TargetAppDir) {
  $parent = Split-Path -Parent $TargetAppDir
  if (-not (Test-Path -LiteralPath $parent)) { return }
  $shortHash = (Get-Sha256Hex ((Get-CanonicalDir $TargetAppDir).ToLowerInvariant())).Substring(0, 12)
  $stages = Get-ChildItem -LiteralPath $parent -Directory -Filter ".aitt-install-$shortHash-*" -ErrorAction SilentlyContinue
  foreach ($s in $stages) {
    $prev = Join-Path $s.FullName 'previous'
    if ((-not (Test-Path -LiteralPath $TargetAppDir)) -and (Test-Path -LiteralPath $prev)) { continue }
    Remove-Item -LiteralPath $s.FullName -Recurse -Force -ErrorAction SilentlyContinue
  }
}

function Test-StagedBinary([string]$StagedAppDir) {
  $exe = Join-Path $StagedAppDir $script:AppExeName
  $aitt = Join-Path $StagedAppDir 'bin\aitt.exe'
  if (-not (Test-Path -LiteralPath $exe)) {
    Write-Warn "staged build is missing $($script:AppExeName)"
    return $false
  }
  if (-not (Test-Path -LiteralPath $aitt)) {
    Write-Warn 'staged build is missing bin\aitt.exe'
    return $false
  }
  $limit = 30
  if ($env:AITT_SMOKE_TIMEOUT -and [int]::TryParse($env:AITT_SMOKE_TIMEOUT, [ref]$limit)) {
    if ($limit -lt 1) { $limit = 30 }
  }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $aitt
  $psi.Arguments = '--version'
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $proc = [System.Diagnostics.Process]::Start($psi)
  try {
    $null = $proc.StandardOutput.ReadToEndAsync()
    $null = $proc.StandardError.ReadToEndAsync()
    if (-not $proc.WaitForExit($limit * 1000)) {
      try { $proc.Kill() } catch {}
      Write-Warn "the new build did not answer aitt --version within $limit s"
      return $false
    }
    if ($proc.ExitCode -ne 0) {
      Write-Warn "the new build doesn't run (aitt --version exited with $($proc.ExitCode))"
      return $false
    }
    return $true
  } finally {
    $proc.Dispose()
  }
}

function Move-DirectoryWithRetry([string]$Source, [string]$Dest) {
  $delays = @(200, 400, 600, 800, 1000)
  for ($i = 0; $i -le $delays.Count; $i++) {
    try {
      [System.IO.Directory]::Move($Source, $Dest)
      return
    } catch {
      if ($i -eq $delays.Count) { throw }
      Start-Sleep -Milliseconds $delays[$i]
    }
  }
}

function Copy-PreservedState([string]$OldAppDir, [string]$NewAppDir) {
  foreach ($rel in @('settings.json', 'window-state.json', 'logs')) {
    $src = Join-Path $OldAppDir $rel
    $dst = Join-Path $NewAppDir $rel
    if ((Test-Path -LiteralPath $src) -and (-not (Test-Path -LiteralPath $dst))) {
      Copy-Item -LiteralPath $src -Destination $dst -Recurse -Force
    }
  }
}

function Invoke-SwapIn([string]$NewAppDir, [string]$TargetAppDir) {
  if (-not (Stop-RunningApp $TargetAppDir)) {
    throw 'existing AI Task Tracking did not exit in time; nothing was replaced.'
  }
  $stageParent = Split-Path -Parent $NewAppDir
  $old = Join-Path $stageParent 'previous'
  $script:SwapOld = $old
  if (Test-Path -LiteralPath $TargetAppDir) {
    try {
      Move-DirectoryWithRetry $TargetAppDir $old
    } catch {
      throw "could not move the old app aside ($($_.Exception.Message)); it was kept."
    }
    try {
      Copy-PreservedState $old $NewAppDir
    } catch {
      Write-Warn "could not copy previous app settings/logs: $($_.Exception.Message)"
    }
  }
  try {
    Move-DirectoryWithRetry $NewAppDir $TargetAppDir
  } catch {
    if (Test-Path -LiteralPath $old) {
      try { Move-DirectoryWithRetry $old $TargetAppDir } catch {}
    }
    throw "could not move the new app into place ($($_.Exception.Message)); the old one was kept."
  }
  if (Test-Path -LiteralPath $old) {
    try {
      Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction Stop
    } catch {
      Write-Warn "couldn't remove the old app at $old; the next install clears it."
    }
  }
  $script:SwapOld = ''
}

function Register-WindowsApp([string]$TargetAppDir, [string]$DisplayVersion) {
  $exe = Join-Path $TargetAppDir $script:AppExeName
  $aitt = Join-Path $TargetAppDir 'bin\aitt.exe'
  $binDir = Join-Path $TargetAppDir 'bin'

  # Register aitt:// protocol handler under HKCU (no admin required).
  $schemeKey = 'HKCU:\Software\Classes\aitt'
  New-Item -Path "$schemeKey\DefaultIcon" -Force | Out-Null
  New-Item -Path "$schemeKey\shell\open\command" -Force | Out-Null
  Set-Item -Path $schemeKey -Value 'URL:AI Task Tracking Protocol'
  New-ItemProperty -Path $schemeKey -Name 'URL Protocol' -Value '' -PropertyType String -Force | Out-Null
  Set-Item -Path "$schemeKey\DefaultIcon" -Value "$exe,0"
  Set-Item -Path "$schemeKey\shell\open\command" -Value "`"$exe`" `"%1`""

  # Create Start Menu shortcut.
  $programsDir = [Environment]::GetFolderPath('Programs')
  if ($programsDir) {
    $lnkPath = Join-Path $programsDir 'AI Task Tracking.lnk'
    $shell = New-Object -ComObject WScript.Shell
    try {
      $sc = $shell.CreateShortcut($lnkPath)
      $sc.TargetPath = $exe
      $sc.WorkingDirectory = $TargetAppDir
      $sc.IconLocation = "$exe,0"
      $sc.Description = 'AI Task Tracking'
      $sc.Save()
    } finally {
      [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
    }
  }

  # Register HKCU Add/Remove Programs uninstall entry using a temp copy of aitt.exe.
  $uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AI Task Tracking'
  New-Item -Path $uninstallKey -Force | Out-Null
  $aittPs = $aitt.Replace("'", "''")
  $appPs = $TargetAppDir.Replace("'", "''")
  $uninstallCmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -Command `"& { `$t = Join-Path `$env:TEMP ('aitt-uninstall-' + `$PID + '.exe'); Copy-Item -LiteralPath '$aittPs' -Destination `$t -Force; try { & `$t uninstall --app '$appPs' } finally { Remove-Item -LiteralPath `$t -Force -ErrorAction SilentlyContinue } }`""
  $quietCmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -Command `"& { `$t = Join-Path `$env:TEMP ('aitt-uninstall-' + `$PID + '.exe'); Copy-Item -LiteralPath '$aittPs' -Destination `$t -Force; try { & `$t uninstall --yes --app '$appPs' } finally { Remove-Item -LiteralPath `$t -Force -ErrorAction SilentlyContinue } }`""
  New-ItemProperty -Path $uninstallKey -Name 'DisplayName' -Value 'AI Task Tracking' -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'DisplayVersion' -Value $(if ($DisplayVersion) { $DisplayVersion } else { '0.0.0' }) -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'Publisher' -Value 'AI Task Tracking' -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'InstallLocation' -Value $TargetAppDir -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'DisplayIcon' -Value "$exe,0" -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'UninstallString' -Value $uninstallCmd -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'QuietUninstallString' -Value $quietCmd -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'NoModify' -Value 1 -PropertyType DWord -Force | Out-Null
  New-ItemProperty -Path $uninstallKey -Name 'NoRepair' -Value 1 -PropertyType DWord -Force | Out-Null

  # Add <AppDir>\bin to User PATH idempotently (broadcasts WM_SETTINGCHANGE).
  $normBin = (Get-CanonicalDir $binDir).ToLowerInvariant()
  $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $entries = @()
  if ($userPath) {
    $entries = @($userPath -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
  }
  $hasBin = $false
  foreach ($e in $entries) {
    if (($e.Trim().Replace('/', '\').TrimEnd('\')).ToLowerInvariant() -eq $normBin) {
      $hasBin = $true
      break
    }
  }
  if (-not $hasBin) {
    $newUserPath = (@($entries + $binDir) -join ';')
    [Environment]::SetEnvironmentVariable('Path', $newUserPath, 'User')
  }
  $procEntries = @($env:PATH -split ';' | Where-Object { $_ })
  $inProc = $false
  foreach ($e in $procEntries) {
    if (($e.Trim().Replace('/', '\').TrimEnd('\')).ToLowerInvariant() -eq $normBin) {
      $inProc = $true
      break
    }
  }
  if (-not $inProc) { $env:PATH = "$binDir;$env:PATH" }
}

function Install-FromRelease([string]$Tag, [string]$ZipName, [string]$ZipUrl, [string]$ShaUrl, [string]$TargetAppDir) {
  $dl = New-TempDir '' 'aitt-dl-'
  $zipPath = Join-Path $dl $ZipName
  $shaPath = Join-Path $dl "$ZipName.sha256"
  $prevProgress = $ProgressPreference
  $ProgressPreference = 'SilentlyContinue'
  try {
    Write-Host "downloading $ZipName ($Tag)..."
    Invoke-WebRequest -Uri $ZipUrl -OutFile $zipPath -UseBasicParsing -Headers @{ 'User-Agent' = 'ai-task-tracking-installer' }
    Invoke-WebRequest -Uri $ShaUrl -OutFile $shaPath -UseBasicParsing -Headers @{ 'User-Agent' = 'ai-task-tracking-installer' }
  } catch {
    Write-Warn "failed to download release asset or checksum: $($_.Exception.Message)"
    return $false
  } finally {
    $ProgressPreference = $prevProgress
  }

  $shaLine = ([string](Get-Content -Raw -LiteralPath $shaPath -Encoding UTF8 -ErrorAction SilentlyContinue)).Trim()
  if ($shaLine -notmatch '^([0-9a-fA-F]{64})\b') {
    Write-Warn "$ZipName.sha256 has an unexpected format"
    return $false
  }
  $expectedHash = $Matches[1].ToLowerInvariant()
  $actualHash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actualHash -ne $expectedHash) {
    Write-Warn "$ZipName doesn't match its .sha256 (expected $expectedHash, got $actualHash)"
    return $false
  }
  Write-Host '[ok] SHA-256 checksum verified'

  $parent = Split-Path -Parent $TargetAppDir
  $shortHash = (Get-Sha256Hex ((Get-CanonicalDir $TargetAppDir).ToLowerInvariant())).Substring(0, 12)
  $stage = New-TempDir $parent ".aitt-install-$shortHash-"
  $extractDir = Join-Path $stage 'new'
  New-Item -ItemType Directory -Force -Path $extractDir | Out-Null
  try {
    Expand-Archive -LiteralPath $zipPath -DestinationPath $extractDir -Force
  } catch {
    Write-Warn "failed to extract ${ZipName}: $($_.Exception.Message)"
    return $false
  }

  $payloadDir = $extractDir
  if (-not (Test-Path -LiteralPath (Join-Path $payloadDir $script:AppExeName))) {
    $nested = Join-Path $extractDir 'AI Task Tracking'
    if (Test-Path -LiteralPath (Join-Path $nested $script:AppExeName)) {
      $payloadDir = $nested
    } else {
      Write-Warn "$ZipName has no $($script:AppExeName)"
      return $false
    }
  }
  if (-not (Test-StagedBinary $payloadDir)) { return $false }
  Invoke-SwapIn $payloadDir $TargetAppDir
  return $true
}

function Ensure-SourcePrereqs([pscustomobject]$Info, [string]$Method) {
  if (-not $Info.HasGit) {
    throw 'Building from source requires git. Install it (winget install Git.Git) and run this installer again.'
  }
  if (-not $Info.HasCargo) {
    throw 'Building from source requires Rust (cargo). Install it (winget install Rustlang.Rustup) and run this installer again.'
  }
  if (-not $Info.BunOk) {
    if ($Method -eq 'release' -and -not $Yes) {
      $ans = Read-Choice 'Building from source needs Bun. Install it from bun.sh? [Y/n]' 'y'
      if ($ans -notmatch '^[Yy]') {
        throw "Not installing Bun; nothing was replaced. Install Bun $($script:MinBun)+ yourself, then run this again."
      }
    }
    Write-Host 'installing Bun (https://bun.sh/install.ps1)...'
    $installScript = Invoke-RestMethod -Uri 'https://bun.sh/install.ps1'
    & ([scriptblock]::Create($installScript))
    $bunBin = Join-Path (Get-UserProfileDir) '.bun\bin'
    if (Test-Path -LiteralPath $bunBin) { $env:PATH = "$bunBin;$env:PATH" }
    $bunPath = Find-CommandPath 'bun'
    if (-not $bunPath) { throw "Bun $($script:MinBun)+ was not found after installation." }
    $bv = ([string](& $bunPath --version 2>$null | Select-Object -First 1)).Trim()
    if (-not (Test-VersionGe $bv $script:MinBun)) { throw "Bun $($script:MinBun) or later is needed (found $bv)." }
  }
  if (-not $Info.HasTauriCli) {
    Write-Host 'installing tauri-cli (cargo install tauri-cli --version ^2 --locked)...'
    & cargo install tauri-cli --version '^2' --locked
    if ($LASTEXITCODE -ne 0) { throw 'cargo install tauri-cli failed.' }
  }
}

function Install-FromSource([pscustomobject]$Info, [string]$Method, [string]$TargetVersion, [string]$TargetAppDir) {
  Ensure-SourcePrereqs $Info $Method
  $src = ''
  if ($Info.CloneDir) {
    $src = $Info.CloneDir
    if ($TargetVersion) { Write-Warn "-Version is ignored when building a checkout; building $src as it is" }
  } else {
    $src = Join-Path (Get-UserProfileDir) '.aitt\src'
    if (Test-Path -LiteralPath (Join-Path $src '.git')) {
      Write-Host "updating $src..."
      & git -C $src fetch --quiet --tags origin
      if ($LASTEXITCODE -ne 0) { throw 'git fetch failed.' }
      $ref = if ($TargetVersion) { $TargetVersion } else { 'origin/HEAD' }
      & git -C $src checkout --quiet --detach $ref
      if ($LASTEXITCODE -ne 0) { throw "git checkout $ref failed." }
    } else {
      Write-Host "cloning $($script:Repo) to $src..."
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $src) | Out-Null
      & git clone --quiet "https://github.com/$($script:Repo).git" $src
      if ($LASTEXITCODE -ne 0) { throw 'git clone failed.' }
      if ($TargetVersion) {
        & git -C $src checkout --quiet --detach $TargetVersion
        if ($LASTEXITCODE -ne 0) { throw "git checkout $TargetVersion failed." }
      }
    }
  }
  $buildScript = Join-Path $src 'app-win\scripts\build-win.ps1'
  if (-not (Test-Path -LiteralPath $buildScript)) {
    throw "source tree at $src has no app-win\scripts\build-win.ps1."
  }
  $parent = Split-Path -Parent $TargetAppDir
  $shortHash = (Get-Sha256Hex ((Get-CanonicalDir $TargetAppDir).ToLowerInvariant())).Substring(0, 12)
  $stage = New-TempDir $parent ".aitt-install-$shortHash-"
  $stagedNew = Join-Path $stage 'new'
  Write-Host 'building from source (this takes a few minutes the first time)...'
  & $buildScript -NoBundle -StageDir $stagedNew -AllowDocsFailure
  if ($LASTEXITCODE -ne 0) { throw "build-win.ps1 exited with $LASTEXITCODE." }
  if (-not (Test-StagedBinary $stagedNew)) {
    throw "the new build doesn't work; nothing was replaced."
  }
  Invoke-SwapIn $stagedNew $TargetAppDir
}

function Show-PlanTable([pscustomobject]$Info, [string]$Method, [string[]]$Blockers, [string]$TargetAppDir, [string]$TargetVersion, [bool]$Register) {
  function Write-Row([string]$Col1, [string]$Col2, [string]$Col3) {
    Write-Host ("  {0,-26} {1,-34} {2}" -f $Col1, $Col2, $Col3)
  }
  Write-Host 'AI Task Tracking installer (Windows)'
  Write-Host ''
  Write-Row 'Requirement' 'Found' 'What happens'
  Write-Row 'Windows 10/11 (x64)' $Info.Win.Label $(if ($Info.Win.Ok) { '-' } else { 'not supported' })
  Write-Row 'WebView2 Runtime' $(if ($Info.WebView2) { $Info.WebView2 } else { 'missing' }) $(if ($Info.WebView2) { '-' } else { 'install Microsoft Edge WebView2 Runtime (or use .exe installer)' })
  if ($Method -eq 'release') {
    Write-Row 'Release' "$($Info.ReleaseTag) ($($Info.ReleaseZip))" 'download and verify SHA-256'
    Write-Row '' '' '(builds from source if download or verification fails)'
  } else {
    $srcLabel = if ($FromSource) { '-FromSource' } elseif ($TargetVersion) { "no release $TargetVersion" } else { 'no release' }
    Write-Row 'Release' $srcLabel 'build from source'
    Write-Row 'git' $(if ($Info.HasGit) { 'found' } else { 'missing' }) $(if ($Info.HasGit) { '-' } else { 'install Git (winget install Git.Git)' })
    Write-Row 'Rust (cargo)' $(if ($Info.HasCargo) { 'found' } else { 'missing' }) $(if ($Info.HasCargo) { '-' } else { 'install Rustup (winget install Rustlang.Rustup)' })
    Write-Row "Bun $($script:MinBun)+" $(if ($Info.BunVer) { $Info.BunVer } else { 'missing' }) $(if ($Info.BunOk) { '-' } else { 'install from bun.sh/install.ps1' })
    if ($Info.CloneDir) {
      Write-Row 'Source' 'this checkout' $Info.CloneDir
    } else {
      $cacheDir = Join-Path (Get-UserProfileDir) '.aitt\src'
      if (Test-Path -LiteralPath (Join-Path $cacheDir '.git')) {
        Write-Row 'Source' $cacheDir "update$(if ($TargetVersion) { " to $TargetVersion" })"
      } else {
        Write-Row 'Source' '-' "clone $($script:Repo) to $cacheDir"
      }
    }
  }
  Write-Row 'Claude Code (optional)' $(if ($Info.HasClaude) { 'found' } else { 'missing' }) $(if ($Info.HasClaude) { 'register the ai-task-tracking MCP server' } else { 'skipped; aitt setup later' })
  if ($Info.InstalledVer) {
    Write-Row 'AI Task Tracking' "$($Info.InstalledVer) installed" 'upgrade: quit, replace (data and settings kept)'
  } else {
    Write-Row 'AI Task Tracking' 'not installed' "install to $TargetAppDir"
  }
  $opening = ''
  if (-not $NoLaunch) {
    $opening = if ($Info.InstalledVer) { ', reopen the app if it was running' } else { ', open the app' }
  }
  Write-Row 'Then' '' "add bin to PATH, run aitt setup$opening"
  if (-not $Register) {
    Write-Row '' '' '(scratch folder: no registry, PATH, Start Menu, settings, or agent tools)'
  }
  if ($Blockers.Count -gt 0) {
    Write-Host ''
    foreach ($b in $Blockers) { Write-Err $b }
  }
  Write-Host ''
}

function Invoke-PostInstall([string]$TargetAppDir, [string]$PriorVersion, [string]$ConnectArg, [bool]$Register) {
  $aitt = Join-Path $TargetAppDir 'bin\aitt.exe'
  $exe = Join-Path $TargetAppDir $script:AppExeName
  $newVer = Get-InstalledVersion $TargetAppDir

  if ($Register) {
    Register-WindowsApp $TargetAppDir $newVer
  }

  $homeDir = ''
  if ($DataHome) {
    $homeDir = $DataHome
  } elseif ($env:AITT_HOME) {
    $homeDir = $env:AITT_HOME
  } elseif ($Register) {
    $saved = Read-SettingsObject
    if ($saved.ContainsKey('trackerHome') -and $saved['trackerHome']) {
      $homeDir = [string]$saved['trackerHome']
    }
  }
  $defaultData = Join-Path (Get-UserProfileDir) 'AITaskTracking'
  if (-not $homeDir) {
    $homeDir = Read-Choice "Data folder [$defaultData]" $defaultData
  }
  $homeDir = Get-CanonicalDir $homeDir

  $setupArgs = [System.Collections.Generic.List[string]]::new()
  foreach ($item in @('setup', '--home', $homeDir, '--binary', $aitt)) { $setupArgs.Add($item) | Out-Null }
  if (-not $Register) {
    foreach ($flag in @('--no-mcp', '--no-link', '--no-skill', '--no-claude-md')) { $setupArgs.Add($flag) | Out-Null }
  }
  if ($ConnectArg) {
    $setupArgs.Add('--connect') | Out-Null
    $setupArgs.Add($ConnectArg) | Out-Null
  } elseif (-not $Register) {
    $setupArgs.Add('--no-connect') | Out-Null
  }
  if ($Yes -or -not (Test-Interactive)) {
    $setupArgs.Add('--yes') | Out-Null
  }

  & $aitt @setupArgs
  $rc = $LASTEXITCODE
  if ($rc -ne 0) {
    Write-Warn "aitt setup exited with $rc; fix that and run: aitt setup"
  }

  if ($Register) {
    $settings = Read-SettingsObject
    $settings['trackerHome'] = $homeDir
    if (-not $PriorVersion) {
      $settings['enableLoginItemOnLaunch'] = $true
    }
    Write-SettingsAtomic $settings
  }

  if ((-not $NoLaunch) -and ((-not $PriorVersion) -or $script:WasRunning)) {
    $script:Opened = $true
    Start-Process -FilePath $exe -WorkingDirectory $TargetAppDir | Out-Null
  }

  Write-Host ''
  Write-Host "[ok] AI Task Tracking $newVer is installed: $TargetAppDir"
  Write-Host "  data: $homeDir"
  Write-Host '  system tray: the AI Task Tracking icon; Ctrl+Alt+I opens it. Terminal: aitt (aitt setup to change settings).'
  if (-not $script:Opened) {
    Write-Host "  Not opened: & `"$exe`""
  }
}

function Invoke-Main {
  $script:ExitCode = 0
  if ($Help) {
    Show-Usage
    return
  }

  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  } catch {}

  if (-not (Test-IsWindowsHost)) {
    Write-Err 'install.ps1 is for Windows 10/11 (x64). On macOS, run install.sh instead.'
    $script:ExitCode = 1
    return
  }

  $targetVersion = $Version.Trim()
  if ($targetVersion -match '^[0-9]') { $targetVersion = "v$targetVersion" }
  $connectArg = ($Connect | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ }) -join ','

  $rawAppDir = if ($AppDir) { $AppDir } elseif ($env:AITT_APP_DIR) { $env:AITT_APP_DIR } else { Get-DefaultAppDir }
  $targetAppDir = Get-CanonicalDir $rawAppDir
  $register = Test-ShouldRegister $targetAppDir

  try {
    Restore-StrandedInstall $targetAppDir -CheckOnly:$DryRun

    $win = Get-WindowsInfo
    $webview2 = Get-WebView2Version
    $hasGit = [bool](Find-CommandPath 'git')
    $hasCargo = [bool](Find-CommandPath 'cargo')
    $hasTauriCli = [bool](Find-CommandPath 'cargo-tauri')
    $bunPath = Find-CommandPath 'bun'
    if (-not $bunPath) {
      $candBun = Join-Path (Get-UserProfileDir) '.bun\bin\bun.exe'
      if (Test-Path -LiteralPath $candBun) { $bunPath = $candBun }
    }
    $bunVer = ''
    if ($bunPath) {
      try { $bunVer = ([string](& $bunPath --version 2>$null | Select-Object -First 1)).Trim() } catch {}
    }
    $bunOk = [bool]($bunVer -and (Test-VersionGe $bunVer $script:MinBun))
    $hasClaude = [bool](Find-CommandPath 'claude')

    $cloneDir = ''
    if ($PSCommandPath) {
      $here = Split-Path -Parent $PSCommandPath
      if ((Test-Path -LiteralPath (Join-Path $here 'package.json')) -and (Test-Path -LiteralPath (Join-Path $here 'app-win\scripts\build-win.ps1'))) {
        $cloneDir = $here
      }
    }

    $releaseTag = ''
    $releaseZip = ''
    $releaseZipUrl = ''
    $releaseShaUrl = ''
    if (-not $FromSource) {
      $endpoint = if ($targetVersion) { "$($script:ApiUrl)/releases/tags/$targetVersion" } else { "$($script:ApiUrl)/releases/latest" }
      try {
        $rel = Invoke-RestMethod -Uri $endpoint -Headers @{
          'Accept'     = 'application/vnd.github+json'
          'User-Agent' = 'ai-task-tracking-installer'
        } -ErrorAction Stop
        if ($rel -and $rel.tag_name) {
          $releaseTag = [string]$rel.tag_name
          $zipAsset = $rel.assets | Where-Object { $_.name -match '^AI-Task-Tracking-[^/\\]*-windows-x64\.zip$' } | Select-Object -First 1
          if ($zipAsset) {
            $releaseZip = [string]$zipAsset.name
            $releaseZipUrl = [string]$zipAsset.browser_download_url
            $shaAsset = $rel.assets | Where-Object { $_.name -eq "$releaseZip.sha256" } | Select-Object -First 1
            $releaseShaUrl = if ($shaAsset) { [string]$shaAsset.browser_download_url } else { "$($script:DownloadUrl)/$releaseTag/$releaseZip.sha256" }
          }
        }
      } catch {}
    }

    $installedVer = Get-InstalledVersion $targetAppDir
    $info = [pscustomobject]@{
      Win          = $win
      WebView2     = $webview2
      HasGit       = $hasGit
      HasCargo     = $hasCargo
      HasTauriCli  = $hasTauriCli
      BunVer       = $bunVer
      BunOk        = $bunOk
      HasClaude    = $hasClaude
      CloneDir     = $cloneDir
      ReleaseTag   = $releaseTag
      ReleaseZip   = $releaseZip
      InstalledVer = $installedVer
    }

    $method = if ($releaseZip) { 'release' } else { 'source' }
    $blockers = [System.Collections.Generic.List[string]]::new()
    if (-not $win.Ok) {
      $blockers.Add("Windows 10/11 (x64) is required (found $($win.Label)).") | Out-Null
    }
    if (-not $webview2) {
      $blockers.Add('Microsoft Edge WebView2 Runtime is required. Install it (winget install Microsoft.EdgeWebView2Runtime) or use the AI-Task-Tracking setup .exe installer.') | Out-Null
    }

    Show-PlanTable $info $method $blockers.ToArray() $targetAppDir $targetVersion $register
    if ($DryRun) {
      Write-Host 'Dry run: nothing was changed.'
      return
    }
    if ($blockers.Count -gt 0) {
      $script:ExitCode = 1
      return
    }

    if (-not $Yes) {
      if (-not (Test-Interactive)) {
        Write-Err 'No interactive console to ask on; run it again with -Yes to install without asking.'
        $script:ExitCode = 1
        return
      }
      $answer = Read-Choice 'Install AI Task Tracking? [Y/n]' 'y'
      if ($answer -notmatch '^[Yy]') {
        Write-Host 'Nothing was changed.'
        $script:ExitCode = 1
        return
      }
    }

    $parent = Split-Path -Parent $targetAppDir
    if (-not (Test-Path -LiteralPath $parent)) {
      New-Item -ItemType Directory -Force -Path $parent | Out-Null
    }
    Enter-InstallLock $targetAppDir
    Restore-StrandedInstall $targetAppDir
    $installedVer = Get-InstalledVersion $targetAppDir
    Remove-DeadStages $targetAppDir

    if ($method -eq 'release') {
      $ok = Install-FromRelease $releaseTag $releaseZip $releaseZipUrl $releaseShaUrl $targetAppDir
      if (-not $ok) {
        Write-Warn "the release couldn't be installed; building from source instead"
        Install-FromSource $info $method $targetVersion $targetAppDir
      }
    } else {
      Install-FromSource $info $method $targetVersion $targetAppDir
    }

    Invoke-PostInstall $targetAppDir $installedVer $connectArg $register
    return
  } catch {
    Write-Err $_.Exception.Message
    $script:ExitCode = 1
    return
  } finally {
    $keepDir = ''
    if ($script:SwapOld -and (Test-Path -LiteralPath $script:SwapOld) -and (-not (Test-Path -LiteralPath $targetAppDir))) {
      try {
        [System.IO.Directory]::Move($script:SwapOld, $targetAppDir)
      } catch {
        $keepDir = Split-Path -Parent $script:SwapOld
        Write-Warn "the old app could not be put back; it is at $($script:SwapOld). Move it to $targetAppDir, or run the installer again."
      }
    }
    if ($script:WasRunning -and (-not $NoLaunch) -and (-not $script:Opened)) {
      $relaunchExe = Join-Path $targetAppDir $script:AppExeName
      if (Test-Path -LiteralPath $relaunchExe) {
        try { Start-Process -FilePath $relaunchExe -WorkingDirectory $targetAppDir | Out-Null } catch {}
      }
    }
    foreach ($d in $script:TmpDirs) {
      if ($d -and ($d -ne $keepDir) -and (Test-Path -LiteralPath $d)) {
        Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue
      }
    }
    if ($script:InstallLock -and (Test-Path -LiteralPath $script:InstallLock)) {
      Remove-Item -LiteralPath $script:InstallLock -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
}

Invoke-Main
if ($PSCommandPath) {
  exit $script:ExitCode
} elseif ($script:ExitCode -ne 0) {
  $global:LASTEXITCODE = $script:ExitCode
}
