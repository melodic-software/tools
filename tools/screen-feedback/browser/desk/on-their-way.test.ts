import assert from "node:assert/strict";
import { test } from "node:test";

import { comment, id } from "../../core/fixtures/conversation.ts";
import { aFile, draftsOver, settled, storeOf } from "./fixtures/drafts-over.ts";
import { noPictures } from "./fixtures/pictures.ts";

test("without a connection nothing is called being sent", async () => {
  const { session, kept } = storeOf();
  const keep: typeof session.keep = () => new Promise(() => undefined);
  const drafts = draftsOver({ ...session, keep }, kept, noPictures, () => true);
  drafts.begin({ item: comment(1, "") });
  drafts.write("One");
  void drafts.send();
  assert.equal(drafts.isBeingSent(id(1)), false);
});

test("A comment that was begun after the press on Send went along with those before it.", async () => {
  const { stored, session, kept } = storeOf();
  const sent: (readonly string[])[] = [];
  const arrives = Promise.withResolvers<Blob>();
  const send = async (ids: readonly string[]): Promise<void> => void sent.push(ids);
  const drafts = draftsOver({ ...session, send }, kept);
  drafts.begin({ item: comment(1, "One") });
  drafts.attach(id(3), { ...aFile, content: arrives.promise });
  const sending = drafts.sendAll(() => [...stored.keys()]);
  await settled();
  drafts.begin({ item: comment(2, "") });
  drafts.write("Not yet");
  void drafts.close();
  await settled();
  assert.deepEqual([...stored.keys()], [id(1), id(2)]);
  assert.deepEqual([id(1), id(2)].map(drafts.isBeingSent), [true, false]);
  arrives.resolve(new Blob(["a"]));
  await sending;
  assert.deepEqual(sent, [[id(1)]]);
});

test("An unrelated comment went along with an answer when the tool renewed itself meanwhile.", async () => {
  const { session, kept } = storeOf();
  const keep: typeof session.keep = () => new Promise(() => undefined);
  const drafts = draftsOver({ ...session, keep }, kept);
  drafts.begin({ item: comment(1, "") });
  drafts.write("Not part of the answer");
  void drafts.close();
  await settled();
  void drafts.sendAll(() => [id(9)], "stay");
  assert.equal(drafts.isBeingSent(id(1)), false);
  assert.deepEqual(drafts.leftBehind().toSend, [id(9)]);
});
