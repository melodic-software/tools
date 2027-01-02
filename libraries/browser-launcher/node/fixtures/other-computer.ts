import { environmentWithoutScreen } from "../without-screen.ts";

export const environmentWithoutWindows: NodeJS.ProcessEnv = {
  ...environmentWithoutScreen,
  DISPLAY: ":none",
};

export const commandPromptThatSays = (text: string): string =>
  `[ "$1" = /u ] && code=UTF-16LE || code=CP850; echo "${text}" | iconv -f UTF-8 -t $code`;

const releases = { "a Linux desktop": "6.18.0-generic", WSL: "6.18.0-microsoft-standard-WSL2" };

export const pretendToBeOn = (computer: keyof typeof releases): string => `
import os from "node:os";
import { syncBuiltinESMExports } from "node:module";
os.release = () => ${JSON.stringify(releases[computer])};
syncBuiltinESMExports();
`;
