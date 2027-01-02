import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  createDiskEtagCache,
  createFileHeadroomStore,
  createFileRateLimitGate,
  createNoopWritePacer,
  DiagnosticError,
  type ExecPort,
} from "@melodic-software/github-cli";

import { createAdmissionController } from "./admission-controller.ts";
import type { ResolvedCloudAgentConfig } from "./config.ts";
import { CloudAgentError } from "./errors.ts";
import { createGhGitHubPort } from "./github-port.ts";
import { TEST_CONFIG, TEST_REPOSITORY, TEST_WORKFLOW } from "./test-support/config.ts";
import { createFakeGitHub } from "./test-support/github-port.ts";
import { createPolicyExec, PRIVATE_POLICY } from "./test-support/policy-command.ts";

const CONFIG: ResolvedCloudAgentConfig = {
  ...TEST_CONFIG,
  repositories: [TEST_REPOSITORY, "acme/repo-2", "acme/repo-3"],
  repoPolicyCommand: ["gh", "preflight", "policy", "-R"],
  rateLimitHeadroomFloor: 500,
  readonlyRun: { workflow: TEST_WORKFLOW },
  verifyRun: { workflow: TEST_WORKFLOW },
  draftPrRun: { workflow: TEST_WORKFLOW },
};

describe("createAdmissionController", () => {
  it("fails fast with CapacityRefused + retryAt and 0 outbound gh calls when BackoffWindow is active", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cloud-agent-backoff-"));
    try {
      const nowMs = Date.parse("2027-01-02T12:00:00.000Z");
      const untilMs = nowMs + 5_000;
      const rateLimitGate = createFileRateLimitGate({ filePath: join(dir, "backoff-window.json") });
      await rateLimitGate.recordBackoff(
        { scope: "rest", untilMs, reason: "HTTP 429 Retry-After" },
        nowMs,
      );

      let ghExecCalls = 0;
      const ghExec: ExecPort = {
        async execFile() {
          ghExecCalls += 1;
          throw new Error("should not spawn gh when backoff is active");
        },
      };
      const policy = createPolicyExec();
      const github = createGhGitHubPort({
        exec: ghExec,
        etagCache: createDiskEtagCache({ cacheDir: join(dir, "etags") }),
        rateLimitGate,
        writePacer: createNoopWritePacer(),
        headroomStore: createFileHeadroomStore({ filePath: join(dir, "headroom.json") }),
        now: () => nowMs,
      });

      const controller = createAdmissionController({
        config: CONFIG,
        allowDispatch: true,
        allowDelete: false,
        github,
        exec: policy.exec,
        rateLimitGate,
        clock: { now: () => nowMs },
      });

      await assert.rejects(
        () =>
          controller.authorizeFixedRun("readonlyRun", {
            repository: TEST_REPOSITORY,
            usesContextRepositories: false,
          }),
        (err: unknown) =>
          err instanceof CloudAgentError &&
          err.code === "CapacityRefused" &&
          err.retryAt === new Date(untilMs).toISOString() &&
          err.reasons?.[0]?.code === "RATE_LIMIT_BACKOFF_ACTIVE",
      );
      assert.equal(ghExecCalls, 0);
      assert.equal(policy.calls.length, 0);

      const desc = await controller.describe(TEST_REPOSITORY);
      assert.equal(desc.readonlyRun.allowed, false);
      assert.equal(desc.readonlyRun.reasons[0]?.code, "RATE_LIMIT_BACKOFF_ACTIVE");
      assert.equal(desc.verifyRun.allowed, false);
      assert.equal(desc.draftPrRun.allowed, false);
      assert.equal(desc.rateLimits, null);
      assert.equal(ghExecCalls, 0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reuses passive fresh RateLimitSnapshot in describe and avoids duplicate /user calls", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cloud-agent-headroom-reuse-"));
    try {
      const nowMs = Date.parse("2027-01-02T12:00:00.000Z");
      const resetIso = "2027-01-02T13:00:00.000Z";
      const resetSec = Math.floor(Date.parse(resetIso) / 1000);
      const headroomStore = createFileHeadroomStore({ filePath: join(dir, "headroom.json") });
      const userCalls: string[][] = [];
      const ghExec: ExecPort = {
        async execFile(_cmd, args) {
          userCalls.push([...args]);
          return {
            stdout: `HTTP/2.0 200 OK\r\nX-RateLimit-Remaining: 4500\r\nX-RateLimit-Reset: ${resetSec}\r\nX-RateLimit-Resource: core\r\n\r\n{}`,
            stderr: "",
            exitCode: 0,
          };
        },
      };

      const github = createGhGitHubPort({
        exec: ghExec,
        etagCache: createDiskEtagCache({ cacheDir: join(dir, "etags") }),
        rateLimitGate: createFileRateLimitGate({ filePath: join(dir, "backoff.json") }),
        writePacer: createNoopWritePacer(),
        headroomStore,
        now: () => nowMs,
      });

      const policyExec = createPolicyExec({ stdout: JSON.stringify(PRIVATE_POLICY) });
      const controller = createAdmissionController({
        config: CONFIG,
        allowDispatch: false,
        allowDelete: false,
        github,
        exec: policyExec.exec,
        clock: { now: () => nowMs },
      });

      const first = await controller.describe(TEST_REPOSITORY);
      assert.equal(first.readonlyRun.allowed, true);
      assert.equal(first.verifyRun.allowed, true);
      assert.equal(first.draftPrRun.allowed, true);
      assert.deepEqual(first.rateLimits, {
        rest: { remaining: 4500, resetsAt: resetIso },
        graphql: null,
      });
      assert.equal(userCalls.length, 1);
      assert.equal(policyExec.calls.length, 1);

      const second = await controller.describe(TEST_REPOSITORY);
      assert.equal(second.readonlyRun.allowed, true);
      assert.equal(userCalls.length, 1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("throws CapacityRefused when REST headroom is below rateLimitHeadroomFloor", async () => {
    const { port } = createFakeGitHub({ remainingApiCalls: 120 });
    const controller = createAdmissionController({
      config: CONFIG,
      allowDispatch: true,
      allowDelete: false,
      github: port,
      exec: createPolicyExec({ stdout: JSON.stringify(PRIVATE_POLICY) }).exec,
    });

    await assert.rejects(
      () =>
        controller.authorizeFixedRun("verifyRun", {
          repository: TEST_REPOSITORY,
          usesContextRepositories: false,
        }),
      (err: unknown) =>
        err instanceof CloudAgentError &&
        err.code === "CapacityRefused" &&
        err.retryAt === "2030-01-01T00:00:00.000Z" &&
        err.reasons?.[0]?.code === "RATE_LIMIT_HEADROOM_LOW",
    );
  });

  it("rejects mismatched repository in repoPolicyCommand output as STATE_UNKNOWN PolicyDenied", async () => {
    const { port } = createFakeGitHub();
    const wrongRepo = { ...PRIVATE_POLICY, repository: "acme/other-repo" };
    const controller = createAdmissionController({
      config: CONFIG,
      allowDispatch: true,
      allowDelete: false,
      github: port,
      exec: createPolicyExec({ stdout: JSON.stringify(wrongRepo) }).exec,
    });

    await assert.rejects(
      () =>
        controller.authorizeFixedRun("draftPrRun", {
          repository: TEST_REPOSITORY,
          usesContextRepositories: false,
        }),
      (err: unknown) =>
        err instanceof CloudAgentError &&
        err.code === "PolicyDenied" &&
        err.reasons?.[0]?.code === "STATE_UNKNOWN",
    );
  });

  it("falls back to repository metadata without repoPolicyCommand and fails closed on private or errors", async () => {
    const noPolicyConfig = { ...CONFIG, repoPolicyCommand: undefined, publicStartsEnabled: true };
    const { port: publicPort } = createFakeGitHub({
      metadata: { [TEST_REPOSITORY]: { id: 1001, visibility: "public", isPrivate: false } },
    });
    const publicController = createAdmissionController({
      config: noPolicyConfig,
      allowDispatch: true,
      allowDelete: false,
      github: publicPort,
      exec: createPolicyExec().exec,
    });
    const allowed = await publicController.authorizeFixedRun("readonlyRun", {
      repository: TEST_REPOSITORY,
      usesContextRepositories: false,
    });
    assert.equal(allowed.workflow, TEST_WORKFLOW);

    const publicOffController = createAdmissionController({
      config: { ...noPolicyConfig, publicStartsEnabled: false },
      allowDispatch: true,
      allowDelete: false,
      github: publicPort,
      exec: createPolicyExec().exec,
    });
    await assert.rejects(
      () =>
        publicOffController.authorizeFixedRun("readonlyRun", {
          repository: TEST_REPOSITORY,
          usesContextRepositories: false,
        }),
      (err: unknown) =>
        err instanceof CloudAgentError &&
        err.code === "PolicyDenied" &&
        err.reasons?.[0]?.code === "PUBLIC_STARTS_OFF",
    );

    const { port: privatePort } = createFakeGitHub({
      metadata: { [TEST_REPOSITORY]: { id: 1001, visibility: "private", isPrivate: true } },
    });
    const privateController = createAdmissionController({
      config: noPolicyConfig,
      allowDispatch: true,
      allowDelete: false,
      github: privatePort,
      exec: createPolicyExec().exec,
    });
    await assert.rejects(
      () =>
        privateController.authorizeFixedRun("readonlyRun", {
          repository: TEST_REPOSITORY,
          usesContextRepositories: false,
        }),
      (err: unknown) =>
        err instanceof CloudAgentError &&
        err.code === "PolicyDenied" &&
        err.reasons?.[0]?.code === "STATE_UNKNOWN",
    );

    const failingMetaController = createAdmissionController({
      config: noPolicyConfig,
      allowDispatch: true,
      allowDelete: false,
      github: {
        ...publicPort,
        async getRepositoryMetadata() {
          throw new Error("metadata lookup failed");
        },
      },
      exec: createPolicyExec().exec,
    });
    await assert.rejects(
      () =>
        failingMetaController.authorizeFixedRun("verifyRun", {
          repository: TEST_REPOSITORY,
          usesContextRepositories: false,
        }),
      (err: unknown) =>
        err instanceof CloudAgentError &&
        err.code === "PolicyDenied" &&
        err.reasons?.[0]?.code === "STATE_UNKNOWN",
    );
  });

  it("preserves CapacityRefused with retryAt when backoff activates during headroom probe", async () => {
    const retryAt = "2030-01-01T00:05:00.000Z";
    const { port } = createFakeGitHub();
    const controller = createAdmissionController({
      config: CONFIG,
      allowDispatch: true,
      allowDelete: false,
      github: {
        ...port,
        async getRestHeadroom() {
          throw new DiagnosticError("CapacityRefused", "Rate limit backoff active", undefined, {
            retryAt,
          });
        },
      },
      exec: createPolicyExec({ stdout: JSON.stringify(PRIVATE_POLICY) }).exec,
    });

    await assert.rejects(
      () =>
        controller.authorizeFixedRun("readonlyRun", {
          repository: TEST_REPOSITORY,
          usesContextRepositories: false,
        }),
      (err: unknown) =>
        err instanceof CloudAgentError &&
        err.code === "CapacityRefused" &&
        err.retryAt === retryAt &&
        err.reasons?.[0]?.code === "RATE_LIMIT_BACKOFF_ACTIVE",
    );
  });
});
