import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { profileWithoutScreen } from "./fixtures/persistent-tool.ts";
import { openPersistentWindow } from "./open-window.ts";

const say = (...words: readonly unknown[]): void =>
  void process.stdout.write(`${words.map(String).join(" ")}\n`);
const isBeside = process.argv[2] === "beside";
const stages = join(tmpdir(), "stages.txt");
process.env["REACH_STAGES"] = stages;
if (isBeside) {
  const ordinary = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  spawn(ordinary, ["about:blank"], { detached: true, stdio: "ignore" }).unref();
  await pause(20_000);
}
const scratch = mkdtempSync(join(tmpdir(), "persistent-"));
for (const start of [1, 2, 3]) {
  const profile = await profileWithoutScreen("windows-chrome", join(scratch, String(start)));
  const cleanUp = new AsyncDisposableStack();
  rmSync(stages, { force: true });
  const begin = Date.now();
  const answer = await openPersistentWindow(profile, cleanUp, 110_000).then(
    () => "answered",
    (error: Error) => error.message,
  );
  const tookMs = Date.now() - begin;
  const reached = readFileSync(stages, "utf8")
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(" "))
    .map(([at, ...name]) => `${name.join(" ")} ${Number(at) - begin}`);
  say("FIRST", JSON.stringify({ start, isBeside, tookMs, answer, reached }));
  await cleanUp.disposeAsync();
}
process.exit(0);
