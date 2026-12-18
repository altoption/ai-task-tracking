---
title: Uninstall
description: Remove the app and its agent connections; your data folder is kept.
sidebar:
  order: 2
---

## macOS

```sh
curl -fsSL https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/uninstall.sh | bash
```

Use `bash -s -- --yes` instead of `bash` to skip the prompt. From a clone, `./uninstall.sh [--yes]`; or run
`aitt uninstall [--yes]` directly. `AITT_APP_DIR=<dir>` picks an app installed elsewhere.

## Windows

```powershell
irm https://raw.githubusercontent.com/altoption/ai-task-tracking/HEAD/uninstall.ps1 | iex
```

Pass `-Yes` to skip the prompt (`& ([scriptblock]::Create((irm …))) -Yes`), or uninstall from **Settings ▸ Apps ▸
Installed apps**. From a clone, `.\uninstall.ps1 [-Yes] [-AppDir <dir>]`; or run `aitt uninstall [--yes]` directly.
`AITT_APP_DIR=<dir>` or `-AppDir <dir>` picks an app installed elsewhere.

## What is removed

It quits the app, then removes:

- the app and its autostart / login entry (plus Start Menu shortcut, Add/Remove Programs entry, and `aitt://` handler on Windows);
- the MCP entries (Claude Code and other agent tools) and the `PATH` link (`~/.local/bin/aitt`) or User `PATH` entry that run *this* app;
- the agent skill and the `CLAUDE.md` line, unless another install of AI Task Tracking stays registered.

:::note[Your data folder is kept]
The output says where it is so you can delete it yourself.
:::
