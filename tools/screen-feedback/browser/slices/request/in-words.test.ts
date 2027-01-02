import assert from "node:assert/strict";
import { test } from "node:test";

import { withSaid, withTuned } from "#core/answering.ts";
import { changedRequest } from "#core/fixtures/changed-request.ts";

import { whatGoesOut } from "./in-words.ts";

const choose = changedRequest("choose", {});
const alone = { comments: 0, questions: 0 };

test("Several values that were set counted as one answer.", () => {
  const two = withTuned(withTuned([], "gap", [12, 24]), "size", [10, 12]);
  assert.equal(whatGoesOut(choose, two, alone), "2 answers");
  const three = withSaid(two, "layout", { answer: "cards" });
  assert.equal(whatGoesOut(choose, three, alone), "3 answers");
  assert.equal(whatGoesOut(choose, withTuned([], "gap", [12, 24]), alone), "1 answer");
});
