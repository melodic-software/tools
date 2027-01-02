import { isResponse } from "./annotation.ts";
import type { Request, Response } from "./generated/feedback-log.ts";
import type { Step } from "./generated/feedback-request.ts";
import { isAboutRequest, newestOf, type RequestThread, type State } from "./log.ts";
import { type AnswerToRequest, newestAnswers } from "./response.ts";
import { isStep } from "./unread-reply.ts";
import { isOnSameSite, pageAt, sameForEachSystem } from "./url.ts";

export interface RequestNow {
  readonly request: Request;
  readonly page: string;
  readonly isReplaced: boolean;
  readonly isWithdrawn: boolean;
  readonly isFinished: boolean;
  readonly answers: readonly AnswerToRequest[];
}

export function requestsOldestFirst({ threads }: Pick<State, "threads">): RequestThread[] {
  const order = ({ request: { created, id } }: RequestThread): string => `${created} ${id}`;
  return [...threads.values()]
    .filter(isAboutRequest)
    .toSorted((one, other) => (order(one) < order(other) ? -1 : 1));
}
const pageOf = ({ request }: RequestThread): string => pageAt(request.target[0].source);

export const responsesThatCount = ({ messages }: RequestThread): Response[] =>
  messages
    .map(({ item }) => item)
    .filter(isResponse)
    .filter((response) => response["sf:status"] !== "withdrawn");

export const timeOfLastMessage = ({ messages }: RequestThread): string =>
  newestOf(
    messages
      .filter((one) => one.by !== "agent" || !isStep(one.item))
      .map(({ item }) => item.created),
  );

export function requestsNow(state: Pick<State, "threads">): RequestNow[] {
  const threads = requestsOldestFirst(state);
  const newestOn = new Map(
    threads.map((thread) => [sameForEachSystem(pageOf(thread)), thread] as const),
  );
  return threads.map((thread) => {
    const responses = responsesThatCount(thread);
    const page = pageOf(thread);
    return {
      request: thread.request,
      page,
      isReplaced: newestOn.get(sameForEachSystem(page)) !== thread,
      isWithdrawn: thread.isWithdrawn,
      isFinished: responses.at(-1)?.["sf:response"].isFinished ?? false,
      answers: newestAnswers(responses.flatMap((one) => one["sf:response"].answers)),
    };
  });
}
export const pageOfStep = ({ page: own }: Pick<Step, "page">, page: string): string | undefined =>
  own !== undefined && isOnSameSite(own) && URL.canParse(own, page)
    ? new URL(own, page).href
    : undefined;
const pagesOf = ({ request, page }: RequestNow): string[] => [
  page,
  ...request["sf:request"].steps.flatMap((step) => {
    const own = pageOfStep(step, page);
    return own ?? [];
  }),
];
const requestsOn = (state: Pick<State, "threads">, page: string): RequestNow[] =>
  requestsNow(state).filter((one) =>
    pagesOf(one).map(sameForEachSystem).includes(sameForEachSystem(page)),
  );
const isOver = ({ isReplaced, isWithdrawn }: RequestNow): boolean => isReplaced || isWithdrawn;
export function requestOn(
  state: Pick<State, "threads">,
  page: string,
  isPutAway: (one: RequestNow) => boolean = () => false,
): RequestNow | undefined {
  const open = requestsOn(state, page).filter((one) => !isOver(one));
  return open.findLast((one) => !isPutAway(one)) ?? open.at(-1);
}
export const requestsOverOn = (state: Pick<State, "threads">, page: string): RequestNow[] =>
  requestsOn(state, page).filter(isOver);
