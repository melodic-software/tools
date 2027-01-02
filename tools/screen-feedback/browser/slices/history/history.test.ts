import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { comment, id } from "#core/fixtures/conversation.ts";

import type { Contribution, Desk, View } from "../../slice.ts";
import { type FakeElement, fakeElements } from "../../surface/fixtures/fake-elements.ts";
import { history } from "./history.ts";

const replyTo = (number: number): unknown => ({
  id: id(number + 10),
  motivation: "replying",
  target: [id(number)],
  body: [{ type: "TextualBody", purpose: "replying", value: "Twice as wide" }],
});

test("A draft that came while the history was cleared was deleted without being named.", async () => {
  fakeElements();
  const threads = new Map([1, 2].map((number) => [id(number), { comment: comment(number, "") }]));
  const viewWith = (...drafts: readonly unknown[]): View =>
    ({
      state: { threads, batches: new Map() },
      comments: new Map(),
      drafts,
      draftResponses: [],
    }) as unknown as View;
  const discarded: string[] = [];
  const acts: string[] = [];
  const desk = {
    session: { clear: async () => void acts.push("cleared") },
    drafts: {
      async close() {
        part.show(viewWith(replyTo(1), replyTo(2)));
        return true;
      },
      discard: async (draft: string) => void discarded.push(draft),
      forgetSteps: () => void acts.push("steps forgotten"),
    },
    openWindow: () => undefined,
    focusPanel: () => undefined,
  } as unknown as Desk;
  const part = history(desk) as Contribution;
  part.show(viewWith(replyTo(1)));
  const remove = (part.node as unknown as FakeElement).all("button").at(-1);
  remove?.click();
  await setImmediate();
  assert.deepEqual(discarded, [id(11)]);
  const why = "an undo would bring a comment back without its files";
  assert.deepEqual(acts, ["cleared", "steps forgotten"], why);
});
