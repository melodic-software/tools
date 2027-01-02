import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HELP_TEXT, runCli } from "./cli.ts";
import type { ResolvedCloudAgentConfig } from "./config.ts";
import {
  STARTED_RUN,
  TEST_CONFIG,
  TEST_CONTEXT_REPOSITORY,
  TEST_REF,
  TEST_REPOSITORY,
  TEST_WORKFLOW,
} from "./test-support/config.ts";
import { API_RESET, createFakeGitHub } from "./test-support/github-port.ts";
import { connectCloudAgent, parseToolJson } from "./test-support/mcp-client.ts";
import { createPolicyExec, PUBLIC_POLICY } from "./test-support/policy-command.ts";

const FIXED_MODE = { workflow: TEST_WORKFLOW };
const CONFIG: ResolvedCloudAgentConfig = {
  ...TEST_CONFIG,
  repositories: [TEST_REPOSITORY, TEST_CONTEXT_REPOSITORY],
  rateLimitHeadroomFloor: 500,
  repoPolicyCommand: ["policy"],
  readonlyRun: FIXED_MODE,
  verifyRun: FIXED_MODE,
  draftPrRun: FIXED_MODE,
};

interface Scenario {
  readonly name: string;
  readonly config?: ResolvedCloudAgentConfig;
  readonly state?: Parameters<typeof createFakeGitHub>[0];
  readonly policy?: object;
  readonly tool: string;
  readonly input: Record<string, unknown>;
  readonly argv: readonly string[];
  readonly expectedCode: "PolicyDenied" | "CapacityRefused";
  readonly expectedReasons: readonly string[];
}

interface Answer {
  readonly code?: string;
  readonly retryAt?: string;
  readonly reasons?: readonly { readonly code: string }[];
  readonly contextRepositoriesAllowed?: boolean | null;
}

const START_INPUT = { repository: TEST_REPOSITORY, title: "Check the title", task: "Look around" };
const START_ARGV = [
  "--repo",
  TEST_REPOSITORY,
  "--title",
  "Check the title",
  "--task",
  "Look around",
];

const SCENARIOS: readonly Scenario[] = [
  {
    name: "a read-only start when REST headroom is low (CapacityRefused)",
    state: { remainingApiCalls: 10 },
    tool: "start_readonly_cloud_run",
    input: START_INPUT,
    argv: ["start-readonly", ...START_ARGV],
    expectedCode: "CapacityRefused",
    expectedReasons: ["RATE_LIMIT_HEADROOM_LOW"],
  },
  {
    name: "a verify start when backoff window is active (CapacityRefused)",
    state: {
      activeBackoff: {
        schemaVersion: 1,
        scope: "rest",
        untilMs: Date.parse(API_RESET),
        reason: "HTTP 429 Retry-After",
        recordedAtMs: Date.parse(API_RESET) - 60_000,
      },
    },
    tool: "start_verify_cloud_run",
    input: START_INPUT,
    argv: ["start-verify", ...START_ARGV],
    expectedCode: "CapacityRefused",
    expectedReasons: ["RATE_LIMIT_BACKOFF_ACTIVE"],
  },
  {
    name: "a read-only start that names a context repository where they are off",
    policy: { crossRepositoryRead: false },
    tool: "start_readonly_cloud_run",
    input: { ...START_INPUT, contextRepos: [TEST_CONTEXT_REPOSITORY] },
    argv: ["start-readonly", ...START_ARGV, "--context-repo", TEST_CONTEXT_REPOSITORY],
    expectedCode: "PolicyDenied",
    expectedReasons: ["CONTEXT_REPOSITORIES_OFF"],
  },
  {
    name: "a read-only start on a public repository where they are off",
    config: { ...CONFIG, publicStartsEnabled: false },
    tool: "start_readonly_cloud_run",
    input: START_INPUT,
    argv: ["start-readonly", ...START_ARGV],
    expectedCode: "PolicyDenied",
    expectedReasons: ["PUBLIC_STARTS_OFF"],
  },
  {
    name: "a draft pull request start for several reasons at once (PolicyDenied takes precedence)",
    state: { remainingApiCalls: 1 },
    policy: { visibility: "private", includedComputeAvailable: false },
    tool: "start_draft_pr_cloud_run",
    input: START_INPUT,
    argv: ["start-draft-pr", ...START_ARGV],
    expectedCode: "PolicyDenied",
    expectedReasons: ["RATE_LIMIT_HEADROOM_LOW", "INCLUDED_COMPUTE_EXHAUSTED"],
  },
  {
    name: "a draft pull request start where changes are not allowed",
    policy: { changesAllowed: false },
    tool: "start_draft_pr_cloud_run",
    input: START_INPUT,
    argv: ["start-draft-pr", ...START_ARGV],
    expectedCode: "PolicyDenied",
    expectedReasons: ["CHANGES_NOT_ALLOWED"],
  },
  {
    name: "a dispatch with workflows disabled",
    policy: { visibility: "public", workflowsEnabled: false },
    tool: "dispatch_cloud_workflow",
    input: { repository: TEST_REPOSITORY, workflow: TEST_WORKFLOW },
    argv: ["dispatch", "--allow-dispatch", "--repo", TEST_REPOSITORY, "--workflow", TEST_WORKFLOW],
    expectedCode: "PolicyDenied",
    expectedReasons: ["WORKFLOWS_DISABLED"],
  },
  {
    name: "a delegation that adds a trigger label with included compute exhausted",
    policy: { visibility: "private", includedComputeAvailable: false },
    tool: "delegate_cloud_issue",
    input: { repository: TEST_REPOSITORY, title: "Task", body: "", triggerLabels: ["run-agent"] },
    argv: [
      "delegate",
      "--allow-dispatch",
      "--repo",
      TEST_REPOSITORY,
      "--title",
      "Task",
      "--trigger-label",
      "run-agent",
    ],
    expectedCode: "PolicyDenied",
    expectedReasons: ["INCLUDED_COMPUTE_EXHAUSTED"],
  },
];

function openScenario({
  config = CONFIG,
  state,
  policy,
}: Pick<Scenario, "config" | "state" | "policy">) {
  const github = createFakeGitHub(state);
  const { exec } = createPolicyExec({ stdout: JSON.stringify({ ...PUBLIC_POLICY, ...policy }) });
  return { options: { config, github: github.port, exec }, calls: github.calls };
}

async function callOverMcp(
  scenario: Pick<Scenario, "config" | "state" | "policy" | "tool" | "input">,
) {
  const { options, calls } = openScenario(scenario);
  const { client, close } = await connectCloudAgent({ ...options, allowDispatch: true });
  try {
    const result = await client.callTool({ name: scenario.tool, arguments: scenario.input });
    return { failed: Boolean(result.isError), answer: parseToolJson<Answer>(result), calls };
  } finally {
    await close();
  }
}

async function callOverCli(scenario: Pick<Scenario, "config" | "state" | "policy" | "argv">) {
  const { options, calls } = openScenario(scenario);
  const written = { stdout: "", stderr: "" };
  const io = {
    stdout: (text: string) => {
      written.stdout += text;
    },
    stderr: (text: string) => {
      written.stderr += text;
    },
  };
  const failed = (await runCli(scenario.argv, { ...options, io })) === 1;
  return { failed, answer: JSON.parse(failed ? written.stderr : written.stdout), calls };
}

describe("refusals over MCP and the CLI", () => {
  for (const scenario of SCENARIOS) {
    it(`gives the same answer to ${scenario.name}`, async () => {
      const overMcp = await callOverMcp(scenario);
      const overCli = await callOverCli(scenario);
      assert.deepEqual(overCli, overMcp);
      assert.equal(overCli.failed, true);
      assert.equal(overCli.answer.code, scenario.expectedCode);
      if (scenario.expectedCode === "CapacityRefused") {
        assert.equal(overCli.answer.retryAt, API_RESET);
      }
      assert.deepEqual(
        overCli.answer.reasons?.map((reason: { readonly code: string }) => reason.code),
        scenario.expectedReasons,
      );
      const changing = /dispatch|createIssue|linkSubIssue|addLabels|cancel|delete/;
      assert.deepEqual(
        overCli.calls.filter((call) => changing.test(call)),
        [],
      );
    });
  }

  it("keeps the raw cause of a failed read in the server log and out of both answers", async () => {
    const localDetail = "Command failed: /srv/tools/policy --key local-only";
    const argv = ["start-draft-pr", ...START_ARGV];
    const options = {
      config: CONFIG,
      github: createFakeGitHub().port,
      exec: createPolicyExec({ exitCode: 3, stderr: localDetail }).exec,
    };
    const logs: string[] = [];
    const { client, close } = await connectCloudAgent({
      ...options,
      log: (line) => logs.push(line),
    });
    try {
      const result = await client.callTool({
        name: "start_draft_pr_cloud_run",
        arguments: START_INPUT,
      });
      const overMcp = JSON.stringify(parseToolJson(result));
      let overCli = "";
      const io = {
        stdout: () => {},
        stderr: (text: string) => {
          overCli += text;
        },
      };
      assert.equal(await runCli(argv, { ...options, io }), 1);
      assert.equal(overCli.trim(), overMcp);
      assert.match(overMcp, /exit code 3/);
      assert.equal(overMcp.includes(localDetail), false);
      assert.ok(logs.join("").includes(localDetail));
    } finally {
      await close();
    }
  });

  it("describes a target with the same answer", async () => {
    const scenario = {
      policy: { changesAllowed: false, crossRepositoryRead: false },
      tool: "describe_cloud_target",
      input: { repository: TEST_REPOSITORY },
      argv: ["describe", "--repo", TEST_REPOSITORY],
    };
    const overMcp = await callOverMcp(scenario);
    const overCli = await callOverCli(scenario);
    assert.deepEqual(overCli, overMcp);
    assert.equal(overCli.failed, false);
    assert.equal(overCli.answer.contextRepositoriesAllowed, false);
  });
});

describe("accepted starts over MCP and the CLI", () => {
  const starts = [
    { tool: "start_readonly_cloud_run", argv: ["start-readonly"], mode: "readonly" },
    {
      tool: "start_readonly_cloud_run",
      argv: ["start-readonly", "--branch", "feature/review-me"],
      mode: "readonly",
      branch: "feature/review-me",
    },
    { tool: "start_verify_cloud_run", argv: ["start-verify"], mode: "verify" },
    {
      tool: "start_verify_cloud_run",
      argv: ["start-verify", "--branch", "feature/check-me"],
      mode: "verify",
      branch: "feature/check-me",
    },
    { tool: "start_draft_pr_cloud_run", argv: ["start-draft-pr"], mode: "draft-pr" },
    {
      tool: "start_draft_pr_cloud_run",
      argv: ["start-draft-pr", "--branch", "feature/build-on-me"],
      mode: "draft-pr",
      branch: "feature/build-on-me",
    },
  ];
  for (const { tool, argv, mode, branch } of starts) {
    const name = `${argv.join(" ")} in ${mode} mode`;
    it(`sends the same inputs and returns the run for ${name}`, async () => {
      const scenario = {
        tool,
        input: { ...START_INPUT, contextRepos: [TEST_CONTEXT_REPOSITORY], branch },
        argv: [...argv, ...START_ARGV, "--context-repo", TEST_CONTEXT_REPOSITORY],
      };
      const overMcp = await callOverMcp(scenario);
      const overCli = await callOverCli(scenario);
      assert.deepEqual(overCli, overMcp);
      assert.equal(overCli.failed, false);
      assert.deepEqual(overCli.answer, STARTED_RUN);
      const branchInput = branch === undefined ? "" : `"base_branch":"${branch}",`;
      assert.equal(
        overCli.calls.at(-1),
        `gh.dispatch:${TEST_REPOSITORY}:${TEST_WORKFLOW}@${TEST_REF}:{"task_title":"Check the title","task_instructions":"${START_INPUT.task}",${branchInput}"context_repos":"${TEST_CONTEXT_REPOSITORY}","context_repo_ids":"1001","mode":"${mode}"}`,
      );
    });
  }

  it("lists --branch for all three start commands in the help text, and no --run-tests", () => {
    assert.match(HELP_TEXT, /start-readonly .*\n.*\[--branch <name>\]/);
    assert.match(HELP_TEXT, /start-verify .*\n.*\[--branch <name>\]/);
    assert.match(HELP_TEXT, /start-draft-pr .*\n.*\[--branch <name>\]/);
    assert.doesNotMatch(HELP_TEXT, /run-tests/);
  });

  it("refuses --run-tests and directs callers to start-verify", async () => {
    const github = createFakeGitHub();
    const policy = createPolicyExec();
    let stderr = "";
    const exitCode = await runCli(["start-readonly", ...START_ARGV, "--run-tests"], {
      config: CONFIG,
      github: github.port,
      exec: policy.exec,
      io: {
        stdout: () => {},
        stderr: (text) => {
          stderr += text;
        },
      },
    });
    assert.equal(exitCode, 2);
    assert.match(JSON.parse(stderr).error, /--run-tests has been retired.*start-verify/);
    assert.deepEqual([github.calls, policy.calls], [[], []]);
  });
});
