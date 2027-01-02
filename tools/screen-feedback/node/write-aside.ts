import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

import { NotSet } from "../core/open-settings.ts";

export function textIn(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

export const behindLinks = (path: string): string => (existsSync(path) ? realpathSync(path) : path);

const waitMilliseconds = 10;
const mostWaits = 200;
function begin(written: string): void {
  for (let waits = 0; ; waits += 1) {
    try {
      writeFileSync(written, "", { flag: "wx" });
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }
      if (waits === mostWaits) {
        throw new NotSet(`${written} is left from a program that was stopped. Delete it first.`);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMilliseconds);
    }
  }
}

const onlyOwner = 0o600;
export function writeAside(path: string, textNow: () => string | undefined): boolean {
  const written = `${path}.new`;
  mkdirSync(dirname(path), { recursive: true });
  begin(written);
  try {
    const text = textNow();
    if (text === undefined) {
      rmSync(written, { force: true });
      return false;
    }
    const before = statSync(path, { throwIfNoEntry: false });
    if (before) {
      chmodSync(written, onlyOwner);
    }
    writeFileSync(written, text);
    if (before) {
      chmodSync(written, before.mode);
    }
    renameSync(written, path);
    return true;
  } catch (error) {
    rmSync(written, { force: true });
    throw error;
  }
}
