import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { at, page, requested, requestWithdrawn, response } from "#core/fixtures/conversation.ts";
import { emptyState, merge } from "#core/log.ts";

import type { View } from "../../slice.ts";
import { fakePage } from "../../surface/fixtures/fake-page.ts";

class FakeNode extends EventTarget {
  hidden = false;
  textContent = "";
  readonly children: FakeNode[] = [];
  append(...nodes: (FakeNode | string)[]): void {
    for (const one of nodes) {
      if (typeof one === "string") {
        this.textContent += one;
      } else {
        this.children.push(one);
      }
    }
  }
  replaceChildren(...nodes: FakeNode[]): void {
    this.children.splice(0, this.children.length, ...nodes);
  }
  setAttribute(): void {}
  toggleAttribute(name: string, isOn: boolean): void {
    if (name === "hidden") {
      this.hidden = isOn;
    }
  }
  focus(): void {}
  words(): string {
    return [this.textContent, ...this.children.map((one) => one.words())].join(" ");
  }
}

test("A failure about one ended request stood over the next one.", async () => {
  fakePage(page);
  const made: { readonly tag: string; readonly node: FakeNode }[] = [];
  Object.assign(document, {
    createElement(tag: string) {
      const node = new FakeNode();
      made.push({ tag, node });
      return node;
    },
  });
  const { endedRequests } = await import("./ended.ts");
  const outcomes: (Error | undefined)[] = [new Error("Lost"), undefined, new Error("Lost")];
  const ended = endedRequests({
    session: {
      async drop() {
        const outcome = outcomes.shift();
        if (outcome) {
          throw outcome;
        }
      },
    },
    drafts: {},
    explain: () => "It did not work.",
    focusPanel: () => undefined,
    hasReplies: true,
  } as unknown as Parameters<typeof endedRequests>[0]);
  const viewOf = (number: number): View =>
    ({
      state: merge(emptyState, [requested(number), requestWithdrawn(number + 1, number)]),
      draftResponses: [
        response(number + 2, number, [{ question: "layout", answer: "cards" }], {
          created: at(number + 2),
        }),
      ],
      drafts: [],
      comments: new Map(),
    }) as unknown as View;
  const words = (): string => (ended.front.node as unknown as FakeNode).words();
  const drop = made.filter(({ tag }) => tag === "button")[1]?.node ?? assert.fail("No key.");
  const press = async (): Promise<void> => {
    drop.dispatchEvent(new Event("click"));
    await setImmediate();
  };
  ended.show(viewOf(1), false);
  await press();
  assert.match(words(), /It did not work/);
  await press();
  assert.doesNotMatch(words(), /It did not work/);
  await press();
  assert.match(words(), /It did not work/);
  ended.show(viewOf(11), false);
  assert.doesNotMatch(words(), /It did not work/);
});
