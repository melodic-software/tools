export type { BrowserAdapter } from "./browser-adapter.ts";
export { browserForThisComputer, browserNamed, browserNames } from "./browsers.ts";
export {
  addressInHeadedBrowser,
  type HeadedBrowser,
  joinHeadedBrowser,
  startHeadedBrowser,
  type WishesForWindow,
} from "./headed-browser.ts";
export { findNewestChromium } from "./newest-chromium.ts";
