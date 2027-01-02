import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

const command = join(import.meta.dirname, "screen-feedback.ts");

test("Letters that steer a terminal or that nobody sees were printed as they came.", () => {
  const word = "\u{9b}31m \u{202e}deific \u{2028} \u{e0041} \u{7f}";
  const { stdout, status } = spawnSync(process.execPath, [command, word], { encoding: "utf8" });
  assert.equal(status, 2);
  assert.match(stdout, /^[\x20-\x7e]+\n$/);
  assert.equal(JSON.parse(stdout).refused, `There is no "${word}". Run: screen-feedback --help`);
});
