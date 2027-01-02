import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";

import { saveFile } from "./save-file.ts";

const content = new Blob(["colors"]);
afterEach(() => {
  mock.restoreAll();
  for (const name of ["document", "showSaveFilePicker"]) {
    Reflect.deleteProperty(globalThis, name);
  }
});

function pageWhosePickerFails(name: string) {
  const saved: string[] = [];
  const link = {
    download: "",
    setAttribute(attribute: string, value: string): void {
      Reflect.set(link, attribute, value);
    },
    append: () => undefined,
    click: () => void saved.push(link.download),
  };
  mock.method(globalThis, "setTimeout", () => 0);
  Object.assign(globalThis, {
    document: { createElement: () => link },
    showSaveFilePicker: () => Promise.reject(new DOMException("No.", name)),
  });
  return saved;
}

test("a file is downloaded where a page in a frame may not ask for a place", async () => {
  const saved = pageWhosePickerFails("SecurityError");
  assert.equal(await saveFile("theme.json", content), true);
  assert.deepEqual(saved, ["theme.json"]);
});

test("a file is not downloaded after the person closed the choice of a place", async () => {
  const saved = pageWhosePickerFails("AbortError");
  assert.equal(await saveFile("theme.json", content), false);
  assert.deepEqual(saved, []);
});
