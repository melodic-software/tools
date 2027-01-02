import { make } from "@melodic-software/design-system";

import { isAboutRequest, type RequestThread } from "#core/log.ts";
import { type RequestNow, timeOfLastMessage } from "#core/request-now.ts";

import { quietButton } from "../../keys.ts";
import type { Desk, PanelPart, View } from "../../slice.ts";
import { word } from "../../strings.ts";

export function requestsPutAway(
  session: Pick<Desk<"markRead">["session"], "markRead">,
  redraw: () => void,
) {
  let opened: string | undefined;
  let away: string | undefined;
  const key = quietButton(
    { words: word("request.showAgain"), help: word("request.showAgainHelp") },
    () => {
      opened = away;
      redraw();
    },
  );
  const node = make("div", { hidden: true }, key);
  const part: PanelPart = { node, place: "body", show: () => undefined };
  function isPutAway(
    { isFinished, request: { id } }: RequestNow,
    { state, lastRead }: Pick<View, "state" | "lastRead">,
  ): boolean {
    const thread = state.threads.get(id);
    return (
      isFinished &&
      id !== opened &&
      thread !== undefined &&
      isAboutRequest(thread) &&
      timeOfLastMessage(thread) <= (lastRead[id] ?? "")
    );
  }
  return {
    part,
    isPutAway,
    keepOpen(request: string): void {
      opened = request;
    },
    async putAway(thread: RequestThread): Promise<void> {
      await session.markRead(thread.request.id, timeOfLastMessage(thread));
      opened = undefined;
      redraw();
    },
    isAway(now: RequestNow | undefined, next: Pick<View, "state" | "lastRead">): boolean {
      const isAway = now !== undefined && isPutAway(now, next);
      away = isAway ? now.request.id : undefined;
      node.hidden = !isAway;
      return isAway;
    },
  };
}
