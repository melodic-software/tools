import { make, say, slider } from "@melodic-software/design-system";

interface Given {
  readonly name: string;
  readonly scale: { readonly min: number; readonly max: number; readonly step: number };
  readonly start: number;
  readonly help: string;
  readonly read: (value: number) => string;
  readonly change: (value: number) => void;
  readonly isStartAnAnswer?: boolean;
}
export interface Slide {
  readonly node: HTMLElement;
  show(value: number | undefined): void;
}

export function slideOf(given: Given): Slide {
  const { name, scale, start, help, read, change } = given;
  const value = make("output", { class: "figures" });
  let isStill = given.isStartAnAnswer === true;
  const run = slider({
    name,
    scale,
    now: start,
    start,
    read,
    change,
    settle() {
      if (isStill) {
        change(start);
      }
    },
    look: "small",
  });
  return {
    node: make("div", { class: "slide", title: help }, run.node, value),
    show(next) {
      isStill = given.isStartAnAnswer === true && next === undefined;
      run.show(next ?? start);
      say(value, next === undefined ? "" : read(next));
    },
  };
}
