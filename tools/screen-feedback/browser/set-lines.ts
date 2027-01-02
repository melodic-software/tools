import type { Lines } from "../core/look.ts";

export function setLines(style: Pick<CSSStyleDeclaration, "setProperty">, lines: Lines): void {
  for (const [name, value] of Object.entries(lines)) {
    style.setProperty(name, value, name === "color-scheme" ? "important" : "");
  }
}
