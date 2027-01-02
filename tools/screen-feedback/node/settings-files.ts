import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

import { NotSet, type SettingsPlace } from "../core/open-settings.ts";
import { type Given, isRecord, layers, withChanges } from "../core/settings.ts";
import { themeFiles } from "./theme-files.ts";
import { watchFolder } from "./watch-folder.ts";
import { behindLinks, textIn, writeAside } from "./write-aside.ts";

export const folderInRepository = ".screen-feedback";
export const folderOfUser = (): string =>
  join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "screen-feedback");
const settingsIn = (folder: string): string => behindLinks(join(folder, "settings.json"));
const themesIn = (folder: string): ReturnType<typeof themeFiles> =>
  themeFiles(join(folder, "themes"));

function objectIn(text: string): Given | undefined {
  try {
    const found: unknown = JSON.parse(text);
    return isRecord(found) ? found : undefined;
  } catch {
    return undefined;
  }
}

interface SettingsFiles extends SettingsPlace {
  watch(changed: () => void, cleanUp: AsyncDisposableStack): void;
}

export function settingsFiles(workingCopy: string): SettingsFiles {
  const [ofRepository, ofUser] = [join(workingCopy, folderInRepository), folderOfUser()];
  const paths = { repository: settingsIn(ofRepository), user: settingsIn(ofUser) };
  const themes = { repository: themesIn(ofRepository), user: themesIn(ofUser) };
  const lastGood = new Map<string, Given>();

  function read(path: string): { given: Given; mistakes: string[]; why?: string } {
    const before = lastGood.get(path);
    const holds = before ? "what it said before still holds" : "nothing in it holds";
    const without = (why: string) => ({
      given: before ?? {},
      why,
      mistakes: [`${path} ${why}, so ${holds}.`],
    });
    let found: Given | undefined;
    try {
      found = objectIn(textIn(path) ?? "{}");
    } catch (error) {
      return without(`cannot be read (${(error as Error).message})`);
    }
    if (!found) {
      return without("is not an object in JSON");
    }
    lastGood.set(path, found);
    return { given: found, mistakes: [] };
  }

  return {
    read() {
      const [repository, user] = [read(paths.repository), read(paths.user)];
      const own = layers.map((from) => ({ from, ...themes[from].read() }));
      return {
        given: { repository: repository.given, user: user.given },
        themes: own.flatMap(({ from, themes: some }) => some.map((theme) => ({ ...theme, from }))),
        mistakes: [
          ...repository.mistakes,
          ...user.mistakes,
          ...own.flatMap(({ mistakes }) => mistakes),
        ],
      };
    },
    keep(layer, changes) {
      const path = paths[layer];
      writeAside(path, () => {
        const { given, why } = read(path);
        if (why !== undefined) {
          throw new NotSet(`${path} ${why}. Correct it first.`);
        }
        return `${JSON.stringify(withChanges(given, changes), undefined, 2)}\n`;
      });
    },
    keepTheme: (layer, theme) => themes[layer].keep(theme),
    dropTheme: (layer, name) => themes[layer].drop(name),
    watch(changed, cleanUp) {
      for (const layer of layers) {
        const path = paths[layer];
        const isWanted = (name: string): boolean => name === basename(path);
        watchFolder({ folder: dirname(path), isWanted, changed }, cleanUp);
        themes[layer].watch(changed, cleanUp);
      }
    },
  };
}
