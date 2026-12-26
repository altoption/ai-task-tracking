import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { USAGE } from '../../src/cli/usage'

test('public CLI reference covers every advertised command and keeps proposals out of examples', async () => {
  const page = await Bun.file(join(import.meta.dir, '../../pages/cli/index.html')).text()
  const commands = [...USAGE.matchAll(/^  (\S+)/gm)].map(m => m[1]).sort()
  const headings = [...page.matchAll(/<h2>aitt (\S+?)<\/h2>/g)].map(m => m[1]).sort()
  expect(headings).toEqual(commands)
  for (const example of page.matchAll(/<pre><code>aitt ([^ <]+)/g)) {
    expect(commands).toContain(example[1])
  }
  expect(page.split('<section id="roadmap">')[1]).not.toContain('<pre>')
})
