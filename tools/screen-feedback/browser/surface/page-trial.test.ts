import assert from "node:assert/strict";
import { test } from "node:test";

import type { FeedbackRequest } from "#core/generated/feedback-request.ts";

import { openPageTrial } from "./page-trial.ts";

function pageWith(theme: string) {
  const attributes = new Map([["data-theme", theme]]);
  const styles = new Map([["--gap", "4px"]]);
  const documentElement = {
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
    style: {
      getPropertyValue: (name: string) => styles.get(name) ?? "",
      setProperty: (name: string, value: string) => void styles.set(name, value),
    },
  };
  Object.assign(globalThis, { document: { documentElement } });
  return { attributes, styles };
}
const request = {
  values: {
    theme: { kind: "choice", css: "data-theme", start: "dark" },
    gap: { kind: "number", css: "--gap", start: 8, unit: "px" },
  },
} as unknown as FeedbackRequest;

test("the page gets back the values that it had before a trial", () => {
  const { attributes, styles } = pageWith("light");
  const trial = openPageTrial();
  trial.show(request, {});
  trial.show(request, { gap: 12 });
  assert.deepEqual([attributes.get("data-theme"), styles.get("--gap")], ["dark", "12px"]);
  trial.putBack();
  assert.deepEqual([attributes.get("data-theme"), styles.get("--gap")], ["light", "4px"]);
});

test("the end of a trial leaves a value that the page itself changed meanwhile", () => {
  const { attributes, styles } = pageWith("light");
  const trial = openPageTrial();
  trial.show(request, {});
  attributes.set("data-theme", "contrast");
  trial.putBack();
  assert.deepEqual([attributes.get("data-theme"), styles.get("--gap")], ["contrast", "4px"]);
});

test("a value that the page changed during a trial comes back after the next try", () => {
  const { attributes } = pageWith("light");
  const trial = openPageTrial();
  trial.show(request, {});
  attributes.set("data-theme", "contrast");
  trial.show(request, { theme: "dim" });
  assert.equal(attributes.get("data-theme"), "dim");
  trial.putBack();
  assert.equal(attributes.get("data-theme"), "contrast");
});
