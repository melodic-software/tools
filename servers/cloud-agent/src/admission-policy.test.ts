import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  classifyRefusalCategory,
  findDraftPrRunRefusals,
  findHeadroomRefusals,
  findOtherRunRefusals,
  findReadonlyRunRefusals,
  findVerifyRunRefusals,
  REFUSAL_CODE,
} from "./admission-policy.ts";
import { API_RESET } from "./test-support/github-port.ts";
import { PRIVATE_POLICY, PUBLIC_POLICY } from "./test-support/policy-command.ts";

describe("admission-policy", () => {
  it("classifies pure capacity refusals as CapacityRefused with latest retryAt and policy refusals as PolicyDenied", () => {
    const capacity = classifyRefusalCategory([
      {
        code: REFUSAL_CODE.rateLimitHeadroomLow,
        message: "low",
        retryAt: "2030-01-01T00:05:00.000Z",
      },
      {
        code: REFUSAL_CODE.rateLimitBackoffActive,
        message: "backoff",
        retryAt: "2030-01-01T00:10:00.000Z",
      },
    ]);
    assert.deepEqual(capacity, { code: "CapacityRefused", retryAt: "2030-01-01T00:10:00.000Z" });

    const mixed = classifyRefusalCategory([
      {
        code: REFUSAL_CODE.rateLimitHeadroomLow,
        message: "low",
        retryAt: "2030-01-01T00:05:00.000Z",
      },
      { code: REFUSAL_CODE.workflowsDisabled, message: "disabled" },
    ]);
    assert.deepEqual(mixed, { code: "PolicyDenied" });
  });

  it("enforces workflowsEnabled on BOTH public and private repositories", () => {
    for (const basePolicy of [PUBLIC_POLICY, PRIVATE_POLICY]) {
      const disabled = { ...basePolicy, workflowsEnabled: false };
      for (const finder of [
        findReadonlyRunRefusals,
        findVerifyRunRefusals,
        findDraftPrRunRefusals,
      ]) {
        const refusals = finder({
          usesContextRepositories: false,
          rateLimitHeadroomFloor: 0,
          restHeadroom: undefined,
          policy: { known: true, value: disabled },
          policyCommandConfigured: true,
          visibility: disabled.visibility,
          publicStartsEnabled: true,
        });
        assert.deepEqual(
          refusals.map((r) => r.code),
          [REFUSAL_CODE.workflowsDisabled],
        );
      }

      const unknown = { ...basePolicy, workflowsEnabled: null };
      const unknownRefusals = findReadonlyRunRefusals({
        usesContextRepositories: false,
        rateLimitHeadroomFloor: 0,
        restHeadroom: undefined,
        policy: { known: true, value: unknown },
        policyCommandConfigured: true,
        visibility: unknown.visibility,
        publicStartsEnabled: true,
      });
      assert.deepEqual(
        unknownRefusals.map((r) => r.code),
        [REFUSAL_CODE.stateUnknown],
      );
    }
  });

  it("enforces includedComputeAvailable on private/internal repositories and ignores it on public", () => {
    const publicExhausted = findReadonlyRunRefusals({
      usesContextRepositories: false,
      rateLimitHeadroomFloor: 0,
      restHeadroom: undefined,
      policy: { known: true, value: { ...PUBLIC_POLICY, includedComputeAvailable: false } },
      policyCommandConfigured: true,
      visibility: "public",
      publicStartsEnabled: true,
    });
    assert.deepEqual(publicExhausted, []);

    const privateExhausted = findVerifyRunRefusals({
      usesContextRepositories: false,
      rateLimitHeadroomFloor: 0,
      restHeadroom: undefined,
      policy: { known: true, value: { ...PRIVATE_POLICY, includedComputeAvailable: false } },
      policyCommandConfigured: true,
      visibility: "private",
      publicStartsEnabled: true,
    });
    assert.deepEqual(
      privateExhausted.map((r) => r.code),
      [REFUSAL_CODE.includedComputeExhausted],
    );

    const privateUnknown = findDraftPrRunRefusals({
      usesContextRepositories: false,
      rateLimitHeadroomFloor: 0,
      restHeadroom: undefined,
      policy: { known: true, value: { ...PRIVATE_POLICY, includedComputeAvailable: null } },
      policyCommandConfigured: true,
      publicStartsEnabled: true,
    });
    assert.deepEqual(
      privateUnknown.map((r) => r.code),
      [REFUSAL_CODE.stateUnknown],
    );
  });

  it("reports RATE_LIMIT_BACKOFF_ACTIVE and RATE_LIMIT_HEADROOM_LOW with retryAt", () => {
    const backoff = findHeadroomRefusals({
      activeBackoff: {
        schemaVersion: 1,
        scope: "rest",
        untilMs: Date.parse(API_RESET),
        reason: "HTTP 429 Retry-After",
        recordedAtMs: Date.parse(API_RESET) - 60_000,
      },
      rateLimitHeadroomFloor: 500,
      restHeadroom: { known: true, value: { remaining: 100, resetsAt: API_RESET } },
    });
    assert.equal(backoff.length, 1);
    assert.equal(backoff[0]?.code, REFUSAL_CODE.rateLimitBackoffActive);
    assert.equal(backoff[0]?.retryAt, API_RESET);

    const low = findHeadroomRefusals({
      rateLimitHeadroomFloor: 500,
      restHeadroom: { known: true, value: { remaining: 499, resetsAt: API_RESET } },
    });
    assert.equal(low.length, 1);
    assert.equal(low[0]?.code, REFUSAL_CODE.rateLimitHeadroomLow);
    assert.equal(low[0]?.retryAt, API_RESET);

    const ok = findHeadroomRefusals({
      rateLimitHeadroomFloor: 500,
      restHeadroom: { known: true, value: { remaining: 500, resetsAt: API_RESET } },
    });
    assert.deepEqual(ok, []);
  });

  it("checks changesAllowed only for draftPrRun and crossRepositoryRead when contextRepos are used", () => {
    const noChanges = { ...PRIVATE_POLICY, changesAllowed: false, crossRepositoryRead: false };
    assert.deepEqual(
      findReadonlyRunRefusals({
        usesContextRepositories: false,
        rateLimitHeadroomFloor: 0,
        restHeadroom: undefined,
        policy: { known: true, value: noChanges },
        policyCommandConfigured: true,
        visibility: "private",
        publicStartsEnabled: false,
      }),
      [],
    );
    assert.deepEqual(
      findDraftPrRunRefusals({
        usesContextRepositories: true,
        rateLimitHeadroomFloor: 0,
        restHeadroom: undefined,
        policy: { known: true, value: noChanges },
        policyCommandConfigured: true,
        publicStartsEnabled: false,
      }).map((r) => r.code),
      [REFUSAL_CODE.contextRepositoriesOff, REFUSAL_CODE.changesNotAllowed],
    );
    assert.deepEqual(
      findOtherRunRefusals({
        usesContextRepositories: true,
        rateLimitHeadroomFloor: 0,
        restHeadroom: undefined,
        policy: { known: true, value: noChanges },
      }).map((r) => r.code),
      [REFUSAL_CODE.contextRepositoriesOff],
    );
  });

  it("enforces fail-closed unknown-policy and unknown-headroom rules", () => {
    const unknownPolicy = { known: false as const, detail: "policy command failed" };
    for (const finder of [findReadonlyRunRefusals, findVerifyRunRefusals]) {
      assert.deepEqual(
        finder({
          usesContextRepositories: false,
          rateLimitHeadroomFloor: 0,
          restHeadroom: undefined,
          policy: unknownPolicy,
          policyCommandConfigured: false,
          visibility: "public",
          publicStartsEnabled: true,
        }),
        [],
      );
      assert.deepEqual(
        finder({
          usesContextRepositories: false,
          rateLimitHeadroomFloor: 0,
          restHeadroom: undefined,
          policy: unknownPolicy,
          policyCommandConfigured: false,
          visibility: "public",
          publicStartsEnabled: false,
        }).map((r) => r.code),
        [REFUSAL_CODE.publicStartsOff],
      );
      assert.deepEqual(
        finder({
          usesContextRepositories: true,
          rateLimitHeadroomFloor: 0,
          restHeadroom: undefined,
          policy: unknownPolicy,
          policyCommandConfigured: false,
          visibility: "public",
          publicStartsEnabled: false,
        }).map((r) => r.code),
        [REFUSAL_CODE.publicStartsOff, REFUSAL_CODE.stateUnknown],
      );
      for (const blockedCase of [
        { visibility: "private", policyCommandConfigured: false, usesContextRepositories: false },
        { visibility: undefined, policyCommandConfigured: false, usesContextRepositories: false },
        { visibility: "public", policyCommandConfigured: false, usesContextRepositories: true },
        { visibility: "public", policyCommandConfigured: true, usesContextRepositories: false },
      ]) {
        assert.deepEqual(
          finder({
            ...blockedCase,
            rateLimitHeadroomFloor: 0,
            restHeadroom: undefined,
            policy: unknownPolicy,
            publicStartsEnabled: true,
          }).map((r) => r.code),
          [REFUSAL_CODE.stateUnknown],
        );
      }
    }

    assert.deepEqual(
      findDraftPrRunRefusals({
        usesContextRepositories: false,
        rateLimitHeadroomFloor: 0,
        restHeadroom: undefined,
        policy: { known: true, value: { ...PRIVATE_POLICY, changesAllowed: null } },
        policyCommandConfigured: true,
        publicStartsEnabled: false,
      }),
      [],
    );
    assert.deepEqual(
      findDraftPrRunRefusals({
        usesContextRepositories: false,
        rateLimitHeadroomFloor: 0,
        restHeadroom: undefined,
        policy: unknownPolicy,
        policyCommandConfigured: false,
        publicStartsEnabled: true,
      }).map((r) => r.code),
      [REFUSAL_CODE.stateUnknown],
    );
    assert.deepEqual(
      findOtherRunRefusals({
        usesContextRepositories: false,
        rateLimitHeadroomFloor: 0,
        restHeadroom: undefined,
        policy: unknownPolicy,
      }).map((r) => r.code),
      [REFUSAL_CODE.stateUnknown],
    );
    assert.deepEqual(
      findHeadroomRefusals({
        rateLimitHeadroomFloor: 500,
        restHeadroom: { known: false, detail: "rate limit read failed" },
      }).map((r) => r.code),
      [REFUSAL_CODE.stateUnknown],
    );
  });

  it("lists every refusal code in the README", () => {
    const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
    const start = readme.indexOf("### Admission & Refusals");
    assert.ok(start >= 0, "the README has an Admission & Refusals section");
    const nextHeading = readme.indexOf("\n## ", start + 1);
    const section = readme.slice(start, nextHeading >= 0 ? nextHeading : readme.length);
    const documentedCodes = Array.from(
      section.matchAll(/^\s*- `([A-Z0-9_]+)`:/gm),
      ([, code]) => code,
    );
    const expectedCodes = Object.values(REFUSAL_CODE);
    assert.equal(documentedCodes.length, expectedCodes.length);
    assert.deepEqual(new Set(documentedCodes), new Set(expectedCodes));
  });
});
