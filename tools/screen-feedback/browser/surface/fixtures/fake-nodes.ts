import { fakePage } from "./fake-page.ts";

export class FakeNode extends EventTarget {
  hidden = false;
  disabled = false;
  value = "";
  title = "";
  textContent = "";
  readonly tag: string;
  readonly dataset = {};
  readonly classList = { add: () => undefined, toggle: () => undefined };
  readonly children: FakeNode[] = [];
  constructor(tag: string) {
    super();
    this.tag = tag;
  }
  get childElementCount(): number {
    return this.children.length;
  }
  append(...nodes: (FakeNode | string)[]): void {
    for (const one of nodes) {
      if (typeof one === "string") {
        this.textContent += one;
      } else {
        this.children.push(one);
      }
    }
  }
  replaceChildren(...nodes: FakeNode[]): void {
    this.children.splice(0, this.children.length, ...nodes);
  }
  contains(): boolean {
    return false;
  }
  matches(): boolean {
    return false;
  }
  getRootNode(): unknown {
    return { activeElement: null };
  }
  setAttribute(): void {}
  toggleAttribute(name: string, isOn: boolean): void {
    if (name === "hidden") {
      this.hidden = isOn;
    }
  }
  focus(): void {}
  words(): string {
    return [this.textContent, ...this.children.map((one) => one.words())].join(" ");
  }
}

export function fakeNodes(url: string) {
  fakePage(url);
  const made: FakeNode[] = [];
  const createElement = (tag: string): FakeNode => {
    const node = new FakeNode(tag);
    made.push(node);
    return node;
  };
  Object.assign(document, {
    createElement,
    createElementNS: (_: string, tag: string) => createElement(tag),
  });
  return {
    words: (): string => made.map(({ textContent }) => textContent).join(" "),
    key(words: string): FakeNode {
      const found = made.findLast((one) => one.tag === "button" && one.words().trim() === words);
      if (!found) {
        throw new Error(`There is no key ${words}`);
      }
      return found;
    },
  };
}
