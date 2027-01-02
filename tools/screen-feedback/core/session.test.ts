import assert from "node:assert/strict";
import { test } from "node:test";

import { randomRuns } from "../node/conformance/random-runs.ts";
import { sessionSuite } from "../node/conformance/session.ts";
import { piecesOf } from "../node/conformance/storage.ts";
import type { Storage } from "./contracts.ts";
import { newAttachment, withAttachment } from "./files.ts";
import { comment, id, reply, sent } from "./fixtures/conversation.ts";
import { openWithOneTab, windowIn } from "./fixtures/window.ts";
import type { Comment } from "./generated/feedback-log.ts";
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

test("A window kept threads that another one had cleared, when that one read the first of them in again.", async () => {
  const storage = memoryStorage();
  const shared: Storage = {
    ...storage,
    sharing: { turn: async (act) => act(await storage.load()), onNews: () => undefined },
  };
  const [one, other] = [await openWithOneTab(shared), await openWithOneTab(shared)];
  const events = [1, 2, 3].map((number) => sent(number, comment(number, "Slow")));
  const [first, second, third] = events;
  assert.ok(first && second && third);
  await one.agent.import([first, second]);
  const shown = windowIn(other.person);
  await other.agent.read();
  await one.person.clear();
  await one.agent.import([first, third]);
  assert.deepEqual((await other.agent.read()).events, [first, third]);
  assert.deepEqual(shown().events, [first, third]);
  await assert.rejects(other.person.withdraw(id(2)), { reason: "comment-unknown" });
});

test("After the numbers of a log could not be stored, the windows never heard of what was read in.", async () => {
  const storage = memoryStorage();
  let isFull = true;
  const { person, agent } = await openWithOneTab({
    ...storage,
    async giveNumber(given) {
      if (isFull) {
        throw new Error("The disk is full.");
      }
      await storage.giveNumber(given);
    },
  });
  const shown = windowIn(person);
  const log = [sent(1, comment(1, "Slow"))];
  await assert.rejects(agent.import(log), /The disk is full/);
  isFull = false;
  assert.equal(await agent.import(log), 0);
  assert.deepEqual([shown().events.length, shown().numberedComments.length], [1, 1]);
});

test("The pictures of an unsent comment outlived the clearing of the history.", async () => {
  const storage = memoryStorage();
  const { person, agent } = await openWithOneTab(storage);
  const picture = { name: "page.png", type: "image/png" };
  const withPicture = (number: number): Comment =>
    withAttachment(comment(number, "Slow"), newAttachment(id(number + 10), picture));
  for (const number of [1, 2, 3, 4]) {
    await person.keepFile({ ...picture, id: id(number + 10), content: piecesOf("One") });
  }
  await person.keep(withPicture(1));
  await person.send([id(1)]);
  await person.keep(withPicture(2));
  await person.keep(withPicture(3));
  await person.keep(comment(3, "Without it"));
  await person.keep(withPicture(4));
  await person.drop(id(2));
  const isThere = async (): Promise<boolean[]> =>
    Promise.all(
      [1, 2, 3, 4].map(async (one) => (await person.readFile(id(one + 10))) !== undefined),
    );
  assert.deepEqual(await isThere(), [true, true, true, true]);
  const [batch] = agent.waiting();
  await agent.acknowledge(batch?.id ?? "");
  await agent.clear();
  assert.deepEqual(await isThere(), [false, true, true, true], "an undo can bring them back");
  await person.clear();
  assert.deepEqual(await isThere(), [false, false, false, true]);
});
