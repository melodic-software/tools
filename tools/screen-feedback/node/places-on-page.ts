import { type Selectors, selectorsIn, type WrittenPlace } from "../core/selectors.ts";
import type { Described } from "../core/wire.ts";
import type { SessionForCommand } from "./slice-command.ts";

const patienceMilliseconds = 2000;

export class NoPage extends Error {}

export interface PageFor {
  readonly url: string;
  readonly isOpen: boolean;
  readonly canLookIn: boolean;
}

export async function pageFor(
  { window, ordinary, urlNow }: SessionForCommand,
  wanted = urlNow(),
): Promise<PageFor> {
  if (wanted === undefined) {
    throw new NoPage();
  }
  const canLookIn = wanted === window.url() || window.isAt(wanted);
  if (canLookIn) {
    return { url: window.url() ?? wanted, canLookIn, isOpen: true };
  }
  const url = ordinary.isAt(wanted) ? wanted : await window.addressFor(wanted);
  return { url, canLookIn, isOpen: ordinary.isAt(url) };
}

export async function thingsOf(
  written: readonly WrittenPlace[],
  { window }: SessionForCommand,
): Promise<Described> {
  const found: (Selectors | null)[] = written.map(() => null);
  const inFrames = Map.groupBy(written.entries(), ([, { frame }]) => frame);
  await Promise.all(
    [...inFrames].map(async ([frame, all]) => {
      const selectors = all.map(([, one]) => selectorsIn(one));
      const lookup = { frame, patience: patienceMilliseconds };
      const described = await window.thingsAt(selectors, lookup);
      all.forEach(([index], place) => {
        found[index] = described[place] ?? null;
      });
    }),
  );
  return found;
}
