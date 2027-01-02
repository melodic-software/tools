import type { Values } from "../core/settings.ts";

export const isShortcut = (
  { altKey, shiftKey, ctrlKey, metaKey, code }: KeyboardEvent,
  { shortcut }: Pick<Values, "shortcut">,
): boolean => altKey && shiftKey && !ctrlKey && !metaKey && code === `Key${shortcut.at(-1)}`;
