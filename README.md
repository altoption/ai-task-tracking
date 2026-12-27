![AI Task Tracking](docs/ai-task-tracking.svg)

# Start in Claude Code. Pick up in Codex. Keep the decisions.

Claude Code is tracing a bug in one repo. Codex is writing tests in another. A third session needs your answer before it can ship. **Which one needs you, what has it already tried, and what can keep moving?**

AI Task Tracking puts those answers on one local dashboard. Work from the **terminal**, open the board in your **browser**, or answer a question from the **Mac or Windows app**. Your agents read and update the same issues through MCP. You can close a chat and keep the work.

[Product page ↗](https://altoption.github.io/ai-task-tracking/) · [Install on macOS](#macos) · [Install on Windows](#windows-1011-x64) · [Try a handoff](#try-a-handoff) · [Connect your agents](#use-with-other-agent-tools) · [CLI reference](https://altoption.github.io/ai-task-tracking/cli/) · [CLI roadmap](https://altoption.github.io/ai-task-tracking/cli/#roadmap)

![Home shows requests waiting for your decision, work in progress, ready tasks and live agent sessions](site/src/assets/screenshots/home.png)

## One issue across three places

**In the terminal**, ask a connected agent to split a feature into steps, record dependencies and start the first available task. Use `aitt open APP-42` to jump from its reply straight to the issue. Use `aitt open` with a project slug to see the whole project.

**In the browser**, open `http://127.0.0.1:7477/` while the local engine is running. Keep Home beside your editor to see each session’s tool, repo and branch. Choose **Kanban** to move work between columns. Trace an epic down to its tasks in **Sankey**, compare status counts in **Radial**, or open individual issues from **Circles**. [See which layouts fit your work](site/src/content/docs/use/daily-use.md#choosing-a-layout).

**On the desktop**, open **Needs you** from the macOS menu bar or Windows system tray. Read the agent’s question and reply on the issue. The next time a connected agent calls `whats_next`, answered requests come first, with your reply attached. You can get back to your own work without finding the original terminal tab.

## Try a handoff

After [setup](#first-run), connect Claude Code and Codex on the same computer and restart their sessions. Try this with a bug in your own project.

**1. Ask Claude Code to investigate.**

> A double click on Save sometimes creates two records. Search AI Task Tracking for an existing issue first. Reproduce the bug, record the steps and relevant files, and leave a handoff for Codex. If a decision is missing, mark the issue Waiting and ask the question there. Give me the issue ID. Leave the code unchanged.

**2. Open the issue and make the call.** Replace `APP-42` with the ID Claude returned.

```sh
aitt open APP-42
```

Suppose the agent asks whether the user should be able to retry after a failed save. Answer once on the issue.

> Ignore repeated clicks while a save is running. Allow an explicit retry after failure. Cover both cases in tests.

**3. Start a fresh Codex session in the repo.**

> Read APP-42 in AI Task Tracking, including the latest decision. Write a failing regression test, then fix the bug. Record the test results and link the commit or PR on the issue. Flag anything you couldn’t verify.

Codex gets the reproduction steps, the files to inspect and your acceptance criteria. The handoff lives in the issue. You choose when to start the next agent and what it should do.

## When several agents are working at once

- **Find the work that unlocks the rest.** Let agents work on independent steps in parallel. Mark dependencies explicitly and use **Unblock First** to see where your time will help.
- **Spot a stalled session.** Home surfaces idle work and repeatedly reopened issues. With CI status enabled, you can also see failing checks on linked PRs.
- **Review the result tomorrow.** Open Session details and select 7 days to see what each agent worked on. Follow the issue history to the decision, test results and PR the agent recorded.
- **Keep the history on your machine.** Issues and comments live in plain Markdown and YAML files. The app commits changes to local Git. A private GitHub backup is optional.

The same MCP server connects **Claude Code, Codex CLI, Cursor, VS Code, Windsurf, Gemini CLI and Claude Desktop**. Each tool sees what agents record on the shared issues.

## Requirements

| | |
|---|---|
| macOS | 13 (Ventura) or later, Apple Silicon or Intel |
| Windows | Windows 10 or 11 (`x64`) with Microsoft Edge WebView2 Runtime (built into Windows 11; the installer checks for it) |
| To build from source | Only needed when no release is available, verification fails, or with `--from-source` / `-FromSource`. **macOS:** Xcode Command Line Tools and Bun 1.4+. **Windows:** Rust stable, Visual Studio Build Tools (C++ workload), Bun 1.4+, and `tauri-cli` v2. The build embeds these docs; if the docs fail to build, the installer warns and installs the app without them. |
| Backup (optional) | `gh` signed in to the GitHub account that will own the private backup repo |

## Install

### macOS

```sh
curl -fsSL https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/install.sh | bash
```

The installer checks your Mac, shows what it will do and asks once. It installs the latest notarized release into
`~/Applications` (checking `.sha256`, signature and notarization first, and building from source if any check fails or
there is no release), links `~/.local/bin/aitt`, runs `aitt setup` and, on a first install, opens the app and turns on
Launch at Login.
The new app is prepared next to the old one and swapped in only when complete, so a failed download or build leaves the
installed app as it was. From a clone, run `./install.sh`.

Options go after `bash -s --` when piped, e.g. `… | bash -s -- --yes`:

| Option | |
|---|---|
| `--yes`, `-y` | no questions; take the defaults |
| `--dry-run` | only show what was found and what would happen |
| `--from-source` | build from source even when a release is available |
| `--version <tag>` | that release (or source tag) instead of the latest, e.g. `v0.2.0` |
| `--no-launch` | don't open the app, at the end or after a failure |
| `--connect <tools>` | connect these other agent tools, comma-separated (as in `aitt setup --connect`) |
| `--help` | the options and environment (also works piped: `… \| bash -s -- --help`) |

Environment: `AITT_HOME=<dir>` sets the data folder. `AITT_APP_DIR=<dir>` installs somewhere other than
`~/Applications`; any folder other than `~/Applications` or `/Applications` is a *scratch install*: it isn't
registered with macOS, writes no app settings, and gets no Claude Code entry, no `aitt` link and no other agent
tools unless `--connect` names them.

### Windows 10/11 (x64)

Download and run `AI-Task-Tracking-<version>-windows-x64-setup.exe` from
[GitHub Releases](https://github.com/altoption/ai-task-tracking/releases/latest) (installs per-user into
`%LOCALAPPDATA%\AI Task Tracking` with no Admin/UAC prompt), or install from PowerShell:

```powershell
irm https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/install.ps1 | iex
```

> **Unsigned initial builds:** Early Windows releases are unsigned, so Windows SmartScreen shows an "Unknown publisher"
> prompt on first launch of the setup `.exe` or `AITaskTracking.exe`. Click **More info ▸ Run anyway** to proceed.

`install.ps1` downloads `AI-Task-Tracking-<version>-windows-x64.zip`, verifies its `.sha256`, swaps it into
`%LOCALAPPDATA%\AI Task Tracking`, adds `%LOCALAPPDATA%\AI Task Tracking\bin` to User `PATH`, registers `aitt://`,
creates a Start Menu shortcut and Add/Remove Programs entry, runs `aitt setup`, and opens the app.

Pass options when piping via a scriptblock, or from a clone with `.\install.ps1 [options]`:

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/install.ps1))) -Yes -Connect codex,cursor
```

Flags (`-Help` lists all): `-Yes`, `-DryRun`, `-FromSource`, `-Version <tag>`, `-NoLaunch`, `-Connect <tools>`,
`-AppDir <dir>` (any folder other than `%LOCALAPPDATA%\AI Task Tracking` is a scratch install), `-Home <dir>`.
Environment: `AITT_HOME`, `AITT_APP_DIR`. All installer flags:
[Installer flags](site/src/content/docs/reference/installers.md).

## First run

The installer runs `aitt setup` for you; run it again any time to change something (it is safe to re-run). It walks
through:

1. **Data folder**: default `~/AITaskTracking` (`%USERPROFILE%\AITaskTracking` on Windows). An existing folder is kept as it is.
2. **First project**, e.g. your team's name.
3. **Backup** to a new private GitHub repo (optional).
4. **`aitt` on your PATH**: links `~/.local/bin/aitt` on macOS (prints the `~/.zshrc` line if needed), or adds
   `%LOCALAPPDATA%\AI Task Tracking\bin` to User `PATH` on Windows (no symlinks or Admin required).
5. **Claude Code**: registers the `ai-task-tracking` MCP server at user scope (every repo gets it).
6. **Other agent tools** it finds: see [Use with other agent tools](#use-with-other-agent-tools).
7. **Agent skill** in `~/.claude/skills/ai-task-tracking`, and optionally one line in `~/.claude/CLAUDE.md`.

Every step has a flag (`aitt setup --help`): `--home <dir>`, `--project <name>`, `--backup <owner/name>` /
`--no-backup`, `--no-link`, `--no-mcp`, `--no-skill`, `--connect codex,cursor` / `--no-connect`,
`--claude-md` / `--no-claude-md`, `--binary <path>`, `--yes`. All flags:
[the CLI reference](site/src/content/docs/reference/cli.md).

## Daily use

- **Menu bar / system tray.** The AI Task Tracking icon: Open AI Task Tracking, New Issue, Quick Capture…, the engine
  and backup status, Back Up Now, Settings… (⌘, / Ctrl+,), Help, Launch at Login, Quit. It also lists the issues that
  need you (Settings can hide them).
- **Dock / taskbar.** The app shows in the Dock (macOS) or taskbar (Windows) by default (Settings ▸ Show in the
  Dock / Show in the taskbar). Clicking it opens the window; turning it off keeps the app in the menu bar or tray only.
- **Shortcuts (system-wide).** macOS: ⌥⌘I opens the window (or ⌃⌥⌘I, ⌥⌘T); ⌥⌘N opens Quick Capture (or ⌃⌥⌘N, ⌥⇧⌘N).
  Windows: `Ctrl+Alt+I` opens the window (or `Ctrl+Shift+Alt+I`, `Ctrl+Alt+T`); `Ctrl+Alt+N` opens Quick Capture
  (or `Ctrl+Shift+Alt+N`, `Ctrl+Alt+C`). Pick one or turn them off in Settings.
- **In the window.** **Home** is a daily overview: today's summary, then *Needs you* first (issues waiting for your
  decision or review, each with what it asks and how long it has waited, until you reply: an answered issue goes to
  agents first in `whats_next`; work that has stalled: idle in In Progress
  for a day, or reopened again and again, tuned under `stalled:` in `config.yml`; and work whose linked PR's checks
  fail), *In progress*, *Ready next* with *Blocked work* as dependency chains, and Agent activity beside them (today's
  counts, the live session and what it is working on, what finished, and Session details with a card per agent
  session; see [Home](site/src/content/docs/use/daily-use.md#in-the-window)). All issues, projects and saved views are
  in the sidebar. Four useful views come with the app (Active by Project, Unblock First, High
  Priority, Shipped This Week), yours to change or delete. Keys: `c` new issue, `/` or ⌘K / `Ctrl+K` search, `g h` Home, `g i` all issues, ⌘[ / ⌘] (`Alt+←` / `Alt+→` on Windows) back and
  forward (also the ← → buttons at the top of the sidebar, beside ⌂ Home), ⌘\ (`Ctrl+\` on Windows) collapses the sidebar to icons and
  back.
- **Projects, epics and sub-issues.** A project page is one header, a summary line (description, a chip per
  milestone that filters the list, documents) and its issues. Lists draw sub-issues as a tree under their parent, with
  a chevron to fold it; an epic's page shows how many steps sit in each status, what blocks each one and which is
  next, and a step's page says where it sits ("2 of 3 in Epic: New pricing page") with the steps before and after.

  ![A project page: the header, the summary line with a milestone chip, and its issues grouped by status, a step nested under its epic](site/src/assets/screenshots/project.png)
- **Changing several issues at once.** Tick rows in a list or cards on a board (shift-click for a range, a group's
  box for the group, ⌘A for all, or `j` `k` and `x` from the keyboard; a selected epic offers its sub-issues) and set
  their status, priority, labels, parent, milestone or project in one step.
  See [Changing several issues at once](site/src/content/docs/use/daily-use.md#changing-several-issues-at-once).
- **A parent and its sub-issues close together.** Canceling an epic cancels its open sub-issues; marking it Done
  asks to close them with it; closing the last open sub-issue closes the epic. Agents follow the same rule.
  See [Closing a parent and its sub-issues](site/src/content/docs/use/daily-use.md#closing-a-parent-and-its-sub-issues).
- **CI status.** Issues that link a GitHub PR show its state and checks (fetched in the background with your `gh`):
  a badge on the issue page, a dot on rows, and failing checks in Needs you. Without `gh` nothing shows.
- **Themes.** Graphite (the default), Dark, Light, Match system, Midnight, Plum, Paper and High contrast, or your own theme file
  (`themes/<name>.yml` in the data folder). Pick one in Settings ▸ Appearance or with ⌘K / `Ctrl+K` ▸ "Theme: …"; the browser and the
  app window switch together. See [Themes](site/src/content/docs/guides/themes.md).
- **Hidden projects.** Hide a project you don't want to see (Settings ▸ Projects, or Hide project on its page):
  it leaves the sidebar, lists, Home, search, the board and the menu bar or system tray. Its links still open it, with Unhide, and
  agents see no change. See [Hidden projects](site/src/content/docs/use/daily-use.md#hidden-projects).
- **Changes panel.** When an agent worked on a branch, **Changes** in the issue header shows that branch's diff
  against its base (commits, the files by folder, a numbered diff per file) and the screenshots the agent attached,
  next to the comment box. On an epic it covers each sub-issue's branch too.
  It reads the repo on this machine; when the repo isn't here, it shows the linked GitHub PR's diff (with your `gh`).
  See [Reviewing an agent's changes](site/src/content/docs/use/daily-use.md#reviewing-an-agents-changes).

  ![The Changes panel beside an issue: tabs for its two branches, two commits, the changed files by folder, and each file's diff with line numbers](site/src/assets/screenshots/changes.png)
- **Attempts and handoff.** The issue page counts the agent sessions that worked on an issue ("3 attempts · 2
  tools"); when an agent opens In Progress work, `get_issue` leads with where the last session stopped.
- **Settings**: a page in the main window (the gear in the sidebar, or ⌘, / `Ctrl+,` in the app) with tabs for General, Appearance,
  Notifications, Projects, Shortcuts and Backup. The theme and hidden projects work in the app and in a browser; the
  rest is stored by the app, so a browser shows it as "Only in the app". With the engine down, ⌘, / `Ctrl+,` opens a small window
  with Launch at login and how to get the engine back. On the page: launch at login; show in the Dock / taskbar; show Needs-you issues in the menu; show stalled work in
  Needs you (the badge/count, menu and notifications); show CI status; the theme; hidden projects; notify me about agent activity, and for which events: an agent needs you, finishes an issue, or creates one (off by default); the two
  shortcuts; back up to GitHub before quitting. Every setting and its default:
  [the Settings reference](site/src/content/docs/reference/settings.md).
- **Docs.** The app serves these docs at `http://127.0.0.1:7477/docs/`: Docs in the sidebar, Help in the menus
  (⌘?), or `aitt docs` from a terminal.
- **Links.** Agents print issues as `[ATT-1 Title](http://127.0.0.1:7477/#/issue/ATT-1) · aitt://issue/ATT-1`.
  The `aitt://` link opens the app; from a terminal, `aitt open ATT-1` (or a project slug, or either link) does the
  same, falling back to the browser when the app isn't installed.

## Using with Claude Code

Setup gives Claude Code three things:

- the **MCP server** `ai-task-tracking` (tools `mcp__ai-task-tracking__save_issue`, `whats_next`, `get_tree`, …),
  registered at user scope; `claude mcp get ai-task-tracking` shows it;
- the **`ai-task-tracking` skill**, which teaches the workflow (orient, search before creating, epics with steps,
  hand back, finish with a comment);
- the **rules**: the data folder's `AGENTS.md`, which the MCP server sends as its instructions when a session
  starts. Edit it to change what every agent is told (labels, projects, conventions).

**Restart Claude Code sessions after setup** (exit and run `claude` again): a session only loads MCP servers when it
starts. Then ask, for example, "what's next?" or "plan this as an epic with steps". More detail:
[docs/setup/agent-usage.md](docs/setup/agent-usage.md).

## Use with other agent tools

AI Task Tracking is an MCP server, so any MCP-capable agent tool on your computer can use it. `aitt setup` finds the tools
you have and offers to connect them; `aitt setup --connect codex,cursor` does it without questions (tool names:
`codex`, `chatgpt`, `cursor`, `vscode`, `windsurf`, `gemini`, `claude-desktop`). Every tool gets the same server, named
`ai-task-tracking`, running `<app>/Contents/Resources/aitt mcp` (macOS) or `%LOCALAPPDATA%\AI Task Tracking\bin\aitt.exe mcp`
(Windows) with `AITT_HOME` set to your data folder.

Setup edits each config file carefully: other servers and settings stay as they are, the file is backed up first
(`<file>.bak-aitt-<timestamp>`), running setup again changes nothing, and an `ai-task-tracking` entry that isn't this
app is left alone. Updating an existing entry of this app's sets only `command`, `args` (and `type` where the tool
requires it) and `env.AITT_HOME`; any other key or env var you added (`enabled`, `cwd`, …) stays where it is.
Uninstalling removes only what setup added (our whole entry).

| Tool | Config file setup writes | Server entry | Agent instructions |
|---|---|---|---|
| Claude Code | `claude mcp add -s user` | `ai-task-tracking` | The `ai-task-tracking` skill and the server's MCP instructions |
| Codex CLI | `~/.codex/config.toml` (`$CODEX_HOME` if set) | `[mcp_servers.ai-task-tracking]` | A marked block in `~/.codex/AGENTS.md` |
| ChatGPT desktop (Work only) | `~/.codex/config.toml`, never `$CODEX_HOME` | `[mcp_servers.ai-task-tracking]` | The Codex block in `~/.codex/AGENTS.md` |
| Cursor | `~/.cursor/mcp.json` | `mcpServers` (`type: "stdio"`) | Per repo: `aitt guidance --cursor > .cursor/rules/ai-task-tracking.mdc` |
| VS Code (Copilot agent mode) | `~/Library/Application Support/Code/User/mcp.json` (macOS), `%APPDATA%\Code\User\mcp.json` (Windows) | `servers` (`type: "stdio"`) | Per repo: add `aitt guidance` to `.github/copilot-instructions.md` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` | `mcpServers` | Add `aitt guidance` to your Windsurf rules |
| Gemini CLI | `~/.gemini/settings.json` | `mcpServers` | A marked block in `~/.gemini/GEMINI.md` |
| Claude Desktop | `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS), `%APPDATA%\Claude\claude_desktop_config.json` or Store MSIX path (Windows) | `mcpServers` | Add `aitt guidance` to a Claude project's instructions |

ChatGPT desktop runs MCP servers only through its bundled Codex agent, and its writes are recorded as client `codex`. Regular ChatGPT
chats don't get these tools (ChatGPT says "tools aren't exposed in this session"): switch ChatGPT to
**Work** and use the tracker there, not in a plain chat. That agent reads `~/.codex/config.toml`, always that path, because the app
doesn't see a shell's `$CODEX_HOME`. Setup detects the app (`/Applications/ChatGPT.app` or
`~/Library/Application Support/com.openai.chat` on macOS; `%LOCALAPPDATA%\Packages\OpenAI.ChatGPT-Desktop_*` on Windows)
and writes that file once, together with Codex when they share it; with `$CODEX_HOME` set elsewhere, `--connect codex,chatgpt`
writes both files. To add it by hand instead: Settings → Plugins → MCPs → Add, STDIO, with command pointing to the
installed `aitt` (`aitt.exe` on Windows), args `mcp`, env `AITT_HOME` set to your data folder, and optionally a working
directory, which sets the default project.

Restart a tool after connecting it. Known limits: only Claude Code is known to show the server's MCP instructions to
the model, which is why setup also writes the guidance where a tool has a global instructions file; config files with
comments (JSONC) are left alone (add the entry by hand). Details, official docs links, how the repo of each write is
worked out, and the other limits: [docs/setup/other-agent-tools.md](docs/setup/other-agent-tools.md).

## Backup

The data folder is a git repo. The app commits every change a couple of seconds after it happens. With a backup
repo (setup step 3, or `aitt setup --backup <owner/name>`), it also pushes five minutes after the last change, on Back Up Now, and
before quitting (Settings ▸ Back up to GitHub before quitting). The menu shows the backup status (backed up, changes waiting, or a problem).

To restore on another computer: clone the backup repo, then install with the clone as the data folder:
`git clone <backup repo> ~/AITaskTracking`, then run the installer with `AITT_HOME=~/AITaskTracking` (macOS) or
`-Home "$env:USERPROFILE\AITaskTracking"` (Windows).

## Bringing issues over from another tool

There is no built-in importer. Instead, your own AI agent moves the issues: export them from the old tool (CSV,
JSON, an API, or that tool's MCP server) and ask the agent to bring them over. The
[Data model and importing](site/src/content/docs/use/data-model.md) guide tells it everything it needs: the folder
layout, the issue file format, `config.yml`, and the safe way to import (`save_issues` in batches while the app runs,
or writing the files directly with the app stopped). Point the agent at that page, or at the repo's `AGENTS.md`,
which links it.

## Upgrade

Run the install command again (`install.sh` on macOS; `install.ps1` or the new setup `.exe` on Windows). It checks that
the new build runs, quits the app, replaces it and runs setup; your data folder and settings stay, Launch at Login is
left as you set it, and the app is reopened only if it was running. If the swap fails or is interrupted, the old app
goes back in place. Only one install runs at a time in a folder. `--version <tag>` (`-Version <tag>` on Windows)
installs a specific release. Restart agent sessions afterwards.

## Uninstall

**macOS:**

```sh
curl -fsSL https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/uninstall.sh | bash
```

**Windows (PowerShell):**

```powershell
irm https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/uninstall.ps1 | iex
```

You can also uninstall on Windows from **Settings ▸ Apps ▸ Installed apps**, or run `aitt uninstall [--yes]` on either
OS. Pass `--yes` (`-Yes` on Windows) to skip the prompt. It quits the app, then removes the app, its autostart/login
entry, the MCP entries (Claude Code and other agent tools), and the `PATH` link or entry for *this* app. The agent skill
and the `CLAUDE.md` line go too, unless another install stays registered. `AITT_APP_DIR=<dir>` (`-AppDir <dir>`) picks
an app installed elsewhere. **Your data folder is kept**; the output says where it is so you can delete it yourself.

## Troubleshooting

| Problem | Fix |
|---|---|
| Menu shows "Another engine is using port 7477" | Another copy of the engine (e.g. a terminal `aitt serve`) holds the port. Stop it, or set a different `port:` in the data folder's `config.yml` and restart the app. |
| A tool says "AI Task Tracking isn't running" | Open the app from the menu bar, Launchpad or `open -a "AI Task Tracking"` (macOS), or from the Start Menu or system tray (Windows). Settings ▸ Launch at login keeps it running. |
| No `ai-task-tracking` tools in a Claude Code session | Restart the session. `claude mcp get ai-task-tracking` shows the entry; a project-scope entry with the same name hides the user-scope one. Run `aitt setup` if it's missing. |
| Installer can't reach GitHub | Check that `raw.githubusercontent.com` is reachable (a proxy or firewall may block it), then run the installer again. |
| Backup fails | `gh auth status`; the backup repo must exist and your account must be able to push to it. Back Up Now retries. |
| Gatekeeper (macOS) or SmartScreen (Windows) warning | On macOS, re-run `install.sh` (it verifies `.sha256`, signature and notarization). On Windows, early releases are unsigned: click **More info ▸ Run anyway** on the SmartScreen prompt. |
| `aitt` not found in terminal | macOS: add `export PATH="$HOME/.local/bin:$PATH"` to `~/.zshrc`. Windows: open a new terminal so the updated User `PATH` (`%LOCALAPPDATA%\AI Task Tracking\bin`) loads. |

## Where your data lives

- **Data folder** (default `~/AITaskTracking` on macOS, `%USERPROFILE%\AITaskTracking` on Windows):
  `config.yml` (port, statuses, which statuses and labels count as *Needs you* under `needsYou:`, when work counts
  as stalled under `stalled:`, repo → project mapping under `workspaces:`), `labels.yml`, `AGENTS.md` (the rules
  agents get), `projects/<slug>/project.md` and `projects/<slug>/issues/*.md`, `views/`, `themes/` (your own themes). Plain text, a git
  repo; you can read and edit it with any editor, and the app picks up changes. The file format:
  [Data model and importing](site/src/content/docs/use/data-model.md).
- **App & CLI**:
  - macOS: `~/Applications/AI Task Tracking.app`; CLI link `~/.local/bin/aitt`.
  - Windows: `%LOCALAPPDATA%\AI Task Tracking\AITaskTracking.exe`; CLI `%LOCALAPPDATA%\AI Task Tracking\bin\aitt.exe` (on User `PATH`).
- **App settings**:
  - macOS: `defaults read io.github.altoption.ai-task-tracking`.
  - Windows: `%LOCALAPPDATA%\AI Task Tracking\settings.json` (engine log in `logs\engine.log`).
- **Agent configs**: the files in the table above, plus `~/.claude/skills/ai-task-tracking`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/setup/development.md](docs/setup/development.md).

## License

[MIT](LICENSE) © 2026 Nick Tulip
