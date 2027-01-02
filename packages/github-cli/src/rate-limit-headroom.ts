import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";

import {
  type HeaderSource,
  parseJsonRecord,
  readHeaderValue,
  resolveDefaultCachePath,
  writeAtomicFile0600,
} from "./etag-cache.ts";
import { withLockDir } from "./lock-dir.ts";
import { MS_PER_SECOND } from "./time-units.ts";

export const HEADROOM_SNAPSHOT_SCHEMA_VERSION = 1;
export const DEFAULT_RATE_LIMIT_HEADROOM_FLOOR = 500;
export const DEFAULT_HEADROOM_MAX_AGE_MS = 60 * MS_PER_SECOND;
const CLOCK_SKEW_TOLERANCE_MS = 5 * MS_PER_SECOND;

export type RateLimitResource = "rest" | "graphql";

export interface RateLimitReading {
  readonly remaining: number;
  readonly resetsAt: string;
  readonly capturedAtMs: number;
}

export interface RateLimitSnapshot {
  readonly schemaVersion: typeof HEADROOM_SNAPSHOT_SCHEMA_VERSION;
  readonly rest?: RateLimitReading | undefined;
  readonly graphql?: RateLimitReading | undefined;
}

export interface HeadroomSnapshotStore {
  read(): Promise<RateLimitSnapshot | undefined>;
  record(resource: RateLimitResource, reading: RateLimitReading): Promise<RateLimitSnapshot>;
  clear(): Promise<void>;
}

export interface FileHeadroomStoreOptions {
  readonly filePath?: string | undefined;
  readonly lockPath?: string | undefined;
  readonly authScope?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
}

const DEFAULT_GITHUB_HOST = "github.com";

function resolveHeadroomFilePath(options: FileHeadroomStoreOptions): string {
  if (options.filePath !== undefined) {
    return options.filePath;
  }
  const env = options.env ?? process.env;
  const host = (env.GH_HOST ?? "").trim().toLowerCase() || DEFAULT_GITHUB_HOST;
  const authScope = options.authScope?.trim() ?? "";
  const scopeTuple = [
    host,
    authScope,
    env.GH_CONFIG_DIR ?? "",
    env.GH_TOKEN ?? "",
    env.GITHUB_TOKEN ?? "",
    env.GH_ENTERPRISE_TOKEN ?? "",
    env.GITHUB_ENTERPRISE_TOKEN ?? "",
  ];
  const isAmbientDefault =
    host === DEFAULT_GITHUB_HOST && scopeTuple.slice(1).every((part) => part === "");
  if (isAmbientDefault) {
    return resolveDefaultCachePath("headroom-snapshot.json");
  }
  const digest = createHash("sha256").update(JSON.stringify(scopeTuple)).digest("hex");
  return resolveDefaultCachePath("headroom-snapshots", `${digest}.json`);
}

function parseNonNegativeInt(raw: string | undefined): number | undefined {
  const trimmed = raw?.trim();
  return trimmed !== undefined && /^\d+$/.test(trimmed) ? Number(trimmed) : undefined;
}

export function parseRateLimitReadingFromHeaders(
  headers: HeaderSource,
  nowMs = Date.now(),
  defaultResource?: RateLimitResource,
): { readonly resource: RateLimitResource; readonly reading: RateLimitReading } | undefined {
  const remaining = parseNonNegativeInt(readHeaderValue(headers, "x-ratelimit-remaining"));
  const resetSec = parseNonNegativeInt(readHeaderValue(headers, "x-ratelimit-reset"));
  if (remaining === undefined || resetSec === undefined) {
    return undefined;
  }
  const rawResource = readHeaderValue(headers, "x-ratelimit-resource")?.trim().toLowerCase();
  let resource: RateLimitResource;
  if (rawResource === "graphql") {
    resource = "graphql";
  } else if (rawResource === "core") {
    resource = "rest";
  } else if (rawResource === undefined || rawResource === "") {
    resource = defaultResource ?? "rest";
  } else {
    return undefined;
  }
  return {
    resource,
    reading: {
      remaining,
      resetsAt: new Date(resetSec * MS_PER_SECOND).toISOString(),
      capturedAtMs: nowMs,
    },
  };
}

export function isRateLimitReadingFresh(
  reading: RateLimitReading | undefined,
  nowMs = Date.now(),
  maxAgeMs = DEFAULT_HEADROOM_MAX_AGE_MS,
): reading is RateLimitReading {
  if (reading === undefined) {
    return false;
  }
  if (
    nowMs - reading.capturedAtMs > maxAgeMs ||
    reading.capturedAtMs > nowMs + CLOCK_SKEW_TOLERANCE_MS
  ) {
    return false;
  }
  const resetMs = Date.parse(reading.resetsAt);
  return Number.isFinite(resetMs) && resetMs > nowMs;
}

function parseReading(value: unknown): RateLimitReading | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.remaining !== "number" ||
    !Number.isInteger(obj.remaining) ||
    obj.remaining < 0 ||
    typeof obj.resetsAt !== "string" ||
    !Number.isFinite(Date.parse(obj.resetsAt)) ||
    typeof obj.capturedAtMs !== "number" ||
    !Number.isFinite(obj.capturedAtMs)
  ) {
    return undefined;
  }
  return { remaining: obj.remaining, resetsAt: obj.resetsAt, capturedAtMs: obj.capturedAtMs };
}

function parseSnapshot(raw: string): RateLimitSnapshot | undefined {
  const obj = parseJsonRecord(raw);
  if (obj === undefined || obj.schemaVersion !== HEADROOM_SNAPSHOT_SCHEMA_VERSION) {
    return undefined;
  }
  const rest = obj.rest === undefined ? undefined : parseReading(obj.rest);
  const graphql = obj.graphql === undefined ? undefined : parseReading(obj.graphql);
  if (
    (obj.rest !== undefined && rest === undefined) ||
    (obj.graphql !== undefined && graphql === undefined)
  ) {
    return undefined;
  }
  if (rest === undefined && graphql === undefined) {
    return undefined;
  }
  return {
    schemaVersion: HEADROOM_SNAPSHOT_SCHEMA_VERSION,
    ...(rest === undefined ? {} : { rest }),
    ...(graphql === undefined ? {} : { graphql }),
  };
}

export function createFileHeadroomStore(
  options: FileHeadroomStoreOptions = {},
): HeadroomSnapshotStore {
  const filePath = resolveHeadroomFilePath(options);
  const lockPath = options.lockPath ?? `${filePath}.lock`;

  const read = async (): Promise<RateLimitSnapshot | undefined> => {
    let raw: string;
    try {
      raw = await readFile(filePath, "utf8");
    } catch {
      return undefined;
    }
    const parsed = parseSnapshot(raw);
    if (parsed === undefined) {
      await rm(filePath, { force: true }).catch(() => undefined);
      return undefined;
    }
    return parsed;
  };

  return {
    read,

    async record(resource, reading) {
      return await withLockDir({ lockPath, pollIntervalMs: 10 }, async () => {
        const existing = await read();
        const previous = existing?.[resource];
        const nextReading =
          previous !== undefined && previous.capturedAtMs > reading.capturedAtMs
            ? previous
            : reading;
        const next: RateLimitSnapshot = {
          schemaVersion: HEADROOM_SNAPSHOT_SCHEMA_VERSION,
          ...(existing?.rest === undefined ? {} : { rest: existing.rest }),
          ...(existing?.graphql === undefined ? {} : { graphql: existing.graphql }),
          [resource]: nextReading,
        };
        await writeAtomicFile0600(filePath, JSON.stringify(next)).catch(() => undefined);
        return next;
      });
    },

    async clear() {
      await withLockDir({ lockPath, pollIntervalMs: 10 }, async () => {
        await rm(filePath, { force: true });
      });
    },
  };
}
