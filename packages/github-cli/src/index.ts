export { detectRequestScope, isMutatingGhRequest } from "./conditional-request.ts";
export {
  DiagnosticError,
  type DiagnosticErrorOptions,
  type DiagnosticPayload,
  exitCodeForError,
  formatDiagnosticError,
  type GitHubCliErrorCode,
} from "./errors.ts";
export {
  buildConditionalHeaders,
  buildSharedEtagKey,
  type ConditionalResolution,
  createDiskEtagCache,
  DEFAULT_ETAG_CACHE_MAX_ENTRIES,
  DEFAULT_ETAG_CACHE_MAX_ENTRY_BYTES,
  type DiskEtagCacheOptions,
  ETAG_CACHE_SCHEMA_VERSION,
  type EtagCacheEntry,
  type EtagCachePort,
  etagCacheFileName,
  type HeaderSource,
  normalizeApiPath,
  resolveConditionalResponse,
  resolveDefaultCachePath,
} from "./etag-cache.ts";
export {
  classifyEventListenFallback,
  type EventListenFallbackClassification,
  type EventListenFallbackKind,
  type PreferredCapabilityAdvisory,
} from "./event-fallback.ts";
export {
  headerNumber,
  parseIncludedResponse,
  parsePollIntervalMs,
  RATE_LIMIT_HEADER,
  type ReadRequest,
  readResource,
  type UnavailableReading,
} from "./http-response.ts";
export type { ClockPort, ExecPort } from "./ports.ts";
export {
  BACKOFF_WINDOW_SCHEMA_VERSION,
  type BackoffWindow,
  createFileRateLimitGate,
  DEFAULT_MAX_BACKOFF_MS,
  DEFAULT_UNTIMED_BACKOFF_MS,
  type FileRateLimitGateOptions,
  type ParsedRateLimitBackoff,
  parseRateLimitBackoff,
  parseRetryAfterMs,
  type RateLimitGatePort,
  type RateLimitScope,
  type RecordBackoffInput,
} from "./rate-limit-gate.ts";
export {
  createFileHeadroomStore,
  DEFAULT_HEADROOM_MAX_AGE_MS,
  DEFAULT_RATE_LIMIT_HEADROOM_FLOOR,
  type FileHeadroomStoreOptions,
  HEADROOM_SNAPSHOT_SCHEMA_VERSION,
  type HeadroomSnapshotStore,
  isRateLimitReadingFresh,
  parseRateLimitReadingFromHeaders,
  type RateLimitReading,
  type RateLimitResource,
  type RateLimitSnapshot,
} from "./rate-limit-headroom.ts";
export {
  assertPositiveInt,
  assertRepositoryName,
  buildGitHubResourceUrl,
  isRepositoryName,
  isRunCompleted,
  type PrStatusSummary,
  type ResourceKind,
  type RunJobSummary,
  type RunStatusSummary,
  type RunSummary,
  readPrStatus,
  readRunJobs,
  toRunSummary,
} from "./resources.ts";
export { MS_PER_SECOND } from "./time-units.ts";
export {
  asNumber,
  asString,
  createGhRunner,
  formatGhFailure,
  type GhRunner,
  type GhRunnerOptions,
  nodeExecPort,
  parseExternalJson,
  parseJsonObject,
  splitRepo,
} from "./transport.ts";
export {
  createFileWritePacer,
  createNoopWritePacer,
  DEFAULT_WRITE_PACER_INTERVAL_MS,
  DEFAULT_WRITE_PACER_STALE_LOCK_MS,
  type FileWritePacerOptions,
  WRITE_PACER_SCHEMA_VERSION,
  type WritePacerPort,
  type WritePacerState,
} from "./write-pacer.ts";
