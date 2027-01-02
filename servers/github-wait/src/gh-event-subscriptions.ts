import { type GhRunner, parseExternalJson } from "@melodic-software/github-cli";

// Invariant: an account holds at most 100, and each stays for 24 hours unless it is deleted:
// https://docs.github.com/en/integrations/how-tos/using-github-event-streams
const MAX_SUBSCRIPTIONS = 100;
const RELEASE_CALL_TIMEOUT_MS = 5000;

interface Subscription {
  readonly id: string;
  readonly resourceUrl: string;
  readonly eventTypes: readonly string[];
}

function isSubscription(value: unknown): value is Subscription {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const { id, resourceUrl, eventTypes } = value as Partial<Record<keyof Subscription, unknown>>;
  return typeof id === "string" && typeof resourceUrl === "string" && Array.isArray(eventTypes);
}

async function listSubscriptions(
  runner: GhRunner,
  options: { readonly timeoutMs: number; readonly signal?: AbortSignal | undefined },
): Promise<readonly Subscription[]> {
  let stdout: string;
  try {
    stdout = await runner.runGh(
      [
        "event",
        "subscription",
        "list",
        "--limit",
        String(MAX_SUBSCRIPTIONS),
        "--json",
        "id,resourceUrl,eventTypes",
      ],
      options,
    );
  } catch {
    return [];
  }
  try {
    const listed = parseExternalJson(stdout, "gh event subscription list");
    return Array.isArray(listed) ? listed.filter(isSubscription) : [];
  } catch {
    return [];
  }
}

export async function releaseSubscriptions(
  runner: GhRunner,
  target: {
    readonly resourceUrl: string;
    readonly events: readonly string[];
    readonly signal?: AbortSignal | undefined;
  },
): Promise<void> {
  const effectiveSignal = target.signal?.aborted ? undefined : target.signal;
  const options = { timeoutMs: RELEASE_CALL_TIMEOUT_MS, signal: effectiveSignal };
  const wanted = new Set(target.events);
  const isOurs = ({ resourceUrl, eventTypes }: Subscription) =>
    resourceUrl === target.resourceUrl &&
    eventTypes.length === wanted.size &&
    eventTypes.every((type) => wanted.has(type));
  for (const { id } of (await listSubscriptions(runner, options)).filter(isOurs)) {
    await runner.runGh(["event", "subscription", "delete", id], options).catch(() => undefined);
  }
}
