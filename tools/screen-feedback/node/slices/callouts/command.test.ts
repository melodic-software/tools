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

test("After a wrong frame the next command loaded the page without its token.", async () => {
  const callouts = [{ selector: "#buy", frame: "#none", text: "Wider" }];
  const nextAt = async (url: string, isShown: boolean): Promise<readonly string[] | undefined> => {
    const session = {
      urlNow: () => url,
      ordinary: { isAt: () => false },
      window: {
        url: () => (isShown ? url : undefined),
        isAt: () => false,
        addressFor: async () => url,
        frameAt: async () => undefined,
      },
    } as unknown as SessionForCommand;
    return (await calloutsCommand.run({ word: "callouts", callouts }, session)).next;
  };
  assert.equal(await nextAt("http://localhost:5173/a?token=abc", true), undefined);
  assert.equal(await nextAt("http://localhost:5173/a?token=abc", false), undefined);
  assert.equal(await nextAt("http://localhost:5173/a", true), undefined);
  const other = "http://localhost:5173/a";
  assert.deepEqual(await nextAt(other, false), ["open", other]);
});
