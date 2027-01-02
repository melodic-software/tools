import assert from "node:assert/strict";
import test from "node:test";

import { type Caption, planReview } from "./plan-review.ts";

const plan = (captions: readonly Caption[]) =>
  planReview({
    before: ["dark-lamp.png", "door.png", "light-lamp.png", "panel/gate.png", "roof.png"],
    after: ["dark-lamp.png", "door.png", "light-lamp.png", "panel/gate.png", "window.png"],
    captions,
    isSame: (name) => ["dark-lamp.png", "panel/gate.png"].includes(name),
    addressOf: (side, name) => `${side}/${name}`,
  });

test("only what changed is shown, and one picture in several colors is one change", () => {
  assert.deepEqual(
    plan([]).map(({ picture, pairs }) => [picture, pairs.map(({ scheme }) => scheme)]),
    [
      ["door", [undefined]],
      ["lamp", ["light", "dark"]],
      ["roof", [undefined]],
      ["window", [undefined]],
    ],
  );
});

test("a picture that is new or gone has one side", () => {
  const sides = plan([])
    .filter(({ picture }) => ["roof", "window"].includes(picture))
    .flatMap(({ pairs }) => pairs.map(({ before, after }) => [before, after]));
  assert.deepEqual(sides, [
    ["before/roof.png", undefined],
    [undefined, "after/window.png"],
  ]);
});

test("pictures with words come first, in their order, also when they are the same", () => {
  const area = { x: 1, y: 2, width: 3, height: 4 };
  const changes = plan([
    { picture: "window", title: "New window" },
    { picture: "panel/gate", words: "Nothing moved.", area },
  ]);
  assert.deepEqual(
    changes.map(({ title, words }) => [title, words]),
    [
      ["New window", ""],
      ["panel/gate", "Nothing moved."],
      ["door", ""],
      ["lamp", ""],
      ["roof", ""],
    ],
  );
  assert.deepEqual(changes[1]?.area, area);
});

test("words for a picture that is not there are refused", () => {
  assert.throws(() => plan([{ picture: "dor" }]), { message: /picture dor\./, exitCode: 2 });
});

test("the second caption of a picture gave a second step with the same address", () => {
  const captions = [{ picture: "door" }, { picture: "window" }, { picture: "door" }];
  assert.throws(() => plan(captions), { message: /picture door has 2 captions/, exitCode: 2 });
});

test("the second of two pictures in the same colors could never be seen", () => {
  const planOf = (...after: readonly string[]) =>
    planReview({
      before: ["door.png"],
      after,
      captions: [],
      isSame: () => false,
      addressOf: (side, name) => `${side}/${name}`,
    });
  const planned = () => planOf("dark-lamp.png", "dark-lamp.jpg");
  assert.throws(planned, { message: /dark-lamp\.jpg and dark-lamp\.png.*lamp/, exitCode: 2 });
  assert.throws(() => planOf("door.jpg"), { message: /door\.jpg and door\.png/, exitCode: 2 });
});
