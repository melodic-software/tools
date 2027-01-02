import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import test from "node:test";

import { openExample } from "#open-example.ts";

const out = process.env["GAP_ROWS"] ?? "";

for (const colorScheme of ["dark", "light"] as const) {
  test(`a tooltip after a drag, ${colorScheme}`, { timeout: 120_000 }, async (t) => {
    const page = await openExample(t);
    await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
    await page.evaluate(async () => {
      const parts: typeof import("../index.ts") = await import(`${location.origin}/index.ts`);
      document.body.replaceChildren();
      const screen = parts.openScreen({ name: "controls" });
      const head = parts.make(
        "div",
        { class: "takes-hands", title: "Drag to move" },
        parts.make("span", { title: "Nobody has read it" }, "Window of a tool"),
      );
      head.style.cssText =
        "position: absolute; left: 40px; top: 30px; width: 200px; height: 40px; border: 1px solid currentColor; border-radius: 8px; padding: 8px 12px; box-sizing: border-box";
      head.addEventListener("pointerdown", ({ pointerId }) => head.setPointerCapture(pointerId));
      head.addEventListener("pointermove", ({ buttons, x, y }) => {
        if (buttons !== 0) {
          Object.assign(head.style, { left: `${x - 40}px`, top: `${y - 20}px` });
        }
      });
      const mouse = document.createElement("div");
      mouse.style.cssText =
        "position: fixed; width: 12px; height: 12px; margin: -6px; border-radius: 50%; background: #e5484d; pointer-events: none; z-index: 2147483647";
      addEventListener(
        "pointermove",
        ({ x, y }) => {
          Object.assign(mouse.style, { left: `${x}px`, top: `${y}px` });
        },
        true,
      );
      screen.add(head, mouse);
      await screen.ready;
    });
    await page.mouse.move(80, 50);
    await page.mouse.down();
    await page.mouse.move(200, 90, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(3000);
    mkdirSync(out, { recursive: true });
    await page.screenshot({
      path: `${out}/after-a-drag-${colorScheme}.png`,
      clip: { x: 0, y: 0, width: 480, height: 200 },
    });
    assert.equal(await page.locator(".tip").isVisible(), false);
  });
}
