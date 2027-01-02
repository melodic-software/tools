import { bundle } from "./bundle.ts";

export const inPageScript = (): Promise<string> => bundle("in-page.ts", { isModule: true });
