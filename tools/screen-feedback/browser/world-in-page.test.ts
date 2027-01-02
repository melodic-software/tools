import assert from "node:assert/strict";
import { test } from "node:test";

import { answerOf, type ToldByWorld } from "./adapters/page-world.ts";

const name = "world";
const world = new EventTarget();
Object.assign(globalThis, {
  NAMES: { world: name },
  window: globalThis,
  addEventListener: (type: string, hear: (event: Event) => void) =>
    world.addEventListener(type, hear),
  dispatchEvent: (event: Event) => world.dispatchEvent(event),
});

test("A page with a Promise of its own was told at once that an action had been done.", async () => {
  await import("./world-in-page.ts");
  const told: ToldByWorld[] = [];
  world.addEventListener(answerOf(name), (event) =>
    told.push(JSON.parse((event as CustomEvent<string>).detail)),
  );
  const { Promise: own } = globalThis;
  const detail = JSON.stringify({ id: "1", call: "act", given: ["bays", "north", "open"] });
  Object.assign(globalThis, { Promise: class {} });
  world.dispatchEvent(new CustomEvent(name, { detail }));
  Object.assign(globalThis, { Promise: own });
  assert.deepEqual(told, []);
  await new Promise(setImmediate);
  assert.deepEqual(told, [{ id: "1" }]);
});
