import assert from "node:assert/strict";
import { test } from "node:test";

import { expanded, marked, runOn } from "./fixtures/acceptance.ts";
import { newProfile } from "./fixtures/ordinary-browsers.ts";
import { serveWithTool } from "./fixtures/served-site.ts";

const rounds = 60;
interface Seen {
  readonly pressed: string | null | undefined;
  readonly x: number;
  readonly y: number;
}
const keyIn = (root: ShadowRoot): Seen => {
  const key = root.querySelector("[aria-label='Show marks']");
  const box = key?.getBoundingClientRect();
  return {
    pressed: key?.ariaPressed,
    x: box ? box.x + box.width / 2 : 0,
    y: box ? box.y + box.height / 2 : 0,
  };
};
const at = (root: ShadowRoot, { x, y }: { x: number; y: number }): string => {
  const one = root.elementFromPoint(x, y);
  return `${one?.localName ?? "nothing"} ${one?.closest("button")?.ariaLabel ?? ""}`.trim();
};

for (const pause of [0, 100, 250, 500]) {
  test(`chromium: the first press ${pause} ms after Add`, { timeout: 1_500_000 }, async () => {
    const lost: string[] = [];
    await using cleanUp = new AsyncDisposableStack();
    const { url } = await serveWithTool(cleanUp);
    const profile = await newProfile("chromium", cleanUp);
    const page = await profile.newPage();
    await page.goto(`${url}acceptance/plants`);
    const run = await runOn(page, `first-press/${pause}`, { looks: false });
    await page.waitForTimeout(1200);
    await expanded(run);
    for (let round = 1; round <= rounds; round += 1) {
      await marked(run, "#new");
      await run.write(`Round ${round}`);
      await run.press("Add");
      await page.waitForTimeout(pause);
      const before = await run.person.look(keyIn);
      const under = await run.person.look(at, before);
      await page.mouse.click(before.x, before.y);
      await page.waitForTimeout(700);
      const after = await run.person.look(keyIn);
      const words = `${round}: ${JSON.stringify(before)} on ${under} > ${JSON.stringify(after)}`;
      run.note(words);
      if (before.pressed === after.pressed) {
        lost.push(words);
      }
      if (after.pressed === "false") {
        await run.press("Show marks");
      }
    }
    assert.deepEqual(lost, []);
  });
}
