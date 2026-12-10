import { describe, expect, test } from 'bun:test'
import { appendFile, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Actor } from '../../src/model'
import { Store } from '../../src/engine/store'
import { readConfig } from '../../src/store/metaFiles'
import { callTool, ToolError, type ToolCtx } from '../../src/tools/handlers'
import { issuePath, miniCopy } from '../engine/helpers'

const agent: Actor = { actor: 'agent', workspace: 'web-app', branch: 'main', session: 's1' }
const ctx: ToolCtx = { actor: agent }
const youCtx: ToolCtx = { actor: { actor: 'you' } }

const title = (n: number) => 'T'.repeat(n)

type Out = Record<string, any>
async function setup(configExtra = '') {
  const root = await miniCopy()
  if (configExtra) await appendFile(join(root, 'config.yml'), configExtra)
  const s = await Store.open(root)
  const call = (name: string, args: unknown = {}, c: ToolCtx = ctx) => callTool(s, name, args, c) as Promise<Out>
  return { root, s, call }
}

/** Every file under the data folder with its contents: "nothing written" means this doesn't change. */
async function snapshot(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const f of (await readdir(root, { recursive: true, withFileTypes: true })).filter((d) => d.isFile())) {
    const p = join(f.parentPath, f.name)
    out[p] = await readFile(p, 'utf8')
  }
  return out
}

describe('titleMaxLength (agent writes)', () => {
  test('defaults to 70; a custom value is used; a missing or invalid one falls back', async () => {
    const { root, s } = await setup()
    expect(s.config.titleMaxLength).toBe(70)
    await appendFile(join(root, 'config.yml'), 'titleMaxLength: 40\n')
    expect((await readConfig(root)).titleMaxLength).toBe(40)
    for (const bad of ['0', '-3', '12.5', '"long"']) {
      const r = await miniCopy()
      await appendFile(join(r, 'config.yml'), `titleMaxLength: ${bad}\n`)
      expect((await readConfig(r)).titleMaxLength).toBe(70)
    }
  })

  test('save_issue create over the limit is refused with the guidance and writes nothing', async () => {
    const { root, s, call } = await setup()
    const before = await snapshot(root)
    const err = await call('save_issue', { title: title(71), labels: ['Bug'] }).catch((e) => e)
    expect(err).toBeInstanceOf(ToolError)
    expect(err.message).toContain('the limit is 70')
    expect(err.message).toContain('71 characters')
    expect(err.message).toContain('description')
    expect(s.get('Q-7')).toBeUndefined()
    expect(await snapshot(root)).toEqual(before)
  })

  test('save_issues with one long title refuses the whole batch and writes nothing', async () => {
    const { root, s, call } = await setup()
    const before = await snapshot(root)
    await expect(call('save_issues', { issues: [
      { title: 'Short one', labels: ['Task'] },
      { title: title(71), labels: ['Task'] },
    ] })).rejects.toThrow(/limit is 70.*description/)
    expect(s.get('Q-7')).toBeUndefined()
    expect(await snapshot(root)).toEqual(before)
  })

  test('a title at the limit, or under it, saves as before', async () => {
    const { s, call } = await setup()
    const at = await call('save_issue', { title: title(70), labels: ['Bug'] })
    expect(at.title).toBe(title(70))
    const out = await call('save_issues', { issues: [{ title: 'Login times out', labels: ['Task'] }] })
    expect(out.issues).toHaveLength(1)
    expect(s.get(at.id)?.title).toBe(title(70))
  })

  test('updating a title to over the limit is refused and leaves the issue unchanged', async () => {
    const { root, s, call } = await setup()
    const file = issuePath(root, 'acme-app', 'Q-1')
    const before = await readFile(file, 'utf8')
    const was = s.get('Q-1')!.title
    await expect(call('save_issue', { id: 'Q-1', title: title(71) })).rejects.toThrow(/limit is 70/)
    await expect(call('save_issues', { issues: [{ id: 'Q-1', title: title(80) }] })).rejects.toThrow(/limit is 70/)
    expect(s.get('Q-1')!.title).toBe(was)
    expect(await readFile(file, 'utf8')).toBe(before)
    const ok = await call('save_issue', { id: 'Q-1', title: 'Renamed' })
    expect(ok.title).toBe('Renamed')
  })

  test('a custom limit applies', async () => {
    const { call } = await setup('titleMaxLength: 10\n')
    await expect(call('save_issue', { title: title(11), labels: ['Bug'] })).rejects.toThrow(/limit is 10/)
    expect((await call('save_issue', { title: title(10), labels: ['Bug'] })).title).toBe(title(10))
  })

  test('existing long titles and the owner\'s edits are not checked', async () => {
    const { root, s, call } = await setup()
    // the owner (UI) may write any length
    const mine = await call('save_issue', { title: title(120), project: 'Acme App', labels: ['Bug'] }, youCtx)
    expect(mine.title).toBe(title(120))
    await call('save_issue', { id: mine.id, title: title(130) }, youCtx)
    expect(s.get(mine.id)!.title).toBe(title(130))
    // an agent updating other fields of a long-titled issue, or resending its title, is not refused
    expect((await call('save_issue', { id: mine.id, priority: 2 })).priority).toBe(2)
    expect((await call('save_issue', { id: mine.id, title: title(130) })).title).toBe(title(130))
    // a long title written by hand into the file is read without complaint
    const file = issuePath(root, 'acme-app', 'Q-2')
    const text = await readFile(file, 'utf8')
    await writeFile(file, text.replace(/^title: .*$/m, `title: ${title(100)}`))
    const s2 = await Store.open(root)
    expect(s2.get('Q-2')!.title).toBe(title(100))
  })
})
