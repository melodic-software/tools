import assert from "node:assert/strict";
import { test } from "node:test";

import type { Contribution, Desk, View } from "../browser/slice.ts";
import { delivery } from "../browser/slices/delivery/delivery.ts";
import { fakeNodes } from "../browser/surface/fixtures/fake-nodes.ts";

test("Answers that no browser kept were lost without a question.", () => {
  fakeNodes("https://example.org/");
  const warned: boolean[] = [];
  const desk = {
    screen: { wear: () => undefined },
    areWordsAtRisk: () => false,
    warnOfLoss: (isAtRisk: boolean) => void warned.push(isAtRisk),
  } as unknown as Desk;
  const line = delivery("");
  const [part] = line.slice(() => undefined)(desk) as readonly [Contribution];
  const settings = { now: {} };
  const view = { state: { threads: new Map(), batches: new Map() }, drafts: [], settings };
  part.show({ ...view, draftResponses: [{}] } as unknown as View);
  line.tellNotKept("anything");
  part.show({ ...view, draftResponses: [] } as unknown as View);
  assert.deepEqual(warned, [false, true, false]);
});
