import type { TextQuoteSelector } from "./generated/feedback-log.ts";
import { limits } from "./limits.ts";

interface Part {
  readonly start: number;
  readonly end: number;
}

const isInPair = (text: string, at: number): boolean => (text.codePointAt(at - 1) ?? 0) > 0xffff;
function wordBefore(text: string, start: number): number {
  const word = text.lastIndexOf(" ", start - 2) + 1;
  const farthest = Math.max(0, start - limits.lettersOfWordAroundQuote);
  return word >= farthest ? word : farthest - (isInPair(text, farthest) ? 1 : 0);
}
function wordAfter(text: string, end: number): number {
  const space = text.indexOf(" ", end + 1);
  const word = space < 0 ? text.length : space;
  const farthest = end + limits.lettersOfWordAroundQuote;
  return word <= farthest ? word : farthest + (isInPair(text, farthest) ? 1 : 0);
}

export function quoteOf(unmaskedText: string, part: Part, row: Part = part): TextQuoteSelector {
  let { start, end } = row;
  const occursOnce = (): boolean => {
    const text = unmaskedText.slice(start, end);
    return unmaskedText.indexOf(text) === unmaskedText.lastIndexOf(text);
  };
  for (let words = 0; words < limits.wordsAroundQuote && !occursOnce(); words += 1) {
    start = wordBefore(unmaskedText, start);
    end = wordAfter(unmaskedText, end);
  }
  return {
    type: "TextQuoteSelector",
    exact: unmaskedText.slice(part.start, part.end),
    ...(start < part.start && { prefix: unmaskedText.slice(start, part.start) }),
    ...(end > part.end && { suffix: unmaskedText.slice(part.end, end) }),
  };
}
