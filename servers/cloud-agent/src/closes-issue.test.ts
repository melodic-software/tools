import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HELP_TEXT, runCli } from "./cli.ts";
import type { ResolvedCloudAgentConfig } from "./config.ts";
import { createCloudAgentService } from "./core.ts";
import {
  STARTED_RUN,
  TEST_CONFIG,
  TEST_REF,
  TEST_REPOSITORY,
  TEST_WORKFLOW,
} from "./test-support/config.ts";
import { createFakeGitHub } from "./test-support/github-port.ts";
import { connectCloudAgent, parseToolJson } from "./test-support/mcp-client.ts";
import { createPolicyExec } from "./test-support/policy-command.ts";

const CONFIG: ResolvedCloudAgentConfig = {
  ...TEST_CONFIG,
  repoPolicyCommand: ["policy"],
  readonlyRun: { workflow: TEST_WORKFLOW },
  verifyRun: { workflow: TEST_WORKFLOW },
  draftPrRun: { workflow: TEST_WORKFLOW },
};
const START = { repository: TEST_REPOSITORY, title: "Check the title", task: "Change it" };
const START_ARGV = ["--repo", START.repository, "--title", "Check the title", "--task", START.task];
const DISPATCH = `gh.dispatch:${TEST_REPOSITORY}:${TEST_WORKFLOW}@${TEST_REF}:`;

function openOptions() {
  const github = createFakeGitHub();
  const policy = createPolicyExec();
  return {
    options: { config: CONFIG, github: github.port, exec: policy.exec },
    readCalls: () => [...github.calls, ...policy.calls],
  };
}

async function callTool(name: string, input: Record<string, unknown>) {
  const { options, readCalls } = openOptions();
  const { client, close } = await connectCloudAgent(options);
  try {
    const result = await client.callTool({ name, arguments: { ...START, ...input } });
    return { result, calls: readCalls() };
  } finally {
    await close();
  }
}

async function callCli(command: string, ...argv: readonly string[]) {
  const { options, readCalls } = openOptions();
  const written = { stdout: "", stderr: "" };
  const io = {
    stdout: (text: string) => {
      written.stdout += text;
    },
    stderr: (text: string) => {
      written.stderr += text;
    },
  };
  const exitCode = await runCli([command, ...START_ARGV, ...argv], { ...options, io });
  return { exitCode, ...written, calls: readCalls() };
}

describe("naming the issue that a draft pull request run completes", () => {
  for (const { name, closesIssue, argv, inputs } of [
    {
      name: "sends the number as closes_issue",
      closesIssue: 223,
      argv: ["--closes-issue", "223"],
      inputs: {
        task_title: START.title,
        task_instructions: START.task,
        closes_issue: "223",
        mode: "draft-pr",
      },
    },
    {
      name: "sends no extra input without it",
      closesIssue: undefined,
      argv: [],
      inputs: { task_title: START.title, task_instructions: START.task, mode: "draft-pr" },
    },
  ]) {
    it(`${name}, over MCP and the CLI`, async () => {
      const overMcp = await callTool("start_draft_pr_cloud_run", { closesIssue });
      const overCli = await callCli("start-draft-pr", ...argv);
      assert.deepEqual(parseToolJson(overMcp.result), STARTED_RUN);
      assert.deepEqual(JSON.parse(overCli.stdout), STARTED_RUN);
      for (const { calls } of [overMcp, overCli]) {
        assert.ok(calls.includes(`${DISPATCH}${JSON.stringify(inputs)}`), JSON.stringify(calls));
      }
    });
  }

  it("refuses a value that is not a positive whole number before any request", async () => {
    for (const closesIssue of [0, -1, 1.5, "223", null]) {
      const { result, calls } = await callTool("start_draft_pr_cloud_run", { closesIssue });
      assert.equal(result.isError, true, JSON.stringify(closesIssue));
      assert.deepEqual(calls, []);
    }
    for (const value of ["0", "-1", "1.5", "#223", "1e3", "", "99999999999999999999"]) {
      const { exitCode, stderr, calls } = await callCli("start-draft-pr", "--closes-issue", value);
      assert.equal(exitCode, 2, value);
      assert.match(JSON.parse(stderr).error, /--closes-issue must be a positive integer/);
      assert.deepEqual(calls, []);
    }
    for (const closesIssue of [0, -1, 1.5, Number.NaN]) {
      const { options, readCalls } = openOptions();
      await assert.rejects(
        () =>
          createCloudAgentService(options).startFixedRun("draftPrRun", { ...START, closesIssue }),
        { code: "USAGE" },
      );
      assert.deepEqual(readCalls(), []);
    }
  });

  it("is refused for read-only and verify runs", async () => {
    for (const cmd of ["start-readonly", "start-verify"]) {
      const overCli = await callCli(cmd, "--closes-issue", "223");
      assert.equal(overCli.exitCode, 2);
      assert.match(JSON.parse(overCli.stderr).error, /Unknown flag "--closes-issue"/);
      assert.deepEqual(overCli.calls, []);
    }

    for (const kind of ["readonlyRun", "verifyRun"] as const) {
      const { options, readCalls } = openOptions();
      await assert.rejects(
        () => createCloudAgentService(options).startFixedRun(kind, { ...START, closesIssue: 223 }),
        { code: "USAGE", message: /Only a draft pull request run/ },
      );
      assert.deepEqual(readCalls(), []);
    }
  });

  it("is described in the help text under start-draft-pr only", () => {
    const [beforeDraft, fromDraft] = HELP_TEXT.split("  start-draft-pr ");
    assert.doesNotMatch(beforeDraft ?? "", /--closes-issue/);
    assert.match(fromDraft ?? "", /\[--closes-issue <num>\]/);
  });
});
