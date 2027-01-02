import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { newResponse } from "#core/annotation.ts";
import { contentOf, type Edit } from "#core/edit.ts";
import { id } from "#core/fixtures/conversation.ts";
import type { Response } from "#core/generated/feedback-log.ts";
import { Refused } from "#core/refused.ts";

import { keepAnswers } from "./kept-answers.ts";

test("A window ignored an answer that another window had changed back.", async () => {
  const stored: Response[] = [];
  const kept = keepAnswers({
    session: {
      keep: async ({ item }: Edit<Response>) => void stored.push(item),
      drop: async () => undefined,
      withdraw: async () => undefined,
    } as Parameters<typeof keepAnswers>[0]["session"],
    responses: { hold: () => undefined, release: () => undefined } as unknown as Parameters<
      typeof keepAnswers
    >[0]["responses"],
    request: id(1),
    failed: () => undefined,
  });
  const choose = async (answer: string): Promise<Response> => {
    kept.change([{ question: "layout", answer }]);
    await setImmediate();
    await setImmediate();
    return stored.at(-1) ?? assert.fail("Nothing was stored.");
  };
  const yes = await choose("yes");
  kept.follow([], yes);
  const no = await choose("no");
  kept.follow([], no);
  kept.follow([], yes);
  assert.deepEqual(kept.now(), [{ question: "layout", answer: "yes" }]);
  kept.stop();
});

test("After a save that was refused, a later one replaced the answer of another window.", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const outcomes: (Error | undefined)[] = [
    undefined,
    new Refused("changed-elsewhere", ""),
    new Error("The connection was lost."),
  ];
  const basedOn: (string | undefined)[] = [];
  let held: Response | undefined;
  const kept = keepAnswers({
    session: {
      async keep(edit: Edit<Response>) {
        basedOn.push(edit.basedOn);
        const outcome = outcomes.shift();
        if (outcome) {
          throw outcome;
        }
      },
      drop: async () => undefined,
      withdraw: async () => undefined,
    } as Parameters<typeof keepAnswers>[0]["session"],
    responses: {
      hold(edit: Edit<Response>) {
        held = edit.item;
        kept.follow([], held);
      },
      release: () => undefined,
    } as unknown as Parameters<typeof keepAnswers>[0]["responses"],
    request: id(1),
    failed: () => undefined,
  });
  const choose = async (answer: string): Promise<void> => {
    kept.change([{ question: "layout", answer }]);
    for (let turn = 0; turn < 5; turn += 1) {
      await setImmediate();
    }
  };
  await choose("table");
  const stored = contentOf(held);
  await choose("cards");
  await choose("board");
  t.mock.timers.tick(2000);
  await setImmediate();
  assert.deepEqual(basedOn, [undefined, stored, stored, stored]);
  kept.stop();
});

test("Answers that were taken back were lost when a later one could not be taken back.", async () => {
  const counted = [
    newResponse(id(1), { isFinished: false, answers: [{ question: "layout", answer: "cards" }] }),
    newResponse(id(1), { isFinished: true, answers: [{ question: "why", text: "Dense" }] }),
  ];
  const answersIn = (responses: readonly Response[]) =>
    responses.flatMap((one) => one["sf:response"].answers);
  const stored: Response[] = [];
  const kept = keepAnswers({
    session: {
      keep: async ({ item }: Edit<Response>) => void stored.push(item),
      drop: async () => undefined,
      async withdraw(response: string) {
        if (response !== counted[0]?.id) {
          throw new Refused("changed-elsewhere", "");
        }
        kept.follow(answersIn(counted.slice(1)), undefined);
      },
    } as unknown as Parameters<typeof keepAnswers>[0]["session"],
    responses: { hold: () => undefined, release: () => undefined } as unknown as Parameters<
      typeof keepAnswers
    >[0]["responses"],
    request: id(1),
    failed: () => undefined,
  });
  kept.follow(answersIn(counted), undefined);
  await assert.rejects(kept.withdraw(counted), Refused);
  await setImmediate();
  assert.deepEqual(answersIn(stored), [{ question: "layout", answer: "cards" }]);
  assert.equal(kept.now().length, 2);
  kept.stop();
});
