import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, closeSync, globSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

import { linesOf } from "./lines-of.ts";
import { isBrowserRunning, readLockHolder } from "./running-browser.ts";
import { profileDirectory } from "./session-cookies.ts";

const ASKED_EVERY_MS = 20;
const PROFILE_IN_USE = 21;
const ONLY_THIS_ACCOUNT = 0o700;

const [program = "", folder = "", ...words] = process.argv.slice(2);
const log = join(folder, "start.log");
const portFile = join(folder, "DevToolsActivePort");
let takenBy: number | undefined;
let hasForgotten = false;

function forgetLastRun(): void {
  rmSync(portFile, { force: true });
  const inProfile = join(folder, profileDirectory);
  for (const kept of globSync("Sessions*", { cwd: inProfile })) {
    rmSync(join(inProfile, kept), { recursive: true, force: true });
  }
}

function startBrowser(): ChildProcess {
  mkdirSync(folder, { recursive: true, mode: ONLY_THIS_ACCOUNT });
  chmodSync(folder, ONLY_THIS_ACCOUNT);
  hasForgotten = !isBrowserRunning(folder);
  if (hasForgotten) {
    forgetLastRun();
  }
  const given = [`--user-data-dir=${folder}`, "--remote-debugging-port=0", ...words];
  const output = openSync(log, "w");
  const started = spawn(program, given, { detached: true, stdio: ["ignore", "ignore", output] });
  closeSync(output);
  return started.once("exit", () => {
    takenBy = readLockHolder(folder);
  });
}

async function connect(): Promise<WebSocket> {
  const [port, path] = readFileSync(portFile, "utf8").split("\n");
  const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  return new Promise((resolve, reject) => {
    socket.onopen = () => resolve(socket);
    socket.onerror = reject;
  });
}

async function startAgain(withLastPages: ChildProcess): Promise<ChildProcess> {
  const ended = once(withLastPages, "exit");
  withLastPages.kill("SIGKILL");
  await ended;
  return startBrowser();
}

function giveUp({ exitCode, signalCode }: ChildProcess): never {
  process.stderr.write(readFileSync(log, "utf8"));
  const hasLostToAnother = exitCode === PROFILE_IN_USE || signalCode === "SIGKILL";
  process.exit(hasLostToAnother ? 1 : 0);
}

function nextStep({ pid, exitCode, signalCode }: ChildProcess) {
  const hasHandedOver = exitCode === 0;
  const withOurWindow = hasHandedOver ? takenBy : pid;
  if (withOurWindow !== undefined && withOurWindow === readLockHolder(folder)) {
    return hasHandedOver || hasForgotten ? "connect" : "forget the last pages";
  }
  if (hasHandedOver) {
    return "start";
  }
  return exitCode === null && signalCode === null ? "wait" : "give up";
}

async function reachBrowser(): Promise<WebSocket> {
  for (let started = startBrowser(); ; await pause(ASKED_EVERY_MS)) {
    const step = nextStep(started);
    if (step === "connect") {
      const socket = await connect().catch(() => undefined);
      if (socket) {
        return socket;
      }
    } else if (step === "start") {
      started = startBrowser();
    } else if (step === "forget the last pages") {
      started = await startAgain(started);
    } else if (step === "give up") {
      giveUp(started);
    }
  }
}

const socket = await reachBrowser();
socket.onclose = () => process.exit(1);
socket.onmessage = ({ data }) => process.stdout.write(`${data}\n`);
for await (const line of linesOf(process.stdin)) {
  socket.send(line);
}
socket.onclose = () => process.exit(0);
socket.close();
