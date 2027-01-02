import assert from "node:assert/strict";
import { test } from "node:test";

import { sizeInWords } from "./size-in-words.ts";

test("a size is said in the largest unit that it fills", () => {
  const all = [0, 1, 999, 1000, 48_044, 2_350_000, 3_000_000_000];
  assert.deepEqual(all.map(sizeInWords), [
    "0 bytes",
    "1 byte",
    "999 bytes",
    "1 kB",
    "48 kB",
    "2.4 MB",
    "3 GB",
  ]);
});

test("a size just below the next unit is said in that unit", () => {
  const all = [999_499, 999_999, 999_949_999, 999_960_000];
  assert.deepEqual(all.map(sizeInWords), ["999 kB", "1 MB", "999.9 MB", "1 GB"]);
});
