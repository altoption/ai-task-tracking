---
title: Upgrade
description: Upgrading is running the installer again.
sidebar:
  order: 1
---

Run the [install command](/docs/start/install/#one-line-install) again (`install.sh` on macOS, or `install.ps1` / the
new setup `.exe` on Windows).

It checks that the new build runs, quits the running app from that folder, swaps in the new version, and runs setup;
your data folder and settings stay, Launch at Login is left as you set it, and the app reopens only if it was running.
If the swap fails or is interrupted, the old app goes back in place. `--version <tag>` (`-Version <tag>` on Windows)
installs a specific release.

Restart agent sessions afterwards.
