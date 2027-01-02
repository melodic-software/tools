import assert from "node:assert/strict";
import { test } from "node:test";

import { newResponse } from "./annotation.ts";
import { acknowledged, at, comment, id, requested, sent } from "./fixtures/conversation.ts";
import { apartByAgent } from "./for-agents.ts";
import { emptyState, merge } from "./log.ts";

test("A comment of its own went with the answer to an agent without a name, and no other agent heard it.", () => {
  const page = "https://example.org/";
  const state = merge(emptyState, [
    requested(1, "cards-1", page),
    requested(2, "bays-1", page, "Planner"),
  ]);
  const about = comment(3, "Too small");
  const alone = comment(4, "Slow");
  const toNobody = newResponse(id(1), {
    isFinished: true,
    answers: [{ question: "layout", answer: "cards", comments: [about.id] }],
  });
  const toPlanner = newResponse(id(2), { isFinished: true, answers: [] });
  assert.deepEqual(apartByAgent(state, [toNobody, about, alone, toPlanner]), [
    [toNobody, about],
    [alone],
    [toPlanner],
  ]);
});

test("A comment that an agent had read went to another agent when it was changed within an answer.", () => {
  const state = merge(emptyState, [
    requested(1, "bays-1", "https://example.org/", "Planner"),
    sent(2, comment(3, "Too small")),
    acknowledged(2, "Painter"),
  ]);
  const changed = comment(3, "Much too small", { modified: at(3) });
  const toPlanner = newResponse(id(1), {
    isFinished: true,
    answers: [{ question: "layout", comments: [changed.id] }],
  });
  assert.deepEqual(apartByAgent(state, [toPlanner, changed]), [[toPlanner], [changed]]);
});
