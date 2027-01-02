import assert from "node:assert/strict";
import { test } from "node:test";

import type { Desk } from "../slice.ts";
import { undoByKey } from "./undo-by-key.ts";

class Field {
  readonly isWritten: boolean;
  constructor(isWritten: boolean) {
    this.isWritten = isWritten;
  }
  matches(): boolean {
    return this.isWritten;
  }
}

class Press {
  readonly key = "z";
  readonly ctrlKey = true;
  readonly target: Field;
  constructor(target: Field) {
    this.target = target;
  }
  preventDefault(): void {
    assert.ok(this.ctrlKey);
  }
}

test("Ctrl+Z in the field of the search took back the last mark.", () => {
  Object.assign(globalThis, { Element: Field, KeyboardEvent: Press });
  let press: (event: object) => void = () => undefined;
  const root = {
    addEventListener(_: string, hear: typeof press): void {
      press = hear;
    },
  };
  let undone = 0;
  const drafts = {
    canUndo: () => true,
    canRedo: () => true,
    lastDeletion: () => undefined,
    undo: async () => void undone++,
  };
  undoByKey(root as unknown as ShadowRoot, drafts as unknown as Desk["drafts"]);
  const undoIn = (target: Field): void => press(new Press(target));
  undoIn(new Field(true));
  assert.equal(undone, 0);
  undoIn(new Field(false));
  assert.equal(undone, 1);
});
