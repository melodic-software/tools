---
name: host-inspect
description: "Read-only, pull-on-demand host health, redacted process, Git workspace, host hygiene, and host tool inspection across local, SSH, and WSL targets."
---

# Host inspection

Keep inspection strictly on demand, with zero background polling and no resident
daemons on remote hosts.

## Choose a probe

1. Call `host_inspect_list_targets` first to confirm the target, transport and
   OS; request a live reachability check only when needed. If a remote host is
   missing, check `HOST_INSPECT_CONFIG`, else `~/.config/host-inspect/targets.json`
   (when both are absent, only the local host is listed). Never substitute the
   local host for a missing target.
2. Call `host_inspect_get_health` for a snapshot (omit `target` for a fleet
   check). Report offline or sleeping hosts separately and continue with
   reachable ones.
3. Follow up only where needed with `host_inspect_get_active_processes`,
   `host_inspect_get_git_workspaces` (local Git state only; no network fetch),
   or `host_inspect_get_hygiene`.
4. Call `host_inspect_get_host_tools` to discover the CLI tools that a host
   declares for agents, and when to use each, instead of assuming a command or
   path.

## Protect hosts and private data

- Use these fixed, read-only probes instead of falling back to arbitrary shell
  or SSH commands.
- Keep process arguments, environment variables, and scheduled task action
  commands unexposed.
