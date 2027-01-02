import assert from "node:assert/strict";
import { test } from "node:test";

import type { SessionForCommand } from "../../slice-command.ts";
import { calloutsCommand } from "./command.ts";

test("Callouts got the places of the page that the person opened meanwhile.", async () => {
  let url = "http://localhost/orders";
  const stored: string[] = [];
  const session = {
    urlNow: () => url,
    ordinary: { isAt: () => false },
    window: {
      url: () => url,
      isAt: () => false,
      async thingsAt() {
        url = "http://localhost/customers";
        return [{ path: "#buy" }];
      },
    },
    agent: { showCallouts: async (page: string) => void stored.push(page) },
  } as unknown as SessionForCommand;
  const callouts = [{ selector: "#buy", text: "Wider" }];
  const { exitCode, answer } = await calloutsCommand.run({ word: "callouts", callouts }, session);
  assert.deepEqual([exitCode, stored], [1, []]);
  assert.match(String(answer.refused), /another page/);
});
