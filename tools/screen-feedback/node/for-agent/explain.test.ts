import assert from "node:assert/strict";
import { test } from "node:test";

import { whyNotOpen } from "./explain.ts";

test("why a page is not open names every URL without what opens it", () => {
  const [url, next] = ["http://localhost/a?code=1", "http://localhost/b?tab=2&token=abc"];
  const message = `Navigation to "${url}" is interrupted by another navigation to "${next}"`;
  const { answer } = whyNotOpen(new Error(message), { word: "open", url });
  assert.equal(
    answer.refused,
    'The page is not open: Navigation to "http://localhost/a?code=hidden" is interrupted by another navigation to "http://localhost/b?tab=2&token=hidden"',
  );
});

test("The agent heard that no window opened, and not why.", () => {
  const tried = "No window opened for the person. Tried: Chromium on this computer.";
  const error = new Error(`${tried}\nChromium is not installed here.`);
  const request = { word: "open", url: "http://localhost/" } as const;
  const { answer } = whyNotOpen(Object.assign(error, { exitCode: 3 }), request);
  assert.match(String(answer.refused), /Tried: .* Chromium is not installed here\. .*--attach/);
  const { answer: short } = whyNotOpen(new Error("It closed.\nCall log:\n- a"), request);
  assert.equal(short.refused, "The page is not open: It closed.");
});
