import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { Page } from "playwright-core";

import { chromiumForAll, withChromium } from "./fixtures/try-page.ts";
import { hideParts, refuseShownParts } from "./hide-parts.ts";

async function withPage(html: string, act: (page: Page) => Promise<void>): Promise<void> {
  await using cleanUp = new AsyncDisposableStack();
  const browser = await chromiumForAll.open(cleanUp);
  const page = await browser.newPage();
  cleanUp.defer(() => page.close());
  await page.setContent(html);
  await act(page);
}

describe("hiding parts of a page", withChromium, () => {
  test("refuses a selector that matches both the document and a shadow root", async () => {
    await withPage(
      `<div class="secret">light</div><div id="host"></div>
      <script>
        const outer = document.querySelector("#host").attachShadow({ mode: "open" });
        const innerHost = document.createElement("div");
        outer.appendChild(innerHost);
        const inner = innerHost.attachShadow({ mode: "open" });
        inner.innerHTML = '<span class="secret">nested</span>';
      </script>`,
      async (page) => {
        await assert.rejects(hideParts(page, [".secret"]), {
          message: /\.secret matches a part inside a shadow root/,
        });
      },
    );
  });

  test("refuses when a matching part appears inside a shadow root after hiding", async () => {
    await withPage(`<div class="secret">light</div><div id="host"></div>`, async (page) => {
      await hideParts(page, [".secret"]);
      await page.evaluate(() => {
        const root = document.querySelector("#host")?.attachShadow({ mode: "open" });
        if (root) {
          root.innerHTML = '<div class="secret">late</div>';
        }
      });
      await assert.rejects(refuseShownParts(page, [".secret"]), {
        message: /The page shows \.secret although it was hidden/,
      });
    });
  });
});
