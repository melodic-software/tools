import { make, say } from "@melodic-software/design-system";

import type { PageState } from "../../core/details.ts";
import { snapshotsOf } from "../../core/files.ts";
import { threadIdOf } from "../../core/log.ts";
import { haveSameOrigin } from "../../core/url.ts";
import { quietButton } from "../keys.ts";
import type { Desk, Draft, View } from "../slice.ts";
import { word } from "../strings.ts";

export function restoreState({ page }: Pick<Desk, "page">) {
  let state: PageState | undefined;
  let pageOfState = "";
  const isFromHere = (): boolean => haveSameOrigin(pageOfState, location.href);
  const told = make("p", { class: "told", role: "status" });
  const key = quietButton(
    { words: word("state.restore"), icon: "undo", name: word("state.restore") },
    () => void restore(),
  );
  function tell(words: string): void {
    say(told, words);
    told.hidden = words === "";
  }
  async function restore(): Promise<void> {
    const asked = state;
    if (!asked || !isFromHere()) {
      return;
    }
    const outcome = await page.restoreState(asked.data).then(
      () => word("state.restored"),
      (error: unknown) =>
        word("state.refused", { why: error instanceof Error ? error.message : String(error) }),
    );
    if (state?.data === asked.data) {
      tell(outcome);
    }
  }
  return {
    key,
    told,
    show({ comments }: View, item: Draft["item"]): void {
      const { comment } = comments.get(threadIdOf(item)) ?? {};
      const details = comment ? snapshotsOf(comment).map((one) => one["sf:snapshot"]) : [];
      const { pageState, url = "" } = details.find((one) => one.pageState) ?? {};
      pageOfState = url;
      if (pageState?.data !== state?.data) {
        state = pageState;
        tell("");
        key.title = word("state.restoreHelp", { description: state?.description ?? "" });
      }
      key.hidden = !(state && isFromHere() && page.offers("state"));
    },
  };
}
