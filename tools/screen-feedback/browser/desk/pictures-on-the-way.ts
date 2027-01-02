export function picturesOnTheWay(openNow: () => string | undefined) {
  const coming = new Map<string | undefined, Promise<boolean>>();
  return {
    areIn(): Promise<boolean> | undefined {
      const id = openNow();
      const all = coming.get(id) ?? coming.get(undefined);
      return all?.then((areIn) => areIn && openNow() === id);
    },
    add(areIn: Promise<boolean>): Promise<boolean> {
      const id = openNow();
      const all = Promise.all([coming.get(id) ?? true, areIn]).then((each) => {
        if (coming.get(id) === all) {
          coming.delete(id);
        }
        return each.every(Boolean);
      });
      coming.set(id, all);
      return all;
    },
  };
}
