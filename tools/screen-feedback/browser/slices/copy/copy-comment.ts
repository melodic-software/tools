import type { Anchor } from "@melodic-software/design-system";

import type { Comment, Reply } from "#core/generated/feedback-log.ts";
import { threadIdOf } from "#core/log.ts";
import type { KnownComment } from "#core/query.ts";
import { textOf } from "#core/text.ts";

import type { ContextAction, Desk, View } from "../../slice.ts";
import { word } from "../../strings.ts";
import { commentsAsText } from "./as-text.ts";

type ToDo = Pick<Desk<never>, "drafts" | "tellDone">;
type Known = Pick<View, "state">;

const replyNotSavedYet = (
  { comment, drafts }: KnownComment,
  written: Comment | Reply | undefined,
): readonly Reply[] =>
  written?.motivation === "replying" &&
  threadIdOf(written) === comment.id &&
  textOf(written) !== "" &&
  !drafts.some(({ id }) => id === written.id)
    ? [written]
    : [];

export const copyComment =
  ({ drafts, tellDone }: ToDo) =>
  async (known: KnownComment, { state }: Known, anchor: Anchor): Promise<void> => {
    const written = drafts.now()?.item;
    const asWritten = <One extends Comment | Reply>(item: One): One =>
      written?.id === item.id ? (written as One) : drafts.latest(item);
    const now = {
      ...known,
      comment: asWritten(known.comment),
      drafts: [...known.drafts.map(asWritten), ...replyNotSavedYet(known, written)],
    };
    try {
      await navigator.clipboard.writeText(commentsAsText([now], state));
      tellDone(word("copy.copied"), anchor);
    } catch {
      tellDone(word("copy.oneNotCopied"), anchor);
    }
  };

export function actionToCopy(desk: ToDo): ContextAction {
  const copy = copyComment(desk);
  return {
    place: "context-menu",
    about: ["mark", "comment"],
    section: "change",
    rowsOn({ id }, view, anchor) {
      const known = view.comments.get(id);
      return known
        ? [
            {
              words: word("copy.text"),
              help: word("copy.oneHelp"),
              choose: () => void copy(known, view, anchor),
            },
          ]
        : [];
    },
  };
}
