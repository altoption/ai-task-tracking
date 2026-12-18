import { cp, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IS_WIN } from '../../src/shared/platform'

export const fixture = join(import.meta.dir, '../fixtures/mini')

/** Fresh temp copy of tests/fixtures/mini (never mutate the fixture in place). */
export async function miniCopy(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'tracker-engine-'))
  await cp(fixture, root, { recursive: true })
  return root
}

/** Remove a temp directory, tolerating transient Windows locks on %TEMP% cleanup. */
export async function rmTemp(dir: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
      return
    } catch (e) {
      const code = (e as { code?: string }).code
      if (!IS_WIN || (code !== 'EBUSY' && code !== 'EPERM' && code !== 'ENOTEMPTY')) throw e
      if (attempt === 19) return
      await Bun.sleep(100)
    }
  }
}

export const issuePath = (root: string, project: string, id: string) => join(root, 'projects', project, 'issues', `${id}.md`)
