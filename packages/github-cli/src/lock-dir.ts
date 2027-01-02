import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { DiagnosticError } from "./errors.ts";
import type { ClockPort } from "./ports.ts";
import { MS_PER_SECOND } from "./time-units.ts";

export const DEFAULT_STALE_LOCK_MS = 15 * MS_PER_SECOND;
export const DEFAULT_LOCK_POLL_INTERVAL_MS = 25;
const OWNER_FILE_NAME = "owner";

export interface LockDirOptions {
  readonly lockPath: string;
  readonly staleLockMs?: number | undefined;
  readonly pollIntervalMs?: number | undefined;
  readonly maxWaitMs?: number | undefined;
  readonly clock?: ClockPort | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly cancelMessage?: string | undefined;
}

const DEFAULT_CANCEL_MESSAGE = "Lock acquisition cancelled by caller signal.";

export function createDefaultLockClock(cancelMessage = DEFAULT_CANCEL_MESSAGE): ClockPort {
  return {
    now: () => Date.now(),
    async sleep(ms, signal) {
      if (ms <= 0) {
        return;
      }
      try {
        await delay(ms, undefined, signal === undefined ? {} : { signal });
      } catch (error) {
        throw new DiagnosticError("ABORTED", cancelMessage, undefined, { cause: error });
      }
    },
  };
}

function isErrnoCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === code;
}

async function tryAcquireRecoveryGuard(
  guardPath: string,
  staleLockMs: number,
): Promise<"acquired" | "busy" | "unavailable"> {
  try {
    await mkdir(guardPath, { mode: 0o700 });
    return "acquired";
  } catch (error) {
    if (!isErrnoCode(error, "EEXIST")) {
      return "unavailable";
    }
  }
  try {
    const info = await stat(guardPath);
    if (Date.now() - info.mtimeMs >= staleLockMs) {
      await rm(guardPath, { recursive: true, force: true }).catch(() => undefined);
    }
  } catch {
    return "busy";
  }
  return "busy";
}

async function tryRecoverStaleLock(
  lockPath: string,
  staleLockMs: number,
): Promise<"recovered" | "fresh" | "unavailable"> {
  let info: { readonly mtimeMs: number };
  try {
    info = await stat(lockPath);
  } catch (error) {
    return isErrnoCode(error, "ENOENT") ? "recovered" : "unavailable";
  }
  if (Date.now() - info.mtimeMs < staleLockMs) {
    return "fresh";
  }
  const guardPath = `${lockPath}.recover`;
  const guard = await tryAcquireRecoveryGuard(guardPath, staleLockMs);
  if (guard !== "acquired") {
    return guard === "busy" ? "fresh" : "unavailable";
  }
  try {
    const current = await stat(lockPath);
    if (Date.now() - current.mtimeMs < staleLockMs) {
      return "fresh";
    }
    const stalePath = `${lockPath}.stale.${process.pid}.${randomBytes(6).toString("hex")}`;
    await rename(lockPath, stalePath);
    await rm(stalePath, { recursive: true, force: true }).catch(() => undefined);
    return "recovered";
  } catch (error) {
    return isErrnoCode(error, "ENOENT") ? "recovered" : "unavailable";
  } finally {
    await rm(guardPath, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function tryMkdirLock(
  lockPath: string,
  ownerToken: string,
): Promise<"acquired" | "exists" | "unavailable"> {
  try {
    await mkdir(lockPath, { mode: 0o700 });
  } catch (error) {
    return isErrnoCode(error, "EEXIST") ? "exists" : "unavailable";
  }
  try {
    await writeFile(join(lockPath, OWNER_FILE_NAME), ownerToken, { encoding: "utf8", mode: 0o600 });
  } catch {
    await rm(lockPath, { recursive: true, force: true }).catch(() => undefined);
    return "unavailable";
  }
  return "acquired";
}

async function releaseOwnedLock(lockPath: string, ownerToken: string): Promise<void> {
  try {
    const current = await readFile(join(lockPath, OWNER_FILE_NAME), "utf8");
    if (current !== ownerToken) {
      return;
    }
  } catch {
    return;
  }
  await rm(lockPath, { recursive: true, force: true }).catch(() => undefined);
}

async function acquireLockDir(params: {
  readonly lockPath: string;
  readonly ownerToken: string;
  readonly staleLockMs: number;
  readonly pollIntervalMs: number;
  readonly maxWaitMs: number;
  readonly clock: ClockPort;
  readonly signal: AbortSignal | undefined;
  readonly cancelMessage: string;
}): Promise<boolean> {
  const {
    lockPath,
    ownerToken,
    staleLockMs,
    pollIntervalMs,
    maxWaitMs,
    clock,
    signal,
    cancelMessage,
  } = params;
  const deadlineMs = clock.now() + maxWaitMs;
  try {
    await mkdir(dirname(lockPath), { recursive: true, mode: 0o700 });
    for (;;) {
      if (signal?.aborted) {
        throw new DiagnosticError("ABORTED", cancelMessage);
      }
      const attempt = await tryMkdirLock(lockPath, ownerToken);
      if (attempt !== "exists") {
        return attempt === "acquired";
      }
      const recovery = await tryRecoverStaleLock(lockPath, staleLockMs);
      if (recovery === "unavailable") {
        return false;
      }
      if (recovery === "recovered") {
        continue;
      }
      if (clock.now() >= deadlineMs) {
        return false;
      }
      await clock.sleep(pollIntervalMs, signal);
    }
  } catch (error) {
    if (error instanceof DiagnosticError) {
      throw error;
    }
    return false;
  }
}

export async function withLockDir<T>(
  options: LockDirOptions,
  fn: (acquired: boolean) => Promise<T>,
): Promise<T> {
  const cancelMessage = options.cancelMessage ?? DEFAULT_CANCEL_MESSAGE;
  if (options.signal?.aborted) {
    throw new DiagnosticError("ABORTED", cancelMessage);
  }
  const staleLockMs = options.staleLockMs ?? DEFAULT_STALE_LOCK_MS;
  const ownerToken = `${process.pid}:${randomBytes(8).toString("hex")}`;
  const acquired = await acquireLockDir({
    lockPath: options.lockPath,
    ownerToken,
    staleLockMs,
    pollIntervalMs: options.pollIntervalMs ?? DEFAULT_LOCK_POLL_INTERVAL_MS,
    maxWaitMs: options.maxWaitMs ?? staleLockMs * 2,
    clock: options.clock ?? createDefaultLockClock(cancelMessage),
    signal: options.signal,
    cancelMessage,
  });
  if (!acquired) {
    return await fn(false);
  }
  try {
    return await fn(true);
  } finally {
    await releaseOwnedLock(options.lockPath, ownerToken);
  }
}
