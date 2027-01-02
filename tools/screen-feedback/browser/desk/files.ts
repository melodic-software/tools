import type { Attachment } from "../../core/files.ts";
import type { DocumentSession } from "../../core/wire.ts";

const mostReads = 3;

export function openFiles({ readFile }: Pick<DocumentSession, "readFile">) {
  const known = new Map<string, File>();
  const placeholders = new Map<string, File>();
  const timesRead = new Map<string, number>();
  const waitingFor = new Map<string, Set<() => void>>();

  const fileOf = ({ format, label = "" }: Attachment, content: readonly BlobPart[]): File =>
    new File([...content], label, { type: format });
  async function whole(attachment: Attachment): Promise<File | undefined> {
    const { id, type } = attachment;
    const now = known.get(id);
    if (now) {
      return now;
    }
    const content = await readFile(id);
    const file = content && fileOf(attachment, [content]);
    if (file && type === "Image") {
      known.set(id, file);
    }
    return file;
  }
  async function load(attachment: Attachment): Promise<void> {
    const { id } = attachment;
    timesRead.set(id, (timesRead.get(id) ?? 0) + 1);
    const file = await whole(attachment).catch(() => undefined);
    const waiting = waitingFor.get(id) ?? [];
    waitingFor.delete(id);
    if (file) {
      placeholders.delete(id);
      for (const arrived of waiting) {
        arrived();
      }
    }
  }
  return {
    whole,
    remember: (id: string, file: File): void => void known.set(id, file),
    get(attachment: Attachment, arrived: () => void): File {
      const { id, type } = attachment;
      const file = known.get(id);
      if (file) {
        return file;
      }
      const mayRead = type === "Image" && (timesRead.get(id) ?? 0) < mostReads;
      if (mayRead && !waitingFor.has(id)) {
        waitingFor.set(id, new Set());
        void load(attachment);
      }
      waitingFor.get(id)?.add(arrived);
      const placeholder = placeholders.get(id) ?? fileOf(attachment, []);
      placeholders.set(id, placeholder);
      return placeholder;
    },
  };
}
export type Files = ReturnType<typeof openFiles>;

const isOfWords = ({ types }: DataTransfer): boolean =>
  ["text/plain", "text/html"].every((one) => types.includes(one));

export function takeFilesOn(root: ShadowRoot, take: (files: readonly File[]) => void): void {
  for (const type of ["dragover", "drop", "paste"]) {
    root.addEventListener(type, (event) => {
      const { dataTransfer, clipboardData } = event as Partial<DragEvent & ClipboardEvent>;
      const given = dataTransfer ?? clipboardData;
      const isPastedText = clipboardData ? isOfWords(clipboardData) : false;
      if (event.defaultPrevented || isPastedText || !given?.types.includes("Files")) {
        return;
      }
      event.preventDefault();
      if (given.files.length > 0) {
        take([...given.files]);
      }
    });
  }
}
