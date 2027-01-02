import html2canvas from "html2canvas-pro";

import type { NoScreenshot } from "../../core/files.ts";
import {
  columns,
  isPrivate,
  rootsIn,
  secret,
  type WasPassword,
  whatShows,
} from "../surface/private.ts";
import { drawMarks } from "./draw-marks.ts";

export interface PictureWanted {
  readonly root: ShadowRoot;
  readonly withMarks: boolean;
  readonly wasPassword: WasPassword;
}
const patienceMilliseconds = 10_000;
const patienceForImageMilliseconds = 3000;
const alive = "iframe, frame, object, embed, audio, [autofocus]";
const life = ["src", "srcdoc", "data", "autoplay", "autofocus"];

export async function takePicture(wanted: PictureWanted): Promise<Blob | NoScreenshot> {
  const limit = AbortSignal.timeout(patienceMilliseconds);
  try {
    return (await drawPage(wanted, limit)) ?? "failed";
  } catch (error) {
    if (error instanceof StillSeen) {
      return "private";
    }
    return limit.aborted ? "late-capturing" : "failed";
  }
}
class StillSeen extends Error {}

async function drawPage(
  { root, withMarks, wasPassword }: PictureWanted,
  limit: AbortSignal,
): Promise<Blob | null> {
  const { innerWidth: width, innerHeight: height, devicePixelRatio: scale } = globalThis;
  const seen = visualViewport;
  const marks = withMarks ? drawMarks(root) : undefined;
  const canvas = await whileCopied(wasPassword, () =>
    html2canvas(document.documentElement, {
      scale,
      width,
      height,
      x: scrollX,
      y: scrollY,
      windowWidth: seen ? Math.round(seen.width * seen.scale) : width,
      windowHeight: height,
      useCORS: true,
      logging: false,
      imageTimeout: patienceForImageMilliseconds,
      signal: limit,
      ...nonceHere(),
      iframeContainer: root,
      ignoreElements: isLeftOut,
      onclone: hideSecrets,
    }),
  );
  const pen = canvas.getContext("2d");
  if (pen && marks) {
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    marks(pen);
  }
  return new Promise((resolve) => canvas.toBlob(resolve));
}

const isLeftOut = (one: Element): boolean =>
  one.matches("[data-screen-feedback], meta") || (one.matches("video") && isPrivate(one));

function hideSecrets(copy: Document): void {
  const hidden = rootsIn(copy)
    .flatMap((root) => [...root.querySelectorAll(secret)])
    .flatMap((one) => whatShows(one, columns)) as (HTMLElement | SVGElement)[];
  for (const { style } of hidden) {
    style.setProperty("transition", "none", "important");
    style.setProperty("animation", "none", "important");
    style.setProperty("opacity", "0", "important");
  }
  const isSeen = (one: Element): boolean => copy.defaultView?.getComputedStyle(one).opacity !== "0";
  if (hidden.some(isSeen)) {
    throw new StillSeen();
  }
}

const inPrivateSlots = (): Node[] =>
  rootsIn(document)
    .flatMap((root) => [...root.querySelectorAll("slot")])
    .filter(isPrivate)
    .flatMap((slot) => slot.assignedNodes({ flatten: true }));
const blank = "\u{2002}";
function whileCopied<Result>(wasPassword: WasPassword, copyPage: () => Result): Result {
  const slotted = inPrivateSlots();
  const texts = slotted.filter((one) => one instanceof Text);
  const changed = rootsIn(document).flatMap((root) => [
    ...[...root.querySelectorAll(alive)].map((one) => [one, takeLife] as const),
    ...[...root.querySelectorAll("input")]
      .filter(wasPassword)
      .map((one) => [one, callPrivate] as const),
  ]);
  const kept = new Map<Element, (copy: Element) => Element>(changed);
  for (const one of slotted.filter((node) => node instanceof Element)) {
    const change = kept.get(one);
    kept.set(one, (copy) => markPrivate(change?.(copy) ?? copy));
  }
  for (const [one, change] of kept) {
    one.cloneNode = () => change(Element.prototype.cloneNode.call(one) as Element);
  }
  for (const one of texts) {
    const words = one.data.replaceAll(/\S/g, blank);
    Object.defineProperty(one, "data", { configurable: true, value: words });
  }
  try {
    return copyPage();
  } finally {
    for (const one of kept.keys()) {
      Reflect.deleteProperty(one, "cloneNode");
    }
    for (const one of texts) {
      Reflect.deleteProperty(one, "data");
    }
  }
}
function takeLife(copy: Element): Element {
  for (const name of life) {
    copy.removeAttribute(name);
  }
  return copy;
}
function markPrivate(copy: Element): Element {
  copy.setAttribute("data-private", "");
  return copy;
}
const callPrivate = (copy: Element): Element => takeLife(markPrivate(copy));

function nonceHere(): { readonly cspNonce?: string } {
  const nonce = document.querySelector<HTMLScriptElement>("script[nonce], style[nonce]")?.nonce;
  return nonce ? { cspNonce: nonce } : {};
}
