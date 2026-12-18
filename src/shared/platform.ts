import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'

export const IS_WIN = process.platform === 'win32'
export const IS_MAC = process.platform === 'darwin'

export function envGet(
  env: Record<string, string | undefined>,
  key: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (env[key] !== undefined) return env[key]
  if (platform !== 'win32') return undefined
  const lower = key.toLowerCase()
  for (const k of Object.keys(env)) {
    if (k.toLowerCase() === lower && env[k] !== undefined) return env[k]
  }
  return undefined
}

export function userHome(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === 'win32') return envGet(env, 'USERPROFILE', platform) || homedir()
  return env.HOME || homedir()
}

function normPath(p: string, platform: NodeJS.Platform): string {
  const resolved = (platform === 'win32' ? win32 : posix).resolve(p)
  return platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function pathEquals(a: string, b: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!a || !b) return a === b
  return normPath(a, platform) === normPath(b, platform)
}

export function isPathInside(child: string, parent: string, platform: NodeJS.Platform = process.platform): boolean {
  if (!child || !parent) return false
  const ops = platform === 'win32' ? win32 : posix
  const rel = ops.relative(normPath(parent, platform), normPath(child, platform))
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${ops.sep}`) && !ops.isAbsolute(rel)
}

const SAFE_URL = /^(https?|aitt):\/\//i

/** Check HKCU\Software\Classes\<scheme> and HKCR\<scheme> on Windows without a shell. */
export function hasWinScheme(scheme: string, probe?: (key: string) => boolean): boolean {
  if (!/^[a-z][a-z0-9+.-]*$/i.test(scheme)) return false
  const check = probe ?? ((key: string) => {
    const sysRoot = envGet(process.env, 'SYSTEMROOT', 'win32')
    const reg = sysRoot ? win32.join(sysRoot, 'System32', 'reg.exe') : 'reg.exe'
    try {
      return Bun.spawnSync([reg, 'query', key], { stdout: 'ignore', stderr: 'ignore' }).exitCode === 0
    } catch {
      return false
    }
  })
  return check(`HKCU\\Software\\Classes\\${scheme}`) || check(`HKCR\\${scheme}`)
}

async function openUrlWin(url: string): Promise<number> {
  if (/^aitt:\/\//i.test(url) && !hasWinScheme('aitt')) return 1
  try {
    const { dlopen, FFIType, ptr } = await import('bun:ffi')
    const lib = dlopen('shell32.dll', {
      ShellExecuteW: {
        args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.i32] as const,
        returns: FFIType.u64,
      },
    })
    try {
      const op = Buffer.from('open\0', 'utf16le')
      const target = Buffer.from(`${url}\0`, 'utf16le')
      // SW_SHOWNORMAL = 1; ShellExecuteW returns HINSTANCE > 32 on success.
      const res = lib.symbols.ShellExecuteW(null, ptr(op), ptr(target), null, null, 1)
      return op.byteLength && target.byteLength && res > 32n ? 0 : 1
    } finally {
      lib.close()
    }
  } catch {
    return 1
  }
}

export async function openUrl(url: string): Promise<number> {
  if (!SAFE_URL.test(url) || /[\0\r\n]/.test(url)) return 1
  if (IS_WIN) return openUrlWin(url)
  const cmd = IS_MAC ? ['/usr/bin/open', url] : ['xdg-open', url]
  try {
    return await Bun.spawn(cmd, { stdout: 'ignore', stderr: 'ignore' }).exited
  } catch {
    return 1
  }
}

export interface KillableProcess {
  pid: number
  kill(): void
  exited?: Promise<unknown>
}

function waitBounded(p: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    p.then(() => {}, () => {}),
    new Promise<void>((r) => { timer = setTimeout(r, ms) }),
  ]).finally(() => clearTimeout(timer))
}

/** Kill a spawned process and (on Windows) its descendant tree so hooks/ssh release handles. */
export async function killProcessTree(
  p: KillableProcess,
  opts: { win?: boolean; runTaskkill?: (cmd: string[]) => Promise<void> } = {},
): Promise<void> {
  const win = opts.win ?? IS_WIN
  if (win && p.pid > 0) {
    const sysRoot = envGet(process.env, 'SYSTEMROOT', 'win32')
    const taskkill = sysRoot ? win32.join(sysRoot, 'System32', 'taskkill.exe') : 'taskkill.exe'
    const cmd = [taskkill, '/T', '/F', '/PID', String(p.pid)]
    try {
      if (opts.runTaskkill) {
        await opts.runTaskkill(cmd)
      } else {
        const tk = Bun.spawn(cmd, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
        await waitBounded(tk.exited, 3000)
      }
    } catch {}
  }
  try { p.kill() } catch {}
  if (win && p.exited) await waitBounded(p.exited, 500)
}
