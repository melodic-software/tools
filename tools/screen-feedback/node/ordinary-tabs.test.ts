import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";

import { WebSocket } from "ws";

import type { FileToKeep, PersonSession } from "../core/contracts.ts";
import { ordinaryTabs } from "./ordinary-tabs.ts";

const limit = { timeout: 5000 };
const pieceBytes = 1_000_000;
const pieces = 20;

test("a file waits in the page until the disk has taken what came before", async () => {
  await using cleanUp = new AsyncDisposableStack();
  const goOn = Promise.withResolvers<void>();
  let bytesKept = 0;
  const person: Partial<PersonSession> = {
    open: () => undefined,
    async keepFile({ content }: FileToKeep) {
      await goOn.promise;
      for await (const piece of content) {
        bytesKept += piece.length;
      }
    },
  };
  const tabs = ordinaryTabs({ openTab: () => person as PersonSession, changed: () => undefined });
  const server = createServer().on("upgrade", tabs.join);
  await new Promise<void>((resolve) => void server.listen(0, "127.0.0.1", resolve));
  cleanUp.defer(() => void server.close());
  cleanUp.defer(() => tabs.close());
  const { port } = server.address() as AddressInfo;
  const page = new WebSocket(`ws://127.0.0.1:${port}/?tab=one`);
  await new Promise((resolve) => void page.once("open", resolve));

  let taken = 0;
  const allTaken = Promise.withResolvers<void>();
  const content = Buffer.alloc(pieceBytes).toString("base64");
  const sendNext = (): void => {
    const piece = { type: "file-piece", id: "1", name: "large.bin", content, request: "1" };
    page.send(JSON.stringify({ ...piece, from: taken * pieceBytes, bytes: pieces * pieceBytes }));
  };
  page.on("message", (text) => {
    assert.equal(JSON.parse(String(text)).outcome.isDone, true);
    taken += 1;
    if (taken < pieces) {
      sendNext();
    } else {
      allTaken.resolve();
    }
  });
  sendNext();
  await setTimeout(500);
  assert.ok(taken < 3, `${taken} pieces wait in the memory of the program`);
  goOn.resolve();
  await allTaken.promise;
  assert.equal(bytesKept, pieces * pieceBytes);
});

test("After a page had changed its address, the agent still heard the first one.", async () => {
  await using cleanUp = new AsyncDisposableStack();
  const person: Partial<PersonSession> = { open: () => undefined };
  const tabs = ordinaryTabs({ openTab: () => person as PersonSession, changed: () => undefined });
  const server = createServer().on("upgrade", tabs.join);
  await new Promise<void>((resolve) => void server.listen(0, "127.0.0.1", resolve));
  cleanUp.defer(() => void server.close());
  cleanUp.defer(() => tabs.close());
  const { port } = server.address() as AddressInfo;
  const [orders, customers] = ["http://localhost/orders", "http://localhost/customers"];
  const page = new WebSocket(`ws://127.0.0.1:${port}/?tab=one&page=${orders}`);
  await new Promise((resolve) => void page.once("open", resolve));
  assert.equal(tabs.url(), orders);
  page.send(JSON.stringify({ type: "page-shown", url: customers, request: "1" }));
  await new Promise((resolve) => void page.once("message", resolve));
  assert.deepEqual([tabs.url(), tabs.isAt(customers), tabs.isAt(orders)], [customers, true, false]);
  const cleared = `${orders}?token=hidden`;
  page.send(JSON.stringify({ type: "page-shown", url: cleared, request: "2" }));
  await new Promise((resolve) => void page.once("message", resolve));
  assert.equal(tabs.isAt(`${orders}?token=abc`), true);
});

test(
  "Two frames of a tab stored a file at the same time, and each broke off the other.",
  limit,
  async () => {
    await using cleanUp = new AsyncDisposableStack();
    const kept = new Map<string, string>();
    const ended: string[] = [];
    const person: Partial<PersonSession> = {
      open: () => undefined,
      async keepFile({ id, content }: FileToKeep) {
        try {
          kept.set(id, (await Array.fromAsync(content)).join(""));
        } finally {
          ended.push(id);
        }
      },
    };
    const tabs = ordinaryTabs({ openTab: () => person as PersonSession, changed: () => undefined });
    const server = createServer().on("upgrade", tabs.join);
    await new Promise<void>((resolve) => void server.listen(0, "127.0.0.1", resolve));
    cleanUp.defer(() => void server.close());
    cleanUp.defer(() => tabs.close());
    const { port } = server.address() as AddressInfo;
    const openFrame = async () => {
      const page = new WebSocket(`ws://127.0.0.1:${port}/?tab=one`);
      await once(page, "open");
      return {
        leave: () => page.terminate(),
        async send(id: string, from: number): Promise<boolean> {
          const content = Buffer.from(id).toString("base64");
          const piece = { type: "file-piece", id, name: "a.txt", from, bytes: 2, content };
          page.send(JSON.stringify({ ...piece, request: "1" }));
          const [text] = await once(page, "message");
          return JSON.parse(String(text)).outcome.isDone;
        },
      };
    };
    const [one, two, gone] = [await openFrame(), await openFrame(), await openFrame()];
    for (const from of [0, 1]) {
      assert.ok(await one.send("1", from));
      assert.ok(await two.send("2", from));
      assert.ok(await two.send("4", from));
      assert.ok(from === 1 || (await gone.send("3", from)));
    }
    assert.deepEqual(Object.fromEntries(kept), { 1: "11", 2: "22", 4: "44" });
    gone.leave();
    while (!ended.includes("3")) {
      await setTimeout(5);
    }
    assert.equal(kept.has("3"), false);
  },
);

test("What a page asked for again after a break was done twice.", limit, async () => {
  await using cleanUp = new AsyncDisposableStack();
  const goOn = Promise.withResolvers<void>();
  let times = 0;
  const person: Partial<PersonSession> = {
    open: () => undefined,
    async clear() {
      times += 1;
      await goOn.promise;
    },
  };
  const tabs = ordinaryTabs({ openTab: () => person as PersonSession, changed: () => undefined });
  const server = createServer().on("upgrade", tabs.join);
  await new Promise<void>((resolve) => void server.listen(0, "127.0.0.1", resolve));
  cleanUp.defer(() => void server.close());
  cleanUp.defer(() => tabs.close());
  const { port } = server.address() as AddressInfo;
  const askBy = async (request: string) => {
    const page = new WebSocket(`ws://127.0.0.1:${port}/?tab=one`);
    await once(page, "open");
    const answer = once(page, "message").then(([text]) => JSON.parse(String(text)));
    page.send(JSON.stringify({ type: "clear", request }));
    return { leave: () => page.terminate(), answer };
  };
  const before = await askBy("1");
  while (times === 0) {
    await setTimeout(5);
  }
  before.leave();
  const meanwhile = await askBy("1");
  goOn.resolve();
  const done = { type: "outcome", request: "1", outcome: { isDone: true } };
  assert.deepEqual(await meanwhile.answer, done);
  assert.deepEqual(await (await askBy("1")).answer, done);
  assert.equal(times, 1);
  await (await askBy("2")).answer;
  assert.equal(times, 2);
});

test("Words that a page sent in a broken message landed in the notes of the session.", async (t) => {
  await using cleanUp = new AsyncDisposableStack();
  const noted = Promise.withResolvers<string>();
  t.mock.method(process.stderr, "write", (note: string) => {
    noted.resolve(note);
    return true;
  });
  const person: Partial<PersonSession> = { open: () => undefined };
  const tabs = ordinaryTabs({ openTab: () => person as PersonSession, changed: () => undefined });
  const server = createServer().on("upgrade", tabs.join);
  await new Promise<void>((resolve) => void server.listen(0, "127.0.0.1", resolve));
  cleanUp.defer(() => void server.close());
  cleanUp.defer(() => tabs.close());
  const { port } = server.address() as AddressInfo;
  const page = new WebSocket(`ws://127.0.0.1:${port}/?tab=one`);
  await new Promise((resolve) => void page.once("open", resolve));
  page.send("my private words");
  const note = await noted.promise;
  assert.match(note, /no JSON/);
  assert.doesNotMatch(note, /private/);
});
