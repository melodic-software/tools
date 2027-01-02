import assert from "node:assert/strict";
import { test } from "node:test";

import { hearOtherPage } from "./other-page.ts";

test("An element with the id navigation kept the tool from hearing of another page.", () => {
  const heard: string[] = [];
  Object.assign(globalThis, {
    navigation: new EventTarget(),
    addEventListener: (type: string) => heard.push(type),
  });
  hearOtherPage(() => undefined, new AbortController().signal);
  assert.deepEqual(heard, ["popstate", "hashchange"]);
});
