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
  readonly agent?: string;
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
const placeOf = (thread: RequestThread): string =>
  JSON.stringify([sameForEachSystem(pageOf(thread)), thread.request.creator.name]);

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
  const newestAt = new Map(threads.map((thread) => [placeOf(thread), thread]));
  return threads.map((thread) => {
    const responses = responsesThatCount(thread);
    const { name } = thread.request.creator;
    return {
      request: thread.request,
      page: pageOf(thread),
      ...(name !== undefined && { agent: name }),
      isReplaced: newestAt.get(placeOf(thread)) !== thread,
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
export function requestsOpenOn(
  state: Pick<State, "threads">,
  page: string,
  isPutAway: (one: RequestNow) => boolean = () => false,
): RequestNow[] {
  const open = requestsOn(state, page).filter((one) => !isOver(one));
  const { away = [], here = [] } = Object.groupBy(open, (one) =>
    isPutAway(one) ? "away" : "here",
  );
  const newest = new Map([...away, ...here].map((one) => [one.agent, one]));
  return open.filter((one) => newest.get(one.agent) === one);
}
export const requestOn = (
  state: Pick<State, "threads">,
  page: string,
  agent?: string,
): RequestNow | undefined => requestsOpenOn(state, page).find((one) => one.agent === agent);
export const requestsOverOn = (state: Pick<State, "threads">, page: string): RequestNow[] =>
  requestsOn(state, page).filter(isOver);
