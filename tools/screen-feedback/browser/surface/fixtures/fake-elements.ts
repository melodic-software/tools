export class FakeElement extends EventTarget {
  readonly children: unknown[] = [];
  readonly style = {};
  readonly dataset = {};
  readonly localName: string;
  hidden = false;
  value = "";
  title = "";
  textContent = "";
  type = "";

  constructor(localName: string) {
    super();
    this.localName = localName;
  }
  append(...children: readonly unknown[]): void {
    this.children.push(...children);
  }
  all(localName: string): FakeElement[] {
    const inside = this.children.filter((one) => one instanceof FakeElement);
    return inside.flatMap((one) => [
      ...(one.localName === localName ? [one] : []),
      ...one.all(localName),
    ]);
  }
  setAttribute(): void {}
  toggleAttribute(name: string, isOn: boolean): void {
    if (name === "hidden") {
      this.hidden = isOn;
    }
  }
  focus(): void {}
  select(): void {}
  click(): void {
    this.dispatchEvent(new Event("click"));
  }
}

export function fakeElements(): void {
  const document = {
    createElement: (localName: string) => new FakeElement(localName),
    createElementNS: (_space: string, localName: string) => new FakeElement(localName),
  };
  Object.assign(globalThis, { document });
}
