# ui/: the web UI (React 19, built by Bun into `ui/dist`)

- **Colors are tokens.** `styles.css` names colors only in its first `:root` block, and that block must equal the
  Graphite theme in `src/engine/themes.ts` key for key: a new token goes in both, in every built-in theme, and in
  the Themes guide table (`tests/ui/colorTokens.test.ts`, `tests/engine/themes.test.ts`). Components name no colors.
  Themes set tokens inline on `<html>`, so an override of a token in another rule needs `!important`.
- **Reuse the house components** in `components/` (`Modal` is a native `<dialog>`, `Picker`, `Popover`, `CopyId`,
  `StatusIcon`) before writing a new control.
- **Routes are hash routes** (`router.ts`: `href`, `navigate`); links use `href(...)`, never a literal `#/...`.
- **Logic lives in plain `.ts` modules** (`issuePage.ts`, `projectPage.ts`, `viewModel.ts`, …) with tests in
  `tests/ui/`; views stay thin. A layout change to the project page updates `tests/ui/projectPage.test.ts`.
- **Seeing a change:** `bun run build:ui`, then a scratch engine (root `AGENTS.md`, Safety). For screenshots on
  sample data, import `startEngine` and `seed` from `scripts/docs-screenshots.ts` and drive `playwright-core`.
  Show the owner before/after shots of a UI change.
- `ui/dist` is build output (git-ignored); edit sources only.
