import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import type { Edit } from "#core/edit.ts";
import { id } from "#core/fixtures/conversation.ts";
import type { Response } from "#core/generated/feedback-log.ts";

import { keepAnswers } from "./kept-answers.ts";

test("A window ignored an answer that another window had changed back.", async () => {
  const stored: Response[] = [];
  const kept = keepAnswers({
    session: {
      keep: async ({ item }: Edit<Response>) => void stored.push(item),
      drop: async () => undefined,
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
