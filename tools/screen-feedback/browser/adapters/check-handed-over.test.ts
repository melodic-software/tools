import assert from "node:assert/strict";
import { test } from "node:test";

import { checkedDrawing } from "./check-handed-over.ts";

const ball = { name: "Ball", box: { x: 1, y: 2, width: 3, height: 4 } };

test("what a page stores with an object is kept as text, and only what is known is taken", () => {
  assert.deepEqual(checkedDrawing(ball), ball);
  const more = { ...ball, anchor: { at: [1, 2] }, isHidden: false, color: "red" };
  assert.deepEqual(checkedDrawing(more), { ...ball, anchor: '{"at":[1,2]}' });
  assert.deepEqual(checkedDrawing({ ...ball, isHidden: true }), { ...ball, isHidden: true });
  assert.equal(checkedDrawing(undefined), undefined);
});

test("One name that a page could not look up took all its objects away.", async () => {
  const world = new EventTarget();
  const reported: unknown[] = [];
  Object.assign(globalThis, {
    addEventListener: world.addEventListener.bind(world),
    dispatchEvent: world.dispatchEvent.bind(world),
    reportError: (error: unknown) => void reported.push(error),
    screenFeedback: {
      objects: {
        hitTest: () => ({ ...ball, anchor: { at: 1 } }),
        getByName: (name: string, { at }: { readonly at: number }) => ({
          ...ball,
          name: name + at,
        }),
      },
    },
  });
  const { hearAdapter } = await import("./hear-adapter.ts");
  const { objects } = hearAdapter();
  const ask = (name: string, anchor?: string) => objects.getByName({ name, anchor })?.name;
  assert.deepEqual([ask("Ship"), ask("Ship")], [undefined, undefined]);
  assert.equal(reported.length, 1, "it is reported once, not for every frame");
  assert.equal(objects.hitTest({ x: 1, y: 2 })?.name, "Ball");
  assert.equal(ask("Ball", '{"at":1}'), "Ball1");
});

test("an anchor that is too long as text is refused", () => {
  assert.throws(
    () => checkedDrawing({ ...ball, anchor: "a".repeat(5000) }),
    /more than 4000 letters/,
  );
});
