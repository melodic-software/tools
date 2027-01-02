import assert from "node:assert/strict";
import { test } from "node:test";

import { listToPickIn } from "./list-to-pick-in.ts";

test("A number that was pressed in the second list changed the answer of the first.", () => {
  const [inFirst, inSecond, inDetails, outside] = [{}, {}, {}, {}] as unknown as Element[];
  const around = (focused: Element | undefined) => ({
    contains: (one: unknown) => one === focused,
  });
  const pick = (): void => undefined;
  const first = { node: around(inFirst), view: { more: [], pick } };
  const second = { node: around(inSecond), view: { more: [around(inDetails)], pick } };
  const words = { node: around(outside), view: { more: [] } };
  const pickedFrom = (focused: Element | undefined) =>
    listToPickIn([first, words, second], focused ?? null);
  assert.deepEqual([inFirst, inSecond, inDetails, outside].map(pickedFrom), [
    first,
    second,
    second,
    undefined,
  ]);
  assert.equal(listToPickIn([words, second], outside ?? null), second);
});
