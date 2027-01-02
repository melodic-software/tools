import assert from "node:assert/strict";
import { test } from "node:test";

import { comment, id, target } from "../../core/fixtures/conversation.ts";
import { withSuggestedEdit } from "../../core/suggested-edit.ts";
import { withValueChanges } from "../../core/value-changes.ts";
import { intake } from "./intake.ts";

test("Words of the page left their quotation in the message to the service.", async () => {
  let message = "";
  globalThis.fetch = async (_, init) => {
    ({ message } = JSON.parse(String(init?.body)));
    return Response.json({});
  };
  const { send } = intake(
    { endpoint: "http://service/v1/intake", repository: "example/app", kind: "new-issue" },
    { attach: async () => ({ attachments: [], leftOut: 0 }), parted: new Set() },
  );
  const turned = String.fromCodePoint(0x202e);
  const exact = `Three" to "five\n${turned}`;
  const marked = comment(1, "", {
    target: [{ ...target(31), selector: [{ type: "TextQuoteSelector", exact }] }],
  });
  const changed = withValueChanges(marked, [
    { value: "look", label: 'Look" from 1', from: "plain", to: "a\nb" },
  ]);
  const item = withSuggestedEdit(changed, { target: id(31), to: "Four" });
  await send({ id: item.id, item }, false);
  assert.deepEqual(message.split("\n").slice(0, 2), [
    String.raw`Suggested edit: "Three\" to \"five\n\u{202e}" to "Four"`,
    String.raw`Change "Look\" from 1" from "plain" to "a\nb"`,
  ]);
});
