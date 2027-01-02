const markedPrivate = "[data-private]";
export const secret = [
  'input[type="password" i]',
  '[autocomplete~="current-password" i]',
  '[autocomplete~="new-password" i]',
  '[autocomplete~="one-time-code" i]',
  '[autocomplete*="cc-" i]',
  markedPrivate,
].join();
const aboveThePage =
  ":is(:modal, :popover-open, :fullscreen, select:open *):not([data-screen-feedback])";

type Root = Document | ShadowRoot;
const closedRoots = new WeakMap<Element, ShadowRoot>();
export function addClosedRoot(root: ShadowRoot): void {
  closedRoots.set(root.host, root);
}
export const rootsIn = (root: Root = document): Root[] => [
  root,
  ...[...root.querySelectorAll("*")].flatMap((element) => {
    const inside = element.shadowRoot ?? closedRoots.get(element);
    return inside ? rootsIn(inside) : [];
  }),
];

function slotOf(node: Element | Text): Element | null {
  const closed = node.parentElement && closedRoots.get(node.parentElement);
  const slots = closed ? [...closed.querySelectorAll("slot")] : [];
  return node.assignedSlot ?? slots.find((one) => one.assignedNodes().includes(node)) ?? null;
}
const drawnIn = (element: Element): Element | null =>
  slotOf(element) ??
  element.parentElement ??
  (element.getRootNode() as Partial<ShadowRoot>).host ??
  null;
function isIn(element: Element, isIt: (one: Element) => boolean): boolean {
  for (let at: Element | null = element; at; at = drawnIn(at)) {
    if (isIt(at)) {
      return true;
    }
  }
  return false;
}
export const isMarkedPrivate = (element: Element): boolean =>
  isIn(element, (one) => one.matches(markedPrivate));
export function privatePartAround(element: Element): Element | undefined {
  let around: Element | undefined;
  isIn(element, (one) => {
    around = one.matches(markedPrivate) ? one : around;
    return false;
  });
  return around;
}
export function isTitlePrivate(): boolean {
  const title = document.querySelector("title");
  return title !== null && isMarkedPrivate(title);
}
export function isShownInPrivatePart(node: Element | Text): boolean {
  const slot = slotOf(node);
  return slot !== null && isMarkedPrivate(slot);
}
export const isPrivate = (element: Element): boolean => isIn(element, (one) => one.matches(secret));

export const columns = ["table-column", "table-column-group"];
function nearestWithBox(element: Element, drawnByOthers: readonly string[]): Element {
  let at: Element | null = element;
  while (at && drawnByOthers.includes(getComputedStyle(at).display)) {
    at = drawnIn(at);
  }
  return at ?? document.documentElement;
}

export const whatShows = (
  element: Element,
  drawnByOthers: readonly string[] = ["contents", ...columns],
): Element[] => [
  nearestWithBox(element, drawnByOthers),
  ...[element.closest("select")].filter((one) => one !== null),
];

export type WasPassword = (field: Element) => boolean;
export function privateParts(wasPassword: WasPassword): Set<Element> {
  const roots = rootsIn();
  const all = (selectors: string): Element[] =>
    roots.flatMap((root) => [...root.querySelectorAll(selectors)]);
  const isPrivate = (element: Element): boolean => element.matches(secret) || wasPassword(element);
  return new Set([
    ...[...all(secret), ...all("input").filter(wasPassword)].flatMap((one) => whatShows(one)),
    ...all(aboveThePage).filter((one) => isIn(one, isPrivate)),
  ]);
}
