# Build AI Task Tracking for Windows x64: engine, Tauri NSIS installer, portable zip, and SHA-256 files.
[CmdletBinding(PositionalBinding = $false)]
param(
  [string]$OutDir = '',
  [string]$StageDir = '',
  [switch]$SkipInstall,
  [switch]$SkipDocs,
  [switch]$AllowDocsFailure,
  [switch]$NoBundle,
  [switch]$PackageOnly,
  [switch]$ChecksumsOnly,
  [Alias('h')][switch]$Help
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Show-Usage {
  @'
Build AI Task Tracking for Windows x64 (engine + Tauri app + NSIS installer + portable zip).

  .\app-win\scripts\build-win.ps1 [options]

Options:
  -OutDir <dir>      output directory for release artifacts (default: dist\release\<version>)
  -StageDir <dir>    optional folder to populate with portable payload (AITaskTracking.exe, bin\aitt.exe, LICENSE)
  -SkipInstall       skip `bun install --frozen-lockfile`
  -SkipDocs          skip `bun run docs:build`
  -AllowDocsFailure  warn and continue without docs if `bun run docs:build` fails
  -NoBundle          compile engine and Tauri binary without NSIS bundling or zip packaging
  -PackageOnly       bundle pre-built (optionally signed) binaries into NSIS setup.exe, zip, and .sha256
  -ChecksumsOnly     recompute .sha256 files in -OutDir for setup.exe and zip
  -Help              show this help and exit
'@
}

if ($Help) {
  Show-Usage
  exit 0
}

function Invoke-Checked([string]$File, [string[]]$Arguments) {
  & $File @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "command failed (exit $LASTEXITCODE): $File $($Arguments -join ' ')"
  }
}

function Write-Sha256File([string]$ArtifactPath) {
  if (-not (Test-Path -LiteralPath $ArtifactPath)) {
    throw "cannot hash missing artifact: $ArtifactPath"
  }
  $hash = (Get-FileHash -LiteralPath $ArtifactPath -Algorithm SHA256).Hash.ToLowerInvariant()
  $name = Split-Path -Leaf $ArtifactPath
  $shaPath = "$ArtifactPath.sha256"
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($shaPath, "$hash  $name`n", $enc)
  Write-Host "[ok] $shaPath"
}

function Resolve-AppExe([string]$AppWinDir) {
  $candidates = @(
    (Join-Path $AppWinDir 'target\release\AITaskTracking.exe'),
    (Join-Path $AppWinDir 'src-tauri\target\release\AITaskTracking.exe')
  )
  foreach ($c in $candidates) {
    if (Test-Path -LiteralPath $c) { return $c }
  }
  throw "compiled AITaskTracking.exe not found under $AppWinDir"
}

function Resolve-NsisSetup([string]$AppWinDir) {
  $dirs = @(
    (Join-Path $AppWinDir 'target\release\bundle\nsis'),
    (Join-Path $AppWinDir 'src-tauri\target\release\bundle\nsis')
  )
  foreach ($d in $dirs) {
    if (-not (Test-Path -LiteralPath $d)) { continue }
    $hit = Get-ChildItem -LiteralPath $d -File -Filter '*-setup.exe' -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
    if ($hit) { return $hit.FullName }
  }
  throw "NSIS installer (*-setup.exe) not found under $AppWinDir"
}

$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$appWinDir = Join-Path $repoRoot 'app-win'
$pkgPath = Join-Path $repoRoot 'package.json'
if (-not (Test-Path -LiteralPath $pkgPath)) {
  throw "package.json not found at $pkgPath"
}
$version = [string]((Get-Content -Raw -LiteralPath $pkgPath -Encoding UTF8 | ConvertFrom-Json).version)
if (-not $version) {
  throw 'package.json has no version'
}

$targetOutDir = if ($OutDir) { [System.IO.Path]::GetFullPath($OutDir) } else { Join-Path $repoRoot "dist\release\$version" }
$resourceAitt = Join-Path $appWinDir 'src-tauri\resources\bin\aitt.exe'
$setupAsset = Join-Path $targetOutDir "AI-Task-Tracking-$version-windows-x64-setup.exe"
$zipAsset = Join-Path $targetOutDir "AI-Task-Tracking-$version-windows-x64.zip"

if ($ChecksumsOnly) {
  Write-Sha256File $setupAsset
  Write-Sha256File $zipAsset
  exit 0
}

if (-not $PackageOnly) {
  Push-Location $repoRoot
  try {
    if (-not $SkipInstall) {
      Write-Host 'installing JS dependencies...'
      Invoke-Checked 'bun' @('install', '--frozen-lockfile')
    }
    Write-Host 'building UI...'
    Invoke-Checked 'bun' @('run', 'build:ui')

    if (-not $SkipDocs) {
      Write-Host 'building docs site...'
      & bun run docs:build
      if ($LASTEXITCODE -ne 0) {
        if ($AllowDocsFailure) {
          [Console]::Error.WriteLine("! docs not built: bun run docs:build exited with $LASTEXITCODE; building engine without docs")
          $docsDist = Join-Path $repoRoot 'site\dist\docs'
          if (Test-Path -LiteralPath $docsDist) {
            Remove-Item -LiteralPath $docsDist -Recurse -Force
          }
        } else {
          throw "bun run docs:build exited with $LASTEXITCODE"
        }
      }
    }

    Write-Host 'building dist/aitt.exe (bun-windows-x64)...'
    Invoke-Checked 'bun' @('scripts/build-bin.ts', '--target', 'bun-windows-x64', '--outfile', 'dist/aitt.exe')
    $builtAitt = Join-Path $repoRoot 'dist\aitt.exe'
    if (-not (Test-Path -LiteralPath $builtAitt)) {
      throw "expected engine binary missing: $builtAitt"
    }

    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $resourceAitt) | Out-Null
    Copy-Item -LiteralPath $builtAitt -Destination $resourceAitt -Force
  } finally {
    Pop-Location
  }

  Push-Location $appWinDir
  try {
    if ($NoBundle) {
      Write-Host 'building Tauri app binary (--no-bundle)...'
      Invoke-Checked 'cargo' @('tauri', 'build', '--no-bundle')
    } else {
      Write-Host 'building Tauri app and NSIS installer...'
      Invoke-Checked 'cargo' @('tauri', 'build', '--bundles', 'nsis')
    }
  } finally {
    Pop-Location
  }
} else {
  if (-not (Test-Path -LiteralPath $resourceAitt)) {
    throw "missing staged engine binary for -PackageOnly: $resourceAitt"
  }
  $null = Resolve-AppExe $appWinDir
  Push-Location $appWinDir
  try {
    Write-Host 'bundling pre-built Tauri app into NSIS installer...'
    Invoke-Checked 'cargo' @('tauri', 'bundle', '--bundles', 'nsis')
  } finally {
    Pop-Location
  }
}

$appExe = Resolve-AppExe $appWinDir
$licenseFile = Join-Path $repoRoot 'LICENSE'

function Copy-PortablePayload([string]$DestDir) {
  New-Item -ItemType Directory -Force -Path (Join-Path $DestDir 'bin') | Out-Null
  Copy-Item -LiteralPath $appExe -Destination (Join-Path $DestDir 'AITaskTracking.exe') -Force
  Copy-Item -LiteralPath $resourceAitt -Destination (Join-Path $DestDir 'bin\aitt.exe') -Force
  if (Test-Path -LiteralPath $licenseFile) {
    Copy-Item -LiteralPath $licenseFile -Destination (Join-Path $DestDir 'LICENSE') -Force
  }
}

if ($StageDir) {
  $fullStage = [System.IO.Path]::GetFullPath($StageDir)
  if (Test-Path -LiteralPath $fullStage) {
    Remove-Item -LiteralPath $fullStage -Recurse -Force
  }
  Copy-PortablePayload $fullStage
  Write-Host "[ok] staged portable build: $fullStage"
}

if ($NoBundle) {
  Write-Host "[ok] compiled $appExe and $resourceAitt (-NoBundle)"
  exit 0
}

New-Item -ItemType Directory -Force -Path $targetOutDir | Out-Null
$nsisSetup = Resolve-NsisSetup $appWinDir
Copy-Item -LiteralPath $nsisSetup -Destination $setupAsset -Force
Write-Host "[ok] $setupAsset"

$tmpStage = Join-Path ([System.IO.Path]::GetTempPath()) ("aitt-portable-" + [Guid]::NewGuid().ToString('N').Substring(0, 10))
try {
  Copy-PortablePayload $tmpStage
  if (Test-Path -LiteralPath $zipAsset) {
    Remove-Item -LiteralPath $zipAsset -Force
  }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::CreateFromDirectory($tmpStage, $zipAsset)
  Write-Host "[ok] $zipAsset"
} finally {
  if (Test-Path -LiteralPath $tmpStage) {
    Remove-Item -LiteralPath $tmpStage -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Write-Sha256File $setupAsset
Write-Sha256File $zipAsset
