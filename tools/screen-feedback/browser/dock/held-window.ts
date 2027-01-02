let giveUp: (() => void) | undefined;

export function holdWindow(next: (() => void) | undefined): void {
  giveUp = next;
}
export function givesUpHeldWindow({ key, type }: KeyboardEvent): boolean {
  const isGivenUp = giveUp !== undefined && key === "Escape" && type === "keydown";
  if (isGivenUp) {
    giveUp?.();
  }
  return isGivenUp;
}
