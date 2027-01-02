import { make, say } from "@melodic-software/design-system";

import { button } from "../../keys.ts";
import type { PanelSlice } from "../../slice.ts";
import { word } from "../../strings.ts";

const styles = new URL("./version.css", import.meta.url).href;

const offerVersion: PanelSlice = ({ screen, drafts, areWordsAtRisk }) => {
  screen.wear(styles);
  let isLoading = false;
  let isMarking = false;
  const isBusy = (): boolean => isMarking || drafts.now() !== undefined || areWordsAtRisk();
  const key = button(
    { words: word("version.load"), help: word("version.loadHelp") },
    () => void load(),
    "small",
  );
  const notice = make("p", { role: "status" });
  const node = make("div", { class: "version" }, notice, key);

  async function load(mayLoad = (): boolean => true): Promise<void> {
    isLoading = true;
    if ((await drafts.areKept()) && mayLoad()) {
      location.reload();
    } else {
      isLoading = false;
    }
  }
  return {
    node,
    place: "front",
    show({ isOutdated, connection, settings, tool }) {
      node.hidden = !isOutdated || connection !== "connected";
      say(notice, node.hidden ? "" : word("version.ready"));
      isMarking = tool !== undefined;
      if (!node.hidden && settings.now.reload === "auto" && !isBusy() && !isLoading) {
        void load(() => !isBusy());
      }
    },
  };
};

export const version: PanelSlice = Object.assign(offerVersion, { settings: ["reload"] as const });
