import assert from "node:assert/strict";
import { mock, test } from "node:test";

const frames: (() => void)[] = [];
Object.assign(globalThis, {
  innerWidth: 800,
  innerHeight: 600,
  document: {
    documentElement: {},
    elementFromPoint: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
  },
  MutationObserver: class {
    readonly observe = () => undefined;
    readonly disconnect = () => undefined;
  },
  IntersectionObserver: class {
    readonly observe = () => undefined;
    readonly disconnect = () => undefined;
  },
  addEventListener: () => undefined,
  requestAnimationFrame: (act: () => void) => frames.push(act),
});
const { openHiding } = await import("./hide.ts");
const { hide, show } = openHiding(new AbortController().signal);
const soon = (answer: unknown) =>
  Promise.race([answer, new Promise((done) => setImmediate(() => done("still waits")))]);

test("hiding in a tab without frames waited for ever", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const answer = hide(false);
  assert.equal(await soon(answer), "still waits");
  mock.timers.tick(2500);
  assert.equal(await soon(answer), false);
  mock.timers.reset();
});

test("a second hiding answered for the first one, which waited for ever", async () => {
  const [first, second] = [hide(false), hide(true)];
  assert.equal(await soon(first), false);
  assert.equal(await soon(second), "still waits");
  while (frames.length > 0) {
    frames.shift()?.();
  }
  assert.equal(await second, true);
  show();
});
