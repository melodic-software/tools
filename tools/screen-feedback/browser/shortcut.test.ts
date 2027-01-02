import assert from "node:assert/strict";
import { test } from "node:test";

import { isShortcut } from "./shortcut.ts";

const press = { altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code: "KeyF" };
const isTaken = (more: Partial<KeyboardEvent>): boolean =>
  isShortcut({ ...press, ...more } as KeyboardEvent, { shortcut: "Alt+Shift+F" });

test("a letter typed with AltGr and Shift turned the tool on", () => {
  assert.equal(isTaken({}), true);
  assert.equal(isTaken({ ctrlKey: true }), false);
  assert.equal(isTaken({ metaKey: true }), false);
});
