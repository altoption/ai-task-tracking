import { describe, test } from 'bun:test'

/**
 * Tests that drive macOS itself (codesign, app bundles, `/private/tmp`, `ps` paths, osascript): they run on macOS
 * (every local run and CI's macos-latest) and are skipped elsewhere, where they could only fail.
 */
export const MAC = process.platform === 'darwin'
export const macTest = MAC ? test : test.skip
export const macDescribe = MAC ? describe : describe.skip
