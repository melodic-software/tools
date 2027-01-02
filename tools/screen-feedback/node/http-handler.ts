import { once } from "node:events";
import { connect, type Socket } from "node:net";

import type { Answers } from "@melodic-software/local-web-server";

import { bundle, type Kind } from "./bundle.ts";
import { holdSession, startProcess } from "./call-process.ts";
import { findStore, makeStore, type Store } from "./find-store.ts";

export const scriptOfTool = "/screen-feedback/tool.js";

function partsFor(folder: string) {
  const store = findStore(folder);
  const scripts = new Map<string, Promise<string>>();
  let starting: Promise<unknown> | undefined;

  async function reach(): Promise<Socket> {
    try {
      return await connectTo(store);
    } catch {
      makeStore(store, folder);
      starting ??= startProcess(store).finally(() => {
        starting = undefined;
      });
      await starting;
      return connectTo(store);
    }
  }
  async function scriptOf(entry: string, kind?: Kind): Promise<Response> {
    const script = scripts.get(entry) ?? bundle(entry, kind);
    scripts.set(entry, script);
    script.catch(() => scripts.delete(entry));
    return new Response(await script, { headers: { "content-type": "text/javascript" } });
  }
  const tool = (): Promise<Response> => scriptOf("served.ts");
  const screenshot = (): Promise<Response> => scriptOf("picture/screenshot.ts", { isModule: true });
  const answers: Answers = {
    [`GET ${scriptOfTool}`]: tool,
    "GET /screen-feedback/screenshot.js": screenshot,
    "WEBSOCKET /screen-feedback/session": reach,
  };
  return {
    answers,
    async preload(): Promise<Disposable> {
      await Promise.all([tool(), screenshot()]);
      (await reach()).destroy();
      return holdSession(store);
    },
  };
}

export const screenFeedback = (folder: string): Answers => partsFor(folder).answers;

export async function preloadScreenFeedback(
  folder: string,
): Promise<Disposable & { readonly answers: Answers }> {
  const { answers, preload } = partsFor(folder);
  const held = await preload();
  return { answers, [Symbol.dispose]: () => held[Symbol.dispose]() };
}

async function connectTo({ socket }: Store): Promise<Socket> {
  const connection = connect(socket);
  await once(connection, "connect");
  return connection;
}
