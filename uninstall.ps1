# Uninstall AI Task Tracking from Windows. Your data folder is kept (the output says where it is).
[CmdletBinding(PositionalBinding = $false)]
param(
  [Alias('y')][switch]$Yes,
  [string]$AppDir = '',
  [Alias('h')][switch]$Help
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:ExitCode = 0

function Show-Usage {
  @'
Uninstall AI Task Tracking from Windows. Your data folder is kept (the output says where it is).

  irm https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/uninstall.ps1 | iex
  & ([scriptblock]::Create((irm https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/uninstall.ps1))) -Yes
  .\uninstall.ps1 [-Yes] [-AppDir <dir>]

Runs `aitt uninstall` via a temporary copy of bin\aitt.exe (so Windows file locks do not block
removing the install folder): it quits the app, then removes the app folder, autostart entry,
Start Menu shortcut, Add/Remove Programs entry, aitt:// protocol registration, User PATH entry,
MCP entries (Claude Code and other agent tools), and agent skill / CLAUDE.md line unless another
install stays registered. It asks first; -Yes doesn't.

Options:
  -Yes           don't ask; uninstall immediately
  -AppDir <dir>  where the app is installed (default: %LOCALAPPDATA%\AI Task Tracking)
  -Help          show this help and exit

Environment:
  AITT_APP_DIR=<dir>  where the app is installed (overridden by -AppDir)
'@
}

function Get-LocalAppDataDir {
  if ($env:LOCALAPPDATA) { return $env:LOCALAPPDATA }
  $p = [Environment]::GetFolderPath('LocalApplicationData')
  if ($p) { return $p }
  $u = if ($env:USERPROFILE) { $env:USERPROFILE } else { [Environment]::GetFolderPath('UserProfile') }
  return Join-Path $u 'AppData\Local'
}

function Test-Interactive {
  try {
    return (-not [Console]::IsInputRedirected) -and ([Environment]::UserInteractive)
  } catch {
    return $false
  }
}

function Invoke-Main {
  $script:ExitCode = 0
  if ($Help) {
    Show-Usage
    return
  }

  $explicit = if ($AppDir) { $AppDir } elseif ($env:AITT_APP_DIR) { $env:AITT_APP_DIR } else { '' }
  $candidates = @()
  if ($explicit) {
    $candidates = @($explicit)
  } else {
    $localApp = Get-LocalAppDataDir
    $candidates = @(
      (Join-Path $localApp 'AI Task Tracking'),
      (Join-Path $localApp 'Programs\AI Task Tracking')
    )
  }

  $foundDir = ''
  $foundExe = ''
  $homeDir = if ($env:USERPROFILE) { $env:USERPROFILE } else { [Environment]::GetFolderPath('UserProfile') }
  foreach ($dir in $candidates) {
    $expanded = $dir.Trim() -replace '^\\\\\?\\', ''
    if ($expanded -eq '~') {
      $expanded = $homeDir
    } elseif ($expanded -match '^~[/\\](.*)$') {
      $expanded = Join-Path $homeDir $Matches[1]
    }
    $full = ([System.IO.Path]::GetFullPath($expanded) -replace '^\\\\\?\\', '').Replace('/', '\')
    if ($full -notmatch '^[A-Za-z]:\\$') {
      $full = $full.TrimEnd('\')
    }
    $bin = Join-Path $full 'bin\aitt.exe'
    if (Test-Path -LiteralPath $bin) {
      $foundDir = $full
      $foundExe = $bin
      break
    }
  }

  if (-not $foundExe) {
    $where = if ($explicit) { $explicit } else { '%LOCALAPPDATA%\AI Task Tracking' }
    [Console]::Error.WriteLine("AI Task Tracking isn't installed in $where; nothing to uninstall.")
    [Console]::Error.WriteLine('If you installed it somewhere else, run: .\uninstall.ps1 -AppDir "<that folder>"')
    $script:ExitCode = 1
    return
  }

  if ((-not $Yes) -and (-not (Test-Interactive))) {
    [Console]::Error.WriteLine('No interactive console to ask on; run it again with -Yes to uninstall without asking.')
    $script:ExitCode = 2
    return
  }

  $tempRoot = if ($env:TEMP) { $env:TEMP } else { [System.IO.Path]::GetTempPath() }
  $tempExe = Join-Path $tempRoot "aitt-uninstall-$PID.exe"
  try {
    Copy-Item -LiteralPath $foundExe -Destination $tempExe -Force
    $argsList = [System.Collections.Generic.List[string]]::new()
    $argsList.Add('uninstall') | Out-Null
    $argsList.Add('--app') | Out-Null
    $argsList.Add($foundDir) | Out-Null
    if ($Yes) { $argsList.Add('--yes') | Out-Null }
    & $tempExe @argsList
    $script:ExitCode = $LASTEXITCODE
  } finally {
    Remove-Item -LiteralPath $tempExe -Force -ErrorAction SilentlyContinue
  }
}

Invoke-Main
if ($PSCommandPath) {
  exit $script:ExitCode
} elseif ($script:ExitCode -ne 0) {
  $global:LASTEXITCODE = $script:ExitCode
}
