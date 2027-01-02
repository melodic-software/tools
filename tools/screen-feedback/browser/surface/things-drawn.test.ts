import assert from "node:assert/strict";
import { test } from "node:test";

import { thingDrawnAt } from "./things-drawn.ts";

const canvasIn = (parentElement: unknown): Element =>
  ({
    matches: (selectors: string) => selectors === "canvas",
    parentElement,
    assignedSlot: null,
    getRootNode: () => ({}),
  }) as unknown as Element;
const part = (isPrivate: boolean) => ({
  matches: () => isPrivate,
  parentElement: null,
  assignedSlot: null,
  getRootNode: () => ({}),
});

test("The name of an object left a canvas that the page calls private.", () => {
  const ship = { name: "Ship of Ann", box: { x: 0, y: 0, width: 1, height: 1 } };
  const things = { hitTest: () => ship } as unknown as Parameters<typeof thingDrawnAt>[0];
  const thingIn = (isPrivate: boolean) =>
    thingDrawnAt(things, canvasIn(part(isPrivate)), { x: 0, y: 0 });
  assert.deepEqual([thingIn(false), thingIn(true)], [ship, undefined]);
});
