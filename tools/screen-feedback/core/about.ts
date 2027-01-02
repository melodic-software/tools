import { isAround } from "./around.ts";
import { originOf } from "./compose.ts";
import type { Comment, Target } from "./generated/feedback-log.ts";
import { ownKindOf } from "./own-targets.ts";
import { quoted, quotedName, selectorInText } from "./quoted.ts";
import { coveredBy, readSelectors, type Selectors, thingsOf } from "./selectors.ts";
import { pageAt } from "./url.ts";

type Place = Pick<Target, "source" | "selector" | "scope" | "sf:covers">;

function thingOf(selectors: Selectors | undefined, isAllOfIt = true): string {
  const { path, quote, name } = readSelectors(selectors);
  const exact = isAllOfIt ? `[${quote?.exact}]` : quote?.exact;
  const said = quote && quoted(`${quote.prefix ?? ""}${exact}${quote.suffix ?? ""}`);
  return (
    [path && selectorInText(path), said, name && quotedName(name)].filter(Boolean).join(", ") ||
    "the whole page"
  );
}

const ownKinds = { callout: "your callout", tool: "the feedback tool," };
const articles = { point: "a", rectangle: "a", ellipse: "an", drawing: "a" } as const;

type ClaimsById = ReadonlyMap<string, string>;

function claimedBy(target: Target, isDrawn: boolean, claims: ClaimsById): string {
  const said = coveredBy(target).callouts.map(
    (id) => `${ownKinds.callout} ${quoted(claims.get(id) ?? id)}`,
  );
  return said.length > 0 ? ` ${isDrawn ? "over" : "and"} ${said.join(" and ")}` : "";
}

function markedOn(target: Place, isEndOfArrow = false): string {
  const { selector } = target;
  const own = ownKindOf(target);
  if (own) {
    return `${ownKinds[own]} ${thingOf(selector)}`;
  }
  const { path = "", seconds, ...read } = readSelectors(selector);
  const shape = isEndOfArrow ? undefined : read.shape;
  const time = seconds === undefined ? "" : ` at ${seconds} s`;
  const drawn = shape ? `${articles[shape.kind]} ${shape.kind}` : "";
  const things = thingsOf(target);
  const { parts, objects } = coveredBy(target);
  const inside = [...parts.map(selectorInText), ...objects.map(quoted)];
  const on = inside.length > 0 ? ` on ${inside.join(" and ")}` : "";
  if (shape && (things.length > 1 || isAround(shape))) {
    const container = things.length > 1 ? `, in ${selectorInText(path)}` : "";
    const all = things.map((one) => thingOf(one)).join(" and ");
    return `${drawn} around ${all}${container}${on}${time}`;
  }
  return `${drawn && `${drawn} in `}${thingOf(selector, inside.length === 0)}${on}${time}`;
}

function aboutTarget(comment: Comment, target: Target, claims: ClaimsById): string {
  const from = originOf(comment, target);
  const isInOneFrame = JSON.stringify(from?.scope) === JSON.stringify(target.scope);
  const start =
    from && (isInOneFrame ? markedOn(from, true) : withFrames(markedOn(from, true), from));
  const what = start ? `an arrow from ${start} to ${markedOn(target, true)}` : markedOn(target);
  const isDrawn = from !== undefined || readSelectors(target.selector).shape !== undefined;
  return withFrames(what + claimedBy(target, isDrawn, claims), target);
}
function withFrames(what: string, { scope }: Place): string {
  const frames = typeof scope === "object" ? scope : [];
  const outside = frames.map(
    ({ selector }) => `in the frame ${selectorInText(readSelectors(selector).path ?? "")}`,
  );
  return [what, ...outside].join(", ");
}
export const aboutPlace = (place: Place): string => withFrames(markedOn(place), place);

export const aboutOf = (comment: Comment, claims: ClaimsById): string =>
  comment.target.map((target) => aboutTarget(comment, target, claims)).join("; ");

export function pageOf({ target: [{ source, scope }] }: Comment): string {
  const around = typeof scope === "object" ? scope.at(-1)?.source : scope;
  return pageAt(around ?? source);
}
