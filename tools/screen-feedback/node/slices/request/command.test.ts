import assert from "node:assert/strict";
import { test } from "node:test";

import { cards, id, numbered, requested } from "#core/fixtures/conversation.ts";

import { forAgent } from "../../for-agent/for-agent.ts";
import type { SessionForCommand } from "../../slice-command.ts";
import { requestCommand, withdrawCommand } from "./command.ts";

test("A request for a file that was not open waited at an address that the browser never shows.", async () => {
  const shown = "file://wsl.localhost/Ubuntu/home/me/page.html";
  const stored: string[] = [];
  const session = {
    urlNow: () => undefined,
    ordinary: { isAt: () => false },
    window: { url: () => undefined, isAt: () => false, addressFor: async () => shown },
    agent: { request: async (page: string) => void stored.push(page) },
    toolNow: () => ({}),
  } as unknown as SessionForCommand;
  const page = "file:///home/me/page.html";
  await requestCommand.run({ word: "request", request: cards, page }, session);
  assert.deepEqual(stored, [shown]);
});

test("A request that stood on two pages could not be withdrawn from the first.", async () => {
  const events = [requested(1), requested(2, cards.id, "https://example.org/other")];
  const withdrawn: string[] = [];
  const session = {
    now: async () => ({
      tell: forAgent({ events, numberedComments: numbered(), places: {} }, () => undefined),
    }),
    agent: { withdraw: async (request: string) => void withdrawn.push(request) },
    toolNow: () => ({}),
  } as unknown as SessionForCommand;
  const { exitCode } = await withdrawCommand.run({ word: "withdraw", request: cards.id }, session);
  assert.deepEqual([exitCode, withdrawn], [0, [id(1), id(2)]]);
});
