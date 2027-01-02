import { readFile } from "node:fs/promises";

import { DiagnosticError } from "./errors.ts";
import { parseJsonRecord, resolveDefaultCachePath, writeAtomicFile0600 } from "./etag-cache.ts";
import {
  createDefaultLockClock,
  DEFAULT_LOCK_POLL_INTERVAL_MS,
  DEFAULT_STALE_LOCK_MS,
  withLockDir,
} from "./lock-dir.ts";
import type { ClockPort } from "./ports.ts";
import { MS_PER_SECOND } from "./time-units.ts";

export const WRITE_PACER_SCHEMA_VERSION = 1;
export const DEFAULT_WRITE_PACER_INTERVAL_MS = MS_PER_SECOND;
export const DEFAULT_WRITE_PACER_STALE_LOCK_MS = DEFAULT_STALE_LOCK_MS;
const WRITE_PACER_CANCEL_MESSAGE = "Write pacing cancelled by caller signal.";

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

const defaultClock = createDefaultLockClock(WRITE_PACER_CANCEL_MESSAGE);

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
        throw new DiagnosticError("ABORTED", WRITE_PACER_CANCEL_MESSAGE);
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
      await withLockDir(
        {
          lockPath,
          staleLockMs,
          pollIntervalMs,
          clock,
          signal,
          cancelMessage: WRITE_PACER_CANCEL_MESSAGE,
        },
        async (acquired) => {
          if (!acquired) {
            return;
          }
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
        },
      );
    },
  };
}
