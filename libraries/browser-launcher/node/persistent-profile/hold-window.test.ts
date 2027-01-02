import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { linesOf } from "./lines-of.ts";

const url = "data:,the-window";
const holder = fileURLToPath(import.meta.resolve("./hold-window.ts"));

const slowBrowser = `
import { createInterface } from "node:readline";
const say = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const open = (targetInfo) => say({ method: "Target.targetCreated", params: { targetInfo } });
open({ targetId: "window", type: "page", url: ${JSON.stringify(url)} });
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (method === "Target.createTarget") {
    setTimeout(() => say({ id, result: { targetId: "asked for" } }), 300);
  } else if (method === "Page.navigate") {
    open({ targetId: "opened by the page", openerId: "window", type: "page", url: "about:blank" });
  } else if (method === "Target.closeTarget") {
    process.stderr.write(params.targetId + "\\n");
  }
}`;

test("A page stayed when its tool was killed while the page opened.", {
  timeout: 20_000,
}, async () => {
  const browser = ["--input-type=module", "--eval", slowBrowser];
  const held = spawn(process.execPath, [holder, url, "10000", process.execPath, ...browser]);
  await once(held.stdout, "data");
  held.stdin.write(`${JSON.stringify({ id: 1, method: "Page.navigate", params: {} })}\n`);
  held.stdin.end(`${JSON.stringify({ id: 2, method: "Target.createTarget", params: {} })}\n`);
  const closed = new Set<string>();
  for await (const line of linesOf(held.stderr)) {
    closed.add(line);
  }
  assert.deepEqual(closed, new Set(["asked for", "opened by the page", "window"]));
});
