import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import type { Attachment } from "../../core/files.ts";
import { openFiles } from "./files.ts";

const picture: Attachment = { type: "Image", id: "picture", format: "image/png", label: "a.png" };
const content = new Blob(["picture"]);

function filesThatFail(times: number) {
  let reads = 0;
  const files = openFiles({
    async readFile() {
      reads += 1;
      if (reads <= times) {
        throw new Error("The storage is busy.");
      }
      return content;
    },
  });
  return { files, reads: () => reads };
}

test("a picture that could not be read once is read again for the next drawing", async () => {
  const { files } = filesThatFail(1);
  let arrivals = 0;
  const arrived = (): void => {
    arrivals += 1;
  };
  assert.equal(files.get(picture, arrived).size, 0);
  await nextTurn();
  assert.equal(arrivals, 0);
  assert.equal(files.get(picture, arrived).size, 0);
  await nextTurn();
  assert.equal(arrivals, 1);
  assert.equal(files.get(picture, arrived).size, content.size);
});

test("a picture that can never be read is not asked for without end", async () => {
  const { files, reads } = filesThatFail(Number.POSITIVE_INFINITY);
  for (let drawing = 0; drawing < 10; drawing += 1) {
    files.get(picture, () => undefined);
    await nextTurn();
  }
  assert.equal(reads(), 3);
});

test("a picture that was opened is also shown small", async () => {
  const { files } = filesThatFail(1);
  files.get(picture, () => undefined);
  await nextTurn();
  await files.whole(picture);
  assert.equal(files.get(picture, () => undefined).size, content.size);
});
