import { isTextField } from "../is-text-field.ts";

interface Given {
  readonly root: ShadowRoot;
  readonly isLeaving: () => boolean;
  readonly isWriting: () => boolean;
}

export interface KeptFocus {
  letGo(): void;
  bringBack(): void;
  regain(): void;
}

export function keepFocus({ root, isLeaving, isWriting }: Given): KeptFocus {
  let taken: HTMLElement | undefined;
  let isLetGo = false;
  let before: HTMLElement | undefined;

  const isStillThere = (): boolean =>
    taken !== undefined && taken.tabIndex >= 0 && taken.checkVisibility();
  function regain(): void {
    if ((isWriting() || isStillThere()) && !(document.activeElement instanceof HTMLIFrameElement)) {
      taken?.focus();
    }
  }
  root.addEventListener(
    "blur",
    ({ target }) => {
      const isWanted = isLetGo || isLeaving();
      const isField = target instanceof HTMLElement && isTextField(target);
      taken = isField && !isWanted ? target : undefined;
      queueMicrotask(() => document.activeElement !== document.body && regain());
      setTimeout(regain);
    },
    true,
  );
  root.addEventListener(
    "focus",
    () => {
      taken = undefined;
    },
    true,
  );
  return {
    regain,
    letGo(): void {
      const { activeElement } = root;
      const focused = activeElement instanceof HTMLElement ? activeElement : undefined;
      before = focused?.matches(":focus-visible") ? focused : undefined;
      isLetGo = true;
      focused?.blur();
      isLetGo = false;
    },
    bringBack(): void {
      if (document.activeElement === document.body) {
        before?.focus();
      }
      before = undefined;
    },
  };
}
