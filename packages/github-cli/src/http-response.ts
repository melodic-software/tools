import { constants } from "node:http2";

import { DiagnosticError, formatGhFailure } from "./errors.ts";
import type { GhRunner } from "./ports.ts";
import {
  DEFAULT_UNTIMED_BACKOFF_MS,
  parseRateLimitBackoff,
  type RateLimitScope,
} from "./rate-limit-gate.ts";
import { parseRateLimitReadingFromHeaders, type RateLimitResource } from "./rate-limit-headroom.ts";
import { MS_PER_SECOND } from "./time-units.ts";

export const RATE_LIMIT_HEADER = Object.freeze({
  remaining: "x-ratelimit-remaining",
  reset: "x-ratelimit-reset",
  resource: "x-ratelimit-resource",
  pollInterval: "x-poll-interval",
});

export interface HttpResponse {
  readonly status: number;
  readonly headers: ReadonlyMap<string, string>;
  readonly body: string;
}

export function parseIncludedResponse(stdout: string): HttpResponse | undefined {
  const statusLine = /^HTTP\/\S+ (\d{3})/.exec(stdout);
  if (statusLine === null) {
    return undefined;
  }
  const split = /\r?\n\r?\n/.exec(stdout);
  const head = split === null ? stdout : stdout.slice(0, split.index);
  const headers = new Map<string, string>();
  for (const line of head.split(/\r?\n/).slice(1)) {
    const colon = line.indexOf(":");
    if (colon > 0) {
      headers.set(line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim());
    }
  }
  return {
    status: Number(statusLine[1]),
    headers,
    body: split === null ? "" : stdout.slice(split.index + split[0].length),
  };
}

export function headerNumber(response: HttpResponse, name: string): number | undefined {
  const raw = response.headers.get(name);
  return raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : undefined;
}

export function parsePollIntervalMs(response: HttpResponse): number | undefined {
  const seconds = headerNumber(response, RATE_LIMIT_HEADER.pollInterval);
  return seconds !== undefined && seconds > 0 ? seconds * MS_PER_SECOND : undefined;
}

interface RateLimited {
  readonly kind: "limited";
  readonly resumeAtMs?: number | undefined;
}

/** A read that says nothing about the resource and may succeed later. */
export type UnavailableReading = RateLimited | { readonly kind: "failed"; readonly detail: string };

const FINAL_READ_GRACE_MS = 5_000;

export interface ReadRequest {
  readonly now: () => number;
  readonly deadlineMs: number;
  readonly signal?: AbortSignal | undefined;
}

const GRAPHQL_ENDPOINT_PATTERN = /^\/?graphql(?:[?#]|$)/i;
const isGraphqlNotFound = (body: string) => /"type"\s*:\s*"NOT_FOUND"/.test(body);

function inferResource(args: readonly string[]): RateLimitResource {
  return args.some((arg) => GRAPHQL_ENDPOINT_PATTERN.test(arg)) ? "graphql" : "rest";
}

function readRateLimit(
  response: HttpResponse,
  nowMs: number,
  defaultScope: RateLimitScope,
):
  | { readonly limited: RateLimited; readonly scope: RateLimitScope; readonly reason: string }
  | undefined {
  const parsed = parseRateLimitBackoff(
    response.status,
    response.headers,
    response.body,
    nowMs,
    defaultScope,
  );
  if (parsed === undefined) {
    return undefined;
  }
  const hasExplicitResume =
    response.headers.get("retry-after") !== undefined ||
    (headerNumber(response, RATE_LIMIT_HEADER.remaining) === 0 &&
      headerNumber(response, RATE_LIMIT_HEADER.reset) !== undefined);
  return {
    limited: { kind: "limited", ...(hasExplicitResume ? { resumeAtMs: parsed.untilMs } : {}) },
    scope: parsed.scope,
    reason: parsed.reason,
  };
}

async function recordReadLimit(
  runner: GhRunner,
  detected: {
    readonly limited: RateLimited;
    readonly scope: RateLimitScope;
    readonly reason: string;
  },
  nowMs: number,
): Promise<RateLimited> {
  if (runner.rateLimitGate === undefined) {
    return detected.limited;
  }
  const targetUntilMs = detected.limited.resumeAtMs ?? nowMs + DEFAULT_UNTIMED_BACKOFF_MS;
  const recorded = await runner.rateLimitGate.recordBackoff(
    { scope: detected.scope, untilMs: targetUntilMs, reason: detected.reason },
    nowMs,
  );
  return { kind: "limited", resumeAtMs: recorded?.untilMs ?? detected.limited.resumeAtMs };
}

/** Throws only when a retry cannot help, such as for a missing resource. */
export async function readResource(
  runner: GhRunner,
  args: readonly string[],
  request: ReadRequest,
): Promise<{ readonly kind: "response"; readonly response: HttpResponse } | UnavailableReading> {
  if (request.signal?.aborted) {
    throw new DiagnosticError("ABORTED", "Wait cancelled by caller signal.");
  }
  const resource = inferResource(args);
  const active = runner.rateLimitGate
    ? await runner.rateLimitGate.readActive(resource, request.now())
    : undefined;
  if (active !== undefined) {
    return { kind: "limited", resumeAtMs: active.untilMs };
  }
  const remainingMs = Math.max(FINAL_READ_GRACE_MS, request.deadlineMs - request.now());
  const res = await runner.exec.execFile(runner.gh, args, {
    timeoutMs: Math.min(runner.timeoutMs, remainingMs),
    signal: request.signal,
  });
  if (res.aborted) {
    throw new DiagnosticError("ABORTED", "Wait cancelled by caller signal.");
  }
  const detail = res.stderr.trim() || `exit code ${res.exitCode}`;
  const response = parseIncludedResponse(res.stdout);
  if (response === undefined || response.status >= constants.HTTP_STATUS_INTERNAL_SERVER_ERROR) {
    return { kind: "failed", detail };
  }
  const nowMs = request.now();
  if (runner.headroomStore !== undefined) {
    const headroom = parseRateLimitReadingFromHeaders(response.headers, nowMs, resource);
    if (headroom !== undefined) {
      await runner.headroomStore.record(headroom.resource, headroom.reading);
    }
  }
  if (response.status === constants.HTTP_STATUS_NOT_MODIFIED) {
    return { kind: "response", response };
  }
  const detected = readRateLimit(response, nowMs, resource);
  if (detected !== undefined) {
    return recordReadLimit(runner, detected, nowMs);
  }
  if (response.status !== constants.HTTP_STATUS_OK || isGraphqlNotFound(response.body)) {
    throw formatGhFailure(args, detail);
  }
  return res.exitCode === 0 ? { kind: "response", response } : { kind: "failed", detail };
}
