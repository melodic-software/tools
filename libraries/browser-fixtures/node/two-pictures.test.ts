import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { onScreen } from "./fixture-browser.ts";

const out = process.env.GAP_ROWS ?? "gap-rows";
mkdirSync(out, { recursive: true });
const { openPage: openPanel } = await onScreen(
  join(process.cwd(), "libraries/tuning-panel/browser"),
);
const { openPage: openParts } = await onScreen(
  join(process.cwd(), "libraries/design-system/browser"),
);

for (const look of ["dark", "light"] as const) {
  test(`a focused search field, ${look}`, { timeout: 120_000 }, async (t) => {
    const page = await openPanel(t, {
      width: 1366,
      height: 768,
      scale: 4,
      page: `fixtures/two-lists.html?count=3&set=${look}`,
    });
    const field = page.locator(".value-panel .finder input").first();
    await field.focus();
    await page.waitForTimeout(600);
    const box = await field.evaluate((one) => {
      const { x, y, width, height } = (one.closest(".takes-ring") ?? one).getBoundingClientRect();
      return { x, y, width, height };
    });
    const clip = { x: box.x - 12, y: box.y - 12, width: box.width + 24, height: box.height + 24 };
    await page.screenshot({ path: `${out}/search-${look}.png`, clip });
    assert.ok(box.width > 20);
  });
  test(`a click on the page itself, ${look}`, { timeout: 120_000 }, async (t) => {
    const page = await openParts(t, {
      width: 1000,
      height: 900,
      scale: 2,
      page: "fixtures/controls.html?set=dark",
    });
    await page.emulateMedia({ colorScheme: look, reducedMotion: "no-preference" });
    await page.evaluate(async () => {
      const parts = await import(`${location.origin}/index.ts`);
      document.body.replaceChildren();
      const own = document.createElement("button");
      own.title = "A title that the page gave its own button";
      own.textContent = "Button of the page";
      own.style.cssText = "position: absolute; left: 40px; top: 30px; width: 200px; height: 40px";
      const screen = parts.openScreen({ name: "controls" });
      const tool = parts.make("button", { title: "Help of the tool" }, "Button of the tool");
      tool.style.cssText = "position: absolute; left: 280px; top: 30px; width: 160px; height: 40px";
      screen.add(tool);
      const mouse = document.createElement("div");
      mouse.style.cssText =
        "position: fixed; width: 12px; height: 12px; margin: -6px; border-radius: 50%; background: #e5484d; pointer-events: none; z-index: 2147483647";
      addEventListener(
        "pointermove",
        ({ x, y }) => Object.assign(mouse.style, { left: `${x}px`, top: `${y}px` }),
        true,
      );
      document.documentElement.append(own, mouse);
      await screen.ready;
    });
    await page.mouse.move(100, 50);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForTimeout(3000);
    await page.screenshot({
      path: `${out}/click-on-page-${look}.png`,
      clip: { x: 0, y: 0, width: 480, height: 160 },
    });
    assert.equal(await page.locator(".tip").isVisible(), false);
  });
}
