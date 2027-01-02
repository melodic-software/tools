import assert from "node:assert/strict";
import { test } from "node:test";

import { whatIsMissing } from "./command.ts";

test("A scroll position that was recorded was called not recorded.", () => {
  const url = "http://localhost/";
  const told = whatIsMissing(url, { scroll: { x: 0, y: 840 } }, undefined).join(" ");
  assert.match(told, /Scroll position: .* 840 down/);
  assert.match(whatIsMissing(url, {}, undefined).join(" "), /Scroll position: not recorded/);
});
