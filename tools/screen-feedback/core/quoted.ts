const unseen = /[[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]--[\u{200C}\u{200D}]]/gv;
const namedKind = /^([\w-]+) "(.*)"$/s;
const between = '" in "';
const plainSelector =
  /^(?:\[[\w-]+="[^\s"]*"\]|[^\s"[\]])+(?: >{1,3} (?:\[[\w-]+="[^\s"]*"\]|[^\s"[\]])+)*$/;

function escaped(letter: string): string {
  const inJson = JSON.stringify(letter).slice(1, -1);
  return inJson === letter ? `\\u{${letter.codePointAt(0)?.toString(16)}}` : inJson;
}
export const inOneLine = (text: string): string => text.replaceAll(unseen, escaped);
const inUnits = (letter: string): string =>
  letter
    .split("")
    .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
    .join("");
export const jsonInOneLine = (told: unknown): string =>
  JSON.stringify(told).replaceAll(unseen, inUnits);
export const quoted = (text: string): string => inOneLine(JSON.stringify(text));

export const selectorInText = (selector: string): string =>
  plainSelector.test(selector) && inOneLine(selector) === selector ? selector : quoted(selector);

export function quotedName(name: string): string {
  const [, kind, said] = namedKind.exec(name) ?? [];
  if (kind === undefined || said === undefined) {
    return /^[\w-]+$/.test(name) ? name : quoted(name);
  }
  const [own = "", ...row] = said.split(between);
  const inRow = row.length > 0 ? ` in ${quoted(row.join(between))}` : "";
  return `${kind} ${quoted(own)}${inRow}`;
}
