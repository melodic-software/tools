import type { PlaceState, Places } from "../core/contracts.ts";
import type { KnownComment } from "../core/query.ts";
import { isHere } from "./surface/describe.ts";

const worthShowing: readonly PlaceState[] = ["unsure", "hidden", "shown"];

export const placeToShow = (
  { comment, page }: Pick<KnownComment, "comment" | "page">,
  places: Places,
): string | undefined =>
  isHere(page)
    ? worthShowing
        .map((state) => comment.target.find(({ id }) => places[id] === state)?.id)
        .find((id) => id !== undefined)
    : undefined;
