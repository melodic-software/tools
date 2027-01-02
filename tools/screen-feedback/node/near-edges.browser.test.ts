import assert from "node:assert/strict";
import { suite, test } from "node:test";

import type { WindowPlacement } from "../core/generated/feedback-settings.ts";
import { type Box, isTouching } from "../core/shapes.ts";
import { firstQuestion, request } from "./fixtures/asked.ts";
import { kinds, newProfile, whyNot } from "./fixtures/ordinary-browsers.ts";
import { type Person, personAt } from "./fixtures/person.ts";
import { serveWithTool } from "./fixtures/served-site.ts";
import { comment } from "./fixtures/stage.ts";
import { valueAtLast } from "./fixtures/value-at-last.ts";

const phone = { width: 390, height: 844 };
const atTwiceTheZoom = { width: 640, height: 400 };
const large = { width: 1280, height: 800 };
const fromEdge = 12;
const leastPixelsBesideRing = 2;
const positions = ["floating", "left", "right", "bottom", "top-left", "bottom-right"] as const;
const atSave = { "steps[0].target.selector": "#save" };

const edgesOf = (person: Person) =>
  person.look((root) => {
    const panel = root.querySelector<HTMLElement>(".desk");
    const { left, top, right, bottom } = panel?.getBoundingClientRect() ?? new DOMRect();
    const [fromRight, fromBottom] = [innerWidth - right, innerHeight - bottom];
    const all = { left, top, right: fromRight, bottom: fromBottom };
    const rounded = Object.entries(all).map(([name, value]) => [name, Math.round(value)]);
    return {
      position: panel?.dataset.position ?? "",
      ...(Object.fromEntries(rounded) as Record<keyof typeof all, number>),
    };
  });
const keysInTalk = (person: Person): Promise<(Box & { readonly name: string })[]> =>
  person.look((root) =>
    [...root.querySelectorAll<HTMLElement>(".editor.own-window .talk button")]
      .filter((key) => key.checkVisibility())
      .map((key) => {
        const { x, y, width, height } = key.getBoundingClientRect();
        return { name: key.ariaLabel ?? key.textContent, x, y, width, height };
      }),
  );
const pixelsBelowRing = (person: Person): Promise<number> =>
  person.look((root) => {
    const field = root.querySelector(".editor.own-window textarea") ?? root.host;
    const { outlineWidth, outlineOffset } = getComputedStyle(field);
    const reach = Number.parseFloat(outlineWidth) + Number.parseFloat(outlineOffset);
    const tops = [...root.querySelectorAll<HTMLElement>(".editor.own-window > footer button")]
      .filter((key) => key.checkVisibility())
      .map((key) => key.getBoundingClientRect().top);
    return Math.min(...tops) - field.getBoundingClientRect().bottom - reach;
  });

for (const kind of kinds) {
  suite(`windows near an edge in ${kind}`, { skip: whyNot(kind), timeout: 90_000 }, () => {
    async function openAt(cleanUp: AsyncDisposableStack, viewport: typeof phone) {
      const { url, ask } = await serveWithTool(cleanUp);
      const page = await (await newProfile(kind, cleanUp, { viewport })).newPage();
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.goto(`${url}page`);
      const person = await personAt(page);
      await person.sees("Offline");
      async function place(value: WindowPlacement): Promise<void> {
        await ask({ word: "set", scope: "user", name: "windows.panel", value });
        const isThere = async (): Promise<boolean> =>
          (await edgesOf(person)).position === value.position;
        assert.equal(await valueAtLast(isThere, true), true, value.position);
      }
      return { page, person, ask, place };
    }

    test("in a narrow window it stands at the foot, wherever it stood before", async () => {
      await using cleanUp = new AsyncDisposableStack();
      const { person, ask, place } = await openAt(cleanUp, phone);
      const standsAtFoot = async (form: string): Promise<void> => {
        for (const position of positions) {
          await place({ position, isCollapsed: true, x: 700, y: 120 });
          const { top, ...others } = await edgesOf(person);
          const atFoot = { position, left: 0, right: 0, bottom: 0 };
          assert.deepEqual(others, atFoot, `${form}, ${position}`);
          const height = phone.height - top;
          assert.ok(height < 260, `${form}, ${position}: ${height} pixels high`);
        }
      };
      await standsAtFoot("collapsed");
      const wanted = request("approve", atSave);
      await ask({ word: "request", request: wanted });
      await person.sees(firstQuestion(wanted));
      await person.pressSlowly("Request changes");
      await person.sees("needs a few words");
      await standsAtFoot("with a request");
    });

    test("a floating panel keeps its distance from each edge while it grows", async () => {
      await using cleanUp = new AsyncDisposableStack();
      const { page, person, place } = await openAt(cleanUp, large);
      await place({ position: "floating", isCollapsed: false, x: 2000, y: 2000 });
      const distance = [fromEdge, fromEdge];
      const fromEnd = async (): Promise<number[]> => {
        const { right, bottom } = await edgesOf(person);
        return [right, bottom];
      };
      assert.deepEqual(await valueAtLast(fromEnd, distance), distance);
      const before = await edgesOf(person);
      await comment(page, person, "#save");
      const isHigher = async (): Promise<boolean> => (await edgesOf(person)).top < before.top;
      assert.equal(await valueAtLast(isHigher, true), true);
      assert.deepEqual(await valueAtLast(fromEnd, distance), distance);
      await place({ position: "floating", isCollapsed: true, x: 0, y: 0 });
      const fromStart = async (): Promise<number[]> => {
        const { left, top } = await edgesOf(person);
        return [left, top];
      };
      assert.deepEqual(await valueAtLast(fromStart, distance), distance);
    });

    test("at 200 % no key of the conversation lies on another, or on the ring", async () => {
      await using cleanUp = new AsyncDisposableStack();
      const { page, person } = await openAt(cleanUp, atTwiceTheZoom);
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
      await person.sees("You: Two beds wide");
      await person.seesAllSent();
      await person.press("1");
      await person.seesKey("In the panel");
      await person.click(".editor textarea");
      const showsBothMessages = async (): Promise<boolean> => (await keysInTalk(person)).length > 2;
      await valueAtLast(showsBothMessages, true);
      const keys = await keysInTalk(person);
      const touching = keys.flatMap((one, at) =>
        keys
          .slice(at + 1)
          .filter((other) => isTouching(one, other))
          .map((other) => `${one.name} on ${other.name}`),
      );
      assert.deepEqual(touching, []);
      const pixels = await pixelsBelowRing(person);
      assert.ok(pixels >= leastPixelsBesideRing, `${pixels} pixels between ring and keys`);
    });
  });
}
