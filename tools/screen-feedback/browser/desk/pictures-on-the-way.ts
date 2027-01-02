export function picturesOnTheWay() {
  let coming: Promise<boolean> | undefined;
  return {
    isAny: (): boolean => coming !== undefined,
    areIn: async (): Promise<boolean> => (await coming) !== false,
    add(areIn: Promise<boolean>): void {
      const all = Promise.all([coming ?? true, areIn]).then((each) => each.every(Boolean));
      coming = all;
      void all.finally(() => {
        if (coming === all) {
          coming = undefined;
        }
      });
    },
  };
}
