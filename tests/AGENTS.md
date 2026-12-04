# tests/: `bun test` suites, mirroring `src/` and `ui/`

- **Scratch everything:** a test that starts the engine uses a temp `AITT_HOME` and a free port, never 7477 or the
  real data folder, and stops only what it started.
- **Time:** the store stamps comments in whole seconds and re-reads the issue file on update, so backdating
  `activity[n].at` is lost on the next write. Step the clock with `setSystemTime` from `bun:test` and reset it in
  `afterEach` (see the "answered" tests in `engine/queries.test.ts`).
- **Snapshots:** `mcp/surface.test.ts` holds the tool surface; accept a deliberate change with `-u` and read the diff.
- **Guard tests** keep repo-wide rules: `portability.test.ts`, `docs-reference.test.ts` (generated docs current),
  `skill.test.ts` (SKILL.md under 150 lines), `ui/colorTokens.test.ts`, `engine/themes.test.ts`. Fix the code, not
  the guard.
- The perf test's time budgets hold on a real Mac only; CI sets `SKIP_PERF=1`.
- `fixtures/` are sample data folders and config files; `fixtures/mini/AGENTS.md` is a fixture, not repo rules.
