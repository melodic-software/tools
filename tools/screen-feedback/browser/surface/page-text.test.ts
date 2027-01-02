import assert from "node:assert/strict";
import { test } from "node:test";

class Text {
  readonly data = "Dear Ada, this is private";
  readonly parentElement = null;
}
const words = new Text();
const bodyWith = (attribute: string) => ({
  matches: () => false,
  parentElement: null,
  assignedSlot: null,
  getRootNode: () => ({}),
  closest: (selectors: string) => (selectors.includes(attribute) ? {} : null),
});
function readerOnce() {
  const nodes = [words];
  return {
    currentNode: undefined as Text | undefined,
    nextNode() {
      this.currentNode = nodes.shift();
      return this.currentNode !== undefined;
    },
  };
}
const page = { body: bodyWith("[contenteditable]"), createTreeWalker: readerOnce };
Object.assign(globalThis, {
  Text,
  Element: class {},
  HTMLBRElement: class {},
  NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4 },
  document: page,
});
const { alsoTyped, readPage } = await import("./page-text.ts");

test("The words written in a page whose body is the editor were read for the breadcrumbs.", () => {
  assert.equal(readPage({ leavesOut: alsoTyped }).page, "");
  assert.equal(readPage().page, words.data);
});

test("The words written in a page in design mode were read for the breadcrumbs.", () => {
  Object.assign(page, { body: bodyWith("nothing"), designMode: "on" });
  assert.equal(readPage({ leavesOut: alsoTyped }).page, "");
  assert.equal(readPage().page, words.data);
});
