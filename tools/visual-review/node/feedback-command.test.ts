import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { preloadScreenFeedback } from "@melodic-software/screen-feedback/http-handler.ts";

import { requestFor } from "./ask-for-answers.ts";
import { ask } from "./feedback-command.ts";
import { makeFolders } from "./fixtures/two-folders.ts";

const command = fileURLToPath(import.meta.resolve("@melodic-software/screen-feedback/command.ts"));
const page = "http://127.0.0.1/";
const requestAbout = (picture: string) =>
  requestFor(
    {
      title: "Door",
      isCompared: true,
      changes: [{ picture, title: picture, words: "", pairs: [] }],
    },
    "",
  );

async function tell(...words: readonly string[]) {
  const { stdout } = await promisify(execFile)(process.execPath, [command, ...words]);
  return JSON.parse(stdout);
}

test("a review that came back after another one was not asked about again", async () => {
  await using cleanUp = new AsyncDisposableStack();
  const { folder } = makeFolders(cleanUp);
  const usual = process.cwd();
  cleanUp.defer(() => process.chdir(usual));
  process.chdir(folder);
  process.env["XDG_CONFIG_HOME"] = join(folder, "config");
  process.env["XDG_STATE_HOME"] = join(folder, "state");
  cleanUp.use(await preloadScreenFeedback(folder));
  cleanUp.defer(async () => void (await tell("close")));
  const [door, gate] = [requestAbout("door"), requestAbout("gate")];
  const asked = async () => {
    const { requests } = await tell("comments");
    return requests.map(({ id, isReplaced = false }: Record<string, unknown>) => [id, isReplaced]);
  };

  await ask(page, door);
  await ask(page, door);
  assert.deepEqual(await asked(), [[door.id, false]], "the open one is asked once");
  await ask(page, gate);
  await ask(page, door);
  await ask(page, door);
  assert.deepEqual(await asked(), [
    [door.id, true],
    [gate.id, true],
    [door.id, false],
  ]);
});
