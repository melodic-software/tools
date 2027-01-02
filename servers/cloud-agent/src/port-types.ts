import type {
  BackoffWindow,
  PrStatusSummary,
  RateLimitScope,
  RunStatusSummary,
} from "@melodic-software/github-cli";

export type CloudAgentTransport = "console" | "github" | "gh-fallback";

export type FetchPort = (url: string, init?: RequestInit) => Promise<Response>;

interface DispatchWorkflowRequest {
  readonly repository: string;
  readonly workflow: string;
  readonly ref: string;
  readonly inputs: Readonly<Record<string, string>>;
}

export interface DispatchWorkflowResult {
  readonly workflowRunId?: number | undefined;
  readonly runUrl?: string | undefined;
  readonly htmlUrl?: string | undefined;
  readonly via: "github" | "console";
  readonly transport?: CloudAgentTransport | undefined;
  readonly fallbackReason?: string | undefined;
}

interface CreateIssueRequest {
  readonly repository: string;
  readonly title: string;
  readonly body: string;
  readonly labels: readonly string[];
}

export interface CreatedIssue {
  readonly number: number;
  readonly url: string;
}

export interface IssueStatusSummary {
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly url: string;
  readonly labels: readonly string[];
  readonly labelsTruncated: boolean;
  readonly subIssues: readonly {
    readonly number: number;
    readonly title: string;
    readonly state: string;
  }[];
  readonly subIssuesTruncated: boolean;
}

interface RepositoryMetadata {
  readonly id: number;
  readonly visibility: string;
  readonly isPrivate: boolean;
}

export interface RateLimitStatus {
  readonly remaining: number;
  readonly resetsAt: string;
}

export interface RateLimits {
  readonly rest: RateLimitStatus;
  readonly graphql: RateLimitStatus | null;
}

export interface GitHubPort {
  getRepositoryMetadata(request: { readonly repository: string }): Promise<RepositoryMetadata>;
  getRestHeadroom(): Promise<RateLimitStatus>;
  getRateLimits(): Promise<RateLimits>;
  readActiveBackoff?(scope?: RateLimitScope): Promise<BackoffWindow | undefined>;
  dispatchWorkflow(request: DispatchWorkflowRequest): Promise<DispatchWorkflowResult>;
  createIssue(request: CreateIssueRequest): Promise<CreatedIssue>;
  linkSubIssue(request: {
    readonly repository: string;
    readonly parentIssueNumber: number;
    readonly childIssueNumber: number;
  }): Promise<void>;
  addIssueLabels(request: {
    readonly repository: string;
    readonly issueNumber: number;
    readonly labels: readonly string[];
  }): Promise<void>;
  getIssueStatus(request: {
    readonly repository: string;
    readonly issueNumber: number;
  }): Promise<IssueStatusSummary>;
  getRunStatus(request: {
    readonly repository: string;
    readonly runId: number;
  }): Promise<RunStatusSummary>;
  getPrStatus(request: {
    readonly repository: string;
    readonly prNumber: number;
  }): Promise<PrStatusSummary>;
  cancelRun(request: { readonly repository: string; readonly runId: number }): Promise<void>;
  deleteRun(request: { readonly repository: string; readonly runId: number }): Promise<void>;
}

export interface ConsolePort {
  dispatchWorkflow(request: DispatchWorkflowRequest): Promise<DispatchWorkflowResult>;
  cancelRun(request: { readonly repository: string; readonly runId: number }): Promise<void>;
  deleteRun(request: { readonly repository: string; readonly runId: number }): Promise<void>;
}
