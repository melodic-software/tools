const breaksLine = /[\p{Cc}\p{Zl}\p{Zp}]/gu;
const namedKind = /^([\w-]+) "(.*)"$/s;
const between = '" in "';

function escaped(letter: string): string {
  const inJson = JSON.stringify(letter).slice(1, -1);
  return inJson === letter ? `\\u{${letter.codePointAt(0)?.toString(16)}}` : inJson;
}
export const inOneLine = (text: string): string => text.replaceAll(breaksLine, escaped);
export const quoted = (text: string): string => inOneLine(JSON.stringify(text));

export function quotedName(name: string): string {
  const [, kind, said] = namedKind.exec(name) ?? [];
  if (kind === undefined || said === undefined) {
    return /^[\w-]+$/.test(name) ? name : quoted(name);
  }
  const [own = "", ...row] = said.split(between);
  const inRow = row.length > 0 ? ` in ${quoted(row.join(between))}` : "";
  return `${kind} ${quoted(own)}${inRow}`;
}
