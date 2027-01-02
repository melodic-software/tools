import assert from "node:assert/strict";
import { test } from "node:test";

import { openTabTitle } from "./tab-title.ts";

function titleOver(title: string) {
  const document = { title, head: undefined };
  const MutationObserver = class {
    observe = () => undefined;
  };
  Object.assign(globalThis, { document, MutationObserver });
  return { document, tabTitle: openTabTitle() };
}

test("A page that put back the title it had read made the number a part of its title.", () => {
  const { document, tabTitle } = titleOver("Checkout");
  tabTitle.count(2);
  const read = document.title;
  document.title = "Thank you";
  tabTitle.count(3);
  document.title = read;
  assert.deepEqual([tabTitle.ofPage(), document.title], ["Checkout", "(3) Checkout"]);
});

test("The number of unread replies was recorded as a part of the title of the page.", () => {
  const { document, tabTitle } = titleOver("Checkout");
  tabTitle.count(2);
  assert.deepEqual([document.title, tabTitle.ofPage()], ["(2) Checkout", "Checkout"]);
  document.title = "Thank you";
  assert.deepEqual([tabTitle.ofPage(), document.title], ["Thank you", "(2) Thank you"]);
});
