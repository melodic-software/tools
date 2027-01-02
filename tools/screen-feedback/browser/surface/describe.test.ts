import assert from "node:assert/strict";
import { test } from "node:test";

import { Element, fakePage } from "./fixtures/fake-page.ts";
import type { PageText } from "./page-text.ts";

fakePage();
const { partOfRow } = await import("./describe.ts");

function beginningOfRow(page: string): string {
  const [row, button] = [new Element("li"), new Element("button")];
  button.parentElement = row;
  const partOf = (one: unknown) => (one === row ? { start: 0, end: page.length } : undefined);
  const text = { page, partOf } as unknown as PageText;
  const part = partOfRow(button as unknown as globalThis.Element, text);
  return page.slice(part?.start, part?.end);
}

test("a long text without spaces is not quoted by a single letter", () => {
  assert.equal(beginningOfRow("東京".repeat(150)), "東京".repeat(40));
  assert.equal(beginningOfRow(`A ${"東京".repeat(150)}`), `A ${"東京".repeat(39)}`);
});

test("the beginning of a long text does not end in half of an emoji", () => {
  assert.equal(beginningOfRow(`a${"😀".repeat(150)}`), `a${"😀".repeat(39)}`);
});

test("the beginning of a long text with spaces ends between two words", () => {
  assert.equal(beginningOfRow("sunny ".repeat(60)), "sunny ".repeat(13).trimEnd());
});
