import assert from "node:assert/strict";
import { suite, test } from "node:test";

import { atRow, attribute, commentOnRow, request, responsesTo } from "./fixtures/asked.ts";
import { inBrowser, type Stage, stageAt } from "./fixtures/callouts.ts";
import { openWholeLoop } from "./fixtures/loop.ts";
import { personAt } from "./fixtures/person.ts";
import { valueAtLast } from "./fixtures/value-at-last.ts";

const layout = "Which layout should this page use?";
const merge = "Is it good to merge?";
const ofAgent = ({ ask }: Stage, agent: string): Pick<Stage, "ask"> => ({
  ask: (given) => ask({ ...given, agent }),
});

suite("the questions of several agents on one page", { concurrency: 4 }, () => {
  test("both questions stay, and each agent hears the answer to its own", inBrowser, async () => {
    await using cleanUp = new AsyncDisposableStack();
    const stage = await stageAt(cleanUp, "/bays");
    const { person, page } = stage;
    const [planner, painter] = [ofAgent(stage, "Planner"), ofAgent(stage, "Painter")];
    await planner.ask({ word: "request", request: request("choose") });
    await person.sees(layout);
    await person.seesNoKey("Next question");
    await person.press("Cards");
    await painter.ask({ word: "request", request: request("approve", atRow) });
    await person.sees("Planner asks. 1 more question waits.");
    await person.sees(layout);

    await person.press("Next question");
    await person.sees("Painter asks. 1 more question waits.");
    await person.sees(merge);
    await person.press("Approve");
    await person.press("Send");
    await person.sees("Sent. Thank you.");
    assert.deepEqual(await responsesTo(painter), [
      {
        request: "start-screen-2",
        isFinished: true,
        answers: [{ question: "sign-off", answer: "approve" }],
      },
    ]);
    const { waiting } = await planner.ask({ word: "listen", seconds: 0.01 });
    assert.equal(waiting, true, "the answer to the other agent is not told");

    await person.sees("Planner has a question.");
    await person.seesNoLonger("asks.");
    await person.press("Close");
    await person.sees("Set the space until it feels right.");
    await person.seesNoKey("Next question");
    const chosen = (): Promise<string | null> => attribute(page, "data-control-layout");
    assert.equal(await valueAtLast(chosen, "cards"), "cards", "what was begun is kept");
    await person.press("Details");
    await person.press("Show my answers");
    await person.sees("Sent. Thank you.");
    await person.sees("Planner has a question.");
  });

  test("after sending, the line names who waits and leads there", inBrowser, async () => {
    await using cleanUp = new AsyncDisposableStack();
    const stage = await stageAt(cleanUp, "/bays");
    const { person } = stage;
    const shown = (): Promise<string[]> =>
      person.look((root) =>
        [...root.querySelectorAll(".request-title, .request-who")]
          .filter((one) => one.checkVisibility())
          .map((one) => one.textContent),
      );
    for (const agent of ["Painter", "Planner", "Tester"]) {
      const asked = request("approve", { ...atRow, title: agent });
      await ofAgent(stage, agent).ask({ word: "request", request: asked });
    }
    await person.sees("Painter asks. 2 more questions wait.");
    const sent = "Sent. Thank you.";
    for (const waiting of [
      "Planner and 1 more have questions.",
      "Tester has a question.",
    ] as const) {
      await person.press("Approve");
      await person.press("Send");
      await person.sees(waiting);
      assert.deepEqual(await shown(), [sent, waiting]);
      await person.press("Show");
      await person.sees(merge);
    }
    await person.press("Approve");
    await person.press("Send");
    await person.sees(sent);
    await person.seesNoKey("Show");
    assert.deepEqual(await shown(), [sent], "nobody waits");
  });

  test(
    "Answers that were slow to withdraw moved the question of another agent on.",
    inBrowser,
    async () => {
      await using cleanUp = new AsyncDisposableStack();
      const { open, run, signal } = await openWholeLoop(cleanUp);
      const page = await open("/bays");
      const person = await personAt(page);
      for (const [agent, name] of [
        ["Painter", "approve"],
        ["Planner", "choose"],
      ] as const) {
        const input = JSON.stringify(request(name));
        await run(["request", "-", "--agent", agent], { input });
      }
      await person.sees("Painter asks. 1 more question waits.");
      await person.press("Approve");
      await person.press("Send");
      await person.sees("Sent. Thank you.");
      await person.press("Details");
      signal("SIGSTOP");
      await person.press("Withdraw my answers");
      await person.press("Show");
      await person.sees(layout);
      signal("SIGCONT");
      const { answer } = await run(["comments"]);
      assert.deepEqual(
        answer.requests.map((one: Record<string, unknown>) => [one["agent"], one["isFinished"]]),
        [
          ["Painter", false],
          ["Planner", false],
        ],
      );
      const title = (): Promise<string | undefined> =>
        person.look((root) => root.querySelector(".request-title")?.textContent);
      await person.sees("Planner asks. 1 more question waits.");
      assert.equal(await title(), layout);
    },
  );

  test(
    "Send reached the question of another agent when a comment was slow to keep.",
    inBrowser,
    async () => {
      await using cleanUp = new AsyncDisposableStack();
      const { open, run, signal } = await openWholeLoop(cleanUp);
      const page = await open("/bays");
      const person = await personAt(page);
      for (const agent of ["Painter", "Planner"]) {
        const input = JSON.stringify(request("approve", { ...atRow, title: agent }));
        await run(["request", "-", "--agent", agent], { input });
      }
      await person.sees("Painter asks. 1 more question waits.");
      await person.press("Approve");
      await person.press("Next question");
      await person.sees("Planner asks. 1 more question waits.");
      await person.press("Approve");
      await commentOnRow({ person, page }, "Too wide");
      signal("SIGSTOP");
      await person.press("Send");
      await person.press("Next question");
      await person.sees("Painter asks. 1 more question waits.");
      signal("SIGCONT");
      await person.seesNoLonger("Too wide");
      await page.waitForTimeout(500);
      const { answer } = await run(["comments"]);
      assert.deepEqual(
        answer.requests.map((one: Record<string, unknown>) => [one["agent"], one["isFinished"]]),
        [
          ["Painter", false],
          ["Planner", false],
        ],
      );
    },
  );

  test("a question that its agent withdraws leaves the other one", inBrowser, async () => {
    await using cleanUp = new AsyncDisposableStack();
    const stage = await stageAt(cleanUp, "/bays");
    const { person } = stage;
    const planner = ofAgent(stage, "Planner");
    await planner.ask({ word: "request", request: request("choose") });
    await person.sees(layout);
    await stage.ask({ word: "request", request: request("approve", atRow) });
    await person.press("Next question");
    await person.sees("An agent asks. 1 more question waits.");
    await person.press("Next question");
    await person.sees(layout);
    await planner.ask({ word: "withdraw", request: "cards-1" });
    await person.sees(merge);
    await person.seesNoKey("Next question");
    await person.press("Details");
    await person.sees("The agent has withdrawn the request");
    const { requests } = await stage.ask({ word: "comments" });
    assert.deepEqual(
      requests.map(({ agent, isWithdrawn }: Record<string, unknown>) => [agent, isWithdrawn]),
      [
        ["Planner", true],
        [undefined, undefined],
      ],
    );
  });
});
