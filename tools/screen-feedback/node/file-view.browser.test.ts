import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { openLoop } from "./fixtures/loop.ts";
import { type Person, personAt } from "./fixtures/person.ts";
import { silentVideo } from "./fixtures/silent-video.ts";
import { inBrowser } from "./fixtures/stage.ts";
import { valueAtLast } from "./fixtures/value-at-last.ts";

const seen = (person: Person) =>
  person.look((root) => {
    const view = root.querySelector<HTMLDialogElement>(".file-view");
    const shown = [...(view?.querySelectorAll<HTMLElement>(".file-body > *") ?? [])].find((one) =>
      one.checkVisibility(),
    );
    return {
      isOpen: view?.open,
      name: view?.querySelector("h2")?.textContent,
      about: view?.querySelector(".file-about")?.textContent,
      kind: shown ? shown.className || shown.localName : null,
    };
  });
async function isSeen(person: Person, wanted: Awaited<ReturnType<typeof seen>>): Promise<void> {
  assert.deepEqual(await valueAtLast(() => seen(person), wanted), wanted);
}

test("a file opens large, and the keys go from one to the next", inBrowser, async () => {
  await using cleanUp = new AsyncDisposableStack();
  const { open, folder } = await openLoop(cleanUp);
  const page = await open("/page");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const person = await personAt(page);
  const picture = await page.screenshot();
  const contents = {
    "measures.csv": "a,b\n1,2",
    "click.wav": Buffer.from(silentVideo().split(",")[1] ?? "", "base64"),
    "page.png": picture,
    "plan.bin": Buffer.from([0, 1, 2]),
  };
  const paths = Object.entries(contents).map(([name, content]) => {
    const path = join(folder, name);
    writeFileSync(path, content);
    return path;
  });
  await person.press("Whole page");
  const chooser = page.waitForEvent("filechooser");
  await person.press("Add files");
  await (await chooser).setFiles(paths);
  await person.seesKey("Open plan.bin");
  await person.write("See these");
  await person.press("Open measures.csv");
  const text = { isOpen: true, name: "measures.csv", about: "7 bytes · 1 of 4", kind: "pre" };
  await isSeen(person, text);
  await page.keyboard.press("Escape");
  await isSeen(person, { ...text, isOpen: false, kind: null });
  assert.equal(await person.words("Comment"), "See these", "the conversation stays open");

  await person.seesNoLonger("Saving file");
  await person.press("Send now");
  await person.seesNoLonger("Send now");
  await person.press("1");
  await person.press("Open measures.csv");
  await isSeen(person, text);
  await page.keyboard.press("ArrowRight");
  await isSeen(person, { isOpen: true, name: "click.wav", about: "48 kB · 2 of 4", kind: "video" });
  const isPlaying = (): Promise<boolean> =>
    person.look((root) => root.querySelector("video")?.paused === false);
  await person.press("Play");
  await person.seesKey("Pause");
  assert.equal(await valueAtLast(isPlaying, true), true);
  await person.press("Pause");
  await person.seesKey("Play");
  await person.press("Next file");
  const about = `${Math.round(picture.length / 1000)} kB · 3 of 4`;
  await isSeen(person, { isOpen: true, name: "page.png", about, kind: "zoom-place" });
  await person.press("Zoom in");
  await person.press("Next file");
  await person.sees("No preview of this file.");
  const saved = page.waitForEvent("download");
  await person.look((root) => root.querySelector<HTMLElement>(".file-view a")?.click());
  assert.equal((await saved).suggestedFilename(), "plan.bin");
  await person.press("Next file");
  await isSeen(person, text);
  await person.press("Close the file");
  assert.equal(await person.focused(), "Open measures.csv");

  await person.press("Close");
  await person.press("Files");
  await person.press("Open page.png");
  assert.equal((await seen(person)).isOpen, true);
});

test("one file has no keys to the next", inBrowser, async () => {
  await using cleanUp = new AsyncDisposableStack();
  const { open, folder } = await openLoop(cleanUp);
  const page = await open("/page");
  const person = await personAt(page);
  const path = join(folder, "measures.csv");
  writeFileSync(path, "a,b");
  await person.press("Whole page");
  const chooser = page.waitForEvent("filechooser");
  await person.press("Add files");
  await (await chooser).setFiles(path);
  await person.press("Open measures.csv");
  await person.seesKey("Close the file");
  const keys = await person.look((root) =>
    [...root.querySelectorAll<HTMLElement>(".file-view header button")]
      .filter((key) => key.checkVisibility())
      .map((key) => key.ariaLabel),
  );
  assert.deepEqual(keys, ["Close the file"]);
});

async function openTwoFiles(cleanUp: AsyncDisposableStack, words = "long ".repeat(500)) {
  const { open, folder } = await openLoop(cleanUp);
  const page = await open("/page");
  const person = await personAt(page);
  const paths = ["one.txt", "two.txt"].map((name) => {
    const path = join(folder, name);
    writeFileSync(path, `${name} ${words}`);
    return path;
  });
  await person.press("Whole page");
  const chooser = page.waitForEvent("filechooser");
  await person.press("Add files");
  await (await chooser).setFiles(paths);
  await person.press("Open one.txt");
  await person.sees("1 of 2");
  return { page, person };
}

test("arrow keys scroll a long line of text and leave the file open", inBrowser, async () => {
  await using cleanUp = new AsyncDisposableStack();
  const { page, person } = await openTwoFiles(cleanUp);
  await person.look((root) => root.querySelector<HTMLElement>(".file-view pre")?.focus());
  await page.keyboard.press("ArrowRight");
  const isScrolled = (): Promise<boolean> =>
    person.look((root) => (root.querySelector(".file-view pre")?.scrollLeft ?? 0) > 0);
  assert.equal(await valueAtLast(isScrolled, true), true);
  assert.equal((await seen(person)).name, "one.txt");
});

test("the arrow keys still turn the files after the text had the focus", inBrowser, async () => {
  await using cleanUp = new AsyncDisposableStack();
  const { page, person } = await openTwoFiles(cleanUp, "short");
  await person.look((root) => root.querySelector<HTMLElement>(".file-view pre")?.focus());
  await page.keyboard.press("ArrowRight");
  await person.sees("2 of 2");
  await page.keyboard.press("ArrowRight");
  await person.sees("1 of 2");
  assert.equal((await seen(person)).name, "one.txt");
});

test("turning to and fro quickly leaves no file in memory", inBrowser, async () => {
  await using cleanUp = new AsyncDisposableStack();
  const { page, person } = await openTwoFiles(cleanUp);
  const addresses = await person.look(async (root) => {
    const save = root.querySelector<HTMLAnchorElement>(".file-view a");
    const seen = new Set<string>();
    const changes = new MutationObserver((all) => {
      for (const { oldValue } of all) {
        seen.add(oldValue ?? "");
      }
    });
    if (save) {
      changes.observe(save, { attributeFilter: ["href"], attributeOldValue: true });
    }
    for (const name of ["Next file", "Previous file", "Next file", "Previous file"]) {
      root.querySelector<HTMLElement>(`.file-view [aria-label="${name}"]`)?.click();
    }
    await new Promise((done) => setTimeout(done, 300));
    changes.disconnect();
    return [...seen, save?.href ?? ""].filter((one) => one !== "");
  });
  await person.press("Close the file");
  const kept = (): Promise<number> =>
    page.evaluate(async (all) => {
      const found = await Promise.allSettled(all.map((one) => fetch(one)));
      return found.filter(({ status }) => status === "fulfilled").length;
    }, addresses);
  assert.ok(addresses.length > 1);
  assert.equal(await valueAtLast(kept, 0), 0);
});
