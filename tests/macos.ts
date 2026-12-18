import { describe, test } from 'bun:test'

/**
 * Tests that drive macOS itself (codesign, app bundles, `/private/tmp`, `ps` paths, osascript): they run on macOS
 * (every local run) and are skipped elsewhere, including CI's ubuntu-latest `check` job, where they could only fail.
 */
export const MAC = process.platform === 'darwin'
export const macTest = MAC ? test : test.skip
export const macDescribe = MAC ? describe : describe.skip

export const WIN = process.platform === 'win32'
export const POSIX = !WIN
export const posixTest = POSIX ? test : test.skip
export const posixDescribe = POSIX ? describe : describe.skip
export const winTest = WIN ? test : test.skip
export const winDescribe = WIN ? describe : describe.skip

// Skip chmod read-only folder tests under root or Windows (NTFS ignores POSIX dir modes).
export const ROOT = process.getuid?.() === 0
export const permTest = ROOT || WIN ? test.skip : test
