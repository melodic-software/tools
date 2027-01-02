import assert from "node:assert/strict";
import { test } from "node:test";

import { openTabTitle } from "./tab-title.ts";

test("The number of unread replies was recorded as a part of the title of the page.", () => {
  const document = { title: "Checkout", head: undefined };
  const MutationObserver = class {
    observe = () => undefined;
  };
  Object.assign(globalThis, { document, MutationObserver });
  const tabTitle = openTabTitle();
  tabTitle.count(2);
  assert.deepEqual([document.title, tabTitle.ofPage()], ["(2) Checkout", "Checkout"]);
  document.title = "Thank you";
  assert.deepEqual([tabTitle.ofPage(), document.title], ["Thank you", "(2) Thank you"]);
});
