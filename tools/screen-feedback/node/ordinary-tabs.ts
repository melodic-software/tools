import type { IncomingMessage } from "node:http";
import { type Duplex, PassThrough } from "node:stream";

import { type WebSocket, WebSocketServer } from "ws";

import { actForPage, type Found, outcomeOf } from "../core/asked.ts";
import type { PersonSession } from "../core/contracts.ts";
import { withoutSecrets } from "../core/url.ts";
import {
  type Asked,
  type FilePiece,
  nameOfInside,
  nameOfLoaded,
  type OverSocket,
  type ToDocument,
} from "../core/wire.ts";

interface Given {
  readonly openTab: () => PersonSession;
  readonly changed: () => void;
}
type AskedOverSocket =
  Exclude<Asked, { readonly type: "keep-file" | "picture" | "zoom" }> | OverSocket;
interface ComingFile {
  readonly content: PassThrough;
  readonly kept: Promise<void>;
  readonly bytes: number;
}
interface FromPage {
  readonly person: PersonSession;
  readonly coming: Map<string, ComingFile>;
}
interface OpenPage {
  readonly url: string;
  readonly isOutermost: boolean;
}

export function ordinaryTabs({ openTab, changed }: Given) {
  const persons = new Map<string, PersonSession>();
  const pages = new Map<WebSocket, OpenPage>();
  const sockets = new WebSocketServer({ noServer: true });

  function personIn(tab: string): PersonSession {
    const person = persons.get(tab) ?? openTab();
    persons.set(tab, person);
    return person;
  }
  function open(socket: WebSocket, { searchParams }: URL): void {
    const person = personIn(searchParams.get("tab") ?? "");
    const coming = new Map<string, ComingFile>();
    const gone = new AbortController();
    const say = (told: ToDocument): void => socket.send(JSON.stringify(told));
    const show = (url: string): void => {
      pages.set(socket, { url, isOutermost: !searchParams.has(nameOfInside) });
      changed();
    };
    socket.on(
      "message",
      (text) => void answer({ person, show, coming }, String(text), say).catch(tellProblem),
    );
    socket.on("error", tellProblem);
    socket.once("close", () => {
      gone.abort();
      pages.delete(socket);
      for (const id of coming.keys()) {
        void giveUp(coming, id);
      }
      changed();
    });
    show(searchParams.get("page") ?? "");
    if (searchParams.has(nameOfLoaded)) {
      person.loaded();
    }
    person.open((push) => say({ type: "push", push }), gone.signal);
  }
  async function answer(
    { show, ...from }: FromPage & { readonly show: (url: string) => void },
    text: string,
    say: (told: ToDocument) => void,
  ): Promise<void> {
    const { request, ...asked } = readAsked(text);
    if (asked.type === "page-shown") {
      show(asked.url);
    }
    const outcome = await outcomeOf(find(from, asked as AskedOverSocket), tellProblem);
    say({ type: "outcome", request, outcome });
  }
  const outermost = (): OpenPage[] => [...pages.values()].filter((page) => page.isOutermost);

  async function takePiece({ person, coming }: FromPage, piece: FilePiece): Promise<void> {
    const { id, name, from, bytes } = piece;
    if (from === 0) {
      await giveUp(coming, id);
      const content = new PassThrough();
      const kept = person.keepFile({ id, name, content });
      kept.catch(() => content.destroy());
      coming.set(id, { content, kept, bytes: 0 });
    }
    const known = coming.get(id);
    if (known?.bytes !== from) {
      throw new Error("A piece of a file is missing before this one.");
    }
    const { content, kept } = known;
    const next = Buffer.from(piece.content, "base64");
    await Promise.race([written(content, next), kept]);
    coming.set(id, { ...known, bytes: from + next.length });
    if (from + next.length >= bytes) {
      content.end();
      await kept;
      coming.delete(id);
    }
  }
  async function giveUp(coming: FromPage["coming"], id: string): Promise<void> {
    const { content, kept } = coming.get(id) ?? {};
    coming.delete(id);
    content?.destroy();
    await kept?.catch(() => undefined);
  }
  async function find(from: FromPage, asked: AskedOverSocket): Promise<Found> {
    const { person } = from;
    switch (asked.type) {
      case "page-shown":
        return {};
      case "file-piece":
        await takePiece(from, asked);
        return {};
      case "read-file": {
        const content = await person.readFile(asked.id);
        return content ? { content: Buffer.from(content).toString("base64") } : {};
      }
      default:
        return actForPage(person, asked);
    }
  }

  return {
    count: (): number => pages.size,
    url: (): string | undefined => outermost().at(-1)?.url,
    isAt: (url: string): boolean => outermost().some((page) => page.url === withoutSecrets(url)),
    join(incoming: IncomingMessage, socket: Duplex, head: Buffer): void {
      const address = new URL(incoming.url ?? "", "http://session.invalid");
      sockets.handleUpgrade(incoming, socket, head, (page) => open(page, address));
    },
    close(): void {
      for (const socket of pages.keys()) {
        socket.terminate();
      }
    },
  };
}

function readAsked(text: string): AskedOverSocket & { request: string } {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("A page sent something that is no JSON.");
  }
}
const written = (content: PassThrough, piece: Buffer): Promise<void> =>
  new Promise((resolve) => void content.write(piece, () => resolve()));
const tellProblem = (error: unknown): void => void process.stderr.write(`${String(error)}\n`);
