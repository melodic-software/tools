import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseCloudAgentConfig, type ResolvedCloudAgentConfig } from "./config.ts";
import { createHttpConsolePort } from "./console-port.ts";
import { CloudAgentError, createCloudAgentService } from "./core.ts";
import { isConsoleUnreachableError, toUnsentError } from "./errors.ts";
import type { ConsolePort, FetchPort } from "./port-types.ts";
import {
  TEST_CONFIG,
  TEST_REF,
  TEST_REPOSITORY,
  TEST_RUN_ID,
  TEST_WORKFLOW,
} from "./test-support/config.ts";
import { createFakeGitHub } from "./test-support/github-port.ts";
import { createPolicyExec } from "./test-support/policy-command.ts";

describe("direct-github write routing and pre-dispatch fallback", () => {
  it("parses consoleWriteRouting and consoleProbeTimeoutMs with safe defaults and bounds", () => {
    const defaults = parseCloudAgentConfig(JSON.stringify({ repositories: [TEST_REPOSITORY] }));
    assert.equal(defaults.consoleWriteRouting, "direct-github");
    assert.equal(defaults.consoleProbeTimeoutMs, 1_500);

    const custom = parseCloudAgentConfig(
      JSON.stringify({
        repositories: [TEST_REPOSITORY],
        consoleWriteRouting: "console-first",
        consoleProbeTimeoutMs: 250,
      }),
    );
    assert.equal(custom.consoleWriteRouting, "console-first");
    assert.equal(custom.consoleProbeTimeoutMs, 250);

    const upper = parseCloudAgentConfig(
      JSON.stringify({ repositories: [TEST_REPOSITORY], consoleProbeTimeoutMs: 10_000 }),
    );
    assert.equal(upper.consoleProbeTimeoutMs, 10_000);

    for (const invalid of [
      { consoleWriteRouting: "always-console" },
      { consoleProbeTimeoutMs: 249 },
      { consoleProbeTimeoutMs: 10_001 },
    ]) {
      assert.throws(
        () =>
          parseCloudAgentConfig(JSON.stringify({ repositories: [TEST_REPOSITORY], ...invalid })),
        (err: unknown) => err instanceof CloudAgentError && err.code === "CONFIG_INVALID",
      );
    }
  });

  it("routes dispatch, fixed starts, cancel, and delete directly to GitHub by default even when console is configured", async () => {
    const { port, calls } = createFakeGitHub();
    const consoleCalls: string[] = [];
    const failingConsole: ConsolePort = {
      async dispatchWorkflow() {
        consoleCalls.push("dispatch");
        throw new Error("should not call console dispatch");
      },
      async cancelRun() {
        consoleCalls.push("cancel");
        throw new Error("should not call console cancel");
      },
      async deleteRun() {
        consoleCalls.push("delete");
        throw new Error("should not call console delete");
      },
    };
    const config: ResolvedCloudAgentConfig = {
      ...TEST_CONFIG,
      repoPolicyCommand: ["policy"],
      readonlyRun: { workflow: TEST_WORKFLOW },
      verifyRun: { workflow: TEST_WORKFLOW },
    };
    const service = createCloudAgentService({
      config,
      allowDispatch: true,
      allowDelete: true,
      github: port,
      console: failingConsole,
      exec: createPolicyExec().exec,
    });
    assert.equal(service.listTargets().consoleConfigured, false);

    const dispatched = await service.dispatchWorkflow({
      repository: TEST_REPOSITORY,
      workflow: TEST_WORKFLOW,
    });
    assert.equal(dispatched.via, "github");
    assert.equal(dispatched.transport, "github");

    const started = await service.startFixedRun("readonlyRun", {
      repository: TEST_REPOSITORY,
      title: "Check the title",
      task: "Inspect code",
    });
    assert.equal(started.runId, TEST_RUN_ID);

    const verified = await service.startFixedRun("verifyRun", {
      repository: TEST_REPOSITORY,
      title: "Run unit tests",
      task: "Run npm test",
    });
    assert.equal(verified.runId, TEST_RUN_ID);

    const cancelled = await service.cancelRun({ repository: TEST_REPOSITORY, runId: TEST_RUN_ID });
    assert.equal(cancelled.via, "github");
    assert.equal(cancelled.transport, "github");

    const deleted = await service.deleteRun({ repository: TEST_REPOSITORY, runId: TEST_RUN_ID });
    assert.equal(deleted.via, "github");
    assert.equal(deleted.transport, "github");

    assert.deepEqual(consoleCalls, []);
    assert.ok(calls.includes(`gh.cancel:${TEST_RUN_ID}`));
    assert.ok(calls.includes(`gh.delete:${TEST_RUN_ID}`));
  });

  it("treats pre-dispatch noEffect network resets and AggregateError ECONNREFUSED as reachable fallback triggers", () => {
    const socketClosed = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }),
    });
    const resetErr = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
    });
    const timeoutErr = new DOMException("aborted", "TimeoutError");
    const aggRefused = Object.assign(new TypeError("fetch failed"), {
      cause: new AggregateError(
        [
          Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:43110"), {
            code: "ECONNREFUSED",
          }),
        ],
        "AggregateError",
      ),
    });

    assert.equal(isConsoleUnreachableError(toUnsentError(socketClosed)), true);
    assert.equal(isConsoleUnreachableError(toUnsentError(resetErr)), true);
    assert.equal(isConsoleUnreachableError(toUnsentError(timeoutErr)), true);
    assert.equal(isConsoleUnreachableError(aggRefused), true);
    assert.equal(isConsoleUnreachableError(toUnsentError(aggRefused)), true);

    const liveHttpError = new CloudAgentError(
      "UPSTREAM_FAILED",
      "Console /api/session failed with HTTP 500.",
    );
    assert.equal(isConsoleUnreachableError(toUnsentError(liveHttpError)), false);
  });

  it("wraps cancelRun and deleteRun CSRF failures with toUnsentError and applies probeTimeoutMs to /api/session", async () => {
    const resetErr = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
    });
    const resetPort = createHttpConsolePort({
      baseUrl: "http://127.0.0.1:43110",
      fetchImpl: async () => {
        throw resetErr;
      },
    });

    for (const op of [
      () => resetPort.cancelRun({ repository: TEST_REPOSITORY, runId: 1 }),
      () => resetPort.deleteRun({ repository: TEST_REPOSITORY, runId: 1 }),
    ]) {
      await assert.rejects(
        op,
        (err: unknown) =>
          err instanceof CloudAgentError && Boolean(err.noEffect) && isConsoleUnreachableError(err),
      );
    }

    const hungFetch: FetchPort = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
    const fastProbePort = createHttpConsolePort({
      baseUrl: "http://127.0.0.1:43110",
      fetchImpl: hungFetch,
      defaultTimeoutMs: 30_000,
      probeTimeoutMs: 250,
    });
    const startedAt = Date.now();
    await assert.rejects(
      () =>
        fastProbePort.dispatchWorkflow({
          repository: TEST_REPOSITORY,
          workflow: TEST_WORKFLOW,
          ref: TEST_REF,
          inputs: {},
        }),
      (err: unknown) =>
        err instanceof CloudAgentError &&
        Boolean(err.noEffect) &&
        (err.hint ?? "").includes("consoleProbeTimeoutMs") &&
        isConsoleUnreachableError(err),
    );
    assert.ok(Date.now() - startedAt < 2_000, "probeTimeoutMs must abort /api/session quickly");
  });
});
