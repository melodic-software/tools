import { type Item, isResponse, type Some } from "./annotation.ts";
import { isAboutRequest, type State, threadIdOf } from "./log.ts";

type Known = Pick<State, "threads">;
type Agent = string | undefined;
const anyAgent = Symbol("any agent");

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
  function ownerOf(item: Item): Agent | typeof anyAgent {
    const agents = agentsAskedBy(state, [item]);
    return agents.size === 0 ? anyAgent : [...agents][0];
  }
  const inAnswers = new Map(
    items
      .filter(isResponse)
      .flatMap((response) =>
        response["sf:response"].answers
          .flatMap((answer) => ("comments" in answer && answer.comments) || [])
          .map((comment) => [comment, ownerOf(response)] as const),
      ),
  );
  const byAgent = Map.groupBy(items, (item) => {
    const owner = ownerOf(item);
    const thread = threadIdOf(item);
    const isNewInAnswer = inAnswers.has(thread) && !state.threads.has(thread);
    return owner === anyAgent && isNewInAnswer ? inAnswers.get(thread) : owner;
  });
  return [...byAgent.values()] as Some<Item>[];
}
