import { appendFileSync, mkdirSync } from "node:fs";
import { test } from "node:test";

import { stageAt } from "./fixtures/callouts.ts";

const out = process.env.PLAY_OUT ?? "out";
mkdirSync(out, { recursive: true });
const cases = (process.env.CASES ?? "").split(",").map((one) => one.split("-"));
for (const [w, h, t, ...extras] of cases) {
  const extra = extras.join("-");
  const name = [w, h, t, extra].join("-");
  test(name, { timeout: 60_000 }, async () => {
    await using cleanUp = new AsyncDisposableStack();
    const { page, person, ask } = await stageAt(cleanUp, "/page", {
      width: Number(w),
      height: Number(h),
    });
    if (extra.includes("dark")) {
      await page.emulateMedia({ colorScheme: "dark" });
      await page.addStyleTag({
        content: "html, body { background: #14181c !important; color: #e8ecf0 !important }",
      });
    }
    if (extra.includes("forced")) {
      await page.emulateMedia({ forcedColors: "active" });
    }
    await ask({ word: "set", scope: "user", name: "textSize", value: Number(t) });
    if (extra.includes("touch")) {
      const driver = await page.context().newCDPSession(page);
      await driver.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      await driver.send("Emulation.setDeviceMetricsOverride", {
        width: Number(w),
        height: Number(h),
        deviceScaleFactor: 1,
        mobile: true,
      });
      appendFileSync(
        `${out}/log.txt`,
        name +
          " coarse " +
          (await page.evaluate(() => matchMedia("(hover: none) and (pointer: coarse)").matches)) +
          "\n",
      );
    }
    await person.press("Whole page");
    await person.write("Wider");
    if (extra.includes("touch")) {
      await person.press("Send now");
    } else {
      await page.keyboard.press("Control+Enter");
    }
    await person.seesNoLonger("Send now");
    const [{ id }] = (await ask({ word: "listen" })).batches;
    await ask({ word: "ack", batch: id });
    const text = extra.includes("short") ? "Yes." : "A long answer with words in it. ".repeat(30);
    await ask({ word: "reply", replies: [{ comment: "c1", status: "question", text }] });
    if (await person.look((root) => root.querySelector(".desk")?.hasAttribute("data-collapsed"))) {
      await person.press("Expand");
    }
    await person.press("1");
    await person.seesKey("Send now");
    const look = async (step: string) => {
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${out}/${name}-${step}.png` });
      const value = await person.look((root) => {
        const does = (one: Element) =>
          /auto|scroll/.test(getComputedStyle(one).overflowY) &&
          one.checkVisibility() &&
          one.scrollHeight > one.clientHeight + 1;
        const areas = [...root.querySelectorAll(".desk, .desk *, .own-window, .own-window *")]
          .filter(does)
          .map((one) => {
            let around = one.parentElement;
            while (around && !does(around)) {
              around = around.parentElement;
            }
            return (
              one.className.slice(0, 24) +
              " " +
              one.clientHeight +
              "/" +
              one.scrollHeight +
              (around ? ` INSIDE ${around.className.slice(0, 20)}` : "")
            );
          });
        const box = (one: string) => {
          const b = root.querySelector(one)?.getBoundingClientRect();
          return b ? [b.top, b.bottom].map(Math.round).join("..") : "";
        };
        const miss = [
          ...root.querySelectorAll(
            ".desk > header button, .editor button, .editor textarea, .desk > footer button",
          ),
        ]
          .filter((one) => one.checkVisibility() && !one.closest(".talk"))
          .filter((one) => {
            const b = one.getBoundingClientRect();
            return [b.top + 3, b.bottom - 3].some((y) => {
              const hit = root.elementFromPoint(b.x + b.width / 2, y);
              return !(hit && one.contains(hit)) && !one.matches(":disabled");
            });
          })
          .map((one) => one.ariaLabel || one.textContent || one.className);
        return {
          areas: [...new Set(areas)],
          desk: box(".desk"),
          talk: box(".talk"),
          field: box(".editor textarea"),
          go: box(".editor footer .go"),
          miss,
        };
      });
      appendFileSync(`${out}/log.txt`, `${name} ${step} ${JSON.stringify(value)}\n`);
    };
    await look("a");
    for (let line = 1; line < 9; line += 1) {
      await person.write(`A line of words ${line}`);
      await page.keyboard.press("Shift+Enter");
    }
    await look("b");
    if (extra.includes("file")) {
      const chooser = page.waitForEvent("filechooser");
      await person.press("Add files");
      await (await chooser).setFiles({
        name: "one.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("a,b"),
      });
      await person.seesKey("Open one.csv");
      await look("c");
    }
    if (extra.includes("details")) {
      await person.press("Technical details that go along");
      await look("d");
    }
  });
}
