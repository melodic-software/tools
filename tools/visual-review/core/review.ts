export const schemes = ["light", "dark", "forced"] as const;
export type Scheme = (typeof schemes)[number];
export interface Area {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface Pair {
  readonly scheme?: Scheme | undefined;
  readonly before?: string | undefined;
  readonly after?: string | undefined;
}
export interface Change {
  readonly picture: string;
  readonly title: string;
  readonly words: string;
  readonly area?: Area | undefined;
  readonly pairs: readonly Pair[];
}
export const hashOf = (picture: string): string => `#/${encodeURIComponent(picture)}`;
export const askedAbout = "data-control-change";

export interface Review {
  readonly title: string;
  readonly isCompared: boolean;
  readonly changes: readonly Change[];
}
