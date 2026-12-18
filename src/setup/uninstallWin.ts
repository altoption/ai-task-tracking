/** Windows uninstall primitives for `aitt uninstall` (kept separate from macOS uninstall.ts). */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, readdir, readFile, realpath, rm, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, win32 } from 'node:path'
import { aittEnv, DEFAULT_HOME_DIR } from '../shared/env'
import { envGet, isPathInside, pathEquals, userHome as resolveUserHome } from '../shared/platform'
import { CLIENT_IDS, CLIENTS, disconnectClient } from './clients'
import { OUR_BUNDLE_BINARY, runsBinary } from './ours'
import {
  MCP_NAME, mcpEntry, parseCmdShimTarget, powershellExe, removeAgentSkill, removeClaudeMdLine,
  removeWinPathEntry, replaceHome, run, shellQuote, tilde, which, winUserPathIO,
  type SetupIO, type WinUserPathIO,
} from './setup'

export const WIN_APP_DIR_NAME = 'AI Task Tracking'
export const WIN_APP_EXE = 'AITaskTracking.exe'
export const WIN_RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
export const WIN_RUN_VALUE = 'AI Task Tracking'
export const WIN_SCHEME_KEY = 'HKCU\\Software\\Classes\\aitt'
export const WIN_SCHEME_CMD_KEY = 'HKCU\\Software\\Classes\\aitt\\shell\\open\\command'
export const WIN_UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AI Task Tracking'

export interface WinUninstallOptions {
  userHome: string
  app: string
  yes: boolean
  env: Record<string, string | undefined>
  quitTimeoutMs?: number
}

export interface WinUninstallHooks {
  getPids?: (appDir: string, env: Record<string, string | undefined>) => Promise<number[]>
  signalQuit?: (eventName: string) => Promise<boolean>
  sleep?: (ms: number) => Promise<void>
  userPathIO?: WinUserPathIO
  queryReg?: (key: string, valueName: string) => Promise<string | null>
  deleteRegValue?: (key: string, valueName: string) => Promise<boolean>
  deleteRegKey?: (key: string) => Promise<boolean>
  readShortcutTarget?: (lnkPath: string) => Promise<string | null>
  scheduleSelfRemoval?: (appDir: string) => void
  execPath?: string
}

export function defaultWinAppDir(env: Record<string, string | undefined>, home: string): string {
  const local = envGet(env, 'LOCALAPPDATA', 'win32') || join(home, 'AppData', 'Local')
  return join(local, WIN_APP_DIR_NAME)
}

export const winBundleBinaries = (app: string): string[] => [join(app, 'bin', 'aitt.exe'), join(app, 'aitt.exe')]

/** Canonical Windows directory matching install.ps1 and win32.rs (strip `\\?\`, normalize `/`, trim trailing `\`). */
export function canonicalWinDir(p: string): string {
  let s = p.trim().replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '').replaceAll('/', '\\')
  s = win32.resolve(s).replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '').replaceAll('/', '\\')
  if (!/^[A-Za-z]:\\$/.test(s)) s = s.replace(/\\+$/, '')
  return s
}

/** Per-install Win32 named event matching win32.rs, hooks.nsh, and install.ps1. */
export function quitEventName(appDir: string): string {
  const canon = canonicalWinDir(appDir).toLowerCase()
  const hex = createHash('sha256').update(canon, 'utf8').digest('hex')
  return `Local\\AITT-Quit-${hex}`
}

/** Parse newline-separated positive integer PIDs from PowerShell output, excluding `excludePid`. */
export function parseWinPids(out: string, excludePid = process.pid): number[] {
  const pids: number[] = []
  for (const line of out.split(/\r?\n/)) {
    const n = Number(line.trim())
    if (Number.isInteger(n) && n > 0 && n !== excludePid) pids.push(n)
  }
  return pids
}

/** Parse a `reg.exe query` value line for `valueName` (or `'(Default)'`, across locales). */
export function parseRegValue(out: string, valueName: string): string | null {
  const namePat = valueName === '(Default)' ? '\\([^)]+\\)' : valueName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^\\s*${namePat}\\s+REG_[A-Z_]+\\s+(.*)$`, 'i')
  for (const line of out.split(/\r?\n/)) {
    const m = re.exec(line)
    if (m) return m[1]!.trim()
  }
  return null
}

/** Extract the executable path from a Windows registry command value (quoted or unquoted). */
export function extractCommandExe(cmd: string): string {
  const s = cmd.trim()
  if (!s) return ''
  if (s.startsWith('"')) {
    const end = s.indexOf('"', 1)
    return end > 1 ? s.slice(1, end).trim() : s.slice(1).trim()
  }
  const exeMatch = /^(.+?\.exe)(?:\s|$)/i.exec(s)
  if (exeMatch) return exeMatch[1]!.trim()
  return s.split(/\s+/)[0] ?? ''
}

export function isRunEntryForApp(regVal: string, appDir: string): boolean {
  const exe = extractCommandExe(regVal)
  return !!exe && isPathInside(exe, appDir, 'win32')
}

export function isSchemeForApp(regVal: string, appDir: string): boolean {
  const exe = extractCommandExe(regVal)
  return !!exe && pathEquals(exe, win32.join(appDir, WIN_APP_EXE), 'win32')
}

/** Read saved `trackerHome` from `%LOCALAPPDATA%\AI Task Tracking\settings.json`. */
export async function savedTrackerHomeWin(
  env: Record<string, string | undefined>,
  home: string,
  settingsPath?: string,
): Promise<string | null> {
  const file = settingsPath ?? join(defaultWinAppDir(env, home), 'settings.json')
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as unknown
    if (parsed && typeof parsed === 'object' && typeof (parsed as Record<string, unknown>).trackerHome === 'string') {
      const val = ((parsed as Record<string, unknown>).trackerHome as string).trim()
      return val || null
    }
    return null
  } catch {
    return null
  }
}

const canonicalHost = (p: string) => realpath(p).catch(() => p)

/** Why `app` must not be removed on Windows, or null when removal is safe. */
export async function appPathRefusalWin(app: string, userHome: string, dataHome: string): Promise<string | null> {
  const cleaned = app.replace(/[\\/]+$/, '')
  const name = cleaned.split(/[\\/]/).pop() ?? ''
  if (name.toLowerCase() !== WIN_APP_DIR_NAME.toLowerCase()) {
    return `${app} isn't an install folder of ours (expected …\\${WIN_APP_DIR_NAME})`
  }
  const realApp = await canonicalHost(app)
  for (const [what, p] of [['the home folder', userHome], ['the data folder', dataHome]] as const) {
    const realP = await canonicalHost(p)
    if (pathEquals(realP, realApp, 'win32') || isPathInside(realP, realApp, 'win32')) {
      return `${app} holds ${what} (${p})`
    }
  }
  const st = await lstat(app).catch(() => null)
  if (!st) return null
  if (!st.isDirectory()) return `${app} isn't a folder`
  const engine = join(app, 'bin', 'aitt.exe')
  if (!(await lstat(engine).then((e) => e.isFile(), () => false))) {
    return `${app} has no bin\\aitt.exe; it doesn't look like our app`
  }
  return null
}

function regExe(env: Record<string, string | undefined>): string {
  const sysRoot = envGet(env, 'SYSTEMROOT', 'win32')
  return sysRoot ? win32.join(sysRoot, 'System32', 'reg.exe') : 'reg.exe'
}

function cmdExe(env: Record<string, string | undefined>): string {
  const comspec = envGet(env, 'COMSPEC', 'win32')
  if (comspec) return comspec
  const sysRoot = envGet(env, 'SYSTEMROOT', 'win32')
  return sysRoot ? win32.join(sysRoot, 'System32', 'cmd.exe') : 'cmd.exe'
}

/** Find PIDs whose executable lives under `<appDir>\`, excluding our own process. */
export async function appPidsWin(appDir: string, env: Record<string, string | undefined>, excludePid = process.pid): Promise<number[]> {
  if (process.platform !== 'win32') return []
  const canon = canonicalWinDir(appDir)
  const prefix = `${canon.endsWith('\\') ? canon : `${canon}\\`}`.toLowerCase()
  const script = [
    '$prefix = $env:AITT_APP_PREFIX',
    'try {',
    '  Get-CimInstance -ClassName Win32_Process -Property ProcessId,ExecutablePath -ErrorAction Stop |',
    "    Where-Object { $_.ExecutablePath -and $_.ExecutablePath.Replace('/', '\\').ToLowerInvariant().StartsWith($prefix) } |",
    '    ForEach-Object { [int]$_.ProcessId }',
    '} catch {',
    '  Get-Process -ErrorAction SilentlyContinue | ForEach-Object {',
    "    try { $p = $_.MainModule.FileName; if ($p -and $p.Replace('/', '\\').ToLowerInvariant().StartsWith($prefix)) { [int]$_.Id } } catch {}",
    '  }',
    '}',
  ].join('\n')
  const r = await run(
    [powershellExe(env), '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { ...env, AITT_APP_PREFIX: prefix },
  )
  return r.code === 0 ? parseWinPids(r.out, excludePid) : []
}

/** Signal a named Win32 Event via `kernel32.dll` `OpenEventW` + `SetEvent` (`EVENT_MODIFY_STATE = 0x0002`). */
export async function signalQuitEventWin(eventName: string): Promise<boolean> {
  if (process.platform !== 'win32') return false
  try {
    const { dlopen, FFIType, ptr } = await import('bun:ffi')
    const lib = dlopen('kernel32.dll', {
      OpenEventW: { args: [FFIType.u32, FFIType.i32, FFIType.ptr] as const, returns: FFIType.ptr },
      SetEvent: { args: [FFIType.ptr] as const, returns: FFIType.i32 },
      CloseHandle: { args: [FFIType.ptr] as const, returns: FFIType.i32 },
    })
    try {
      const nameBuf = Buffer.from(`${eventName}\0`, 'utf16le')
      const handle = lib.symbols.OpenEventW(0x0002, 0, ptr(nameBuf))
      if (!handle || !nameBuf.byteLength) return false
      try {
        return lib.symbols.SetEvent(handle) !== 0
      } finally {
        lib.symbols.CloseHandle(handle)
      }
    } finally {
      lib.close()
    }
  } catch {
    return false
  }
}

/** Ask the app running from `appDir` (and only it) to quit via its named Win32 event, then poll until exit. */
export async function quitAppWin(
  appDir: string,
  env: Record<string, string | undefined>,
  io: SetupIO,
  timeoutMs = 90_000,
  hooks: Pick<WinUninstallHooks, 'getPids' | 'signalQuit' | 'sleep'> = {},
): Promise<boolean> {
  const getPids = hooks.getPids ?? appPidsWin
  const signalQuit = hooks.signalQuit ?? signalQuitEventWin
  const sleep = hooks.sleep ?? ((ms: number) => Bun.sleep(ms))
  const realApp = await canonicalHost(appDir)
  const pids = await getPids(realApp, env)
  if (!pids.length) return true
  io.log(`• Quitting the running app (${tilde(appDir, resolveUserHome(env, 'win32'), 'win32')})…`)
  const primary = quitEventName(realApp)
  await signalQuit(primary)
  const alt = quitEventName(appDir)
  if (alt !== primary) await signalQuit(alt)
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!(await getPids(realApp, env)).length) return true
    await sleep(250)
  }
  return false
}

async function queryRegValue(key: string, valueName: string, env: Record<string, string | undefined>): Promise<string | null> {
  const args = valueName === '(Default)' ? ['query', key, '/ve'] : ['query', key, '/v', valueName]
  const r = await run([regExe(env), ...args], env)
  return r.code === 0 ? parseRegValue(r.out, valueName) : null
}

async function deleteRegValue(key: string, valueName: string, env: Record<string, string | undefined>): Promise<boolean> {
  const r = await run([regExe(env), 'delete', key, '/v', valueName, '/f'], env)
  return r.code === 0
}

async function deleteRegKey(key: string, env: Record<string, string | undefined>): Promise<boolean> {
  const r = await run([regExe(env), 'delete', key, '/f'], env)
  return r.code === 0
}

async function readShortcutTarget(lnkPath: string, env: Record<string, string | undefined>): Promise<string | null> {
  const script = '$sh = New-Object -ComObject WScript.Shell; try { $sh.CreateShortcut($env:AITT_LNK).TargetPath } finally { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($sh) }'
  const r = await run(
    [powershellExe(env), '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { ...env, AITT_LNK: lnkPath },
  )
  return r.code === 0 && r.out ? r.out : null
}

/** Spawn a detached hidden cmd.exe helper to remove `appDir` right after `aitt.exe` exits. */
export function scheduleSelfDirRemoval(appDir: string, env: Record<string, string | undefined>): void {
  const command = 'ping -n 2 127.0.0.1 >nul & rmdir /s /q "%AITT_RM_DIR%" 2>nul & if exist "%AITT_RM_DIR%" (ping -n 3 127.0.0.1 >nul & rmdir /s /q "%AITT_RM_DIR%")'
  const child = spawn(cmdExe(env), ['/d', '/c', command], {
    cwd: tmpdir(),
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    windowsVerbatimArguments: true,
    env: { ...env, AITT_RM_DIR: appDir },
  })
  child.unref()
}

const RM_RETRY_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])
async function rmDirWithRetry(dir: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await rm(dir, { recursive: true, force: true })
      return
    } catch (e) {
      const code = (e as { code?: string }).code
      if (!code || !RM_RETRY_CODES.has(code) || attempt >= 4) throw e
      await Bun.sleep(150 * (attempt + 1))
    }
  }
}

export async function runUninstallWin(opts: WinUninstallOptions, io: SetupIO, hooks: WinUninstallHooks = {}): Promise<number> {
  const { env, userHome } = opts
  const app = opts.app.replace(/[\\/]+$/, '')
  const show = (p: string) => tilde(p, userHome, 'win32')
  const fromEnv = aittEnv('HOME', env)
  const saved = fromEnv ? null : await savedTrackerHomeWin(env, userHome)
  const dataHome = fromEnv || saved || join(userHome, DEFAULT_HOME_DIR)
  const refusal = await appPathRefusalWin(app, userHome, dataHome)
  if (refusal) { io.log(`✗ Not uninstalling: ${refusal}. Nothing was changed.`); return 2 }
  const binaries = winBundleBinaries(app)
  const thisApp = (command: string) => runsBinary(command, binaries, 'win32')
  const appExe = win32.join(app, WIN_APP_EXE)

  io.log('This removes AI Task Tracking from this computer:')
  io.log(`  • the app ${show(app)}${existsSync(app) ? '' : ' (not there)'}, its Start Menu shortcut, autostart entry, and aitt:// link handler`)
  io.log(`  • the "${MCP_NAME}" MCP server in Claude Code and in other agent tools, User PATH entry, and ~\\.local\\bin\\aitt.cmd shim (only those that run this app)`)
  io.log('  • the agent skill (~\\.claude\\skills\\ai-task-tracking) and the CLAUDE.md line, unless another install stays registered')
  io.log(`Your data stays where it is: ${dataHome}`)
  if (!opts.yes) {
    if (!io.interactive) { io.log('✗ Not uninstalling: run it in a terminal to confirm, or pass --yes.'); return 2 }
    if (!/^y(es)?$/i.test((await io.ask('Uninstall AI Task Tracking? [y/N]', 'n')).trim())) { io.log('Nothing was changed.'); return 1 }
  }

  // 1. The app must exit before its install folder is removed.
  if (!(await quitAppWin(app, env, io, opts.quitTimeoutMs, hooks))) {
    io.log(`✗ ${show(app)} is still running (a backup prompt may be waiting). Quit it from the system tray, then run uninstall again. Nothing was removed.`)
    return 1
  }

  let ok = true
  const step = async (what: string, fn: () => Promise<void>) => {
    try { await fn() } catch (e) { ok = false; io.log(`✗ ${what}: ${e instanceof Error ? e.message : String(e)}`) }
  }

  const others: string[] = []
  const otherInstall = (command: string) => {
    if (!thisApp(command) && OUR_BUNDLE_BINARY.test(command) && existsSync(command)) others.push(command)
  }

  // 2. Claude Code MCP entry.
  await step('Claude Code', async () => {
    if (!which('claude', env)) return
    const e = await mcpEntry(MCP_NAME, env)
    if (!e) return
    if (!(e.args === 'mcp' && thisApp(e.command))) {
      otherInstall(e.command)
      io.log(`• Claude Code's "${MCP_NAME}" server runs ${e.command}, not this app (another install?); left alone.`)
      return
    }
    if (e.scope !== 'user') { io.log(`• A ${e.scope}-scope "${MCP_NAME}" entry runs this app; remove it with: claude mcp remove ${MCP_NAME} -s ${e.scope}`); return }
    const r = await run(['claude', 'mcp', 'remove', '-s', 'user', MCP_NAME], env)
    if (r.code !== 0) throw new Error(`claude mcp remove ${MCP_NAME} failed: ${(r.err || r.out).split(/\r?\n/)[0]}`)
    io.log(`✓ Removed the "${MCP_NAME}" MCP server from Claude Code (restart its sessions)`)
  })

  // 3. Other agent tools.
  for (const id of CLIENT_IDS.filter((x) => !CLIENTS[x].sharesWith)) {
    await step(CLIENTS[id].label, async () => {
      const r = await disconnectClient(id, { userHome, env, platform: 'win32' }, binaries)
      if (r.status !== 'unchanged') io.log(`${r.status === 'skipped' ? '•' : '✓'} ${replaceHome(r.message, userHome, 'win32')}`)
      for (const b of r.backups) io.log(`  Backed up the previous file to ${show(b)}`)
    })
  }

  // 4. User PATH (<appDir>\bin) and ~/.local/bin/aitt.cmd shim.
  const pathIO = hooks.userPathIO ?? winUserPathIO(env)
  await step('User PATH', async () => {
    const binDir = join(app, 'bin')
    const cur = await pathIO.get()
    if (cur === null) return
    const { next, changed } = removeWinPathEntry(cur, binDir)
    for (const raw of next.split(';')) {
      const dir = raw.trim().replace(/^"(.*)"$/, '$1').trim()
      if (dir) otherInstall(join(dir, 'aitt.exe'))
    }
    if (!changed) return
    if (!(await pathIO.set(next))) throw new Error(`could not remove ${binDir} from User PATH`)
    io.log(`✓ Removed ${show(binDir)} from User PATH`)
  })
  await step('aitt shim', async () => {
    const shim = join(userHome, '.local', 'bin', 'aitt.cmd')
    const text = await readFile(shim, 'utf8').catch(() => null)
    if (text === null) return
    const target = parseCmdShimTarget(text)
    if (!target || !thisApp(target)) {
      if (target) otherInstall(target)
      io.log(`• ${show(shim)} isn't a shim for this app; left alone.`)
      return
    }
    await unlink(shim)
    io.log(`✓ Removed ${show(shim)}`)
  })

  // 5-6. Shared skill and CLAUDE.md line, unless another install stays registered.
  const shared = others.length === 0
  if (!shared) io.log(`• Keeping the agent skill and the CLAUDE.md line: another install stays registered (${[...new Set(others)].map(show).join(', ')}).`)
  if (shared) await step('Agent skill', () => removeAgentSkill(userHome, io, 'win32'))
  if (shared) await step('CLAUDE.md', () => removeClaudeMdLine(userHome, io, 'win32'))

  const queryReg = hooks.queryReg ?? ((k: string, v: string) => queryRegValue(k, v, env))
  const delRegVal = hooks.deleteRegValue ?? ((k: string, v: string) => deleteRegValue(k, v, env))
  const delRegKey = hooks.deleteRegKey ?? ((k: string) => deleteRegKey(k, env))
  const readLnk = hooks.readShortcutTarget ?? ((p: string) => readShortcutTarget(p, env))

  // 7. Autostart registry value (only if pointing into <appDir>).
  await step('Autostart', async () => {
    const val = await queryReg(WIN_RUN_KEY, WIN_RUN_VALUE)
    if (!val) return
    if (!isRunEntryForApp(val, app)) { io.log('• Autostart entry points to another install; left alone.'); return }
    if (!(await delRegVal(WIN_RUN_KEY, WIN_RUN_VALUE))) throw new Error(`could not remove ${WIN_RUN_KEY}\\${WIN_RUN_VALUE}`)
    io.log('✓ Removed the Windows sign-in autostart entry')
  })

  // 8. Protocol handler HKCU\Software\Classes\aitt (only if pointing to <appDir>\AITaskTracking.exe).
  await step('Protocol handler', async () => {
    const cmd = await queryReg(WIN_SCHEME_CMD_KEY, '(Default)')
    if (!cmd) return
    if (!isSchemeForApp(cmd, app)) { io.log('• aitt:// handler points to another install; left alone.'); return }
    if (!(await delRegKey(WIN_SCHEME_KEY))) throw new Error(`could not remove ${WIN_SCHEME_KEY}`)
    io.log('✓ Removed the aitt:// link handler')
  })

  // 9. Start Menu shortcut(s) pointing to <appDir>\AITaskTracking.exe.
  await step('Start Menu shortcut', async () => {
    const roaming = envGet(env, 'APPDATA', 'win32') || join(userHome, 'AppData', 'Roaming')
    const programs = join(roaming, 'Microsoft', 'Windows', 'Start Menu', 'Programs')
    const candidates = [
      join(programs, `${WIN_APP_DIR_NAME}.lnk`),
      join(programs, WIN_APP_DIR_NAME, `${WIN_APP_DIR_NAME}.lnk`),
    ]
    const isDefault = pathEquals(app, defaultWinAppDir(env, userHome), 'win32')
    for (const lnk of candidates) {
      if (!existsSync(lnk)) continue
      const target = await readLnk(lnk)
      const matches = target ? pathEquals(target, appExe, 'win32') : (isDefault && shared)
      if (!matches) continue
      await unlink(lnk)
      io.log(`✓ Removed Start Menu shortcut (${show(lnk)})`)
      const parent = join(programs, WIN_APP_DIR_NAME)
      if (dirname(lnk) === parent && existsSync(parent)) {
        const rest = await readdir(parent).catch(() => ['x'])
        if (rest.length === 0) await rmdir(parent).catch(() => {})
      }
    }
  })

  // 10. Add/Remove Programs Uninstall registry key (only if it belongs to <appDir>).
  await step('Uninstall entry', async () => {
    const loc = await queryReg(WIN_UNINSTALL_KEY, 'InstallLocation')
    const icon = await queryReg(WIN_UNINSTALL_KEY, 'DisplayIcon')
    if (!loc && !icon) return
    const iconExe = icon ? extractCommandExe(icon.replace(/,\s*-?\d+\s*$/, '').trim()) : ''
    const belongs = (loc && pathEquals(loc, app, 'win32')) || (iconExe && isPathInside(iconExe, app, 'win32'))
    if (!belongs) { io.log('• Add/Remove Programs entry points to another install; left alone.'); return }
    if (!(await delRegKey(WIN_UNINSTALL_KEY))) throw new Error(`could not remove ${WIN_UNINSTALL_KEY}`)
    io.log('✓ Removed the Add/Remove Programs entry')
  })

  // 11. Remove <appDir> directly, or via a detached helper if process.execPath lives inside <appDir>.
  await step('App', async () => {
    if (!existsSync(app)) { io.log(`• No app at ${show(app)}`); return }
    const again = await appPathRefusalWin(app, userHome, dataHome)
    if (again) throw new Error(`not removing it: ${again}`)
    const selfPath = await canonicalHost(hooks.execPath ?? process.execPath)
    const realApp = await canonicalHost(app)
    if (isPathInside(selfPath, realApp, 'win32') || pathEquals(selfPath, realApp, 'win32')) {
      const schedule = hooks.scheduleSelfRemoval ?? ((d: string) => scheduleSelfDirRemoval(d, env))
      schedule(realApp)
      io.log(`✓ Scheduled removal of ${show(app)} once aitt exits`)
    } else {
      await rmDirWithRetry(app)
      io.log(`✓ Removed ${show(app)}`)
    }
  })

  io.log(`\nYour data is still in ${dataHome}. To delete it as well (PowerShell): Remove-Item -Recurse -Force ${shellQuote(dataHome, 'win32')}`)
  io.log('  (and its GitHub backup repo, if you made one).')
  if (!ok) io.log('\nSome steps failed (see ✗ above); fix that and run uninstall again.')
  return ok ? 0 : 1
}
