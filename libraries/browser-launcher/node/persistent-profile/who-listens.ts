import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { findWindows } from "../browsers/windows-host/launcher.ts";

const say = (...words: readonly unknown[]): void =>
  void process.stdout.write(`${words.map(String).join(" ")}\n`);

const [title = "", root = "", settings = "{}"] = process.argv.slice(2);
const home = mkdtempSync(join(tmpdir(), "listens-"));
mkdirSync(join(home, "toolbox"));
writeFileSync(
  join(home, "toolbox", "settings.json"),
  JSON.stringify({ format: "settings", version: 1, settings: JSON.parse(settings) }),
);
process.env["XDG_CONFIG_HOME"] = home;

const windows = findWindows();
function listWindows(): string[] {
  const script =
    'Get-NetTCPConnection -State Listen | ForEach-Object { "$((Get-Process -Id $_.OwningProcess).ProcessName) on Windows $($_.LocalAddress):$($_.LocalPort)" }';
  return execFileSync(windows.powershell, ["-NoProfile", "-Command", script], {
    encoding: "utf8",
    cwd: windows.home,
  }).split(/\r?\n/);
}
const listLinux = (): string[] =>
  execFileSync("ss", ["-ltnpH"], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.replaceAll(/\s+/g, " "))
    .map((line) => {
      const [, , , address = "", , who = ""] = line.split(" ");
      return `${/"([^"]+)"/.exec(who)?.[1] ?? "?"} on Linux ${address}`;
    });
const list = (): string[] =>
  [...(process.platform === "linux" ? listLinux() : []), ...listWindows()].filter((line) =>
    /chrom|node|MainThread/i.test(line),
  );

const before = new Set(list());
const { startHeadedBrowser } = await import(
  pathToFileURL(join(root, "libraries/browser-launcher/node/headed-browser.ts")).href
);
const cleanUp = new AsyncDisposableStack();
try {
  const opened = await startHeadedBrowser(cleanUp);
  const browser = opened.browser ?? opened;
  say(
    "LISTENS",
    JSON.stringify({
      title,
      browser: browser.version(),
      name: opened.name,
      listeners: list().filter((line) => !before.has(line)),
    }),
  );
} catch (error) {
  say("LISTENS", title, "did not open:", (error as Error).message);
  await pause(4000);
  const script =
    'Get-CimInstance Win32_Process | Where-Object { $_.Name -eq "chrome.exe" -and $_.CommandLine -notlike "*--type=*" } | ForEach-Object { "$($_.ProcessId) parent $($_.ParentProcessId) $($_.CommandLine)" }';
  say(
    "LISTENS afterwards",
    JSON.stringify(list().filter((line) => !before.has(line))),
    execFileSync(windows.powershell, ["-NoProfile", "-Command", script], {
      encoding: "utf8",
      cwd: windows.home,
    }),
  );
}
await cleanUp.disposeAsync();
process.exit(0);
