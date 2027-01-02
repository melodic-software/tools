import { setImmediate } from "node:timers/promises";

import type { Edit } from "../../../core/edit.ts";
import type { Comment, Reply } from "../../../core/generated/feedback-log.ts";
import type { DocumentSession } from "../../../core/wire.ts";
import { openDrafts } from "../drafts.ts";
import { noPictures } from "./pictures.ts";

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
