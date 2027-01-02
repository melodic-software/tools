import assert from "node:assert/strict";
import { test } from "node:test";

import { isClear, seenBoxOf } from "./things.ts";

test("Black, red and yellow counted as transparent, because they end in a zero.", () => {
  const colors = ["rgb(0, 0, 0)", "rgb(255, 0, 0)", "rgb(255, 255, 0)", "rgba(0, 0, 0, 0.5)"];
  assert.deepEqual(colors.filter(isClear), []);
  const clear = ["transparent", "rgba(0, 0, 0, 0)", "oklch(0 0 0 / 0)", "color(srgb 0 0 0 / 0)"];
  assert.deepEqual(clear.filter(isClear), clear);
});

test("A black line below three clear sides counted as no border.", () => {
  const [clear, black] = ["rgba(0, 0, 0, 0)", "rgb(0, 0, 0)"];
  assert.equal(isClear(`${clear} ${clear} ${black}`), false);
  assert.equal(isClear(`${black} ${black} oklch(0 0 0 / 0)`), false);
  class Text {
    readonly data = "Bays";
  }
  const [words, whole] = [{ width: 30 }, { width: 90 }];
  let style: Readonly<Record<string, string>> = {};
  Object.assign(globalThis, {
    Text,
    Range: class {
      readonly selectNodeContents = () => undefined;
      readonly getBoundingClientRect = () => words;
    },
    HTMLImageElement: class {},
    HTMLVideoElement: class {},
    HTMLCanvasElement: class {},
    getComputedStyle: () => ({
      backgroundColor: clear,
      backgroundImage: "none",
      boxShadow: "none",
      borderWidth: "0px 0px 2px",
      ...style,
      getPropertyValue: (name: string) => style[name] ?? (name.endsWith("-color") ? black : "0px"),
    }),
  });
  const tab = { childNodes: [new Text()], getBoundingClientRect: () => whole };
  const boxWith = (color: string) => {
    style = {
      borderColor: `${black} ${black} ${color}`,
      "border-bottom-width": "2px",
      "border-bottom-color": color,
    };
    return seenBoxOf(tab as unknown as Element);
  };
  assert.equal(boxWith(black), whole);
  assert.equal(boxWith(clear), words);
});
