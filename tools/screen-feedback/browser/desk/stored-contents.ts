import { contentOf, type Edit } from "../../core/edit.ts";

type Item = Edit["item"];

export function storedContents() {
  const storedAs = new Map<string, string | undefined>();
  const unanswered = new Map<string, readonly string[]>();
  return {
    get: (id: string): string | undefined => storedAs.get(id),
    set: (id: string, content: string | undefined): void => void storedAs.set(id, content),
    ask({ item, unanswered: before = [] }: Edit): void {
      unanswered.set(item.id, [...before, contentOf(item)]);
    },
    noteAnswer: (id: string): void => void unanswered.delete(id),
    noteStored({ item }: Edit): void {
      storedAs.set(item.id, contentOf(item));
      unanswered.delete(item.id);
    },
    isChanged: (item: Item): boolean => contentOf(item) !== storedAs.get(item.id),
    basedOnStored(item: Item): Edit {
      const basedOn = storedAs.get(item.id);
      const asked = unanswered.get(item.id);
      return {
        item,
        ...(basedOn !== undefined && { basedOn }),
        ...(asked && { unanswered: asked }),
      };
    },
    learnFrom({ item, basedOn, unanswered: asked }: Edit): void {
      if (basedOn !== undefined) {
        storedAs.set(item.id, basedOn);
      }
      if (asked) {
        unanswered.set(item.id, asked);
      }
    },
  };
}
