import assert from "node:assert/strict";
import { test } from "node:test";

import { styleOfFrame } from "./style-of-frame.ts";

test("A frame wrote rules of its own into the window of the tool.", (t) => {
  const before = Reflect.get(globalThis, "CSS");
  t.after(() => Reflect.set(globalThis, "CSS", before));
  Reflect.set(globalThis, "CSS", { supports: (_: string, value: string) => !/[;{}]/.test(value) });
  const style = { ground: "#fff", font: "serif", corner: 4, isFromRight: true };
  assert.deepEqual(styleOfFrame(style), style);
  const forged = { ...style, ground: "#fff; }", font: "x; } * { display: none" };
  assert.deepEqual(styleOfFrame(forged), { corner: 4, isFromRight: true });
  for (const ground of ["var(--ground)", "currentcolor"]) {
    assert.equal(styleOfFrame({ ground }).ground, undefined, "its contrast cannot be counted");
  }
});
