import { make, openZoomPlace, say } from "@melodic-software/design-system";
import { decodePicture } from "@melodic-software/message-composer";

import type { Attachment } from "../../core/files.ts";
import { previewOf } from "../../core/preview-of-file.ts";
import type { Files } from "../desk/files.ts";
import { holdFocus } from "../desk/hold-focus.ts";
import { quietButton } from "../keys.ts";
import { sizeInWords } from "../size-in-words.ts";
import { word } from "../strings.ts";
import { videoPlayer } from "./video-player.ts";

const mostCharacters = 200_000;
const steps: Readonly<Partial<Record<string, number>>> = { ArrowLeft: -1, ArrowRight: 1 };

async function drawnFrom(file: File): Promise<HTMLCanvasElement> {
  const picture = await decodePicture(file);
  const canvas = make("canvas", { width: picture.width, height: picture.height });
  canvas.getContext("2d")?.drawImage(picture, 0, 0);
  picture.close();
  canvas.role = "img";
  canvas.ariaLabel = file.name;
  return canvas;
}

const safeToOpen = (file: File): Blob => {
  const [type] = previewOf(file) === "video" ? file.type.split(";") : ["application/octet-stream"];
  return file.slice(0, file.size, type);
};

export function openFileView({ whole }: Pick<Files, "whole">) {
  const zoom = openZoomPlace();
  const video = videoPlayer();
  const text = make("pre", { tabindex: 0 });
  const none = make("p", { class: "none" }, word("file.noPreview"));
  const name = make("h2", {});
  const about = make("span", { class: "file-about" });
  const save = make(
    "a",
    { class: "quiet-button", title: word("file.saveHelp") },
    make("span", {}, word("file.save")),
  );
  let files: readonly Attachment[] = [];
  let at = 0;
  let address = "";
  let draws = 0;
  const turnKeys = [
    quietButton({ words: "", icon: "back", name: word("file.previous") }, () => turn(-1)),
    quietButton({ words: "", icon: "back", name: word("file.next"), class: "forward" }, () =>
      turn(1),
    ),
  ];
  const closeKey = quietButton({ words: "", icon: "close", name: word("file.close") }, () =>
    node.close(),
  );
  const node = make(
    "dialog",
    { class: "file-view panel takes-hands", "aria-label": word("file.title") },
    make("header", {}, name, about, ...zoom.keys, ...turnKeys, save, closeKey),
    make("div", { class: "file-body" }, zoom.node, text, video.node, none),
  );

  const focus = holdFocus(node, closeKey);

  function showOnly(shown: HTMLElement | undefined): void {
    for (const one of [zoom.node, text, video.node, none]) {
      one.hidden = one !== shown;
    }
    for (const key of zoom.keys) {
      key.hidden = shown !== zoom.node;
    }
  }
  async function preview(file: File, isStill: () => boolean): Promise<HTMLElement> {
    switch (previewOf(file)) {
      case "picture": {
        const picture = await drawnFrom(file);
        if (isStill()) {
          showOnly(zoom.node);
          zoom.show(picture, { width: picture.width, height: picture.height });
        }
        return zoom.node;
      }
      case "text": {
        const words = await file.slice(0, mostCharacters).text();
        if (isStill()) {
          text.textContent = words;
        }
        return text;
      }
      case "video":
        await video.show(address);
        return video.node;
      case "none":
        return none;
    }
  }
  function letGo(): void {
    draws += 1;
    video.stop();
    URL.revokeObjectURL(address);
    address = "";
  }
  async function draw(): Promise<void> {
    const attachment = files[at];
    if (!attachment) {
      return;
    }
    letGo();
    const mine = draws;
    const isStill = (): boolean => node.open && mine === draws;
    showOnly(undefined);
    say(name, attachment.label ?? "");
    say(about, "");
    save.removeAttribute("href");
    for (const key of turnKeys) {
      key.hidden = files.length < 2;
    }
    const file = await whole(attachment).catch(() => undefined);
    if (!isStill()) {
      return;
    }
    if (!file) {
      showOnly(none);
      return;
    }
    say(
      about,
      word("file.about", { size: sizeInWords(file.size), at: at + 1, count: files.length }),
    );
    address = URL.createObjectURL(safeToOpen(file));
    save.href = address;
    save.download = file.name;
    const shown = await preview(file, isStill).catch(() => none);
    if (isStill()) {
      showOnly(shown);
    }
  }
  function turn(by: number): void {
    at = (at + by + files.length) % files.length;
    void draw();
  }
  node.addEventListener("close", () => {
    focus.end();
    letGo();
  });
  node.addEventListener("keydown", (event) => {
    const isScrolled = event.target === text && text.scrollWidth > text.clientWidth;
    const isTurned = !(isScrolled || event.target instanceof HTMLInputElement);
    const by = isTurned ? steps[event.key] : undefined;
    event.stopPropagation();
    if (event.key === "Escape") {
      node.close();
    } else if (by !== undefined && files.length > 1) {
      turn(by);
    }
  });
  return {
    node,
    open(shown: readonly Attachment[], first: number): void {
      files = shown;
      at = first;
      focus.begin();
      node.showModal();
      void draw();
    },
    stop(): void {
      letGo();
      zoom.dispose();
    },
  };
}
