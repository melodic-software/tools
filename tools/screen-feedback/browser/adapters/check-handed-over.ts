import { fitting, type Values } from "@melodic-software/tuning-values/value.ts";

import type { PageState } from "../../core/details.ts";
import { limits } from "../../core/limits.ts";
import type { Box } from "../../core/shapes.ts";
import type { DrawnObjects, ListOfPage, StateNow } from "../adapter.ts";

type Drawing = ReturnType<DrawnObjects["hitTest"]>;
const copied = <One>(one: One): One => JSON.parse(JSON.stringify(one));
const areTexts = (...all: readonly unknown[]): boolean =>
  all.every((one) => typeof one === "string");

export function checkedDrawing(given: Drawing): Drawing {
  if (!given) {
    return undefined;
  }
  if (!areTexts(given.name)) {
    throw new TypeError("An object of screenFeedback.objects needs a name.");
  }
  return { name: given.name, box: checkedBox(given.box) };
}
export function checkedBox({ x, y, width, height }: Box): Box {
  if (![x, y, width, height].every(Number.isFinite)) {
    throw new TypeError("A box given to screenFeedback is not in pixels.");
  }
  return { x, y, width, height };
}
export const checkedState = ({ description, now }: StateNow): PageState =>
  checkedPageState({ description, now: JSON.stringify(now) });
export function checkedPageState({ description, now: text }: PageState): PageState {
  if (!areTexts(description, text)) {
    throw new TypeError(
      'screenFeedback.state.read gives "description", a text, and "now", as JSON.',
    );
  }
  if (text.length > limits.lettersOfState) {
    throw new RangeError(
      `"now" of screenFeedback.state has more than ${limits.lettersOfState} letters.`,
    );
  }
  return { description, now: text };
}
export function checkedValues(given: Values): Values {
  const values = copied(given);
  const mayBeShown = Object.values(values.values).every(
    (one) =>
      areTexts(one.label, one.group) &&
      [one.start, one.now].every((setting) => fitting(one, setting) !== undefined) &&
      (one.kind !== "number" || [one.min, one.max, one.step].every(Number.isFinite)),
  );
  if (!(areTexts(values.subject) && mayBeShown)) {
    throw new TypeError("screenFeedback.values.read does not fit the format values, version 1.");
  }
  return values;
}
export function checkedLists(given: readonly ListOfPage[]): readonly ListOfPage[] {
  const lists = copied(given);
  const entries = lists.flatMap((list) => list.entries);
  const all = [...lists, ...entries, ...entries.flatMap(({ actions }) => actions)];
  if (!all.every(({ id, title }) => areTexts(id, title))) {
    throw new TypeError("Each list, entry and action of screenFeedback.lists needs id and title.");
  }
  return lists;
}
