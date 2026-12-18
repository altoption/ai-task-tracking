import { realpathSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { pathEquals } from '../shared/platform'
/** Which MCP registrations belong to this app (shared by Claude Code setup and the other agent tools' configs). */

export interface McpEntry { scope: 'user' | 'project' | 'local' | 'unknown'; command: string; args: string; env: string[] }

/** This app's server: runs `<…>/aitt mcp` (or `aitt.exe mcp`) or carries AITT_HOME. */
export const isOurMcp = (e: McpEntry) =>
  /[\\/]aitt(\.exe)? mcp$/i.test(`${e.command} ${e.args}`.trim()) || e.env.some((l) => /^AITT_HOME=/.test(l))

/** Strict: the command is the engine binary inside an app bundle or Windows install of ours. */
export const OUR_BUNDLE_BINARY =
  /(?:\/AI Task Tracking\.app\/Contents\/Resources\/aitt|[\\/]AI Task Tracking[\\/](?:bin[\\/])?aitt\.exe)$/i

/** Whether `command` is one of `binaries` (absolute, canonical paths), comparing as written and realpath. */
export function runsBinary(command: string, binaries: string[], platform: NodeJS.Platform = process.platform): boolean {
  const ops = platform === 'win32' ? win32 : posix
  if (!ops.isAbsolute(command)) return false
  if (binaries.some((b) => pathEquals(command, b, platform))) return true
  if (platform !== process.platform) return false
  try {
    const real = realpathSync(command)
    return binaries.some((b) => pathEquals(real, b, platform))
  } catch {
    return false
  }
}
