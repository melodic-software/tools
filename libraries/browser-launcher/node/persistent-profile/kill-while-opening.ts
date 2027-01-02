import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { lstatSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { findWindows } from "../browsers/windows-host/launcher.ts";
import { profileWithoutScreen } from "./fixtures/persistent-tool.ts";

const say = (...words: readonly unknown[]): void =>
  void process.stdout.write(`${words.map(String).join(" ")}\n`);

const browser = process.argv[2] ?? "local-chromium";
const rounds = Number(process.argv[3] ?? 24);
const [from, to] = [Number(process.argv[4] ?? 0), Number(process.argv[5] ?? 1.1)];
const patienceSeconds = Number(process.argv[6] ?? 130);
const scratch = mkdtempSync(join(tmpdir(), "persistent-"));
const tool = join(import.meta.dirname, "fixtures", "persistent-tool.ts");
const isWindows = process.platform === "win32";

const isLocked = (folder: string): boolean =>
  ["SingletonLock", "lockfile"].some((lock) =>
    lstatSync(join(folder, lock), { throwIfNoEntry: false }),
  );
function processesOf(folder: string): string[] {
  const asked = isWindows
    ? spawnSync(
        findWindows().powershell,
        [
          "-NoProfile",
          "-Command",
          `Get-CimInstance Win32_Process | Where-Object { "$($_.CommandLine)".Contains('${folder}') -and $_.ProcessId -ne $PID } | ForEach-Object { "$($_.ProcessId) $($_.Name)" }`,
        ],
        { encoding: "utf8" },
      )
    : spawnSync("pgrep", ["-af", "--", folder], { encoding: "utf8" });
  return asked.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.slice(0, 100));
}
const start = (parent: string) =>
  spawn(process.execPath, [tool, browser, parent], { stdio: ["ignore", "pipe", "inherit"] });
async function untilFree(folder: string, seconds: number): Promise<number | undefined> {
  const begin = Date.now();
  while (Date.now() - begin < seconds * 1000) {
    if (!isLocked(folder) && processesOf(folder).length === 0) {
      return Date.now() - begin;
    }
    await pause(200);
  }
  return undefined;
}

const first = join(scratch, "whole");
const begin = performance.now();
const whole = start(first);
await once(whole.stdout, "data");
const openingMs = performance.now() - begin;
whole.kill("SIGKILL");
const folderOf = async (parent: string): Promise<string> =>
  (await profileWithoutScreen(browser, parent)).folder;
say(
  "KILL",
  browser,
  "a whole opening takes",
  Math.round(openingMs),
  "ms; free after",
  await untilFree(await folderOf(first), patienceSeconds),
);
let left = 0;
for (let round = 0; round < rounds; round += 1) {
  const parent = join(scratch, String(round));
  const folder = await folderOf(parent);
  const child = start(parent);
  const afterMs = Math.round(openingMs * (from + ((to - from) * (round + 0.5)) / rounds));
  await pause(afterMs);
  const wasLocked = isLocked(folder);
  child.kill("SIGKILL");
  let seen = wasLocked;
  for (let look = 0; look < 50 && !seen; look += 1) {
    await pause(100);
    seen = isLocked(folder);
  }
  const freeMs = await untilFree(folder, patienceSeconds);
  if (freeMs === undefined) {
    left += 1;
  }
  say(
    "KILL",
    JSON.stringify({
      round,
      afterMs,
      hadStarted: wasLocked,
      startedLater: seen && !wasLocked,
      freeMs: freeMs ?? "never",
      left: freeMs === undefined ? processesOf(folder) : [],
    }),
  );
}
say(`KILL ${browser} STAYED OPEN ${left} of ${rounds}`);
rmSync(scratch, { recursive: true, force: true, maxRetries: 50 });
process.exit(left === 0 ? 0 : 1);
