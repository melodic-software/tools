import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { goodTag, serveHosted, toolStands } from "./fixtures/hosted-site.ts";
import { newProfile } from "./fixtures/ordinary-browsers.ts";
import { personAt } from "./fixtures/person.ts";

const folder = process.env.LOOK_PICTURES ?? "pictures";
mkdirSync(folder, { recursive: true });

test("the key that opens the tool, and a delivery that fails", async () => {
  await using cleanUp = new AsyncDisposableStack();
  const { url, service } = await serveHosted(cleanUp, goodTag);
  const page = await (await newProfile("chromium", cleanUp)).newPage();
  await page.context().addCookies([{ name: "person", value: "signed-in", url }]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${url}/page`);
  const shoot = async (name: string) => {
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(folder, `${name}.png`) });
  };
  await page.waitForSelector("[data-screen-feedback]");
  await shoot("hosted-1-launcher");
  const person = await personAt(page);
  await person.press("Feedback");
  await toolStands(page);
  await shoot("hosted-2-open");
  const { x, y, width, height } = (await page.locator("#save").boundingBox()) ?? {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
  };
  await person.press("Point").catch(() => undefined);
  await person.mark(x + width / 2, y + height / 2);
  await person.write("Too small");
  service.faults.push(...Array.from({ length: 9 }, () => "lost-answer" as const));
  await page.keyboard.press("Control+Enter");
  await person.sees("Not delivered");
  await shoot("hosted-3-not-delivered");
  assert.ok(service.faults.length < 9, "a try was made");
});
