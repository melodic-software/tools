import assert from "node:assert/strict";
import { test } from "node:test";

import { filesOf } from "../../core/files.ts";
import { comment, id } from "../../core/fixtures/conversation.ts";
import type { Comment, Reply } from "../../core/generated/feedback-log.ts";
import { aFile, draftsOver, settled } from "./fixtures/drafts-over.ts";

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
      drafts.awaitPictures(reading.promise);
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
