import assert from "node:assert/strict";
import { test } from "node:test";

import { fakeElements } from "../../surface/fixtures/fake-elements.ts";
import { nameField } from "./name-field.ts";

test("The Escape that ends a composition in Japanese closed the field and lost the name.", () => {
  fakeElements();
  const { node, ask } = nameField();
  ask("Evening", node, () => undefined);
  const press = (isComposing: boolean): Event => {
    const event = new Event("keydown", { cancelable: true });
    node.dispatchEvent(Object.assign(event, { key: "Escape", isComposing }));
    return event;
  };
  assert.equal(press(true).defaultPrevented, false);
  assert.equal(node.hidden, false);
  press(false);
  assert.equal(node.hidden, true);
});
