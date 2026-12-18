import { describe, expect, test } from 'bun:test'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'

/** Product code must not depend on one machine or one owner. */
const ROOT = join(import.meta.dir, '..')
const SCAN = [
  'src', 'ui', 'app/Sources', 'app/build.sh',
  'app-win/crates', 'app-win/src-tauri/src', 'app-win/scripts',
  'scripts', 'skills', 'install.sh', 'uninstall.sh', 'install.ps1', 'uninstall.ps1',
]
const SKIP_DIRS = new Set(['node_modules', 'dist', '.build', 'target'])
const FORBIDDEN: [RegExp, string][] = [
  [/\/Users\/[A-Za-z]/, 'absolute /Users path'],
  [/[A-Za-z]:\\Users\\[A-Za-z]/, 'absolute Windows Users path'],
  [/\/Volumes\//, 'absolute /Volumes path'],
  [/q-?pac/i, 'employer name'],
  // The product is AI Task Tracking; `Tracker` is only the Swift target's folder name (app/Sources/Tracker).
  [/(?<![-\w]|Sources\/)Tracker\b/, 'old product name (now AI Task Tracking)'],
]
/**
 * Exact strings exempt from FORBIDDEN: the app's earlier bundle id, which is a settings domain an old install keeps its
 * data folder in (ATT-77), so the installer, the app and `aitt uninstall` must read it by name.
 */
const ALLOWED = ['com.q-pac.ai-task-tracking']

async function files(p: string): Promise<string[]> {
  const st = await stat(p).catch(() => null)
  if (!st) return []
  if (st.isFile()) return [p]
  const out: string[] = []
  for (const e of await readdir(p, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue
    out.push(...(await files(join(p, e.name))))
  }
  return out
}

describe('portability', () => {
  test('no owner- or machine-specific strings in product code', async () => {
    const hits: string[] = []
    for (const target of SCAN) {
      for (const f of await files(join(ROOT, target))) {
        if (/\.(png|icns|ico|jpg)$/.test(f)) continue
        const lines = (await readFile(f, 'utf8')).split('\n')
        lines.forEach((raw, i) => {
          const line = ALLOWED.reduce((l, a) => l.split(a).join(''), raw)
          for (const [re, why] of FORBIDDEN) if (re.test(line)) hits.push(`${relative(ROOT, f)}:${i + 1} ${why}: ${raw.trim().slice(0, 100)}`)
        })
      }
    }
    expect(hits).toEqual([])
  })
})
