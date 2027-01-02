import type { Browser } from "playwright-core";

export interface Command {
  readonly program: string;
  readonly given: readonly string[];
  readonly cwd?: string;
}

export interface PersistentProfile {
  readonly folder: string;
  readonly reachBrowser: (words: readonly string[], cleanUp: AsyncDisposableStack) => Command;
}

export interface HeadedBrowserAdapter {
  readonly name: string;
  readonly open: (cleanUp: AsyncDisposableStack) => Promise<Browser>;
  readonly persistentProfile: () => PersistentProfile;
  readonly addressOf: (address: string) => string;
}

/** What each file in browsers/ exports. Its name is the value of the setting. */
export interface BrowserAdapter {
  readonly name: string;
  /** Refuse to run in software, where people choose this browser for its real graphics. */
  readonly needsGraphicsCard: boolean;
  /** Hand over each clean-up before waiting for anything. It runs after success, failure and interruption alike. */
  readonly open: (cleanUp: AsyncDisposableStack) => Promise<Browser>;
  /** Its pages can record their own tab without asking anybody. Left out where the browser cannot. */
  readonly openForTabCapture?: BrowserAdapter["open"];
  /** Null when the browser draws in software, or when it cannot be known. */
  readonly findGraphicsCard: (browser: Browser) => Promise<string | null>;
  readonly whyNotHere?: () => string | undefined;
  /** The memory that these processes of the browser have for themselves alone. Left out where nobody can say. */
  readonly readProcessMegabytes?: (processes: readonly number[]) => Promise<number>;
  readonly headed?: HeadedBrowserAdapter | undefined;
}
