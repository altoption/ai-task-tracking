import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { JSDOM } from 'jsdom'
import { act, createElement, type ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Changes } from '../../src/engine/changes'
import { isSettingsShortcut, platformShortcuts, shortcutLabel, uiPlatform } from '../../ui/platform'
import { TOGGLE_SHORTCUT, toggleShortcutFor } from '../../ui/sidebarState'
import { ChangesPanel } from '../../ui/views/ChangesPanel'
import { SearchResults } from '../../ui/views/IssueList'
import { Sidebar } from '../../ui/views/Sidebar'

function withUserAgent<T>(ua: string, run: () => T): T {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: ua }, configurable: true, writable: true })
  try { return run() } finally {
    if (desc) Object.defineProperty(globalThis, 'navigator', desc)
    else delete (globalThis as Record<string, unknown>).navigator
  }
}

describe('uiPlatform', () => {
  test('detects Windows user agents and defaults everything else (including SSR) to mac', () => {
    expect(uiPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/128.0.0.0 TrackerApp/1')).toBe('win')
    expect(uiPlatform('Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36')).toBe('win')
    expect(uiPlatform('Mozilla/5.0 (win32) AppleWebKit/537.36 jsdom/25.0.0')).toBe('win')
    expect(uiPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 TrackerApp/1')).toBe('mac')
    expect(uiPlatform('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36')).toBe('mac')
    expect(uiPlatform('Windsurf/1.0')).toBe('mac')
    expect(uiPlatform('')).toBe('mac')
    expect(uiPlatform()).toBe('mac')
  })

  test('reads navigator.userAgent when ua is omitted', () => {
    expect(withUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', () => uiPlatform())).toBe('win')
    expect(withUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', () => uiPlatform())).toBe('mac')
  })
})

describe('shortcut labels', () => {
  test('picks macOS or Windows labels', () => {
    expect(shortcutLabel('⌘K', 'Ctrl+K', 'mac')).toBe('⌘K')
    expect(shortcutLabel('⌘K', 'Ctrl+K', 'win')).toBe('Ctrl+K')
    expect(platformShortcuts('mac')).toEqual({
      search: '⌘K',
      submit: '⌘↩',
      sidebar: '⌘\\',
      back: '⌘[',
      forward: '⌘]',
      settings: '⌘,',
    })
    expect(platformShortcuts('win')).toEqual({
      search: 'Ctrl+K',
      submit: 'Ctrl+Enter',
      sidebar: 'Ctrl+\\',
      back: 'Alt+←',
      forward: 'Alt+→',
      settings: 'Ctrl+,',
    })
    expect(TOGGLE_SHORTCUT).toBe('⌘\\')
    expect(toggleShortcutFor('mac')).toBe('⌘\\')
    expect(toggleShortcutFor('win')).toBe('Ctrl+\\')
  })
})

describe('isSettingsShortcut', () => {
  const key = (over: Partial<KeyboardEvent> = {}) => ({
    key: ',', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over,
  })

  test('ignored outside the desktop app so browsers keep their own shortcut', () => {
    expect(isSettingsShortcut(key({ metaKey: true }), false, 'mac')).toBe(false)
    expect(isSettingsShortcut(key({ ctrlKey: true }), false, 'win')).toBe(false)
  })

  test('macOS app accepts ⌘, only; Windows app accepts Ctrl+, and ⌘,', () => {
    expect(isSettingsShortcut(key({ metaKey: true }), true, 'mac')).toBe(true)
    expect(isSettingsShortcut(key({ ctrlKey: true }), true, 'mac')).toBe(false)
    expect(isSettingsShortcut(key({ ctrlKey: true, metaKey: true }), true, 'mac')).toBe(false)
    expect(isSettingsShortcut(key({ ctrlKey: true }), true, 'win')).toBe(true)
    expect(isSettingsShortcut(key({ metaKey: true }), true, 'win')).toBe(true)
    expect(isSettingsShortcut(key({ ctrlKey: true, altKey: true }), true, 'win')).toBe(false)
    expect(isSettingsShortcut(key({ ctrlKey: true, shiftKey: true }), true, 'win')).toBe(false)
    expect(isSettingsShortcut(key({ ctrlKey: true, key: 'k' }), true, 'win')).toBe(false)
  })
})

describe('ChangesPanel cross-platform copy', () => {
  test('uses machine-neutral wording and parses Windows repo paths', () => {
    const unknown: Changes = { state: 'repo-unknown', source: 'local', branches: ['feat/x'] }
    const h1 = renderToStaticMarkup(createElement(ChangesPanel, {
      data: unknown, error: '', activity: [], project: 'p', onBranch: () => {}, onClose: () => {},
    }))
    expect(h1).toContain('on this machine')
    expect(h1).not.toContain('on this Mac')

    const ghFallback: Changes = { state: 'ok', source: 'github', local: 'repo-unknown', pr: 4, url: 'https://github.com/o/r/pull/4', branches: ['feat/x'], files: [] }
    const h2 = renderToStaticMarkup(createElement(ChangesPanel, {
      data: ghFallback, error: '', activity: [], project: 'p', onBranch: () => {}, onClose: () => {},
    }))
    expect(h2).toContain('isn&#x27;t on this machine')
    expect(h2).not.toContain('on this Mac')

    const winRepo: Changes = { state: 'ok', source: 'local', branch: 'feat/x', repo: 'C:\\work\\demo-repo\\', branches: ['feat/x'], files: [] }
    const h3 = renderToStaticMarkup(createElement(ChangesPanel, {
      data: winRepo, error: '', activity: [], project: 'p', onBranch: () => {}, onClose: () => {},
    }))
    expect(h3).toContain('Local · demo-repo')
  })
})

describe('platform-aware views in DOM', () => {
  const g = globalThis as unknown as Record<string, unknown>
  const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Event', 'addEventListener', 'removeEventListener', 'IS_REACT_ACT_ENVIRONMENT']
  const saved = new Map(GLOBALS.map((k) => [k, Object.getOwnPropertyDescriptor(g, k)]))
  const define = (k: string, value: unknown) => Object.defineProperty(g, k, { value, configurable: true, writable: true })
  let dom: JSDOM
  let root: Root | null = null
  let createRoot: typeof import('react-dom/client').createRoot

  beforeAll(async () => {
    dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://127.0.0.1:7499/#/', pretendToBeVisual: true })
    define('window', dom.window)
    define('document', dom.window.document)
    define('navigator', dom.window.navigator)
    define('HTMLElement', dom.window.HTMLElement)
    define('Event', dom.window.Event)
    define('addEventListener', dom.window.addEventListener.bind(dom.window))
    define('removeEventListener', dom.window.removeEventListener.bind(dom.window))
    define('IS_REACT_ACT_ENVIRONMENT', true)
    createRoot = (await import('react-dom/client')).createRoot
  })

  afterEach(async () => {
    if (root) { const r = root; root = null; await act(async () => r.unmount()) }
    define('navigator', dom.window.navigator)
  })

  afterAll(() => {
    for (const [k, d] of saved) { if (d) Object.defineProperty(g, k, d); else delete g[k] }
    dom.window.close()
  })

  const mountHtml = async (node: ReactNode): Promise<string> => {
    const el = dom.window.document.getElementById('root')!
    root = createRoot(el)
    await act(async () => { root!.render(node) })
    return el.innerHTML
  }

  test('Sidebar shows macOS or Windows shortcut tooltips', async () => {
    const mac = await mountHtml(createElement(Sidebar, {
      route: { name: 'home' }, onSearch: () => {}, collapsed: false, onToggle: () => {}, platform: 'mac',
    }))
    expect(mac).toContain('Collapse sidebar (⌘\\)')
    expect(mac).toContain('Back (⌘[)')
    expect(mac).toContain('Forward (⌘])')
    expect(mac).toContain('Search (⌘K)')

    await act(async () => root!.unmount())
    root = null
    const win = await mountHtml(createElement(Sidebar, {
      route: { name: 'home' }, onSearch: () => {}, collapsed: false, onToggle: () => {}, platform: 'win',
    }))
    expect(win).toContain('Collapse sidebar (Ctrl+\\)')
    expect(win).toContain('Back (Alt+←)')
    expect(win).toContain('Forward (Alt+→)')
    expect(win).toContain('Search (Ctrl+K)')
  })

  test('SearchResults and IssueActivity adapt shortcut hints to Windows user agents', async () => {
    const { IssueActivity } = await import('../../ui/views/IssueActivity')
    const winUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/128.0.0.0'
    define('navigator', { userAgent: winUa })
    const search = await mountHtml(createElement(SearchResults, { q: '' }))
    expect(search).toContain('Type Ctrl+K or / to search')
    expect(search).not.toContain('⌘K')

    await act(async () => root!.unmount())
    root = null
    const actHtml = await mountHtml(createElement(IssueActivity, {
      issueId: 'Q-1', activity: [], feed: [], ctx: { project: 'p', keys: new Set<string>() }, onSaved: () => {},
    }))
    expect(actHtml).toContain('Ctrl+Enter to send')
    expect(actHtml).not.toContain('⌘↩')
  })
})
