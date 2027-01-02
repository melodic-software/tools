import assert from "node:assert/strict";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";

import { linesOf } from "./lines-of.ts";
import { connectToOwnPages } from "./own-pages.ts";

const url = "data:,the-window";

function pretendBrowser() {
  const [stdin, stdout] = [new PassThrough(), new PassThrough()];
  const say = (message: object): boolean =>
    stdout.writable && stdout.write(`${JSON.stringify(message)}\n`);
  const windowOf = new Map<string, number>();
  const taken = new EventEmitter();
  const answers: Record<string, (params: { readonly targetId: string }) => object> = {
    "Browser.getVersion": () => ({ product: "Chrome/161.0.0.0", userAgent: "", revision: "" }),
    "Browser.getWindowForTarget": ({ targetId }) => ({ windowId: windowOf.get(targetId) }),
    "Target.attachToTarget": ({ targetId }) => {
      taken.emit(targetId);
      return {};
    },
  };
  void (async () => {
    for await (const line of linesOf(stdin)) {
      if (!line.startsWith("+")) {
        const { id, method, params } = JSON.parse(line);
        say({ id, result: answers[method]?.(params) ?? {} });
      }
    }
  })();
  return {
    holder: { stdin, stdout } as unknown as ChildProcessWithoutNullStreams,
    close: () => stdout.end(),
    taken,
    windowOf,
    openTab(targetId: string, windowId: number, address = "about:blank"): void {
      windowOf.set(targetId, windowId);
      const opened = { targetId, type: "page", url: address };
      say({ method: "Target.targetCreated", params: { targetInfo: opened } });
    },
  };
}

test("A browser that closed while Playwright connected kept the tool waiting.", {
  timeout: 10_000,
}, async () => {
  const { holder, openTab, close } = pretendBrowser();
  openTab("first", 1, url);
  close();
  await assert.rejects(connectToOwnPages(holder, url), /closed/);
});

test("A tab stayed when the person opened it beside one that they had dragged out of the window.", {
  timeout: 10_000,
}, async () => {
  const { holder, openTab, close, taken, windowOf } = pretendBrowser();
  openTab("first", 1, url);
  await connectToOwnPages(holder, url);
  openTab("dragged", 1);
  await once(taken, "dragged");
  windowOf.set("dragged", 2);

  let isPersonsTaken = false;
  taken.once("in a window of the person", () => {
    isPersonsTaken = true;
  });
  openTab("in a window of the person", 3);
  openTab("beside the dragged one", 2);
  await once(taken, "beside the dragged one");
  assert.ok(!isPersonsTaken);
  close();
});
