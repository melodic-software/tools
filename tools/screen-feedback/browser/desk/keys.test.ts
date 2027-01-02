import assert from "node:assert/strict";
import { test } from "node:test";

import { openKeys } from "./keys.ts";

test("Escape that ends a half-typed Japanese word closed the comment", () => {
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
  press({ key: "Escape", isComposing: true });
  assert.equal(dismissed, 0);
  press({ key: "Escape", isComposing: false });
  assert.equal(dismissed, 1);
});
