import { isTextField } from "../is-text-field.ts";
import type { Desk } from "../slice.ts";
import { writtenOn } from "../surface/typed-now.ts";

type Act = "undo" | "redo";

const modifier = /^(?:Control|Meta|Shift|Alt)$/;
function actOf({ ctrlKey, metaKey, altKey, shiftKey, key }: KeyboardEvent): Act | undefined {
  if (!(ctrlKey || metaKey) || altKey) {
    return undefined;
  }
  const letter = key.toLowerCase();
  if (letter === "y" && !shiftKey) {
    return "redo";
  }
  return letter === "z" ? (shiftKey ? "redo" : "undo") : undefined;
}

export function undoByKey(root: ShadowRoot, drafts: Desk["drafts"]) {
  let lastAtAct: object | undefined;
  let lastAtTyping: object | undefined;
  let isInRow = false;
  const isPossible = { undo: drafts.canUndo, redo: drafts.canRedo };
  function takes(event: KeyboardEvent): boolean {
    const act = actOf(event);
    if (!act || !isPossible[act]()) {
      return false;
    }
    event.preventDefault();
    isInRow = true;
    void drafts[act]();
    return true;
  }
  function takesBackDeletion(event: KeyboardEvent): boolean {
    const deletion = drafts.lastDeletion();
    return (
      actOf(event) === "undo" &&
      deletion !== undefined &&
      deletion !== lastAtTyping &&
      (isInRow || deletion !== lastAtAct)
    );
  }
  function noteAct(): void {
    lastAtAct = drafts.lastDeletion();
    isInRow = false;
  }
  root.addEventListener("pointerdown", noteAct, true);
  root.addEventListener(
    "input",
    () => {
      lastAtTyping = drafts.lastDeletion();
    },
    true,
  );
  root.addEventListener(
    "keydown",
    (event) => {
      const isOther = event instanceof KeyboardEvent && !(modifier.test(event.key) || actOf(event));
      if (isOther) {
        noteAct();
      }
    },
    true,
  );
  root.addEventListener("keydown", (event) => {
    if (!(event instanceof KeyboardEvent) || event.defaultPrevented) {
      return;
    }
    if (takesBackDeletion(event) || !isTextField(event.target)) {
      takes(event);
    }
  });
  return {
    takes,
    takesAfterDeletion: (event: KeyboardEvent): boolean =>
      takesBackDeletion(event) && !writtenOn(event.composedPath()) && takes(event),
  };
}
