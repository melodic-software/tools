import { readFile, rm } from "node:fs/promises";
import { constants } from "node:http2";

import {
  type HeaderSource,
  parseJsonRecord,
  readHeaderValue,
  resolveDefaultCachePath,
  writeAtomicFile0600,
} from "./etag-cache.ts";
import { withLockDir } from "./lock-dir.ts";
import { MS_PER_SECOND } from "./time-units.ts";

export const BACKOFF_WINDOW_SCHEMA_VERSION = 1;
export const DEFAULT_MAX_BACKOFF_MS = 60 * 60 * MS_PER_SECOND;
export const DEFAULT_UNTIMED_BACKOFF_MS = 60 * MS_PER_SECOND;
const RATE_LIMIT_BODY_PATTERN = /rate limit|secondary rate limit|abuse detection/i;
const GRAPHQL_ERRORS_PATTERN = /"errors"\s*:\s*\[/;

export type RateLimitScope = "rest" | "graphql" | "all";

export interface BackoffWindow {
  readonly schemaVersion: typeof BACKOFF_WINDOW_SCHEMA_VERSION;
  readonly scope: RateLimitScope;
  readonly untilMs: number;
  readonly reason: string;
  readonly recordedAtMs: number;
}

export interface RecordBackoffInput {
  readonly scope: RateLimitScope;
  readonly untilMs: number;
  readonly reason: string;
}

export interface RateLimitGatePort {
  readActive(scope?: RateLimitScope, nowMs?: number): Promise<BackoffWindow | undefined>;
  recordBackoff(input: RecordBackoffInput, nowMs?: number): Promise<BackoffWindow | undefined>;
  clear(): Promise<void>;
}

export interface FileRateLimitGateOptions {
  readonly filePath?: string | undefined;
  readonly lockPath?: string | undefined;
  readonly maxBackoffMs?: number | undefined;
}

export interface ParsedRateLimitBackoff {
  readonly scope: RateLimitScope;
  readonly untilMs: number;
  readonly reason: string;
}

function isRateLimitScope(value: unknown): value is RateLimitScope {
  return value === "rest" || value === "graphql" || value === "all";
}

function scopeMatches(activeScope: RateLimitScope, queryScope: RateLimitScope): boolean {
  return activeScope === "all" || queryScope === "all" || activeScope === queryScope;
}

function mergeScopes(a: RateLimitScope, b: RateLimitScope): RateLimitScope {
  return a === b ? a : "all";
}

function parseNonNegativeInt(raw: string | undefined): number | undefined {
  const trimmed = raw?.trim();
  return trimmed !== undefined && /^\d+$/.test(trimmed) ? Number(trimmed) : undefined;
}

export function parseRetryAfterMs(raw: string | undefined, nowMs: number): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const deltaSeconds = parseNonNegativeInt(raw);
  if (deltaSeconds !== undefined) {
    return nowMs + deltaSeconds * MS_PER_SECOND;
  }
  const parsedDateMs = Date.parse(raw.trim());
  return Number.isFinite(parsedDateMs) ? parsedDateMs : undefined;
}

function inferBackoffScope(
  status: number,
  headers: HeaderSource,
  isGraphqlLimited: boolean,
  defaultScope: RateLimitScope | undefined,
): RateLimitScope {
  const resource = readHeaderValue(headers, "x-ratelimit-resource")?.trim().toLowerCase();
  if (resource === "graphql" || isGraphqlLimited) {
    return "graphql";
  }
  if (resource === "core") {
    return "rest";
  }
  if (status === constants.HTTP_STATUS_TOO_MANY_REQUESTS && resource === undefined) {
    return defaultScope ?? "all";
  }
  return defaultScope ?? "rest";
}

export function parseRateLimitBackoff(
  status: number,
  headers: HeaderSource,
  body: string,
  nowMs = Date.now(),
  defaultScope?: RateLimitScope,
): ParsedRateLimitBackoff | undefined {
  const isTooManyRequests = status === constants.HTTP_STATUS_TOO_MANY_REQUESTS;
  const isForbidden = status === constants.HTTP_STATUS_FORBIDDEN;
  const isGraphqlLimited = status === constants.HTTP_STATUS_OK && GRAPHQL_ERRORS_PATTERN.test(body);
  if (!isTooManyRequests && !isForbidden && !isGraphqlLimited) {
    return undefined;
  }

  const primaryScope = inferBackoffScope(status, headers, isGraphqlLimited, defaultScope);
  const retryAfterUntilMs = parseRetryAfterMs(readHeaderValue(headers, "retry-after"), nowMs);
  if (retryAfterUntilMs !== undefined) {
    return { scope: "all", untilMs: retryAfterUntilMs, reason: `HTTP ${status} Retry-After` };
  }

  const remaining = parseNonNegativeInt(readHeaderValue(headers, "x-ratelimit-remaining"));
  const resetSec = parseNonNegativeInt(readHeaderValue(headers, "x-ratelimit-reset"));
  if (remaining === 0 && resetSec !== undefined) {
    return {
      scope: primaryScope,
      untilMs: resetSec * MS_PER_SECOND,
      reason: `HTTP ${status} X-RateLimit-Reset`,
    };
  }

  if (isTooManyRequests || RATE_LIMIT_BODY_PATTERN.test(body)) {
    return {
      scope: "all",
      untilMs: nowMs + DEFAULT_UNTIMED_BACKOFF_MS,
      reason: `HTTP ${status} rate limit`,
    };
  }
  return undefined;
}

function clampUntilMs(untilMs: number, nowMs: number, maxBackoffMs: number): number | undefined {
  if (!Number.isFinite(untilMs) || !Number.isFinite(nowMs) || untilMs <= nowMs) {
    return undefined;
  }
  return Math.min(untilMs, nowMs + maxBackoffMs);
}

function parseBackoffWindow(raw: string): BackoffWindow | undefined {
  const obj = parseJsonRecord(raw);
  if (
    obj === undefined ||
    obj.schemaVersion !== BACKOFF_WINDOW_SCHEMA_VERSION ||
    !isRateLimitScope(obj.scope) ||
    typeof obj.untilMs !== "number" ||
    !Number.isFinite(obj.untilMs) ||
    typeof obj.reason !== "string" ||
    typeof obj.recordedAtMs !== "number" ||
    !Number.isFinite(obj.recordedAtMs)
  ) {
    return undefined;
  }
  return {
    schemaVersion: BACKOFF_WINDOW_SCHEMA_VERSION,
    scope: obj.scope,
    untilMs: obj.untilMs,
    reason: obj.reason,
    recordedAtMs: obj.recordedAtMs,
  };
}

function computeMergedBackoff(
  existing: BackoffWindow | undefined,
  input: RecordBackoffInput,
  candidateUntilMs: number,
  nowMs: number,
): { readonly changed: boolean; readonly window: BackoffWindow } {
  const nextScope = existing === undefined ? input.scope : mergeScopes(existing.scope, input.scope);
  if (
    existing !== undefined &&
    existing.untilMs >= candidateUntilMs &&
    nextScope === existing.scope
  ) {
    return { changed: false, window: existing };
  }
  const nextUntilMs =
    existing === undefined ? candidateUntilMs : Math.max(existing.untilMs, candidateUntilMs);
  const trimmedReason = input.reason.trim() || "rate limit";
  const nextReason =
    existing !== undefined && existing.untilMs > candidateUntilMs ? existing.reason : trimmedReason;
  return {
    changed: true,
    window: {
      schemaVersion: BACKOFF_WINDOW_SCHEMA_VERSION,
      scope: nextScope,
      untilMs: nextUntilMs,
      reason: nextReason,
      recordedAtMs: nowMs,
    },
  };
}

export function createFileRateLimitGate(options: FileRateLimitGateOptions = {}): RateLimitGatePort {
  const filePath = options.filePath ?? resolveDefaultCachePath("backoff-window.json");
  const lockPath = options.lockPath ?? `${filePath}.lock`;
  const maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;
  if (!Number.isFinite(maxBackoffMs) || maxBackoffMs <= 0) {
    throw new RangeError("maxBackoffMs must be a positive finite number.");
  }

  const readUnscoped = async (nowMs: number): Promise<BackoffWindow | undefined> => {
    let raw: string;
    try {
      raw = await readFile(filePath, "utf8");
    } catch {
      return undefined;
    }
    const parsed = parseBackoffWindow(raw);
    if (parsed === undefined || parsed.recordedAtMs > nowMs + maxBackoffMs) {
      await rm(filePath, { force: true }).catch(() => undefined);
      return undefined;
    }
    const boundedUntilMs = Math.min(parsed.untilMs, parsed.recordedAtMs + maxBackoffMs);
    const effectiveUntilMs = clampUntilMs(boundedUntilMs, nowMs, maxBackoffMs);
    if (effectiveUntilMs === undefined) {
      return undefined;
    }
    return {
      schemaVersion: BACKOFF_WINDOW_SCHEMA_VERSION,
      scope: parsed.scope,
      untilMs: effectiveUntilMs,
      reason: parsed.reason,
      recordedAtMs: parsed.recordedAtMs,
    };
  };

  return {
    async readActive(scope: RateLimitScope = "all", nowMs = Date.now()) {
      const active = await readUnscoped(nowMs);
      if (active === undefined || !scopeMatches(active.scope, scope)) {
        return undefined;
      }
      return active;
    },

    async recordBackoff(input, nowMs = Date.now()) {
      return await withLockDir({ lockPath, pollIntervalMs: 10 }, async () => {
        const existing = await readUnscoped(nowMs);
        const candidateUntilMs = clampUntilMs(input.untilMs, nowMs, maxBackoffMs);
        if (candidateUntilMs === undefined) {
          return existing;
        }
        const merged = computeMergedBackoff(existing, input, candidateUntilMs, nowMs);
        if (merged.changed) {
          await writeAtomicFile0600(filePath, JSON.stringify(merged.window)).catch(() => undefined);
        }
        return merged.window;
      });
    },

    async clear() {
      await withLockDir({ lockPath, pollIntervalMs: 10 }, async () => {
        await rm(filePath, { force: true });
      });
    },
  };
}
