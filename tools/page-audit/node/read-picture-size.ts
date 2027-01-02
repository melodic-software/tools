export interface PictureSize {
  readonly width: number;
  readonly height: number;
}
interface Awaited {
  readonly stream: MediaStream;
  readonly calmMilliseconds: number;
}

/** Runs in the page. Gives the size of the picture once it has stayed the same for a while. */
export async function readPictureSize({ stream, calmMilliseconds }: Awaited): Promise<PictureSize> {
  const preview = document.createElement("video");
  preview.muted = true;
  preview.srcObject = stream;
  await preview.play();
  await new Promise<void>((resolve) => {
    let calm = setTimeout(resolve, calmMilliseconds);
    preview.addEventListener("resize", () => {
      clearTimeout(calm);
      calm = setTimeout(resolve, calmMilliseconds);
    });
  });
  const { videoWidth: width, videoHeight: height } = preview;
  preview.srcObject = null;
  return { width, height };
}
