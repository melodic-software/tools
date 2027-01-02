import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { at, page, requested, requestWithdrawn, response } from "#core/fixtures/conversation.ts";
import { emptyState, merge } from "#core/log.ts";

import type { View } from "../../slice.ts";
import { type FakeNode, fakeNodes } from "../../surface/fixtures/fake-nodes.ts";

test("A failure about one ended request stood over the next one.", async () => {
  const { key } = fakeNodes(page);
  const { endedRequests } = await import("./ended.ts");
  const outcomes: (Error | undefined)[] = [new Error("Lost"), undefined, new Error("Lost")];
  const ended = endedRequests({
    session: {
      async drop() {
        const outcome = outcomes.shift();
        if (outcome) {
          throw outcome;
        }
      },
    },
    drafts: {},
    explain: () => "It did not work.",
    focusPanel: () => undefined,
    hasReplies: true,
  } as unknown as Parameters<typeof endedRequests>[0]);
  const viewOf = (number: number): View =>
    ({
      state: merge(emptyState, [requested(number), requestWithdrawn(number + 1, number)]),
      draftResponses: [
        response(number + 2, number, [{ question: "layout", answer: "cards" }], {
          created: at(number + 2),
        }),
      ],
      drafts: [],
      comments: new Map(),
    }) as unknown as View;
  const words = (): string => (ended.front.node as unknown as FakeNode).words();
  const drop = key("Delete earlier answers");
  const press = async (): Promise<void> => {
    drop.dispatchEvent(new Event("click"));
    await setImmediate();
  };
  ended.show(viewOf(1), false, undefined);
  await press();
  assert.match(words(), /It did not work/);
  await press();
  assert.doesNotMatch(words(), /It did not work/);
  await press();
  assert.match(words(), /It did not work/);
  ended.show(viewOf(11), false, undefined);
  assert.doesNotMatch(words(), /It did not work/);
});
