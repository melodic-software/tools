import { join } from "node:path";
import { test } from "node:test";

import { request } from "./fixtures/asked.ts";
import { kinds, newProfile } from "./fixtures/ordinary-browsers.ts";
import { personAt } from "./fixtures/person.ts";
import { serveWithTool } from "./fixtures/served-site.ts";
import { comment } from "./fixtures/stage.ts";

const folder = process.env.PICTURES ?? "/tmp";
const atSave = { "steps[0].target.selector": "#save" };
for (const kind of kinds) {
  const open = async (
    cleanUp: AsyncDisposableStack,
    width: number,
    height: number,
    deviceScaleFactor = 2,
  ) => {
    const { url, ask } = await serveWithTool(cleanUp);
    const page = await (
      await newProfile(kind, cleanUp, { viewport: { width, height }, deviceScaleFactor })
    ).newPage();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(url + "page");
    const person = await personAt(page);
    await person.sees("Offline");
    const place = async (value: object) => {
      await ask({ word: "set", scope: "user", name: "windows.panel", value } as never);
      await page.waitForTimeout(400);
    };
    const shoot = async (name: string) => {
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(folder, kind + "-" + name + ".png") });
    };
    return { page, person, ask, place, shoot };
  };
  test(kind + " narrow", { timeout: 90_000 }, async () => {
    await using cleanUp = new AsyncDisposableStack();
    const { person, ask, place, shoot } = await open(cleanUp, 390, 844, 1);
    for (const position of ["floating", "left"]) {
      await place({ position, isCollapsed: true, x: 700, y: 120 });
      await shoot("narrow-collapsed-" + position);
    }
    await ask({ word: "request", request: request("approve", atSave) });
    await person.seesKey("Request changes");
    await person.pressSlowly("Request changes");
    await person.sees("needs a few words");
    for (const position of ["floating", "left", "bottom-right"]) {
      await place({ position, isCollapsed: true, x: 700, y: 120 });
      await shoot("narrow-request-" + position);
    }
  });
  test(kind + " floating", { timeout: 90_000 }, async () => {
    await using cleanUp = new AsyncDisposableStack();
    const { page, person, place, shoot, ask } = await open(cleanUp, 1280, 800, 1);
    await place({ position: "floating", isCollapsed: false, x: 500, y: 2000 });
    await comment(page, person, "#save");
    await shoot("floating-grown");
    await ask({ word: "request", request: request("approve", atSave) });
    await person.seesKey("Request changes");
    await person.pressSlowly("Request changes");
    await person.sees("needs a few words");
    await shoot("floating-small");
  });
  test(kind + " zoom", { timeout: 90_000 }, async () => {
    await using cleanUp = new AsyncDisposableStack();
    const { page, person, shoot, ask } = await open(cleanUp, 640, 400);
    await comment(page, person, "#save");
    await person.press("Send all");
    await person.seesAllSent();
    await person.press("1");
    await person.press("Detach Conversation");
    await person.seesKey("In the panel");
    await person.click(".editor textarea");
    await person.write("Two beds wide");
    await page.keyboard.press("Control+Enter");
    await person.seesNoLonger("Send now");
    await person.press("1");
    await person.seesKey("In the panel");
    await page.mouse.move(2, 2);
    await person.goToKey("Reply");
    await shoot("zoom-conversation");
    for (const { id } of (await ask({ word: "listen" } as never)).batches as { id: string }[]) {
      await ask({ word: "ack", batch: id } as never);
    }
    await ask({
      word: "reply",
      replies: [{ comment: "c1", status: "question", text: "How wide?" }],
    } as never);
    await person.sees("How wide?");
    await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
    await shoot("zoom-forced");
    await page.setViewportSize({ width: 1280, height: 800 });
    await person.press("In the panel");
    await shoot("forced");
  });
  test(kind + " drag", { timeout: 90_000 }, async () => {
    await using cleanUp = new AsyncDisposableStack();
    const { page, person, shoot } = await open(cleanUp, 1280, 800, 1);
    const from = await person.look((root) => {
      const { right, top, height } =
        root.querySelector(".desk .presence")?.getBoundingClientRect() ?? new DOMRect();
      return { x: right - 10, y: top + height / 2 };
    });
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 300, from.y - 150, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(2000);
    await shoot("after-drag");
  });
}
