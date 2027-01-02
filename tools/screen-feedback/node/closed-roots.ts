import { nameOfTool } from "../core/wire.ts";
import type { Part } from "./frames.ts";
import type { Thrown } from "./protocol.ts";

interface NodeInPage {
  readonly backendNodeId: number;
  readonly shadowRootType?: string;
  readonly frameId?: string;
  readonly children?: readonly NodeInPage[];
  readonly shadowRoots?: readonly NodeInPage[];
  readonly contentDocument?: NodeInPage;
}
interface ClosedRoot {
  readonly id: number;
  readonly frame: string;
}

const closedIn = (node: NodeInPage, frame: string): ClosedRoot[] => [
  ...(node.shadowRootType === "closed" ? [{ id: node.backendNodeId, frame }] : []),
  ...[...(node.children ?? []), ...(node.shadowRoots ?? [])].flatMap((one) => closedIn(one, frame)),
  ...(node.contentDocument ? closedIn(node.contentDocument, node.frameId ?? frame) : []),
];

export async function handOverClosedRoots({ protocol, root, tools }: Part): Promise<void> {
  const { root: document } = await protocol.send<{ root: NodeInPage }>("DOM.getDocument", {
    depth: -1,
    pierce: true,
  });
  await protocol.send("DOM.disable");
  await Promise.all(
    closedIn(document, root.id).map(async ({ id, frame }) => {
      const [executionContextId] = [...tools].find(([, place]) => place === frame) ?? [];
      const { object } = await protocol.send<{ object: { objectId: string } }>("DOM.resolveNode", {
        backendNodeId: id,
        executionContextId,
      });
      const { exceptionDetails } = await protocol.send<{ exceptionDetails?: Thrown }>(
        "Runtime.callFunctionOn",
        {
          objectId: object.objectId,
          functionDeclaration: `function () { ${nameOfTool}.addClosedRoot(this); }`,
        },
      );
      await protocol.send("Runtime.releaseObject", { objectId: object.objectId });
      if (exceptionDetails) {
        throw new Error(`A closed shadow root was not handed over. ${exceptionDetails.text}`);
      }
    }),
  );
}
