import assert from "node:assert/strict";
import { test } from "node:test";

import { ownScript } from "./own-script.ts";

test("An image with the name currentScript told the launcher where the tool is.", () => {
  const Script = class {
    src = "https://example.org/launcher.js";
    dataset = { repository: "example/app" };
  };
  Object.assign(globalThis, {
    HTMLScriptElement: Script,
    document: { currentScript: new Script() },
  });
  assert.deepEqual(ownScript(), {
    src: "https://example.org/launcher.js",
    tag: { repository: "example/app" },
  });
  const image = { src: "https://example.org/other.js", dataset: {} };
  Object.assign(globalThis, { document: { currentScript: image } });
  assert.equal(ownScript(), undefined);
});
