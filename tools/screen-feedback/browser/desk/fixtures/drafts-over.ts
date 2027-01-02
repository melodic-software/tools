import { setImmediate } from "node:timers/promises";

import { type Edit, whatIsNewer } from "../../../core/edit.ts";
import type { Comment, Reply } from "../../../core/generated/feedback-log.ts";
import { Refused } from "../../../core/refused.ts";
import type { DocumentSession } from "../../../core/wire.ts";
import { openDrafts } from "../drafts.ts";
import { noPictures } from "./pictures.ts";

export const aFile = { name: "a.txt", type: "text/plain", content: new Blob(["a"]) };

interface SessionOfDrafts extends Omit<Partial<DocumentSession>, "keep" | "drop"> {
  keep(edit: Edit): Promise<void>;
  drop?(edit: Edit): Promise<void>;
}
export const draftsOver = (
  session: SessionOfDrafts & Pick<DocumentSession, "keepFile" | "send">,
  kept: (id: string) => Comment | Reply | undefined = () => undefined,
  pictures = noPictures,
  isDisconnected = () => false,
) =>
  openDrafts({
    session: {
      setWriting: () => undefined,
      setUnsaved: () => undefined,
      ...session,
    } as Partial<DocumentSession> as DocumentSession,
    pictures,
    kept,
    sent: () => undefined,
    connection: () => (isDisconnected() ? "disconnected" : "connected"),
    explain: String,
    changed: () => undefined,
  });

export const settled = async (): Promise<void> => {
  for (let turn = 0; turn < 9; turn += 1) {
    await setImmediate();
  }
};
export function storeOf() {
  const stored = new Map<string, Comment | Reply>();
  const sent: (Comment | Reply | undefined)[] = [];
  const session: Parameters<typeof draftsOver>[0] = {
    async keep(edit) {
      const { item } = edit;
      if (whatIsNewer(edit, stored.get(item.id)) === "both") {
        throw new Refused("changed-elsewhere", item.id);
      }
      stored.set(item.id, item);
    },
    keepFile: async () => undefined,
    send: async ([first]) => void sent.push(stored.get(first ?? "")),
    drop: async ({ item }) => void stored.delete(item.id),
  };
  return { stored, sent, session, kept: (one: string) => stored.get(one) };
}
