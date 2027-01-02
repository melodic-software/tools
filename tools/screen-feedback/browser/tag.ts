import { type Given, mistakeIn, readWritten, withChanges } from "../core/settings.ts";
import type { Intake } from "./deliveries/intake.ts";
import type { FilesOfPage } from "./files-of-page.ts";

export interface Tag {
  readonly intake: Intake;
  readonly replies?: string;
  readonly version?: string;
  readonly notice?: string;
  readonly files: FilesOfPage;
  readonly settings: Given;
}
const isNumberOfIssue = /^[1-9]\d*$/;

export function readTag(written: Readonly<Record<string, string | undefined>>, page: string): Tag {
  const { repository, issueNumber, version, notice, request, callouts, replies, ...rest } = written;
  const { endpoint = "/v1/intake", ...others } = rest;
  const onPage = (address: string): string =>
    URL.canParse(address, page) ? new URL(address, page).href : address;
  const given = Object.entries(others).map(([name, text = ""]) => readWritten(name, text));
  const mistakes = [
    ...(repository ? [] : ['"repository" is missing. It is the owner and the name: example/app.']),
    ...(issueNumber === undefined || isNumberOfIssue.test(issueNumber)
      ? []
      : [`"issue-number" is the number of an issue or a pull request, not "${issueNumber}".`]),
    ...given.flatMap(({ name, value }) => mistakeIn(name, value) ?? []),
  ];
  if (!repository || mistakes.length > 0) {
    throw new Error(`The script tag of screen-feedback: ${mistakes.join(" ")}`);
  }
  return {
    intake: {
      endpoint: onPage(endpoint),
      repository,
      ...(issueNumber === undefined
        ? { kind: "new-issue" }
        : { kind: "issue", issueNumber: Number(issueNumber) }),
    },
    ...(replies !== undefined && { replies: onPage(replies) }),
    ...(version !== undefined && { version }),
    ...(notice !== undefined && { notice }),
    files: {
      ...(request !== undefined && { request }),
      ...(callouts !== undefined && { callouts }),
    },
    settings: given.reduce<Given>(
      (all, { name, value }) => withChanges(all, { [name]: value }),
      {},
    ),
  };
}
