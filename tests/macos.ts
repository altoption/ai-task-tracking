import { describe, test } from 'bun:test'

/**
 * Tests that drive macOS itself (codesign, app bundles, `/private/tmp`, `ps` paths, osascript): they run on macOS
 * (every local run) and are skipped elsewhere, including CI's ubuntu-latest `check` job, where they could only fail.
 */
export const MAC = process.platform === 'darwin'
export const macTest = MAC ? test : test.skip
export const macDescribe = MAC ? describe : describe.skip

/**
 * Tests that make a folder read-only (chmod 0o555) to force a failed write. Root ignores file modes, so under root
 * (a container CI job, `sudo bun test`) the write succeeds and the test could only fail; skip it there. GitHub's
 * ubuntu-latest and macOS runners, and every local run, are not root, so these still run in CI.
 */
export const ROOT = process.getuid?.() === 0
export const permTest = ROOT ? test.skip : test
