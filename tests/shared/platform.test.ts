import { describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { envGet, hasWinScheme, isPathInside, killProcessTree, openUrl, pathEquals, userHome } from '../../src/shared/platform'
import { atomicCreate, renameAtomic } from '../../src/store/atomic'
import { docsAssetMap, uiAssetMap } from '../../src/server/uiAssets'
import { filesOfPatch } from '../../src/engine/prdiff'
import { redact } from '../../src/engine/git'

describe('platform helpers', () => {
  test('envGet: case-sensitive on POSIX, case-insensitive on Windows', () => {
    expect(envGet({ Path: 'C:\\bin', SystemRoot: 'C:\\Windows' }, 'PATH', 'win32')).toBe('C:\\bin')
    expect(envGet({ PATH: undefined, Path: 'C:\\bin' }, 'PATH', 'win32')).toBe('C:\\bin')
    expect(envGet({ SystemRoot: 'C:\\Windows' }, 'SYSTEMROOT', 'win32')).toBe('C:\\Windows')
    expect(envGet({ Path: '/bin' }, 'PATH', 'darwin')).toBeUndefined()
    expect(envGet({ PATH: '/usr/bin' }, 'PATH', 'linux')).toBe('/usr/bin')
  })

  test('userHome: uses USERPROFILE on Windows (ignoring MSYS HOME) and HOME on POSIX', () => {
    expect(userHome({ HOME: '/c/Users/dev', UserProfile: 'C:\\Users\\dev' }, 'win32')).toBe('C:\\Users\\dev')
    expect(userHome({ HOME: '/home/dev', USERPROFILE: 'C:\\Users\\dev' }, 'darwin')).toBe('/home/dev')
  })

  test('pathEquals: handles trailing slashes, separators and Windows drive/case insensitivity', () => {
    expect(pathEquals('/a/b/', '/a/b', 'darwin')).toBe(true)
    expect(pathEquals('/a/b', '/A/b', 'darwin')).toBe(false)
    expect(pathEquals('C:/Work/Repo/', 'c:\\work\\repo', 'win32')).toBe(true)
    expect(pathEquals('C:\\', 'c:/', 'win32')).toBe(true)
    expect(pathEquals('\\\\srv\\share\\dir\\', '\\\\SRV\\SHARE\\dir', 'win32')).toBe(true)
    expect(pathEquals('', '', 'win32')).toBe(true)
    expect(pathEquals('', 'C:\\a', 'win32')).toBe(false)
  })

  test('isPathInside: strict containment across POSIX and Windows edge cases', () => {
    expect(isPathInside('/a/b/c', '/a/b', 'darwin')).toBe(true)
    expect(isPathInside('/a/b', '/a/b', 'darwin')).toBe(false)
    expect(isPathInside('/a/bc', '/a/b', 'darwin')).toBe(false)
    expect(isPathInside('/a/b/..foo', '/a/b', 'darwin')).toBe(true)
    expect(isPathInside('/foo', '/', 'darwin')).toBe(true)
    expect(isPathInside('/', '/', 'darwin')).toBe(false)

    expect(isPathInside('c:/work/repo/file.txt', 'C:\\Work\\Repo', 'win32')).toBe(true)
    expect(isPathInside('C:\\Work\\Repo', 'C:\\Work\\Repo', 'win32')).toBe(false)
    expect(isPathInside('C:\\Work\\Repo2\\f', 'C:\\Work\\Repo', 'win32')).toBe(false)
    expect(isPathInside('C:\\file.txt', 'C:\\', 'win32')).toBe(true)
    expect(isPathInside('D:\\Work\\Repo\\file.txt', 'C:\\Work\\Repo', 'win32')).toBe(false)
    expect(isPathInside('', 'C:\\Work', 'win32')).toBe(false)
  })

  test('hasWinScheme checks HKCU\\Software\\Classes\\<scheme> then HKCR\\<scheme>', () => {
    const probed: string[] = []
    expect(hasWinScheme('aitt', (k) => { probed.push(k); return k === 'HKCR\\aitt' })).toBe(true)
    expect(probed).toEqual(['HKCU\\Software\\Classes\\aitt', 'HKCR\\aitt'])
    expect(hasWinScheme('aitt', (k) => k === 'HKCU\\Software\\Classes\\aitt')).toBe(true)
    expect(hasWinScheme('aitt', () => false)).toBe(false)
    expect(hasWinScheme('bad scheme!', () => true)).toBe(false)
  })

  test('openUrl refuses unsafe schemes and control characters', async () => {
    expect(await openUrl('file:///etc/passwd')).toBe(1)
    expect(await openUrl('javascript:alert(1)')).toBe(1)
    expect(await openUrl('C:\\Windows\\System32\\calc.exe')).toBe(1)
    expect(await openUrl('http://127.0.0.1:7477/\r\n')).toBe(1)
  })

  test('killProcessTree runs taskkill /T /F /PID before kill on Windows and only kill on POSIX', async () => {
    const steps: string[] = []
    await killProcessTree(
      { pid: 4321, kill: () => steps.push('kill'), exited: Promise.resolve(0) },
      { win: true, runTaskkill: async (cmd) => { steps.push(`taskkill:${cmd.slice(1).join(' ')}`) } },
    )
    expect(steps).toEqual(['taskkill:/T /F /PID 4321', 'kill'])

    const posixSteps: string[] = []
    await killProcessTree(
      { pid: 4321, kill: () => posixSteps.push('kill') },
      { win: false, runTaskkill: async () => { posixSteps.push('taskkill') } },
    )
    expect(posixSteps).toEqual(['kill'])

    const fallbackSteps: string[] = []
    await killProcessTree(
      { pid: 99, kill: () => fallbackSteps.push('kill') },
      { win: true, runTaskkill: async () => { throw new Error('boom') } },
    )
    expect(fallbackSteps).toEqual(['kill'])
  })
})

describe('cross-platform backend helpers', () => {
  test('renameAtomic retries transient Windows lock errors with bounded backoff', async () => {
    const delays: number[] = []
    let calls = 0
    const err = (code: string) => Object.assign(new Error(code), { code })
    await renameAtomic('a', 'b', {
      win: true,
      sleepFn: async (ms) => { delays.push(ms) },
      renameFn: async () => { if (++calls <= 3) throw err(calls === 1 ? 'EPERM' : calls === 2 ? 'EBUSY' : 'EACCES') },
    })
    expect(calls).toBe(4)
    expect(delays).toEqual([10, 20, 40])

    const allDelays: number[] = []
    await expect(renameAtomic('a', 'b', {
      win: true,
      sleepFn: async (ms) => { allDelays.push(ms) },
      renameFn: async () => { throw err('EBUSY') },
    })).rejects.toThrow('EBUSY')
    expect(allDelays).toEqual([10, 20, 40, 80, 160])

    // Non-lock errors and POSIX do not retry.
    const posixDelays: number[] = []
    await expect(renameAtomic('a', 'b', {
      win: false,
      sleepFn: async (ms) => { posixDelays.push(ms) },
      renameFn: async () => { throw err('EPERM') },
    })).rejects.toThrow('EPERM')
    expect(posixDelays).toEqual([])

    const enoentDelays: number[] = []
    await expect(renameAtomic('a', 'b', {
      win: true,
      sleepFn: async (ms) => { enoentDelays.push(ms) },
      renameFn: async () => { throw err('ENOENT') },
    })).rejects.toThrow('ENOENT')
    expect(enoentDelays).toEqual([])
  })

  test('atomicCreate falls back to exclusive open("wx") on EPERM/ENOSYS/EXDEV without overwriting existing files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aitt-ac-'))
    try {
      const f = join(dir, 'one.txt')
      const failLink = (code: string) => async () => { throw Object.assign(new Error(code), { code }) }
      await atomicCreate(f, 'first', failLink('ENOSYS'))
      expect(await readFile(f, 'utf8')).toBe('first')
      await expect(atomicCreate(f, 'second', failLink('EPERM'))).rejects.toMatchObject({ code: 'EEXIST' })
      expect(await readFile(f, 'utf8')).toBe('first')
      await expect(atomicCreate(join(dir, 'two.txt'), 'x', failLink('EEXIST'))).rejects.toMatchObject({ code: 'EEXIST' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  test('uiAssetMap and docsAssetMap normalize Windows backslash embedded names', () => {
    const files = [
      new File(['html'], '.\\ui\\dist\\index.html'),
      new File(['js'], 'ui\\dist\\assets\\app.js'),
      new File(['docs'], 'site\\dist\\docs\\index.html'),
      new File(['guide'], 'site\\dist\\docs\\start\\install\\index.html'),
    ]
    expect([...uiAssetMap(files).keys()].sort()).toEqual(['assets/app.js', 'index.html'])
    expect([...docsAssetMap(files).keys()].sort()).toEqual(['index.html', 'start/install/index.html'])
  })

  test('filesOfPatch and redact handle CRLF output cleanly', () => {
    const patch = 'diff --git a/src/a.ts b/src/a.ts\r\n--- a/src/a.ts\r\n+++ b/src/a.ts\r\n@@ -1,2 +1,2 @@\r\n-old\r\n+new\r\n'
    expect(filesOfPatch(patch)).toEqual([expect.objectContaining({ path: 'src/a.ts', added: 1, removed: 1, binary: false })])
    expect(redact('\r\n  fatal: https://user:secret@github.com/a/b.git failed\r\nsecond line\r\n')).toBe('fatal: https://***@github.com/a/b.git failed')
  })
})
