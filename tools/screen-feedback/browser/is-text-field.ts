export const isTextField = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.matches("textarea, input:not([type='radio'], [type='checkbox'])");
