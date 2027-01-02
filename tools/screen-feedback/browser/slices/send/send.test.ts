import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { id } from "#core/fixtures/conversation.ts";

import type { Contribution, Desk, Draft, View } from "../../slice.ts";
import { type FakeElement, fakeElements } from "../../surface/fixtures/fake-elements.ts";
import { send } from "./send.ts";

const reply = {
  id: id(1),
  motivation: "replying",
  target: [id(2)],
  body: [{ type: "TextualBody", purpose: "replying", value: "Twice as wide" }],
};

test("Two quick presses made two comments of one reply that had lost its thread.", async () => {
  fakeElements();
  Object.assign(globalThis, {
    location: { href: "https://example.org/" },
    innerWidth: 800,
    innerHeight: 600,
    devicePixelRatio: 1,
  });
  const begun: Draft[] = [];
  const kept = Promise.withResolvers<boolean>();
  const desk = {
    screen: { wear: () => undefined },
    drafts: {
      now: () => begun.at(-1),
      begin: (draft: Draft) => void begun.push(draft),
      areKept: () => kept.promise,
      discard: async () => undefined,
      isBeingSent: () => false,
    },
  } as unknown as Desk;
  const [, wayOut] = send(desk) as readonly [unknown, Contribution];
  const view = { state: { threads: new Map(), batches: new Map() }, drafts: [reply] };
  wayOut.show(view as unknown as View);
  const [keep] = (wayOut.node as unknown as FakeElement).all("button");
  keep?.click();
  keep?.click();
  kept.resolve(true);
  await setImmediate();
  assert.equal(begun.length, 1);
});

test("The key of the drafts did nothing at a question about a request.", () => {
  fakeElements();
  const begun: Draft[] = [];
  const desk = {
    screen: { wear: () => undefined },
    openThread: () => undefined,
    drafts: {
      now: () => undefined,
      begin: (draft: Draft) => void begun.push(draft),
      isBeingSent: () => false,
    },
  } as unknown as Desk;
  const parts = (send(desk) as readonly Contribution[]).filter((one) => "node" in one);
  const threads = new Map([[id(2), { request: {}, isWithdrawn: false, messages: [] }]]);
  const view = { state: { threads, batches: new Map() }, drafts: [reply] };
  for (const part of parts) {
    part.show(view as unknown as View);
  }
  const [, row] = parts.map(({ node }) => node as unknown as FakeElement);
  const [open = assert.fail("There is no key.")] = row?.all("button") ?? [];
  open.click();
  assert.deepEqual(begun, [{ item: reply }]);
});
