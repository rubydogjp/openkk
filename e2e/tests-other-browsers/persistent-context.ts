import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { test as base, type BrowserContext } from "@playwright/test";

export const PAGE_OUTSIDE_THE_APP = "/THIRD_PARTY_NOTICES.txt";

export const test = base.extend<{ context: BrowserContext }>({
  context: async ({ playwright, browserName }, use, testInfo) => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-profile-"));
    const { baseURL } = testInfo.project.use;
    const context = await playwright[browserName].launchPersistentContext(
      profile,
      {
        headless: true,
        ...(baseURL == null ? {} : { baseURL }),
        acceptDownloads: true,
      },
    );
    try {
      await use(context);
    } finally {
      await context.close();
      fs.rmSync(profile, { recursive: true, force: true });
    }
  },
  page: async ({ context }, use) => {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(PAGE_OUTSIDE_THE_APP);
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const names: string[] = [];
      for await (const name of (
        root as unknown as { keys(): AsyncIterable<string> }
      ).keys()) {
        names.push(name);
      }
      for (const name of names) {
        await root.removeEntry(name, { recursive: true });
      }
      window.localStorage.clear();
    });
    await use(page);
  },
});

export { expect } from "@playwright/test";
