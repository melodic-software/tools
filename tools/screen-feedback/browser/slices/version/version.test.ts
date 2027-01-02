import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import type { Contribution, Desk, View } from "../../slice.ts";
import { fakeElements } from "../../surface/fixtures/fake-elements.ts";
import { version } from "./version.ts";

test("The page was loaded by itself while an answer to a request was not yet kept.", async () => {
  fakeElements();
  let loads = 0;
  let isAtRisk = true;
  let meanwhile = (): void => undefined;
  const reload = (): void => {
    loads += 1;
  };
  Object.assign(globalThis, { location: { reload } });
  const areKept = async (): Promise<boolean> => {
    await setImmediate();
    meanwhile();
    return true;
  };
  const desk = {
    screen: { wear: () => undefined },
    drafts: { now: () => undefined, areKept },
    areWordsAtRisk: () => isAtRisk,
  } as unknown as Desk;
  const view = {
    isOutdated: true,
    connection: "connected",
    settings: { now: { reload: "auto" } },
  } as unknown as View;
  const { show } = version(desk) as Contribution;
  const loadsAfterShowing = async (): Promise<number> => {
    show(view);
    await setImmediate();
    await setImmediate();
    return loads;
  };
  assert.equal(await loadsAfterShowing(), 0);
  isAtRisk = false;
  meanwhile = () => {
    isAtRisk = true;
  };
  assert.equal(await loadsAfterShowing(), 0, "the answer began while the drafts were kept");
  isAtRisk = false;
  meanwhile = () => undefined;
  assert.equal(await loadsAfterShowing(), 1);
});
