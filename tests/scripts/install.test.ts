import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { chmod, copyFile, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { macDescribe, macTest, posixDescribe } from '../macos'

/**
 * install.sh's checks and plan, run as --dry-run (and the paths that stop before changing anything) with a temp
 * HOME, a scratch AITT_APP_DIR and a stub `curl` first on PATH (no `gh` anywhere on it: the installer doesn't need one). Each run is under setsid (no controlling terminal),
 * so the installer can never prompt. The full install/upgrade runs (which build the app) are done by hand with the
 * same kind of sandbox; see the B1-B3 report.
 */
setDefaultTimeout(60_000) // whole installs, on a loaded machine
const ROOT = join(import.meta.dir, '../..')
const INSTALL = join(ROOT, 'install.sh')
const temps: string[] = []
afterAll(async () => { await Promise.all(temps.map((d) => rm(d, { recursive: true, force: true }))) })
const exists = (p: string) => lstat(p).then(() => true, () => false)

/**
 * A stub curl for github.com. STUB_RELEASE="<tag> <zip name>" is the release the API returns (none: 404),
 * STUB_ASSETS holds the release downloads, STUB_OFFLINE=1 fails every request like a lost connection.
 */
const CURL = `#!/bin/bash
echo "curl $*" >> "$STUB_LOG"
out="" url="" prev=""
for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; case "$a" in https://*) url="$a" ;; esac; prev="$a"; done
emit() { if [ -n "$out" ]; then cat > "$out"; else cat; fi; }
[ -n "$STUB_OFFLINE" ] && exit 6
case "$url" in
  https://raw.githubusercontent.com/altoption/ai-task-tracking/*/scripts/lib.sh) emit < "$STUB_LIB" ;;
  https://api.github.com/repos/altoption/ai-task-tracking/releases/*)
    [ -n "$STUB_RELEASE" ] || exit 22
    printf '{\n  "tag_name": "%s",\n  "assets": [ { "name": "%s" } ]\n}\n' "\${STUB_RELEASE%% *}" "\${STUB_RELEASE#* }" | emit ;;
  https://github.com/altoption/ai-task-tracking/releases/download/*)
    f="$STUB_ASSETS/\${url##*/}"; [ -f "$f" ] || exit 22; emit < "$f" ;;
  *) echo "curl stub: unexpected $*" >&2; exit 1 ;;
esac
`

async function sandbox() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aitt-install-')))
  temps.push(base)
  const home = join(base, 'home'), stubs = join(base, 'stubs'), apps = join(base, 'apps')
  await mkdir(home); await mkdir(stubs)
  await writeFile(join(stubs, 'curl'), CURL)
  await chmod(join(stubs, 'curl'), 0o755)
  const log = join(base, 'stub.log')
  await writeFile(log, '')
  const bunDir = join(process.execPath, '..')
  const env: Record<string, string> = {
    HOME: home, AITT_APP_DIR: apps, PATH: `${stubs}:${bunDir}:/usr/bin:/bin:/usr/sbin:/sbin`, STUB_LOG: log,
    STUB_LIB: join(ROOT, 'scripts/lib.sh'), LANG: 'en_US.UTF-8',
  }
  const setsid = ['/usr/bin/perl', '-MPOSIX', '-e', 'POSIX::setsid(); exec @ARGV']
  const go = async (cmd: string[], extra: Record<string, string> = {}, stdin?: string) => {
    const p = Bun.spawn([...setsid, ...cmd], { env: { ...env, ...extra }, cwd: base, stdin: stdin ? new Blob([stdin]) : 'ignore', stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    return { code, out: out + err }
  }
  /** From the clone: bash install.sh … */
  const clone = (args: string[], extra: Record<string, string> = {}) => go(['bash', INSTALL, ...args], extra)
  /** As the one-liner runs it: the script on stdin, in a folder that isn't a clone. */
  const piped = async (args: string[], extra: Record<string, string> = {}) => go(['bash', '-s', '--', ...args], extra, await readFile(INSTALL, 'utf8'))
  const calls = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean)
  return { base, home, apps, clone, piped, calls }
}

const untouched = async (sb: Awaited<ReturnType<typeof sandbox>>) => {
  expect(await exists(sb.apps)).toBe(false)
  expect(await readdir(sb.home)).toEqual([])
}

posixDescribe('install.sh --dry-run', () => {
  test('from a clone with no release: builds this checkout; changes nothing', async () => {
    const sb = await sandbox()
    const r = await sb.clone(['--dry-run'])
    expect(r.code).toBe(0)
    expect(r.out).toMatch(/Release\s+no release\s+build from source/)
    expect(r.out).toMatch(/Source\s+this checkout\s+/)
    expect(r.out).toMatch(/AI Task Tracking\s+not installed\s+install to /)
    expect(r.out).toContain('scratch folder: not registered with macOS')
    expect(r.out).toContain('Dry run: nothing was changed.')
    await untouched(sb)
  })

  test('piped into bash: downloads lib.sh, plans a clone into ~/.aitt/src; its temp folder is removed', async () => {
    const sb = await sandbox()
    const tmp = join(sb.base, 'tmp')
    await mkdir(tmp)
    const r = await sb.piped(['--dry-run'], { TMPDIR: `${tmp}/` }) // macOS's TMPDIR ends with /
    expect(await readdir(tmp)).toEqual([])
    expect(r.code).toBe(0)
    expect(r.out).toMatch(/Source\s+—\s+clone altoption\/ai-task-tracking to ~\/.aitt\/src/)
    expect((await sb.calls()).some((c) => c.includes('https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/scripts/lib.sh'))).toBe(true)
    expect(r.out).not.toContain('GitHub CLI')
    await untouched(sb)
  })

  test('a release with the macOS zip is preferred; --from-source skips it; --version asks for that tag', async () => {
    const sb = await sandbox()
    const rel = { STUB_RELEASE: 'v0.1.0 AI-Task-Tracking-0.1.0-macos.zip' }
    const r = await sb.clone(['--dry-run'], rel)
    expect(r.out).toMatch(/Release\s+v0.1.0 \(AI-Task-Tracking-0.1.0-macos.zip\)\s+download, verify/)
    const src = await sb.clone(['--dry-run', '--from-source'], rel)
    expect(src.out).toMatch(/Release\s+--from-source\s+build from source/)
    await sb.clone(['--dry-run', '--version', '0.2.0'], rel)
    expect((await sb.calls()).some((c) => c.includes('https://api.github.com/repos/altoption/ai-task-tracking/releases/tags/v0.2.0'))).toBe(true)
    expect((await sb.calls()).filter((c) => c.includes('/releases/latest'))).toHaveLength(1) // --from-source doesn't look
    await untouched(sb)
  })

  test('a release without the macOS zip means a source build', async () => {
    const sb = await sandbox()
    const r = await sb.clone(['--dry-run'], { STUB_RELEASE: 'v0.1.0 ' })
    expect(r.out).toMatch(/Release\s+no release\s+build from source/)
  })

  macTest('an upgrade is shown as one', async () => {
    const sb = await sandbox()
    await mkdir(join(sb.apps, 'AI Task Tracking.app/Contents'), { recursive: true })
    await writeFile(join(sb.apps, 'AI Task Tracking.app/Contents/Info.plist'),
      '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>0.0.9</string></dict></plist>')
    const r = await sb.clone(['--dry-run'])
    expect(r.out).toMatch(/AI Task Tracking\s+0.0.9 installed\s+upgrade: quit, replace/)
  })
})

posixDescribe('install.sh when piped', () => {
  test('--help works without a file to read the comments from', async () => {
    const sb = await sandbox()
    const r = await sb.piped(['--help'])
    expect(r.code).toBe(0)
    expect(r.out).toContain('--from-source')
    expect(r.out).toContain('bash -s -- [options]')
  })
  test('--version fetches lib.sh at that ref', async () => {
    const sb = await sandbox()
    expect((await sb.piped(['--dry-run', '--version', '0.2.0'])).code).toBe(0)
    expect((await sb.calls()).some((c) => c.includes('https://raw.githubusercontent.com/altoption/ai-task-tracking/v0.2.0/scripts/lib.sh'))).toBe(true)
  })
})

posixDescribe('install.sh stops before changing anything', () => {
  macTest('without --yes and without a terminal it refuses (exit 1)', async () => {
    const sb = await sandbox()
    const r = await sb.clone([])
    expect(r.code).toBe(1)
    expect(r.out).toContain('run it again with --yes')
    await untouched(sb)
  })

  test('piped, without a connection to GitHub: a clear error (exit 1)', async () => {
    const sb = await sandbox()
    const r = await sb.piped(['--yes'], { STUB_OFFLINE: '1' })
    expect(r.code).toBe(1)
    expect(r.out).toContain('✗ Could not download scripts/lib.sh from github.com/altoption/ai-task-tracking; check your connection')
    await untouched(sb)
  })

  test('from a clone, offline: no release found, so it plans to build this checkout', async () => {
    const sb = await sandbox()
    const r = await sb.clone(['--dry-run'], { STUB_OFFLINE: '1' })
    expect(r.code).toBe(0)
    expect(r.out).toMatch(/Release\s+no release\s+build from source/)
  })

  test('unknown options and a --version without a tag exit 2', async () => {
    const sb = await sandbox()
    expect((await sb.clone(['--bogus'])).code).toBe(2)
    expect((await sb.clone(['--version'])).code).toBe(2)
  })
})

/**
 * Whole installs through the release path, with nothing built: the "release" is a zip of a small ad hoc signed
 * bundle (a signed copy of /bin/sleep as the app, a wrapper around this checkout's CLI as aitt). curl, spctl,
 * osascript, defaults, claude, lsregister and bun are stubs; "running apps" are stand-in processes at temp paths.
 */
const CLI = join(ROOT, 'src/cli.ts')
const E2E_STUBS: Record<string, string> = {
  curl: CURL,
  spctl: '#!/bin/bash\necho "spctl $*" >> "$STUB_LOG"\nexit "${SPCTL_EXIT:-0}"\n',
  osascript: `#!/bin/bash
if [ "$1" = "-l" ]; then
  echo "osascript-jxa $5 $6" >> "$STUB_LOG"
  case "$(ps -o comm= -p "$5")" in "$6/Contents/MacOS/"*) kill "$5" ;; esac
  if [ -n "$OSA_SIGNAL" ]; then kill -"$OSA_SIGNAL" "$PPID"; sleep 0.2; fi
  exit 0
fi
echo "osascript $*" >> "$STUB_LOG"
`,
  defaults: `#!/bin/bash
echo "defaults $*" >> "$STUB_LOG"
case "$1" in read) exit 1 ;; export) exit 0 ;; esac
`,
  claude: '#!/bin/bash\necho "claude $*" >> "$STUB_LOG"\n[ "$1 $2" = "mcp get" ] && exit 1\nexit 0\n',
  lsregister: '#!/bin/bash\necho "lsregister $*" >> "$STUB_LOG"\n',
  gemini: '#!/bin/bash\necho "gemini $*" >> "$STUB_LOG"\n', // a detected agent tool
  // STRAND_TO=<path>: the first --version (after this install's first look, before its lock) moves the app there, like
  // another install killed between its renames. STRAND_READONLY=1 also makes the app impossible to move back.
  bun: `#!/bin/bash
if [ "$1" = "--version" ]; then
  if [ -n "$STRAND_TO" ] && [ ! -e "$STUB_LOG.stranded" ]; then
    touch "$STUB_LOG.stranded"
    /bin/mv "$AITT_APP_DIR/AI Task Tracking.app" "$STRAND_TO"
    [ -z "$STRAND_READONLY" ] || chmod a-w "$(dirname "$STRAND_TO")"
  fi
  echo 1.4.4; exit 0
fi
echo "bun $*" >> "$STUB_LOG"
exit 1
`,
  open: '#!/bin/bash\necho "open $*" >> "$STUB_LOG"\n', // never the real one
  // Removing a stage folder, on request: RM_FAIL=1 refuses, RM_SIGNAL=<name> signals the installer first. The lock always goes.
  rm: `#!/bin/bash
case "$*" in
  *.aitt-install.lock*) ;;
  *.aitt-install.*)
    if [ -n "$RM_FAIL" ]; then echo "rm: refused" >&2; exit 1; fi
    # Only cleanup's removal of the whole stage folder, not the swap's removal of the old app.
    case "$*" in *previous.app) ;; *) if [ -n "$RM_SIGNAL" ]; then kill -"$RM_SIGNAL" "$PPID"; sleep 0.2; fi ;; esac ;;
esac
exec /bin/rm "$@"
`,
  // CAT_SWAP_FILE=<file> CAT_SWAP_TO=<text>: the first read of that file sees it as it was, then it changes, like
  // another installer taking a stale lock over just after we looked.
  cat: `#!/bin/bash
if [ -n "$CAT_SWAP_FILE" ] && [ "$1" = "$CAT_SWAP_FILE" ] && [ ! -e "$CAT_SWAP_FILE.swapped" ]; then
  /bin/cat "$1"; printf '%s\\n' "$CAT_SWAP_TO" > "$1"; touch "$CAT_SWAP_FILE.swapped"; exit 0
fi
exec /bin/cat "$@"
`,
  // The swap's renames, on request. MV_FAIL=aside|new refuses one; MV_SIGNAL=<name> signals the installer between the
  // two (old app aside, new one not in yet), with MV_READONLY=1 also making the restore impossible. Else the real mv.
  mv: `#!/bin/bash
last="\${@: -1}"
if [ "$MV_FAIL" = aside ] && [[ "$last" = */previous.app ]]; then echo "mv: refused" >&2; exit 1; fi
if [ -n "$MV_PAUSE" ] && [ "$last" = "$MV_APP" ] && [[ "$1" != */previous.app ]]; then touch "$MV_PAUSE"; sleep 3; fi
if [ -n "$MV_LOCK_SEEN" ] && [ -d "$(dirname "$MV_APP")/.aitt-install.lock" ]; then touch "$MV_LOCK_SEEN"; fi
if [ "$last" = "$MV_APP" ] && [[ "$1" != */previous.app ]]; then
  if [ "$MV_FAIL" = new ]; then echo "mv: refused" >&2; exit 1; fi
  if [ -n "$MV_SIGNAL" ]; then
    [ -z "$MV_READONLY" ] || chmod a-w "$(dirname "$MV_APP")"
    kill -"$MV_SIGNAL" "$PPID"; sleep 0.2; exit 1
  fi
fi
exec /bin/mv "$@"
`,
}
const procs: { kill(): void; pid: number }[] = []
afterAll(() => { for (const p of procs) p.kill() })

async function bundle(dir: string, version: string, aitt?: string) {
  const app = join(dir, 'AI Task Tracking.app')
  await mkdir(join(app, 'Contents', 'MacOS'), { recursive: true })
  await mkdir(join(app, 'Contents', 'Resources'), { recursive: true })
  await writeFile(join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.example.aitt-test</string>
  <key>CFBundleExecutable</key><string>AITaskTracking</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${version}</string>
</dict></plist>
`)
  await copyFile('/bin/sleep', join(app, 'Contents', 'MacOS', 'AITaskTracking'))
  await writeFile(join(app, 'Contents', 'Resources', 'aitt'), aitt ?? `#!/bin/bash\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(CLI)} "$@"\n`)
  await chmod(join(app, 'Contents', 'Resources', 'aitt'), 0o755)
  expect(Bun.spawnSync(['codesign', '--force', '--sign', '-', app]).exitCode).toBe(0)
  return app
}

async function running(app: string) {
  const exe = join(app, 'Contents', 'MacOS', 'AITaskTracking')
  const p = Bun.spawn([exe, '300'], { stdout: 'ignore', stderr: 'ignore' })
  procs.push(p)
  for (let i = 0; i < 40 && !Bun.spawnSync(['ps', '-o', 'comm=', '-p', String(p.pid)]).stdout.toString().startsWith(app); i++) await Bun.sleep(25)
  expect(() => process.kill(p.pid, 0)).not.toThrow()
  return p
}

async function e2e(opts: { appsInHome?: boolean; aitt?: string } = {}) {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'aitt-install-e2e-')))
  temps.push(base)
  const home = join(base, 'home'), stubs = join(base, 'stubs'), assets = join(base, 'assets'), tmp = join(base, 'tmp')
  for (const d of [home, stubs, assets, tmp]) await mkdir(d)
  for (const [n, t] of Object.entries(E2E_STUBS)) { await writeFile(join(stubs, n), t); await chmod(join(stubs, n), 0o755) }
  const built = await bundle(join(base, 'build'), '0.1.0', opts.aitt)
  const zip = join(assets, 'AI-Task-Tracking-0.1.0-macos.zip')
  expect(Bun.spawnSync(['ditto', '-c', '-k', '--keepParent', built, zip]).exitCode).toBe(0)
  Bun.spawnSync(['bash', '-c', 'cd "$1" && shasum -a 256 AI-Task-Tracking-0.1.0-macos.zip > AI-Task-Tracking-0.1.0-macos.zip.sha256', '_', assets])
  const apps = opts.appsInHome ? join(home, 'Applications') : join(base, 'apps')
  await mkdir(apps, { recursive: true })
  const log = join(base, 'stub.log')
  await writeFile(log, '')
  const env: Record<string, string> = {
    HOME: home, AITT_APP_DIR: apps, PATH: `${stubs}:/usr/bin:/bin:/usr/sbin:/sbin`, STUB_LOG: log, STUB_ASSETS: assets,
    STUB_RELEASE: 'v0.1.0 AI-Task-Tracking-0.1.0-macos.zip', STUB_LIB: join(ROOT, 'scripts/lib.sh'),
    AITT_LSREGISTER: join(stubs, 'lsregister'), TMPDIR: tmp, LANG: 'en_US.UTF-8',
  }
  const install = async (args: string[], extra: Record<string, string> = {}, o: { script?: string; timeout?: number } = {}) => {
    const p = Bun.spawn(['/usr/bin/perl', '-MPOSIX', '-e', 'POSIX::setsid(); exec @ARGV', 'bash', o.script ?? INSTALL, ...args],
      { env: { ...env, ...extra }, cwd: base, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: o.timeout ?? 50_000 })
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    return { code, out: out + err }
  }
  const calls = async () => (await readFile(log, 'utf8')).split('\n').filter(Boolean)
  const version = async () => /<string>([\d.]+)<\/string>\s*<\/dict>/.exec(await readFile(join(apps, 'AI Task Tracking.app/Contents/Info.plist'), 'utf8'))?.[1]
  const leftovers = async () => [...(await readdir(apps)).filter((f) => f.startsWith('.aitt-install')), ...(await readdir(tmp))]
  return { base, home, apps, app: join(apps, 'AI Task Tracking.app'), zip, env, install, calls, version, leftovers }
}

posixDescribe('install.sh release path (end to end, nothing built)', () => {
  macTest('upgrade: quits only the copy in AITT_APP_DIR, swaps the new app in, runs setup; scratch writes no settings', async () => {
    const t = await e2e()
    await bundle(t.apps, '0.0.9')
    const old = await running(t.app)
    const elsewhere = await running(await bundle(join(t.base, 'live'), '0.0.9'))
    const r = await t.install(['--yes', '--no-launch'], { AITT_HOME: 'data/tracker' })
    expect(r.code).toBe(0)
    expect(r.out).toContain('✓ signature and notarization verified')
    expect(await old.exited).toBe(143)
    expect(() => process.kill(elsewhere.pid, 0)).not.toThrow()
    expect((await t.calls()).filter((c) => c.startsWith('osascript-jxa'))).toEqual([`osascript-jxa ${old.pid} ${t.app}`])
    expect(await t.version()).toBe('0.1.0')
    expect(await t.leftovers()).toEqual([])
    // post_install: setup ran on the absolute data folder; a scratch folder gets no app settings or registration.
    expect(await exists(join(t.base, 'data/tracker/config.yml'))).toBe(true)
    expect(r.out).toContain(`data: ${join(t.base, 'data/tracker')}`)
    expect((await t.calls()).some((c) => c.startsWith('defaults write'))).toBe(false)
    expect((await t.calls()).some((c) => c.startsWith('lsregister'))).toBe(false)
    // …nor any agent tool: no Claude Code entry, no aitt link, no other tools.
    expect((await t.calls()).some((c) => c.startsWith('claude mcp add'))).toBe(false)
    expect(await exists(join(t.home, '.gemini/settings.json'))).toBe(false)
    expect(await exists(join(t.home, '.local/bin/aitt'))).toBe(false)
    expect(await exists(join(t.home, '.claude/skills/ai-task-tracking'))).toBe(false)
  })

  macTest('scratch with --connect: the named tools are connected', async () => {
    const t = await e2e()
    expect((await t.install(['--yes', '--no-launch', '--connect', 'gemini'])).code).toBe(0)
    expect(await readFile(join(t.home, '.gemini/settings.json'), 'utf8')).toContain('ai-task-tracking')
  })

  macTest('post_install in ~/Applications: stores an absolute trackerHome, asks for launch at login, registers the app', async () => {
    const t = await e2e({ appsInHome: true })
    const r = await t.install(['--yes', '--no-launch'], { AITT_HOME: 'rel/data/' })
    expect(r.code).toBe(0)
    const c = await t.calls()
    expect(c).toContain(`defaults write io.github.altoption.ai-task-tracking trackerHome -string ${join(t.base, 'rel/data')}`)
    expect(c).toContain('defaults write io.github.altoption.ai-task-tracking enableLoginItemOnLaunch -bool true')
    expect(c).toContain(`lsregister -f ${t.app}`)
    expect(c.some((l) => l.startsWith('claude mcp add -s user ai-task-tracking'))).toBe(true)
    expect(await readFile(join(t.home, '.gemini/settings.json'), 'utf8')).toContain('ai-task-tracking')
  })

  macTest('a release that fails verification falls back to source; when that build fails the old app stays', async () => {
    const t = await e2e()
    await bundle(t.apps, '0.0.9')
    const r = await t.install(['--yes', '--no-launch'], { SPCTL_EXIT: '3' })
    expect(r.out).toContain('Gatekeeper (spctl) rejects')
    expect(r.out).toContain('building from source instead')
    expect(r.code).not.toBe(0)
    expect(await t.calls()).toContain('bun install --frozen-lockfile') // the source build started (stub bun fails it)
    expect(await t.version()).toBe('0.0.9')
    expect(await t.leftovers()).toEqual([])
  })

  macTest('a zip that does not match its .sha256 is not installed', async () => {
    const t = await e2e()
    await writeFile(`${t.zip}.sha256`, `${'0'.repeat(64)}  AI-Task-Tracking-0.1.0-macos.zip\n`)
    const r = await t.install(['--yes', '--no-launch'])
    expect(r.out).toContain("doesn't match its .sha256")
    expect(r.out).toContain('building from source instead')
    expect(await exists(t.app)).toBe(false)
    expect(await t.leftovers()).toEqual([])
  })

  macTest.each([['TERM', 143], ['INT', 130], ['HUP', 143]])('%s between the renames: the old app goes back and is reopened', async (sig, code) => {
    const t = await e2e()
    await bundle(t.apps, '0.0.9')
    await running(t.app)
    const r = await t.install(['--yes'], { MV_SIGNAL: String(sig), MV_APP: t.app })
    expect(r.code).toBe(code as number)
    expect(await t.version()).toBe('0.0.9')
    expect(await t.calls()).toContain(`open ${t.app}`)
    expect(await t.leftovers()).toEqual([])
  })

  macTest('interrupted and the old app cannot be put back: it is kept and the output says where', async () => {
    const t = await e2e()
    await bundle(t.apps, '0.0.9')
    const r = await t.install(['--yes', '--no-launch'], { MV_SIGNAL: 'TERM', MV_READONLY: '1', MV_APP: t.app })
    await chmod(t.apps, 0o755)
    const stage = (await readdir(t.apps)).find((f) => f.startsWith('.aitt-install.') && f !== '.aitt-install.lock')
    expect(stage).toBeDefined()
    const kept = join(t.apps, stage!, 'previous.app')
    expect(await exists(join(kept, 'Contents/Info.plist'))).toBe(true)
    expect(r.out).toContain(kept)
    expect(await exists(t.app)).toBe(false)
  })

  macTest.each(['aside', 'new'])('the %s rename fails after quitting: the old app stays and is reopened', async (fail) => {
    const t = await e2e()
    await bundle(t.apps, '0.0.9')
    const old = await running(t.app)
    const r = await t.install(['--yes'], { MV_FAIL: fail, MV_APP: t.app })
    expect(r.code).toBe(1)
    expect(await old.exited).toBe(143)
    expect(await t.version()).toBe('0.0.9')
    expect(await t.calls()).toContain(`open ${t.app}`)
  })

  macTest('a failed rename with --no-launch does not reopen the app', async () => {
    const t = await e2e()
    await bundle(t.apps, '0.0.9')
    await running(t.app)
    expect((await t.install(['--yes', '--no-launch'], { MV_FAIL: 'new', MV_APP: t.app })).code).toBe(1)
    expect((await t.calls()).some((c) => c.startsWith('open'))).toBe(false)
  })

  macDescribe('the install lock', () => {
    const locked = async (pid: string) => {
      const t = await e2e()
      await bundle(t.apps, '0.0.9')
      const lock = join(t.apps, '.aitt-install.lock')
      await mkdir(lock)
      await writeFile(join(lock, 'pid'), pid)
      return { t, lock }
    }
    test('a live one refuses, before anything is downloaded or replaced, and is left in place', async () => {
      const { t, lock } = await locked(`${process.pid}\n`)
      const r = await t.install(['--yes', '--no-launch'])
      expect(r.code).toBe(1)
      expect(r.out).toContain(`another install is running (pid ${process.pid},`)
      expect(await t.version()).toBe('0.0.9')
      expect((await t.calls()).some((c) => c.includes('/releases/download/'))).toBe(false)
      expect(await exists(lock)).toBe(true)
    })
    test('one whose process is gone is taken over, and released at the end', async () => {
      const gone = Bun.spawn(['/usr/bin/true'])
      await gone.exited
      const { t, lock } = await locked(`${gone.pid}\n`)
      expect((await t.install(['--yes', '--no-launch'])).code).toBe(0)
      expect(await t.version()).toBe('0.1.0')
      expect(await exists(lock)).toBe(false)
    })
    test('one with no process id is taken over after a moment', async () => {
      const { t, lock } = await locked('')
      expect((await t.install(['--yes', '--no-launch'])).code).toBe(0)
      expect(await exists(lock)).toBe(false)
    })
    test('a run that holds it and is interrupted releases it', async () => {
      const t = await e2e()
      await bundle(t.apps, '0.0.9')
      await t.install(['--yes', '--no-launch'], { MV_SIGNAL: 'TERM', MV_APP: t.app, MV_LOCK_SEEN: join(t.base, 'seen') })
      expect(await exists(join(t.base, 'seen'))).toBe(true) // it was held while the swap ran
      expect(await exists(join(t.apps, '.aitt-install.lock'))).toBe(false)
    })
  })

  macTest('a release that does not run falls back to source; when that build fails the old app is neither quit nor replaced', async () => {
    const t = await e2e({ aitt: '#!/bin/bash\nexit 1\n' })
    await bundle(t.apps, '0.0.9')
    const old = await running(t.app)
    const r = await t.install(['--yes'])
    expect(r.code).not.toBe(0)
    expect(r.out).toContain("doesn't run")
    expect(r.out).toContain('building from source instead')
    expect(await t.calls()).toContain('bun install --frozen-lockfile')
    expect(() => process.kill(old.pid, 0)).not.toThrow()
    expect((await t.calls()).some((c) => c.startsWith('osascript-jxa'))).toBe(false)
    expect(await t.version()).toBe('0.0.9')
    expect(await t.leftovers()).toEqual([])
  })

  macDescribe('opening the app at the end', () => {
    const opens = async (t: Awaited<ReturnType<typeof e2e>>) => (await t.calls()).filter((c) => c.startsWith('open'))
    test('a first install opens it', async () => {
      const t = await e2e()
      expect((await t.install(['--yes'])).code).toBe(0)
      expect(await opens(t)).toEqual([`open ${t.app}`])
    })
    test('an upgrade of a running app reopens it', async () => {
      const t = await e2e()
      await bundle(t.apps, '0.0.9')
      await running(t.app)
      expect((await t.install(['--yes'])).code).toBe(0)
      expect(await opens(t)).toEqual([`open ${t.app}`])
    })
    test('an upgrade of an app that was not running leaves it closed, and says how to open it', async () => {
      const t = await e2e()
      await bundle(t.apps, '0.0.9')
      const r = await t.install(['--yes'])
      expect(r.code).toBe(0)
      expect(await opens(t)).toEqual([])
      expect(r.out).toContain(`Not opened: open "${t.app}"`)
    })
    test('--no-launch never opens it', async () => {
      const t = await e2e()
      await bundle(t.apps, '0.0.9')
      await running(t.app)
      expect((await t.install(['--yes', '--no-launch'])).code).toBe(0)
      expect(await opens(t)).toEqual([])
    })
  })

  macTest('an upgrade in ~/Applications leaves Launch at Login alone', async () => {
    const t = await e2e({ appsInHome: true })
    await bundle(t.apps, '0.0.9')
    expect((await t.install(['--yes', '--no-launch'])).code).toBe(0)
    expect(await t.version()).toBe('0.1.0')
    expect((await t.calls()).some((c) => c.includes('enableLoginItemOnLaunch'))).toBe(false)
  })
})

/** scripts/install.sh from a scratch copy of the scripts, with a stub app/build.sh: nothing is built or installed. */
posixDescribe('scripts/install.sh', () => {
  const dev = async () => {
    const t = await e2e({ appsInHome: true })
    const root = join(t.base, 'root'), stubs = join(t.base, 'stubs')
    await mkdir(join(root, 'scripts'), { recursive: true })
    await mkdir(join(root, 'app'))
    for (const f of ['scripts/install.sh', 'scripts/lib.sh']) await copyFile(join(ROOT, f), join(root, f))
    await writeFile(join(root, 'app/build.sh'), `#!/bin/bash
for a in "$@"; do dest="$a"; done
mkdir -p "$dest/AI Task Tracking.app/Contents/Resources"
`)
    await chmod(join(root, 'app/build.sh'), 0o755)
    await writeFile(join(stubs, 'bun'), '#!/bin/bash\nexit 0\n')
    const run = async (extra: Record<string, string> = {}) => {
      const p = Bun.spawn(['/usr/bin/perl', '-MPOSIX', '-e', 'POSIX::setsid(); exec @ARGV', 'bash', join(root, 'scripts/install.sh')], {
        env: {
          HOME: t.home, AITT_APP_DIR: t.apps, AITT_HOME: join(t.base, 'data'), PATH: `${stubs}:/usr/bin:/bin:/usr/sbin:/sbin`,
          STUB_LOG: join(t.base, 'stub.log'), AITT_LSREGISTER: join(stubs, 'lsregister'), SKIP_MCP: '1', NO_LAUNCH: '1', ...extra,
        },
        cwd: t.base, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore',
      })
      expect(await p.exited).toBe(0)
      const calls = (await t.calls()).filter((c) => c.includes('enableLoginItemOnLaunch'))
      await writeFile(join(t.base, 'stub.log'), '')
      return calls
    }
    return run
  }

  macTest('asks for Launch at Login on a first install only', async () => {
    const run = await dev()
    expect(await run()).toEqual(['defaults write io.github.altoption.ai-task-tracking enableLoginItemOnLaunch -bool true'])
    expect(await run()).toEqual([])
  })

  macTest('SKIP_LOGIN_ITEM=1 skips it on a first install too', async () => {
    const run = await dev()
    expect(await run({ SKIP_LOGIN_ITEM: '1' })).toEqual([])
  })
})

const LOCK = '.aitt-install.lock'

/** install.sh from a scratch clone-like folder, with a stub build: --from-source builds nothing real. */
async function sourceBuild(t: Awaited<ReturnType<typeof e2e>>, aitt: string) {
  const root = join(t.base, 'clone')
  await mkdir(join(root, 'scripts'), { recursive: true })
  await mkdir(join(root, 'app'))
  await copyFile(INSTALL, join(root, 'install.sh'))
  await copyFile(join(ROOT, 'scripts/lib.sh'), join(root, 'scripts/lib.sh'))
  await writeFile(join(root, 'app/build.sh'), `#!/bin/bash
for a in "$@"; do dest="$a"; done
mkdir -p "$dest/AI Task Tracking.app/Contents/Resources"
printf '%b' ${JSON.stringify(aitt)} > "$dest/AI Task Tracking.app/Contents/Resources/aitt"
chmod +x "$dest/AI Task Tracking.app/Contents/Resources/aitt"
`)
  await chmod(join(root, 'app/build.sh'), 0o755)
  await writeFile(join(t.base, 'stubs/bun'), '#!/bin/bash\n[ "$1" = "--version" ] && echo 1.4.4\nexit 0\n')
  return join(root, 'install.sh')
}

posixDescribe('install.sh on a terminal', () => {
  // A real pty as the controlling terminal, stdin not a terminal (as when piped into bash). Enter after each silence;
  // killed at the deadline, so a hang is a failure and not a stuck suite.
  const DRIVER = `
import os, pty, select, signal, sys, time
pid, fd = pty.fork()
if pid == 0:
    n = os.open('/dev/null', os.O_RDONLY); os.dup2(n, 0)
    os.execv('/bin/bash', ['bash'] + sys.argv[1:])
deadline, last, out = time.time() + 30, time.time(), b''
while True:
    now = time.time()
    if now > deadline:
        os.killpg(pid, signal.SIGKILL); sys.stdout.write(out.decode('utf8', 'replace') + '\\nDRIVER TIMEOUT\\n'); sys.exit(124)
    r, _, _ = select.select([fd], [], [], 0.2)
    if r:
        try: d = os.read(fd, 4096)
        except OSError: d = b''
        if not d: break
        out += d; last = time.time()
    elif time.time() - last > 0.6:
        os.write(fd, b'\\n'); last = time.time()
_, st = os.waitpid(pid, 0)
sys.stdout.write(out.decode('utf8', 'replace'))
sys.exit(os.waitstatus_to_exitcode(st))
`
  macTest('no --yes: setup gets the real terminal device, asks, and the install finishes', async () => {
    const t = await e2e()
    await writeFile(join(t.base, 'driver.py'), DRIVER)
    const p = Bun.spawn(['python3', '-I', join(t.base, 'driver.py'), INSTALL], {
      env: { ...t.env, PATH: `${t.env.PATH}` }, cwd: t.base, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: 45_000,
    })
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    const all = out + err
    expect(all).not.toContain('kqueue')
    expect(all).toContain('First project')
    expect(code).toBe(0)
    expect(await t.version()).toBe('0.1.0')
    expect(await exists(join(t.apps, LOCK))).toBe(false)
  })
})

posixDescribe('install.sh when interrupted', () => {
  macTest('Ctrl-C during the quit wait: the app that was running is reopened', async () => {
    const t = await e2e()
    await bundle(t.apps, '0.0.9')
    await running(t.app)
    const r = await t.install(['--yes'], { OSA_SIGNAL: 'INT' })
    expect(r.code).toBe(130)
    expect(await t.version()).toBe('0.0.9')
    expect((await t.calls()).filter((c) => c.startsWith('open'))).toEqual([`open ${t.app}`])
  })
  macTest('setup exits 130 after the swap: the app that was running is reopened, once', async () => {
    const t = await e2e({ aitt: '#!/bin/bash\n[ "$1" = --version ] && exit 0\nexit 130\n' })
    await bundle(t.apps, '0.0.9')
    await running(t.app)
    const r = await t.install(['--yes'])
    expect(r.code).toBe(130)
    expect(await t.version()).toBe('0.1.0')
    expect((await t.calls()).filter((c) => c.startsWith('open'))).toEqual([`open ${t.app}`])
    expect(await exists(join(t.apps, LOCK))).toBe(false)
  })
  macTest('a signal during cleanup does not stop it: the lock and stage still go', async () => {
    const t = await e2e()
    const r = await t.install(['--yes', '--no-launch'], { RM_SIGNAL: 'TERM' })
    expect(r.code).toBe(0)
    expect(await t.leftovers()).toEqual([])
  })
})

posixDescribe('install.sh cleanup', () => {
  macTest('a stage folder that cannot be removed: still success, a warning, and the lock is released', async () => {
    const t = await e2e()
    await bundle(t.apps, '0.0.9')
    const r = await t.install(['--yes', '--no-launch'], { RM_FAIL: '1' })
    expect(r.code).toBe(0)
    expect(r.out).toContain("couldn't remove the old app")
    expect(await t.version()).toBe('0.1.0')
    expect(await exists(join(t.apps, LOCK))).toBe(false)
    // …and the next run clears what was left.
    const again = await t.install(['--yes', '--no-launch'])
    expect(again.code).toBe(0)
    expect(await t.leftovers()).toEqual([])
  })
})

posixDescribe('install.sh after a kill between the renames', () => {
  const stranded = async (t: Awaited<ReturnType<typeof e2e>>) => {
    const stage = join(t.apps, '.aitt-install.abc123')
    await rename(await bundle(stage, '0.0.9'), join(stage, 'previous.app'))
    return join(stage, 'previous.app')
  }
  const gonePid = async () => { const g = Bun.spawn(['/usr/bin/true']); await g.exited; return g.pid }

  macTest('the rerun puts the old app back first: an upgrade, Launch at Login left alone, nothing left over', async () => {
    const t = await e2e({ appsInHome: true })
    await stranded(t)
    await mkdir(join(t.apps, LOCK))
    await writeFile(join(t.apps, LOCK, 'pid'), `${await gonePid()}\n`)
    const r = await t.install(['--yes', '--no-launch'])
    expect(r.code).toBe(0)
    expect(r.out).toMatch(/AI Task Tracking\s+0.0.9 installed/)
    expect((await t.calls()).some((c) => c.includes('enableLoginItemOnLaunch'))).toBe(false)
    expect(await t.version()).toBe('0.1.0')
    expect(await t.leftovers()).toEqual([])
  })
  macTest('while another install is live, it leaves that install\'s old app alone', async () => {
    const t = await e2e()
    const old = await stranded(t)
    await mkdir(join(t.apps, LOCK))
    await writeFile(join(t.apps, LOCK, 'pid'), `${process.pid}\n`)
    const r = await t.install(['--yes', '--no-launch'])
    expect(r.code).toBe(1)
    expect(r.out).toContain('another install is running')
    expect(await exists(old)).toBe(true)
    expect(await exists(t.app)).toBe(false)
  })
  macDescribe('another install killed after this one first looked', () => {
    const startingUp = async (t: Awaited<ReturnType<typeof e2e>>) => {
      await bundle(t.apps, '0.0.9')
      const stage = join(t.apps, '.aitt-install.abc123')
      await mkdir(stage)
      await mkdir(join(t.apps, LOCK))
      await writeFile(join(t.apps, LOCK, 'pid'), `${await gonePid()}\n`)
      return { stage, old: join(stage, 'previous.app') }
    }
    test('the old app goes back once the lock is held, then the upgrade goes on', async () => {
      const t = await e2e({ appsInHome: true })
      const { stage, old } = await startingUp(t)
      const r = await t.install(['--yes', '--no-launch'], { STRAND_TO: old })
      expect(r.out).toContain('the old app was put back')
      expect(r.code).toBe(0)
      expect(await t.version()).toBe('0.1.0')
      expect((await t.calls()).some((c) => c.includes('enableLoginItemOnLaunch'))).toBe(false)
      expect(await exists(stage)).toBe(false)
    })
    test('an upgrade that then fails still leaves the old app in place', async () => {
      const t = await e2e({ aitt: '#!/bin/bash\nexec /bin/sleep 40\n' })
      const { old } = await startingUp(t)
      const r = await t.install(['--yes', '--no-launch'], { STRAND_TO: old, AITT_SMOKE_TIMEOUT: '1' }, { timeout: 20_000 })
      expect(r.code).not.toBe(0)
      expect(await t.version()).toBe('0.0.9')
    }, 30_000)
    test('if it cannot go back, the only copy stays whole and says where, and the next run recovers it', async () => {
      const t = await e2e()
      const { stage, old } = await startingUp(t)
      const r = await t.install(['--yes', '--no-launch'], { STRAND_TO: old, STRAND_READONLY: '1' })
      await chmod(stage, 0o755)
      expect(await exists(join(old, 'Contents/Info.plist'))).toBe(true)
      expect(r.code).not.toBe(0)
      expect(r.out).toContain(old)
      expect(await exists(t.app)).toBe(false)
      expect((await t.install(['--yes', '--no-launch'])).code).toBe(0)
      expect(await t.version()).toBe('0.1.0')
      expect(await exists(stage)).toBe(false)
    }, 60_000)
  })
  macTest('--dry-run says so and moves nothing', async () => {
    const t = await e2e()
    const old = await stranded(t)
    const r = await t.install(['--dry-run'])
    expect(r.code).toBe(0)
    expect(r.out).toContain('would be put back')
    expect(await exists(old)).toBe(true)
    expect(await exists(t.app)).toBe(false)
  })
  macTest('dead stage folders go once the lock is held, when the app is in place', async () => {
    const t = await e2e()
    await bundle(t.apps, '0.0.9')
    await stranded(t)
    await mkdir(join(t.apps, '.aitt-install.def456'))
    expect((await t.install(['--yes', '--no-launch'])).code).toBe(0)
    expect(await t.leftovers()).toEqual([])
  })
})

posixDescribe('install.sh lock details', () => {
  const locked = async (pid: string, command?: string) => {
    const t = await e2e()
    await bundle(t.apps, '0.0.9')
    const lock = join(t.apps, LOCK)
    await mkdir(lock)
    await writeFile(join(lock, 'pid'), pid)
    if (command) await writeFile(join(lock, 'command'), command)
    return { t, lock }
  }
  macTest('a stale lock taken over just after we looked is not deleted', async () => {
    const gone = Bun.spawn(['/usr/bin/true'])
    await gone.exited
    const { t, lock } = await locked(`${gone.pid}\n`)
    const r = await t.install(['--yes', '--no-launch'], { CAT_SWAP_FILE: join(lock, 'pid'), CAT_SWAP_TO: String(process.pid) })
    expect(r.code).toBe(1)
    expect(r.out).toContain(`pid ${process.pid}`)
    expect(await readFile(join(lock, 'pid'), 'utf8')).toContain(String(process.pid))
    expect(await t.version()).toBe('0.0.9')
  })
  macTest('the refusal names the lock', async () => {
    const { t, lock } = await locked(`${process.pid}\n`)
    expect((await t.install(['--yes', '--no-launch'])).out).toContain(lock)
  })
  macTest('a pid reused by another program does not block', async () => {
    const { t, lock } = await locked(`${process.pid}\n`, 'bash some-other-command')
    expect((await t.install(['--yes', '--no-launch'])).code).toBe(0)
    expect(await exists(lock)).toBe(false)
  })
  macTest('a holder we may not signal counts as alive', async () => {
    const { t, lock } = await locked('1\n') // pid 1 is root's: kill -0 says EPERM
    const r = await t.install(['--yes', '--no-launch'])
    expect(r.code).toBe(1)
    expect(await exists(lock)).toBe(true)
  })
  macTest('a real running install is seen as alive by a second one', async () => {
    const t = await e2e()
    await bundle(t.apps, '0.0.9')
    const marker = join(t.base, 'paused')
    const first = t.install(['--yes', '--no-launch'], { MV_PAUSE: marker, MV_APP: t.app })
    for (let i = 0; i < 400 && !(await exists(marker)); i++) await Bun.sleep(25)
    expect(await exists(marker)).toBe(true)
    const second = await t.install(['--yes', '--no-launch'])
    expect(second.code).toBe(1)
    expect(second.out).toContain('another install is running')
    expect((await first).code).toBe(0)
    expect(await t.version()).toBe('0.1.0')
  })
})

posixDescribe('install.sh smoke test', () => {
  macTest('a binary that hangs is stopped and the release falls back; the lock is released', async () => {
    const t = await e2e({ aitt: '#!/bin/bash\nexec /bin/sleep 40\n' })
    await bundle(t.apps, '0.0.9')
    const r = await t.install(['--yes', '--no-launch'], { AITT_SMOKE_TIMEOUT: '1' }, { timeout: 20_000 })
    expect(r.out).toContain('did not answer')
    expect(r.out).toContain('building from source instead')
    expect(await t.version()).toBe('0.0.9')
    expect(await exists(join(t.apps, LOCK))).toBe(false)
  })
  macTest('a source build that does not run stops before the old app is quit', async () => {
    const t = await e2e()
    await bundle(t.apps, '0.0.9')
    const old = await running(t.app)
    const r = await t.install(['--yes', '--from-source'], {}, { script: await sourceBuild(t, '#!/bin/bash\nexit 1\n') })
    expect(r.code).toBe(1)
    expect(r.out).toContain('nothing was replaced')
    expect(() => process.kill(old.pid, 0)).not.toThrow()
    expect((await t.calls()).some((c) => c.startsWith('osascript-jxa'))).toBe(false)
    expect(await t.version()).toBe('0.0.9')
  })
})
