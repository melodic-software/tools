import assert from "node:assert/strict";
import { test } from "node:test";

import { at, id, page, savePath } from "./fixtures/conversation.ts";
import { openWithOneTab, windowIn } from "./fixtures/window.ts";
import { memoryStorage } from "./memory-storage.ts";
import { toolSource } from "./own-targets.ts";
import { type Breadcrumb, type Happened, recordedBreadcrumb } from "./recent.ts";

const pressed = (minute: number): Happened => ({
  name: "breadcrumbs",
  event: { at: at(minute), action: "key", key: "Enter" },
});
const timesIn = (shown: ReturnType<typeof windowIn>): string[] =>
  shown().recent.breadcrumbs.map((one) => one.at);

test("what the person did stays after a reload, in this tab only", async () => {
  const { openTab, person } = await openWithOneTab(memoryStorage());
  const closing = new AbortController();
  const closed = windowIn(person, closing.signal);
  const other = windowIn(openTab());
  person.tellHappened(pressed(1));
  closing.abort();
  person.tellHappened(pressed(2));
  assert.deepEqual(timesIn(closed), [at(1)], "a window that was closed hears nothing more");
  assert.deepEqual(timesIn(windowIn(person)), [at(1), at(2)]);
  assert.deepEqual(timesIn(other), []);
});

test("only the last things that a person did are kept, in the order of their time", async () => {
  const { person } = await openWithOneTab(memoryStorage());
  const shown = windowIn(person);
  const minutes = Array.from({ length: 51 }, (_, minute) => minute);
  for (const minute of [...minutes.filter((one) => one !== 30), 30]) {
    person.tellHappened(pressed(minute));
  }
  const last = minutes.slice(1).map((minute) => at(minute));
  assert.deepEqual(timesIn(shown), last);
  assert.deepEqual(timesIn(windowIn(person)), last);
});

test("The page of a callout was recorded with its secrets and with typed words.", () => {
  const on = {
    type: "SpecificResource",
    source: id(1),
    scope: "http://anna:pw@localhost/find/Anna%20Berg/Ulm?token=abc",
  } as const;
  const clicked: Breadcrumb = { at: at(1), action: "click", on };
  assert.deepEqual(recordedBreadcrumb(clicked, ["Anna Berg/Ulm"]), {
    ...clicked,
    on: { ...on, scope: "http://localhost/find/hidden" },
  });
  const onTool: Breadcrumb = { ...clicked, on: { ...on, source: toolSource, scope: page } };
  assert.deepEqual(recordedBreadcrumb(onTool, []), onTool);
  const source = "http://localhost/frame?token=abc";
  const frame = { type: "SpecificResource", source, selector: savePath } as const;
  const inFrame: Breadcrumb = { ...clicked, on: { ...on, scope: [frame] } };
  assert.doesNotMatch(JSON.stringify(recordedBreadcrumb(inFrame, [])), /abc/);
});

test("nothing is kept of what the person does not want recorded", async () => {
  const { person, settings } = await openWithOneTab(memoryStorage());
  const shown = windowIn(person);
  settings.set("user", "breadcrumbs", false);
  person.tellHappened(pressed(1));
  assert.deepEqual([timesIn(shown), timesIn(windowIn(person))], [[], []]);
  settings.set("user", "breadcrumbs", true);
  person.tellHappened(pressed(2));
  assert.deepEqual(timesIn(shown), [at(2)]);
});
