# scripts/: build, install, release and doc tooling

- Every `.sh` passes `bash -n` and `shellcheck` (`bun run check:shell`); shared functions live in `lib.sh`.
- **`install.sh` here changes the real install** when `AITT_APP_DIR` is unset (it replaces the app in
  `~/Applications`). Use it that way only for the routine post-merge update in the root `AGENTS.md`; otherwise give
  it a scratch `AITT_APP_DIR` and `AITT_HOME`. Flags: `usage()` in each script.
- `docs-screenshots.ts` (`bun run docs:shots`) rewrites every PNG in `site/src/assets/screenshots/`; restore the
  shots of pages the change did not touch. Its `startEngine` and `seed` exports serve ad-hoc screenshot scripts.
- `gen-docs-reference.ts` (`bun run docs:gen`) writes `site/src/content/docs/reference/`.
- `agent-eval.sh` runs a model against a scratch engine; it never touches the owner's MCP config or data.
- `release.sh` signs and notarizes: maintainer only, never from CI.
