import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import type { Attachment } from "../../core/files.ts";
import { videoPlayer } from "../file-view/video-player.ts";
import { type FakeElement, fakeElements } from "../surface/fixtures/fake-elements.ts";
import { openFiles, takeFilesOn } from "./files.ts";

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

function pasteOf(types: readonly string[]) {
  const root = new EventTarget();
  const taken: string[] = [];
  takeFilesOn(root as ShadowRoot, (files) => taken.push(...files.map(({ name }) => name)));
  const event = new Event("paste", { cancelable: true });
  const files = [new File(["picture"], "image.png", { type: "image/png" })];
  Object.assign(event, { clipboardData: { types, files } });
  root.dispatchEvent(event);
  return { taken, isStopped: event.defaultPrevented };
}

test("words that an office program copies with a picture of them are pasted as words", () => {
  const { taken, isStopped } = pasteOf(["text/plain", "text/html", "text/rtf", "Files"]);
  assert.deepEqual({ taken, isStopped }, { taken: [], isStopped: false });
});

test("a copied picture or file is pasted as a file", () => {
  for (const types of [["Files"], ["text/html", "Files"], ["text/plain", "Files"]]) {
    const { taken, isStopped } = pasteOf(types);
    assert.deepEqual({ taken, isStopped }, { taken: ["image.png"], isStopped: true });
  }
});

test("A recording without a known length had a slider that led to the wrong place.", () => {
  fakeElements();
  const { node, show } = videoPlayer();
  const [video] = (node as unknown as FakeElement).all("video");
  const [slider] = (node as unknown as FakeElement).all("input");
  const sliderFor = (duration: number) => {
    Object.assign(video ?? {}, { duration, currentTime: 0 });
    void show("recording.webm");
    const { disabled, max } = slider as unknown as HTMLInputElement;
    return { disabled, max };
  };
  assert.deepEqual(sliderFor(Number.POSITIVE_INFINITY), { disabled: true, max: "0" });
  assert.deepEqual(sliderFor(12.5), { disabled: false, max: "12.5" });
});
