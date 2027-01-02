import { mkdir, readFile, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { DiagnosticError } from "./errors.ts";
import { parseJsonRecord, resolveDefaultCachePath, writeAtomicFile0600 } from "./etag-cache.ts";
import type { ClockPort } from "./ports.ts";
import { MS_PER_SECOND } from "./time-units.ts";

export const WRITE_PACER_SCHEMA_VERSION = 1;
export const DEFAULT_WRITE_PACER_INTERVAL_MS = MS_PER_SECOND;
export const DEFAULT_WRITE_PACER_STALE_LOCK_MS = 15 * MS_PER_SECOND;
const DEFAULT_LOCK_POLL_INTERVAL_MS = 25;

export interface WritePacerState {
  readonly schemaVersion: typeof WRITE_PACER_SCHEMA_VERSION;
  readonly lastWriteMs: number;
}

export interface WritePacerPort {
  pace(options?: { readonly signal?: AbortSignal | undefined }): Promise<void>;
}

export interface FileWritePacerOptions {
  readonly statePath?: string | undefined;
  readonly lockPath?: string | undefined;
  readonly minIntervalMs?: number | undefined;
  readonly staleLockMs?: number | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly clock?: ClockPort | undefined;
}

const defaultClock: ClockPort = {
  now: () => Date.now(),
  async sleep(ms, signal) {
    if (ms <= 0) {
      return;
    }
    try {
      await delay(ms, undefined, signal === undefined ? {} : { signal });
    } catch (error) {
      throw new DiagnosticError("ABORTED", "Write pacing cancelled by caller signal.", undefined, {
        cause: error,
      });
    }
  },
};

function parseWritePacerState(raw: string): WritePacerState | undefined {
  const obj = parseJsonRecord(raw);
  if (
    obj === undefined ||
    obj.schemaVersion !== WRITE_PACER_SCHEMA_VERSION ||
    typeof obj.lastWriteMs !== "number" ||
    !Number.isFinite(obj.lastWriteMs)
  ) {
    return undefined;
  }
  return { schemaVersion: WRITE_PACER_SCHEMA_VERSION, lastWriteMs: obj.lastWriteMs };
}

function isErrnoCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === code;
}

function assertPositiveFinite(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive finite number.`);
  }
  return value;
}

export function createNoopWritePacer(): WritePacerPort {
  return {
    async pace(options) {
      if (options?.signal?.aborted) {
        throw new DiagnosticError("ABORTED", "Write pacing cancelled by caller signal.");
      }
    },
  };
}

export function createFileWritePacer(options: FileWritePacerOptions = {}): WritePacerPort {
  const statePath = options.statePath ?? resolveDefaultCachePath("write-pacer.json");
  const lockPath = options.lockPath ?? resolveDefaultCachePath("write-pacer.lock");
  const minIntervalMs = assertPositiveFinite(
    options.minIntervalMs ?? DEFAULT_WRITE_PACER_INTERVAL_MS,
    "minIntervalMs",
  );
  const staleLockMs = assertPositiveFinite(
    options.staleLockMs ?? DEFAULT_WRITE_PACER_STALE_LOCK_MS,
    "staleLockMs",
  );
  const pollIntervalMs = assertPositiveFinite(
    options.pollIntervalMs ?? DEFAULT_LOCK_POLL_INTERVAL_MS,
    "pollIntervalMs",
  );
  const clock = options.clock ?? defaultClock;

  async function tryRecoverStaleLock(): Promise<boolean> {
    try {
      const info = await stat(lockPath);
      if (Date.now() - info.mtimeMs >= staleLockMs) {
        await rm(lockPath, { recursive: true, force: true }).catch(() => undefined);
        return true;
      }
    } catch {
      return true;
    }
    return false;
  }

  async function tryMkdirLock(): Promise<"acquired" | "exists" | "unavailable"> {
    try {
      await mkdir(lockPath, { mode: 0o700 });
      return "acquired";
    } catch (error) {
      return isErrnoCode(error, "EEXIST") ? "exists" : "unavailable";
    }
  }

  async function acquireLock(signal?: AbortSignal): Promise<boolean> {
    try {
      await mkdir(dirname(lockPath), { recursive: true, mode: 0o700 });
    } catch {
      return false;
    }
    for (;;) {
      if (signal?.aborted) {
        throw new DiagnosticError("ABORTED", "Write pacing cancelled by caller signal.");
      }
      const attempt = await tryMkdirLock();
      if (attempt !== "exists") {
        return attempt === "acquired";
      }
      if (!(await tryRecoverStaleLock())) {
        await clock.sleep(pollIntervalMs, signal);
      }
    }
  }

  async function readLastWriteMs(): Promise<number | undefined> {
    try {
      const raw = await readFile(statePath, "utf8");
      return parseWritePacerState(raw)?.lastWriteMs;
    } catch {
      return undefined;
    }
  }

  return {
    async pace(opts) {
      const signal = opts?.signal;
      if (signal?.aborted) {
        throw new DiagnosticError("ABORTED", "Write pacing cancelled by caller signal.");
      }
      const locked = await acquireLock(signal);
      if (!locked) {
        return;
      }
      try {
        const lastWriteMs = await readLastWriteMs();
        const nowMs = clock.now();
        if (lastWriteMs !== undefined) {
          const waitMs = lastWriteMs + minIntervalMs - nowMs;
          if (waitMs > 0 && waitMs <= minIntervalMs) {
            await clock.sleep(waitMs, signal);
          }
        }
        const nextState: WritePacerState = {
          schemaVersion: WRITE_PACER_SCHEMA_VERSION,
          lastWriteMs: clock.now(),
        };
        await writeAtomicFile0600(statePath, JSON.stringify(nextState)).catch(() => undefined);
      } finally {
        await rm(lockPath, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
}
