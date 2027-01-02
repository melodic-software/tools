import {
  type BackoffWindow,
  type ClockPort,
  DiagnosticError,
  type ExecPort,
  formatDiagnosticError,
  type RateLimitGatePort,
} from "@melodic-software/github-cli";

import {
  type AdmissionDecision,
  classifyRefusalCategory,
  findBackoffRefusals,
  findDraftPrRunRefusals,
  findHeadroomRefusals,
  findOtherRunRefusals,
  findReadonlyRunRefusals,
  findVerifyRunRefusals,
  NOT_ENABLED_REFUSAL,
  type Reading,
  type Refusal,
} from "./admission-policy.ts";
import type { FixedRunSettings, ResolvedCloudAgentConfig, WarningPort } from "./config.ts";
import type { FixedRunKind } from "./dispatch-context.ts";
import { CloudAgentError } from "./errors.ts";
import type { GitHubPort, RateLimitStatus, RateLimits } from "./port-types.ts";
import { type RepositoryPolicy, readRepositoryPolicy } from "./repository-policy.ts";

type GatedAction = FixedRunKind | "otherRun" | "issue" | "cancelRun" | "deleteRun";

const ACTION_PHRASE: Readonly<Record<GatedAction, string>> = Object.freeze({
  readonlyRun: "start a read-only run",
  verifyRun: "start a verify run",
  draftPrRun: "start a draft pull request run",
  otherRun: "start a workflow run",
  issue: "create an issue",
  cancelRun: "cancel a run",
  deleteRun: "delete a run",
});

interface RunTarget {
  readonly repository: string;
  readonly usesContextRepositories: boolean;
}

export interface CloudTargetDescription extends Readonly<Record<FixedRunKind, AdmissionDecision>> {
  readonly repository: string;
  readonly contextRepositoriesAllowed: boolean | null;
  readonly rateLimits: RateLimits | null;
}

export interface AdmissionController {
  describe(repository: string): Promise<CloudTargetDescription>;
  authorizeFixedRun(kind: FixedRunKind, target: RunTarget): Promise<FixedRunSettings>;
  authorizeOtherRun(target: RunTarget): Promise<void>;
  authorizeIssue(repository: string): Promise<void>;
  authorizeCancel(repository: string): void;
  authorizeDelete(repository: string): void;
}

const READ_FAILURE = "The read failed.";

function describeWithCause(error: unknown): string {
  const { error: message } = formatDiagnosticError(error);
  const cause = error instanceof Error ? error.cause : undefined;
  return cause === undefined ? message : `${message} Cause: ${String(cause)}`;
}

function createDenial(
  action: GatedAction,
  repository: string,
  reasons: readonly Refusal[],
): CloudAgentError {
  const { code, retryAt } = classifyRefusalCategory(reasons);
  return new CloudAgentError(code, `Cannot ${ACTION_PHRASE[action]} on ${repository}.`, undefined, {
    reasons,
    noEffect: true,
    ...(retryAt === undefined ? {} : { retryAt }),
  });
}

function assertNoRefusals(
  action: GatedAction,
  repository: string,
  reasons: readonly Refusal[],
): void {
  if (reasons.length > 0) {
    throw createDenial(action, repository, reasons);
  }
}

export function createAdmissionController(options: {
  readonly config: ResolvedCloudAgentConfig;
  readonly allowDispatch: boolean;
  readonly allowDelete: boolean;
  readonly github: Pick<
    GitHubPort,
    "getRepositoryMetadata" | "getRestHeadroom" | "getRateLimits" | "readActiveBackoff"
  >;
  readonly exec: ExecPort;
  readonly rateLimitGate?: RateLimitGatePort | undefined;
  readonly log?: WarningPort | undefined;
  readonly clock?: Pick<ClockPort, "now"> | undefined;
}): AdmissionController {
  const { config, github, exec, allowDispatch, allowDelete, log } = options;
  const now = options.clock?.now ?? Date.now;

  async function toReading<T>(
    read: () => Promise<T>,
    describeFailure: (error: unknown) => string = () => READ_FAILURE,
  ): Promise<Reading<T>> {
    try {
      return { known: true, value: await read() };
    } catch (error) {
      const detail = describeFailure(error);
      const rawCause = describeWithCause(error);
      if (rawCause !== detail) {
        log?.(`A cloud-agent read failed: ${rawCause}`);
      }
      return { known: false, detail };
    }
  }

  async function readActiveBackoff(): Promise<BackoffWindow | undefined> {
    if (options.rateLimitGate !== undefined) {
      return options.rateLimitGate.readActive("rest", now());
    }
    return github.readActiveBackoff?.("rest");
  }

  type HeadroomOutcome =
    | { readonly kind: "reading"; readonly reading: Reading<RateLimitStatus> | undefined }
    | { readonly kind: "backoff"; readonly window: BackoffWindow };

  async function resolveCapacityBackoff(error: DiagnosticError): Promise<BackoffWindow> {
    const liveBackoff = await readActiveBackoff();
    if (liveBackoff !== undefined) {
      return liveBackoff;
    }
    const retryMs = error.retryAt === undefined ? Number.NaN : Date.parse(error.retryAt);
    return {
      schemaVersion: 1,
      scope: "rest",
      untilMs: Number.isFinite(retryMs) ? retryMs : now() + 60_000,
      reason: error.message,
      recordedAtMs: now(),
    };
  }

  async function readRestHeadroom(): Promise<HeadroomOutcome> {
    if (config.rateLimitHeadroomFloor === 0) {
      return { kind: "reading", reading: undefined };
    }
    try {
      return { kind: "reading", reading: { known: true, value: await github.getRestHeadroom() } };
    } catch (error) {
      if (error instanceof DiagnosticError && error.code === "CapacityRefused") {
        return { kind: "backoff", window: await resolveCapacityBackoff(error) };
      }
      const rawCause = describeWithCause(error);
      if (rawCause !== READ_FAILURE) {
        log?.(`A cloud-agent read failed: ${rawCause}`);
      }
      return { kind: "reading", reading: { known: false, detail: READ_FAILURE } };
    }
  }

  function readPolicy(repository: string): Promise<Reading<RepositoryPolicy>> {
    return toReading(
      () =>
        readRepositoryPolicy({
          repository,
          command: config.repoPolicyCommand,
          timeoutMs: config.defaultTimeoutMs,
          exec,
        }),
      (error) => (error instanceof DiagnosticError ? error.message : READ_FAILURE),
    );
  }

  async function readVisibility(
    repository: string,
    policy: Reading<RepositoryPolicy>,
  ): Promise<string | undefined> {
    if (policy.known) {
      return policy.value.visibility;
    }
    if (config.repoPolicyCommand !== undefined) {
      return undefined;
    }
    const metadata = await toReading(() => github.getRepositoryMetadata({ repository }));
    return metadata.known ? metadata.value.visibility : undefined;
  }

  function startReading(repository: string) {
    let activeBackoffPromise: Promise<BackoffWindow | undefined> | undefined;
    let policyPromise: Promise<Reading<RepositoryPolicy>> | undefined;
    let restHeadroomPromise: Promise<HeadroomOutcome> | undefined;

    function activeBackoff(): Promise<BackoffWindow | undefined> {
      activeBackoffPromise ??= readActiveBackoff();
      return activeBackoffPromise;
    }

    function policy(): Promise<Reading<RepositoryPolicy>> {
      policyPromise ??= readPolicy(repository);
      return policyPromise;
    }

    function restHeadroom(): Promise<HeadroomOutcome> {
      restHeadroomPromise ??= (async () => {
        if (config.repoPolicyCommand !== undefined) {
          await policy();
        }
        return readRestHeadroom();
      })();
      return restHeadroomPromise;
    }

    return { repository, activeBackoff, policy, restHeadroom };
  }

  async function checkFixedRun(
    kind: FixedRunKind,
    readings: ReturnType<typeof startReading>,
    usesContextRepositories: boolean,
  ): Promise<readonly Refusal[]> {
    const activeBackoff = await readings.activeBackoff();
    if (activeBackoff !== undefined) {
      return findBackoffRefusals(activeBackoff);
    }
    const [policy, headroomOutcome] = await Promise.all([
      readings.policy(),
      readings.restHeadroom(),
    ]);
    if (headroomOutcome.kind === "backoff") {
      return findBackoffRefusals(headroomOutcome.window);
    }
    const request = {
      usesContextRepositories,
      activeBackoff,
      rateLimitHeadroomFloor: config.rateLimitHeadroomFloor,
      restHeadroom: headroomOutcome.reading,
      policy,
      policyCommandConfigured: config.repoPolicyCommand !== undefined,
      publicStartsEnabled: config.publicStartsEnabled,
    };
    switch (kind) {
      case "readonlyRun":
        return findReadonlyRunRefusals({
          ...request,
          visibility: await readVisibility(readings.repository, policy),
        });
      case "verifyRun":
        return findVerifyRunRefusals({
          ...request,
          visibility: await readVisibility(readings.repository, policy),
        });
      case "draftPrRun":
        return findDraftPrRunRefusals(request);
    }
  }

  function assertOptedIn(action: GatedAction, repository: string, optedIn: boolean): void {
    assertNoRefusals(action, repository, optedIn ? [] : [NOT_ENABLED_REFUSAL]);
  }

  return {
    async describe(repository) {
      const readings = startReading(repository);
      const activeBackoff = await readings.activeBackoff();
      const judge = async (kind: FixedRunKind): Promise<AdmissionDecision> => {
        if (config[kind] === undefined) {
          return { allowed: false, reasons: [NOT_ENABLED_REFUSAL] };
        }
        const refusals = await checkFixedRun(kind, readings, false);
        return { allowed: refusals.length === 0, reasons: refusals };
      };
      const [policy, readonlyRun, verifyRun, draftPrRun] = await Promise.all([
        activeBackoff === undefined
          ? readings.policy()
          : Promise.resolve<Reading<RepositoryPolicy>>({
              known: false,
              detail: "Rate-limit backoff active.",
            }),
        judge("readonlyRun"),
        judge("verifyRun"),
        judge("draftPrRun"),
      ]);
      const rateLimits: RateLimits | null =
        activeBackoff === undefined
          ? await (async () => {
              const limitsReading = await toReading(() => github.getRateLimits());
              return limitsReading.known ? limitsReading.value : null;
            })()
          : null;
      return {
        repository,
        contextRepositoriesAllowed: policy.known ? policy.value.crossRepositoryRead : null,
        readonlyRun,
        verifyRun,
        draftPrRun,
        rateLimits,
      };
    },

    async authorizeFixedRun(kind, { repository, usesContextRepositories }) {
      const settings = config[kind];
      if (settings === undefined) {
        throw createDenial(kind, repository, [NOT_ENABLED_REFUSAL]);
      }
      const readings = startReading(repository);
      const refusals = await checkFixedRun(kind, readings, usesContextRepositories);
      assertNoRefusals(kind, repository, refusals);
      return settings;
    },

    async authorizeOtherRun({ repository, usesContextRepositories }) {
      assertOptedIn("otherRun", repository, allowDispatch);
      const activeBackoff = await readActiveBackoff();
      if (activeBackoff !== undefined) {
        assertNoRefusals("otherRun", repository, findBackoffRefusals(activeBackoff));
      }
      const policy =
        config.repoPolicyCommand === undefined ? undefined : await readPolicy(repository);
      const headroomOutcome = await readRestHeadroom();
      if (headroomOutcome.kind === "backoff") {
        assertNoRefusals("otherRun", repository, findBackoffRefusals(headroomOutcome.window));
      }
      assertNoRefusals(
        "otherRun",
        repository,
        findOtherRunRefusals({
          usesContextRepositories,
          activeBackoff,
          rateLimitHeadroomFloor: config.rateLimitHeadroomFloor,
          restHeadroom: headroomOutcome.kind === "reading" ? headroomOutcome.reading : undefined,
          policy,
        }),
      );
    },

    async authorizeIssue(repository) {
      assertOptedIn("issue", repository, allowDispatch);
      const activeBackoff = await readActiveBackoff();
      if (activeBackoff !== undefined) {
        assertNoRefusals("issue", repository, findBackoffRefusals(activeBackoff));
      }
      const headroomOutcome = await readRestHeadroom();
      if (headroomOutcome.kind === "backoff") {
        assertNoRefusals("issue", repository, findBackoffRefusals(headroomOutcome.window));
      }
      assertNoRefusals(
        "issue",
        repository,
        findHeadroomRefusals({
          activeBackoff,
          rateLimitHeadroomFloor: config.rateLimitHeadroomFloor,
          restHeadroom: headroomOutcome.kind === "reading" ? headroomOutcome.reading : undefined,
        }),
      );
    },

    authorizeCancel(repository) {
      assertOptedIn("cancelRun", repository, allowDispatch);
    },

    authorizeDelete(repository) {
      assertOptedIn("deleteRun", repository, allowDelete);
    },
  };
}
