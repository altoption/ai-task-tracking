---
title: Where data lives
description: The data folder, the app, its settings and the agent configs.
sidebar:
  order: 4
---

## Data folder

Default `~/AITaskTracking` on macOS, `%USERPROFILE%\AITaskTracking` on Windows. Plain text and a git repo: you can read
and edit it with any editor, and the app picks up changes. Every file and key is described in
[Data model and importing](/docs/use/data-model/).

| Path | What |
|---|---|
| `config.yml` | port, statuses, which statuses and labels count as *Needs you* (`needsYou:`), when work counts as stalled (`stalled:`), CI status of linked PRs (`ci:`), repo → project mapping (`workspaces:`) |
| `labels.yml` | labels |
| `AGENTS.md` | the rules agents get; see [Agent rules](/docs/guides/agent-rules/) |
| `projects/<slug>/project.md` | a project |
| `projects/<slug>/issues/*.md` | its issues |
| `views/` | saved views, one `<slug>.yml` each; `.default-views-offered` lists the [default views](/docs/use/daily-use/#in-the-window) already offered, so a deleted one stays deleted |
| `themes/` | your own themes, one `<name>.yml` each (optional; see [Themes](/docs/guides/themes/)) |
| `.tracker/` | this computer's caches, never backed up (git-ignored): the activity log `events.jsonl`, the PR CI status `ci.json`, and learned agent repo folders `repos.json` |

## App and CLI

| | macOS | Windows |
|---|---|---|
| App | `~/Applications/AI Task Tracking.app` | `%LOCALAPPDATA%\AI Task Tracking\AITaskTracking.exe` |
| CLI | `~/.local/bin/aitt` (symlink into the app) | `%LOCALAPPDATA%\AI Task Tracking\bin\aitt.exe` (added to User `PATH`) |
| App settings | `defaults read io.github.altoption.ai-task-tracking` | `%LOCALAPPDATA%\AI Task Tracking\settings.json` |
| Engine logs | macOS unified log | `%LOCALAPPDATA%\AI Task Tracking\logs\engine.log` |

## Agent configs

The files in the [per-tool table](/docs/use/agent-tools/#other-agent-tools), plus `~/.claude/skills/ai-task-tracking`
(`%USERPROFILE%\.claude\skills\ai-task-tracking` on Windows).
