import type { FrameMark, MovedMark, WriteCalls } from "../../core/contracts.ts";
import type { Edit } from "../../core/edit.ts";
import type { Comment, Reply } from "../../core/generated/feedback-log.ts";
import type { DocumentSession, LeftBehind } from "../../core/wire.ts";
import type { Connection, Drafts } from "../slice.ts";
import type { Pictures } from "./pictures.ts";

export interface DraftsGiven {
  readonly session: Pick<DocumentSession, keyof WriteCalls>;
  readonly pictures: Pictures;
  readonly kept: (id: string) => Comment | Reply | undefined;
  readonly sent: (item: Comment | Reply) => Comment | Reply | undefined;
  readonly connection: () => Connection;
  readonly explain: (error: unknown) => string;
  readonly changed: () => void;
}
export interface OwnDrafts extends Drafts {
  areAtRisk(): boolean;
  mark(made: FrameMark): void;
  moved(moved: MovedMark): boolean;
  isWanted(item: Comment | Reply): boolean;
  adopt(left: Omit<LeftBehind, "writing">): void;
  pending(id: string): Promise<Blob> | undefined;
  resume(writing: Edit): Comment | Reply | undefined;
  follow(): void;
  bringBack(): void;
  leftBehind(): LeftBehind;
}
