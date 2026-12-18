#!/usr/bin/env bun
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
await rm(join(root, 'ui', 'dist'), { recursive: true, force: true })
const proc = Bun.spawn(
  ['bun', 'build', 'ui/index.html', '--outdir', 'ui/dist', '--minify', '--define', 'process.env.NODE_ENV="production"'],
  { cwd: root, stdout: 'inherit', stderr: 'inherit' },
)
process.exit(await proc.exited)
