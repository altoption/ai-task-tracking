---
title: Install
description: Requirements, macOS and Windows installers, options, and installing from a clone.
sidebar:
  order: 1
---

## Requirements

| | |
|---|---|
| macOS | 13 (Ventura) or later, Apple Silicon or Intel |
| Windows | Windows 10 or 11 (`x64`) with Microsoft Edge WebView2 Runtime (built into Windows 11; the installer checks for it) |
| To build from source | Only needed when no release is available, verification fails, or with `--from-source` / `-FromSource`. **macOS:** Xcode Command Line Tools and Bun 1.4+. **Windows:** Rust stable, Visual Studio Build Tools (C++ workload), Bun 1.4+, and `tauri-cli` v2. The build embeds these docs; if the docs fail to build, the installer warns and installs the app without them. |
| Backup (optional) | `gh` signed in to the GitHub account that will own the private backup repo |
| CI status (optional) | `gh` signed in with read access to the repos whose PRs your issues link. Without it, issues simply show no [CI status](/docs/use/daily-use/#ci-status-on-pull-requests). |

## One-line install

### macOS

```sh
curl -fsSL https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/install.sh | bash
```

The installer checks your Mac, shows what it will do and asks once. It installs the latest notarized release into
`~/Applications` (checking `.sha256`, signature and notarization first, and building from source if any check fails or
there is no release), links `~/.local/bin/aitt`, runs [`aitt setup`](/docs/start/first-run/) and, on a first install,
opens the app and turns on Launch at Login. The new app is prepared next to the old one, run once to check it works,
and swapped in only then, so a failed download or build leaves the installed app as it was. If the swap fails or is
interrupted, the old app goes back in place, and an app that was running is reopened. Only one install runs at a time
in a folder; a second one stops and names the lock, and a lock left by a crashed run is taken over.

### Windows 10/11 (x64)

Download and run `AI-Task-Tracking-<version>-windows-x64-setup.exe` from
[GitHub Releases](https://github.com/altoption/ai-task-tracking/releases/latest) (installs per-user into
`%LOCALAPPDATA%\AI Task Tracking` with no Admin/UAC prompt), or install from PowerShell:

```powershell
irm https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/install.ps1 | iex
```

:::note[Unsigned initial Windows builds]
Early Windows releases are unsigned, so Windows SmartScreen shows an "Unknown publisher" prompt on first launch of the
setup `.exe` or `AITaskTracking.exe`. Click **More info ▸ Run anyway** to proceed.
:::

`install.ps1` checks Windows, WebView2 Runtime, and installed tools, shows its plan, and asks once. It downloads
`AI-Task-Tracking-<version>-windows-x64.zip`, checks its `.sha256`, stages and swaps it into
`%LOCALAPPDATA%\AI Task Tracking`, adds `<AppDir>\bin` to User `PATH`, registers `aitt://`, adds a Start Menu shortcut
and Add/Remove Programs entry, runs [`aitt setup`](/docs/start/first-run/), and on a first install opens the app.

## Options

### macOS (`install.sh`)

Pass options after `bash -s --` when piped, e.g. `… | bash -s -- --yes`:

| Option | |
|---|---|
| `--yes`, `-y` | no questions; take the defaults |
| `--dry-run` | only show what was found and what would happen |
| `--from-source` | build from source even when a release is available |
| `--version <tag>` | that release (or source tag) instead of the latest, e.g. `v0.2.0` |
| `--no-launch` | don't open the app, at the end or after a failure |
| `--connect <tools>` | connect these other agent tools, comma-separated (as in `aitt setup --connect`) |
| `--help` | the options and environment (also works piped: `… \| bash -s -- --help`) |

### Windows (`install.ps1`)

Pass options when piped via a scriptblock:

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/install.ps1))) -Yes -Connect codex,cursor
```

| Option | |
|---|---|
| `-Yes` | no questions; take the defaults |
| `-DryRun` | only show what was found and what would happen |
| `-FromSource` | build from source even when a release is available |
| `-Version <tag>` | that release (or source tag) instead of the latest, e.g. `v0.2.0` |
| `-NoLaunch` | don't open the app, at the end or after a failure |
| `-Connect <tools>` | connect these other agent tools, comma-separated (as in `aitt setup --connect`) |
| `-AppDir <dir>` | where the app goes (default `%LOCALAPPDATA%\AI Task Tracking`; any other folder is a scratch install) |
| `-Home <dir>` | data folder (default: the one the app already uses, else asked; `%USERPROFILE%\AITaskTracking`) |
| `-Help` | the options and environment |

All installer flags: [Installer flags](/docs/reference/installers/).

## Environment

- `AITT_HOME=<dir>` sets the data folder (overridden by `-Home` on Windows; default `~/AITaskTracking` on macOS or
  `%USERPROFILE%\AITaskTracking` on Windows).
- `AITT_APP_DIR=<dir>` sets the install folder (overridden by `-AppDir` on Windows). Any folder other than
  `~/Applications` or `/Applications` (macOS) or `%LOCALAPPDATA%\AI Task Tracking` (Windows) is a *scratch install*:
  no OS registration, no `PATH` change, no app settings written, no Claude Code entry, and no other agent tools unless
  `--connect` / `-Connect` names them.

## From source

From a clone of the repo, run the installer for your OS:

```sh
# macOS
git clone https://github.com/altoption/ai-task-tracking.git && cd ai-task-tracking
./install.sh
```

```powershell
# Windows
git clone https://github.com/altoption/ai-task-tracking.git; Set-Location ai-task-tracking
.\install.ps1
```

Both take the same options and build that checkout when no release is used (or with `--from-source` / `-FromSource`).

Next: [First run](/docs/start/first-run/).
