import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { Locator, Page } from "playwright-core";
import { PNG } from "pngjs";

import { onScreen } from "./fixture-browser.ts";

const { GAP_ROWS: folder = "gap-rows" } = process.env;
mkdirSync(folder, { recursive: true });
const libraries = join(process.cwd(), "libraries");
const lightColors = join(libraries, "design-system/browser/theme/light-colors.json");
const numbersOf = (words = ""): number[] => words.split(",").map(Number);
const ratios = numbersOf(process.env.GAP_RATIOS ?? "1,1.25,1.5,2,3");
const zooms = numbersOf(process.env.GAP_ZOOMS ?? "1,1.1,1.25,1.5");
const open = (library: string) => onScreen(join(libraries, library, "browser"));
const places = {
  panel: {
    open: (await open("tuning-panel")).openPage,
    page: "fixtures/two-lists.html?count=3&set=",
    size: [1366, 768],
    controls: { number: ".value-panel .number-window input", search: ".value-panel .finder input" },
  },
  controls: {
    open: (await open("design-system")).openPage,
    page: "fixtures/controls.html?set=",
    size: [1000, 900],
    controls: {
      text: ".panel input[aria-label=Name]",
      wrong: ".panel input[aria-label=Wrong]",
      area: ".panel textarea[aria-label=Words]",
      sheetText: ".sheet input[aria-label=Name]",
      sheetArea: ".sheet textarea[aria-label=Words]",
      button: ".panel button.button",
      quiet: ".panel .quiet-button",
      slider: ".panel .slider",
      wheel: ".panel .thumbwheel",
      radio: ".panel .radio-group button[aria-checked=true]",
    },
  },
  composer: {
    open: (await open("message-composer")).openPage,
    page: "examples/?set=",
    size: [1280, 800],
    controls: { message: "textarea", send: ".writing-send", add: ".writing-add" },
  },
} as const;
const looks = ["dark", "light", "forced"] as const;
type Look = (typeof looks)[number];
const sides = ["top", "right", "bottom", "left"] as const;
type Side = (typeof sides)[number];
const pictured = new Set(["number", "search", "text", "message", "area", "sheetText", "sheetArea"]);

async function wear(page: Page, look: Look): Promise<void> {
  await page.emulateMedia({ forcedColors: look === "forced" ? "active" : "none" });
  if (look === "light" && page.url().includes("examples")) {
    const colors: Record<string, string> = JSON.parse(readFileSync(lightColors, "utf8"));
    const lines = Object.entries(colors).map(([name, color]) => `--${name}:${color}`);
    await page.addStyleTag({ content: `:root, body > * {${lines.join(";")}}` });
  }
  await page.waitForTimeout(600);
  await page.keyboard.press("Shift");
}
const boxOf = (control: Locator) =>
  control.evaluate((one) => {
    const ringed = one.closest(".takes-ring") ?? one;
    const { left, top, right, bottom } = ringed.getBoundingClientRect();
    const { outlineColor, outlineWidth, outlineOffset } = getComputedStyle(ringed);
    const style = { outlineColor, outlineWidth, outlineOffset };
    return { left, top, right, bottom, scale: devicePixelRatio, style };
  });
type Box = Awaited<ReturnType<typeof boxOf>>;
function colorsInto(picture: PNG, box: Box, side: Side, along: number): string[] {
  const { left, top, right, bottom, scale } = box;
  const x = Math.round((left + (right - left) * along) * scale);
  const y = Math.round((top + (bottom - top) * along) * scale);
  const edge = Math.round(box[side] * scale);
  const reach = Math.ceil(9 * scale);
  return Array.from({ length: reach + Math.ceil(7 * scale) }, (_, step) => {
    const into = step - reach;
    const before = edge + into;
    const after = edge - 1 - into;
    const [across, down] = {
      top: [x, before],
      left: [before, y],
      bottom: [x, after],
      right: [after, y],
    }[side] as [number, number];
    const at = 4 * (down * picture.width + across);
    return across < 0 || across >= picture.width ? "" : picture.data.toString("hex", at, at + 3);
  });
}

async function measured(page: Page, control: Locator, state: "focus" | "blur") {
  await control.evaluate((one: HTMLElement, how) => one[how](), state);
  await page.waitForTimeout(80);
  const box = await boxOf(control);
  const shot = await page.screenshot();
  const picture = PNG.sync.read(shot);
  const colors = sides.map((side) =>
    [0.35, 0.5, 0.65].map((along) => colorsInto(picture, box, side, along)),
  );
  return { shot, row: { state, box, colors } };
}
async function measureAll(
  page: Page,
  controls: Record<string, string>,
  keep: (name: string) => string | undefined,
) {
  const rows: unknown[] = [];
  for (const [control, selector] of Object.entries(controls)) {
    const one = page.locator(selector).first();
    await one.scrollIntoViewIfNeeded();
    for (const state of ["focus", "blur"] as const) {
      const { shot, row } = await measured(page, one, state);
      rows.push({ control, ...row });
      const path = keep(`${control}-${state}`);
      if (path !== undefined && pictured.has(control)) {
        writeFileSync(path, shot);
      }
    }
  }
  return rows;
}

const states = ratios.flatMap((ratio) => zooms.map((zoom) => ({ ratio, zoom })));
for (const { ratio, zoom } of states) {
  for (const [name, place] of Object.entries(places)) {
    test(`${name} at ${ratio} and ${zoom}`, { timeout: 120_000 }, async (t) => {
      const [width, height] = place.size.map((one) => Math.round(one / zoom)) as [number, number];
      const all: unknown[] = [];
      for (const look of looks) {
        const page = await place.open(t, {
          width,
          height,
          scale: ratio * zoom,
          page: `${place.page}${look === "light" ? "light" : "dark"}`,
        });
        await wear(page, look);
        const drawnAt = await page.evaluate(() => devicePixelRatio);
        assert.ok(Math.abs(drawnAt - ratio * zoom) < 0.001, `${drawnAt}`);
        const keep = (title: string) =>
          zoom === 1 ? join(folder, `${title}-${look}-${ratio}.png`) : undefined;
        all.push({ ratio, zoom, look, rows: await measureAll(page, place.controls, keep) });
      }
      writeFileSync(join(folder, `${[name, ratio, zoom].join("-")}.json`), JSON.stringify(all));
    });
  }
}
