/** Rewriting a user's file never widens its permissions (configs and notes can hold secrets). */
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chmod, readFile, stat, writeFile } from 'node:fs/promises'
import { IS_WIN } from '../shared/platform'

/** The permission bits of `path` (of a symlink's target), or undefined when missing or on Windows. */
export const fileMode = (path: string): Promise<number | undefined> =>
  IS_WIN ? Promise.resolve(undefined) : stat(path).then((s) => s.mode & 0o777, () => undefined)

/** Copy `src` to a new file `bak` with `mode` on POSIX (skipped on Windows where NTFS uses ACLs). */
export async function backupFile(src: string, bak: string, mode: number): Promise<void> {
  await writeFile(bak, await readFile(src), { flag: 'wx', ...(IS_WIN ? {} : { mode }) })
  if (!IS_WIN) await chmod(bak, mode)
}

/** A new backup name next to `path`: `<path>.bak-aitt-<UTC stamp>`, with a random suffix if that is taken. */
export function backupName(path: string): string {
  const bak = `${path}.bak-aitt-${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`
  return existsSync(bak) ? `${bak}-${randomBytes(3).toString('hex')}` : bak
}
