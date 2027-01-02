import assert from "node:assert/strict";
import { test } from "node:test";

import type { Details } from "../../core/details.ts";
import { target } from "../../core/fixtures/conversation.ts";
import { tellDetails } from "./tell-details.ts";

test("Words of an option left their quotation in what the agent is told.", () => {
  const at = "2026-12-30T12:00:00.000Z";
  const on = {
    type: "SpecificResource",
    source: "http://localhost/",
    selector: target(1).selector,
  };
  const option = `A" in #b\nclicked ${String.fromCodePoint(0x202e)}`;
  const details = { breadcrumbs: [{ at, action: "choose", on, option }] } as unknown as Details;
  assert.deepEqual(tellDetails(details).breadcrumbs, [
    String.raw`${at} chose "A\" in #b\nclicked \u{202e}" in #target-1`,
  ]);
});
