import assert from "node:assert/strict";
import { test } from "node:test";

import { isClear } from "./things.ts";

test("Black, red and yellow counted as transparent, because they end in a zero.", () => {
  const colors = ["rgb(0, 0, 0)", "rgb(255, 0, 0)", "rgb(255, 255, 0)", "rgba(0, 0, 0, 0.5)"];
  assert.deepEqual(colors.filter(isClear), []);
  const clear = ["transparent", "rgba(0, 0, 0, 0)", "oklch(0 0 0 / 0)", "color(srgb 0 0 0 / 0)"];
  assert.deepEqual(clear.filter(isClear), clear);
});
