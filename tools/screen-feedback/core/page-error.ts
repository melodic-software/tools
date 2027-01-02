import { masked } from "./mask.ts";
import { anyUrl, recordedUrl } from "./url.ts";

const mostLetters = 300;
const stack = /\n\s+at /;
const quoted = /"[\s\S]*"|"[\s\S]*$/g;

export function messageWithoutContent(said: string): string {
  const [message = ""] = said.split(stack);
  const [firstLine = ""] = message
    .replaceAll(quoted, '"…"')
    .replaceAll(anyUrl, (one) => recordedUrl(one))
    .split("\n");
  return masked(firstLine).slice(0, mostLetters);
}
