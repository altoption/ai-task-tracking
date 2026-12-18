#!/usr/bin/env bun
/**
 * Compiles the engine (dist/aitt) with the UI and, when it has been built, the docs site embedded.
 *
 *   bun scripts/build-bin.ts               (bun run build:bin) embed site/dist/docs if present, and say which
 *   bun scripts/build-bin.ts --with-docs   (bun run build) build the docs first; if that fails, warn and build
 *                                          the engine without them, so an install never fails over the docs
 *
 * The engine serves /docs/ from the embedded copy; without one, /docs/ answers with how to build them.
 */
import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import pkg from '../package.json'

export interface BuildOpts {
  root: string
  withDocs: boolean
  target?: string
  outfile?: string
  platform?: NodeJS.Platform
  version?: string
  /** Runs a command in `root` with inherited output; resolves to its exit code. */
  run: (cmd: string[]) => Promise<number>
  log: (line: string) => void
  warn: (line: string) => void
}

export interface ParsedBuildArgs {
  withDocs: boolean
  target?: string
  outfile?: string
}

export function parseBuildArgs(argv: string[]): ParsedBuildArgs | string {
  const out: ParsedBuildArgs = { withDocs: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--with-docs') { out.withDocs = true; continue }
    if (a === '--target' || a === '--outfile') {
      const v = argv[++i]
      if (!v || v.startsWith('-')) return `missing value for ${a}`
      if (a === '--target') out.target = v
      else out.outfile = v
      continue
    }
    if (a.startsWith('--target=')) { const v = a.slice(9); if (!v) return 'missing value for --target'; out.target = v; continue }
    if (a.startsWith('--outfile=')) { const v = a.slice(10); if (!v) return 'missing value for --outfile'; out.outfile = v; continue }
    return `unknown option: ${a}`
  }
  return out
}

const stamp = (d: Date) => d.toLocaleString('sv-SE') // 2026-10-29 07:41:54, local time

export async function buildBin(o: BuildOpts): Promise<number> {
  const docs = join(o.root, 'site', 'dist', 'docs')
  if (o.withDocs) {
    const code = await o.run(['bun', 'run', 'docs:build'])
    if (code !== 0) {
      o.warn(`! docs not built: bun run docs:build exited with ${code}; building the engine without them`)
      await rm(docs, { recursive: true, force: true }) // never embed a partial or older site
    }
  }
  const built = await stat(join(docs, 'index.html')).catch(() => null)
  o.log(built
    ? `• embedding the docs from site/dist/docs (built ${stamp(built.mtime)})`
    : '• no docs embedded: site/dist/docs has no build (bun run docs:build); /docs/ will say so')
  const platform = o.platform ?? process.platform
  const forWindows = o.target ? o.target.includes('windows') : platform === 'win32'
  const outfile = o.outfile ?? (forWindows ? 'dist/aitt.exe' : 'dist/aitt')
  const winVersion = `${(o.version ?? pkg.version).split('-')[0]}.0`
  const hasIcon = forWindows && !!(await stat(join(o.root, 'app-win', 'src-tauri', 'icons', 'icon.ico')).catch(() => null))
  return o.run([
    'bun', 'build', '--compile', 'src/cli.ts',
    '--asset', 'ui/dist',
    ...(built ? ['--asset', 'site/dist/docs'] : []),
    ...(o.target ? ['--target', o.target] : []),
    ...(forWindows ? [
      '--windows-title', 'AI Task Tracking',
      '--windows-version', winVersion,
      '--windows-description', 'AI Task Tracking CLI and Engine',
      ...(hasIcon ? ['--windows-icon', 'app-win/src-tauri/icons/icon.ico'] : []),
    ] : []),
    '--outfile', outfile,
  ])
}

if (import.meta.main) {
  const parsed = parseBuildArgs(process.argv.slice(2))
  if (typeof parsed === 'string') { console.error(`build-bin: ${parsed}`); process.exit(2) }
  const root = join(import.meta.dir, '..')
  process.exit(await buildBin({
    root,
    ...parsed,
    run: (cmd) => Bun.spawn(cmd, { cwd: root, stdout: 'inherit', stderr: 'inherit' }).exited,
    log: (l) => console.log(l),
    warn: (l) => console.error(l),
  }))
}
