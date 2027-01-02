import assert from "node:assert/strict";
import test from "node:test";

import type { NewCallout } from "../core/callout.ts";
import { changedRequest } from "../core/fixtures/changed-request.ts";
import { memorySettings } from "../core/fixtures/memory-settings.ts";
import { memoryStorage } from "../core/memory-storage.ts";
import { openSettings } from "../core/open-settings.ts";
import { openSession } from "../core/session.ts";
import { type FromPage, showFromPage } from "./from-page.ts";

const page = "https://example.org/bays";
const first = changedRequest("guide", {});
const second = changedRequest("guide", { id: "first-visit-2" });
const callout: NewCallout = {
  text: "Too small",
  selectors: [{ type: "CssSelector", value: "#save" }],
  finding: {
    text: "Make it larger",
    evidence: [{ label: "Measurement", text: "24 px", links: [] }],
  },
};

test("A callout of a page linked to an address that runs a script.", async () => {
  const { agent } = await openSession(memoryStorage(), openSettings(memorySettings()));
  const bad = { name: "More", url: "javascript:alert(1)" };
  const label = "Sources";
  const finding = { text: "Make it larger", evidence: [{ label, text: "", links: [bad] }] };
  for (const wrong of [
    { text: "Read more", references: [bad] },
    { text: "Too small", finding },
  ]) {
    const given = { request: first, callouts: [callout, wrong] };
    await assert.rejects(showFromPage(agent, page, given), /"javascript:alert\(1\)" is not a URL/);
  }
  assert.deepEqual((await agent.read()).events, []);
  const references = [{ name: "More", url: "https://one.example/guide" }];
  await showFromPage(agent, page, { callouts: [{ text: "Read more", references }] });
  assert.equal((await agent.read()).events.length, 1);
});

test("what a page gives is recorded once, and ends when it is no longer given", async () => {
  const { agent, agentNamed } = await openSession(memoryStorage(), openSettings(memorySettings()));
  const recordedBy = async (given: FromPage, at = page): Promise<string[]> => {
    const { length } = (await agent.read()).events;
    await showFromPage(agent, at, given);
    return (await agent.read()).events.slice(length).map(({ type }) => type);
  };
  const given = { request: first, callouts: [callout] };
  assert.deepEqual(await recordedBy({}), []);
  assert.deepEqual(await recordedBy(given), ["requested", "callouts-replaced"]);
  assert.deepEqual(await recordedBy(structuredClone(given)), []);
  assert.deepEqual(await recordedBy({ ...given, request: second }), ["requested"]);
  assert.deepEqual(await recordedBy({}, "https://example.org/"), [], "a step is on that page");
  await agentNamed("Planner").request(page, second);
  assert.deepEqual(await recordedBy({}), ["request-withdrawn", "callouts-replaced"]);
  assert.deepEqual(await recordedBy({}), [], "what an agent with a name asks is not the page's");
});
