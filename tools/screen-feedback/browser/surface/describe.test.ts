import assert from "node:assert/strict";
import { test } from "node:test";

import { Element, fakePage } from "./fixtures/fake-page.ts";
import type { PageText } from "./page-text.ts";

fakePage();
const { isCalled, partOfRow } = await import("./describe.ts");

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

test("a name that holds the words for a row is still the name of its element", () => {
  const [row, button] = [new Element("li"), new Element("button")];
  button.parentElement = row;
  button.getAttribute = (() => 'Search in "Bays"') as unknown as Element["getAttribute"];
  const partOf = (one: unknown) => (one === row ? { start: 0, end: 5 } : undefined);
  const text = { page: "South", partOf } as unknown as PageText;
  const element = button as unknown as globalThis.Element;
  assert.equal(isCalled('button "Search in "Bays""', element, text), true);
  assert.equal(isCalled('button "Search in "Bays"" in "South"', element, text), true);
  assert.equal(isCalled('button "Search in "Bays"" in "North"', element, text), false);
});

test("a long name does not end in half of an emoji", () => {
  const button = new Element("button");
  button.getAttribute = (() => `a${"😀".repeat(60)}`) as unknown as Element["getAttribute"];
  const text = { page: "", partOf: () => undefined } as unknown as PageText;
  const name = `button "a${"😀".repeat(39)}"`;
  assert.equal(isCalled(name, button as unknown as globalThis.Element, text), true);
});
