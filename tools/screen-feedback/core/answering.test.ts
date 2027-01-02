import assert from "node:assert/strict";
import test from "node:test";

import {
  type Answers,
  commentsIn,
  firstGap,
  missingIn,
  onlyNew,
  progressIn,
  questionForComment,
  settingsOnPage,
  skipped,
  stepToGoOn,
  withComments,
  withRestSkipped,
  withSaid,
  withTuned,
} from "./answering.ts";
import { changedRequest } from "./fixtures/changed-request.ts";
import type { FeedbackRequest, Step } from "./generated/feedback-request.ts";

const choose = changedRequest("choose", {});
const approve = changedRequest("approve", {});
const guide = changedRequest("guide", {});
const stepOf = ({ steps }: FeedbackRequest, at: number): Step =>
  steps[at] ?? assert.fail(`There is no step ${at}.`);
const words = (comment: string): string => (comment === "silent" ? "" : "Too small");

test("nothing said in a step is missing, and one answer is enough to go on", () => {
  const last = stepOf(guide, 2);
  assert.deepEqual(missingIn(last, [], words), { is: "everything" });
  const one = withSaid([], "again", { text: "A reminder" });
  assert.equal(missingIn(last, one, words), undefined);
  assert.deepEqual(progressIn(last, one, words), { answered: 1, all: 2 });
  assert.deepEqual(withRestSkipped(last, one, words), [
    { question: "again", text: "A reminder" },
    { question: "where", isSkipped: true },
  ]);
});

test("A request of one step could not be sent once it was skipped.", () => {
  for (const request of [approve, choose, guide]) {
    for (const step of request.steps) {
      assert.equal(missingIn(step, skipped(step, []), words), undefined);
    }
  }
  const last = stepOf(guide, 2);
  const [first] = skipped(last, []);
  assert.deepEqual(missingIn(last, first ? [first] : [], words), { is: "everything" });
});

test("an option that needs words asks for them, and a comment brings them too", () => {
  const step = stepOf(approve, 0);
  const chosen = withSaid([], "sign-off", { answer: "request-changes" });
  const needed = { is: "text", question: "sign-off", option: "Request changes" };
  assert.deepEqual(missingIn(step, chosen, words), needed);
  const silent = withSaid(chosen, "sign-off", { comments: ["silent"] });
  assert.deepEqual(missingIn(step, silent, words), needed);
  const said = withSaid(chosen, "sign-off", { comments: ["spoken"] });
  assert.equal(missingIn(step, said, words), undefined);
});

test("An option without the words that it needs was sent from the check.", () => {
  const steps = [stepOf(guide, 0), stepOf(approve, 0)];
  const half = withSaid(skipped(stepOf(guide, 0), []), "sign-off", { answer: "request-changes" });
  assert.deepEqual(firstGap(steps, half, words), {
    step: 1,
    missing: { is: "text", question: "sign-off", option: "Request changes" },
  });
  const whole = withSaid(half, "sign-off", { comments: ["spoken"] });
  assert.equal(firstGap(steps, whole, words), undefined);
  assert.deepEqual(commentsIn(whole), ["spoken"]);
});

test("too few options are told with the least number", () => {
  const some = changedRequest("choose", {
    "steps[0].questions[0]": {
      id: "layout",
      question: "Which ones?",
      kind: "multi-select",
      minItems: 2,
      options: [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
      ],
    },
  });
  const missing = missingIn(stepOf(some, 0), [{ question: "layout", answer: ["a"] }], words);
  assert.deepEqual(missing, { is: "options", question: "layout", minItems: 2 });
});

test("An answer that did not count was dropped without a word when another one was given.", () => {
  const several = changedRequest("choose", {
    "steps[0].questions": [
      { id: "again", question: "Again?", kind: "text" },
      { id: "gap", question: "How wide?", kind: "number", min: 0, max: 10, step: 1 },
      { id: "where", question: "Where?", kind: "mark" },
      {
        id: "which",
        question: "Which one?",
        kind: "multi-select",
        maxItems: 1,
        options: [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
        ],
      },
    ],
  });
  const said = withSaid([], "again", { text: "A reminder" });
  const missingWith = (question: string, given: Parameters<typeof withSaid>[2]) =>
    missingIn(stepOf(several, 0), withSaid(said, question, given), words);
  assert.deepEqual(missingWith("gap", { answer: 40 }), { is: "answer", question: "gap" });
  assert.deepEqual(missingWith("where", { text: "There" }), { is: "answer", question: "where" });
  const tooMany = { is: "fewer-options", question: "which", maxItems: 1 };
  assert.deepEqual(missingWith("which", { answer: ["a", "b"] }), tooMany);
});

test("an answer that is emptied is gone, and a skipped one becomes an answer again", () => {
  const written = withSaid([], "again", { text: "A reminder" });
  assert.deepEqual(withSaid(written, "again", { text: " " }), []);
  const without = skipped(stepOf(choose, 0), withSaid([], "layout", { comments: ["spoken"] }));
  assert.deepEqual(without, [{ question: "layout", isSkipped: true, comments: ["spoken"] }]);
  assert.deepEqual(withSaid(without, "layout", { answer: "cards" }), [
    { question: "layout", answer: "cards", comments: ["spoken"] },
  ]);
});

test("the page shows what was chosen and tuned, and a skipped step puts it back", () => {
  const chosen = withSaid([], "layout", { answer: "cards" });
  const both = withTuned(chosen, "gap", [12, 24]);
  assert.deepEqual(settingsOnPage(choose, [], 0), { layout: "table", gap: 12 });
  assert.deepEqual(settingsOnPage(choose, both, 1), { layout: "cards", gap: 24 });
  const without = skipped(stepOf(choose, 1), both);
  assert.deepEqual(settingsOnPage(choose, without, 1), { layout: "cards", gap: 12 });
});

test("what a step sets shows from that step on", () => {
  const later = changedRequest("choose", { "steps[1].sets": { layout: "board" } });
  assert.equal(settingsOnPage(later, [], 0).layout, "table");
  assert.equal(settingsOnPage(later, [], 1).layout, "board");
});

test("a person goes on at the first step that is still open", () => {
  assert.equal(stepToGoOn(choose, [], words), 0);
  const first: Answers = [{ question: "layout", isSkipped: true }];
  assert.equal(stepToGoOn(choose, first, words), 1);
  assert.equal(stepToGoOn(choose, withTuned(first, "gap", [12, 12]), words), 2);
});

test("a comment alone keeps its step open until a later step is answered", () => {
  const marked: Answers = [{ question: "layout", comments: ["c1"] }];
  assert.equal(stepToGoOn(choose, marked, words), 0);
  assert.equal(stepToGoOn(choose, withSaid(marked, "layout", { answer: "cards" }), words), 1);
  assert.equal(stepToGoOn(choose, withTuned(marked, "gap", [12, 12]), words), 2);
  const shown: Answers = [{ question: "where", comments: ["c1"] }];
  const asked = { ...guide, steps: [stepOf(guide, 2)] } satisfies FeedbackRequest;
  assert.equal(stepToGoOn(asked, withSaid(shown, "again", { text: "A reminder" }), words), 1);
});

test("an answer that lacks its words keeps its step open", () => {
  const begun = withSaid([], "sign-off", { answer: "request-changes" });
  assert.equal(stepToGoOn(approve, begun, words), 0);
  assert.equal(stepToGoOn(approve, withSaid(begun, "sign-off", { text: "Larger" }), words), 1);
  assert.equal(stepToGoOn(approve, withSaid(begun, "sign-off", { comments: ["c1"] }), words), 1);
  assert.equal(
    stepToGoOn(approve, withSaid(begun, "sign-off", { comments: ["silent"] }), words),
    0,
  );
});

test("only what differs from the sent answers goes out again", () => {
  const sent: Answers = [
    { question: "layout", answer: "cards" },
    { tuned: [{ value: "gap", from: 12, to: 24 }] },
  ];
  assert.deepEqual(onlyNew(sent, sent), []);
  assert.deepEqual(onlyNew(sent, withTuned(sent, "gap", [12, 30])), [
    { tuned: [{ value: "gap", from: 12, to: 30 }] },
  ]);
  assert.deepEqual(onlyNew(sent, []), [
    { question: "layout", isSkipped: true },
    { value: "gap", isSkipped: true },
  ]);
});

test("a comment belongs to the only question, or to the one that wants a mark", () => {
  assert.equal(questionForComment(stepOf(choose, 0), false), "layout");
  assert.equal(questionForComment(stepOf(choose, 1), true), undefined);
  assert.equal(questionForComment(stepOf(guide, 2), true), "where");
  assert.equal(questionForComment(stepOf(guide, 2), false), undefined);
});

test("A mark that was asked for never counted beside another question.", () => {
  const options = [
    { id: "x", label: "X", needs: "mark" },
    { id: "y", label: "Y" },
  ];
  const which = { id: "a", kind: "single-select", question: "Which?", options };
  const why = { id: "b", kind: "text", question: "Why?" };
  const step = { id: "s", questions: [which, why] } as unknown as Step;
  const marks = ["c1", "c2"].map((id) => ({ id, isOnPage: true }));
  const chosen = withSaid([], "a", { answer: "x" });
  assert.equal(missingIn(step, withComments(step, chosen, marks.slice(0, 1)), words), undefined);
  const where = ["a", "b"].map((id) => ({ id, kind: "mark", question: "Where?" }));
  assert.deepEqual(withComments({ id: "s", questions: where } as unknown as Step, [], marks), [
    { question: "a", comments: ["c1"] },
    { question: "b", comments: ["c2"] },
  ]);
});
