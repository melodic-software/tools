import assert from "node:assert/strict";
import { test } from "node:test";

import { intake } from "../browser/deliveries/intake.ts";
import { comment } from "../core/fixtures/conversation.ts";
import { smallService } from "./fixtures/small-service.ts";

test("The service cut long words off, and the person was told that they arrived.", async (t) => {
  const service = smallService();
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const answer = service.answer(String(init.body));
    return new Response(answer?.body, answer);
  });
  const { send } = intake(
    { endpoint: "http://service/v1/intake", repository: "example/app", kind: "new-issue" },
    { attach: async () => ({ attachments: [], leftOut: 0 }), parted: new Set<string>() },
  );
  const words = `${"🙂 wide ".repeat(498)}The last word.`;
  const item = comment(1, words);
  for (const time of ["first", "again after a lost answer"]) {
    const arrival = await send({ id: "urn:uuid:one", item }, false);
    assert.equal(arrival.status, "accepted", time);
  }
  const said = service.entries.map(({ message }) => message.replace(/^Part \d of \d\n/, ""));
  assert.deepEqual(
    service.entries.map(({ id }) => id),
    ["one", "one-part-2"],
  );
  assert.ok(said.join("").startsWith(words));
  assert.match(said.join(""), /Comment .*About: /s);
});
