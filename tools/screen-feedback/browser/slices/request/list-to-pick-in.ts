interface Shown {
  readonly node: Pick<HTMLElement, "contains">;
  readonly view: {
    readonly more: readonly Pick<HTMLElement, "contains">[];
    pick?(index: number): void;
  };
}

export function listToPickIn<One extends Shown>(
  all: readonly One[],
  focused: Element | null,
): One | undefined {
  const lists = all.filter(({ view }) => view.pick !== undefined);
  const own = lists.find(({ node, view }) =>
    [node, ...view.more].some((part) => part.contains(focused)),
  );
  return own ?? (lists.length === 1 ? lists[0] : undefined);
}
