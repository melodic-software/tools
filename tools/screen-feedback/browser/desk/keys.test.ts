import assert from "node:assert/strict";
import { test } from "node:test";

import { openKeys } from "./keys.ts";

function commentWithKeys() {
  let press: (event: object) => void = () => undefined;
  const root = {
    addEventListener(_: string, hear: typeof press): void {
      press = hear;
    },
  };
  let dismissed = 0;
  const drafts = { now: () => ({}), waitsFor: () => undefined, dismiss: () => void dismissed++ };
  openKeys({
    root,
    desk: { drafts },
    pointing: { giveUp: () => false },
    view: () => undefined,
  } as unknown as Parameters<typeof openKeys>[0]);
  return { press: (event: object) => press(event), timesDismissed: () => dismissed };
}

test("Escape that ends a half-typed Japanese word closed the comment", () => {
  const { press, timesDismissed } = commentWithKeys();
  press({ key: "Escape", isComposing: true });
  assert.equal(timesDismissed(), 0);
  press({ key: "Escape", isComposing: false });
  assert.equal(timesDismissed(), 1);
});

test("Escape that folded a row of the settings also closed the comment.", () => {
  const { press, timesDismissed } = commentWithKeys();
  press({ key: "Escape", defaultPrevented: true });
  assert.equal(timesDismissed(), 0);
});
