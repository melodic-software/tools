import type { BackoffWindow } from "@melodic-software/github-cli";

import type { RateLimitStatus } from "./port-types.ts";
import { REPOSITORY_VISIBILITY, type RepositoryPolicy } from "./repository-policy.ts";

export const DISPATCH_TOOL_NAME = "dispatch_cloud_workflow";

export const REFUSAL_CODE = Object.freeze({
  notEnabled: "NOT_ENABLED",
  workflowsDisabled: "WORKFLOWS_DISABLED",
  includedComputeExhausted: "INCLUDED_COMPUTE_EXHAUSTED",
  publicStartsOff: "PUBLIC_STARTS_OFF",
  contextRepositoriesOff: "CONTEXT_REPOSITORIES_OFF",
  changesNotAllowed: "CHANGES_NOT_ALLOWED",
  stateUnknown: "STATE_UNKNOWN",
  rateLimitHeadroomLow: "RATE_LIMIT_HEADROOM_LOW",
  rateLimitBackoffActive: "RATE_LIMIT_BACKOFF_ACTIVE",
} as const);

export type RefusalCode = (typeof REFUSAL_CODE)[keyof typeof REFUSAL_CODE];

const CAPACITY_REFUSAL_CODES: ReadonlySet<RefusalCode> = new Set([
  REFUSAL_CODE.rateLimitHeadroomLow,
  REFUSAL_CODE.rateLimitBackoffActive,
]);

export function isCapacityRefusalCode(code: RefusalCode): boolean {
  return CAPACITY_REFUSAL_CODES.has(code);
}

export interface Refusal {
  readonly code: RefusalCode;
  readonly message: string;
  readonly retryAt?: string | undefined;
}

export interface AdmissionDecision {
  readonly allowed: boolean;
  readonly reasons: readonly Refusal[];
}

export type Reading<T> =
  { readonly known: true; readonly value: T } | { readonly known: false; readonly detail: string };

interface CapacityRequest {
  readonly activeBackoff?: BackoffWindow | undefined;
  readonly rateLimitHeadroomFloor: number;
  readonly restHeadroom: Reading<RateLimitStatus> | undefined;
}

interface RunRequest extends CapacityRequest {
  readonly usesContextRepositories: boolean;
}

interface FixedRunRequest extends RunRequest {
  readonly policy: Reading<RepositoryPolicy>;
  readonly policyCommandConfigured: boolean;
  readonly publicStartsEnabled: boolean;
}

interface NonMutatingRunRequest extends FixedRunRequest {
  readonly visibility: string | undefined;
}

interface OtherRunRequest extends RunRequest {
  readonly policy: Reading<RepositoryPolicy> | undefined;
}

export const NOT_ENABLED_REFUSAL: Refusal = Object.freeze({
  code: REFUSAL_CODE.notEnabled,
  message: "This is turned off here. Work locally, or ask the operator.",
});

export function classifyRefusalCategory(refusals: readonly Refusal[]): {
  readonly code: "PolicyDenied" | "CapacityRefused";
  readonly retryAt?: string | undefined;
} {
  if (refusals.length > 0 && refusals.every((refusal) => isCapacityRefusalCode(refusal.code))) {
    let latestMs = Number.NEGATIVE_INFINITY;
    let latestIso: string | undefined;
    for (const refusal of refusals) {
      if (refusal.retryAt === undefined) {
        continue;
      }
      const parsed = Date.parse(refusal.retryAt);
      if (Number.isFinite(parsed) && parsed > latestMs) {
        latestMs = parsed;
        latestIso = refusal.retryAt;
      }
    }
    return { code: "CapacityRefused", ...(latestIso === undefined ? {} : { retryAt: latestIso }) };
  }
  return { code: "PolicyDenied" };
}

function stateUnknown(subject: string, detail: string): Refusal {
  return {
    code: REFUSAL_CODE.stateUnknown,
    message: `Could not read ${subject}. Work locally, or try again later. Cause: ${detail}`,
  };
}

function policyUnknown(detail: string): Refusal {
  return stateUnknown("this repository's policy", detail);
}

export function findBackoffRefusals(activeBackoff: BackoffWindow | undefined): readonly Refusal[] {
  if (activeBackoff === undefined) {
    return [];
  }
  const retryAt = new Date(activeBackoff.untilMs).toISOString();
  return [
    {
      code: REFUSAL_CODE.rateLimitBackoffActive,
      message: `GitHub API rate-limit backoff is active until ${retryAt} (${activeBackoff.reason}). Await retryAt before retrying.`,
      retryAt,
    },
  ];
}

export function findHeadroomRefusals(request: CapacityRequest): readonly Refusal[] {
  const backoffRefusals = findBackoffRefusals(request.activeBackoff);
  if (backoffRefusals.length > 0) {
    return backoffRefusals;
  }
  const { restHeadroom, rateLimitHeadroomFloor } = request;
  if (restHeadroom === undefined || rateLimitHeadroomFloor === 0) {
    return [];
  }
  if (!restHeadroom.known) {
    return [stateUnknown("the REST rate-limit headroom", restHeadroom.detail)];
  }
  const { remaining, resetsAt } = restHeadroom.value;
  if (remaining >= rateLimitHeadroomFloor) {
    return [];
  }
  return [
    {
      code: REFUSAL_CODE.rateLimitHeadroomLow,
      message: `${remaining} REST API calls remain and ${rateLimitHeadroomFloor} are kept as headroom. Await retryAt before retrying.`,
      retryAt: resetsAt,
    },
  ];
}

function findWorkflowsEnabledRefusals(policy: RepositoryPolicy): readonly Refusal[] {
  if (policy.workflowsEnabled === true) {
    return [];
  }
  if (policy.workflowsEnabled === false) {
    return [
      {
        code: REFUSAL_CODE.workflowsDisabled,
        message: "Workflows are disabled for this repository. Work locally.",
      },
    ];
  }
  return [
    stateUnknown(
      "whether workflows are enabled",
      "The repository policy does not state workflowsEnabled.",
    ),
  ];
}

function findIncludedComputeRefusals(policy: RepositoryPolicy): readonly Refusal[] {
  if (policy.visibility === REPOSITORY_VISIBILITY.public) {
    return [];
  }
  if (policy.includedComputeAvailable === true) {
    return [];
  }
  if (policy.includedComputeAvailable === false) {
    return [
      {
        code: REFUSAL_CODE.includedComputeExhausted,
        message: "Included cloud compute for non-public repositories is exhausted. Work locally.",
      },
    ];
  }
  return [
    stateUnknown(
      "included cloud compute availability",
      "The repository policy does not state includedComputeAvailable.",
    ),
  ];
}

function findContextRefusals(
  policy: RepositoryPolicy,
  usesContextRepositories: boolean,
): readonly Refusal[] {
  if (policy.crossRepositoryRead || !usesContextRepositories) {
    return [];
  }
  return [
    {
      code: REFUSAL_CODE.contextRepositoriesOff,
      message:
        "Runs on this repository may not read other repositories. Remove the context repositories, or work locally.",
    },
  ];
}

function findRepositoryPolicyRefusals(
  policy: RepositoryPolicy,
  request: RunRequest,
): readonly Refusal[] {
  return [
    ...findWorkflowsEnabledRefusals(policy),
    ...findIncludedComputeRefusals(policy),
    ...findContextRefusals(policy, request.usesContextRepositories),
  ];
}

function findPublicTargetRefusals(
  visibility: string | undefined,
  publicStartsEnabled: boolean,
): readonly Refusal[] {
  if (publicStartsEnabled || visibility !== REPOSITORY_VISIBILITY.public) {
    return [];
  }
  return [
    {
      code: REFUSAL_CODE.publicStartsOff,
      message: `This repository is public, so anyone can read the task and the result. Starts that no person approves are turned off for it. ${DISPATCH_TOOL_NAME} (CLI: dispatch), which a person approves, still works for this repository if it is turned on.`,
    },
  ];
}

function findFixedRunPolicyRefusals(
  policy: RepositoryPolicy,
  request: FixedRunRequest,
): readonly Refusal[] {
  return [
    ...findPublicTargetRefusals(policy.visibility, request.publicStartsEnabled),
    ...findRepositoryPolicyRefusals(policy, request),
  ];
}

function findChangePermissionRefusals(policy: RepositoryPolicy): readonly Refusal[] {
  if (policy.changesAllowed ?? true) {
    return [];
  }
  return [
    {
      code: REFUSAL_CODE.changesNotAllowed,
      message: "This repository does not allow cloud runs to change it. Work locally.",
    },
  ];
}

function findNonMutatingPolicyRefusals(request: NonMutatingRunRequest): readonly Refusal[] {
  const { policy, policyCommandConfigured, usesContextRepositories, visibility } = request;
  if (policy.known) {
    return findFixedRunPolicyRefusals(policy.value, request);
  }
  const needsNoPolicy =
    !policyCommandConfigured &&
    visibility === REPOSITORY_VISIBILITY.public &&
    !usesContextRepositories;
  return [
    ...findPublicTargetRefusals(visibility, request.publicStartsEnabled),
    ...(needsNoPolicy ? [] : [policyUnknown(policy.detail)]),
  ];
}

function findDraftPrPolicyRefusals(request: FixedRunRequest): readonly Refusal[] {
  const { policy } = request;
  if (!policy.known) {
    return [policyUnknown(policy.detail)];
  }
  return [
    ...findFixedRunPolicyRefusals(policy.value, request),
    ...findChangePermissionRefusals(policy.value),
  ];
}

function findOtherRunPolicyRefusals(request: OtherRunRequest): readonly Refusal[] {
  const { policy } = request;
  if (policy === undefined) {
    return [];
  }
  if (!policy.known) {
    return [policyUnknown(policy.detail)];
  }
  return findRepositoryPolicyRefusals(policy.value, request);
}

export function findReadonlyRunRefusals(request: NonMutatingRunRequest): readonly Refusal[] {
  return [...findHeadroomRefusals(request), ...findNonMutatingPolicyRefusals(request)];
}

export function findVerifyRunRefusals(request: NonMutatingRunRequest): readonly Refusal[] {
  return [...findHeadroomRefusals(request), ...findNonMutatingPolicyRefusals(request)];
}

export function findDraftPrRunRefusals(request: FixedRunRequest): readonly Refusal[] {
  return [...findHeadroomRefusals(request), ...findDraftPrPolicyRefusals(request)];
}

export function findOtherRunRefusals(request: OtherRunRequest): readonly Refusal[] {
  return [...findHeadroomRefusals(request), ...findOtherRunPolicyRefusals(request)];
}
