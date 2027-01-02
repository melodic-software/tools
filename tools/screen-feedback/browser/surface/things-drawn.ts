import type { Mark } from "../../core/compose.ts";
import { objectNamed } from "../../core/selectors.ts";
import type { Point } from "../../core/shapes.ts";
import type { DrawnObjects } from "../adapter.ts";
import { isPrivate } from "./private.ts";

export const thingDrawnAt = (things: DrawnObjects, element: Element, point: Point) =>
  element.matches("canvas") && !isPrivate(element) ? things.hitTest(point) : undefined;

export const withThing = (mark: Mark, { name }: { readonly name: string }): Mark => ({
  ...mark,
  target: { ...mark.target, "sf:covers": [objectNamed(name)] },
});
