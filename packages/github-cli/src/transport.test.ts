import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { DiagnosticError } from "./errors.ts";
import {
  buildSharedEtagKey,
  createDiskEtagCache,
  etagCacheFileName,
  resolveDefaultCachePath,
} from "./etag-cache.ts";
import { parsePollIntervalMs, readResource } from "./http-response.ts";
import type { ExecPort } from "./ports.ts";
import { createFileRateLimitGate } from "./rate-limit-gate.ts";
import { createFileHeadroomStore } from "./rate-limit-headroom.ts";
import { createGhRunner } from "./transport.ts";
import { createFileWritePacer } from "./write-pacer.ts";

type ExecResult = Awaited<ReturnType<ExecPort["execFile"]>>;

function httpResponse(
  status: number,
  headers: Record<string, string> = {},
  body = "",
  exitCode = status >= 200 && status < 300 ? 0 : 1,
): ExecResult {
  const lines = [`HTTP/2.0 ${status} X`, ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`)];
  return {
    stdout: `${lines.join("\r\n")}\r\n\r\n${body}`,
    stderr: status >= 200 && status < 300 ? "" : `gh: HTTP ${status}`,
    exitCode,
  };
}

describe("createGhRunner shared ETag-304 cache, rate-limit gate, write pacer, and passive headroom", () => {
  it("resolves default cache root under melodic-software/github-api", () => {
    const p = resolveDefaultCachePath("backoff-window.json");
    assert.match(p.replaceAll("\\", "/"), /melodic-software\/github-api\/backoff-window\.json$/);
  });

  it("preserves exact passthrough args when guards are omitted", async () => {
    const calls: string[][] = [];
    const runner = createGhRunner({
      exec: {
        async execFile(_cmd, args) {
          calls.push([...args]);
          return { stdout: '{"ok":true}', stderr: "", exitCode: 0 };
        },
      },
    });
    const out = await runner.runGh(["api", "/repos/acme/demo-app"]);
    assert.equal(out, '{"ok":true}');
    assert.deepEqual(calls, [["api", "/repos/acme/demo-app"]]);
  });

  it("answers a read whose cache entry cannot be written or removed", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-unwritable-"));
    try {
      const blocked = join(dir, "not-a-folder");
      await writeFile(blocked, "");
      const etagCache = createDiskEtagCache({ cacheDir: join(blocked, "etags") });
      const runner = createGhRunner({
        etagCache,
        exec: { execFile: async () => httpResponse(200, { ETag: '"v1"' }, '{"ok":true}') },
      });
      assert.equal(await runner.runGh(["api", "/repos/acme/demo-app"]), '{"ok":true}');
      await assert.doesNotReject(() => etagCache.delete("any"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reports a timeout as such, without the command and its arguments", async () => {
    const runner = createGhRunner({
      defaultTimeoutMs: 50,
      exec: {
        async execFile() {
          return {
            stdout: "",
            stderr: "Command failed: gh api -f x=1",
            exitCode: 1,
            timedOut: true,
          };
        },
      },
    });
    await assert.rejects(() => runner.runGh(["api", "-f", "x=1"]), {
      message: "gh api failed: no answer within 50 ms",
    });
  });

  it("stores shared ETag cache files under sha256((GH_HOST || github.com) + \\n + normalizedPath)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-shared-etag-"));
    try {
      const etagCache = createDiskEtagCache({ cacheDir: dir });
      const runner = createGhRunner({
        etagCache,
        now: () => 123_456,
        exec: {
          execFile: async () => httpResponse(200, { ETag: '"shared-1"' }, '{"name":"demo-app"}'),
        },
      });
      assert.equal(await runner.runGh(["api", "repos/acme/demo-app"]), '{"name":"demo-app"}');
      const expectedFile = join(dir, etagCacheFileName(buildSharedEtagKey("/repos/acme/demo-app")));
      const raw = JSON.parse(await readFile(expectedFile, "utf8")) as Record<string, unknown>;
      assert.deepEqual(raw, {
        schemaVersion: 1,
        etag: '"shared-1"',
        body: '{"name":"demo-app"}',
        storedAtMs: 123_456,
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("sends If-None-Match before positional args, serves cached payload on 304, and refreshes on 200", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-transport-etag-"));
    try {
      const etagCache = createDiskEtagCache({ cacheDir: dir });
      const calls: string[][] = [];
      const replies: ExecResult[] = [
        httpResponse(200, { ETag: 'W/"rev-1"' }, '{"id":1,"state":"open"}'),
        httpResponse(304, { ETag: 'W/"rev-1"' }, "", 1),
        httpResponse(200, { ETag: 'W/"rev-2"' }, '{"id":1,"state":"closed"}'),
        httpResponse(200, { ETag: 'W/"dd-1"' }, '{"id":2}'),
        httpResponse(304, {}, "", 0),
      ];
      let nowMs = 10_000;
      const runner = createGhRunner({
        etagCache,
        now: () => nowMs,
        exec: {
          async execFile(_cmd, args) {
            calls.push([...args]);
            const next = replies.shift();
            assert.ok(next, "unexpected execFile call");
            return next;
          },
        },
      });

      assert.equal(
        await runner.runGh(["api", "/repos/acme/demo-app/pulls/1"]),
        '{"id":1,"state":"open"}',
      );
      nowMs += 5_000;
      assert.equal(
        await runner.runGh(["api", "/repos/acme/demo-app/pulls/1"]),
        '{"id":1,"state":"open"}',
      );
      nowMs += 5_000;
      assert.equal(
        await runner.runGh(["api", "/repos/acme/demo-app/pulls/1"]),
        '{"id":1,"state":"closed"}',
      );
      assert.equal(await runner.runGh(["api", "--", "/repos/acme/demo-app/pulls/2"]), '{"id":2}');
      assert.equal(await runner.runGh(["api", "--", "/repos/acme/demo-app/pulls/2"]), '{"id":2}');

      assert.deepEqual(calls, [
        ["api", "--include", "/repos/acme/demo-app/pulls/1"],
        ["api", "--include", "-H", 'If-None-Match: W/"rev-1"', "/repos/acme/demo-app/pulls/1"],
        ["api", "--include", "-H", 'If-None-Match: W/"rev-1"', "/repos/acme/demo-app/pulls/1"],
        ["api", "--include", "--", "/repos/acme/demo-app/pulls/2"],
        ["api", "--include", "-H", 'If-None-Match: W/"dd-1"', "--", "/repos/acme/demo-app/pulls/2"],
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("bypasses ETag caching for attached mutating flags, GraphQL, silent/cache flags, and explicit If-None-Match", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-transport-bypass-"));
    try {
      const etagCache = createDiskEtagCache({ cacheDir: dir });
      const calls: string[][] = [];
      const runner = createGhRunner({
        etagCache,
        exec: {
          async execFile(_cmd, args) {
            calls.push([...args]);
            return { stdout: "{}", stderr: "", exitCode: 0 };
          },
        },
      });

      const uncacheable: readonly (readonly string[])[] = [
        ["api", "-X", "POST", "/repos/acme/demo-app/issues", "-f", "title=hi"],
        ["api", "-XPOST", "/repos/acme/demo-app/issues"],
        ["api", "-X=DELETE", "/repos/acme/demo-app/issues/1"],
        ["api", "-XPUT", "/repos/acme/demo-app/pulls/1/merge"],
        ["api", "-XPATCH", "/repos/acme/demo-app/pulls/1"],
        ["api", "-ftitle=hi", "/repos/acme/demo-app/issues"],
        ["api", "-Fnum=1", "/repos/acme/demo-app/issues"],
        ["api", '-HIf-None-Match: "a"', "/repos/acme/demo-app"],
        ["api", "--silent", "/repos/acme/demo-app"],
        ["api", "--cache=60s", "/repos/acme/demo-app"],
        ["api", "graphql", "-f", "query={viewer{login}}"],
        ["api", "/graphql"],
        ["api", "--", "/graphql"],
        ["api", "--paginate", "--slurp", "/repos/acme/demo-app/issues"],
      ];
      for (const args of uncacheable) {
        await runner.runGh(args);
      }
      assert.deepEqual(calls, uncacheable);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("isolates disk ETag cache entries across authScope values", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-transport-scope-"));
    try {
      const etagCache = createDiskEtagCache({ cacheDir: dir });
      const callsA: string[][] = [];
      const callsB: string[][] = [];
      const runnerA = createGhRunner({
        etagCache,
        authScope: "host-a:user-1",
        exec: {
          async execFile(_cmd, args) {
            callsA.push([...args]);
            return httpResponse(200, { ETag: '"scope-a"' }, '{"user":"a"}');
          },
        },
      });
      const runnerB = createGhRunner({
        etagCache,
        authScope: "host-b:user-2",
        exec: {
          async execFile(_cmd, args) {
            callsB.push([...args]);
            return httpResponse(200, { ETag: '"scope-b"' }, '{"user":"b"}');
          },
        },
      });

      assert.equal(await runnerA.runGh(["api", "/user"]), '{"user":"a"}');
      assert.equal(await runnerB.runGh(["api", "/user"]), '{"user":"b"}');
      assert.deepEqual(callsA, [["api", "--include", "/user"]]);
      assert.deepEqual(callsB, [["api", "--include", "/user"]]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("strips headers on 204/202, fails cleanly on 304 miss, and evicts stale cache when 200 omits ETag", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-transport-edge-"));
    try {
      const etagCache = createDiskEtagCache({ cacheDir: dir });
      const calls: string[][] = [];
      const replies: ExecResult[] = [
        httpResponse(204, {}, "", 0),
        httpResponse(202, {}, '{"queued":true}', 0),
        httpResponse(304, {}, "", 0),
        httpResponse(200, { ETag: '"v1"' }, '{"v":1}', 0),
        httpResponse(200, {}, '{"v":2}', 0),
        httpResponse(200, {}, '{"v":3}', 0),
      ];
      const runner = createGhRunner({
        etagCache,
        exec: {
          async execFile(_cmd, args) {
            calls.push([...args]);
            const next = replies.shift();
            assert.ok(next);
            return next;
          },
        },
      });

      assert.equal(await runner.runGh(["api", "/repos/acme/empty"]), "");
      assert.equal(await runner.runGh(["api", "/repos/acme/accepted"]), '{"queued":true}');
      await assert.rejects(
        () => runner.runGh(["api", "/repos/acme/miss"]),
        (err: unknown) =>
          err instanceof DiagnosticError &&
          err.code === "UPSTREAM_FAILED" &&
          /HTTP 304/.test(err.message),
      );
      assert.equal(await runner.runGh(["api", "/repos/acme/no-etag"]), '{"v":1}');
      assert.equal(await runner.runGh(["api", "/repos/acme/no-etag"]), '{"v":2}');
      assert.equal(await runner.runGh(["api", "/repos/acme/no-etag"]), '{"v":3}');
      assert.deepEqual(calls.slice(-3), [
        ["api", "--include", "/repos/acme/no-etag"],
        ["api", "--include", "-H", 'If-None-Match: "v1"', "/repos/acme/no-etag"],
        ["api", "--include", "/repos/acme/no-etag"],
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("activates cross-runner BackoffWindow with CapacityRefused + retryAt and resumes after expiry", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-transport-gate-"));
    try {
      const gatePath = join(dir, "backoff-window.json");
      const gateA = createFileRateLimitGate({ filePath: gatePath });
      const gateB = createFileRateLimitGate({ filePath: gatePath });
      const etagCache = createDiskEtagCache({ cacheDir: join(dir, "etags") });
      let nowMs = 1_000_000;
      let execCount = 0;

      const runnerA = createGhRunner({
        etagCache,
        rateLimitGate: gateA,
        now: () => nowMs,
        exec: {
          async execFile() {
            execCount += 1;
            return httpResponse(429, { "Retry-After": "90" }, "Too Many Requests");
          },
        },
      });

      await assert.rejects(
        () => runnerA.runGh(["api", "/repos/acme/demo-app"]),
        (err: unknown) => err instanceof DiagnosticError && err.code === "UPSTREAM_FAILED",
      );
      assert.equal(execCount, 1);

      let runnerBExecCount = 0;
      const runnerB = createGhRunner({
        etagCache,
        rateLimitGate: gateB,
        now: () => nowMs,
        exec: {
          async execFile() {
            runnerBExecCount += 1;
            return httpResponse(200, { ETag: '"fresh"' }, '{"ok":true}');
          },
        },
      });

      nowMs += 30_000;
      await assert.rejects(
        () => runnerB.runGh(["api", "/repos/acme/demo-app"], { signal: AbortSignal.abort() }),
        (err: unknown) => err instanceof DiagnosticError && err.code === "ABORTED",
      );
      await assert.rejects(
        () => runnerB.runGh(["api", "/repos/acme/demo-app"]),
        (err: unknown) =>
          err instanceof DiagnosticError &&
          err.code === "CapacityRefused" &&
          err.noEffect === true &&
          err.retryAt === new Date(1_090_000).toISOString(),
      );
      assert.equal(runnerBExecCount, 0);

      nowMs += 60_000;
      const recovered = await runnerB.runGh(["api", "/repos/acme/demo-app"]);
      assert.equal(recovered, '{"ok":true}');
      assert.equal(runnerBExecCount, 1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("paces mutating calls via WritePacer and skips pacing for GET / GraphQL read queries", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-transport-pacer-"));
    try {
      let nowMs = 50_000;
      const sleeps: number[] = [];
      const writePacer = createFileWritePacer({
        statePath: join(dir, "write-pacer.json"),
        lockPath: join(dir, "write-pacer.lock"),
        minIntervalMs: 1_000,
        clock: {
          now: () => nowMs,
          async sleep(ms) {
            sleeps.push(ms);
            nowMs += ms;
          },
        },
      });
      const runner = createGhRunner({
        writePacer,
        now: () => nowMs,
        exec: {
          async execFile() {
            return { stdout: '{"ok":true}', stderr: "", exitCode: 0 };
          },
        },
      });

      await runner.runGh(["api", "/repos/acme/demo-app"]);
      await runner.runGh(["api", "graphql", "-f", "query={viewer{login}}"]);
      await runner.runGh(["api", "graphql", "-f", `query=${" ".repeat(50_000)}{viewer{login}}`]);
      assert.deepEqual(sleeps, []);

      await runner.runGh(["api", "-X", "POST", "/repos/acme/demo-app/issues", "-f", "title=hi"]);
      nowMs += 200;
      await runner.runGh([
        "api",
        "graphql",
        "-f",
        "query=# leading comment\n  mutation {addSubIssue(input:{}){subIssue{number}}}",
      ]);
      assert.deepEqual(sleeps, [800]);

      const gate = createFileRateLimitGate({ filePath: join(dir, "backoff.json") });
      let queuedExecs = 0;
      const gatedRunner = createGhRunner({
        rateLimitGate: gate,
        writePacer: {
          async pace() {
            await gate.recordBackoff(
              { scope: "rest", untilMs: nowMs + 30_000, reason: "HTTP 429 during pace" },
              nowMs,
            );
          },
        },
        now: () => nowMs,
        exec: {
          async execFile() {
            queuedExecs += 1;
            return { stdout: '{"ok":true}', stderr: "", exitCode: 0 };
          },
        },
      });
      await assert.rejects(
        () => gatedRunner.runGh(["api", "-X", "POST", "/repos/acme/demo-app/issues", "-f", "a=1"]),
        (err: unknown) =>
          err instanceof DiagnosticError && err.code === "CapacityRefused" && err.noEffect === true,
      );
      assert.equal(queuedExecs, 0);

      await gate.clear();
      await gate.recordBackoff(
        { scope: "graphql", untilMs: nowMs + 30_000, reason: "HTTP 403 GraphQL limit" },
        nowMs,
      );
      await assert.rejects(
        () => gatedRunner.runGh(["pr", "view", "42", "--json", "state"]),
        (err: unknown) =>
          err instanceof DiagnosticError && err.code === "CapacityRefused" && err.noEffect === true,
      );
      assert.equal(queuedExecs, 0);

      await gate.clear();
      let secondaryCalls = 0;
      const secondaryRunner = createGhRunner({
        rateLimitGate: gate,
        now: () => nowMs,
        exec: {
          async execFile() {
            secondaryCalls += 1;
            return {
              stdout:
                "HTTP/2.0 429 Too Many Requests\r\nX-RateLimit-Resource: core\r\nRetry-After: 45\r\n\r\n{}",
              stderr: "",
              exitCode: 1,
            };
          },
        },
      });
      await assert.rejects(() => secondaryRunner.runGh(["api", "/repos/acme/demo-app"]));
      assert.equal(secondaryCalls, 1);
      await assert.rejects(
        () => secondaryRunner.runGh(["api", "graphql", "-f", "query={viewer{login}}"]),
        (err: unknown) =>
          err instanceof DiagnosticError && err.code === "CapacityRefused" && err.noEffect === true,
      );
      assert.equal(secondaryCalls, 1);

      await gate.clear();
      let stderrSecondaryCalls = 0;
      const stderrSecondaryRunner = createGhRunner({
        rateLimitGate: gate,
        now: () => nowMs,
        exec: {
          async execFile() {
            stderrSecondaryCalls += 1;
            return {
              stdout: "",
              stderr: "gh: You have exceeded a secondary rate limit. Please wait a few minutes.",
              exitCode: 1,
            };
          },
        },
      });
      await assert.rejects(() =>
        stderrSecondaryRunner.runGh([
          "api",
          "-X",
          "POST",
          "/repos/acme/demo-app/issues",
          "-f",
          "title=x",
        ]),
      );
      assert.equal(stderrSecondaryCalls, 1);
      await assert.rejects(
        () => stderrSecondaryRunner.runGh(["api", "graphql", "-f", "query={viewer{login}}"]),
        (err: unknown) =>
          err instanceof DiagnosticError && err.code === "CapacityRefused" && err.noEffect === true,
      );
      assert.equal(stderrSecondaryCalls, 1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("passively records RateLimitSnapshot from response headers on REST and GraphQL calls", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-transport-headroom-"));
    try {
      const headroomStore = createFileHeadroomStore({
        filePath: join(dir, "headroom-snapshot.json"),
      });
      const etagCache = createDiskEtagCache({ cacheDir: join(dir, "etags") });
      const nowMs = Date.parse("2027-01-02T12:00:00.000Z");
      const resetSec = Math.floor(Date.parse("2027-01-02T13:00:00.000Z") / 1000);
      const runner = createGhRunner({
        etagCache,
        headroomStore,
        now: () => nowMs,
        exec: {
          async execFile(_cmd, args) {
            if (args.includes("graphql")) {
              return httpResponse(
                200,
                {
                  "X-RateLimit-Remaining": "4850",
                  "X-RateLimit-Reset": String(resetSec),
                  "X-RateLimit-Resource": "graphql",
                },
                '{"data":{}}',
              );
            }
            return httpResponse(
              200,
              {
                ETag: '"v1"',
                "X-RateLimit-Remaining": "4123",
                "X-RateLimit-Reset": String(resetSec),
                "X-RateLimit-Resource": "core",
                "X-Poll-Interval": "60",
              },
              '{"ok":true}',
            );
          },
        },
      });

      await runner.runGh(["api", "/repos/acme/demo-app"]);
      await runner.runGh(["api", "--include", "graphql", "-f", "query={rateLimit{remaining}}"]);
      const snapshot = await headroomStore.read();
      assert.equal(snapshot?.rest?.remaining, 4123);
      assert.equal(snapshot?.graphql?.remaining, 4850);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("handles HTTP-date Retry-After, clamping, untimed recording, x-poll-interval, and AbortSignal in readResource", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-read-resource-gate-"));
    try {
      const maxBackoffMs = 300_000;
      const gate = createFileRateLimitGate({
        filePath: join(dir, "backoff-window.json"),
        maxBackoffMs,
      });
      let nowMs = Date.parse("2026-06-01T12:00:00Z");
      const httpDate = "Mon, 01 Jun 2026 12:10:00 GMT";
      let calls = 0;
      const replies: ExecResult[] = [
        httpResponse(429, { "Retry-After": httpDate }, "Too Many Requests"),
        httpResponse(403, {}, "You have exceeded a secondary rate limit"),
        httpResponse(200, { "X-Poll-Interval": "45" }, '{"ok":true}'),
      ];
      const runner = createGhRunner({
        rateLimitGate: gate,
        now: () => nowMs,
        exec: {
          async execFile() {
            calls += 1;
            const next = replies.shift();
            assert.ok(next);
            return next;
          },
        },
      });

      const first = await readResource(runner, ["api", "--include", "/repos/acme/demo-app"], {
        now: () => nowMs,
        deadlineMs: nowMs + 900_000,
      });
      assert.equal(first.kind, "limited");
      assert.equal(first.resumeAtMs, nowMs + maxBackoffMs);
      assert.equal(calls, 1);

      await assert.rejects(
        () =>
          readResource(runner, ["api", "--include", "/repos/acme/demo-app"], {
            now: () => nowMs,
            deadlineMs: nowMs + 900_000,
            signal: AbortSignal.abort(),
          }),
        (err: unknown) => err instanceof DiagnosticError && err.code === "ABORTED",
      );

      nowMs += maxBackoffMs;
      const untimed = await readResource(runner, ["api", "--include", "/repos/acme/demo-app"], {
        now: () => nowMs,
        deadlineMs: nowMs + 900_000,
      });
      assert.equal(untimed.kind, "limited");
      assert.equal(untimed.resumeAtMs, nowMs + 60_000);
      assert.equal(calls, 2);

      const cachedLimit = await readResource(runner, ["api", "--include", "/repos/acme/demo-app"], {
        now: () => nowMs + 5_000,
        deadlineMs: nowMs + 900_000,
      });
      assert.equal(cachedLimit.kind, "limited");
      assert.equal(cachedLimit.resumeAtMs, nowMs + 60_000);
      assert.equal(calls, 2);

      nowMs += 60_000;
      const ok = await readResource(runner, ["api", "--include", "/repos/acme/demo-app"], {
        now: () => nowMs,
        deadlineMs: nowMs + 900_000,
      });
      assert.equal(ok.kind, "response");
      assert.equal(parsePollIntervalMs(ok.response), 45_000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
