import assert from "node:assert/strict";
import test from "node:test";

import { assert as always, property, string } from "fast-check";

import { messageWithoutContent } from "./page-error.ts";

test("no text that the page read as JSON is in the message of its error", async () => {
  await always(
    property(string({ minLength: 1, unit: "binary" }), (text) => {
      const answer = `{"name":"${text}<private>`;
      let said = "";
      try {
        JSON.parse(answer);
      } catch (error) {
        said = `${String(error)}\n    at read (http://localhost/app.js?key=1:2:3)`;
      }
      const told = messageWithoutContent(said);
      assert.match(told, /^SyntaxError: /);
      assert.doesNotMatch(told, /private|name|app\.js/);
    }),
  );
});

test("An address without a host kept what its query said.", () => {
  const said = [
    "Error: GET /login?code=482913 failed (401)",
    "Error: api?session=hunter2 and /cb#access_token=abc failed",
    "Error: is it there, and/or why?",
  ];
  assert.deepEqual(said.map(messageWithoutContent), [
    "Error: GET /login failed (401)",
    "Error: api and /cb#access_token=… failed",
    "Error: is it there, and/or why?",
  ]);
});

test("A very long message without a pause took the tool many seconds.", () => {
  const begun = performance.now();
  assert.equal(messageWithoutContent("ab ".repeat(1_000_000)).length, 300);
  assert.ok(messageWithoutContent("x".repeat(1_000_000)).length <= 300);
  assert.ok(performance.now() - begun < 2_000);
});

test("the message of an error keeps what tells the cause", () => {
  const said = [
    "TypeError: Cannot read properties of undefined (reading 'map')\n    at draw (app.js:1:2)",
    'Error: "Tern" was refused by http://localhost:5173/ships?token=abc (500)',
    "Error: cannot connect to wss://anna:pw@localhost/live?session=hunter2",
  ];
  assert.deepEqual(said.map(messageWithoutContent), [
    "TypeError: Cannot read properties of undefined (reading 'map')",
    'Error: "…" was refused by http://localhost:5173/ships (500)',
    "Error: cannot connect to wss://localhost/live",
  ]);
});
