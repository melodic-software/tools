import { Refused } from "../../core/refused.ts";
import { word } from "../strings.ts";
import type { PictureWanted, takePicture } from "./screenshot.ts";

type ScreenshotModule = { readonly takePicture: typeof takePicture };
export type LoadScreenshotModule = () => Promise<ScreenshotModule>;

export function screenshotModuleAt(url: string): LoadScreenshotModule {
  let tries = 0;
  return () => {
    const again = tries > 0 ? `?${tries}` : "";
    tries += 1;
    return import(`${url}${again}`);
  };
}

export function pictureFrom(
  load: LoadScreenshotModule,
  ofPage: Pick<PictureWanted, "wasPassword">,
): (wanted: Pick<PictureWanted, "root" | "withMarks">) => Promise<Blob> {
  let loading: Promise<ScreenshotModule> | undefined;
  return async (wanted) => {
    loading ??= load();
    let module: ScreenshotModule;
    try {
      module = await loading;
    } catch {
      loading = undefined;
      throw new Refused("no-picture", "failed");
    }
    const missingGraphics = word("picture.missingGraphics");
    const picture = await module.takePicture({ ...wanted, ...ofPage, missingGraphics });
    if (typeof picture === "string") {
      throw new Refused("no-picture", picture);
    }
    return picture;
  };
}
