import assert from "node:assert/strict";
import { test } from "node:test";

import { sessionOverSocket } from "./over-socket.ts";

const tries: EventTarget[] = [];
const addresses: string[] = [];
class ClosedSocket extends EventTarget {
  onclose: (() => void) | null = null;
  constructor(address: URL) {
    super();
    addresses.push(decodeURIComponent(address.href));
    tries.push(this);
    setTimeout(() => this.onclose?.());
  }
  close(): void {
    this.onclose = null;
  }
}

test("without a connection the tries become rarer, and a look at the page tries at once", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const sessionStorage = {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
  };
  Object.assign(globalThis, {
    window: globalThis,
    top: globalThis,
    document,
    sessionStorage,
    location: { href: "http://localhost/?token=quince#access_token=medlar" },
    addEventListener: () => undefined,
    WebSocket: ClosedSocket,
  });
  const over = new AbortController();
  const session = sessionOverSocket("http://localhost/session", { connected: () => undefined });
  session.open(() => undefined, over.signal);
  const pass = (seconds: number): void => {
    for (let second = 0; second < seconds; second += 1) {
      t.mock.timers.tick(1000);
    }
  };
  pass(5);
  assert.ok(tries.length >= 3, `${tries.length} tries in the first five seconds`);
  pass(55);
  assert.ok(tries.length <= 10, `${tries.length} tries in a minute`);
  const before = tries.length;
  document.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(0);
  assert.equal(tries.length, before + 1);
  assert.match(addresses[0] ?? "", /page=http:\/\/localhost\/\?token=hidden#access_token=hidden/);
  assert.doesNotMatch(addresses.join(), /quince|medlar/);
  over.abort();
  pass(60);
  assert.equal(tries.length, before + 1);
});

test("the tool opens where the browser blocks the storage of the page", () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const hadTab = Reflect.deleteProperty(globalThis, "screen-feedback tab");
  assert.ok(hadTab);
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    get() {
      throw new DOMException("The page may store nothing.", "SecurityError");
    },
  });
  const open = () => sessionOverSocket("http://localhost/session", { connected: () => undefined });
  try {
    assert.doesNotThrow(open);
    const known: unknown = Reflect.get(globalThis, "screen-feedback tab");
    assert.equal(typeof known, "string");
    open();
    assert.equal(Reflect.get(globalThis, "screen-feedback tab"), known);
  } finally {
    Reflect.deleteProperty(globalThis, "sessionStorage");
    if (before) {
      Object.defineProperty(globalThis, "sessionStorage", before);
    }
  }
});
