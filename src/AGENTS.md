# src/: engine, HTTP server, MCP proxy, CLI and setup (Bun/TypeScript)

- **The store is the data folder:** one Markdown file per issue plus `config.yml` and `labels.yml`
  (`src/store/`). Writes go through `src/store/atomic.ts`; the folder watcher (`engine/watch.ts`) picks up edits
  made by hand, so a write must tolerate a file changing under it.
- **The MCP surface is product UI.** Tool descriptions live only in `tools/schemas.ts`; the guidance agents get
  comes from the workflow section of `skills/ai-task-tracking/SKILL.md`. Result trimming for agents happens in
  `mcp/surface.ts`; the HTTP tool API (`/api/tool/<name>`) keeps full shapes for the UI and app. A deliberate
  change re-records `tests/mcp/surface.test.ts -u` (review the diff) and is worth `scripts/agent-eval.sh`.
- **Changes to the engine, the tool rules or the data format** get a review from a fresh context before merge.
- **Setup and uninstall edit other tools' config files** (`setup/`): back up first, touch only our own entries,
  a second run changes nothing. Test with fixture files in a temp HOME (`tests/setup/`).
- **Portable:** no absolute user paths, owner or employer names (`tests/portability.test.ts`). Environment names
  go through `shared/` (`aittEnv`, `DEFAULT_HOME_DIR`).
- After changing CLI usage, tools, Settings or `config.yml`: `bun run docs:gen`.
