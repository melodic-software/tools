import assert from "node:assert/strict";
import { test } from "node:test";

import { limits } from "../core/limits.ts";
import { type AskedOfWorld, answerOf, pageWorld, type ToldByWorld } from "./adapters/page-world.ts";

const name = "world";
const asked = "asked";
const world = new EventTarget();
const reported: unknown[] = [];
Object.assign(globalThis, {
  NAMES: { world: name },
  window: globalThis,
  addEventListener: (type: string, hear: (event: Event) => void) =>
    world.addEventListener(type, hear),
  dispatchEvent: (event: Event) => world.dispatchEvent(event),
  reportError: (error: unknown) => void reported.push(error),
});
const tell = (told: unknown): boolean =>
  world.dispatchEvent(new CustomEvent(answerOf(asked), { detail: JSON.stringify(told) }));

test("What a script of the page answered in the name of the adapter was taken unchecked.", () => {
  const page = pageWorld(asked);
  let said: unknown;
  world.addEventListener(asked, (event) => {
    const { id }: AskedOfWorld = JSON.parse((event as CustomEvent<string>).detail);
    tell({ id, value: said });
  });
  const answers = (value: unknown, ask: () => unknown): unknown => {
    said = value;
    return ask();
  };
  const bay = { name: "Bay", anchor: undefined };
  const right = { description: "Bay 4", data: '{"bay":4}' };
  const tooLong = { ...right, data: "1".repeat(limits.lettersOfState + 1) };
  assert.deepEqual(answers(right, page.readState), right);
  assert.equal(answers(tooLong, page.readState), undefined);
  assert.equal(
    answers({ name: "Bay" }, () => page.objects.getByName(bay)),
    undefined,
  );
  const drawn = { name: "Bay", box: { x: 1, y: 2, width: 3, height: 4 }, anchor: '{"at":1}' };
  assert.deepEqual(
    answers(drawn, () => page.objects.getByName(bay)),
    drawn,
  );
  assert.deepEqual(answers([{ id: 1 }], page.lists), []);
  assert.equal(answers({ values: { gap: {} } }, page.values), undefined);
  assert.equal(reported.length, 4);
});

test("A script of the page could call any method of the object that opens the tool.", () => {
  const called: string[] = [];
  pageWorld(asked).connect({
    open: () => void called.push("open"),
    close: () => void called.push("close"),
    keepClear: () => void called.push("keepClear"),
    startComment: () => void called.push("startComment"),
    valueOf: () => void called.push("valueOf"),
  } as Parameters<ReturnType<typeof pageWorld>["connect"]>[0]);
  tell({ feedback: "valueOf" });
  tell({ feedback: "open", given: [] });
  tell({ feedback: "keepClear", given: [] });
  tell({ feedback: "startComment", given: ["Bay"] });
  assert.deepEqual(called, ["open", "keepClear", "startComment"]);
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
