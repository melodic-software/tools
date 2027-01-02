import type { Adapter } from "../adapter.ts";

const name = "screenFeedback";

const nowInPage = () => Reflect.get(globalThis, name) as Adapter | undefined;

export function handedOver(changed: () => void): () => Adapter | undefined {
  const isVariable = Object.getOwnPropertyDescriptor(globalThis, name)?.configurable === false;
  if (isVariable) {
    return nowInPage;
  }
  let adapter = nowInPage();
  Object.defineProperty(globalThis, name, {
    configurable: true,
    enumerable: false,
    get: () => adapter,
    set(next: Adapter | undefined) {
      adapter = next;
      changed();
    },
  });
  return () => adapter;
}
