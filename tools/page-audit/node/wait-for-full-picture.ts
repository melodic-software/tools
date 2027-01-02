interface Awaited {
  readonly stream: MediaStream;
  readonly width: number;
  readonly height: number;
  readonly limitMilliseconds: number;
}

/** Runs in the page. H.264 in MP4 cannot change its size, and a capture can begin with a smaller picture. */
export async function waitForFullPicture(
  given: Awaited,
): Promise<{ sizes: string[]; isFull: boolean }> {
  const { stream, width, height, limitMilliseconds } = given;
  const wanted = `${width}x${height}`;
  const preview = document.createElement("video");
  preview.muted = true;
  preview.srcObject = stream;
  const sizes = new Set<string>();
  const isFull = await new Promise<boolean>((resolve) => {
    const look = () => {
      const size = `${preview.videoWidth}x${preview.videoHeight}`;
      sizes.add(size);
      if (size === wanted) {
        resolve(true);
      } else {
        preview.requestVideoFrameCallback(look);
      }
    };
    preview.requestVideoFrameCallback(look);
    setTimeout(resolve, limitMilliseconds, false);
    void preview.play();
  });
  preview.srcObject = null;
  return { sizes: [...sizes], isFull };
}
