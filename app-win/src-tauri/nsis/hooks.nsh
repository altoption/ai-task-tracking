; NSIS installer hooks for AI Task Tracking (graceful upgrade stop, PATH/aitt:// setup, safe uninstall).

!macro NSIS_HOOK_PREINSTALL
  Push $0
  Push $1
  Push $9
  InitPluginsDir
  System::Call 'Kernel32::SetEnvironmentVariable(t "AITT_NSIS_DIR", t "$INSTDIR")'
  FileOpen $9 "$PLUGINSDIR\aitt-preinstall.ps1" w
  FileWrite $9 `$$dir = $$env:AITT_NSIS_DIR$\r$\n`
  FileWrite $9 `if (-not $$dir) { exit 0 }$\r$\n`
  FileWrite $9 `$$norm = ($$dir -replace '^\\\\\?\\', '' -replace '/', '\').TrimEnd('\').ToLowerInvariant()$\r$\n`
  FileWrite $9 `$$sha = [System.Security.Cryptography.SHA256]::Create()$\r$\n`
  FileWrite $9 `$$hex = -join ($$sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($$norm)) | ForEach-Object { $$_.ToString('x2') })$\r$\n`
  FileWrite $9 `try {$$ev = [System.Threading.EventWaitHandle]::OpenExisting('Local\AITT-Quit-' + $$hex); [void]$$ev.Set(); $$ev.Dispose()} catch {}$\r$\n`
  FileWrite $9 `$$prefix = $$norm + '\'$\r$\n`
  FileWrite $9 `$$deadline = (Get-Date).AddSeconds(30)$\r$\n`
  FileWrite $9 `while ((Get-Date) -lt $$deadline) {$\r$\n`
  FileWrite $9 `  $$running = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $$_.ExecutablePath -and $$_.ExecutablePath.ToLowerInvariant().StartsWith($$prefix) })$\r$\n`
  FileWrite $9 `  if ($$running.Count -eq 0) { break }$\r$\n`
  FileWrite $9 `  Start-Sleep -Milliseconds 250$\r$\n`
  FileWrite $9 `}$\r$\n`
  FileClose $9
  nsExec::ExecToStack 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\aitt-preinstall.ps1"'
  Pop $0
  Pop $1
  Pop $9
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  Push $0
  Push $1
  Push $9
  InitPluginsDir
  System::Call 'Kernel32::SetEnvironmentVariable(t "AITT_NSIS_DIR", t "$INSTDIR")'
  FileOpen $9 "$PLUGINSDIR\aitt-postinstall.ps1" w
  FileWrite $9 `$$dir = $$env:AITT_NSIS_DIR$\r$\n`
  FileWrite $9 `if (-not $$dir) { exit 0 }$\r$\n`
  FileWrite $9 `$$bin = Join-Path $$dir 'bin'$\r$\n`
  FileWrite $9 `$$curPath = [Environment]::GetEnvironmentVariable('Path', 'User')$\r$\n`
  FileWrite $9 `$$parts = @()$\r$\n`
  FileWrite $9 `if ($$curPath) { $$parts = @($$curPath -split ';' | Where-Object { $$_.Trim() -ne '' }) }$\r$\n`
  FileWrite $9 `$$normBin = $$bin.TrimEnd('\').ToLowerInvariant()$\r$\n`
  FileWrite $9 `if (-not ($$parts | Where-Object { $$_.Trim().TrimEnd('\').ToLowerInvariant() -eq $$normBin })) {$\r$\n`
  FileWrite $9 `  $$parts += $$bin$\r$\n`
  FileWrite $9 `  [Environment]::SetEnvironmentVariable('Path', ($$parts -join ';'), 'User')$\r$\n`
  FileWrite $9 `}$\r$\n`
  FileWrite $9 `$$exe = Join-Path $$dir 'AITaskTracking.exe'$\r$\n`
  FileWrite $9 `New-Item -Path 'HKCU:\Software\Classes\aitt\shell\open\command' -Force | Out-Null$\r$\n`
  FileWrite $9 `Set-ItemProperty -Path 'HKCU:\Software\Classes\aitt' -Name '(default)' -Value 'URL:AI Task Tracking Protocol'$\r$\n`
  FileWrite $9 `Set-ItemProperty -Path 'HKCU:\Software\Classes\aitt' -Name 'URL Protocol' -Value ''$\r$\n`
  FileWrite $9 `Set-ItemProperty -Path 'HKCU:\Software\Classes\aitt\shell\open\command' -Name '(default)' -Value ('"' + $$exe + '" "%1"')$\r$\n`
  FileWrite $9 `$$cfgDir = Join-Path $$env:LOCALAPPDATA 'AI Task Tracking'$\r$\n`
  FileWrite $9 `$$cfgPath = Join-Path $$cfgDir 'settings.json'$\r$\n`
  FileWrite $9 `if (-not (Test-Path -LiteralPath $$cfgPath)) {$\r$\n`
  FileWrite $9 `  New-Item -ItemType Directory -Path $$cfgDir -Force | Out-Null$\r$\n`
  FileWrite $9 `  [System.IO.File]::WriteAllText($$cfgPath, '{"enableLoginItemOnLaunch":true}', [System.Text.UTF8Encoding]::new($$false))$\r$\n`
  FileWrite $9 `}$\r$\n`
  FileClose $9
  nsExec::ExecToStack 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\aitt-postinstall.ps1"'
  Pop $0
  Pop $1
  Pop $9
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  Push $0
  Push $1
  Push $9
  InitPluginsDir
  System::Call 'Kernel32::SetEnvironmentVariable(t "AITT_NSIS_DIR", t "$INSTDIR")'
  FileOpen $9 "$PLUGINSDIR\aitt-preuninstall.ps1" w
  FileWrite $9 `$$dir = $$env:AITT_NSIS_DIR$\r$\n`
  FileWrite $9 `if (-not $$dir) { exit 0 }$\r$\n`
  FileWrite $9 `$$cli = Join-Path $$dir 'bin\aitt.exe'$\r$\n`
  FileWrite $9 `if (Test-Path -LiteralPath $$cli) {$\r$\n`
  FileWrite $9 `  $$tmp = Join-Path $$env:TEMP ('aitt-nsis-uninstall-' + $$PID + '.exe')$\r$\n`
  FileWrite $9 `  try {$\r$\n`
  FileWrite $9 `    Copy-Item -LiteralPath $$cli -Destination $$tmp -Force$\r$\n`
  FileWrite $9 `    & $$tmp uninstall --yes --app $$dir | Out-Null$\r$\n`
  FileWrite $9 `  } finally {$\r$\n`
  FileWrite $9 `    Remove-Item -LiteralPath $$tmp -Force -ErrorAction SilentlyContinue$\r$\n`
  FileWrite $9 `  }$\r$\n`
  FileWrite $9 `  exit 0$\r$\n`
  FileWrite $9 `}$\r$\n`
  FileWrite $9 `$$bin = (Join-Path $$dir 'bin').TrimEnd('\').ToLowerInvariant()$\r$\n`
  FileWrite $9 `$$curPath = [Environment]::GetEnvironmentVariable('Path', 'User')$\r$\n`
  FileWrite $9 `if ($$curPath) {$\r$\n`
  FileWrite $9 `  $$kept = @($$curPath -split ';' | Where-Object { $$_.Trim() -ne '' -and $$_.Trim().TrimEnd('\').ToLowerInvariant() -ne $$bin })$\r$\n`
  FileWrite $9 `  [Environment]::SetEnvironmentVariable('Path', ($$kept -join ';'), 'User')$\r$\n`
  FileWrite $9 `}$\r$\n`
  FileWrite $9 `$$exe = (Join-Path $$dir 'AITaskTracking.exe').ToLowerInvariant()$\r$\n`
  FileWrite $9 `try {$\r$\n`
  FileWrite $9 `  $$cmd = (Get-ItemProperty -Path 'HKCU:\Software\Classes\aitt\shell\open\command' -ErrorAction Stop).'(default)'$\r$\n`
  FileWrite $9 `  if ($$cmd -and $$cmd.ToLowerInvariant().Contains($$exe)) { Remove-Item -Path 'HKCU:\Software\Classes\aitt' -Recurse -Force -ErrorAction SilentlyContinue }$\r$\n`
  FileWrite $9 `} catch {}$\r$\n`
  FileWrite $9 `try {$\r$\n`
  FileWrite $9 `  $$run = (Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'AI Task Tracking' -ErrorAction Stop).'AI Task Tracking'$\r$\n`
  FileWrite $9 `  if ($$run -and $$run.ToLowerInvariant().Contains($$dir.TrimEnd('\').ToLowerInvariant())) { Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'AI Task Tracking' -ErrorAction SilentlyContinue }$\r$\n`
  FileWrite $9 `} catch {}$\r$\n`
  FileClose $9
  nsExec::ExecToStack 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "$PLUGINSDIR\aitt-preuninstall.ps1"'
  Pop $0
  Pop $1
  Pop $9
  Pop $1
  Pop $0
!macroend
