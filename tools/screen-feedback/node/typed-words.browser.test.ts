import assert from "node:assert/strict";
import { test } from "node:test";

import { newProfile, whyNot } from "./fixtures/ordinary-browsers.ts";
import { personAt } from "./fixtures/person.ts";
import { serveWithTool } from "./fixtures/served-site.ts";
import { middle, useTool } from "./fixtures/stage.ts";

const sharing = `<!doctype html><html lang="en"><head>
<script src="/screen-feedback/tool.js" data-shares-keyboard></script></head>
<body><h1>Bays</h1><button id="save">Save</button></body></html>`;

test("a page that took away what the tool says of its focus read what was typed", {
  skip: whyNot("chromium"),
  timeout: 60_000,
}, async () => {
  await using cleanUp = new AsyncDisposableStack();
  const { url } = await serveWithTool(cleanUp, { "/sharing": sharing });
  const page = await (await newProfile("chromium", cleanUp)).newPage();
  await page.goto(`${url}sharing`);
  const person = await personAt(page);
  await person.goToKey("Point");
  await page.evaluate(() => {
    const heard: string[] = [];
    Object.assign(globalThis, { heard });
    const host = document.querySelector("[data-screen-feedback]");
    const takeAway = (): void => host?.removeAttribute("data-focus");
    new MutationObserver(takeAway).observe(document, { subtree: true, attributes: true });
    takeAway();
    addEventListener("keydown", ({ key }) => heard.push(key), { capture: true });
  });
  const heardNow = (): Promise<string[]> =>
    page.evaluate(() => Reflect.get(globalThis, "heard").splice(0));
  await page.keyboard.press("q");
  assert.deepEqual(await heardNow(), ["q"], "the tool has no use for it");

  await useTool(page, person, "Point");
  const { x, y } = await middle(page, "#save");
  await person.mark(x, y);
  await person.write("");
  await heardNow();
  await page.keyboard.type("secret");
  assert.equal(await person.words("Comment"), "secret");
  assert.deepEqual(await heardNow(), []);
});
