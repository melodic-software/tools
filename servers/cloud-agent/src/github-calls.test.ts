import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  createDiskEtagCache,
  createFileHeadroomStore,
  createFileRateLimitGate,
  createNoopWritePacer,
  type ExecPort,
} from "@melodic-software/github-cli";

import type { ResolvedCloudAgentConfig } from "./config.ts";
import { createCloudAgentService } from "./core.ts";
import { TEST_REPOSITORY, TEST_WORKFLOW } from "./test-support/config.ts";
import { PRIVATE_POLICY } from "./test-support/policy-command.ts";

describe("stateless cloud-agent GitHub call budget", () => {
  let cacheDir = "";

  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "cloud-agent-calls-"));
  });

  afterEach(() => rm(cacheDir, { recursive: true, force: true }));

  it("performs zero org-wide workflow-run fan-out and zero duplicate /user calls across 18 repositories", async () => {
    const repos = Array.from({ length: 18 }, (_, i) => `acme/app-${i}`);
    const nowMs = Date.parse("2027-01-02T12:00:00.000Z");
    const resetSec = Math.floor(Date.parse("2027-01-02T13:00:00.000Z") / 1000);
    const ghCalls: string[][] = [];

    const exec: ExecPort = {
      async execFile(cmd, args) {
        if (cmd === "policy-cmd") {
          return {
            stdout: JSON.stringify({
              ...PRIVATE_POLICY,
              repository: args.at(-1) ?? TEST_REPOSITORY,
            }),
            stderr: "",
            exitCode: 0,
          };
        }
        ghCalls.push([...args]);
        if (args.includes("/user")) {
          return {
            stdout: `HTTP/2.0 200 OK\r\nX-RateLimit-Remaining: 4900\r\nX-RateLimit-Reset: ${resetSec}\r\nX-RateLimit-Resource: core\r\n\r\n{}`,
            stderr: "",
            exitCode: 0,
          };
        }
        return { stdout: JSON.stringify({ workflow_run_id: 9001 }), stderr: "", exitCode: 0 };
      },
    };

    const config: ResolvedCloudAgentConfig = {
      source: "file",
      configPath: "/var/configs/cloud-agent.json",
      repositories: repos,
      allowedWorkflows: [TEST_WORKFLOW],
      ghCommand: "gh",
      defaultTimeoutMs: 30_000,
      readonlyRun: { workflow: TEST_WORKFLOW },
      verifyRun: { workflow: TEST_WORKFLOW },
      draftPrRun: { workflow: TEST_WORKFLOW },
      repoPolicyCommand: ["policy-cmd"],
      rateLimitHeadroomFloor: 500,
      publicStartsEnabled: true,
    };

    const service = createCloudAgentService({
      config,
      exec,
      etagCache: createDiskEtagCache({ cacheDir: join(cacheDir, "etags") }),
      rateLimitGate: createFileRateLimitGate({ filePath: join(cacheDir, "backoff.json") }),
      writePacer: createNoopWritePacer(),
      headroomStore: createFileHeadroomStore({ filePath: join(cacheDir, "headroom.json") }),
      clock: { now: () => nowMs },
    });

    const first = await service.describeTarget({ repository: repos[0] ?? TEST_REPOSITORY });
    assert.equal(first.readonlyRun.allowed, true);
    assert.equal(first.verifyRun.allowed, true);
    assert.equal(first.draftPrRun.allowed, true);
    assert.equal(ghCalls.filter((a) => a.some((t) => t.includes("/runs"))).length, 0);
    assert.equal(ghCalls.filter((a) => a.includes("/user")).length, 1);

    const second = await service.describeTarget({ repository: repos[0] ?? TEST_REPOSITORY });
    assert.equal(second.readonlyRun.allowed, true);
    assert.equal(ghCalls.length, 1);

    const started = await service.startFixedRun("draftPrRun", {
      repository: repos[0] ?? TEST_REPOSITORY,
      title: "Fix bug",
      task: "Fix src/app.ts",
    });
    assert.equal(started.runId, 9001);
    assert.equal(ghCalls.length, 2);
  });
});
