import type { MenuRow } from "@melodic-software/design-system";

import { isUsable } from "./controls.ts";
import type { ContextAction, Tool, View } from "./slice.ts";

const sections: readonly ContextAction["section"][] = ["open", "change", "remove"];

const isOffered = ({ settings }: Pick<View, "settings">, control: string | undefined): boolean =>
  control === undefined || isUsable(settings.now, control);

export const rowsOfTools = (
  tools: readonly Tool[],
  view: Pick<View, "settings">,
  mark: (tool: Tool) => void,
): readonly MenuRow[] =>
  tools.flatMap((one) =>
    one.inPageMenu && isOffered(view, one.name)
      ? [{ ...one.inPageMenu, choose: () => mark(one) }]
      : [],
  );

/** The rows of a menu: first what opens something, last and apart what removes it. */
export const rowsFor = (
  actions: readonly ContextAction[],
  ...[thing, view, anchor]: Parameters<ContextAction["rowsOn"]>
): readonly MenuRow[] =>
  sections.flatMap((section) =>
    actions
      .filter((one) => one.section === section && one.about.includes(thing.about))
      .filter(({ control }) => isOffered(view, control))
      .flatMap((one) => one.rowsOn(thing, view, anchor))
      .map((row, at) => ({ ...row, isApart: section === "remove" && at === 0 })),
  );
