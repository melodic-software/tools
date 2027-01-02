import assert from "node:assert/strict";
import test from "node:test";

import {
  filesOf,
  newAttachment,
  snapshotsOf,
  withAttachment,
  withFilesOf,
  withMissing,
  withoutFiles,
} from "./files.ts";
import { comment, id, reply, snapshot, target } from "./fixtures/conversation.ts";

test("removing one file leaves the other pictures of a snapshot", () => {
  const state = { ...snapshot(40), "sf:unmarked": id(70), "sf:marked": id(71) };
  const file = newAttachment(id(72), { name: "list.csv", type: "text/csv" });
  const pictured = withAttachment(
    comment(1, "Wider", { target: [{ ...target(31), state }] }),
    file,
  );
  for (const [gone, left] of [
    [id(72), [id(70), id(71)]],
    [id(70), [id(72), id(71)]],
    [id(71), [id(72), id(70)]],
  ] as const) {
    assert.deepEqual(filesOf(withoutFiles(pictured, { has: (one) => one === gone })), left, gone);
  }
});

test("a file that arrives is no longer missing, and the others still are", () => {
  const file = newAttachment(id(72), { name: "list.csv", type: "text/csv" });
  for (const [missing, still] of [
    [["list.csv", "notes.txt"], ["notes.txt"]],
    [["list.csv"], undefined],
    [
      ["list.csv", "notes.txt", "list.csv"],
      ["notes.txt", "list.csv"],
    ],
  ] as const) {
    const waiting = comment(1, "Wider", { "sf:missingFiles": [missing[0], ...missing.slice(1)] });
    const arrived = withAttachment(waiting, file);
    assert.deepEqual(arrived["sf:missingFiles"], still);
    assert.equal("sf:missingFiles" in arrived, still !== undefined);
  }
});

test("a snapshot says why it has no screenshot only when none is left", () => {
  const state = { ...snapshot(40), "sf:unmarked": id(70), "sf:marked": id(71) };
  const pictured = comment(1, "Wider", { target: [{ ...target(31), state }] });
  const whyWithout = (...gone: readonly string[]): string | undefined =>
    snapshotsOf(withoutFiles(pictured, new Set(gone), "late-capturing"))[0]?.["sf:noScreenshot"];
  assert.deepEqual(
    [whyWithout(id(70)), whyWithout(id(71)), whyWithout(id(70), id(71))],
    [undefined, undefined, "late-capturing"],
  );
});

test("A reply that became a comment lost its files.", () => {
  const file = newAttachment(id(72), { name: "list.csv", type: "text/csv" });
  const lost = withAttachment(reply(2, 1, { "sf:missingFiles": ["notes.txt"] }), file);
  const before = comment(3, "Which one?", { "sf:missingFiles": ["plan.pdf", "list.csv"] });
  const kept = withFilesOf(before, lost);
  assert.deepEqual([filesOf(kept), kept["sf:missingFiles"]], [[id(72)], ["plan.pdf", "notes.txt"]]);
});

test("the names of files that are gone stay, after those that were missing before", () => {
  const file = newAttachment(id(72), { name: "list.csv", type: "text/csv" });
  const item = withAttachment(comment(1, "Wider", { "sf:missingFiles": ["notes.txt"] }), file);
  const without = withMissing(item, new Set([id(72)]));
  assert.deepEqual([filesOf(without), without["sf:missingFiles"]], [[], ["notes.txt", "list.csv"]]);
  assert.deepEqual(withMissing(item, new Set()), item);
});
