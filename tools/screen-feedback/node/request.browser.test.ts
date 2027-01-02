import assert from "node:assert/strict";
import { test } from "node:test";

import { firstQuestion, request } from "./fixtures/asked.ts";
import { stageAt } from "./fixtures/callouts.ts";
import { comment, inBrowser } from "./fixtures/stage.ts";

test("the agent learns which steps point at nothing on the page", inBrowser, async () => {
  await using cleanUp = new AsyncDisposableStack();
  const { ask } = await stageAt(cleanUp, "/bays");
  const lost = await ask({ word: "request", request: request("approve", {}) });
  assert.deepEqual(lost.notFound, [{ step: "look", target: { selector: "#start" } }]);
  assert.match(lost.note, /send the request again/);

  const pointed = request("approve", {
    "steps[0].target.selector": "#row-1",
    id: "start-screen-3",
  });
  const found = await ask({ word: "request", request: pointed });
  assert.deepEqual([found.request, found.notFound], ["start-screen-3", undefined]);

  const { requests } = await ask({ word: "comments" });
  assert.deepEqual(
    requests.map(({ id, isReplaced = false }: { id: string; isReplaced?: boolean }) => [
      id,
      isReplaced,
    ]),
    [
      ["start-screen-2", true],
      ["start-screen-3", false],
    ],
  );
  const { request: shown } = await ask({ word: "comments", comment: "start-screen-3" });
  assert.deepEqual([shown.title, shown.messages], ["The new start screen", []]);
});

test("Older comments of the next page were sent as an answer.", inBrowser, async () => {
  await using cleanUp = new AsyncDisposableStack();
  const { ask, person, page } = await stageAt(cleanUp, "/bays");
  const goTo = (path: string): Promise<void> =>
    page.evaluate((next) => history.pushState(null, "", next), path);
  await goTo("/next");
  await comment(page, person, "#row-1");
  await person.press("Send all");
  await person.seesAllSent();
  await goTo("/bays");
  const wanted = request("choose", { "steps[1].page": "/next" });
  await ask({ word: "request", request: wanted });
  await person.sees(firstQuestion(wanted));
  await goTo("/next");
  await person.shows(["1"]);
  await page.waitForTimeout(500);
  assert.equal((await ask({ word: "comments" })).draftCount, 0);
});

test(
  "The key to the page of a step led from another page to one without the request.",
  inBrowser,
  async () => {
    await using cleanUp = new AsyncDisposableStack();
    const { ask, person, page, site } = await stageAt(cleanUp, "/bays");
    const pages = { "steps[0].page": "?view=list", "steps[1].page": "/next" };
    const wanted = request("choose", pages);
    await ask({ word: "request", request: wanted });
    await person.sees(firstQuestion(wanted));
    const address = (): Promise<string | undefined> =>
      person.look((root) => root.querySelector<HTMLAnchorElement>(".request a.button")?.href);
    assert.equal(await address(), `${site}/bays?view=list`);
    await page.goto(`${site}/next`);
    await person.sees(firstQuestion(wanted));
    assert.equal(await address(), `${site}/bays?view=list`);
    await page.evaluate(() => history.pushState(null, "", "/bays?view=list"));
    await person.seesNoLonger("Open the page");
  },
);

test("what stands on a page to come is not looked for on this one", inBrowser, async () => {
  await using cleanUp = new AsyncDisposableStack();
  const { ask, site } = await stageAt(cleanUp, "/bays");
  const later = { "steps[1].page": "/next", "steps[2].target": { selector: "#later" } };
  const { notFound } = await ask({ word: "request", request: request("guide", later) });
  assert.equal(notFound, undefined);
  const closing = request("approve", {});
  const closed = await ask({ word: "request", request: closing, page: `${site}/next` });
  assert.equal(closed.notFound, undefined);
  assert.match(closed.note, /not open now/);
});
