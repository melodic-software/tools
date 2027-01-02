interface Awaited {
  readonly stream: MediaStream;
  readonly width: number;
  readonly height: number;
}

/** Runs in the page. H.264 in MP4 cannot change its size, and a capture can begin with a smaller picture. */
export async function waitForFullPicture({ stream, width, height }: Awaited): Promise<void> {
  const preview = document.createElement("video");
  preview.muted = true;
  preview.srcObject = stream;
  await preview.play();
  while (preview.videoWidth !== width || preview.videoHeight !== height) {
    await new Promise((resolve) => preview.requestVideoFrameCallback(resolve));
  }
  preview.srcObject = null;
}
