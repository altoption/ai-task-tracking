# app/: the macOS menu-bar app (Swift package)

- **Logic goes in `Sources/TrackerCore`** (pure, no AppKit, covered by `Tests/TrackerCoreTests`); `Sources/Tracker`
  is the AppKit shell (windows, menu, hot key, the WKWebView that shows the UI). A new behaviour that can be tested
  belongs in TrackerCore.
- Gate: `bun run check:app` (release build + `swift test`).
- **Build without touching the owner's install:** `bun run build`, then `app/build.sh --no-register <scratch dir>`.
  Launching a dev build is not safe by default: it shares the settings domain with the installed app and saves its
  `AITT_HOME` as the data folder (`trackerHome`). Steps in `docs/setup/development.md` (Dev loop → App).
- The bundle id is also in `src/setup/uninstall.ts` (`BUNDLE_ID`); keep both sides in step.
