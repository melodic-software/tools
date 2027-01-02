import type { TargetConfig } from "../core/config-types.ts";
import {
  HOST_TOOLS_MARKER,
  type HostToolsResult,
  offlineHostTools,
  parseHostTools,
} from "../core/host-tools-parse.ts";
import { withRunningOs } from "./config-loader.ts";
import {
  type ExecPort,
  type ExecResult,
  execFailed,
  formatExecError,
  nodeExecPort,
} from "./exec.ts";
import { runPowerShellProbe, runRemotePosixProbe, shellSingleQuote } from "./remote-exec.ts";

export interface ProbeHostToolsOptions {
  readonly exec?: ExecPort | undefined;
}

const POSIX_SCRIPT = [
  'd="$XDG_CONFIG_HOME"; [ -n "$d" ] || d="$HOME/.config"',
  'f="$d/agents/host-tools.json"',
  `if [ ! -e "$f" ]; then echo "${HOST_TOOLS_MARKER} missing"`,
  `elif [ -f "$f" ] && [ -r "$f" ]; then echo "${HOST_TOOLS_MARKER} present"; base64 < "$f"`,
  `else echo "${HOST_TOOLS_MARKER} unreadable"; fi`,
].join("; ");

const WINDOWS_SCRIPT = `
$ProgressPreference = 'SilentlyContinue'
$ErrorActionPreference = 'Stop'
try {
  $path = Join-Path -Path $env:USERPROFILE -ChildPath '.config\\agents\\host-tools.json'
  if (Test-Path -LiteralPath $path) {
    $content = [Convert]::ToBase64String([IO.File]::ReadAllBytes($path))
    Write-Output '${HOST_TOOLS_MARKER} present'
    Write-Output $content
  } else {
    Write-Output '${HOST_TOOLS_MARKER} missing'
  }
} catch {
  Write-Output '${HOST_TOOLS_MARKER} unreadable'
}
`.trim();

async function execHostToolsProbe(target: TargetConfig, exec: ExecPort): Promise<ExecResult> {
  if (target.transport === "wsl-interop" || target.os === "windows") {
    return await runPowerShellProbe(exec, target, WINDOWS_SCRIPT);
  }
  if (target.transport === "local") {
    return await exec.execFile("sh", ["-c", POSIX_SCRIPT], { timeoutMs: target.timeoutMs });
  }
  return await runRemotePosixProbe(exec, target, `sh -c ${shellSingleQuote(POSIX_SCRIPT)}`);
}

export async function probeHostTools(
  configured: TargetConfig,
  options: ProbeHostToolsOptions = {},
): Promise<HostToolsResult> {
  const target = withRunningOs(configured);
  const startedAt = Date.now();
  try {
    const res = await execHostToolsProbe(target, options.exec ?? nodeExecPort);
    const durationMs = Date.now() - startedAt;
    return execFailed(res)
      ? offlineHostTools(target, durationMs, formatExecError(res))
      : parseHostTools(target, res.stdout, durationMs);
  } catch (error) {
    return offlineHostTools(
      target,
      Date.now() - startedAt,
      `Failed to read host tool manifest: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
