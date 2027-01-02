import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, existsSync, openSync, readFileSync, rmSync } from "node:fs";
import { type IncomingMessage, request as send } from "node:http";
import { join } from "node:path";
import { createInterface } from "node:readline";

import type { Seen } from "../core/contracts.ts";
import type { Store } from "./find-store.ts";
import { isHeld } from "./holders.ts";
import type { Started } from "./process.ts";
import type { Request } from "./requests.ts";
import type { Response, ResponseLine } from "./responses.ts";

export type Absent = "never started" | "died";

async function readLines(
  incoming: IncomingMessage,
  show: (seen: Seen) => void,
): Promise<Response | Absent> {
  for await (const text of createInterface({ input: incoming })) {
    const line = JSON.parse(text) as ResponseLine;
    if (!("seen" in line)) {
      return line;
    }
    show(line.seen);
  }
  return "died";
}

export async function callProcess(
  { socket }: Store,
  request: Request,
  show: (seen: Seen) => void = () => undefined,
): Promise<Response | Absent> {
  if (!existsSync(socket)) {
    return "never started";
  }
  const call = Promise.withResolvers<Response | Absent>();
  const outgoing = send({ socketPath: socket, method: "POST" }, (incoming) => {
    readLines(incoming, show).then(call.resolve, () => call.resolve("died"));
  });
  outgoing.once("error", ({ code }: NodeJS.ErrnoException) =>
    call.resolve(code === "ENOENT" ? "never started" : "died"),
  );
  outgoing.end(JSON.stringify(request));
  return call.promise;
}

/** Keeps an open session from ending while no page is open. */
export async function holdSession({ socket }: Store): Promise<Disposable> {
  const holding = send({ socketPath: socket });
  holding.end();
  const [response] = (await once(holding, "response")) as [IncomingMessage];
  if (response.statusCode !== isHeld) {
    holding.destroy();
    throw new Error(
      "The session that is open here was started by another version. Run screen-feedback close, and start this again.",
    );
  }
  response.on("error", () => undefined).resume();
  return { [Symbol.dispose]: () => void holding.destroy() };
}

const lineOfError = /^(?:Uncaught )?\w*Error(?: \[\w+\])?: (.+)$/m;

const notStarted = (cause: string, notes: string): Error =>
  new Error(
    `The session did not start: ${cause.replace(/[.:]?$/, ".")} The whole error is in "${notes}".`,
  );

export async function startProcess({
  folder,
  notes,
}: Store): Promise<Exclude<Started, { failed: string }>> {
  rmSync(notes, { force: true });
  const errors = openSync(notes, "a", 0o600);
  const child = spawn(process.execPath, [join(import.meta.dirname, "process.ts"), folder], {
    cwd: folder,
    detached: true,
    stdio: ["ignore", errors, errors, "ipc"],
  });
  closeSync(errors);
  const started = Promise.withResolvers<Started>();
  child.once("message", (told) => started.resolve(told as Started));
  child.once("error", started.reject);
  const ended = (): void => {
    const [, cause = "its program ended"] = lineOfError.exec(readFileSync(notes, "utf8")) ?? [];
    started.reject(notStarted(cause, notes));
  };
  child.once("exit", ended);
  const told = await started.promise;
  child.off("exit", ended);
  child.unref();
  if (typeof told === "object") {
    throw notStarted(told.failed, notes);
  }
  return told;
}
