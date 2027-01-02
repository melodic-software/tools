import { createHash } from "node:crypto";

import { DiagnosticError } from "./errors.ts";
import {
  buildConditionalHeaders,
  buildSharedEtagKey,
  type EtagCacheEntry,
  type EtagCachePort,
  resolveConditionalResponse,
} from "./etag-cache.ts";
import { type HttpResponse, parseIncludedResponse } from "./http-response.ts";
import {
  DEFAULT_UNTIMED_BACKOFF_MS,
  parseRateLimitBackoff,
  type RateLimitGatePort,
  type RateLimitScope,
} from "./rate-limit-gate.ts";
import {
  type HeadroomSnapshotStore,
  parseRateLimitReadingFromHeaders,
  type RateLimitResource,
} from "./rate-limit-headroom.ts";

const STDERR_RATE_LIMIT_PATTERN = /HTTP 429|rate limit|secondary rate limit|abuse detection/i;
const STDERR_SECONDARY_LIMIT_PATTERN = /HTTP 429|secondary rate limit|abuse detection/i;
const GRAPHQL_ENDPOINT_PATTERN = /^\/?graphql(?:[?#]|$)/i;
const CHAR_CODE_HASH = 35;
const CHAR_CODE_SPACE = 32;
const CHAR_CODE_TAB = 9;
const CHAR_CODE_CR = 13;
const CHAR_CODE_ZERO = 48;
const CHAR_CODE_NINE = 57;
const CHAR_CODE_UPPER_A = 65;
const CHAR_CODE_UPPER_Z = 90;
const CHAR_CODE_LOWER_A = 97;
const CHAR_CODE_LOWER_Z = 122;
const CHAR_CODE_UNDERSCORE = 95;
const GRAPHQL_QUERY_PREFIX = "query";
const GRAPHQL_MUTATION_KEYWORD = "mutation";

function isWhitespaceCode(code: number): boolean {
  return code === CHAR_CODE_SPACE || (code >= CHAR_CODE_TAB && code <= CHAR_CODE_CR);
}

function isWordCharCode(code: number): boolean {
  return (
    (code >= CHAR_CODE_ZERO && code <= CHAR_CODE_NINE) ||
    (code >= CHAR_CODE_UPPER_A && code <= CHAR_CODE_UPPER_Z) ||
    (code >= CHAR_CODE_LOWER_A && code <= CHAR_CODE_LOWER_Z) ||
    code === CHAR_CODE_UNDERSCORE
  );
}

function isGraphqlMutationField(value: string): boolean {
  if (value.slice(0, GRAPHQL_QUERY_PREFIX.length).toLowerCase() !== GRAPHQL_QUERY_PREFIX) {
    return false;
  }
  let idx = GRAPHQL_QUERY_PREFIX.length;
  while (idx < value.length && isWhitespaceCode(value.charCodeAt(idx))) {
    idx += 1;
  }
  if (value[idx] !== "=") {
    return false;
  }
  idx += 1;
  while (idx < value.length) {
    const code = value.charCodeAt(idx);
    if (isWhitespaceCode(code)) {
      idx += 1;
      continue;
    }
    if (code === CHAR_CODE_HASH) {
      const nl = value.indexOf("\n", idx + 1);
      if (nl === -1) {
        return false;
      }
      idx = nl + 1;
      continue;
    }
    break;
  }
  const endIdx = idx + GRAPHQL_MUTATION_KEYWORD.length;
  if (value.slice(idx, endIdx).toLowerCase() !== GRAPHQL_MUTATION_KEYWORD) {
    return false;
  }
  return endIdx >= value.length || !isWordCharCode(value.charCodeAt(endIdx));
}
const BLOCKED_LONG_FLAGS = new Set([
  "--include",
  "--paginate",
  "--slurp",
  "--silent",
  "--cache",
  "--jq",
  "--template",
  "--raw-field",
  "--field",
  "--input",
]);
const BLOCKED_SHORT_FLAGS = new Set(["i", "q", "t", "f", "F"]);
const MUTATING_HTTP_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const MUTATING_API_LONG_FLAGS = new Set(["--field", "--raw-field", "--input"]);
const MUTATING_API_SHORT_FLAGS = new Set(["f", "F"]);
const MUTATING_ISSUE_PR_VERBS = new Set([
  "create",
  "edit",
  "close",
  "reopen",
  "comment",
  "merge",
  "delete",
]);
const MUTATING_WORKFLOW_VERBS = new Set(["run", "enable", "disable"]);

function isBlockedFlag(arg: string): boolean {
  if (arg.startsWith("--")) {
    const eq = arg.indexOf("=");
    const name = eq === -1 ? arg : arg.slice(0, eq);
    return BLOCKED_LONG_FLAGS.has(name);
  }
  if (arg.startsWith("-") && arg.length >= 2) {
    return BLOCKED_SHORT_FLAGS.has(arg[1] ?? "");
  }
  return false;
}

function readShortOrLongFlag(
  args: readonly string[],
  index: number,
  shortFlag: string,
  longFlag: string,
): { readonly value: string; readonly step: number } | undefined {
  const arg = args[index] ?? "";
  if (arg === shortFlag || arg === longFlag) {
    return { value: args[index + 1] ?? "", step: 1 };
  }
  const longPrefix = `${longFlag}=`;
  if (arg.startsWith(longPrefix)) {
    return { value: arg.slice(longPrefix.length), step: 0 };
  }
  if (arg.startsWith(shortFlag) && arg.length > shortFlag.length) {
    const rest = arg.slice(shortFlag.length);
    return { value: rest.startsWith("=") ? rest.slice(1) : rest, step: 0 };
  }
  return undefined;
}

interface ParsedCacheableApiGet {
  readonly endpoint: string;
  readonly hasExtraHeaders: boolean;
}

type CacheableScanStep =
  | { readonly kind: "reject" }
  | { readonly kind: "double-dash" }
  | { readonly kind: "endpoint"; readonly endpoint: string }
  | { readonly kind: "flag"; readonly step: number; readonly extraHeader: boolean };

function scanCacheableToken(args: readonly string[], index: number): CacheableScanStep {
  const arg = args[index] ?? "";
  if (arg === "--") {
    return { kind: "double-dash" };
  }
  if (isBlockedFlag(arg)) {
    return { kind: "reject" };
  }
  const method = readShortOrLongFlag(args, index, "-X", "--method");
  if (method !== undefined) {
    return method.value.toUpperCase() === "GET"
      ? { kind: "flag", step: method.step, extraHeader: false }
      : { kind: "reject" };
  }
  const header = readShortOrLongFlag(args, index, "-H", "--header");
  if (header !== undefined) {
    return /^if-none-match\s*:/i.test(header.value)
      ? { kind: "reject" }
      : { kind: "flag", step: header.step, extraHeader: true };
  }
  if (arg.startsWith("-")) {
    return { kind: "flag", step: 0, extraHeader: true };
  }
  return GRAPHQL_ENDPOINT_PATTERN.test(arg)
    ? { kind: "reject" }
    : { kind: "endpoint", endpoint: arg };
}

function parsePositionalAfterDoubleDash(
  args: readonly string[],
  startIndex: number,
  currentEndpoint: string | undefined,
): string | undefined {
  let endpoint = currentEndpoint;
  for (let i = startIndex; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (GRAPHQL_ENDPOINT_PATTERN.test(arg) || endpoint !== undefined) {
      return undefined;
    }
    endpoint = arg;
  }
  return endpoint;
}

function parseCacheableApiGet(args: readonly string[]): ParsedCacheableApiGet | undefined {
  if (args[0] !== "api") {
    return undefined;
  }
  let endpoint: string | undefined;
  let hasExtraHeaders = false;

  for (let i = 1; i < args.length; i += 1) {
    const token = scanCacheableToken(args, i);
    if (token.kind === "reject") {
      return undefined;
    }
    if (token.kind === "double-dash") {
      endpoint = parsePositionalAfterDoubleDash(args, i + 1, endpoint);
      break;
    }
    if (token.kind === "endpoint") {
      if (endpoint !== undefined) {
        return undefined;
      }
      endpoint = token.endpoint;
      continue;
    }
    hasExtraHeaders ||= token.extraHeader;
    i += token.step;
  }
  return endpoint === undefined ? undefined : { endpoint, hasExtraHeaders };
}

export function detectRequestScope(args: readonly string[]): RateLimitScope {
  if (args[0] !== "api") {
    return "all";
  }
  for (let i = 1; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg === "--") {
      continue;
    }
    const flag =
      readShortOrLongFlag(args, i, "-X", "--method") ??
      readShortOrLongFlag(args, i, "-H", "--header") ??
      readShortOrLongFlag(args, i, "-f", "--raw-field") ??
      readShortOrLongFlag(args, i, "-F", "--field");
    if (flag !== undefined) {
      i += flag.step;
      continue;
    }
    if (!arg.startsWith("-") && GRAPHQL_ENDPOINT_PATTERN.test(arg)) {
      return "graphql";
    }
  }
  return "rest";
}

function isStandaloneBodyFlag(arg: string): boolean {
  if (arg.startsWith("--")) {
    const eq = arg.indexOf("=");
    return MUTATING_API_LONG_FLAGS.has(eq === -1 ? arg : arg.slice(0, eq));
  }
  return arg.startsWith("-") && arg.length >= 2 && MUTATING_API_SHORT_FLAGS.has(arg[1] ?? "");
}

function isMutatingApiRequest(args: readonly string[]): boolean {
  const isGraphql = detectRequestScope(args) === "graphql";
  let explicitMethod: string | undefined;
  let hasRestBodyFlag = false;
  let hasGraphqlMutation = false;

  for (let i = 1; i < args.length; i += 1) {
    const arg = args[i] ?? "";
    if (arg === "--") {
      break;
    }
    const method = readShortOrLongFlag(args, i, "-X", "--method");
    if (method !== undefined) {
      explicitMethod = method.value.toUpperCase();
      i += method.step;
      continue;
    }
    const field =
      readShortOrLongFlag(args, i, "-f", "--raw-field") ??
      readShortOrLongFlag(args, i, "-F", "--field");
    if (field !== undefined) {
      if (isGraphql) {
        hasGraphqlMutation ||= isGraphqlMutationField(field.value);
      } else {
        hasRestBodyFlag = true;
      }
      i += field.step;
      continue;
    }
    hasRestBodyFlag ||= isStandaloneBodyFlag(arg);
  }

  if (isGraphql) {
    return hasGraphqlMutation;
  }
  return explicitMethod === undefined ? hasRestBodyFlag : MUTATING_HTTP_METHODS.has(explicitMethod);
}

export function isMutatingGhRequest(args: readonly string[]): boolean {
  const subcommand = args[0];
  if (subcommand === "api") {
    return isMutatingApiRequest(args);
  }
  if (subcommand === "event" && args[1] === "subscription" && args[2] === "delete") {
    return true;
  }
  const second = args[1] ?? "";
  if ((subcommand === "issue" || subcommand === "pr") && MUTATING_ISSUE_PR_VERBS.has(second)) {
    return true;
  }
  return subcommand === "workflow" && MUTATING_WORKFLOW_VERBS.has(second);
}

function buildAuthScopeDigest(
  ghCommand: string,
  authScope?: string | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const scopeTuple = [
    ghCommand,
    authScope ?? "",
    env.GH_HOST ?? "",
    env.GH_CONFIG_DIR ?? "",
    env.GH_TOKEN ?? "",
    env.GITHUB_TOKEN ?? "",
    env.GH_ENTERPRISE_TOKEN ?? "",
    env.GITHUB_ENTERPRISE_TOKEN ?? "",
  ];
  return createHash("sha256").update(JSON.stringify(scopeTuple)).digest("hex");
}

export interface PreparedRequest {
  readonly execArgs: readonly string[];
  readonly scope: RateLimitScope;
  readonly isMutating: boolean;
  readonly cacheKey?: string | undefined;
  readonly cached?: EtagCacheEntry | undefined;
}

export async function assertBackoffInactive(
  gate: RateLimitGatePort | undefined,
  scope: RateLimitScope,
  nowMs: number,
): Promise<void> {
  const active = gate ? await gate.readActive(scope, nowMs) : undefined;
  if (active === undefined) {
    return;
  }
  const retryAt = new Date(active.untilMs).toISOString();
  throw new DiagnosticError(
    "CapacityRefused",
    `GitHub rate-limit backoff active until ${retryAt} (${active.reason}).`,
    "Wait until retryAt before retrying.",
    { noEffect: true, retryAt },
  );
}

export async function prepareConditionalRequest(
  args: readonly string[],
  etagCache: EtagCachePort | undefined,
  options: { readonly ghCommand: string; readonly authScope?: string | undefined },
): Promise<PreparedRequest> {
  const scope = detectRequestScope(args);
  const isMutating = isMutatingGhRequest(args);
  const cacheable = etagCache === undefined ? undefined : parseCacheableApiGet(args);
  if (etagCache === undefined || cacheable === undefined) {
    return { execArgs: args, scope, isMutating };
  }
  const cacheKey =
    options.authScope === undefined && !cacheable.hasExtraHeaders
      ? buildSharedEtagKey(cacheable.endpoint)
      : [buildAuthScopeDigest(options.ghCommand, options.authScope), ...args].join("\0");
  const cached = await etagCache.get(cacheKey);
  const extraHeaders = Object.entries(buildConditionalHeaders(cached)).flatMap(([k, v]) => [
    "-H",
    `${k}: ${v}`,
  ]);
  return {
    execArgs: ["api", "--include", ...extraHeaders, ...args.slice(1)],
    scope,
    isMutating,
    cacheKey,
    cached,
  };
}

export async function settleGuardedResponse(context: {
  readonly prepared: PreparedRequest;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly nowMs: number;
  readonly etagCache: EtagCachePort | undefined;
  readonly rateLimitGate: RateLimitGatePort | undefined;
  readonly headroomStore: HeadroomSnapshotStore | undefined;
}): Promise<string | undefined> {
  const { prepared, stdout, stderr, exitCode, nowMs, etagCache, rateLimitGate, headroomStore } =
    context;
  const shouldParse =
    prepared.cacheKey !== undefined || rateLimitGate !== undefined || headroomStore !== undefined;
  const parsed: HttpResponse | undefined = shouldParse ? parseIncludedResponse(stdout) : undefined;

  if (headroomStore !== undefined && parsed !== undefined) {
    const defaultResource: RateLimitResource | undefined =
      prepared.scope === "all" ? undefined : prepared.scope;
    const headroom = parseRateLimitReadingFromHeaders(parsed.headers, nowMs, defaultResource);
    if (headroom !== undefined) {
      await headroomStore.record(headroom.resource, headroom.reading);
    }
  }
  if (rateLimitGate !== undefined) {
    await recordBackoff({
      gate: rateLimitGate,
      parsed,
      stderr,
      exitCode,
      nowMs,
      defaultScope: prepared.scope,
    });
  }
  if (etagCache === undefined || prepared.cacheKey === undefined || parsed === undefined) {
    return undefined;
  }
  return applyCacheResolution(etagCache, prepared.cacheKey, parsed, {
    cached: prepared.cached,
    exitCode,
    nowMs,
  });
}

async function recordBackoff(input: {
  readonly gate: RateLimitGatePort;
  readonly parsed: HttpResponse | undefined;
  readonly stderr: string;
  readonly exitCode: number;
  readonly nowMs: number;
  readonly defaultScope: RateLimitScope;
}): Promise<void> {
  const { gate, parsed, stderr, exitCode, nowMs, defaultScope } = input;
  if (parsed !== undefined) {
    const backoff = parseRateLimitBackoff(
      parsed.status,
      parsed.headers,
      parsed.body,
      nowMs,
      defaultScope,
    );
    if (backoff !== undefined) {
      await gate.recordBackoff(backoff, nowMs);
    }
    return;
  }
  if (exitCode !== 0 && STDERR_RATE_LIMIT_PATTERN.test(stderr)) {
    const scope: RateLimitScope = STDERR_SECONDARY_LIMIT_PATTERN.test(stderr)
      ? "all"
      : defaultScope;
    await gate.recordBackoff(
      { scope, untilMs: nowMs + DEFAULT_UNTIMED_BACKOFF_MS, reason: "gh rate limit" },
      nowMs,
    );
  }
}

async function applyCacheResolution(
  cache: EtagCachePort,
  cacheKey: string,
  parsed: HttpResponse,
  state: {
    readonly cached: EtagCacheEntry | undefined;
    readonly exitCode: number;
    readonly nowMs: number;
  },
): Promise<string | undefined> {
  const resolved = resolveConditionalResponse(
    parsed.status,
    parsed.headers,
    parsed.body,
    state.cached,
    state.nowMs,
  );
  if (resolved.outcome === "not-modified") {
    if (state.cached !== undefined && resolved.etag !== state.cached.etag) {
      await cache.set(cacheKey, resolved.cacheEntry);
    }
    return resolved.body;
  }
  if (resolved.outcome === "not-modified-miss") {
    throw new DiagnosticError(
      "UPSTREAM_FAILED",
      "GitHub returned HTTP 304 Not Modified without a cached payload.",
    );
  }
  if (state.exitCode !== 0) {
    return undefined;
  }
  if (resolved.outcome === "ok" && resolved.cacheEntry !== undefined) {
    await cache.set(cacheKey, resolved.cacheEntry);
    return resolved.body;
  }
  if (state.cached !== undefined) {
    await cache.delete(cacheKey);
  }
  return resolved.body;
}
