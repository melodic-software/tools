import assert from "node:assert/strict";
import { test } from "node:test";

import { randomRuns } from "../node/conformance/random-runs.ts";
import { sessionSuite } from "../node/conformance/session.ts";
import { comment, id, reply } from "./fixtures/conversation.ts";
import { openWithOneTab, windowIn } from "./fixtures/window.ts";
import { memoryStorage } from "./memory-storage.ts";

sessionSuite("in memory", async () => memoryStorage());
randomRuns("in memory", async () => memoryStorage(), 500);

test("A comment and its reply were refused when the reply was named first.", async () => {
  const { person } = await openWithOneTab(memoryStorage(), { itemsInBatch: 1 });
  await person.keep(comment(1, "Too small"));
  await person.keep(reply(2, 1));
  await person.send([id(2), id(1)]);
  assert.deepEqual(windowIn(person)().drafts, []);
});
