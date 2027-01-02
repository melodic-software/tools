import type { EtagCachePort } from "./etag-cache.ts";
import type { RateLimitGatePort } from "./rate-limit-gate.ts";
import type { HeadroomSnapshotStore } from "./rate-limit-headroom.ts";
import type { WritePacerPort } from "./write-pacer.ts";

interface ExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly notStarted?: boolean | undefined;
  readonly timedOut?: boolean | undefined;
  readonly aborted?: boolean | undefined;
}

export interface ExecPort {
  execFile(
    command: string,
    args: readonly string[],
    options: { readonly timeoutMs: number; readonly signal?: AbortSignal | undefined },
  ): Promise<ExecResult>;
}

export interface ClockPort {
  now(): number;
  /** Rejects with an `ABORTED` error when `signal` aborts. */
  sleep(ms: number, signal?: AbortSignal | undefined): Promise<void>;
}

export interface GhRunner {
  readonly exec: ExecPort;
  readonly gh: string;
  readonly timeoutMs: number;
  readonly etagCache?: EtagCachePort | undefined;
  readonly rateLimitGate?: RateLimitGatePort | undefined;
  readonly writePacer?: WritePacerPort | undefined;
  readonly headroomStore?: HeadroomSnapshotStore | undefined;
  runGh(
    args: readonly string[],
    opts?: { readonly timeoutMs?: number | undefined; readonly signal?: AbortSignal | undefined },
  ): Promise<string>;
}
