import { spawn } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";

import { linesOf } from "./lines-of.ts";

interface Message {
  readonly id?: number;
  readonly method?: string;
  readonly sessionId?: string;
  readonly params?: {
    readonly targetInfo?: {
      readonly targetId: string;
      readonly url: string;
      readonly openerId?: string;
    };
  };
  readonly result?: { readonly targetId?: string };
}

const LATE_WINDOW_LIMIT_MS = 120_000;
const CLOSING_LIMIT_MS = 3000;

const [url = "", openingLimit = "", program = "", ...given] = process.argv.slice(2);
const browser = spawn(program, given, { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
const own = new Set<string>();
const asked = new Set<number | undefined>();
const opened = Promise.withResolvers<void>();
const answered = Promise.withResolvers<void>();
let isEnding = false;

const send = (method: string, params: object): boolean =>
  browser.stdin.write(`${JSON.stringify({ id: 0, method, params })}\n`);

function notePage({ id, params, result }: Message): void {
  const page = params?.targetInfo;
  if (page?.url === url) {
    own.add(page.targetId);
    clearTimeout(tooLate);
    clearTimeout(never);
    opened.resolve();
  } else if (page?.openerId !== undefined && own.has(page.openerId)) {
    own.add(page.targetId);
  } else if (asked.delete(id) && result?.targetId !== undefined) {
    own.add(result.targetId);
  }
  if (isEnding && asked.size === 0) {
    answered.resolve();
  }
}

async function passOn(): Promise<void> {
  for await (const line of linesOf(browser.stdout)) {
    process.stdout.write(`${line}\n`);
    if (asked.size > 0 || line.includes(url) || line.includes('"openerId"')) {
      notePage(JSON.parse(line));
    }
  }
}

function noteRequest(line: string): void {
  if (line.includes('"Target.createTarget"')) {
    const { id, method, sessionId }: Message = JSON.parse(line);
    if (method === "Target.createTarget" && sessionId === undefined) {
      asked.add(id);
    }
  }
}

const tooLate = setTimeout(() => {
  process.stdout.write(`${JSON.stringify({ method: "Window.isLate" })}\n`);
}, Number(openingLimit));
const never = setTimeout(() => {
  browser.kill();
  process.exit(0);
}, LATE_WINDOW_LIMIT_MS);
process.stdout.on("error", () => undefined);
browser.stdin.on("error", () => undefined);
browser.once("close", (code) => process.exit(own.size === 0 ? (code ?? 1) : 0));
send("Target.setDiscoverTargets", { discover: true });
void passOn();

for await (const line of linesOf(process.stdin)) {
  if (line.startsWith("+")) {
    own.add(line.slice(1));
  } else {
    noteRequest(line);
    browser.stdin.write(`${line}\n`);
  }
}
await opened.promise;
isEnding = true;
if (asked.size > 0) {
  await Promise.race([answered.promise, pause(CLOSING_LIMIT_MS)]);
}
for (const targetId of own) {
  send("Target.closeTarget", { targetId });
}
browser.stdin.end();
setTimeout(() => process.exit(0), CLOSING_LIMIT_MS);
