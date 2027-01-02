import { constants } from "node:http2";

import {
  asNumber,
  buildSharedEtagKey,
  type GhRunner,
  parseJsonObject,
  parsePollIntervalMs,
  type ReadRequest,
  type RunSummary,
  readResource,
  toRunSummary,
  type UnavailableReading,
} from "@melodic-software/github-cli";

export type RunStatusReading =
  | {
      readonly kind: "changed";
      readonly run: RunSummary;
      readonly etag?: string | undefined;
      readonly prNumber?: number | undefined;
      readonly pollIntervalMs?: number | undefined;
    }
  | { readonly kind: "unchanged"; readonly pollIntervalMs?: number | undefined }
  | UnavailableReading;

function firstPrNumber(run: Record<string, unknown>): number | undefined {
  const linked = Array.isArray(run.pull_requests)
    ? (run.pull_requests as readonly Record<string, unknown>[])
    : [];
  return linked
    .map((pr) => asNumber(pr.number))
    .find((num) => num !== undefined && Number.isSafeInteger(num) && num > 0);
}

function resolveNotModifiedRun(
  runId: number,
  requestEtag: string | undefined,
  diskCached: { readonly etag: string; readonly body: string } | undefined,
  responseEtag: string | undefined,
  pollIntervalMs: number | undefined,
): RunStatusReading {
  const pollField = pollIntervalMs === undefined ? {} : { pollIntervalMs };
  if (requestEtag === undefined && diskCached !== undefined) {
    const cachedRun = parseJsonObject(diskCached.body, "cached run metadata");
    return {
      kind: "changed",
      run: toRunSummary(cachedRun, runId),
      etag: responseEtag ?? diskCached.etag,
      prNumber: firstPrNumber(cachedRun),
      ...pollField,
    };
  }
  return { kind: "unchanged", ...pollField };
}

/**
 * Reads one workflow run. Uses the shared disk ETag cache when no in-memory `etag` is supplied,
 * so restarted waits send `If-None-Match` and avoid charging unchanged 304 responses to the REST limit.
 */
export async function readRunStatus(
  runner: GhRunner,
  request: ReadRequest & {
    readonly repository: string;
    readonly runId: number;
    readonly etag?: string | undefined;
  },
): Promise<RunStatusReading> {
  const apiPath = `/repos/${request.repository}/actions/runs/${request.runId}`;
  const cacheKey = buildSharedEtagKey(apiPath);
  const diskCached =
    request.etag === undefined && runner.etagCache !== undefined
      ? await runner.etagCache.get(cacheKey)
      : undefined;
  const effectiveEtag = request.etag ?? diskCached?.etag;

  const args = [
    "api",
    "--include",
    apiPath,
    ...(effectiveEtag === undefined ? [] : ["-H", `If-None-Match: ${effectiveEtag}`]),
  ];
  const reading = await readResource(runner, args, request);
  if (reading.kind !== "response") {
    return reading;
  }
  const { response } = reading;
  const pollIntervalMs = parsePollIntervalMs(response);
  if (response.status === constants.HTTP_STATUS_NOT_MODIFIED) {
    return resolveNotModifiedRun(
      request.runId,
      request.etag,
      diskCached,
      response.headers.get("etag"),
      pollIntervalMs,
    );
  }

  const etag = response.headers.get("etag");
  if (etag !== undefined && runner.etagCache !== undefined) {
    await runner.etagCache.set(cacheKey, { etag, body: response.body, storedAtMs: request.now() });
  }
  const run = parseJsonObject(response.body, "run metadata");
  return {
    kind: "changed",
    run: toRunSummary(run, request.runId),
    etag,
    prNumber: firstPrNumber(run),
    ...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
  };
}
