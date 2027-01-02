import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HELP_TEXT } from "./cli.ts";
import type { ResolvedCloudAgentConfig } from "./config.ts";
import { createCloudAgentService } from "./core.ts";
import type { GitHubPort } from "./port-types.ts";
import { TEST_CONFIG, TEST_REPOSITORY, TEST_WORKFLOW } from "./test-support/config.ts";
import { createFakeGitHub, TEST_RATE_LIMITS } from "./test-support/github-port.ts";
import { connectCloudAgent } from "./test-support/mcp-client.ts";
import { createPolicyExec, PRIVATE_POLICY } from "./test-support/policy-command.ts";

const OTHER_REPOSITORY = "acme/other-app";
const TARGET = { repository: TEST_REPOSITORY };
const CONFIG: ResolvedCloudAgentConfig = {
  ...TEST_CONFIG,
  repositories: [TEST_REPOSITORY, OTHER_REPOSITORY],
  repoPolicyCommand: ["policy"],
  readonlyRun: { workflow: TEST_WORKFLOW },
  verifyRun: { workflow: TEST_WORKFLOW },
  draftPrRun: { workflow: TEST_WORKFLOW },
};

function openService(
  options: { readonly config?: ResolvedCloudAgentConfig; readonly port?: Partial<GitHubPort> } = {},
) {
  const requests: string[] = [];
  const logs: string[] = [];
  const { port } = createFakeGitHub();
  const service = createCloudAgentService({
    config: options.config ?? CONFIG,
    github: {
      ...port,
      getRateLimits: async () => {
        requests.push("rateLimits");
        return TEST_RATE_LIMITS;
      },
      ...options.port,
    },
    exec: createPolicyExec({ stdout: JSON.stringify(PRIVATE_POLICY) }).exec,
    log: (line) => logs.push(line),
  });
  return { service, requests, logs };
}

describe("describeTarget stateless admission", () => {
  it("evaluates readonlyRun, verifyRun, and draftPrRun without any active-run fan-out", async () => {
    const { service, requests } = openService();
    const desc = await service.describeTarget(TARGET);
    assert.equal(desc.repository, TEST_REPOSITORY);
    assert.equal(desc.contextRepositoriesAllowed, true);
    assert.equal(desc.readonlyRun.allowed, true);
    assert.equal(desc.verifyRun.allowed, true);
    assert.equal(desc.draftPrRun.allowed, true);
    assert.deepEqual(desc.rateLimits, TEST_RATE_LIMITS);
    assert.deepEqual(requests, ["rateLimits"]);
  });

  it("reports NOT_ENABLED for unconfigured fixed modes", async () => {
    const { service } = openService({
      config: { ...CONFIG, verifyRun: undefined, draftPrRun: undefined },
    });
    const desc = await service.describeTarget(TARGET);
    assert.equal(desc.readonlyRun.allowed, true);
    assert.deepEqual(
      desc.verifyRun.reasons.map((r) => r.code),
      ["NOT_ENABLED"],
    );
    assert.deepEqual(
      desc.draftPrRun.reasons.map((r) => r.code),
      ["NOT_ENABLED"],
    );
  });

  it("gives null for rateLimits when they cannot be read, and changes nothing else", async () => {
    const expected = await openService().service.describeTarget(TARGET);
    const { service, logs } = openService({
      port: { getRateLimits: () => Promise.reject(new Error("HTTP 404")) },
    });
    assert.deepEqual(await service.describeTarget(TARGET), { ...expected, rateLimits: null });
    assert.equal(logs.length, 1);
    assert.match(logs[0] ?? "", /HTTP 404/);
  });

  it("does not call getRateLimits before a start", async () => {
    const { service, requests } = openService();
    await service.startFixedRun("readonlyRun", {
      ...TARGET,
      title: "Check the title",
      task: "Look around",
    });
    assert.equal(requests.includes("rateLimits"), false);
  });

  it("says in the tool description and the help text that the secondary limit cannot be read", async () => {
    const { client, close } = await connectCloudAgent({
      config: TEST_CONFIG,
      github: createFakeGitHub().port,
    });
    try {
      const { tools } = await client.listTools();
      const description = tools.find(({ name }) => name === "describe_cloud_target")?.description;
      assert.match(description ?? "", /rateLimits .*secondary limit\) cannot be read/);
      assert.match(HELP_TEXT, /secondary limit on writes in a short time cannot be read/);
    } finally {
      await close();
    }
  });
});
