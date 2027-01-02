import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { intake } from "../browser/deliveries/intake.ts";
import { withKind } from "../core/comment-kind.ts";
import { comment, id, snapshot, target } from "../core/fixtures/conversation.ts";
import { withValueChanges } from "../core/value-changes.ts";
import { type SmallService, smallService } from "./fixtures/small-service.ts";

const { fetch } = globalThis;
let service: SmallService;
let errors: string[] = [];
beforeEach(() => {
  service = smallService();
  errors = [];
  globalThis.reportError = (error: Error) => void errors.push(error.message);
  globalThis.fetch = async (_, init) => {
    const answer = service.answer(String(init?.body));
    if (!answer) {
      throw new TypeError("The network failed.");
    }
    return new Response(answer.body, answer);
  };
});
afterEach(() => {
  globalThis.fetch = fetch;
});

const seenAt = (data: object, more = {}) =>
  comment(1, "Too slow", {
    target: [{ ...target(31), state: { ...snapshot(50, { pageState: stored(data) }), ...more } }],
  });
const stored = (data: object) => ({ description: "Lap 2", data: JSON.stringify(data) });
const attachments = [
  { filename: "picture-1.png", mimeType: "image/png", bytesBase64: "iVBORw0KGgoAAAAN" },
];
function deliveryWith({ pictures = 0 } = {}) {
  const parted = new Set<string>();
  const delivery = intake(
    {
      endpoint: "https://example.org/v1/intake?key=3f9",
      repository: "example/app",
      kind: "new-issue",
    },
    { attach: async () => ({ attachments: attachments.slice(0, pictures), leftOut: 0 }), parted },
  );
  return { delivery, parted };
}
const came = () =>
  service.entries.map(({ id: name, message, pageState }) => [name.slice(36), message, pageState]);

test("the state comes as the log has it", async () => {
  const { delivery } = deliveryWith();
  const second = { lap: 2, cars: [{ x: 1.5 }, null] };
  const arrival = await delivery.send({ id: id(9), item: seenAt(second) }, false);
  assert.equal(arrival.status, "accepted");
  const [{ message, pageState } = assert.fail("Nothing came.")] = service.entries;
  assert.deepEqual(pageState, stored(second));
  assert.match(message, /\nState: "Lap 2"\nThe data of its state go along as pageState\.$/);
  assert.deepEqual(errors, []);
});

test("the service gets what the page and the browser say about themselves", async () => {
  const { delivery } = deliveryWith();
  const browser = {
    name: "Browser 1",
    platform: "Linux",
    language: "en",
    colorScheme: "dark",
    zoom: 125,
    reducedMotion: true,
    graphics: "Card 2",
  } as const;
  const state = snapshot(50, { pageState: stored({ lap: 2 }), browser });
  const seen = { ...state["sf:snapshot"], title: "Parcels of Ann", scroll: { x: 0, y: 300 } };
  const marked = comment(1, "Wider", {
    target: [{ ...target(31), state: { ...state, "sf:snapshot": seen } }],
  });
  const changes = [{ value: "gap", label: "Gap", from: 4, to: 8 }];
  const item = withValueChanges(withKind(marked, "fix"), changes);
  await delivery.send({ id: id(9), item }, false);
  assert.equal(
    service.entries[0]?.message,
    [
      'Wider\nChange "Gap" from 4 to 8\n\nComment 000000000001\nKind: fix\nAbout: #target-31',
      "Scrolled: 0, 300",
      'State: "Lap 2"',
      "Browser: Browser 1, Linux, en, dark, zoom 125%, reduced motion, Card 2",
      "The data of its state go along as pageState.",
    ].join("\n"),
  );
});

test("a service that takes a comment and drops its state is noticed once", async () => {
  service.takes.state = "ignored";
  const { delivery } = deliveryWith();
  for (const number of [7, 8, 9]) {
    const arrival = await delivery.send({ id: id(number), item: seenAt({ lap: 2 }) }, false);
    assert.equal(arrival.status, "accepted");
  }
  assert.deepEqual(errors, [
    'https://example.org/v1/intake took a comment and did not answer "pageState": true, so the data of the state are lost there.',
  ]);
  assert.deepEqual(
    service.entries.map(({ message }) => message.split("\n").at(-1)),
    [
      "The data of its state go along as pageState.",
      "The data of its state are missing here.",
      "The data of its state are missing here.",
    ],
  );
});

test("a service that does not take the state gets the words and is told", async () => {
  service.takes.state = "refused";
  const { delivery } = deliveryWith();
  const arrival = await delivery.send({ id: id(9), item: seenAt({ lap: 2 }) }, false);
  assert.equal(arrival.status, "accepted");
  const [{ message, pageState } = assert.fail("Nothing came.")] = service.entries;
  assert.equal(pageState, undefined);
  assert.match(message, /\nState: "Lap 2"\nThe data of its state are missing here\.$/);
});

test("a service refused a large state that was promised, and nobody was told", async () => {
  const { delivery } = deliveryWith();
  const one = { id: id(9), item: seenAt({ all: "x".repeat(70_000) }) };
  service.takes.state = "refused";
  assert.equal((await delivery.send(one, true)).status, "accepted");
  const { message, pageState } = service.entries.at(-1) ?? assert.fail("Nothing came.");
  assert.equal(pageState, undefined);
  assert.match(message, /^State for .*\nThe data of its state are missing here\.$/);
});

test("when the page is left, the words go first and a large state follows", async () => {
  const { delivery, parted } = deliveryWith();
  const large = { all: "x".repeat(70_000) };
  const one = { id: id(9), item: seenAt(large) };
  assert.equal(delivery.outlivesPage(one), true);
  service.faults.push("lost-answer");
  const left = await delivery.send(one, true);
  assert.equal(left.status, "unknown");
  assert.deepEqual([...parted], [id(9)]);
  const next = await delivery.send(one, false);
  assert.equal(next.status, "accepted");
  assert.equal(parted.size, 0);
  const [words, state, ...others] = came();
  assert.equal(others.length, 0);
  assert.match(String(words?.[1]), /\nThe data of its state follow in an entry of their own\.$/);
  const message = "State for comment 000000000001\nThe data of its state go along as pageState.";
  assert.deepEqual(state, ["-state", message, stored(large)]);
});

test("when the page is left, a small state goes with the words, before the pictures", async () => {
  const { delivery } = deliveryWith({ pictures: 1 });
  const item = seenAt({ lap: 2 }, { "sf:marked": id(71) });
  const arrival = await delivery.send({ id: id(9), item }, true);
  assert.equal(arrival.status, "accepted");
  const all = service.entries.map(({ id: name, pageState, attachments: pictures }) => [
    name.slice(36),
    pageState,
    pictures?.length,
  ]);
  assert.deepEqual(all, [
    ["", stored({ lap: 2 }), undefined],
    ["-pictures", undefined, 1],
  ]);
});
