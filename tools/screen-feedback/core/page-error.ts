import { masked } from "./mask.ts";
import { anyUrl, isSecretName, recordedUrl } from "./url.ts";

const mostLetters = 300;
const mostRead = 10_000;
const stack = /\n\s+at /;
const quoted = /"[\s\S]*"|"[\s\S]*$/g;

const field = /([^?&#;,=]+)=[^&#;,]+/g;

function withoutFields(word: string): string {
  const path = /[/=]/.test(word) ? word.replace(/\?.+/, "") : word;
  return path.replaceAll(field, (whole, name: string) =>
    isSecretName(name) ? `${name}=…` : whole,
  );
}

export function messageWithoutContent(said: string): string {
  const [message = ""] = said.slice(0, mostRead).split(stack);
  const [firstLine = ""] = message
    .replaceAll(quoted, '"…"')
    .replaceAll(anyUrl, (one) => recordedUrl(one))
    .replaceAll(/[^\s"]+/g, withoutFields)
    .split("\n");
  return masked(firstLine).slice(0, mostLetters);
}
