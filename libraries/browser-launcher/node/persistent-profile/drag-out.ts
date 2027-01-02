import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import type { PersistentProfile } from "../browser-adapter.ts";
import { persistentProfile } from "./local-chromium.ts";
import { openPersistentWindow } from "./open-window.ts";

const pictures = process.env["TRIAL_SCREEN"] ?? tmpdir();
const title = process.env["VERSION"] ?? "new";
const words = [
  "--no-sandbox",
  "--ozone-platform=x11",
  "--window-size=800,420",
  "--window-position=20,20",
];
const tell = (...all: unknown[]): boolean =>
  process.stdout.write(`PERSON ${title} ${all.map((one) => JSON.stringify(one)).join(" ")}\n`);
const shell = (script: string): string => {
  const { stdout, stderr } = spawnSync("sh", ["-c", script], { encoding: "utf8" });
  return `${stdout}${stderr}`.trim();
};
const shoot = (name: string): string =>
  shell(`import -window root ${pictures}/${title}-${name}.png`);

async function newTool() {
  const usual = persistentProfile(mkdtempSync(join(tmpdir(), "persistent-")));
  const profile: PersistentProfile = {
    ...usual,
    reachBrowser: (given, cleanUp) => usual.reachBrowser([...words, ...given], cleanUp),
  };
  const cleanUp = new AsyncDisposableStack();
  const browser = await openPersistentWindow(profile, cleanUp);
  const [context] = browser.contexts();
  const [page] = context?.pages() ?? [];
  if (!context || !page) {
    throw new Error("no window");
  }
  await page.goto("data:text/html,<title>of the tool</title><h1>A page of the tool");
  const session = await context.newCDPSession(page);
  const look = async (when: string): Promise<void> => {
    const { targetInfos } = await session.send("Target.getTargets");
    const pages = await Promise.all(
      targetInfos
        .filter(({ type }) => type === "page")
        .map(async ({ targetId, url }) => {
          const { windowId } = await session.send("Browser.getWindowForTarget", { targetId });
          return `${url.slice(0, 30)} in ${windowId}`;
        }),
    );
    tell(when, pages, "pages that the tool has", context.pages().length);
  };
  const processId = Number(readlinkSync(join(profile.folder, "SingletonLock")).split("-").at(-1));
  const endsWithin = async (ms: number): Promise<boolean> => {
    const deadline = Date.now() + ms;
    while (existsSync(`/proc/${processId}`) && Date.now() < deadline) {
      await pause(50);
    }
    return !existsSync(`/proc/${processId}`);
  };
  return { profile, processId, endsWithin, look, end: () => cleanUp.disposeAsync() };
}
const focus = "xdotool search --onlyvisible --name Chrom";

{
  const { end, endsWithin, look, processId } = await newTool();
  await pause(3000);
  tell(
    "keys",
    shell(`${focus} | head -1 | xargs xdotool windowfocus --sync; sleep 1; xdotool key ctrl+t`),
  );
  await pause(3000);
  await look("after Ctrl+T");
  shoot("1-two-tabs");
  const steps = Array.from(
    { length: 24 },
    (_, step) => `xdotool mousemove ${380 + step * 4} ${42 + step * 14}; sleep 0.05`,
  ).join("; ");
  tell(
    "drag",
    shell(
      `xdotool mousemove 380 42; sleep 0.5; xdotool mousedown 1; sleep 0.3; ${steps}; sleep 0.5; xdotool mouseup 1`,
    ),
  );
  await pause(3000);
  await look("after the drag");
  shoot("2-dragged-out");
  tell("keys", shell("xdotool key ctrl+t"));
  await pause(3000);
  await look("after Ctrl+T in the window that was made by the drag");
  shoot("3-tab-beside-it");
  await end();
  tell("DRAGGED the browser ended within 20 s after its tool", await endsWithin(20_000));
  shoot("4-after-the-tool");
  shell(`kill -9 ${processId}`);
  await pause(1000);
}
{
  const { profile, end, endsWithin, look, processId } = await newTool();
  await pause(3000);
  tell(
    "keys",
    shell(`${focus} | head -1 | xargs xdotool windowfocus --sync; sleep 1; xdotool key ctrl+n`),
  );
  await pause(3000);
  await look("after Ctrl+N");
  await end();
  tell("CTRL+N the browser ended within 20 s after its tool", await endsWithin(20_000));
  const [port] = readFileSync(join(profile.folder, "DevToolsActivePort"), "utf8").split("\n");
  const answer = await fetch(`http://127.0.0.1:${port}/json/version`).then(
    (one) => one.status,
    () => "refused",
  );
  tell("CTRL+N its port answers", answer);
  shoot("5-window-of-the-person");
  tell(
    "keys",
    shell(
      `${focus} | head -1 | xargs xdotool windowfocus --sync; sleep 1; xdotool key ctrl+shift+w`,
    ),
  );
  tell(
    "CTRL+N the browser ended within 20 s after the person closed that window",
    await endsWithin(20_000),
  );
  const closed = await fetch(`http://127.0.0.1:${port}/json/version`).then(
    (one) => one.status,
    () => "refused",
  );
  tell("CTRL+N its port then", closed);
  shell(`kill -9 ${processId}`);
}
process.exit(0);
