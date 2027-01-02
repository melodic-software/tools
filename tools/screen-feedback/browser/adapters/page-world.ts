import { newIdAlsoOnPlainHttp } from "../../core/annotation.ts";
import type { Feedback } from "../adapter.ts";
import { fromBase64 } from "../base64.ts";
import {
  checkedBox,
  checkedLists,
  checkedPageState,
  checkedThing,
  checkedValues,
} from "./check-handed-over.ts";
import type { AdapterHere, ObjectsHere } from "./hear-adapter.ts";

type Called = "objects" | "screenshot" | "onChange" | "connect";
export interface CallsOfWorld extends ObjectsHere, Omit<AdapterHere, Called> {
  screenshot(): Promise<string | undefined>;
  connect(): void;
}
type Call = keyof CallsOfWorld;
export interface AskedOfWorld {
  readonly id: string;
  readonly call: Call;
  readonly given: readonly unknown[];
}
export type ToldByWorld =
  | { readonly id: string; readonly value?: unknown }
  | { readonly id: string; readonly refused: string }
  | { readonly isChanged: true }
  | FeedbackTold;
type FeedbackTold = {
  [Call in keyof Feedback]: {
    readonly feedback: Call;
    readonly given: Partial<Parameters<Feedback[Call]>>;
  };
}[keyof Feedback];
export const answerOf = (name: string): string => `${name}-answer`;

export function pageWorld(name: string): AdapterHere {
  const waiting = new Map<string, PromiseWithResolvers<unknown>>();
  let hear = (): void => undefined;
  let feedback: Feedback | undefined;
  let answered: { readonly id: string; readonly value?: unknown } | undefined;

  function hearPage(told: FeedbackTold): void {
    if (told.feedback === "keepClear") {
      const [box] = told.given;
      feedback?.keepClear(box && checkedBox(box));
    } else if (told.feedback === "startComment") {
      const [on] = told.given;
      if (on) {
        feedback?.startComment(on);
      }
    } else if (told.feedback === "open" || told.feedback === "close") {
      feedback?.[told.feedback]();
    }
  }
  addEventListener(answerOf(name), (event) => {
    const told: ToldByWorld = JSON.parse((event as CustomEvent<string>).detail);
    if ("isChanged" in told) {
      hear();
      return;
    }
    if ("feedback" in told) {
      hearPage(told);
      return;
    }
    const asked = waiting.get(told.id);
    waiting.delete(told.id);
    if ("refused" in told) {
      asked?.reject(new Error(told.refused));
    } else if (asked) {
      asked.resolve(told.value);
    } else {
      answered = told;
    }
  });
  function tell(asked: AskedOfWorld): void {
    dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(asked) }));
  }
  const askNow =
    <Name extends Call>(call: Name) =>
    (...given: Parameters<CallsOfWorld[Name]>): ReturnType<CallsOfWorld[Name]> => {
      const id = newIdAlsoOnPlainHttp();
      tell({ id, call, given });
      const value = answered?.id === id ? answered.value : undefined;
      answered = undefined;
      return value as ReturnType<CallsOfWorld[Name]>;
    };
  const askLater =
    <Name extends Call>(call: Name) =>
    (
      ...given: Parameters<CallsOfWorld[Name]>
    ): Promise<Awaited<ReturnType<CallsOfWorld[Name]>>> => {
      const id = newIdAlsoOnPlainHttp();
      const asked = Promise.withResolvers<unknown>();
      waiting.set(id, asked);
      tell({ id, call, given });
      return asked.promise as Promise<Awaited<ReturnType<CallsOfWorld[Name]>>>;
    };
  const checked =
    <Given extends readonly unknown[], Value>(
      ask: (...given: Given) => Value | undefined,
      check: (value: Value) => Value | undefined,
    ) =>
    (...given: Given): Value | undefined => {
      const value = ask(...given);
      try {
        return value === undefined ? undefined : check(value);
      } catch (error) {
        reportError(error);
        return undefined;
      }
    };
  const screenshot = askLater("screenshot");
  const lists = checked(askNow("lists"), checkedLists);
  const connect = askNow("connect");
  return {
    pause: askNow("pause"),
    objects: {
      hitTest: checked(askNow("hitTest"), checkedThing),
      getByName: checked(askNow("getByName"), checkedThing),
      show: askLater("show"),
    },
    offers: askNow("offers"),
    readState: checked(askNow("readState"), checkedPageState),
    restoreState: askLater("restoreState"),
    values: checked(askNow("values"), checkedValues),
    setValue: askNow("setValue"),
    lists: () => lists() ?? [],
    act: askLater("act"),
    async screenshot() {
      const content = await screenshot();
      return content === undefined ? undefined : new Blob([fromBase64(content)]);
    },
    onChange(next) {
      hear = next;
    },
    connect(next) {
      feedback = next;
      connect();
    },
  };
}
