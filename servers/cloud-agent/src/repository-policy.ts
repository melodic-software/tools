import { type ExecPort, parseExternalJson } from "@melodic-software/github-cli";
import { z } from "zod";

import { describeSchemaIssues } from "./config.ts";
import { CloudAgentError } from "./errors.ts";

export const REPOSITORY_VISIBILITY = Object.freeze({
  public: "public",
  private: "private",
  internal: "internal",
} as const);

export const REPOSITORY_POLICY_SCHEMA_VERSION = "repository-policy.v1";

const POLICY_SOURCE = "the repository policy command";

const RepositoryPolicySchema = z.object({
  schemaVersion: z.literal(REPOSITORY_POLICY_SCHEMA_VERSION),
  repository: z.string(),
  visibility: z.enum(REPOSITORY_VISIBILITY),
  crossRepositoryRead: z.boolean(),
  workflowsEnabled: z.boolean().nullable(),
  includedComputeAvailable: z.boolean().nullable(),
  changesAllowed: z.boolean().nullable(),
});

export type RepositoryPolicy = z.infer<typeof RepositoryPolicySchema>;

function parseRepositoryPolicy(raw: string, repository: string): RepositoryPolicy {
  const parsed = RepositoryPolicySchema.safeParse(parseExternalJson(raw, POLICY_SOURCE));
  if (!parsed.success) {
    throw new CloudAgentError(
      "UPSTREAM_FAILED",
      `Unexpected output from ${POLICY_SOURCE}: ${describeSchemaIssues(parsed.error)}`,
    );
  }
  if (parsed.data.repository.toLowerCase() !== repository.toLowerCase()) {
    throw new CloudAgentError(
      "UPSTREAM_FAILED",
      `Expected policy for ${repository}, but ${POLICY_SOURCE} described another repository.`,
      undefined,
      { cause: parsed.data.repository },
    );
  }
  return parsed.data;
}

/** Error messages reach the caller. Raw command output goes only in the error's `cause`. */
export async function readRepositoryPolicy(options: {
  readonly repository: string;
  readonly command: readonly string[] | undefined;
  readonly timeoutMs: number;
  readonly exec: ExecPort;
}): Promise<RepositoryPolicy> {
  const [file, ...args] = options.command ?? [];
  if (file === undefined) {
    throw new CloudAgentError("PRECONDITION_FAILED", "No repository policy command is configured.");
  }
  const result = await options.exec.execFile(file, [...args, options.repository], {
    timeoutMs: options.timeoutMs,
  });
  if (result.timedOut) {
    throw new CloudAgentError(
      "UPSTREAM_FAILED",
      `Timed out after ${options.timeoutMs}ms waiting for ${POLICY_SOURCE}.`,
    );
  }
  if (result.exitCode !== 0) {
    throw new CloudAgentError(
      "UPSTREAM_FAILED",
      `Failed to run ${POLICY_SOURCE}: exit code ${result.exitCode}.`,
      undefined,
      { cause: result.stderr.trim() || undefined },
    );
  }
  return parseRepositoryPolicy(result.stdout, options.repository);
}
