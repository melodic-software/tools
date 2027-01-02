import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { describe, it } from "node:test";

import {
  buildConditionalHeaders,
  buildSharedEtagKey,
  createDiskEtagCache,
  ETAG_CACHE_SCHEMA_VERSION,
  etagCacheFileName,
  resolveConditionalResponse,
} from "./etag-cache.ts";
import { classifyEventListenFallback } from "./event-fallback.ts";
import { withLockDir } from "./lock-dir.ts";
import { BACKOFF_WINDOW_SCHEMA_VERSION, createFileRateLimitGate } from "./rate-limit-gate.ts";
import {
  createFileHeadroomStore,
  HEADROOM_SNAPSHOT_SCHEMA_VERSION,
  isRateLimitReadingFresh,
  parseRateLimitReadingFromHeaders,
} from "./rate-limit-headroom.ts";
import { createFileWritePacer, WRITE_PACER_SCHEMA_VERSION } from "./write-pacer.ts";

interface Rng {
  next(): number;
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
  string(maxLen: number, alphabet: string): string;
}

function createSeededRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(min, max) {
      return min + Math.floor(next() * (max - min + 1));
    },
    pick(items) {
      const value = items[Math.floor(next() * items.length)];
      if (value === undefined) {
        throw new Error("Empty collection in RNG pick.");
      }
      return value;
    },
    string(maxLen, alphabet) {
      const len = Math.floor(next() * (maxLen + 1));
      let out = "";
      for (let i = 0; i < len; i += 1) {
        out += alphabet[Math.floor(next() * alphabet.length)] ?? "";
      }
      return out;
    },
  };
}

function shrinkString(value: string): readonly string[] {
  if (value.length <= 1) {
    return value.length === 1 ? [""] : [];
  }
  const half = Math.floor(value.length / 2);
  return [value.slice(0, half), value.slice(half), value.slice(1), value.slice(0, -1)];
}

function shrinkNumber(value: number): readonly number[] {
  if (value === 0) {
    return [];
  }
  const towardZero = value > 0 ? Math.floor(value / 2) : Math.ceil(value / 2);
  return [0, towardZero, value - Math.sign(value)];
}

async function shrinkCounterexample<T>(
  initial: T,
  initialError: unknown,
  shrink: (value: T) => readonly T[],
  property: (value: T) => Promise<void> | void,
): Promise<{ readonly minimal: T; readonly error: unknown }> {
  let minimal = initial;
  let error = initialError;
  for (;;) {
    let nextFailure: { readonly value: T; readonly error: unknown } | undefined;
    for (const candidate of shrink(minimal)) {
      try {
        await property(candidate);
      } catch (candidateError) {
        nextFailure = { value: candidate, error: candidateError };
        break;
      }
    }
    if (nextFailure === undefined) {
      return { minimal, error };
    }
    minimal = nextFailure.value;
    error = nextFailure.error;
  }
}

async function forAll<T>(
  seed: number,
  trials: number,
  generate: (rng: Rng) => T,
  shrink: (value: T) => readonly T[],
  property: (value: T) => Promise<void> | void,
): Promise<void> {
  const rng = createSeededRng(seed);
  for (let trial = 0; trial < trials; trial += 1) {
    const sample = generate(rng);
    try {
      await property(sample);
    } catch (firstError) {
      const { minimal, error } = await shrinkCounterexample(sample, firstError, shrink, property);
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Property failed (seed=${seed}, trial=${trial}) minimal=${JSON.stringify(minimal)}: ${detail}`,
        { cause: error },
      );
    }
  }
}

const KEY_ALPHABET = "abcXYZ019/\\._-:?=&%#\0 \u00e9";
const ETAG_ALPHABET = 'abcdef0123456789"W/-_';
const BODY_ALPHABET = 'abcXYZ019{}[]:," \n\t\u2603';

describe("ETag cache properties", () => {
  it("round-trips arbitrary keys, ETags, and payloads with schemaVersion 1 inside cacheDir", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-etag-pbt-"));
    try {
      const cache = createDiskEtagCache({ cacheDir: dir, maxEntries: 128, maxEntryBytes: 16_384 });
      await forAll(
        0x1a2b3c4d,
        60,
        (rng) => ({
          key: rng.pick([
            "../../etc/passwd",
            `..\\..\\secret\\${rng.string(16, KEY_ALPHABET)}`,
            buildSharedEtagKey(`/repos/acme/${rng.string(32, KEY_ALPHABET)}`, "github.com"),
          ]),
          etag: `${rng.pick(['W/"', '"'])}${rng.string(20, ETAG_ALPHABET)}x"`,
          body: rng.string(200, BODY_ALPHABET),
          storedAtMs: rng.int(1, 2_000_000_000),
          echoEtag: rng.pick([true, false]),
        }),
        (s) => [
          ...shrinkString(s.key).map((key) => ({ ...s, key })),
          ...shrinkString(s.body).map((body) => ({ ...s, body })),
        ],
        async (sample) => {
          const fileName = etagCacheFileName(sample.key);
          assert.match(fileName, /^[0-9a-f]{64}\.json$/);
          const resolved = resolve(dir, fileName);
          assert.equal(resolved.startsWith(`${resolve(dir)}${sep}`), true);

          await cache.set(sample.key, {
            etag: sample.etag,
            body: sample.body,
            storedAtMs: sample.storedAtMs,
          });
          const rawOnDisk = JSON.parse(await readFile(resolved, "utf8")) as Record<string, unknown>;
          assert.equal(rawOnDisk.schemaVersion, ETAG_CACHE_SCHEMA_VERSION);

          const loaded = await cache.get(sample.key);
          assert.deepEqual(loaded, {
            etag: sample.etag,
            body: sample.body,
            storedAtMs: sample.storedAtMs,
          });

          if (process.platform !== "win32") {
            const info = await stat(resolved);
            assert.equal(info.mode & 0o777, 0o600);
          }

          const condHeaders = buildConditionalHeaders(loaded);
          assert.deepEqual(condHeaders, { "If-None-Match": sample.etag });

          const nextHeaders = sample.echoEtag ? new Map([["etag", sample.etag]]) : new Map();
          const resolution = resolveConditionalResponse(
            304,
            nextHeaders,
            "ignored-304-body",
            loaded,
            sample.storedAtMs + 50,
          );
          assert.equal(resolution.outcome, "not-modified");
          assert.equal(resolution.fromCache, true);
          assert.equal(resolution.body, sample.body);
          assert.equal(resolution.etag, sample.etag);
        },
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("skips oversized entries safely, enforces maxEntries, and recovers from corrupt files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-etag-bounds-"));
    try {
      const cache = createDiskEtagCache({ cacheDir: dir, maxEntries: 5, maxEntryBytes: 140 });
      await forAll(
        0x55aa1234,
        35,
        (rng) => ({ key: `k-${rng.int(0, 15)}`, bodyLen: rng.int(1, 260) }),
        (s) => shrinkNumber(s.bodyLen).map((bodyLen) => ({ ...s, bodyLen: Math.max(1, bodyLen) })),
        async (sample) => {
          const body = "x".repeat(sample.bodyLen);
          const entry = { etag: '"v1"', body, storedAtMs: 1_000 };
          const serializedBytes = Buffer.byteLength(
            JSON.stringify({ schemaVersion: ETAG_CACHE_SCHEMA_VERSION, ...entry }),
            "utf8",
          );
          await cache.set(sample.key, entry);

          const loaded = await cache.get(sample.key);
          if (serializedBytes > 140) {
            assert.equal(loaded, undefined);
          } else {
            assert.deepEqual(loaded, entry);
          }
          const files = (await readdir(dir)).filter((name) => name.endsWith(".json"));
          assert.ok(files.length <= 5, `expected <= 5 entries, got ${files.length}`);
        },
      );

      const corruptKey = "corrupt-key";
      await writeFile(join(dir, etagCacheFileName(corruptKey)), "{not valid json", "utf8");
      assert.equal(await cache.get(corruptKey), undefined);

      const unrelatedFile = join(dir, "backoff-window.json");
      await writeFile(unrelatedFile, '{"keep":true}', "utf8");
      for (let i = 0; i < 8; i += 1) {
        await cache.set(`evict-${i}`, { etag: `"e-${i}"`, body: "ok", storedAtMs: 1_000 + i });
      }
      const remaining = await readdir(dir);
      assert.ok(remaining.includes("backoff-window.json"), "unrelated .json must survive eviction");
      const hashedEntries = remaining.filter((name) => /^[0-9a-f]{64}\.json$/.test(name));
      assert.ok(
        hashedEntries.length <= 5,
        `expected <= 5 hashed entries, got ${hashedEntries.length}`,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("rate-limit gate (BackoffWindow) properties", () => {
  it("serializes concurrent rest and graphql recordBackoff calls into scope all", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-gate-race-"));
    try {
      const filePath = join(dir, "backoff-window.json");
      const gateA = createFileRateLimitGate({ filePath });
      const gateB = createFileRateLimitGate({ filePath });
      const nowMs = 5_000_000;
      for (let trial = 0; trial < 10; trial += 1) {
        await gateA.clear();
        await Promise.all([
          gateA.recordBackoff(
            { scope: "rest", untilMs: nowMs + 60_000, reason: "rest 429" },
            nowMs,
          ),
          gateB.recordBackoff(
            { scope: "graphql", untilMs: nowMs + 90_000, reason: "graphql 403" },
            nowMs,
          ),
        ]);
        const restActive = await gateA.readActive("rest", nowMs);
        const gqlActive = await gateB.readActive("graphql", nowMs);
        assert.equal(restActive?.scope, "all", `trial ${trial}: rest scope must merge to all`);
        assert.equal(gqlActive?.scope, "all", `trial ${trial}: graphql scope must merge to all`);
        assert.equal(restActive?.untilMs, nowMs + 90_000);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("serializes concurrent headroom snapshot updates across resources and timestamps", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-headroom-race-"));
    try {
      const filePath = join(dir, "headroom-snapshot.json");
      const storeA = createFileHeadroomStore({ filePath });
      const storeB = createFileHeadroomStore({ filePath });
      const resetsAt = "2030-01-01T01:00:00.000Z";
      for (let trial = 0; trial < 10; trial += 1) {
        await storeA.clear();
        await Promise.all([
          storeA.record("rest", { remaining: 499, resetsAt, capturedAtMs: 2_000 }),
          storeB.record("rest", { remaining: 1_000, resetsAt, capturedAtMs: 1_000 }),
          storeB.record("graphql", { remaining: 4_800, resetsAt, capturedAtMs: 1_500 }),
        ]);
        const snap = await storeA.read();
        assert.equal(snap?.rest?.remaining, 499, `trial ${trial}: newer rest reading must win`);
        assert.equal(
          snap?.graphql?.remaining,
          4_800,
          `trial ${trial}: graphql reading must be preserved`,
        );
      }

      const prevXdg = process.env.XDG_CACHE_HOME;
      process.env.XDG_CACHE_HOME = dir;
      try {
        const defaultStore = createFileHeadroomStore({ env: {} });
        const tokenAStore = createFileHeadroomStore({ env: { GH_TOKEN: "token-a" } });
        const tokenBStore = createFileHeadroomStore({ env: { GH_TOKEN: "token-b" } });
        const gheStore = createFileHeadroomStore({ env: { GH_HOST: "ghe.example.test" } });

        await defaultStore.record("rest", { remaining: 4_000, resetsAt, capturedAtMs: 5_000 });
        await tokenAStore.record("rest", { remaining: 1_200, resetsAt, capturedAtMs: 5_000 });
        await tokenBStore.record("rest", { remaining: 300, resetsAt, capturedAtMs: 5_000 });
        await gheStore.record("rest", { remaining: 4_900, resetsAt, capturedAtMs: 5_000 });

        assert.equal((await defaultStore.read())?.rest?.remaining, 4_000);
        assert.equal((await tokenAStore.read())?.rest?.remaining, 1_200);
        assert.equal((await tokenBStore.read())?.rest?.remaining, 300);
        assert.equal((await gheStore.read())?.rest?.remaining, 4_900);
      } finally {
        if (prevXdg === undefined) {
          delete process.env.XDG_CACHE_HOME;
        } else {
          process.env.XDG_CACHE_HOME = prevXdg;
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("preserves monotonicity, scope matching, clamping, and expires at untilMs", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-gate-pbt-"));
    try {
      const maxBackoffMs = 300_000;
      const filePath = join(dir, "backoff-window.json");
      const gate = createFileRateLimitGate({ filePath, maxBackoffMs });

      await forAll(
        0x9e3779b9,
        60,
        (rng) => ({
          nowMs: rng.int(1_000_000, 10_000_000),
          firstScope: rng.pick(["rest", "graphql", "all"] as const),
          secondScope: rng.pick(["rest", "graphql", "all"] as const),
          firstDeltaMs: rng.pick([
            rng.int(-5_000, 600_000),
            maxBackoffMs * 100,
            Number.MAX_SAFE_INTEGER - 20_000_000,
          ]),
          secondDeltaMs: rng.pick([rng.int(-5_000, 600_000), maxBackoffMs * 50]),
          extraPastMs: rng.int(0, 50_000),
        }),
        (s) => [
          ...shrinkNumber(s.firstDeltaMs).map((firstDeltaMs) => ({ ...s, firstDeltaMs })),
          ...shrinkNumber(s.secondDeltaMs).map((secondDeltaMs) => ({ ...s, secondDeltaMs })),
        ],
        async (sample) => {
          await gate.clear();
          const firstTarget = sample.nowMs + sample.firstDeltaMs;
          const secondTarget = sample.nowMs + sample.secondDeltaMs;

          const first = await gate.recordBackoff(
            { scope: sample.firstScope, untilMs: firstTarget, reason: "first" },
            sample.nowMs,
          );
          if (sample.firstDeltaMs <= 0) {
            assert.equal(first, undefined);
          } else {
            assert.ok(first !== undefined);
            assert.equal(first.schemaVersion, BACKOFF_WINDOW_SCHEMA_VERSION);
            assert.equal(first.scope, sample.firstScope);
            assert.equal(first.untilMs, Math.min(firstTarget, sample.nowMs + maxBackoffMs));
            assert.ok(first.untilMs <= sample.nowMs + maxBackoffMs);
          }

          const second = await gate.recordBackoff(
            { scope: sample.secondScope, untilMs: secondTarget, reason: "second" },
            sample.nowMs,
          );
          const expectedUntil = Math.max(
            sample.firstDeltaMs > 0 ? Math.min(firstTarget, sample.nowMs + maxBackoffMs) : 0,
            sample.secondDeltaMs > 0 ? Math.min(secondTarget, sample.nowMs + maxBackoffMs) : 0,
          );
          if (expectedUntil === 0) {
            assert.equal(second, undefined);
            assert.equal(await gate.readActive("all", sample.nowMs), undefined);
          } else {
            assert.ok(second !== undefined);
            assert.equal(second.untilMs, expectedUntil);
            assert.ok(second.untilMs <= sample.nowMs + maxBackoffMs);
            if (first !== undefined) {
              assert.ok(second.untilMs >= first.untilMs);
            }
            const activeBefore = await gate.readActive("all", expectedUntil - 1);
            assert.ok(activeBefore !== undefined);
            assert.equal(activeBefore.untilMs, expectedUntil);
            assert.equal(await gate.readActive("all", expectedUntil), undefined);
            assert.equal(
              await gate.readActive("all", expectedUntil + sample.extraPastMs),
              undefined,
            );
          }
        },
      );

      await gate.clear();
      await gate.recordBackoff(
        { scope: "rest", untilMs: 5_060_000, reason: "HTTP 429 Retry-After" },
        5_000_000,
      );
      assert.ok((await gate.readActive("rest", 5_010_000)) !== undefined);
      assert.equal(await gate.readActive("graphql", 5_010_000), undefined);
      assert.ok((await gate.readActive("all", 5_010_000)) !== undefined);

      await writeFile(filePath, "corrupted-json{{{", "utf8");
      assert.equal(await gate.readActive("all", 5_000_000), undefined);

      await writeFile(
        filePath,
        JSON.stringify({
          schemaVersion: 1,
          scope: "all",
          untilMs: 9_999_999_999_999,
          reason: "poison",
          recordedAtMs: 5_000_000,
        }),
        "utf8",
      );
      const bounded = await gate.readActive("all", 5_100_000);
      assert.equal(bounded?.untilMs, 5_000_000 + maxBackoffMs);
      assert.equal(await gate.readActive("all", 5_000_000 + maxBackoffMs), undefined);

      await writeFile(
        filePath,
        JSON.stringify({
          schemaVersion: 1,
          scope: "rest",
          untilMs: 5_000_000 + maxBackoffMs * 10,
          reason: "future-clock",
          recordedAtMs: 5_000_000 + maxBackoffMs * 5,
        }),
        "utf8",
      );
      assert.equal(await gate.readActive("all", 5_000_000), undefined);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("headroom snapshot store", () => {
  it("persists rest and graphql snapshots independently and ignores non-core buckets", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-headroom-"));
    try {
      const filePath = join(dir, "headroom-snapshot.json");
      const store = createFileHeadroomStore({ filePath });
      const nowMs = Date.parse("2027-01-02T12:00:00.000Z");
      const resetSec = Math.floor(Date.parse("2027-01-02T13:00:00.000Z") / 1000);

      const restParsed = parseRateLimitReadingFromHeaders(
        new Map([
          ["x-ratelimit-remaining", "4200"],
          ["x-ratelimit-reset", String(resetSec)],
          ["x-ratelimit-resource", "core"],
        ]),
        nowMs,
      );
      assert.ok(restParsed !== undefined);
      assert.equal(restParsed.resource, "rest");
      await store.record(restParsed.resource, restParsed.reading);

      const searchParsed = parseRateLimitReadingFromHeaders(
        new Map([
          ["x-ratelimit-remaining", "10"],
          ["x-ratelimit-reset", String(resetSec)],
          ["x-ratelimit-resource", "search"],
        ]),
        nowMs,
      );
      assert.equal(searchParsed, undefined);

      const gqlParsed = parseRateLimitReadingFromHeaders(
        new Map([
          ["x-ratelimit-remaining", "4900"],
          ["x-ratelimit-reset", String(resetSec)],
          ["x-ratelimit-resource", "graphql"],
        ]),
        nowMs + 1_000,
      );
      assert.ok(gqlParsed !== undefined);
      await store.record(gqlParsed.resource, gqlParsed.reading);

      const loaded = await store.read();
      assert.deepEqual(loaded, {
        schemaVersion: HEADROOM_SNAPSHOT_SCHEMA_VERSION,
        rest: { remaining: 4200, resetsAt: "2027-01-02T13:00:00.000Z", capturedAtMs: nowMs },
        graphql: {
          remaining: 4900,
          resetsAt: "2027-01-02T13:00:00.000Z",
          capturedAtMs: nowMs + 1_000,
        },
      });
      assert.equal(isRateLimitReadingFresh(loaded?.rest, nowMs + 30_000, 60_000), true);
      assert.equal(isRateLimitReadingFresh(loaded?.rest, nowMs + 61_000, 60_000), false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("write pacer", () => {
  it("spaces consecutive writes by minIntervalMs and recovers stale lock directories", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-pacer-unit-"));
    try {
      const statePath = join(dir, "write-pacer.json");
      const lockPath = join(dir, "write-pacer.lock");
      let nowMs = 10_000;
      const sleeps: number[] = [];
      const pacer = createFileWritePacer({
        statePath,
        lockPath,
        minIntervalMs: 1_000,
        staleLockMs: 500,
        clock: {
          now: () => nowMs,
          async sleep(ms) {
            sleeps.push(ms);
            nowMs += ms;
          },
        },
      });

      await pacer.pace();
      assert.deepEqual(sleeps, []);
      const firstState = JSON.parse(await readFile(statePath, "utf8")) as {
        schemaVersion: number;
        lastWriteMs: number;
      };
      assert.equal(firstState.schemaVersion, WRITE_PACER_SCHEMA_VERSION);
      assert.equal(firstState.lastWriteMs, 10_000);

      nowMs += 250;
      await pacer.pace();
      assert.deepEqual(sleeps, [750]);

      const { mkdir } = await import("node:fs/promises");
      await mkdir(lockPath, { mode: 0o700 });
      const past = new Date(Date.now() - 5_000);
      await utimes(lockPath, past, past);
      nowMs += 1_500;
      await pacer.pace();
      assert.deepEqual(sleeps, [750]);
      const recoveredState = JSON.parse(await readFile(statePath, "utf8")) as {
        schemaVersion: number;
        lastWriteMs: number;
      };
      assert.equal(recoveredState.lastWriteMs, 12_500);
      await assert.rejects(() => stat(lockPath));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("serializes two concurrent child processes >= 1000ms apart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-pacer-mp-"));
    try {
      const pacerModule = new URL("./write-pacer.ts", import.meta.url).href;
      const script = `
        import { createFileWritePacer } from ${JSON.stringify(pacerModule)};
        const pacer = createFileWritePacer({
          statePath: process.env.STATE_PATH,
          lockPath: process.env.LOCK_PATH,
          minIntervalMs: 1000,
        });
        await pacer.pace();
        process.stdout.write(String(Date.now()));
      `;
      const runChild = (): Promise<number> =>
        new Promise((resolveChild, rejectChild) => {
          const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
            env: {
              ...process.env,
              STATE_PATH: join(dir, "write-pacer.json"),
              LOCK_PATH: join(dir, "write-pacer.lock"),
            },
            stdio: ["ignore", "pipe", "pipe"],
          });
          let out = "";
          let err = "";
          child.stdout.on("data", (chunk: Buffer) => {
            out += chunk.toString("utf8");
          });
          child.stderr.on("data", (chunk: Buffer) => {
            err += chunk.toString("utf8");
          });
          child.on("error", rejectChild);
          child.on("exit", (code) => {
            if (code !== 0) {
              rejectChild(new Error(`child exited ${code}: ${err}`));
              return;
            }
            resolveChild(Number(out.trim()));
          });
        });

      const [t1, t2] = await Promise.all([runChild(), runChild()]);
      const deltaMs = Math.abs(t2 - t1);
      assert.ok(deltaMs >= 850, `expected concurrent writes >= 850ms apart, got ${deltaMs}ms`);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("handles stale lock recovery atomically across concurrent contenders", async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-lock-recovery-"));
    try {
      const { mkdir } = await import("node:fs/promises");
      const lockPath = join(dir, "shared.lock");
      const past = new Date(Date.now() - 5_000);

      for (let trial = 0; trial < 5; trial += 1) {
        await mkdir(lockPath, { mode: 0o700 });
        await utimes(lockPath, past, past);
        let active = 0;
        let maxConcurrent = 0;
        const runCritical = () =>
          withLockDir({ lockPath, staleLockMs: 500, pollIntervalMs: 5 }, async (acquired) => {
            assert.equal(acquired, true);
            active += 1;
            maxConcurrent = Math.max(maxConcurrent, active);
            await new Promise((resolveDelay) => setTimeout(resolveDelay, 25));
            active -= 1;
          });
        await Promise.all([runCritical(), runCritical(), runCritical()]);
        assert.equal(maxConcurrent, 1, `trial ${trial}: mutual exclusion broken during recovery`);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("falls back cleanly without spinning when a stale lock cannot be removed", {
    skip: process.platform === "win32" || process.getuid?.() === 0,
  }, async () => {
    const dir = await mkdtemp(join(tmpdir(), "github-cli-lock-readonly-"));
    const { chmod, mkdir } = await import("node:fs/promises");
    const roDir = join(dir, "readonly");
    const roLock = join(roDir, "stuck.lock");
    const past = new Date(Date.now() - 5_000);
    try {
      await mkdir(roLock, { recursive: true, mode: 0o700 });
      await utimes(roLock, past, past);
      await chmod(roDir, 0o500);
      const result = await withLockDir(
        { lockPath: roLock, staleLockMs: 500, pollIntervalMs: 10 },
        async (acquired) => acquired,
      );
      assert.equal(result, false);
    } finally {
      await chmod(roDir, 0o700).catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("event fallback classification properties", () => {
  it("deterministically classifies capability-unavailable errors vs transient failures", async () => {
    const unavailableCases = [
      { kind: "subscription-limit", token: "ErrSubscriptionLimit: too many subscriptions" },
      { kind: "unsupported-subcommand", token: 'unknown command "event" for "gh"' },
      { kind: "preview-unavailable", token: "Event streams feature is in waitlist preview" },
      { kind: "http-forbidden", token: "gh: HTTP 403 Forbidden" },
      { kind: "http-not-found", token: "gh: HTTP 404 Not Found" },
    ] as const;

    const transientCases = [
      "dial tcp 140.82.112.6:443: i/o timeout",
      "read tcp: connection reset by peer",
      "context deadline exceeded",
      "HTTP 502 Bad Gateway",
      "HTTP 503 Service Unavailable",
      "unexpected EOF",
    ] as const;

    await forAll(
      0xdeadbeef,
      80,
      (rng) => ({
        isUnavailable: rng.pick([true, false]),
        caseIndex: rng.int(0, unavailableCases.length - 1),
        transientIndex: rng.int(0, transientCases.length - 1),
        prefix: rng.string(12, "abc123 :-\n\t"),
        suffix: rng.string(12, "xyz789 .!"),
        exitCode: rng.pick([1, 2, 4, 127]),
      }),
      (s) => [
        ...shrinkString(s.prefix).map((prefix) => ({ ...s, prefix })),
        ...shrinkString(s.suffix).map((suffix) => ({ ...s, suffix })),
      ],
      (sample) => {
        if (sample.isUnavailable) {
          const picked = unavailableCases[sample.caseIndex];
          assert.ok(picked);
          const stderr = `${sample.prefix} ${picked.token} ${sample.suffix}`;
          const first = classifyEventListenFallback(stderr, sample.exitCode);
          const second = classifyEventListenFallback(stderr, sample.exitCode);
          assert.deepEqual(first, second);
          assert.equal(first.fallback, true);
          assert.equal(first.kind, picked.kind);
          assert.equal(first.advisory.code, "preferred_unavailable");
          assert.equal(first.advisory.preferred, "gh event listen");
          assert.equal(first.advisory.fallback, "etag-304-polling");
          assert.match(first.advisory.installHint, /^Install:/);
          assert.ok(first.advisory.tradeOff.length > 0);
        } else {
          const msg = transientCases[sample.transientIndex] ?? "i/o timeout";
          const stderr = `${sample.prefix} ${msg} ${sample.suffix}`;
          const res = classifyEventListenFallback(stderr, sample.exitCode);
          assert.equal(res.fallback, false);
          assert.equal(res.kind, "transient");
          assert.equal(res.advisory, undefined);
        }

        assert.equal(classifyEventListenFallback("HTTP 404 Not Found", 0).fallback, false);
        assert.equal(classifyEventListenFallback("HTTP 404 Not Found", 8).fallback, false);
        assert.equal(
          classifyEventListenFallback("HTTP 403: preview API rate limit exceeded", 1).fallback,
          false,
        );
      },
    );
  });
});
