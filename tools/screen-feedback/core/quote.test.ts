import assert from "node:assert/strict";
import test from "node:test";

import { limits } from "./limits.ts";
import { quoteOf } from "./quote.ts";

const rows = "QD-1042 Inge Northgate 0.8 kg QD-1045 Omar Northgate 0.8 kg";
const partOf = (text: string, words: string, from = 0) => {
  const start = text.indexOf(words, from);
  return { start, end: start + words.length };
};

test("two rows show the same text, and each quote tells which row it is", () => {
  const row = { start: rows.indexOf("QD-1045"), end: rows.length };
  assert.deepEqual(quoteOf(rows, partOf(rows, "Northgate", row.start), row), {
    type: "TextQuoteSelector",
    exact: "Northgate",
    prefix: "QD-1045 Omar ",
    suffix: " 0.8 kg",
  });
});

test("without a row, a quote takes words around it until it stands there once", () => {
  assert.equal(quoteOf(rows, partOf(rows, "Omar")).prefix, undefined);
  assert.equal(quoteOf(rows, partOf(rows, "Northgate")).prefix, "Inge ");
  assert.deepEqual(quoteOf("a a a", { start: 0, end: 1 }), {
    type: "TextQuoteSelector",
    exact: "a",
    suffix: " a a",
  });
});

test("a page that says the same everywhere is not quoted as a whole", () => {
  const same = "saved ".repeat(5000).trim();
  const { suffix = "" } = quoteOf(same, partOf(same, "saved", 6000));
  assert.equal(suffix.trim().split(" ").length, limits.wordsAroundQuote);
});

test("a text without spaces is not quoted as a whole around a few letters", () => {
  const same = "東京都".repeat(5000);
  const { prefix = "", suffix = "" } = quoteOf(same, { start: 6000, end: 6002 });
  const most = limits.wordsAroundQuote * limits.lettersOfWordAroundQuote;
  assert.deepEqual([prefix.length, suffix.length], [most, most]);
});

test("the words around a quote do not begin or end in half of an emoji", () => {
  const same = "😀".repeat(5000);
  const { prefix = "", suffix = "" } = quoteOf(`a${same}b`, { start: 6001, end: 6003 });
  const odd = quoteOf(`a${same}b`, { start: 0, end: 1 });
  assert.ok(prefix.isWellFormed() && suffix.isWellFormed() && odd.exact === "a");
  const { suffix: around = "" } = quoteOf(`${same}a ${same}a `, { start: 10_000, end: 10_001 });
  assert.ok(around.isWellFormed());
});
