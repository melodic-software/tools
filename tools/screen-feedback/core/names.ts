import type { NumberedComment } from "./stored.ts";
import { pageAt } from "./url.ts";

export interface Name {
  readonly key: string;
  readonly number: number;
}

const largest = 2n ** 61n - 1n;
export function keyOfPage(url: string): string {
  let key = 7n;
  for (const letter of pageAt(url)) {
    key = (key * 1_114_127n + BigInt(letter.codePointAt(0) ?? 0)) % largest;
  }
  return key.toString(36);
}

export function namesOf(comments: readonly NumberedComment[]): ReadonlyMap<string, Name> {
  const onPage = new Map<string, number>();
  return new Map(
    comments.map(({ comment, pageKey }, before) => {
      const number = (onPage.get(pageKey) ?? 0) + 1;
      onPage.set(pageKey, number);
      return [comment, { key: `c${before + 1}`, number }];
    }),
  );
}
