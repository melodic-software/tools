# `@melodic-software/cloud-agent-mcp`

Starts, checks and cancels agents that run in GitHub Actions. A JSON CLI (`cloud-agent`) and an MCP stdio server (`cloud-agent-mcp`) share one core (`src/core.ts`). To wait for a run or its pull request, use [`github-wait`](../github-wait/README.md). To read artifacts, use the [GitHub CLI](#reading-artifacts). Read-only by default; dispatch/cancel requires `--allow-dispatch` (`CLOUD_AGENT_DISPATCH_ENABLED=true`) and irreversible run deletion requires `--allow-delete` (`CLOUD_AGENT_DELETE_ENABLED=true`, plus `--confirm` on the CLI). Both opt-ins require ADR 0008 interactive approval. Run `cloud-agent --help` for CLI usage and exit codes.

## Prerequisites

- **Standard `gh` CLI** (authenticated): required for workflow dispatch, issue/PR/run status, native Sub-Issues GraphQL mutations, and run cancel/delete.

## Configuration

Set `CLOUD_AGENT_CONFIG=/var/configs/cloud-agent.json` (or place a file at `$XDG_CONFIG_HOME/cloud-agent/config.json` / `~/.config/cloud-agent/config.json`):

```json
{
  "repositories": ["acme/demo-app", "acme/platform-infra"],
  "allowedWorkflows": ["on-ad-hoc-agent.yml", "on-command-label.yml"],
  "consoleUrl": "http://127.0.0.1:43110",
  "consoleWriteRouting": "direct-github",
  "consoleProbeTimeoutMs": 1500,
  "ghCommand": "gh",
  "defaultTimeoutMs": 30000,
  "readonlyRun": {
    "workflow": "on-ad-hoc-agent.yml",
    "capability": "custom"
  },
  "verifyRun": {
    "workflow": "on-ad-hoc-agent.yml",
    "capability": "custom"
  },
  "draftPrRun": {
    "workflow": "on-ad-hoc-agent.yml",
    "capability": "custom"
  },
  "repoPolicyCommand": ["gh", "preflight", "policy", "--capability", "ad-hoc-agent", "-R"],
  "rateLimitHeadroomFloor": 500,
  "publicStartsEnabled": false
}
```

- `allowedWorkflows` defaults to `[]` (fail-closed) when omitted or set to `[]`, gating explicit workflow dispatches (`dispatch` and `delegate --workflow`). `delegate --trigger-label` applies repository labels to the created issue. `allowedWorkflows` does not cover them, but the admission rules in [Admission & Refusals](#admission--refusals) do.
- `consoleUrl` is optional and restricted to loopback origins (`127.0.0.1`, `localhost`, `[::1]`) with no embedded credentials. By default (`consoleWriteRouting: "direct-github"`), workflow dispatch and run cancellation/deletion run directly through `gh`, and the console is not used. Set `consoleWriteRouting: "console-first"` to route writes through the console with automatic `gh` fallback on unreachable or pre-dispatch failures; `consoleProbeTimeoutMs` (250–10000, default 1500) caps the `/api/session` probe timeout.
- `readonlyRun`, `verifyRun`, `draftPrRun`, `repoPolicyCommand`, `rateLimitHeadroomFloor`, and `publicStartsEnabled` are described under [Starting runs](#starting-runs).
- An unknown top-level key gives a warning on stderr. An unknown key inside `readonlyRun`, `verifyRun`, or `draftPrRun` is an error.
- The MCP server reads the config once, at startup. Restart it after a change. The CLI reads it on every call.
- When no config file exists at the default path, the server starts cleanly with an empty allowlist (all repo-scoped calls fail closed). If an explicit `CLOUD_AGENT_CONFIG` or `--config` path is missing or invalid, startup fails immediately.

## Starting runs

Three tools start a cloud agent using a closed set of server-fixed modes. Neither callers nor configuration can supply arbitrary mode names.

| Tool                       | CLI              | Mode sent  | Shell / Permissions                  | Setting that enables it |
| -------------------------- | ---------------- | ---------- | ------------------------------------ | ----------------------- |
| `start_readonly_cloud_run` | `start-readonly` | `readonly` | No shell; read-only research/review  | `readonlyRun`           |
| `start_verify_cloud_run`   | `start-verify`   | `verify`   | Sandboxed shell; report-only checks  | `verifyRun`             |
| `start_draft_pr_cloud_run` | `start-draft-pr` | `draft-pr` | Sandboxed shell; opens a draft PR    | `draftPrRun`            |

All three take `repository`, `title` (`--title`), `task` (1 to 4,000 characters), optional `contextRepos`, and optional `branch` (`--branch`). `title` names the task in the imperative mood, in one line of at most 60 characters, such as "Find all dead links". It is sent as the workflow input `task_title`. `branch` names a branch of the same repository and is sent as the workflow input `base_branch`. A read-only or verify run inspects that branch; a draft pull request starts from it and targets it. Without it, all three use the default branch. A branch of a fork, a full ref, a pull request ref, or a commit SHA does not work, nor does a name with characters outside letters, digits, `.`, `_`, `/`, and `-`.

`start_draft_pr_cloud_run` also takes an optional `closesIssue` (`--closes-issue`): the number of an open issue of the same repository that the run completes, sent as `closes_issue`. GitHub closes an issue only from the default branch, so leave out `branch` when passing `closesIssue`. Before dispatching code changes, check workspace overlap with `gh preflight peers -R <owner>/<repo> [--files ...]`.

Every context repository must have the same owner and be listed in `repositories`. A start returns `repository`, `runId`, and `url`. If GitHub gives no run ID, it returns a `note` instead: the run did start, so do not start it again.

### Limits of these tools

**Confirm your workflow enforces sandbox and concurrency limits.** These fixed-mode starts require no per-call human approval (see [ADR 0008](../../docs/adr/0008-fail-closed-remote-writes-without-verified-harness-approval.md)); the server sends only a closed `mode` input (`readonly`, `verify`, or `draft-pr`). Before enabling `readonlyRun`, `verifyRun`, or `draftPrRun`, confirm the named workflow on `main` enforces every mode (including no pushes, pull requests, or issue mutations in `verify`) as well as workflow-level `concurrency` and per-lane CONWIP `wipLimit` ceilings. Local admission is stateless: it checks repository policy, rate-limit headroom, and cross-process backoff windows without polling active runs across the estate.

**A start sends unreviewed text out of your machine.** Task text is sent remotely without per-call human review, so prompt injection can disclose local file contents or secrets to everyone who can read the repository's logs, artifacts, and pull requests ([ADR 0008](../../docs/adr/0008-fail-closed-remote-writes-without-verified-harness-approval.md)). On a public repository, assume anyone can read them. These tools refuse public repositories unless `publicStartsEnabled` is `true`. `dispatch`, where a person approves each call, works on public repositories either way.

| Setting                                 | Default          | Meaning                                                                                           |
| --------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------- |
| `readonlyRun`, `verifyRun`, `draftPrRun`| absent: tool off | How to start each kind of fixed-mode run                                                          |
| `.workflow`                             | required         | The workflow file on the target's `main` branch. Does not need to be in `allowedWorkflows`        |
| `.capability`                           | absent: not sent | Sent as the workflow input `capability`                                                           |
| `repoPolicyCommand`                     | absent           | Command printing `repository-policy.v1` JSON. The repository slug is appended as the last argument|
| `rateLimitHeadroomFloor`                | `500`            | Minimum GitHub REST calls to keep free. `0` turns the check off                                   |
| `publicStartsEnabled`                   | `false`          | Whether fixed-mode start tools may start runs on public repositories                              |

`repoPolicyCommand` must print one JSON object conforming to `repository-policy.v1`:

```json
{
  "schemaVersion": "repository-policy.v1",
  "repository": "acme/demo-app",
  "visibility": "private",
  "crossRepositoryRead": false,
  "workflowsEnabled": true,
  "includedComputeAvailable": true,
  "changesAllowed": true
}
```

- `visibility`: must be read live or revalidated with GitHub on every call because `PUBLIC_STARTS_OFF` depends on it to prevent unapproved disclosure when a private repository becomes public.
- `workflowsEnabled`: checked on both public and private repositories (`false` denies with `WORKFLOWS_DISABLED`; `null` fails closed with `STATE_UNKNOWN`).
- `includedComputeAvailable`: checked on non-public repositories (`false` denies with `INCLUDED_COMPUTE_EXHAUSTED`; `null` fails closed with `STATE_UNKNOWN`).
- `changesAllowed`: `false` refuses `start-draft-pr` with `CHANGES_NOT_ALLOWED`; `null` defers to the cloud workflow.

Without `repoPolicyCommand`, `readonlyRun` and `verifyRun` start only on public repositories when `publicStartsEnabled` is `true` and no `contextRepos` are passed; `draftPrRun` is always refused.

### Admission & Refusals

`describe_cloud_target` (`cloud-agent describe`) evaluates admission decisions for `readonlyRun`, `verifyRun`, and `draftPrRun` and reports `rateLimits` (reusing passive headroom snapshots from `$XDG_CACHE_HOME/melodic-software/github-api/headroom-snapshot.json` when fresh, falling back to at most one `/user` call).

Refused calls start and create nothing, and classify cleanly into permanent policy denials vs. transient capacity backpressure:

- **`PolicyDenied`** (do not retry in a blind loop):
  - `NOT_ENABLED`: setting or opt-in is off
  - `WORKFLOWS_DISABLED`: workflows are disabled for this repository
  - `INCLUDED_COMPUTE_EXHAUSTED`: included plan compute for non-public repositories is exhausted
  - `PUBLIC_STARTS_OFF`: repository is public and `publicStartsEnabled` is not `true`
  - `CONTEXT_REPOSITORIES_OFF`: cross-repository read is not enabled
  - `CHANGES_NOT_ALLOWED`: repository does not allow cloud changes (`start-draft-pr`)
  - `STATE_UNKNOWN`: required repository policy or headroom state could not be read (may be caused by a transient network or policy-command error; verify connectivity or policy command health before retrying)
- **`CapacityRefused`** (transient backpressure — carries `retryAt`; await `retryAt` before retrying):
  - `RATE_LIMIT_HEADROOM_LOW`: fewer REST calls remain than `rateLimitHeadroomFloor`
  - `RATE_LIMIT_BACKOFF_ACTIVE`: cross-process GitHub API backoff window is active

## Reading artifacts

- **Run:** `gh run download <run> -R <owner>/<repo> -n <name>`. For an artifact uploaded with `archive: false`, use `gh api repos/<owner>/<repo>/actions/artifacts/<id>/zip > <file>`.
- **Issue or pull request:** `gh issue artifact` and `gh pr-artifact`.

## Multi-Harness Registration

`--read-only` states that the server changes nothing. When the config sets `readonlyRun`, `verifyRun`, or `draftPrRun`, use `--descriptor` with the output of `createCloudAgentDescriptor`. A registered server gets the start tools after the config changes and it restarts.

The default launch declares `emitsUserInteractionMeta: true` and works on every harness with dispatch and deletion disabled. For custom `command` or `args`, verify the launch before attesting either capability.

- `requiresInteractiveApproval` is always `true` with dispatch or deletion enabled. Otherwise it stays undeclared unless you set it. Use `false` only for read-only or exempt fixed-mode launches.
- `emitsUserInteractionMeta` stays undeclared unless you set it. Use `true` only if every protected tool emits the metadata.

Use `@melodic-software/harness-registrar` (`mcp-register`) — either directly or with a descriptor JSON generated by `createCloudAgentDescriptor` (`--descriptor <file|->`) — to register `cloud-agent-mcp` cleanly across harnesses with ADR 0008 write-safety enforcement. The packages are not on npm. Run the first three commands of the [setup](../../README.md) and `npm run build` first, and the commands below from the repository root.

```bash
# Antigravity (toggleable local plugin, read-only default)
node packages/harness-registrar/dist/bin.js register \
  --harness antigravity \
  --mode plugin \
  --name cloud-agent \
  --read-only \
  --env CLOUD_AGENT_CONFIG=/var/configs/cloud-agent.json \
  -- node "$PWD/servers/cloud-agent/dist/index.js"

# Claude Code (opt-in dispatch enabled; Claude Code supports interactive approval)
node packages/harness-registrar/dist/bin.js register \
  --harness claude-code \
  --scope user \
  --name cloud-agent \
  --requires-interactive-approval \
  --emits-user-interaction-meta \
  --env CLOUD_AGENT_CONFIG=/var/configs/cloud-agent.json \
  -- node "$PWD/servers/cloud-agent/dist/index.js" --allow-dispatch

# Codex (read-only default; replace --read-only with --requires-interactive-approval --unsafe-allow-unverified-write if enabling --allow-dispatch)
node packages/harness-registrar/dist/bin.js register \
  --harness codex \
  --name cloud-agent \
  --read-only \
  --env CLOUD_AGENT_CONFIG=/var/configs/cloud-agent.json \
  -- node "$PWD/servers/cloud-agent/dist/index.js"
```
