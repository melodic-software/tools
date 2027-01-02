import { saveQueue } from "@melodic-software/design-system";

import { newResponse } from "#core/annotation.ts";
import { type Answers, onlyNew } from "#core/answering.ts";
import { contentOf, type Edit } from "#core/edit.ts";
import type { Response } from "#core/generated/feedback-log.ts";
import { Refused } from "#core/refused.ts";
import { isEmptyResponse, newestAnswers } from "#core/response.ts";

import type { Desk } from "../../slice.ts";

const retryMilliseconds = 2000;

interface Given {
  readonly session: Desk<"keep" | "drop" | "withdraw">["session"];
  readonly responses: Desk["responses"];
  readonly request: string;
  readonly failed: (error: unknown) => void;
}

interface Outcome {
  readonly isSent: boolean;
  readonly isComplete: boolean;
}

export function keepAnswers({ session, responses, request, failed }: Given) {
  let sent: Answers = [];
  let own: Response | undefined;
  let storedAs: string | undefined;
  let seen: string | undefined;
  let hasFailed = false;
  let going: Promise<Outcome> | undefined;
  let onItsWay: Response | undefined;
  let meanwhile: { readonly answers: Answers; readonly item: Response } | undefined;
  const written = new Set<string>();

  const editOf = (item: Response): Edit<Response> => ({
    item,
    ...(storedAs !== undefined && { basedOn: storedAs }),
  });
  async function store(item: Response): Promise<void> {
    const isEmpty = isEmptyResponse(item);
    await (isEmpty ? session.drop(editOf(item)) : session.keep(editOf(item)));
    storedAs = isEmpty ? undefined : contentOf(item);
    if (own === item) {
      responses.release(item.id);
    }
  }
  const queue = saveQueue<Response>({
    retryMilliseconds,
    retrying: () => failed(undefined),
    async send([item]) {
      try {
        await store(item);
      } catch (error) {
        if (error instanceof Refused) {
          hasFailed = true;
          responses.release(item.id);
          failed(error);
          return "stop";
        }
        throw error;
      }
      hasFailed = false;
      return "saved";
    },
  });
  const now = (): Answers =>
    meanwhile?.answers ?? newestAnswers([...sent, ...(own?.["sf:response"].answers ?? [])]);
  function write(answers: Answers, isFinished: boolean): Response {
    const said = { isFinished, answers: [...onlyNew(sent, answers)] };
    own = own ? { ...own, "sf:response": said } : newResponse(request, said);
    written.add(contentOf(own));
    hasFailed = false;
    queue.give(own);
    responses.hold({ ...editOf(own), unanswered: [...written] });
    return own;
  }
  function change(answers: Answers): void {
    if (going === undefined) {
      write(answers, false);
    } else {
      holdForLater(answers);
    }
  }
  function holdForLater(answers: Answers): void {
    const before = newestAnswers([...sent, ...(onItsWay?.["sf:response"].answers ?? [])]);
    const said = { isFinished: false, answers: [...onlyNew(before, answers)] };
    const item = { ...(meanwhile?.item ?? newResponse(request, said)), "sf:response": said };
    if (isEmptyResponse(item)) {
      meanwhile = undefined;
      responses.release(item.id);
    } else {
      meanwhile = { answers, item };
      written.add(contentOf(item));
      responses.hold({ item, unanswered: [...written] });
    }
  }
  function goOnAfter(arrived: Response | undefined): void {
    const later = meanwhile;
    going = undefined;
    onItsWay = undefined;
    meanwhile = undefined;
    if (!later) {
      return;
    }
    if (arrived) {
      sent = newestAnswers([...sent, ...arrived["sf:response"].answers]);
      own = later.item;
      storedAs = undefined;
    } else {
      responses.release(later.item.id);
    }
    write(later.answers, false);
  }
  async function sendOnce(
    isFinished: boolean,
    send: (response: Response) => Promise<boolean>,
  ): Promise<Outcome> {
    const item = write(now(), isFinished);
    onItsWay = item;
    let isSent = false;
    try {
      await queue.settled();
      isSent = !hasFailed && (await send(item));
      return { isSent, isComplete: isFinished && meanwhile === undefined };
    } finally {
      goOnAfter(isSent ? item : undefined);
    }
  }
  async function hasGone(): Promise<void> {
    while (going !== undefined) {
      await going.catch(() => undefined);
    }
  }

  return {
    now,
    hasDraft: (): boolean =>
      meanwhile !== undefined || (own !== undefined && !isEmptyResponse(own)),
    follow(counted: Answers, stored: Response | undefined): void {
      sent = counted;
      const content = contentOf(stored);
      const isForLater = stored !== undefined && stored.id === meanwhile?.item.id;
      if (content === seen || isForLater) {
        return;
      }
      seen = content;
      if (hasFailed || !queue.pending) {
        own = stored;
        storedAs = content;
      }
    },
    change,
    async deliver(
      isFinished: boolean,
      send: (response: Response) => Promise<boolean>,
    ): Promise<boolean> {
      let last: Outcome | undefined;
      while (going !== undefined) {
        last = await going.catch(() => undefined);
      }
      if (last?.isSent && last.isComplete) {
        return true;
      }
      going = sendOnce(isFinished, send);
      return (await going).isSent;
    },
    async withdraw(responses: readonly Pick<Response, "id">[]): Promise<void> {
      await hasGone();
      const answers = now();
      for (const { id } of responses) {
        await session.withdraw(id);
        write(answers, false);
      }
    },
    stop: (): void =>
      void hasGone()
        .then(() => queue.settled())
        .then(() => queue.dispose()),
  };
}
export type KeptAnswers = ReturnType<typeof keepAnswers>;
