import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { profileWithoutScreen } from "./fixtures/persistent-tool.ts";
import { openPersistentWindow } from "./open-window.ts";

const say = (...words: readonly unknown[]): void =>
  void process.stdout.write(`${words.map(String).join(" ")}\n`);

const browser = process.argv[2] ?? "local-chromium";
const scratch = mkdtempSync(join(tmpdir(), "persistent-"));
const secrets = {
  cookie: "cookieSecret7f3a",
  storage: "storageSecret9b1c",
  database: "databaseSecret2e5d",
};
const page = createServer((_, response) => {
  response.setHeader("content-type", "text/html");
  response.setHeader("set-cookie", `token=${secrets.cookie}; Max-Age=86400`);
  response.end("<title>A site</title>");
});
await once(page.listen(0, "127.0.0.1"), "listening");
const profile = await profileWithoutScreen(browser, join(scratch, "1"));
const cleanUp = new AsyncDisposableStack();
const window = await openPersistentWindow(profile, cleanUp);
const [tab] = window.contexts()[0]?.pages() ?? [];
await tab?.goto(`http://app.site.localhost:${(page.address() as AddressInfo).port}/`);
await tab?.evaluate(async ({ storage, database }) => {
  localStorage.setItem("token", storage);
  const opening = indexedDB.open("token", 1);
  opening.onupgradeneeded = () => void opening.result.createObjectStore("all");
  await new Promise((resolve) => {
    opening.onsuccess = resolve;
  });
  const change = opening.result.transaction("all", "readwrite");
  change.objectStore("all").put(database, "token");
  await new Promise((resolve) => {
    change.oncomplete = resolve;
  });
  opening.result.close();
}, secrets);
await pause(35_000);
await cleanUp.disposeAsync();
await pause(8000);
const files = readdirSync(profile.folder, { recursive: true, withFileTypes: true })
  .filter((one) => one.isFile())
  .map((one) => join(one.parentPath, one.name));
for (const [what, secret] of Object.entries(secrets)) {
  const [plain, wide] = [Buffer.from(secret, "latin1"), Buffer.from(secret, "utf16le")];
  const found = files.filter((file) => {
    try {
      const content = readFileSync(file);
      return content.includes(plain) || content.includes(wide);
    } catch (error) {
      say("NOT READ", relative(profile.folder, file), (error as Error).message);
      return false;
    }
  });
  say(
    "OPEN",
    browser,
    what,
    found.length,
    JSON.stringify(found.map((file) => relative(profile.folder, file))),
  );
}
const names = files
  .filter((file) => /Cookies$/.test(file))
  .map(
    (file) =>
      `${relative(profile.folder, file)} names the cookie: ${readFileSync(file).includes("token")}`,
  );
say("CONTROL", JSON.stringify(names));
page.close();
page.closeAllConnections();
rmSync(scratch, { recursive: true, force: true, maxRetries: 50 });
process.exit(0);
