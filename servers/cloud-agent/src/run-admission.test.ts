import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ResolvedCloudAgentConfig } from "./config.ts";
import { CloudAgentError, createCloudAgentService } from "./core.ts";
import type { ConsolePort } from "./port-types.ts";
import {
  STARTED_RUN,
  TEST_CONFIG,
  TEST_CONTEXT_REPOSITORY,
  TEST_REF,
  TEST_REPOSITORY,
  TEST_WORKFLOW,
} from "./test-support/config.ts";
import { createFakeGitHub } from "./test-support/github-port.ts";
import { createPolicyExec, PUBLIC_POLICY } from "./test-support/policy-command.ts";

const CONFIG: ResolvedCloudAgentConfig = {
  ...TEST_CONFIG,
  consoleWriteRouting: "console-first",
  repositories: [TEST_REPOSITORY, TEST_CONTEXT_REPOSITORY],
  repoPolicyCommand: ["policy"],
  readonlyRun: { workflow: "fixed.yml", capability: "custom" },
  verifyRun: { workflow: "fixed.yml", capability: "custom" },
  draftPrRun: { workflow: "fixed.yml" },
};
const OPT_INS = { allowDispatch: true, allowDelete: true };
const START = { repository: TEST_REPOSITORY, title: "Check the title", task: "Look around" };
const DISPATCH = { repository: TEST_REPOSITORY, workflow: TEST_WORKFLOW };
const ISSUE = { repository: TEST_REPOSITORY, title: "Task", body: "" };
const RUN = { repository: TEST_REPOSITORY, runId: 7 };

function createRecordingConsole() {
  const calls: string[] = [];
  const record =
    <T>(name: string, result: T) =>
    async () => {
      calls.push(name);
      return result;
    };
  const port: ConsolePort = {
    dispatchWorkflow: record("dispatch", { workflowRunId: 9, via: "console" as const }),
    cancelRun: record("cancel", undefined),
    deleteRun: record("delete", undefined),
  };
  return { port, calls };
}

function openService(options: {
  readonly config?: ResolvedCloudAgentConfig;
  readonly optIns?: { readonly allowDispatch?: boolean; readonly allowDelete?: boolean };
  readonly policy?: object;
  readonly github?: ReturnType<typeof createFakeGitHub>;
}) {
  const github = options.github ?? createFakeGitHub();
  const localConsole = createRecordingConsole();
  const service = createCloudAgentService({
    config: options.config ?? CONFIG,
    ...options.optIns,
    github: github.port,
    console: localConsole.port,
    exec: createPolicyExec({ stdout: JSON.stringify({ ...PUBLIC_POLICY, ...options.policy }) })
      .exec,
  });
  return { service, githubCalls: github.calls, consoleCalls: localConsole.calls };
}

function rejectsWith(code: string, reasons?: readonly string[]) {
  return (error: unknown) => {
    assert.ok(error instanceof CloudAgentError);
    assert.equal(error.code, code);
    assert.deepEqual(
      error.reasons?.map((reason) => reason.code),
      reasons,
    );
    return true;
  };
}

describe("actions without their opt-in", () => {
  it("refuses every changing action and calls nothing when nothing is enabled", async () => {
    const { service, githubCalls, consoleCalls } = openService({ config: TEST_CONFIG });
    const attempts = [
      () => service.startFixedRun("readonlyRun", START),
      () => service.startFixedRun("verifyRun", START),
      () => service.startFixedRun("draftPrRun", START),
      () => service.dispatchWorkflow(DISPATCH),
      () => service.delegateIssue(ISSUE),
      () => service.delegateIssue({ ...ISSUE, triggerLabels: ["run-agent"] }),
      () => service.delegateIssue({ ...ISSUE, workflow: TEST_WORKFLOW }),
      () => service.cancelRun(RUN),
      () => service.deleteRun(RUN),
    ];
    for (const attempt of attempts) {
      await assert.rejects(attempt, rejectsWith("PolicyDenied", ["NOT_ENABLED"]));
    }
    assert.deepEqual(githubCalls, []);
    assert.deepEqual(consoleCalls, []);
  });

  it("keeps the dispatch and delete opt-ins apart", async () => {
    const dispatchOnly = openService({ optIns: { allowDispatch: true } });
    await assert.rejects(
      () => dispatchOnly.service.deleteRun(RUN),
      rejectsWith("PolicyDenied", ["NOT_ENABLED"]),
    );
    const deleteOnly = openService({ optIns: { allowDelete: true } });
    await assert.rejects(
      () => deleteOnly.service.cancelRun(RUN),
      rejectsWith("PolicyDenied", ["NOT_ENABLED"]),
    );
    assert.equal((await deleteOnly.service.deleteRun(RUN)).deleted, true);
    assert.deepEqual(deleteOnly.consoleCalls, ["delete"]);
  });

  it("does not let the dispatch opt-in enable a start tool that is not configured", async () => {
    const { service, consoleCalls } = openService({ config: TEST_CONFIG, optIns: OPT_INS });
    await assert.rejects(
      () => service.startFixedRun("draftPrRun", START),
      rejectsWith("PolicyDenied", ["NOT_ENABLED"]),
    );
    assert.deepEqual(consoleCalls, []);
  });
});

describe("refused starts and delegations", () => {
  it("creates nothing when the policy refuses (workflows disabled or compute exhausted)", async () => {
    const { service, githubCalls, consoleCalls } = openService({
      optIns: OPT_INS,
      policy: { visibility: "private", workflowsEnabled: false, includedComputeAvailable: false },
    });
    const codes = ["WORKFLOWS_DISABLED", "INCLUDED_COMPUTE_EXHAUSTED"];
    const attempts = [
      () => service.startFixedRun("readonlyRun", START),
      () => service.startFixedRun("verifyRun", START),
      () => service.startFixedRun("draftPrRun", START),
      () => service.dispatchWorkflow(DISPATCH),
      () => service.delegateIssue({ ...ISSUE, workflow: TEST_WORKFLOW }),
      () => service.delegateIssue({ ...ISSUE, triggerLabels: ["run-agent"] }),
    ];
    for (const run of attempts) {
      await assert.rejects(run, rejectsWith("PolicyDenied", codes));
    }
    assert.deepEqual(githubCalls, []);
    assert.deepEqual(consoleCalls, []);
  });

  it("asks the policy before it looks up a context repository", async () => {
    const { service, githubCalls, consoleCalls } = openService({
      optIns: OPT_INS,
      policy: { crossRepositoryRead: false },
    });
    const contextRepos = [TEST_CONTEXT_REPOSITORY];
    for (const attempt of [
      () => service.startFixedRun("readonlyRun", { ...START, contextRepos }),
      () => service.startFixedRun("verifyRun", { ...START, contextRepos }),
      () => service.startFixedRun("draftPrRun", { ...START, contextRepos }),
      () => service.dispatchWorkflow({ ...DISPATCH, contextRepos }),
      () => service.delegateIssue({ ...ISSUE, workflow: TEST_WORKFLOW, contextRepos }),
    ]) {
      await assert.rejects(attempt, rejectsWith("PolicyDenied", ["CONTEXT_REPOSITORIES_OFF"]));
    }
    assert.deepEqual(githubCalls, []);
    assert.deepEqual(consoleCalls, []);
  });

  it("leaves dispatch and delegate alone where public starts are off", async () => {
    const { service, consoleCalls } = openService({
      config: { ...CONFIG, publicStartsEnabled: false },
      optIns: OPT_INS,
    });
    const { readonlyRun, verifyRun, draftPrRun } = await service.describeTarget(DISPATCH);
    for (const { reasons } of [readonlyRun, verifyRun, draftPrRun]) {
      assert.deepEqual(
        reasons.map((reason) => reason.code),
        ["PUBLIC_STARTS_OFF"],
      );
    }
    await service.dispatchWorkflow(DISPATCH);
    await service.delegateIssue({ ...ISSUE, workflow: TEST_WORKFLOW });
    assert.deepEqual(consoleCalls, ["dispatch", "dispatch"]);
  });

  it("cancels while rate-limit headroom is low", async () => {
    const { service, consoleCalls } = openService({
      config: { ...CONFIG, rateLimitHeadroomFloor: 500 },
      optIns: OPT_INS,
      github: createFakeGitHub({ remainingApiCalls: 1 }),
    });
    assert.equal((await service.cancelRun(RUN)).cancelled, true);
    assert.deepEqual(consoleCalls, ["cancel"]);
  });
});

describe("starting a run in a fixed mode", () => {
  const modes = [
    { kind: "readonlyRun", mode: "readonly" },
    { kind: "verifyRun", mode: "verify" },
    { kind: "draftPrRun", mode: "draft-pr" },
  ] as const;
  for (const { kind, mode } of modes) {
    it(`starts ${kind} as ${mode}, whatever the caller or the settings add`, async () => {
      const github = createFakeGitHub();
      const tampered = {
        workflow: "fixed.yml",
        capability: "pr",
        mode: "pr",
        inputs: { mode: "pr" },
      };
      const service = createCloudAgentService({
        config: { ...CONFIG, [kind]: tampered },
        github: github.port,
        exec: createPolicyExec().exec,
      });
      const extras = { mode: "pr", inputs: { mode: "pr" }, workflow: "other.yml", ref: "x" };
      const result = await service.startFixedRun(kind, { ...START, ...extras });
      assert.deepEqual(result, STARTED_RUN);
      assert.equal(
        github.calls.at(-1),
        `gh.dispatch:${TEST_REPOSITORY}:fixed.yml@${TEST_REF}:{"task_title":"Check the title","task_instructions":"Look around","capability":"pr","mode":"${mode}"}`,
      );
    });
  }

  it("passes verified context repositories on", async () => {
    const github = createFakeGitHub();
    const service = createCloudAgentService({
      config: CONFIG,
      github: github.port,
      exec: createPolicyExec().exec,
    });
    await service.startFixedRun("draftPrRun", {
      ...START,
      contextRepos: [TEST_CONTEXT_REPOSITORY],
    });
    assert.equal(
      github.calls.at(-1),
      `gh.dispatch:${TEST_REPOSITORY}:fixed.yml@${TEST_REF}:{"task_title":"Check the title","task_instructions":"Look around","context_repos":"${TEST_CONTEXT_REPOSITORY}","context_repo_ids":"1001","mode":"draft-pr"}`,
    );
  });

  it("refuses a context repository that the operator did not list, and reads nothing", async () => {
    const { service, githubCalls, consoleCalls } = openService({ optIns: OPT_INS });
    const contextRepos = [TEST_CONTEXT_REPOSITORY, "acme/unlisted"];
    for (const { kind } of modes) {
      await assert.rejects(
        () => service.startFixedRun(kind, { ...START, contextRepos }),
        rejectsWith("ALLOWLIST_DENIED"),
      );
    }
    assert.deepEqual(githubCalls, []);
    assert.deepEqual(consoleCalls, []);
    await service.dispatchWorkflow({ ...DISPATCH, contextRepos });
    await service.delegateIssue({ ...ISSUE, workflow: TEST_WORKFLOW, contextRepos });
    assert.deepEqual(consoleCalls, ["dispatch", "dispatch"]);
  });

  it("accepts a task of 1 to 4000 characters", async () => {
    const { service, consoleCalls } = openService({});
    for (const task of ["", "  \n", "a".repeat(4_001)]) {
      await assert.rejects(
        () => service.startFixedRun("readonlyRun", { ...START, task }),
        rejectsWith("USAGE"),
      );
    }
    assert.deepEqual(consoleCalls, []);
    await service.startFixedRun("readonlyRun", { ...START, task: "a".repeat(4_000) });
    assert.deepEqual(consoleCalls, ["dispatch"]);
  });

  it("says not to start again when GitHub returns no run ID", async () => {
    const service = createCloudAgentService({
      config: CONFIG,
      github: createFakeGitHub({ workflowRunId: undefined }).port,
      exec: createPolicyExec().exec,
    });
    assert.deepEqual(await service.startFixedRun("readonlyRun", START), {
      repository: TEST_REPOSITORY,
      note: "The run started but its ID is unknown. Do not start it again.",
    });
  });
});

describe("raw context inputs", () => {
  it("refuses each one alone, in any letter case and with either separator", async () => {
    const { service, githubCalls, consoleCalls } = openService({ optIns: OPT_INS });
    for (const key of [
      "context_repos",
      "context-repos",
      "Context_Repo_Ids",
      "context_repo-ids",
      "prefetch_urls",
      "PREFETCH-URLS",
    ]) {
      const inputs = { [key]: TEST_CONTEXT_REPOSITORY };
      const withInputs = { ...ISSUE, workflow: TEST_WORKFLOW, inputs };
      const withoutWorkflow = { ...ISSUE, inputs };
      const asIssueKey = { ...ISSUE, workflow: TEST_WORKFLOW, issueNumberInputKey: key };
      await assert.rejects(
        () => service.dispatchWorkflow({ ...DISPATCH, inputs }),
        rejectsWith("USAGE"),
      );
      await assert.rejects(() => service.delegateIssue(withInputs), rejectsWith("USAGE"));
      await assert.rejects(() => service.delegateIssue(withoutWorkflow), rejectsWith("USAGE"));
      await assert.rejects(() => service.delegateIssue(asIssueKey), rejectsWith("USAGE"));
    }
    assert.deepEqual(githubCalls, []);
    assert.deepEqual(consoleCalls, []);
  });
});

describe("workflow options without a workflow", () => {
  it("refuses each one, even with a trigger label", async () => {
    const { service, githubCalls } = openService({ optIns: OPT_INS });
    for (const option of [
      { contextRepos: [TEST_CONTEXT_REPOSITORY] },
      { prefetchUrls: ["https://example.com/"] },
      { inputs: { hold: "true" } },
      { ref: TEST_REF },
      { issueNumberInputKey: "issue" },
    ]) {
      for (const triggerLabels of [[], ["run-agent"]]) {
        await assert.rejects(
          () => service.delegateIssue({ ...ISSUE, ...option, triggerLabels }),
          rejectsWith("USAGE"),
        );
      }
    }
    assert.deepEqual(githubCalls, []);
    await service.delegateIssue({ ...ISSUE, contextRepos: [], prefetchUrls: [], inputs: {} });
    assert.deepEqual(githubCalls, [`gh.createIssue:${TEST_REPOSITORY}:Task`]);
  });
});

describe("a dispatch without a clear answer", () => {
  it("reports that the run may have started, omits raw error text, and logs the cause once", async () => {
    for (const thrown of [
      new CloudAgentError("UPSTREAM_FAILED", "secret token leak from upstream stderr"),
      new TypeError("raw socket reset detail"),
    ]) {
      const logs: string[] = [];
      const base = createFakeGitHub();
      const service = createCloudAgentService({
        config: { ...CONFIG, consoleWriteRouting: "direct-github", publicStartsEnabled: true },
        github: {
          ...base.port,
          async dispatchWorkflow() {
            throw thrown;
          },
        },
        exec: createPolicyExec({ stdout: JSON.stringify(PUBLIC_POLICY) }).exec,
        log: (message) => logs.push(message),
      });

      await assert.rejects(
        () => service.startFixedRun("readonlyRun", START),
        (err: unknown) => {
          assert.ok(err instanceof CloudAgentError);
          assert.equal(err.code, "UPSTREAM_FAILED");
          assert.match(err.message, /may have started/i);
          assert.doesNotMatch(err.message, /secret token leak|raw socket reset/);
          assert.match(err.hint ?? "", /before you start it again/i);
          return true;
        },
      );
      assert.equal(logs.length, 1);
      assert.match(logs[0] ?? "", /secret token leak|raw socket reset/);
    }
  });

  it("rethrows a noEffect error unchanged without rewriting it as uncertain", async () => {
    const logs: string[] = [];
    const base = createFakeGitHub();
    const refused = new CloudAgentError("UPSTREAM_FAILED", "local refusal before send", undefined, {
      noEffect: true,
    });
    const service = createCloudAgentService({
      config: { ...CONFIG, consoleWriteRouting: "direct-github", publicStartsEnabled: true },
      github: {
        ...base.port,
        async dispatchWorkflow() {
          throw refused;
        },
      },
      exec: createPolicyExec({ stdout: JSON.stringify(PUBLIC_POLICY) }).exec,
      log: (message) => logs.push(message),
    });

    await assert.rejects(
      () => service.startFixedRun("verifyRun", START),
      (err: unknown) => err === refused,
    );
    assert.deepEqual(logs, []);
  });
});
