import assert from "node:assert/strict";
import { test } from "node:test";

import { handOverClosedRoots } from "./closed-roots.ts";
import type { Protocol } from "./protocol.ts";

const page = {
  backendNodeId: 1,
  children: [{ backendNodeId: 2, shadowRoots: [{ backendNodeId: 3, shadowRootType: "closed" }] }],
};

function handOver(answerOfPage: object, asked: string[] = []): Promise<void> {
  const answers: Readonly<Record<string, object>> = {
    "DOM.getDocument": { root: page },
    "DOM.resolveNode": { object: { objectId: "root" } },
    "Runtime.callFunctionOn": answerOfPage,
  };
  const protocol: Protocol = {
    async send<Answer>(method: string) {
      asked.push(method);
      return (answers[method] ?? {}) as Answer;
    },
    end: async () => undefined,
    on: () => undefined,
  };
  return handOverClosedRoots({
    protocol,
    root: { id: "page" },
    tools: new Map([[7, "page"]]),
    around: () => undefined,
  });
}

test("A picture was taken although the tool had not got a closed shadow root.", async () => {
  await handOver({});
  await assert.rejects(handOver({ exceptionDetails: { text: "Uncaught" } }), /not handed over/);
});

test("Each picture kept the closed shadow roots of the page in memory.", async () => {
  const asked: string[] = [];
  await handOver({}, asked);
  assert.equal(asked.at(-1), "Runtime.releaseObject");
});
