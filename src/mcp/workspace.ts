import { statSync } from 'node:fs'
import { basename, dirname, isAbsolute, resolve, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { aittEnv } from '../shared/env'
import { envGet, IS_WIN, isPathInside, pathEquals } from '../shared/platform'

function git(cwd: string, ...args: string[]): string | undefined {
  try {
    const r = Bun.spawnSync(['git', ...args], { cwd, timeout: 2000, stdout: 'pipe', stderr: 'ignore' })
    if (r.exitCode !== 0) return undefined
    return r.stdout.toString().trim() || undefined
  } catch {
    return undefined
  }
}

/** The workspace per folder (it never changes); the branch is not cached, since a session can switch branches. */
const cache = new Map<string, { workspace: string; inGit: boolean; repoDir?: string }>()

/**
 * Workspace = main worktree's folder name (a linked worktree maps to its main repo), else the cwd's basename.
 * The branch is read on every call.
 */
export function resolveWorkspace(cwd: string): { workspace: string; branch?: string } {
  let hit = cache.get(cwd)
  if (!hit) {
    const top = git(cwd, 'rev-parse', '--show-toplevel')
    // Main worktree = parent of a `.git` common dir; a submodule's common dir is .git/modules/x, so use its toplevel.
    const common = top ? git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir') : undefined
    const rawRepoDir = top ? (common && basename(common) === '.git' ? dirname(common) : top) : undefined
    const repoDir = rawRepoDir ? resolve(rawRepoDir) : undefined
    hit = repoDir ? { workspace: basename(repoDir), inGit: true, repoDir } : { workspace: basename(cwd), inGit: false }
    cache.set(cwd, hit)
  }
  const branch = hit.inGit ? git(cwd, 'branch', '--show-current') : undefined
  return branch ? { workspace: hit.workspace, branch } : { workspace: hit.workspace }
}

/** The main worktree's folder (absolute) for a cwd inside a git repo: where the Changes panel diffs branches. */
export function repoDirOf(cwd: string): string | undefined {
  resolveWorkspace(cwd)
  return cache.get(cwd)?.repoDir
}

/** System places an MCP client may start us in that are not anyone's project. */
const NOT_PROJECT_POSIX = /^\/(Applications|System|Library|usr|bin|sbin|opt)(\/|$)|\.app(\/|$)/
const WIN_PATH = /^[A-Za-z]:([\\/]|$)|^\\\\/
const WIN_DRIVE_ROOT = /^[A-Za-z]:[\\/]?$/
const NOT_PROJECT_WIN = /^[A-Za-z]:\\(Windows|Program Files( \(x86\))?|ProgramData)(\\|$)|\\AppData\\Local\\Programs(\\|$)|\\AI Task Tracking(\\|$)/i

/** False for roots, the home folder or its ancestors, app bundles and system folders: a cwd that says nothing about the work. */
export function isProjectDir(cwd: string, userHome: string): boolean {
  if (WIN_PATH.test(cwd) || WIN_PATH.test(userHome)) {
    if (WIN_DRIVE_ROOT.test(cwd)) return false
    const normCwd = win32.resolve(cwd)
    if (WIN_DRIVE_ROOT.test(normCwd)) return false
    const normHome = win32.resolve(userHome)
    if (pathEquals(normCwd, normHome, 'win32') || isPathInside(normHome, normCwd, 'win32')) return false
    return !NOT_PROJECT_WIN.test(normCwd)
  }
  if (cwd === '/' || cwd === userHome || userHome.startsWith(`${cwd}/`)) return false
  return !NOT_PROJECT_POSIX.test(cwd)
}

/**
 * Folders save_comment attachments may be read from: the session's project (its whole repo when the repo root is
 * itself a project folder) and the temp folders. Every folder is checked as it goes into the list, so a session in
 * `/` or $HOME, or a repo rooted at $HOME (dotfiles), never opens the home folder.
 */
export function attachmentRoots(sessionDir: string | undefined, userHome: string, temp: string[], repoOf: (d: string) => string | undefined = repoDirOf): string[] {
  const project = (p: string | undefined) => (p && isProjectDir(p, userHome) ? p : undefined)
  const dir = project(sessionDir)
  const top = dir ? project(repoOf(dir)) ?? dir : undefined
  return [...(top ? [top] : []), ...temp]
}

const isDir = (p: string) => { try { return statSync(p).isDirectory() } catch { return false } }

/**
 * A workspace name from outside (env, a client's root): its last path segment, without control characters.
 * `.` and `..` name no folder, so they give '' (no workspace) like an empty name.
 */
export const cleanName = (s: string) => {
  const name = basename(s.replace(/[\u0000-\u001f\u007f]/g, '').trim()).trim()
  return name === '.' || name === '..' ? '' : name
}

/**
 * The session's workspace. A project cwd wins (command-line tools start servers in the project).
 * Otherwise (desktop apps start them in `/` or $HOME): the client's first file:// MCP root that names a folder,
 * else AITT_WORKSPACE (a folder path or a workspace name), else the cwd as before (`/` gives '').
 */
export async function resolveSessionWorkspace(opts: {
  cwd: string; userHome: string; env: Record<string, string | undefined>; listRoots?: () => Promise<string[]>
}): Promise<{ workspace: string; branch?: string; via: 'cwd' | 'roots' | 'env'; dir?: string }> {
  const { cwd, userHome, env } = opts
  // `dir` is the folder the workspace came from: the caller re-reads its branch on each write.
  if (isProjectDir(cwd, userHome)) return { ...resolveWorkspace(cwd), via: 'cwd', dir: cwd }
  const uris = await (opts.listRoots?.() ?? Promise.resolve([])).catch(() => [] as string[])
  for (const uri of uris.filter((u) => u.startsWith('file://'))) {
    let r: { workspace: string; branch?: string }
    let dir: string
    try { dir = fileURLToPath(uri); r = resolveWorkspace(dir) } catch { continue } // malformed URI
    const workspace = cleanName(r.workspace)
    if (workspace) return { ...r, workspace, via: 'roots', dir }
  }
  const named = aittEnv('WORKSPACE', env)?.trim()
  if (named) {
    if (isAbsolute(named) && isDir(named)) {
      const r = resolveWorkspace(named)
      return { ...r, workspace: cleanName(r.workspace), via: 'env', dir: named }
    }
    return { workspace: cleanName(named), via: 'env' }
  }
  return { ...resolveWorkspace(cwd), via: 'cwd', dir: cwd }
}

/** A process: its parent, its executable path (`ps -o comm`, spaces intact) and, for script runners, its arguments. */
export interface ProcInfo { ppid: number; exe: string; args?: string }

const RUNNER = /(^|[\\/])(node|bun|deno)(\.exe)?$/i

function psField(pid: number, field: string): string | undefined {
  try {
    const r = Bun.spawnSync(['/bin/ps', '-o', field, '-p', String(pid)], { timeout: 2000, stdout: 'pipe', stderr: 'ignore' })
    return r.exitCode === 0 ? r.stdout.toString().trim() : undefined
  } catch {
    return undefined
  }
}

function psInfo(pid: number): ProcInfo | undefined {
  const m = psField(pid, 'ppid=,comm=')?.match(/^(\d+)\s+(.*)$/)
  if (!m) return undefined
  const exe = m[2] ?? ''
  // A second call only for node/bun/deno, whose script (in the arguments) says which tool it is.
  return RUNNER.test(exe) ? { ppid: Number(m[1]), exe, args: psField(pid, 'args=') ?? '' } : { ppid: Number(m[1]), exe }
}

/** Parse JSON emitted by winProcWalk (handles PowerShell's array or single-object output). */
export function parseWinProcJson(raw: string): Map<number, ProcInfo> {
  const map = new Map<number, ProcInfo>()
  const text = raw.trim()
  if (!text) return map
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { return map }
  const list = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' ? [parsed] : [])
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const pid = Number(r.pid)
    const ppid = Number(r.ppid)
    if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(ppid) || ppid < 0) continue
    const exe = typeof r.exe === 'string' ? r.exe : ''
    const args = typeof r.args === 'string' ? r.args : undefined
    map.set(pid, args ? { ppid, exe, args } : { ppid, exe })
  }
  return map
}

/** Walk up to 20 ancestors from `startPid` in one PowerShell CIM call on Windows. */
export function winProcWalk(startPid: number): Map<number, ProcInfo> {
  if (!Number.isInteger(startPid) || startPid <= 1) return new Map()
  const script = [
    '$m = @{}; Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,ExecutablePath,CommandLine | ForEach-Object { $m[[int]$_.ProcessId] = $_ }',
    `$out = [System.Collections.ArrayList]::new(); $seen = @{}; $cur = ${startPid}`,
    'for ($i = 0; $i -lt 20 -and $cur -gt 1 -and -not $seen[$cur]; $i++) {',
    '  $p = $m[$cur]; if (-not $p) { break }; $seen[$cur] = $true',
    '  [void]$out.Add(@{ pid = [int]$p.ProcessId; ppid = [int]$p.ParentProcessId; exe = [string]$p.ExecutablePath; args = [string]$p.CommandLine })',
    '  $cur = [int]$p.ParentProcessId',
    '}',
    'ConvertTo-Json -Compress -InputObject @($out)',
  ].join('; ')
  const sysRoot = envGet(process.env, 'SYSTEMROOT', 'win32')
  const psExe = sysRoot ? win32.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe'
  try {
    const r = Bun.spawnSync([psExe, '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      timeout: 3000, stdout: 'pipe', stderr: 'ignore',
    })
    return r.exitCode === 0 ? parseWinProcJson(r.stdout.toString()) : new Map()
  } catch {
    return new Map()
  }
}

const OUR_APP = /[\\/]AI Task Tracking(\.app)?([\\/]|$)/i

/** Desktop apps: any process inside the bundle (macOS) or Windows app binary counts. */
const APP_CLIENTS: [RegExp, string][] = [
  [/\/Cursor\.app\/|(^|[\\/])Cursor\.exe$/i, 'cursor'],
  [/\/(Visual Studio Code( - Insiders)?|VSCodium)\.app\/|(^|[\\/])(Code( - Insiders)?|VSCodium)\.exe$/i, 'vscode'],
  [/\/Windsurf\.app\/|(^|[\\/])Windsurf\.exe$/i, 'windsurf'],
  [/\/Claude\.app\/|[\\/](AnthropicClaude|Claude|Claude_[^\\/]+)[\\/].*claude\.exe$/i, 'claude-desktop'],
  [/(^|[\\/])Claude\.exe$/, 'claude-desktop'],
]
/** CLIs: [executable name, script inside a node/bun/deno command line]. */
const CLI_CLIENTS: [RegExp, RegExp, string][] = [
  [/(^|[\\/])claude(\.(exe|cmd))?$/i, /@anthropic-ai[\\/]claude-code[\\/]|[\\/]claude(\.(js|mjs|cjs|cmd))?(["'\s]|$)/i, 'claude-code'],
  [/(^|[\\/])codex(-[\w-]+)?(\.(exe|cmd))?$/i, /@openai[\\/]codex[\\/]|[\\/]codex(\.(js|mjs|cjs|cmd))?(["'\s]|$)/i, 'codex'],
  [/(^|[\\/])gemini(\.(exe|cmd))?$/i, /@google[\\/]gemini-cli[\\/]|[\\/]gemini(\.(js|mjs|cjs|cmd))?(["'\s]|$)/i, 'gemini'],
]

/** The agent tool a process belongs to, from its executable path (and a runner's arguments), or undefined. */
export function clientOf(exe: string, args?: string): string | undefined {
  if (OUR_APP.test(exe)) return undefined
  for (const [re, name] of APP_CLIENTS) if (re.test(exe)) return name
  const runner = RUNNER.test(exe)
  for (const [bin, script, name] of CLI_CLIENTS) if (bin.test(exe) || (runner && args && script.test(args))) return name
  return undefined
}

/**
 * Walk up from `ppid` to the nearest known agent tool. Its pid is the session id (rule 3 remembers a session's
 * recent comment); an unknown chain gives neither, and closing moves then need a `comment` argument.
 */
export function findClient(ppid: number, ps?: (pid: number) => ProcInfo | undefined): { client?: string; session?: string } {
  const lookup = ps ?? (IS_WIN ? (() => { const m = winProcWalk(ppid); return (pid: number) => m.get(pid) })() : psInfo)
  const seen = new Set<number>()
  for (let cur = ppid, hops = 0; cur > 1 && hops < 20 && !seen.has(cur); hops++) {
    seen.add(cur)
    const info = lookup(cur)
    if (!info) return {}
    const client = clientOf(info.exe, info.args)
    if (client) return { client, session: String(cur) }
    cur = info.ppid
  }
  return {}
}
