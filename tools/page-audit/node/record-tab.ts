import { appendFile } from "node:fs/promises";

import type { JSHandle, Page } from "playwright-core";

import { type PictureSize, readPictureSize } from "./read-picture-size.ts";

declare global {
  interface Window {
    saveRecordedChunk(chunk: string): Promise<void>;
  }
}

const framesPerSecond = 60;
/** For 1080p at 60 frames per second: https://support.google.com/youtube/answer/1722171 */
const bitsPerSecondAt1080p = 12_000_000;
const dotsOf1080p = 1920 * 1080;
const chunkMilliseconds = 1000;
const calmMilliseconds = 1000;

interface Recording {
  stop(): Promise<void>;
}
interface Picture extends PictureSize {
  readonly frameRate: number;
}
interface Wanted {
  readonly stream: MediaStream;
  readonly videoBitsPerSecond: number;
  readonly chunkMilliseconds: number;
}

async function captureTab(video: Picture): Promise<MediaStream> {
  if (!window.isSecureContext) {
    throw new Error("Browsers record only pages with https:// or on localhost.");
  }
  const thisTab = {
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    video,
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      suppressLocalAudioPlayback: true,
    },
  };
  return navigator.mediaDevices.getDisplayMedia(thisTab);
}

function startRecorder({
  stream,
  videoBitsPerSecond,
  chunkMilliseconds: timeslice,
}: Wanted): Recording {
  const mimeType = ["mp4a.40.2", "opus"]
    .map((sound) => `video/mp4;codecs=avc1.640034,${sound}`)
    .find((type) => MediaRecorder.isTypeSupported(type));
  if (mimeType === undefined) {
    throw new Error("This browser cannot write H.264 video.");
  }
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond });
  const stopped = new Promise((resolve) => recorder.addEventListener("stop", resolve));
  let saved = Promise.resolve();
  recorder.addEventListener("dataavailable", ({ data }) => {
    saved = saved.then(async () =>
      window.saveRecordedChunk(new Uint8Array(await data.arrayBuffer()).toBase64()),
    );
  });
  recorder.start(timeslice);
  return {
    async stop() {
      if (recorder.state === "inactive") {
        throw new Error("The browser ended the recording early.");
      }
      recorder.stop();
      await stopped;
      await saved;
      for (const track of stream.getTracks()) {
        track.stop();
      }
    },
  };
}

async function makeRoomForSharingBar(
  page: Page,
  stream: JSHandle<MediaStream>,
  { width, height }: PictureSize,
): Promise<void> {
  const readSize = () => page.evaluate(readPictureSize, { stream, calmMilliseconds });
  const first = await readSize();
  if (first.width === width && first.height === height) {
    return;
  }
  const session = await page.context().newCDPSession(page);
  const { windowId, bounds } = await session.send("Browser.getWindowForTarget");
  await session.send("Browser.setWindowBounds", {
    windowId,
    bounds: {
      width: (bounds.width ?? width) + width - first.width,
      height: (bounds.height ?? height) + height - first.height,
    },
  });
  await session.detach();
  const filled = await readSize();
  if (filled.width !== width || filled.height !== height) {
    throw new Error(
      `The browser shows the tab at ${filled.width}x${filled.height}, not ${width}x${height}.`,
    );
  }
}

/** Saves what the tab shows and plays from now on. The file must not exist yet. */
export async function recordTab(page: Page, file: string, milliseconds: number): Promise<void> {
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  await page.exposeFunction("saveRecordedChunk", (chunk: string) =>
    appendFile(file, chunk, "base64"),
  );
  const stream = await page.evaluateHandle(captureTab, {
    width,
    height,
    frameRate: framesPerSecond,
  });
  await makeRoomForSharingBar(page, stream, { width, height });
  const recording = await page.evaluateHandle(startRecorder, {
    stream,
    videoBitsPerSecond: Math.round((bitsPerSecondAt1080p * width * height) / dotsOf1080p),
    chunkMilliseconds,
  });
  await page.waitForTimeout(milliseconds);
  await recording.evaluate((one) => one.stop());
}
