/** The pictures that are still being read, each for the comment that was open when they came. */
export function awaitedPictures(openNow: () => string | undefined) {
  const byComment = new Map<string | undefined, Promise<boolean>>();
  return {
    add(areIn: Promise<boolean>): Promise<boolean> {
      const id = openNow();
      const all = Promise.all([byComment.get(id) ?? true, areIn]).then((each) => {
        for (const [about, one] of byComment) {
          if (one === all) {
            byComment.delete(about);
          }
        }
        return each.every(Boolean);
      });
      byComment.set(id, all);
      return all;
    },
    alsoFor(copy: string, id: string): void {
      const areIn = byComment.get(id);
      if (areIn !== undefined) {
        byComment.set(copy, areIn);
      }
    },
    ofOpen(): Promise<boolean> | undefined {
      const id = openNow();
      const all = byComment.get(id) ?? byComment.get(undefined);
      return all?.then((areIn) => areIn && openNow() === id);
    },
  };
}
