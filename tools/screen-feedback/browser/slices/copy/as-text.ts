import { attachmentsOf } from "#core/files.ts";
import type { AgentReply, Comment, Reply } from "#core/generated/feedback-log.ts";
import type { KnownComment } from "#core/query.ts";
import { inOneLine } from "#core/quoted.ts";
import { textOf } from "#core/text.ts";

import { nameOfMark } from "../../name-of-mark.ts";
import { saidIn } from "../../said-in.ts";
import { word } from "../../strings.ts";

const isReply = (item: { readonly motivation: string }): item is AgentReply | Reply =>
  item.motivation === "replying";

const further = "\n      ";
const indented = (text: string): string => text.split(/\r?\n/).map(inOneLine).join(further);

function linesOf({ number, comment, status, thread, drafts }: KnownComment): string[] {
  const said = [...(thread?.messages ?? []), ...drafts.map((item) => ({ by: "user", item }))];
  const replies = new Map(said.map(({ item }) => [item.id, item]));
  return [
    `${number}. ${indented(`${nameOfMark(comment)}: ${saidIn(comment)}`)} (${word(`status.${status}`)})`,
    ...filesIn(comment).map((files) => `   ${files}`),
    ...[...replies.values()]
      .filter(isReply)
      .filter((item) => item["sf:status"] !== "withdrawn")
      .map((item) => `   ${inWords(item)}`),
  ];
}
function filesIn(item: AgentReply | Comment | Reply): string[] {
  const names = attachmentsOf(item).map(({ label }) => label);
  return names.length > 0 ? [`${word("files.title")}: ${indented(names.join(", "))}`] : [];
}
const isOfAgent = (item: AgentReply | Reply): item is AgentReply =>
  item.creator.type === "Software";
function inWords(item: AgentReply | Reply): string {
  if (isOfAgent(item)) {
    const said = textOf(item) || word(`status.${item["sf:status"]}`);
    return `${word("thread.agent")}: ${indented(said)}`;
  }
  const parts = [indented(saidIn(item)), ...filesIn(item)].filter(Boolean);
  return `${word("said.you")}: ${parts.join(further)}`;
}

export const commentsAsText = (all: readonly KnownComment[]): string =>
  [...Map.groupBy(all, ({ page }) => page)]
    .map(([page, comments]) => [page, ...comments.flatMap(linesOf)].join("\n"))
    .join("\n\n");
