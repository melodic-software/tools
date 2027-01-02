# `@melodic-software/host-inspect-mcp`

Vendor-agnostic, pull-on-demand, strictly read-only MCP server for inspecting local, SSH-reachable, and WSL host health, redacted active processes, Git workspaces, host hygiene, and declared host tools with zero idle overhead on remote machines.

## Configuration

The server resolves its target allowlist in order:

1. Explicit `HOST_INSPECT_CONFIG` environment variable path
2. `~/.config/host-inspect/targets.json`
3. Implicit single `local` target when no config file exists

Supported transports:

- `local`: Inspects the current host directly.
- `ssh`: Inspects a remote host over non-interactive SSH (`BatchMode=yes`). Requires `sshHost`.
- `wsl-interop`: Inspects the Windows host directly from Linux WSL via `pwsh.exe` (falling back to `powershell.exe` when `powershellCommand` is not pinned) without SSH. Always targets `os: "windows"`.
- `wsl-exec`: Inspects a local Linux WSL distribution from native Windows via `wsl.exe -d <wslDistro> --exec sh -lc <cmd>` with `WSL_UTF8=1`. Requires `wslDistro` (`[A-Za-z0-9._-]+`), optionally overrides `wslCommand` (default `wsl.exe`), and always targets `os: "linux"`.

Optional target fields for elevated/cross-user remote Windows SSH accounts:

- `vhdxSearchRoots` (Windows targets only, up to 16 absolute Windows paths): Additional directories searched for `*.vhdx` files when an SSH admin account has a different `%LOCALAPPDATA%` / `HKCU:\...\Lxss` than the interactive console user.
- `allowCrossUserGitRepos` (boolean, default `false`): Opt-in support for inspecting Git repos owned by another local user. Before invoking `git`, the server validates plain `.git/config` and synthesizes an allowlisted config copy in a private temp `GIT_DIR` with per-repo `safe.directory` (never `*`).

Example `targets.json`:

```json
{
  "sshCommand": "ssh",
  "defaultTimeoutMs": 8000,
  "targets": [
    {
      "name": "workstation-local",
      "label": "Workstation",
      "transport": "local",
      "os": "linux",
      "reposRoot": "/srv/repos",
      "worktreeRoots": ["/srv/worktrees"]
    },
    {
      "name": "workstation-win",
      "label": "Workstation (Windows host)",
      "transport": "wsl-interop",
      "os": "windows",
      "reposRoot": "X:\\workspace",
      "worktreeRoots": ["X:\\worktrees"]
    },
    {
      "name": "dev-laptop-linux",
      "label": "Laptop (Linux)",
      "transport": "ssh",
      "sshHost": "dev-laptop-linux",
      "os": "linux",
      "reposRoot": "/srv/repos",
      "worktreeRoots": ["/srv/worktrees"]
    },
    {
      "name": "dev-laptop-win",
      "label": "Laptop (Windows)",
      "transport": "ssh",
      "sshHost": "dev-laptop-win",
      "os": "windows"
    }
  ]
}
```

## CLI (`host-inspect-cli`)

```bash
host-inspect-cli targets [--config <path>]
host-inspect-cli workspaces [--format preflight-v1|json] [--target <name>] \
  [--repo-slug <owner/repo>] [--skip-local] [--include-clean] [--max-repos <n>] [--timeout-ms <ms>]
host-inspect-cli host-tools [--target <name>] [--timeout-ms <ms>]
```

`--format preflight-v1` (default) emits `{ schemaVersion: "preflight.workspace-probe.v1", workspaces, failures }` and exits `0` even when individual targets are offline or capped, recording degraded targets in `failures[]`.

## Host tool manifest

A host can declare its installed CLI tools for agents in one JSON file. The MCP tool `host_inspect_get_host_tools` (optional `target`) and the command `host-inspect-cli host-tools` read it on each call and return the same `results[]`.

| Target OS | Manifest path |
| --- | --- |
| Linux, macOS | `${XDG_CONFIG_HOME:-$HOME/.config}/agents/host-tools.json` |
| Windows | `%USERPROFILE%\.config\agents\host-tools.json` |

The environment of the probe decides the path: that of the server or CLI process for `local`, and that of the login user for other transports.

```json
{
  "schema_version": "1.0",
  "tools": [
    {
      "command": "host-gate",
      "purpose": "Limits how many heavy jobs run at once.",
      "useWhen": ["Before a full build or test run"]
    }
  ]
}
```

Every field is required, `command`, `purpose` and the entries of `useWhen` are non-empty strings, and any `1.x` version is accepted. Unknown fields are ignored.

| Case | `online` | `present` | `tools` | Also returned |
| --- | --- | --- | --- | --- |
| Valid manifest | `true` | `true` | Declared tools | `schemaVersion` |
| No manifest | `true` | `false` | `[]` | |
| Unreadable, malformed or invalid manifest | `true` | `true` | `[]` | `error` |
| Target could not be probed | `false` | Omitted | `[]` | `error` |

The manifest is a declaration: the probe does not check that a command is installed.

## Security Model

- **Zero arbitrary shell execution:** Only fixed read-only host, Git, and host tool manifest probes run over an explicit target allowlist, with redacted process and Scheduled Task output (no `argv`, environment variables, or task action arguments).
- **Cross-user Windows residual risk:** Scanning untrusted cross-user working trees carries a residual Git exposure if nested `.git` pointer files inside subdirectories target a UNC path during `git status`; key-based SSH logons hold no reusable SMB credentials, and operators inspecting untrusted cross-user Windows repos should restrict outbound SMB (TCP 445) from the inspecting host.

## Registration

`createHostInspectDescriptor` sets `requiresInteractiveApproval: false` for the bundled read-only launch. Custom `command` or `args` leave both `requiresInteractiveApproval` and `emitsUserInteractionMeta` undeclared unless you attest them explicitly.

The packages are not on npm. Run the first three commands of the [setup](../../README.md) and `npm run build` first, and the command below from the repository root.

```bash
node packages/harness-registrar/dist/bin.js register \
  --harness antigravity \
  --mode plugin \
  --name host-inspect \
  --read-only \
  -- node "$PWD/servers/host-inspect/dist/index.js"
```
