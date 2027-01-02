import assert from "node:assert/strict";
import { test } from "node:test";

import { pictureBox } from "./picture-box.ts";

class FakeElement {
  readonly offsetWidth = 200;
  readonly clientWidth = 200;
  readonly clientHeight = 200;
  readonly clientLeft = 0;
  readonly clientTop = 0;
  getBoundingClientRect() {
    return { x: 0, y: 0, width: 200, height: 200 };
  }
}
class FakePicture extends FakeElement {
  readonly naturalWidth = 100;
  readonly naturalHeight = 100;
}
class FakeBox {
  readonly x: number;
  readonly y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }
}

function cornerAt(objectPosition: string): readonly number[] {
  Object.assign(globalThis, {
    HTMLElement: FakeElement,
    HTMLImageElement: FakePicture,
    HTMLVideoElement: class {},
    HTMLCanvasElement: class {},
    DOMRect: FakeBox,
    getComputedStyle: () => ({ objectFit: "none", objectPosition, getPropertyValue: () => "0px" }),
  });
  const { x, y } = pictureBox(new FakePicture() as unknown as Element);
  return [x, y];
}

test("a picture is found where a share or a length places it", () => {
  assert.deepEqual(cornerAt("50% 50%"), [50, 50]);
  assert.deepEqual(cornerAt("10px -20px"), [10, -20]);
});

test("a picture is found where a distance from the right and the bottom places it", () => {
  assert.deepEqual(cornerAt("calc(100% - 10px) calc(100% - 20px)"), [90, 80]);
  assert.deepEqual(cornerAt("0% calc(-5px + 50%)"), [0, 45]);
});
