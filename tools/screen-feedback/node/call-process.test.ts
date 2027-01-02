import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { callProcess, startProcess } from "./call-process.ts";
import { makeStore, storeIn } from "./find-store.ts";

const openFiles = "/proc/self/fd";
const onLinux = { skip: process.platform !== "linux", timeout: 20_000 };

function isOpenHere(path: string): boolean {
  return readdirSync(openFiles).some((file) => {
    try {
      return readlinkSync(join(openFiles, file)) === path;
    } catch {
      return false;
    }
  });
}

test(
  "A dev server held the file for errors of every session that it had started.",
  onLinux,
  async (t) => {
    const folder = mkdtempSync(join(tmpdir(), "start-"));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    const store = storeIn(join(folder, "state"));
    makeStore(store, folder);
    assert.equal(await startProcess(store), "ready");
    t.after(() => callProcess(store, { word: "close" }));
    assert.equal(isOpenHere(store.notes), false);
  },
);
