import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { watchFolder } from "./watch-folder.ts";

const limit = { timeout: 5000 };

test("A folder that was deleted while it was looked for ended the session.", limit, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "watch-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, "settings");
  mkdirSync(folder);
  const { watch } = fs;
  const deleting = t.mock.method(fs, "watch", (...given: Parameters<typeof watch>) => {
    deleting.mock.restore();
    syncBuiltinESMExports();
    rmSync(folder, { recursive: true });
    return watch(...given);
  });
  syncBuiltinESMExports();
  await using cleanUp = new AsyncDisposableStack();
  const { promise: hasChanged, resolve: changed } = Promise.withResolvers<void>();
  watchFolder({ folder, isWanted: (name) => name === "settings.json", changed }, cleanUp);
  mkdirSync(folder);
  writeFileSync(join(folder, "settings.json"), "{}");
  await hasChanged;
  assert.equal(deleting.mock.callCount(), 1);
});
