import type { Change, Pair, Scheme } from "../core/review.ts";

export const pictureIn = (hash: string): string | undefined =>
  hash.startsWith("#/") ? decodeURIComponent(hash.slice("#/".length)) : undefined;

export const pairIn = ({ pairs }: Change, ...wanted: readonly (Scheme | undefined)[]): Pair =>
  wanted.map((scheme) => pairs.find((one) => one.scheme === scheme)).find(Boolean) ??
  (pairs[0] as Pair);
