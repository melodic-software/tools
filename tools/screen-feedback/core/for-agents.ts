import { type Item, isResponse, type Some } from "./annotation.ts";
import { isAboutRequest, type State, threadIdOf } from "./log.ts";

type Known = Pick<State, "threads">;
type Agent = string | undefined;

export const agentsAskedBy = ({ threads }: Known, items: readonly Item[]): ReadonlySet<Agent> =>
  new Set(
    items.flatMap((item) => {
      const thread = threads.get(threadIdOf(item));
      return thread && isAboutRequest(thread) ? [thread.request.creator.name] : [];
    }),
  );

export const isFor = (agents: ReadonlySet<Agent>, agent: Agent): boolean =>
  agents.size === 0 || agents.has(agent);

export function apartByAgent(state: Known, items: Some<Item>): Some<Item>[] {
  const nameFor = (item: Item): Agent => [...agentsAskedBy(state, [item])][0];
  const inAnswers = new Map(
    items
      .filter(isResponse)
      .flatMap((response) =>
        response["sf:response"].answers
          .flatMap((answer) => ("comments" in answer && answer.comments) || [])
          .map((comment) => [comment, nameFor(response)] as const),
      ),
  );
  const byAgent = Map.groupBy(items, (item) => nameFor(item) ?? inAnswers.get(threadIdOf(item)));
  return [...byAgent.values()] as Some<Item>[];
}
