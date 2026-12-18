---
title: Troubleshooting
description: Common problems and their fixes.
sidebar:
  order: 3
---

| Problem | Fix |
|---|---|
| Menu shows "Another engine is using port 7477" | Another copy of the engine (e.g. a terminal `aitt serve`) holds the port. Stop it, or set a different `port:` in the data folder's `config.yml` and restart the app. |
| A tool says "AI Task Tracking isn't running" | Open the app from the menu bar, Launchpad or `open -a "AI Task Tracking"` (macOS), or from the Start Menu or system tray (Windows). **Settings ▸ Launch at login** keeps it running. |
| No `ai-task-tracking` tools in a Claude Code session | Restart the session. `claude mcp get ai-task-tracking` shows the entry; a project-scope entry with the same name hides the user-scope one. Run `aitt setup` if it's missing. |
| Installer can't reach GitHub | Check that `https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/install.sh` (macOS) or `install.ps1` (Windows) is reachable (a proxy or firewall may block it), then run the installer again. |
| No CI badges on issues with a PR link | `http://127.0.0.1:7477/api/health` shows the reason under `ci`. "gh not installed": `brew install gh` (macOS) or `winget install GitHub.cli` (Windows). The engine also checks `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin` on macOS, and `%ProgramFiles%\GitHub CLI`, `%LOCALAPPDATA%\Programs\GitHub CLI`, `%USERPROFILE%\scoop\shims` and `%USERPROFILE%\.local\bin` on Windows. "gh not signed in": `gh auth login` (re-checked within 10 minutes). A link that says *CI status: no access with gh*: sign `gh` in to an account that can read that repo (`gh pr view <PR url>` should work). Also check **Settings ▸ Show CI status** and `ci.enabled` in `config.yml`. |
| Backup fails | `gh auth status`; the backup repo must exist and your account must be able to push to it. **Back Up Now** retries. |
| Gatekeeper rejects the app (macOS) | The installer checks `.sha256`, `codesign` and `spctl` before installing and builds from source if any check fails. Run `install.sh` again rather than opening the zip by hand. |
| SmartScreen warns "Unknown publisher" (Windows) | Initial Windows builds are unsigned. Click **More info ▸ Run anyway** on the SmartScreen prompt. |
| `aitt` not found in terminal | macOS: add `export PATH="$HOME/.local/bin:$PATH"` to `~/.zshrc` and open a new terminal. Windows: open a new terminal so the updated User `PATH` (`%LOCALAPPDATA%\AI Task Tracking\bin`) takes effect. |
| A connected tool doesn't show the server | Restart the tool. A config file with comments (JSONC) is left alone; add the entry by hand. See [Other agent tools](/docs/guides/other-agent-tools/#known-limits). |
