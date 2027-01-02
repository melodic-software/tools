import type { NoScreenshot } from "../../core/files.ts";
import { Refused } from "../../core/refused.ts";
import type { UnstoredFile } from "../../core/wire.ts";

/** A file that the person moved or deleted meanwhile fails here, and not on its way. */
export async function readable(content: UnstoredFile["content"]): Promise<Blob> {
  const file = await content;
  await file.slice(0, 1).arrayBuffer();
  return file;
}
const reasonsOfCamera: readonly NoScreenshot[] = [
  "private",
  "late-waiting",
  "late-finding",
  "late-hiding",
  "late-capturing",
  "late-showing",
];
export const reasonIn = (why: unknown): NoScreenshot =>
  reasonsOfCamera.find((one) => why instanceof Refused && why.about === one) ?? "failed";
export function isRefused(error: unknown): false {
  if (error instanceof Refused) {
    return false;
  }
  throw error;
}
