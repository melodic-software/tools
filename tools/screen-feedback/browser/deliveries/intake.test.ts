import assert from "node:assert/strict";
import { test } from "node:test";

import { newAttachment, withAttachment } from "../../core/files.ts";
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

test("The end of a long comment arrived before its pictures were refused, and did not say so.", async () => {
  const received = new Map<string, string>();
  globalThis.fetch = async (_, init) => {
    const { id: name, message, attachments } = JSON.parse(String(init?.body));
    if (attachments) {
      return Response.json({}, { status: 413 });
    }
    if (!received.has(name)) {
      received.set(name, message);
    }
    return Response.json({});
  };
  const picture = { filename: "picture-1.png", mimeType: "image/png", bytesBase64: "AA==" };
  const { send } = intake(
    { endpoint: "http://service/v1/intake", repository: "example/app", kind: "new-issue" },
    { attach: async () => ({ attachments: [picture], leftOut: 0 }), parted: new Set() },
  );
  const file = newAttachment(id(2), { name: "a.png", type: "image/png" });
  const item = withAttachment(comment(1, "Wider ".repeat(1000)), file);
  assert.deepEqual(await send({ id: item.id, item }, false), {
    status: "accepted",
    hasLeftOut: true,
  });
  assert.match([...received.values()].join(""), /Pictures that are missing here: 1/);
});

test("Words and pictures that had been withdrawn still left the page.", async () => {
  const bodies: string[] = [];
  globalThis.fetch = async (_, init) => {
    bodies.push(String(init?.body));
    return Response.json({});
  };
  const picture = { filename: "picture-1.png", mimeType: "image/png", bytesBase64: "AA==" };
  const { send } = intake(
    { endpoint: "http://service/v1/intake", repository: "example/app", kind: "new-issue" },
    { attach: async () => ({ attachments: [picture], leftOut: 0 }), parted: new Set([id(1)]) },
  );
  const file = newAttachment(id(2), { name: "a.png", type: "image/png" });
  const item = withAttachment(comment(1, "My address", { "sf:status": "withdrawn" }), file);
  for (const name of [id(1), id(5)]) {
    await send({ id: name, item }, false);
  }
  assert.equal(bodies.length, 2);
  assert.ok(bodies.every((one) => one.includes("The person has withdrawn this.")));
  assert.ok(!/My address|bytesBase64|target/.test(bodies.join("")));
});
