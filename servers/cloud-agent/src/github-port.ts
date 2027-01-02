import {
  asNumber,
  asString,
  createDiskEtagCache,
  createFileHeadroomStore,
  createFileRateLimitGate,
  createFileWritePacer,
  createGhRunner,
  DEFAULT_HEADROOM_MAX_AGE_MS,
  DiagnosticError,
  type EtagCachePort,
  type ExecPort,
  type GhRunner,
  type HeadroomSnapshotStore,
  headerNumber,
  isRateLimitReadingFresh,
  MS_PER_SECOND,
  parseIncludedResponse,
  parseJsonObject,
  RATE_LIMIT_HEADER,
  type RateLimitGatePort,
  type RateLimitReading,
  type RateLimitScope,
  readPrStatus,
  readRunJobs,
  splitRepo,
  toRunSummary,
  type WritePacerPort,
} from "@melodic-software/github-cli";

import { CloudAgentError } from "./errors.ts";
import type { GitHubPort, RateLimitStatus } from "./port-types.ts";
import { REPOSITORY_VISIBILITY } from "./repository-policy.ts";

const REST_HEADROOM_REQUEST = ["/user"];

async function resolveIssueNodeId(
  runner: GhRunner,
  repository: string,
  issueNumber: number,
): Promise<string> {
  const { owner, name } = splitRepo(repository);
  const query =
    "query($owner:String!,$name:String!,$num:Int!){repository(owner:$owner,name:$name){issue(number:$num){id}}}";
  const out = await runner.runGh([
    "api",
    "graphql",
    "-f",
    `query=${query}`,
    "-f",
    `owner=${owner}`,
    "-f",
    `name=${name}`,
    "-F",
    `num=${issueNumber}`,
  ]);
  const doc = parseJsonObject(out, "graphql issue id");
  const data = doc.data as Record<string, unknown> | undefined;
  const repo = data?.repository as Record<string, unknown> | undefined;
  const issue = repo?.issue as Record<string, unknown> | undefined;
  const id = asString(issue?.id);
  if (id === "") {
    throw new CloudAgentError(
      "UPSTREAM_FAILED",
      `Could not resolve GraphQL node ID for ${repository}#${issueNumber}.`,
    );
  }
  return id;
}

export interface CreateGhGitHubPortOptions {
  readonly exec?: ExecPort | undefined;
  readonly ghCommand?: string | undefined;
  readonly defaultTimeoutMs?: number | undefined;
  readonly etagCache?: EtagCachePort | undefined;
  readonly rateLimitGate?: RateLimitGatePort | undefined;
  readonly writePacer?: WritePacerPort | undefined;
  readonly headroomStore?: HeadroomSnapshotStore | undefined;
  readonly headroomMaxAgeMs?: number | undefined;
  readonly now?: (() => number) | undefined;
}

export function createGhGitHubPort(options: CreateGhGitHubPortOptions = {}): GitHubPort {
  const etagCache = options.etagCache ?? createDiskEtagCache();
  const rateLimitGate = options.rateLimitGate ?? createFileRateLimitGate();
  const writePacer = options.writePacer ?? createFileWritePacer();
  const headroomStore = options.headroomStore ?? createFileHeadroomStore();
  const headroomMaxAgeMs = options.headroomMaxAgeMs ?? DEFAULT_HEADROOM_MAX_AGE_MS;
  const now = options.now ?? Date.now;

  const runner = createGhRunner({
    exec: options.exec,
    ghCommand: options.ghCommand,
    defaultTimeoutMs: options.defaultTimeoutMs,
    etagCache,
    rateLimitGate,
    writePacer,
    headroomStore,
    now,
  });

  let inMemoryRestReading: RateLimitReading | undefined;

  async function readFreshPassive(
    resource: "rest" | "graphql",
  ): Promise<RateLimitStatus | undefined> {
    const nowMs = now();
    const snapshot = await headroomStore.read();
    const candidate =
      resource === "rest" ? (snapshot?.rest ?? inMemoryRestReading) : snapshot?.graphql;
    if (isRateLimitReadingFresh(candidate, nowMs, headroomMaxAgeMs)) {
      return { remaining: candidate.remaining, resetsAt: candidate.resetsAt };
    }
    return undefined;
  }

  function parseRestHeaders(stdout: string): RateLimitStatus {
    const response = parseIncludedResponse(stdout);
    const remaining = response && headerNumber(response, RATE_LIMIT_HEADER.remaining);
    const resetSec = response && headerNumber(response, RATE_LIMIT_HEADER.reset);
    if (remaining === undefined || resetSec === undefined) {
      throw new CloudAgentError("UPSTREAM_FAILED", "GitHub's answer has no rate limit headers.");
    }
    const resetsAt = new Date(resetSec * MS_PER_SECOND).toISOString();
    inMemoryRestReading = { remaining, resetsAt, capturedAtMs: now() };
    return { remaining, resetsAt };
  }

  async function probeRestHeadroom(): Promise<RateLimitStatus> {
    const fresh = await readFreshPassive("rest");
    if (fresh !== undefined) {
      return fresh;
    }
    try {
      const stdout = await runner.runGh(["api", "--include", ...REST_HEADROOM_REQUEST]);
      return parseRestHeaders(stdout);
    } catch (error) {
      if (error instanceof DiagnosticError && error.code === "CapacityRefused") {
        throw error;
      }
      const passive = await readFreshPassive("rest");
      if (passive !== undefined) {
        return passive;
      }
      throw error;
    }
  }

  return {
    async getRepositoryMetadata(request) {
      const { owner, name } = splitRepo(request.repository);
      const out = await runner.runGh([
        "api",
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`,
      ]);
      const doc = parseJsonObject(out, `repository metadata (${request.repository})`);
      const id = asNumber(doc.id);
      if (id === undefined || !Number.isSafeInteger(id) || id <= 0) {
        throw new CloudAgentError(
          "UPSTREAM_FAILED",
          `GitHub repository metadata for "${request.repository}" returned no valid positive integer id.`,
        );
      }
      const fullName = asString(doc.full_name).trim();
      if (fullName !== "" && fullName.toLowerCase() !== request.repository.toLowerCase()) {
        throw new CloudAgentError(
          "UPSTREAM_FAILED",
          `Repository "${request.repository}" resolved to unexpected full_name "${fullName}".`,
          "Use the canonical owner/name slug for contextRepos.",
        );
      }
      const isPrivate = typeof doc.private === "boolean" ? doc.private : true;
      const rawVisibility = asString(doc.visibility).trim().toLowerCase();
      const impliedVisibility = isPrivate
        ? REPOSITORY_VISIBILITY.private
        : REPOSITORY_VISIBILITY.public;
      const visibility = rawVisibility === "" ? impliedVisibility : rawVisibility;
      return { id, visibility, isPrivate };
    },

    getRestHeadroom: probeRestHeadroom,

    async getRateLimits() {
      const rest = await probeRestHeadroom();
      const graphql = (await readFreshPassive("graphql")) ?? null;
      return { rest, graphql };
    },

    readActiveBackoff(scope: RateLimitScope = "rest") {
      return rateLimitGate.readActive(scope, now());
    },

    async dispatchWorkflow(request) {
      const args: string[] = [
        "api",
        "-X",
        "POST",
        `/repos/${request.repository}/actions/workflows/${encodeURIComponent(request.workflow)}/dispatches`,
        "-f",
        `ref=${request.ref}`,
        "-F",
        "return_run_details=true",
      ];
      for (const [key, value] of Object.entries(request.inputs)) {
        args.push("-f", `inputs[${key}]=${value}`);
      }
      const out = await runner.runGh(args);
      if (out.trim() === "") {
        return { via: "github" };
      }
      const doc = parseJsonObject(out, "workflow dispatch");
      return {
        workflowRunId: asNumber(doc.workflow_run_id),
        runUrl: asString(doc.run_url) || undefined,
        htmlUrl: asString(doc.html_url) || undefined,
        via: "github",
      };
    },

    async createIssue(request) {
      const args: string[] = [
        "api",
        "-X",
        "POST",
        `/repos/${request.repository}/issues`,
        "-f",
        `title=${request.title}`,
        "-f",
        `body=${request.body}`,
      ];
      for (const label of request.labels) {
        args.push("-f", `labels[]=${label}`);
      }
      const out = await runner.runGh(args);
      const doc = parseJsonObject(out, "create issue");
      const number = asNumber(doc.number);
      const url = asString(doc.html_url);
      if (number === undefined || url === "") {
        throw new CloudAgentError(
          "UPSTREAM_FAILED",
          "GitHub create issue response missing number or html_url.",
        );
      }
      return { number, url };
    },

    async linkSubIssue(request) {
      const [parentId, childId] = await Promise.all([
        resolveIssueNodeId(runner, request.repository, request.parentIssueNumber),
        resolveIssueNodeId(runner, request.repository, request.childIssueNumber),
      ]);
      const mutation =
        "mutation($parentId:ID!,$childId:ID!){addSubIssue(input:{issueId:$parentId,subIssueId:$childId}){subIssue{number}}}";
      await runner.runGh([
        "api",
        "graphql",
        "-H",
        "GraphQL-Features: sub_issues",
        "-f",
        `query=${mutation}`,
        "-f",
        `parentId=${parentId}`,
        "-f",
        `childId=${childId}`,
      ]);
    },

    async addIssueLabels(request) {
      if (request.labels.length === 0) {
        return;
      }
      const args: string[] = [
        "api",
        "-X",
        "POST",
        `/repos/${request.repository}/issues/${request.issueNumber}/labels`,
      ];
      for (const label of request.labels) {
        args.push("-f", `labels[]=${label}`);
      }
      await runner.runGh(args);
    },

    async getIssueStatus(request) {
      const { owner, name } = splitRepo(request.repository);
      const query =
        "query($owner:String!,$name:String!,$num:Int!){repository(owner:$owner,name:$name){issue(number:$num){number title state url labels(first:30){pageInfo{hasNextPage} nodes{name}} subIssues(first:50){pageInfo{hasNextPage} nodes{number title state}}}}}";
      const out = await runner.runGh([
        "api",
        "graphql",
        "-H",
        "GraphQL-Features: sub_issues",
        "-f",
        `query=${query}`,
        "-f",
        `owner=${owner}`,
        "-f",
        `name=${name}`,
        "-F",
        `num=${request.issueNumber}`,
      ]);
      const doc = parseJsonObject(out, "issue status");
      const issue = (
        (doc.data as Record<string, unknown> | undefined)?.repository as
          | Record<string, unknown>
          | undefined
      )?.issue as Record<string, unknown> | undefined;
      if (!issue) {
        throw new CloudAgentError(
          "UPSTREAM_FAILED",
          `Issue ${request.repository}#${request.issueNumber} not found.`,
        );
      }
      const labelsConn = issue.labels as Record<string, unknown> | undefined;
      const subsConn = issue.subIssues as Record<string, unknown> | undefined;
      const labelNodes =
        (labelsConn?.nodes as readonly Record<string, unknown>[] | undefined) ?? [];
      const subNodes = (subsConn?.nodes as readonly Record<string, unknown>[] | undefined) ?? [];
      return {
        number: asNumber(issue.number) ?? request.issueNumber,
        title: asString(issue.title),
        state: asString(issue.state),
        url: asString(issue.url),
        labels: labelNodes.map((n) => asString(n.name)).filter((n) => n !== ""),
        labelsTruncated: Boolean(
          (labelsConn?.pageInfo as Record<string, unknown> | undefined)?.hasNextPage,
        ),
        subIssues: subNodes.map((n) => ({
          number: asNumber(n.number) ?? 0,
          title: asString(n.title),
          state: asString(n.state),
        })),
        subIssuesTruncated: Boolean(
          (subsConn?.pageInfo as Record<string, unknown> | undefined)?.hasNextPage,
        ),
      };
    },

    async getRunStatus(request) {
      const [runRaw, jobs] = await Promise.all([
        runner.runGh(["api", `/repos/${request.repository}/actions/runs/${request.runId}`]),
        readRunJobs(runner, request),
      ]);
      return { ...toRunSummary(parseJsonObject(runRaw, "run status"), request.runId), jobs };
    },

    getPrStatus: (request) => readPrStatus(runner, request),

    async cancelRun(request) {
      await runner.runGh([
        "api",
        "-X",
        "POST",
        `/repos/${request.repository}/actions/runs/${request.runId}/cancel`,
      ]);
    },

    async deleteRun(request) {
      await runner.runGh([
        "api",
        "-X",
        "DELETE",
        `/repos/${request.repository}/actions/runs/${request.runId}`,
      ]);
    },
  };
}
