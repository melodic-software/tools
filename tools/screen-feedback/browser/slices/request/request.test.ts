import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { newRequest, newResponse } from "#core/annotation.ts";
import { changedRequest, questions } from "#core/fixtures/changed-request.ts";
import {
  at,
  comment,
  id,
  page,
  requestWithdrawn,
  sent,
  withdrawn,
} from "#core/fixtures/conversation.ts";
import type { LogEvent, Response } from "#core/generated/feedback-log.ts";
import { emptyState, merge } from "#core/log.ts";
import { Refused } from "#core/refused.ts";

import type { PanelPart, View } from "../../slice.ts";
import { word } from "../../strings.ts";
import { fakeNodes } from "../../surface/fixtures/fake-nodes.ts";
import { listToPickIn } from "./keyboard.ts";

const look = [{ id: "look", text: "Look at the page." }];
const requestedAs = (
  minute: number,
  name: string,
  steps: unknown = look,
  send = "together",
): LogEvent => ({
  type: "requested",
  request: {
    ...newRequest(page, changedRequest("choose", { id: name, steps, send }), at(minute)),
    id: id(minute),
  },
});
const viewAfter = (...events: LogEvent[]): View =>
  ({
    state: merge(emptyState, events),
    draftResponses: [],
    drafts: [],
    comments: new Map(),
    lastRead: {},
  }) as unknown as View;
type Slice = typeof import("./request.ts").request;
function showing(request: Slice, own: Readonly<Record<string, unknown>>): (view: View) => void {
  const nothing = (): undefined => undefined;
  const desk = {
    screen: { wear: nothing },
    session: { keep: async () => undefined, drop: async () => undefined },
    responses: { hold: nothing, release: nothing },
    drafts: { now: nothing },
    pageTrial: { show: nothing, putBack: nothing },
    toolsToMarkWith: () => [],
    hasReplies: true,
    ...own,
  };
  const quiet = new Proxy(desk, {
    get: (all, name) => (name in all ? Reflect.get(all, name) : nothing),
  });
  const parts = request(quiet as unknown as Parameters<Slice>[0]) as readonly PanelPart[];
  return (view) => {
    for (const part of parts) {
      part.show(view);
    }
  };
}

test("A request that came while a comment was being kept was answered unseen.", async () => {
  const { key } = fakeNodes(page);
  const { request } = await import("./request.ts");
  const kept = Promise.withResolvers<boolean>();
  const gone: string[][] = [];
  const show = showing(request, {
    drafts: {
      now: () => ({}),
      add: () => kept.promise,
      sendAll: async (ids: () => string[]) => void gone.push(ids()),
    },
  });
  const first = requestedAs(1, "first");
  show(viewAfter(first));
  key("Send").dispatchEvent(new Event("click"));
  show(viewAfter(first, requestedAs(2, "second")));
  kept.resolve(true);
  await setImmediate();
  await setImmediate();
  assert.deepEqual(gone, []);
});

test("An older comment that was deleted and brought back became an answer.", async () => {
  fakeNodes(page);
  const { request } = await import("./request.ts");
  const stored: Response[] = [];
  const show = showing(request, {
    session: {
      keep: async ({ item }: { readonly item: Response }) => void stored.push(item),
      drop: async () => undefined,
    },
  });
  const view = viewAfter(requestedAs(1, "first", [{ id: "why", questions: [questions.text] }]));
  const older = comment(5, "Too dark");
  const withOlder = {
    ...view,
    comments: new Map([[older.id, { comment: older, page, number: 1 }]]),
  };
  show(withOlder as unknown as View);
  show(view);
  show(withOlder as unknown as View);
  await setImmediate();
  assert.deepEqual(stored, []);
});

test("A comment that was brought back joined the answer to another question.", async () => {
  const { key } = fakeNodes(page);
  const { request } = await import("./request.ts");
  const stored: Response[] = [];
  const show = showing(request, {
    session: {
      keep: async ({ item }: { readonly item: Response }) => void stored.push(item),
      drop: async () => undefined,
    },
  });
  const steps = ["why", "where"].map((id) => ({ id, questions: [{ ...questions.text, id }] }));
  const view = viewAfter(requestedAs(1, "first", steps));
  const made = comment(5, "Too dark");
  const withComment = {
    ...view,
    comments: new Map([[made.id, { comment: made, page, number: 1 }]]),
  } as unknown as View;
  show(view);
  show(withComment);
  key("Next").dispatchEvent(new Event("click"));
  await setImmediate();
  show(view);
  show(withComment);
  await setImmediate();
  await setImmediate();
  assert.deepEqual(stored.at(-1)?.["sf:response"].answers, [
    { question: "why", comments: [made.id] },
  ]);
});

test("A failure to keep an answer stood over the request that came after.", async () => {
  const { words } = fakeNodes(page);
  const { request } = await import("./request.ts");
  const keeping = Promise.withResolvers<void>();
  const show = showing(request, {
    session: { keep: () => keeping.promise, drop: async () => undefined },
  });
  const first = requestedAs(1, "first", [{ id: "why", questions: [questions.text] }]);
  const made = comment(5, "Too dark");
  show(viewAfter(first));
  show({
    ...viewAfter(first),
    comments: new Map([[made.id, { comment: made, page, number: 1 }]]),
  } as unknown as View);
  show(viewAfter(first, requestedAs(2, "second")));
  keeping.reject(new Refused("changed-elsewhere", ""));
  await setImmediate();
  await setImmediate();
  assert.ok(!words().includes(word("request.changedElsewhere")));
});

test("What was answered while the answers went out took their place.", async () => {
  const { key } = fakeNodes(page);
  const { request } = await import("./request.ts");
  const stored: Response[] = [];
  const gone = Promise.withResolvers<void>();
  const held: Response[] = [];
  const show = showing(request, {
    session: {
      keep: async ({ item }: { readonly item: Response }) => void stored.push(item),
      drop: async () => undefined,
    },
    responses: {
      hold: ({ item }: { readonly item: Response }) => void held.push(item),
      release: () => undefined,
    },
    drafts: {
      now: () => undefined,
      sendAll: (ready: () => readonly string[]) => gone.promise.then(ready),
    },
  });
  const view = viewAfter(requestedAs(1, "first", [{ id: "why", questions: [questions.text] }]));
  const withComments = (...numbers: number[]): View =>
    ({
      ...view,
      comments: new Map(
        numbers.map((number) => [
          id(number),
          { comment: comment(number, "Too dark"), page, number },
        ]),
      ),
    }) as unknown as View;
  show(view);
  show(withComments(5));
  key("Send").dispatchEvent(new Event("click"));
  await setImmediate();
  await setImmediate();
  show(withComments(5, 6));
  await setImmediate();
  const [name = ""] = [stored.at(-1)?.id];
  assert.equal(stored.at(-1)?.["sf:response"].isFinished, true);
  assert.notEqual(held.at(-1)?.id, name, "the page warns before they are lost");
  gone.resolve();
  await setImmediate();
  await setImmediate();
  const last = stored.at(-1);
  assert.notEqual(last?.id, name);
  assert.deepEqual(last?.["sf:response"].answers, [{ question: "a", comments: [id(5), id(6)] }]);
});

test("An open request behind one that was put away ended without a word.", async () => {
  const { words } = fakeNodes(page);
  const { request } = await import("./request.ts");
  const show = showing(request, {});
  const steps = [{ id: "look", text: "Look.", page: "/parcels" }];
  const later = changedRequest("choose", { id: "later", steps });
  const elsewhere = newRequest("https://example.org/other", later, at(2));
  const answer = { ...newResponse(id(2), { isFinished: true, answers: [] }), created: at(3) };
  const events = [
    requestedAs(1, "first"),
    { type: "requested", request: { ...elsewhere, id: id(2) } } as const,
    sent(3, answer),
  ];
  const lastRead = { [id(2)]: at(50) };
  show({ ...viewAfter(...events), lastRead });
  show({ ...viewAfter(...events, requestWithdrawn(4, 1)), lastRead });
  const { title } = changedRequest("choose", {});
  assert.ok(words().includes(word("request.withdrawn", { title })));
});

test("A second press of Send sent a second, empty response.", async () => {
  const { key } = fakeNodes(page);
  const { request } = await import("./request.ts");
  const gone = Promise.withResolvers<void>();
  const sent: string[] = [];
  const show = showing(request, {
    drafts: {
      now: () => undefined,
      sendAll: (ready: () => readonly string[]) => {
        sent.push(...ready());
        return gone.promise.then(ready);
      },
    },
  });
  const made = comment(5, "Too dark");
  const view = viewAfter(requestedAs(1, "first", [{ id: "why", questions: [questions.text] }]));
  show(view);
  show({
    ...view,
    comments: new Map([[made.id, { comment: made, page, number: 1 }]]),
  } as unknown as View);
  for (let press = 0; press < 2; press += 1) {
    key("Send").dispatchEvent(new Event("click"));
    await setImmediate();
  }
  gone.resolve();
  await setImmediate();
  await setImmediate();
  assert.equal(sent.length, 1);
});

test("A comment that was made after sending became an answer when they were taken back.", async () => {
  fakeNodes(page);
  const { request } = await import("./request.ts");
  const stored: Response[] = [];
  const show = showing(request, {
    session: {
      keep: async ({ item }: { readonly item: Response }) => void stored.push(item),
      drop: async () => undefined,
    },
  });
  const asked = requestedAs(1, "first", [{ id: "why", questions: [questions.text] }]);
  const answers = [{ question: "a", text: "No" }];
  const answer = { ...newResponse(id(1), { isFinished: true, answers }), created: at(2) };
  const made = comment(5, "Too dark");
  const comments = new Map([[made.id, { comment: made, page, number: 1 }]]);
  const after = (...events: LogEvent[]): View =>
    ({ ...viewAfter(asked, sent(2, answer), ...events), comments }) as unknown as View;
  show(viewAfter(asked, sent(2, answer)));
  show(after());
  show(after(sent(3, { ...answer, ...withdrawn })));
  await setImmediate();
  assert.deepEqual(stored, []);
});

test("A comment that was open when a step was left joined the answer of another one.", async () => {
  const { key } = fakeNodes(page);
  const { request } = await import("./request.ts");
  const stored: Response[] = [];
  let isOpen = false;
  const show = showing(request, {
    session: {
      keep: async ({ item }: { readonly item: Response }) => void stored.push(item),
      drop: async () => undefined,
    },
    drafts: {
      now: () => (isOpen ? {} : undefined),
      async add() {
        isOpen = false;
        show(withComment);
      },
    },
  });
  const steps = ["why", "where"].map((name) => ({
    id: name,
    questions: [{ ...questions.text, id: name }],
  }));
  const view = viewAfter(requestedAs(1, "first", steps));
  const made = comment(5, "Too dark");
  const withComment = {
    ...view,
    comments: new Map([[made.id, { comment: made, page, number: 1 }]]),
  } as unknown as View;
  show(view);
  key("Skip").dispatchEvent(new Event("click"));
  await setImmediate();
  isOpen = true;
  key("Back").dispatchEvent(new Event("click"));
  await setImmediate();
  show(withComment);
  await setImmediate();
  await setImmediate();
  const named = stored.at(-1)?.["sf:response"].answers.filter((one) => "comments" in one);
  assert.deepEqual(named, [{ question: "where", comments: [made.id] }]);
});

test("A comment stayed behind when a request came while its answer was being kept.", async () => {
  const { key } = fakeNodes(page);
  const { request } = await import("./request.ts");
  const keeping = Promise.withResolvers<void>();
  const sent: string[][] = [];
  const show = showing(request, {
    session: { keep: () => keeping.promise, drop: async () => undefined },
    drafts: {
      now: () => undefined,
      sendAll: async (ids: () => string[]) => sent[sent.push(ids()) - 1],
    },
  });
  const steps = ["why", "where"].map((id) => ({ id, questions: [{ ...questions.text, id }] }));
  const first = requestedAs(1, "first", steps, "at-once");
  const made = comment(5, "Too dark");
  const own = {
    drafts: [made],
    comments: new Map([[made.id, { comment: made, page, number: 1 }]]),
  };
  const withComment = (...events: LogEvent[]): View =>
    ({ ...viewAfter(...events), ...own }) as unknown as View;
  show(viewAfter(first));
  show(withComment(first));
  key("Next").dispatchEvent(new Event("click"));
  await setImmediate();
  show(withComment(first, requestedAs(2, "second")));
  keeping.resolve();
  await setImmediate();
  await setImmediate();
  assert.deepEqual(
    sent.map((ids) => ids.slice(1)),
    [[made.id]],
  );
});

test("A failure to send an answer stood over the request that came after.", async () => {
  const { key, words } = fakeNodes(page);
  const { request } = await import("./request.ts");
  const sending = Promise.withResolvers<void>();
  const show = showing(request, {
    explain: () => "It was not sent.",
    drafts: { now: () => undefined, sendAll: () => sending.promise },
  });
  const first = requestedAs(1, "first");
  show(viewAfter(first));
  key("Send").dispatchEvent(new Event("click"));
  await setImmediate();
  show(viewAfter(first, requestedAs(2, "second")));
  sending.reject(new Refused("too-long", ""));
  await setImmediate();
  await setImmediate();
  assert.doesNotMatch(words(), /It was not sent/);
});

test("A number that was pressed in the second list changed the answer of the first.", () => {
  const [inFirst, inSecond, inDetails, outside] = [{}, {}, {}, {}] as unknown as Element[];
  const around = (focused: Element | undefined) => ({
    contains: (one: unknown) => one === focused,
  });
  const pick = (): void => undefined;
  const first = { node: around(inFirst), view: { more: [], pick } };
  const second = { node: around(inSecond), view: { more: [around(inDetails)], pick } };
  const words = { node: around(outside), view: { more: [] } };
  const pickedFrom = (focused: Element | undefined) =>
    listToPickIn([first, words, second], focused ?? null);
  assert.deepEqual([inFirst, inSecond, inDetails, outside].map(pickedFrom), [
    first,
    second,
    second,
    undefined,
  ]);
  assert.equal(listToPickIn([words, second], outside ?? null), second);
});
