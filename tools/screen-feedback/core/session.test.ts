import assert from "node:assert/strict";
import { test } from "node:test";

import { comment, id, reply } from "./fixtures/conversation.ts";
import { openWithOneTab, windowIn } from "./fixtures/window.ts";
import { memoryStorage } from "./memory-storage.ts";

test("A comment and its reply were refused when the reply was named first.", async () => {
  const { person } = await openWithOneTab(memoryStorage(), { itemsInBatch: 1 });
  await person.keep(comment(1, "Too small"));
  await person.keep(reply(2, 1));
  await person.send([id(2), id(1)]);
  assert.deepEqual(windowIn(person)().drafts, []);
});
