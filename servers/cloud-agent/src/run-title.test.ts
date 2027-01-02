import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildTaskInputs, MAX_TITLE_CHARS } from "./dispatch-context.ts";
import { CloudAgentError } from "./errors.ts";

describe("title of a run", () => {
  it("is sent without the spaces around it, up to the limit", () => {
    const longest = "a".repeat(MAX_TITLE_CHARS);
    assert.deepEqual(buildTaskInputs({ title: ` ${longest} `, task: "Look around" }), {
      task_title: longest,
      task_instructions: "Look around",
    });
  });

  it("is refused when it is empty, too long or more than one line", () => {
    for (const title of ["", "  ", "a".repeat(MAX_TITLE_CHARS + 1), "Find all\ndead links"]) {
      assert.throws(
        () => buildTaskInputs({ title, task: "Look around" }),
        (error) => error instanceof CloudAgentError && error.code === "USAGE",
        JSON.stringify(title),
      );
    }
  });
});
