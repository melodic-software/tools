import { make, type OwnIcon, say } from "@melodic-software/design-system";
import { strToU8, zipSync } from "fflate";

import { pageOf } from "#core/about.ts";
import { hasBody, timeNow } from "#core/annotation.ts";
import {
  filesIn,
  folderOfFile,
  nameOfFiles,
  nameOfLog,
  portableName,
  textOfLog,
  withDrafts,
} from "#core/copy-of-log.ts";
import { attachmentsOf } from "#core/files.ts";
import type { Comment, LogEvent, Reply } from "#core/generated/feedback-log.ts";
import { keyOfPage } from "#core/names.ts";
import { type KnownComment, knownComments } from "#core/query.ts";
import { Refused } from "#core/refused.ts";

import { quietButton } from "../../keys.ts";
import type { PanelSlice, View } from "../../slice.ts";
import { word } from "../../strings.ts";
import { commentsAsText } from "./as-text.ts";
import { actionToCopy, copyComment } from "./copy-comment.ts";

const saving: OwnIcon = {
  name: "save",
  lines: "M8 2.75v7.500M4.8 7.25 8 10.45 11.2 7.25M3 13.25h10",
};
const sheets: OwnIcon = { name: "copy", lines: "M5.500 5.500h7.500v8H5.500zM3 10.500v-8h7.500" };
const patienceMilliseconds = 60_000;
const withoutConnectionMilliseconds = 500;

const namesIn = (events: readonly LogEvent[]): ReadonlyMap<string, string> =>
  new Map(
    events
      .flatMap((event) => (event.type === "sent" ? event.batch.first.items : []))
      .filter(hasBody)
      .flatMap(attachmentsOf)
      .map(({ id, label = "" }) => [id, label]),
  );

function download(content: Uint8Array<ArrayBuffer>, name: string): void {
  const address = URL.createObjectURL(new Blob([content], { type: "application/zip" }));
  make("a", { href: address, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(address), patienceMilliseconds);
}

function copyBySelection(text: string, beside: HTMLElement): boolean {
  const field = make("textarea", { class: "unseen", readonly: true });
  field.value = text;
  beside.after(field);
  const { activeElement } = field.getRootNode() as ShadowRoot;
  field.select();
  const isCopied = document.execCommand("copy");
  field.remove();
  if (activeElement instanceof HTMLElement) {
    activeElement.focus();
  }
  return isCopied;
}

export const copy: PanelSlice<never> = ({ drafts, files, explain, tellDone }) => {
  let last: View | undefined;
  let gone = Promise.withResolvers<void>();
  const told = make("p", { class: "told", role: "status" });

  async function whileConnected<Found>(found: Promise<Found>): Promise<Found | undefined> {
    const { promise: isLate, resolve: late } = Promise.withResolvers<undefined>();
    void gone.promise.then(() => setTimeout(() => late(undefined), withoutConnectionMilliseconds));
    return Promise.race([found, isLate]);
  }
  function followConnection({ connection }: View): void {
    if (connection !== "connected") {
      gone.resolve();
    } else if (last && last.connection !== "connected") {
      gone = Promise.withResolvers();
    }
  }
  function writtenIn({ drafts: stored, unsaved }: View): readonly (Comment | Reply)[] {
    const all = [...stored, ...unsaved.map(({ item }) => item), ...drafts.onlyHere()];
    return [...new Map(all.map((one) => [one.id, one])).values()];
  }
  function commentsIn(view: View): KnownComment[] {
    const written = writtenIn(view);
    const known = new Set(view.numberedComments.map(({ comment }) => comment));
    const numbered = written.flatMap((item) =>
      item.motivation === "commenting" && !known.has(item.id)
        ? [{ comment: item.id, pageKey: keyOfPage(pageOf(item)) }]
        : [],
    );
    const numberedComments = [...view.numberedComments, ...numbered];
    return [...knownComments({ state: view.state, drafts: written, numberedComments }).values()];
  }

  async function contentsOf(events: readonly LogEvent[]) {
    const names = namesIn(events);
    const found = [...filesIn(events)].map(async (id) => {
      const label = names.get(id) ?? "picture.png";
      const whole = files
        .whole({ type: "Dataset", id, format: "", label })
        .then((file) => file?.arrayBuffer())
        .catch(() => undefined);
      const content = await whileConnected(whole);
      const path = `${nameOfFiles}/${folderOfFile(id)}/${portableName(label)}`;
      return { label, path, bytes: content && new Uint8Array(content) };
    });
    return Promise.all(found);
  }
  async function save(): Promise<void> {
    await whileConnected(drafts.areKept());
    if (!last) {
      return;
    }
    const at = timeNow();
    const { events, state } = last;
    const all = withDrafts(events, { items: writtenIn(last), state, at });
    const contents = await contentsOf(all.events);
    const stored = contents.flatMap(({ path, bytes }) =>
      bytes ? [[path, [bytes, { level: 0 }]] as const] : [],
    );
    download(
      zipSync({ [nameOfLog]: strToU8(textOfLog(all.events)), ...Object.fromEntries(stored) }),
      `${word("copy.name")}-${at.slice(0, 10)}.zip`,
    );
    const lost = contents.filter(({ bytes }) => !bytes).map(({ label }) => label);
    say(
      told,
      [
        ...(window === top ? [] : [word("copy.mayBeRefused")]),
        ...(lost.length > 0 ? [word("copy.without", { names: lost.join(", ") })] : []),
        ...[...all.whyNot].map(([id, reason]) => explain(new Refused(reason, id))),
      ].join(" "),
    );
  }
  async function copyText(): Promise<void> {
    await whileConnected(drafts.areKept());
    if (!last) {
      return;
    }
    const text = commentsAsText(commentsIn(last), last.state);
    let isCopied = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      isCopied = copyBySelection(text, told);
    }
    say(told, word(isCopied ? "copy.copied" : "copy.notCopied"));
  }
  const copyOne = copyComment({ drafts, tellDone });
  let opened: KnownComment | undefined;
  const openedKey = quietButton(
    { words: "", icon: sheets, name: word("copy.text"), help: word("copy.oneHelp") },
    () => opened && last && void copyOne(opened, last, openedKey),
  );
  function run(act: () => Promise<void>): () => Promise<void> {
    let isRunning = false;
    return async () => {
      if (isRunning) {
        return;
      }
      isRunning = true;
      say(told, "");
      try {
        await act();
      } catch (error) {
        say(told, explain(error));
      } finally {
        isRunning = false;
      }
    };
  }
  const keys = [
    quietButton(
      { words: word("copy.export"), icon: saving, help: word("copy.exportHelp") },
      run(save),
    ),
    quietButton(
      { words: word("copy.text"), icon: sheets, help: word("copy.textHelp") },
      run(copyText),
    ),
  ];
  return [
    {
      node: make("div", { class: "extras copy" }, ...keys, told),
      place: "body",
      show(view) {
        followConnection(view);
        last = view;
        for (const key of keys) {
          key.disabled = view.comments.size === 0 && drafts.onlyHere().length === 0;
        }
      },
    },
    {
      node: openedKey,
      place: "conversation",
      show(comment, view) {
        opened = view.comments.get(comment);
        openedKey.disabled = !opened;
      },
    },
    actionToCopy({ drafts, tellDone }),
  ];
};
