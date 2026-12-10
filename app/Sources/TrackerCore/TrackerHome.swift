import Foundation

/// The data folder the app remembers (`trackerHome`), including one saved under the app's earlier bundle ids.
public enum TrackerHome {
    public static let key = "trackerHome"

    /// The app's earlier bundle ids (each also a UserDefaults domain), newest first. An install from before a rename
    /// keeps its data folder there. Keep in step with AITT_LEGACY_BUNDLE_IDS in scripts/lib.sh and
    /// LEGACY_BUNDLE_IDS in src/setup/uninstall.ts.
    public static let legacyDomains = ["dev.tracker.menubar", "com.q-pac.ai-task-tracking"]

    /// `trackerHome` from `defaults` (the current domain), else from the first of `legacy` (newest first) that has
    /// one; a legacy value is written to `defaults` so later launches read it there. Nil when none has one.
    public static func saved(in defaults: UserDefaults, legacy: [UserDefaults]) -> String? {
        if let home = nonEmpty(defaults.string(forKey: key)) { return home }
        for domain in legacy {
            if let home = nonEmpty(domain.string(forKey: key)) {
                defaults.set(home, forKey: key)
                return home
            }
        }
        return nil
    }

    /// The legacy domains as UserDefaults suites, newest first.
    public static func legacySuites() -> [UserDefaults] {
        legacyDomains.compactMap { UserDefaults(suiteName: $0) }
    }

    private static func nonEmpty(_ s: String?) -> String? {
        guard let s, !s.isEmpty else { return nil }
        return s
    }
}
