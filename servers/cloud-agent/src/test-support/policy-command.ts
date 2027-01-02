import type { ExecPort } from "@melodic-software/github-cli";

import { REPOSITORY_POLICY_SCHEMA_VERSION, type RepositoryPolicy } from "../repository-policy.ts";
import { TEST_REPOSITORY } from "./config.ts";

export const PUBLIC_POLICY: RepositoryPolicy = {
  schemaVersion: REPOSITORY_POLICY_SCHEMA_VERSION,
  repository: TEST_REPOSITORY,
  visibility: "public",
  crossRepositoryRead: true,
  workflowsEnabled: true,
  includedComputeAvailable: true,
  changesAllowed: true,
};

export const PRIVATE_POLICY: RepositoryPolicy = {
  schemaVersion: REPOSITORY_POLICY_SCHEMA_VERSION,
  repository: TEST_REPOSITORY,
  visibility: "private",
  crossRepositoryRead: true,
  workflowsEnabled: true,
  includedComputeAvailable: true,
  changesAllowed: true,
};

type ExecResult = Awaited<ReturnType<ExecPort["execFile"]>>;

export function createPolicyExec(result: Partial<ExecResult> = {}) {
  const calls: { readonly file: string; readonly args: readonly string[] }[] = [];
  const exec: ExecPort = {
    async execFile(file, args) {
      calls.push({ file, args });
      return { stdout: JSON.stringify(PUBLIC_POLICY), stderr: "", exitCode: 0, ...result };
    },
  };
  return { exec, calls };
}
