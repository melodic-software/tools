import assert from "node:assert/strict";
import test from "node:test";

import { open } from "../windows-chrome.ts";

test("Chrome with a temporary profile ended at once when a program of Windows started it.", {
  timeout: 90_000,
}, async () => {
  await using cleanUp = new AsyncDisposableStack();
  const browser = await open(cleanUp);
  const page = await browser.newPage();
  await page.goto("data:text/html,<title>open</title>");
  assert.equal(await page.title(), "open");
});
