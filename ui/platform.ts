/** Platform detection and platform-aware shortcut labels for the web UI. */

export type UiPlatform = 'mac' | 'win'

const defaultUa = (): string => (typeof navigator === 'object' && typeof navigator?.userAgent === 'string' ? navigator.userAgent : '')

/** Pure: 'win' on Windows user agents, 'mac' otherwise (including missing UA / SSR). */
export function uiPlatform(ua?: string): UiPlatform {
  return /\bWindows\b|\bWin(?:32|64)\b|\bWOW64\b/i.test(ua ?? defaultUa()) ? 'win' : 'mac'
}

/** Pure: picks the macOS or Windows shortcut label for the given (or detected) platform. */
export function shortcutLabel(mac: string, win: string, platform: UiPlatform = uiPlatform()): string {
  return platform === 'win' ? win : mac
}

export interface PlatformShortcuts {
  search: string
  submit: string
  sidebar: string
  back: string
  forward: string
  settings: string
}

/** Pure: common UI shortcut hints for a platform. */
export function platformShortcuts(platform: UiPlatform = uiPlatform()): PlatformShortcuts {
  return {
    search: shortcutLabel('⌘K', 'Ctrl+K', platform),
    submit: shortcutLabel('⌘↩', 'Ctrl+Enter', platform),
    sidebar: shortcutLabel('⌘\\', 'Ctrl+\\', platform),
    back: shortcutLabel('⌘[', 'Alt+←', platform),
    forward: shortcutLabel('⌘]', 'Alt+→', platform),
    settings: shortcutLabel('⌘,', 'Ctrl+,', platform),
  }
}

/** Pure: ⌘, (and Ctrl+, on Windows) opens Settings inside the desktop app only. */
export function isSettingsShortcut(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  inApp: boolean,
  platform: UiPlatform = uiPlatform(),
): boolean {
  if (!inApp || e.altKey || e.shiftKey || e.key !== ',') return false
  return platform === 'win' ? (e.ctrlKey || e.metaKey) : (e.metaKey && !e.ctrlKey)
}
