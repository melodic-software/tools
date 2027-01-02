import assert from "node:assert/strict";
import { test } from "node:test";

import { filesOf } from "../../core/files.ts";
import { comment, id } from "../../core/fixtures/conversation.ts";
import type { Comment, Reply } from "../../core/generated/feedback-log.ts";
import { Refused } from "../../core/refused.ts";
import { draftsOver, settled } from "./fixtures/drafts-over.ts";

const aFile = { name: "a.txt", type: "text/plain", content: new Blob(["a"]) };

test("A comment went without the picture that was still being read.", async () => {
  for (const leave of ["send", "close", "add", "sendAll"] as const) {
    for (const areIn of [true, false]) {
      const kept: (Comment | Reply)[] = [];
      const drafts = draftsOver(
        {
          keep: async ({ item }) => void kept.push(item),
          keepFile: async () => undefined,
          send: async () => undefined,
        },
        (one) => kept.findLast((item) => item.id === one),
      );
      drafts.begin({ item: comment(1, "One") });
      const reading = Promise.withResolvers<boolean>();
      void drafts.awaitPictures(reading.promise);
      const left = leave === "sendAll" ? drafts.sendAll(() => [id(1)]) : drafts[leave]();
      await settled();
      assert.equal(drafts.now()?.item.id, id(1), leave);
      if (areIn) {
        drafts.attach(id(2), aFile);
      }
      reading.resolve(areIn);
      await left;
      await settled();
      const isOpen = drafts.now() !== undefined;
      assert.equal(isOpen, !areIn && leave !== "sendAll", "a refused picture is told beside it");
      assert.deepEqual(filesOf(kept.at(-1) ?? comment(1, "One")), areIn ? [id(2)] : []);
    }
  }
});

test("A comment was still open when its pictures were in and it was sent.", async () => {
  const drafts = draftsOver({
    keep: async () => undefined,
    keepFile: async () => undefined,
    send: async () => undefined,
  });
  drafts.begin({ item: comment(1, "One") });
  await drafts.awaitPictures(Promise.resolve(true));
  const sending = drafts.send();
  assert.equal(drafts.now(), undefined);
  await sending;
});

test("A picture that was refused for one comment kept the next one from being sent.", async () => {
  const sent: string[] = [];
  const drafts = draftsOver({
    keep: async () => undefined,
    keepFile: async () => undefined,
    send: async (ids) => void sent.push(...ids),
  });
  drafts.begin({ item: comment(1, "One") });
  const reading = Promise.withResolvers<boolean>();
  void drafts.awaitPictures(reading.promise);
  drafts.begin({ item: comment(2, "Two") });
  const sending = drafts.send();
  reading.resolve(false);
  await sending;
  await settled();
  assert.deepEqual(sent, [id(2)]);
});

test("A comment that was deleted while its picture was being read came back.", async () => {
  for (const areIn of [true, false]) {
    const kept = new Map<string, Comment | Reply>();
    const drafts = draftsOver(
      {
        keep: async ({ item }) => void kept.set(item.id, item),
        drop: async ({ item }) => void kept.delete(item.id),
        keepFile: async () => undefined,
        send: async () => undefined,
      },
      (one) => kept.get(one),
    );
    drafts.begin({ item: comment(1, "") });
    drafts.write("One");
    await settled();
    const reading = Promise.withResolvers<boolean>();
    void drafts.awaitPictures(reading.promise);
    drafts.deleteDraft();
    assert.equal(drafts.now(), undefined);
    drafts.attach(id(2), aFile);
    reading.resolve(areIn);
    await settled();
    assert.deepEqual([drafts.now(), [...kept.keys()]], [undefined, []]);
  }
});

test("A comment that another window had changed went without the picture that was being read.", async () => {
  const sent: string[] = [];
  const answer = Promise.withResolvers<void>();
  const drafts = draftsOver({
    async keep({ item }) {
      if (item.id === id(1)) {
        await answer.promise;
        throw new Refused("changed-elsewhere", item.id);
      }
    },
    keepFile: async () => undefined,
    send: async (ids) => void sent.push(...ids),
  });
  drafts.begin({ item: comment(1, "") });
  drafts.write("One");
  const reading = Promise.withResolvers<boolean>();
  void drafts.awaitPictures(reading.promise);
  answer.resolve();
  await settled();
  const copy = drafts.now()?.item.id;
  assert.notEqual(copy, id(1));
  const refused = drafts.send();
  await settled();
  assert.deepEqual(sent, []);
  reading.resolve(false);
  await refused;
  assert.deepEqual([sent, drafts.now()?.item.id], [[], copy]);
  await drafts.send();
  assert.deepEqual(sent, [copy]);
});
