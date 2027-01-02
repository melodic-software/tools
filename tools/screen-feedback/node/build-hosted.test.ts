import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("A callout that no hosted page can show passed the check of the build.", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "hosted-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const callouts = join(folder, "hints.json");
  writeFileSync(callouts, JSON.stringify([{ selector: "#buy", frame: "#shop", text: "Wider" }]));
  const words = [join(folder, "screen-feedback.js"), "--callouts", callouts];
  const { status, stderr } = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "build-hosted.ts"), ...words],
    { encoding: "utf8" },
  );
  assert.equal(status, 1);
  assert.match(stderr, /A callout in the frame "#shop" needs the window of an agent/);
});
