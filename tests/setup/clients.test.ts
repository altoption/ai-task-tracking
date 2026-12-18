import { afterAll, describe, expect, test } from 'bun:test'
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  agentGuidance, clientStatus, CLIENTS, configPath, connectClient, cursorRule, detectClient, disconnectClient, guidancePath, type ClientCtx, type ClientId,
} from '../../src/setup/clients'
import { SKILL_TEXT } from '../../src/setup/setup'
import { posixDescribe, posixTest } from '../macos'

/** Every test runs in a fake HOME under the temp dir; nothing here reads or writes a real client config. */
const temps: string[] = []
afterAll(async () => { await Promise.all(temps.map((d) => rm(d, { recursive: true, force: true }))) })
async function fakeHome() {
  const base = await mkdtemp(join(tmpdir(), 'aitt-clients-'))
  temps.push(base)
  const userHome = join(base, 'home')
  await mkdir(userHome)
  const ctx = { userHome, env: { PATH: join(base, 'bin') } as Record<string, string | undefined>, appDirs: [join(base, 'Applications')] }
  return { base, userHome, ctx }
}
const BIN = '/home/x/Applications/AI Task Tracking.app/Contents/Resources/aitt'
const DATA = '/home/x/AITaskTracking'
const target = { binary: BIN, home: DATA }
const write = async (p: string, s: string) => { await mkdir(dirname(p), { recursive: true }); await writeFile(p, s) }
const backups = async (p: string) => (await readdir(dirname(p))).filter((f) => f.startsWith(`${basename(p)}.bak-aitt-`))

describe('guidance comes from one source (the skill)', () => {
  test('agentGuidance is the skill\'s workflow section under a product heading', () => {
    const section = /<!-- aitt:guidance:start[^>]*-->\r?\n([\s\S]*?)<!-- aitt:guidance:end -->/.exec(SKILL_TEXT.replaceAll('\r\n', '\n'))![1]!.trim()
    const g = agentGuidance()
    expect(g).toContain(section)
    expect(g).toMatch(/^## Issue tracking: AI Task Tracking/)
    expect(g).toContain('on this computer')
    expect(g).toContain('menu bar or system tray')
    expect(g).not.toContain('on this Mac')
    for (const s of ['save_milestone', 'aitt://issue/', "isn't running", 'ai-task-tracking']) expect(g).toContain(s)
  })
  test('the Cursor rule is the same text with always-apply frontmatter', () => {
    expect(cursorRule()).toBe(`---\ndescription: Issue tracking with AI Task Tracking (MCP server ai-task-tracking)\nalwaysApply: true\n---\n${agentGuidance()}`)
  })
})

describe('detectClient', () => {
  posixTest('a CLI on PATH counts; an app counts only with its config folder', async () => {
    const { base, userHome, ctx } = await fakeHome()
    expect(detectClient('codex', ctx)).toBe(false)
    await write(join(base, 'bin', 'codex'), '#!/bin/sh\n'); await chmod(join(base, 'bin', 'codex'), 0o755)
    expect(detectClient('codex', ctx)).toBe(true)
    await mkdir(join(base, 'Applications', 'Cursor.app'), { recursive: true })
    expect(detectClient('cursor', ctx)).toBe(false)
    await mkdir(join(userHome, '.cursor'))
    expect(detectClient('cursor', ctx)).toBe(true)
  })
  test('config paths follow each tool\'s docs', async () => {
    const { userHome, ctx } = await fakeHome()
    const macCtx: ClientCtx = { ...ctx, platform: 'darwin' }
    const p = (id: ClientId) => configPath(id, macCtx).slice(userHome.length).replaceAll('\\', '/')
    expect(p('codex')).toBe('/.codex/config.toml')
    expect(p('cursor')).toBe('/.cursor/mcp.json')
    expect(p('vscode')).toBe('/Library/Application Support/Code/User/mcp.json')
    expect(p('windsurf')).toBe('/.codeium/windsurf/mcp_config.json')
    expect(p('gemini')).toBe('/.gemini/settings.json')
    expect(p('claude-desktop')).toBe('/Library/Application Support/Claude/claude_desktop_config.json')
    expect(configPath('codex', { ...macCtx, env: { CODEX_HOME: '/c' } })).toBe(join('/c', 'config.toml'))
    expect(guidancePath('codex', macCtx)?.slice(userHome.length).replaceAll('\\', '/')).toBe('/.codex/AGENTS.md')
    expect(guidancePath('gemini', macCtx)?.slice(userHome.length).replaceAll('\\', '/')).toBe('/.gemini/GEMINI.md')
    expect(guidancePath('cursor', macCtx)).toBeUndefined()
  })
})

const CODEX_FIXTURE = `# my codex config
model = "gpt-5"

[mcp_servers.context7]
command = "npx"
args = ["-y", "@upstash/context7-mcp"]

[mcp_servers.context7.env]
TOKEN = "keep-me"

[profiles.fast]
model = "gpt-5-mini"
`

describe('Codex (TOML + AGENTS.md block)', () => {
  test('adds the server, keeps everything else byte for byte, backs up, appends the guidance block; second run is a no-op', async () => {
    const { userHome, ctx } = await fakeHome()
    const cfg = join(userHome, '.codex', 'config.toml'), md = join(userHome, '.codex', 'AGENTS.md')
    await write(cfg, CODEX_FIXTURE)
    await write(md, '# My rules\nBe terse.\n')
    const r = await connectClient('codex', ctx, target)
    expect(r.status).toBe('connected')
    const text = await readFile(cfg, 'utf8')
    expect(text.startsWith(CODEX_FIXTURE)).toBe(true)
    const parsed = Bun.TOML.parse(text) as any
    expect(parsed.mcp_servers['ai-task-tracking']).toEqual({ command: BIN, args: ['mcp'], env: { AITT_HOME: DATA } })
    expect(parsed.mcp_servers.context7.env.TOKEN).toBe('keep-me')
    expect(parsed.profiles.fast.model).toBe('gpt-5-mini')
    expect(await backups(cfg)).toHaveLength(1)
    const agents = await readFile(md, 'utf8')
    expect(agents.startsWith('# My rules\nBe terse.\n')).toBe(true)
    expect(agents).toContain(agentGuidance())
    expect(await backups(md)).toHaveLength(1)

    const again = await connectClient('codex', ctx, target)
    expect(again.status).toBe('unchanged')
    expect(await readFile(cfg, 'utf8')).toBe(text)
    expect(await readFile(md, 'utf8')).toBe(agents)
    expect(await backups(cfg)).toHaveLength(1)
  })

  test('a moved binary updates our table in place (no duplicate table)', async () => {
    const { userHome, ctx } = await fakeHome()
    const cfg = join(userHome, '.codex', 'config.toml')
    await write(cfg, CODEX_FIXTURE)
    await connectClient('codex', ctx, target)
    const r = await connectClient('codex', ctx, { ...target, binary: '/Applications/AI Task Tracking.app/Contents/Resources/aitt' })
    expect(r.status).toBe('connected')
    const text = await readFile(cfg, 'utf8')
    expect(text.match(/^\[mcp_servers\.ai-task-tracking\]/gm)).toHaveLength(1)
    expect((Bun.TOML.parse(text) as any).mcp_servers['ai-task-tracking'].command).toBe('/Applications/AI Task Tracking.app/Contents/Resources/aitt')
  })

  test('an ai-task-tracking entry that is not ours, an inline-table entry, or invalid TOML: left untouched', async () => {
    for (const body of [
      '[mcp_servers.ai-task-tracking]\ncommand = "/usr/local/bin/someone-else"\nargs = []\n',
      'mcp_servers = { ai-task-tracking = { command = "/x/aitt", args = ["mcp"] } }\n',
      '[mcp_servers\nbroken',
    ]) {
      const { userHome, ctx } = await fakeHome()
      const cfg = join(userHome, '.codex', 'config.toml')
      await write(cfg, body)
      const r = await connectClient('codex', ctx, target)
      expect(r.status).toBe('skipped')
      expect(await readFile(cfg, 'utf8')).toBe(body)
      expect(await backups(cfg)).toHaveLength(0)
    }
  })

  test('no config yet: creates it (no backup)', async () => {
    const { userHome, ctx } = await fakeHome()
    expect((await connectClient('codex', ctx, target)).status).toBe('connected')
    const cfg = join(userHome, '.codex', 'config.toml')
    expect((Bun.TOML.parse(await readFile(cfg, 'utf8')) as any).mcp_servers['ai-task-tracking'].args).toEqual(['mcp'])
    expect(await backups(cfg)).toHaveLength(0)
  })
})

const JSON_CLIENTS: [ClientId, string, Record<string, unknown>][] = [
  ['cursor', 'mcpServers', { type: 'stdio', command: BIN, args: ['mcp'], env: { AITT_HOME: DATA } }],
  ['vscode', 'servers', { type: 'stdio', command: BIN, args: ['mcp'], env: { AITT_HOME: DATA } }],
  ['windsurf', 'mcpServers', { command: BIN, args: ['mcp'], env: { AITT_HOME: DATA } }],
  ['gemini', 'mcpServers', { command: BIN, args: ['mcp'], env: { AITT_HOME: DATA } }],
  ['claude-desktop', 'mcpServers', { command: BIN, args: ['mcp'], env: { AITT_HOME: DATA } }],
]

describe.each(JSON_CLIENTS)('%s (JSON "%s")', (id, key, entry) => {
  const fixture = (extra: Record<string, unknown> = {}) => ({
    theme: 'dark', [key]: { other: { command: 'npx', args: ['-y', 'other-mcp'], env: { K: 'v' } }, ...extra }, nested: { a: [1, 2] },
  })
  test('adds the server, keeps other servers and settings, backs up once; second run is a no-op', async () => {
    const { ctx } = await fakeHome()
    const cfg = configPath(id, ctx)
    await write(cfg, JSON.stringify(fixture(), null, 2))
    expect((await connectClient(id, ctx, target)).status).toBe('connected')
    const after = JSON.parse(await readFile(cfg, 'utf8'))
    expect(after).toEqual({ ...fixture(), [key]: { ...fixture()[key] as object, 'ai-task-tracking': entry } })
    expect(await backups(cfg)).toHaveLength(1)
    const text = await readFile(cfg, 'utf8')
    expect((await connectClient(id, ctx, target)).status).toBe('unchanged')
    expect(await readFile(cfg, 'utf8')).toBe(text)
    expect(await backups(cfg)).toHaveLength(1)
  })
  test('someone else\'s ai-task-tracking entry and unreadable JSON are left untouched', async () => {
    for (const body of [JSON.stringify(fixture({ 'ai-task-tracking': { command: 'node', args: ['other.js'] } })), '{ "theme": "dark", // comment\n }']) {
      const { ctx } = await fakeHome()
      const cfg = configPath(id, ctx)
      await write(cfg, body)
      expect((await connectClient(id, ctx, target)).status).toBe('skipped')
      expect(await readFile(cfg, 'utf8')).toBe(body)
    }
  })
  test('disconnect removes only our entry (and our guidance block), with a backup', async () => {
    const { ctx } = await fakeHome()
    const cfg = configPath(id, ctx)
    await write(cfg, JSON.stringify(fixture(), null, 2))
    const gp = guidancePath(id, ctx)
    if (gp) await write(gp, '# Mine\n')
    await connectClient(id, ctx, target)
    expect((await disconnectClient(id, ctx)).status).toBe('disconnected')
    expect(JSON.parse(await readFile(cfg, 'utf8'))).toEqual(fixture())
    if (gp) expect(await readFile(gp, 'utf8')).toBe('# Mine\n')
    expect((await disconnectClient(id, ctx)).status).toBe('unchanged')
  })
})

describe('disconnect: Codex', () => {
  test('removes our tables and guidance block; leaves the rest and someone else\'s entry', async () => {
    const { userHome, ctx } = await fakeHome()
    const cfg = join(userHome, '.codex', 'config.toml'), md = join(userHome, '.codex', 'AGENTS.md')
    await write(cfg, CODEX_FIXTURE)
    await write(md, '# My rules\n')
    await connectClient('codex', ctx, target)
    expect((await disconnectClient('codex', ctx)).status).toBe('disconnected')
    expect(await readFile(cfg, 'utf8')).toBe(CODEX_FIXTURE)
    expect(await readFile(md, 'utf8')).toBe('# My rules\n')
    const other = '[mcp_servers.ai-task-tracking]\ncommand = "/usr/local/bin/someone-else"\n'
    await writeFile(cfg, other)
    expect((await disconnectClient('codex', ctx)).status).toBe('unchanged')
    expect(await readFile(cfg, 'utf8')).toBe(other)
  })
})

describe('CLIENTS', () => {
  test('seven tools (ChatGPT desktop shares Codex\'s file), each with a docs link', () => {
    expect(Object.keys(CLIENTS)).toEqual(['codex', 'chatgpt', 'cursor', 'vscode', 'windsurf', 'gemini', 'claude-desktop'])
    for (const c of Object.values(CLIENTS)) expect(c.docs).toMatch(/^https:\/\//)
  })
})

posixDescribe('file permissions (configs often hold other servers\' API keys)', () => {
  const mode = async (p: string) => (await stat(p)).mode & 0o777
  test.each(['codex', 'cursor'] as ClientId[])('%s: a 0600 config stays 0600 after the write, and its backup is 0600', async (id) => {
    const { ctx } = await fakeHome()
    const cfg = configPath(id, ctx)
    await write(cfg, id === 'codex' ? CODEX_FIXTURE : JSON.stringify({ mcpServers: { other: { command: 'x', env: { KEY: 'secret' } } } }))
    await chmod(cfg, 0o600)
    const r = await connectClient(id, ctx, target)
    expect(r.status).toBe('connected')
    expect(await mode(cfg)).toBe(0o600)
    expect(r.backups.length).toBeGreaterThan(0)
    for (const b of r.backups) expect(await mode(b)).toBe(0o600)
  })
  test('a 0644 file keeps 0644 (the mode is preserved, not changed)', async () => {
    const { ctx } = await fakeHome()
    const cfg = configPath('cursor', ctx)
    await write(cfg, '{}')
    await chmod(cfg, 0o644)
    const r = await connectClient('cursor', ctx, target)
    expect(await mode(cfg)).toBe(0o644)
    expect(await mode(r.backups[0]!)).toBe(0o644)
  })
  test('new files (config and guidance block) are created 0600', async () => {
    const { ctx } = await fakeHome()
    await connectClient('codex', ctx, target)
    expect(await mode(configPath('codex', ctx))).toBe(0o600)
    expect(await mode(guidancePath('codex', ctx)!)).toBe(0o600)
  })
  test('a symlinked config: the target keeps its 0600 mode and the link stays a link', async () => {
    const { base, ctx } = await fakeHome()
    const real = join(base, 'dotfiles', 'mcp.json')
    await write(real, '{}')
    await chmod(real, 0o600)
    const cfg = configPath('cursor', ctx)
    await mkdir(dirname(cfg), { recursive: true })
    await symlink(real, cfg)
    const r = await connectClient('cursor', ctx, target)
    expect(await mode(real)).toBe(0o600)
    expect((await lstat(cfg)).isSymbolicLink()).toBe(true)
    expect(JSON.parse(await readFile(real, 'utf8')).mcpServers['ai-task-tracking'].command).toBe(BIN)
    expect(await mode(r.backups[0]!)).toBe(0o600)
  })
})

describe('fix round', () => {
  posixTest('a config that is a symlink to a missing file (e.g. an unmounted dotfiles volume): skipped, link kept', async () => {
    for (const id of ['cursor', 'codex'] as ClientId[]) {
      const { base, ctx } = await fakeHome()
      const cfg = configPath(id, ctx)
      await mkdir(dirname(cfg), { recursive: true })
      const gone = join(base, 'Volumes', 'gone', 'cfg')
      await symlink(gone, cfg)
      const r = await connectClient(id, ctx, target)
      expect(r.status).toBe('skipped')
      expect(r.message).toContain('linked file is missing')
      expect((await lstat(cfg)).isSymbolicLink()).toBe(true)
      expect(await readdir(dirname(cfg))).toEqual([basename(cfg)])
    }
  })

  posixTest('a guidance file that is a broken symlink: the client is skipped, nothing written', async () => {
    const { base, ctx } = await fakeHome()
    const gp = guidancePath('codex', ctx)!
    await mkdir(dirname(gp), { recursive: true })
    await symlink(join(base, 'missing', 'AGENTS.md'), gp)
    const r = await connectClient('codex', ctx, target)
    expect(r.status).toBe('skipped')
    expect(r.message).toContain('linked file is missing')
    expect(await readdir(dirname(gp))).toEqual(['AGENTS.md'])
  })

  test('removing our TOML tables keeps comment lines that introduce the next table', async () => {
    const { userHome, ctx } = await fakeHome()
    const cfg = join(userHome, '.codex', 'config.toml')
    const body = `model = "m"\n\n[mcp_servers.ai-task-tracking]\ncommand = "/x/AI Task Tracking.app/Contents/Resources/aitt"\nargs = ["mcp"]\n\n# Fast profile: used for quick edits\n[profiles.fast]\nmodel = "mini"\n`
    await write(cfg, body)
    await disconnectClient('codex', ctx)
    expect(await readFile(cfg, 'utf8')).toBe(`model = "m"\n\n# Fast profile: used for quick edits\n[profiles.fast]\nmodel = "mini"\n`)
  })

  test('refusal reasons: invalid JSON says comments/trailing commas; an unsupported TOML layout says so, not "invalid"', async () => {
    const a = await fakeHome()
    await write(configPath('cursor', a.ctx), '{ "a": 1, }')
    expect((await connectClient('cursor', a.ctx, target)).message).toMatch(/isn't plain JSON/)
    const b = await fakeHome()
    await write(configPath('codex', b.ctx), 'mcp_servers = { ai-task-tracking = { command = "/x/aitt", args = ["mcp"] } }\n')
    const m = (await connectClient('codex', b.ctx, target)).message
    expect(m).toContain("can't safely edit (unsupported layout:")
    expect(m).not.toMatch(/comments|isn't valid/)
  })

  test.each([['\t', 'tabs'], ['    ', '4 spaces'], ['  ', '2 spaces']])('JSON keeps its indent (%#: %s)', async (indent) => {
    const { ctx } = await fakeHome()
    const cfg = configPath('claude-desktop', ctx)
    await write(cfg, JSON.stringify({ mcpServers: { other: { command: 'x' } } }, null, indent))
    await connectClient('claude-desktop', ctx, target)
    const text = await readFile(cfg, 'utf8')
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, indent)}\n`)
  })
})

describe('updating our existing entry merges: user keys survive (ATT-26)', () => {
  // What ChatGPT desktop's "custom MCP" form writes to ~/.codex/config.toml.
  const chatgptToml = (bin = BIN, home = DATA) => `model = "gpt-5"

[mcp_servers.ai-task-tracking]
enabled = true
# pinned by me: the repo whose project is the default
command = ${JSON.stringify(bin)}
args = ["mcp"]
cwd = "/path/to/repo"

[mcp_servers.ai-task-tracking.env]
AITT_HOME = ${JSON.stringify(home)}
EXTRA = "keep"

[profiles.fast]
model = "mini"
`
  const mtime = async (p: string) => (await stat(p)).mtimeMs

  test('TOML: enabled, cwd, an extra env var and a comment survive a binary and data-folder change, in place', async () => {
    const { userHome, ctx } = await fakeHome()
    const cfg = join(userHome, '.codex', 'config.toml')
    await write(cfg, chatgptToml('/old/AI Task Tracking.app/Contents/Resources/aitt', '/old/data'))
    const r = await connectClient('codex', ctx, target)
    expect(r.status).toBe('connected')
    expect(await readFile(cfg, 'utf8')).toBe(chatgptToml())
    expect((Bun.TOML.parse(await readFile(cfg, 'utf8')) as any).mcp_servers['ai-task-tracking']).toEqual({
      enabled: true, command: BIN, args: ['mcp'], cwd: '/path/to/repo', env: { AITT_HOME: DATA, EXTRA: 'keep' },
    })
    expect(await backups(cfg)).toHaveLength(1)
  })

  test('TOML: an entry that is already right is a byte-identical no-op: no backup, mtime untouched, "already connected"', async () => {
    const { userHome, ctx } = await fakeHome()
    const cfg = join(userHome, '.codex', 'config.toml'), md = join(userHome, '.codex', 'AGENTS.md')
    await write(cfg, chatgptToml())
    await connectClient('codex', ctx, target) // first run adds the AGENTS.md block only
    expect(await readFile(cfg, 'utf8')).toBe(chatgptToml())
    expect(await backups(cfg)).toHaveLength(0)
    const before = [await mtime(cfg), await mtime(md)]
    await Bun.sleep(15)
    const r = await connectClient('codex', ctx, target)
    expect(r.status).toBe('unchanged')
    expect(r.message).toContain('already connected')
    expect(r.backups).toEqual([])
    expect(await readFile(cfg, 'utf8')).toBe(chatgptToml())
    expect([await mtime(cfg), await mtime(md)]).toEqual(before)
    expect(await backups(cfg)).toHaveLength(0)
    expect(await backups(md)).toHaveLength(0)
  })

  test('TOML: missing keys are added inside our table; a missing env table is added; an inline env keeps its other vars', async () => {
    const cases: [string, Record<string, unknown>][] = [
      ['[mcp_servers.ai-task-tracking]\nenabled = false\ncommand = "/x/aitt"\nargs = ["mcp"]\ncwd = "/r"\n', { enabled: false, command: BIN, args: ['mcp'], cwd: '/r', env: { AITT_HOME: DATA } }],
      ['[mcp_servers.ai-task-tracking]\nenv = { AITT_HOME = "/o", K = "v" }\ncommand = "/x/aitt"\nargs = [\n  "mcp",\n]\ntimeout = 5\n', { env: { AITT_HOME: DATA, K: 'v' }, command: BIN, args: ['mcp'], timeout: 5 }],
      ['[mcp_servers.ai-task-tracking]\ncwd = "/r"\n\n[mcp_servers.ai-task-tracking.env]\nAITT_HOME = "/o"\n', { cwd: '/r', command: BIN, args: ['mcp'], env: { AITT_HOME: DATA } }],
    ]
    for (const [body, want] of cases) {
      const { userHome, ctx } = await fakeHome()
      const cfg = join(userHome, '.codex', 'config.toml')
      await write(cfg, `# top\n${body}\n[profiles.fast]\nmodel = "mini"\n`)
      expect((await connectClient('codex', ctx, target)).status).toBe('connected')
      const text = await readFile(cfg, 'utf8')
      expect(text.startsWith('# top\n')).toBe(true)
      expect(text.match(/^\[mcp_servers\.ai-task-tracking\]/gm)).toHaveLength(1)
      const parsed = Bun.TOML.parse(text) as any
      expect(parsed.mcp_servers['ai-task-tracking']).toEqual(want)
      expect(parsed.profiles.fast.model).toBe('mini')
      expect((await connectClient('codex', ctx, target)).status).toBe('unchanged')
      expect(await readFile(cfg, 'utf8')).toBe(text)
    }
  })

  test('TOML: disconnect still removes our whole entry, user keys included', async () => {
    const { userHome, ctx } = await fakeHome()
    const cfg = join(userHome, '.codex', 'config.toml')
    await write(cfg, chatgptToml())
    expect((await disconnectClient('codex', ctx)).status).toBe('disconnected')
    expect(await readFile(cfg, 'utf8')).toBe('model = "gpt-5"\n\n[profiles.fast]\nmodel = "mini"\n')
  })

  test.each(JSON_CLIENTS)('%s JSON: extra keys (disabled, cwd) and env vars survive; the indent is kept; a re-run is a no-op', async (id, key, entry) => {
    const { ctx } = await fakeHome()
    const cfg = configPath(id, ctx)
    const old = { disabled: false, command: '/old/AI Task Tracking.app/Contents/Resources/aitt', args: ['mcp'], cwd: '/path/to/repo', env: { EXTRA: 'keep', AITT_HOME: '/old' } }
    await write(cfg, `${JSON.stringify({ [key]: { 'ai-task-tracking': old, other: { command: 'x' } } }, null, '\t')}\n`)
    expect((await connectClient(id, ctx, target)).status).toBe('connected')
    const text = await readFile(cfg, 'utf8')
    const got = JSON.parse(text)[key]['ai-task-tracking']
    expect(got).toEqual({ ...old, ...entry, env: { EXTRA: 'keep', AITT_HOME: DATA } })
    expect(Object.keys(got).slice(0, 4)).toEqual(['disabled', 'command', 'args', 'cwd'])
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, '\t')}\n`)
    expect(await clientStatus(id, ctx, target)).toBe('connected')
    const m = await mtime(cfg)
    await Bun.sleep(15)
    const again = await connectClient(id, ctx, target)
    expect(again.status).toBe('unchanged')
    expect(again.message).toContain('already connected')
    expect(await mtime(cfg)).toBe(m)
    expect(await backups(cfg)).toHaveLength(1)
    expect((await disconnectClient(id, ctx)).status).toBe('disconnected')
    expect(JSON.parse(await readFile(cfg, 'utf8'))[key]).toEqual({ other: { command: 'x' } })
  })

  test('clientStatus: an entry with user keys is "connected" when our keys are right', async () => {
    const { userHome, ctx } = await fakeHome()
    await write(join(userHome, '.codex', 'config.toml'), chatgptToml())
    expect(await clientStatus('codex', ctx, target)).toBe('connected')
    expect(await clientStatus('codex', ctx, { ...target, home: '/elsewhere' })).toBe('outdated')
  })
})

describe('ChatGPT desktop (alias of the Codex config)', () => {
  test('detected by its app or its Application Support folder; shares the Codex file', async () => {
    const { base, userHome, ctx } = await fakeHome()
    const macCtx: ClientCtx = { ...ctx, platform: 'darwin' }
    expect(detectClient('chatgpt', macCtx)).toBe(false)
    await mkdir(join(base, 'Applications', 'ChatGPT.app'), { recursive: true })
    expect(detectClient('chatgpt', macCtx)).toBe(true)
    const b = await fakeHome()
    const bMac: ClientCtx = { ...b.ctx, platform: 'darwin' }
    await mkdir(join(b.userHome, 'Library', 'Application Support', 'com.openai.chat'), { recursive: true })
    expect(detectClient('chatgpt', bMac)).toBe(true)
    expect(configPath('chatgpt', macCtx)).toBe(configPath('codex', macCtx))
    expect(configPath('chatgpt', macCtx).slice(userHome.length).replaceAll('\\', '/')).toBe('/.codex/config.toml')
    expect(CLIENTS.chatgpt.sharesWith).toBe('codex')
  })
})

describe('ATT-26 fix round', () => {
  test('chatgpt always uses ~/.codex/config.toml (the GUI app never sees $CODEX_HOME)', async () => {
    const { userHome, ctx } = await fakeHome()
    const env = { ...ctx.env, CODEX_HOME: '/elsewhere/codex' }
    expect(configPath('chatgpt', { ...ctx, env })).toBe(join(userHome, '.codex', 'config.toml'))
    expect(guidancePath('chatgpt', { ...ctx, env })).toBe(join(userHome, '.codex', 'AGENTS.md'))
    expect(configPath('codex', { ...ctx, env })).toBe(join('/elsewhere/codex', 'config.toml'))
  })

  test('clientStatus says when the writer would refuse, instead of "outdated"', async () => {
    const { userHome, ctx } = await fakeHome()
    await write(join(userHome, '.codex', 'config.toml'), 'mcp_servers = { ai-task-tracking = { command = "/x/aitt", args = ["mcp"] } }\n')
    expect(await clientStatus('codex', ctx, target)).toBe("can't update automatically (unsupported layout)")
  })

  test('CRLF files keep CRLF on inserted lines; a re-run is a no-op', async () => {
    const { userHome, ctx } = await fakeHome()
    const cfg = join(userHome, '.codex', 'config.toml')
    const body = '# top\r\n[mcp_servers.ai-task-tracking]\r\ncwd = "/r" # mine\r\nargs = [\r\n  "mcp",\r\n]\r\ncommand = "/old/aitt" # old\r\n\r\n[profiles.fast]\r\nmodel = "mini"\r\n'
    await write(cfg, body)
    expect((await connectClient('codex', ctx, target)).status).toBe('connected')
    const text = await readFile(cfg, 'utf8')
    expect(text.replace(/\r\n/g, '')).not.toContain('\n')
    expect((Bun.TOML.parse(text) as any).mcp_servers['ai-task-tracking']).toEqual({ cwd: '/r', args: ['mcp'], command: BIN, env: { AITT_HOME: DATA } })
    expect(text).toContain(`command = ${JSON.stringify(BIN)} # old\r\n`)
    expect((await connectClient('codex', ctx, target)).status).toBe('unchanged')
    expect(await readFile(cfg, 'utf8')).toBe(text)
    // a new entry appended to a CRLF file, and a CRLF JSON file
    const b = await fakeHome()
    await write(configPath('codex', b.ctx), 'model = "m"\r\n')
    await connectClient('codex', b.ctx, target)
    expect((await readFile(configPath('codex', b.ctx), 'utf8')).replace(/\r\n/g, '')).not.toContain('\n')
    await write(configPath('cursor', b.ctx), '{\r\n  "mcpServers": {}\r\n}\r\n')
    await connectClient('cursor', b.ctx, target)
    expect((await readFile(configPath('cursor', b.ctx), 'utf8')).replace(/\r\n/g, '')).not.toContain('\n')
  })

  test('disconnect keeps the trailing newline when our table was last with no blank line before it', async () => {
    for (const eol of ['\n', '\r\n']) {
      const { userHome, ctx } = await fakeHome()
      const cfg = join(userHome, '.codex', 'config.toml')
      await write(cfg, ['model = "m"', '[mcp_servers.ai-task-tracking]', 'command = "/x/AI Task Tracking.app/Contents/Resources/aitt"', 'args = ["mcp"]', ''].join(eol))
      expect((await disconnectClient('codex', ctx)).status).toBe('disconnected')
      expect(await readFile(cfg, 'utf8')).toBe(`model = "m"${eol}`)
    }
  })
})

describe('Windows clients (%APPDATA%, MSIX, detection, TOML backslash round-trip)', () => {
  const WIN_BIN = 'D:\\Apps\\AI Task Tracking\\bin\\aitt.exe'
  const WIN_DATA = 'D:\\Data\\AITaskTracking'
  const winTarget = { binary: WIN_BIN, home: WIN_DATA }

  async function winSandbox() {
    const base = await mkdtemp(join(tmpdir(), 'aitt-win-clients-'))
    temps.push(base)
    const userHome = join(base, 'home')
    const appData = join(base, 'AppData', 'Roaming')
    const localAppData = join(base, 'AppData', 'Local')
    const programs = join(localAppData, 'Programs')
    const binDir = join(base, 'bin')
    for (const d of [userHome, appData, localAppData, programs, binDir]) await mkdir(d, { recursive: true })
    const ctx: ClientCtx = {
      userHome,
      env: {
        Path: binDir,
        AppData: appData,
        LocalAppData: localAppData,
        AITT_TEST_APP_SEARCH_DIRS: `${programs};${localAppData}`,
      },
      platform: 'win32',
    }
    return { base, userHome, appData, localAppData, programs, binDir, ctx }
  }

  test('config paths use %APPDATA% for VS Code and Claude Desktop, with MSIX fallback', async () => {
    const sb = await winSandbox()
    expect(configPath('vscode', sb.ctx)).toBe(join(sb.appData, 'Code', 'User', 'mcp.json'))
    expect(configPath('claude-desktop', sb.ctx)).toBe(join(sb.appData, 'Claude', 'claude_desktop_config.json'))
    expect(configPath('codex', sb.ctx)).toBe(join(sb.userHome, '.codex', 'config.toml'))
    expect(configPath('chatgpt', sb.ctx)).toBe(join(sb.userHome, '.codex', 'config.toml'))
    expect(configPath('cursor', sb.ctx)).toBe(join(sb.userHome, '.cursor', 'mcp.json'))
    expect(configPath('windsurf', sb.ctx)).toBe(join(sb.userHome, '.codeium', 'windsurf', 'mcp_config.json'))
    expect(configPath('gemini', sb.ctx)).toBe(join(sb.userHome, '.gemini', 'settings.json'))

    // Without APPDATA set, falls back to <userHome>/AppData/Roaming.
    const noAppData: ClientCtx = { userHome: sb.userHome, env: {}, platform: 'win32' }
    expect(configPath('vscode', noAppData)).toBe(join(sb.userHome, 'AppData', 'Roaming', 'Code', 'User', 'mcp.json'))

    // MSIX Store Claude Desktop config dir is chosen when classic %APPDATA%\Claude is absent.
    const msixDir = join(sb.localAppData, 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude')
    await mkdir(msixDir, { recursive: true })
    expect(configPath('claude-desktop', sb.ctx)).toBe(join(msixDir, 'claude_desktop_config.json'))

    // If classic config exists, classic wins over an empty MSIX dir.
    await write(join(sb.appData, 'Claude', 'claude_desktop_config.json'), '{}\n')
    expect(configPath('claude-desktop', sb.ctx)).toBe(join(sb.appData, 'Claude', 'claude_desktop_config.json'))
  })

  test('detectClient detects all Windows tools via Path, semicolon app search dirs, and MSIX packages', async () => {
    const sb = await winSandbox()
    for (const id of ['codex', 'chatgpt', 'cursor', 'vscode', 'windsurf', 'gemini', 'claude-desktop'] as ClientId[]) {
      expect(detectClient(id, sb.ctx)).toBe(false)
    }

    // codex: .codex dir or codex.exe on Path
    await mkdir(join(sb.userHome, '.codex'), { recursive: true })
    expect(detectClient('codex', sb.ctx)).toBe(true)

    // chatgpt: MSIX package under %LOCALAPPDATA%\Packages
    await mkdir(join(sb.localAppData, 'Packages', 'OpenAI.ChatGPT-Desktop_12345'), { recursive: true })
    expect(detectClient('chatgpt', sb.ctx)).toBe(true)

    // cursor: Cursor.exe + .cursor dir
    await write(join(sb.programs, 'cursor', 'Cursor.exe'), '')
    expect(detectClient('cursor', sb.ctx)).toBe(false)
    await mkdir(join(sb.userHome, '.cursor'), { recursive: true })
    expect(detectClient('cursor', sb.ctx)).toBe(true)

    // vscode: Microsoft VS Code\Code.exe + %APPDATA%\Code\User
    await write(join(sb.programs, 'Microsoft VS Code', 'Code.exe'), '')
    expect(detectClient('vscode', sb.ctx)).toBe(false)
    await mkdir(join(sb.appData, 'Code', 'User'), { recursive: true })
    expect(detectClient('vscode', sb.ctx)).toBe(true)

    // windsurf: Windsurf\Windsurf.exe + .codeium\windsurf
    await write(join(sb.programs, 'Windsurf', 'Windsurf.exe'), '')
    expect(detectClient('windsurf', sb.ctx)).toBe(false)
    await mkdir(join(sb.userHome, '.codeium', 'windsurf'), { recursive: true })
    expect(detectClient('windsurf', sb.ctx)).toBe(true)

    // gemini: gemini.cmd on case-insensitive Path
    await write(join(sb.binDir, 'gemini.cmd'), '@echo off\r\n')
    expect(detectClient('gemini', sb.ctx)).toBe(true)

    // claude-desktop: MSIX package + LocalCache\Roaming\Claude
    const msixDir = join(sb.localAppData, 'Packages', 'Claude_abc', 'LocalCache', 'Roaming', 'Claude')
    await mkdir(msixDir, { recursive: true })
    expect(detectClient('claude-desktop', sb.ctx)).toBe(true)

    // claude-desktop: classic AnthropicClaude\claude.exe + %APPDATA%\Claude
    const sb2 = await winSandbox()
    await write(join(sb2.localAppData, 'AnthropicClaude', 'claude.exe'), '')
    expect(detectClient('claude-desktop', sb2.ctx)).toBe(false)
    await mkdir(join(sb2.appData, 'Claude'), { recursive: true })
    expect(detectClient('claude-desktop', sb2.ctx)).toBe(true)
  })

  test('VS Code and Claude Desktop configs under %APPDATA% connect and binary-scoped disconnect cleanly', async () => {
    const sb = await winSandbox()
    for (const [id, key] of [['vscode', 'servers'], ['claude-desktop', 'mcpServers']] as const) {
      const cfg = configPath(id, sb.ctx)
      await write(cfg, JSON.stringify({ [key]: { other: { command: 'npx' } } }, null, 2))
      expect((await connectClient(id, sb.ctx, winTarget)).status).toBe('connected')
      const after = JSON.parse(await readFile(cfg, 'utf8'))
      expect(after[key]['ai-task-tracking'].command).toBe(WIN_BIN)
      expect(after[key]['ai-task-tracking'].env.AITT_HOME).toBe(WIN_DATA)
      expect(await clientStatus(id, sb.ctx, winTarget)).toBe('connected')
      // Different case + forward slashes still matches our binary on Windows disconnect.
      expect((await disconnectClient(id, sb.ctx, ['d:/apps/ai task tracking/bin/aitt.exe'])).status).toBe('disconnected')
      expect(JSON.parse(await readFile(cfg, 'utf8'))[key]).toEqual({ other: { command: 'npx' } })
    }
  })

  test('TOML backslash round-trip: fresh write, literal/basic updates, CRLF, idempotence, and disconnect', async () => {
    const sb = await winSandbox()
    const cfg = configPath('codex', sb.ctx)
    await write(cfg, 'model = "gpt-5"\r\n')
    expect((await connectClient('codex', sb.ctx, winTarget)).status).toBe('connected')
    const raw = await readFile(cfg, 'utf8')
    expect(raw.replace(/\r\n/g, '')).not.toContain('\n')
    const parsed = Bun.TOML.parse(raw) as any
    expect(parsed.mcp_servers['ai-task-tracking']).toEqual({ command: WIN_BIN, args: ['mcp'], env: { AITT_HOME: WIN_DATA } })
    expect((await connectClient('codex', sb.ctx, winTarget)).status).toBe('unchanged')

    // Update from TOML single-quoted literal strings with inline env and user keys intact.
    const literalToml = [
      '# mine',
      '[mcp_servers.ai-task-tracking]',
      'enabled = true',
      "command = 'D:\\Old\\AI Task Tracking\\bin\\aitt.exe'",
      'args = ["mcp"]',
      "env = { AITT_HOME = 'D:\\Old\\Data', KEEP = 'yes' }",
      '',
    ].join('\r\n')
    await writeFile(cfg, literalToml)
    expect((await connectClient('codex', sb.ctx, winTarget)).status).toBe('connected')
    const updated = await readFile(cfg, 'utf8')
    expect(updated.replace(/\r\n/g, '')).not.toContain('\n')
    expect((Bun.TOML.parse(updated) as any).mcp_servers['ai-task-tracking']).toEqual({
      enabled: true, command: WIN_BIN, args: ['mcp'], env: { AITT_HOME: WIN_DATA, KEEP: 'yes' },
    })
    expect((await connectClient('codex', sb.ctx, winTarget)).status).toBe('unchanged')

    // Binary-scoped disconnect matches case-insensitively and removes only our table.
    expect((await disconnectClient('codex', sb.ctx, ['d:\\apps\\ai task tracking\\bin\\aitt.exe'])).status).toBe('disconnected')
    expect(await readFile(cfg, 'utf8')).toBe('# mine\r\n')
  })
})
