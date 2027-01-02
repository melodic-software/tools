import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { chromium } from "playwright-core";

import { headedBrowserWindow } from "./window.ts";

test("nothing of a browser that is gone outlives the session", async (t) => {
  let isCleanedUp = false;
  const browser = Object.assign(new EventEmitter(), {
    contexts: () => [{ pages: () => [], newPage: () => Promise.reject(new Error("No page.")) }],
    async close() {
      await setImmediate();
      isCleanedUp = true;
    },
  });
  t.mock.method(chromium, "connect", async () => browser);
  const window = headedBrowserWindow({
    build: async () => ({ names: { ask: "", hear: "", world: "" }, world: "" }),
    openTab: () => assert.fail("No page was opened."),
    changed: () => undefined,
  });
  await assert.rejects(window.show("http://localhost", "the browser"), /No page/);
  browser.emit("disconnected");
  await window.close();
  assert.equal(isCleanedUp, true);
});

test("A page that could not take the tool once was lost until the browser was closed.", async (t) => {
  let tries = 0;
  const page = Object.assign(new EventEmitter(), {
    url: () => "about:blank",
    mainFrame: () => page,
    context: () => ({
      newCDPSession: async () => {
        tries += 1;
        throw new Error(`Try ${tries} failed.`);
      },
    }),
  });
  const browser = Object.assign(new EventEmitter(), {
    contexts: () => [{ pages: () => [page], newPage: async () => page }],
    close: async () => undefined,
  });
  t.mock.method(chromium, "connect", async () => browser);
  const counts: number[] = [];
  const window = headedBrowserWindow({
    build: async () => ({ names: { ask: "", hear: "", world: "" }, world: "" }),
    openTab: () => ({ tellHappened: () => undefined, isRecorded: () => false }) as never,
    changed: (tabs) => counts.push(tabs),
  });
  await assert.rejects(window.show("http://localhost", "the browser"), /Try 1/);
  await assert.rejects(window.show("http://localhost", "the browser"), /Try 2/);
  assert.equal(counts.at(-1), 0);
  await window.close();
});
