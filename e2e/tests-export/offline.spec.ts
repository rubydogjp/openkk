import fs from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import {
  createFiscalPeriod,
  openFromSideMenu,
  reloadInApp,
  SERVICE_WORKER_INSTALL_TIMEOUT_MS,
  startApp,
  waitUntilBootPhase,
  waitUntilBooksStored,
} from "../helpers";

const RELEASED_WORKER_SOURCE = fs.readFileSync(
  path.resolve("test/legacy-fixtures/v26.3.1/sw.js"),
  "utf8",
);
const RELEASED_WORKER_VERSION = "26.3.1-released";
const RELEASED_WORKER_PAGE = "/__released-worker__/";
const RELEASED_ONLY_ROUTES = ["/assist/opening-carryover"];
const APP_CACHE_PREFIX = "openkk-app-";
const OPENING_GIVE_UP_MS = 15_000;
const NEXT_BUILD = "next-build";
const EXPORT_DIR = path.resolve("packages/bundle-original/out");

function screenDataPaths(): string[] {
  return fs
    .readdirSync(EXPORT_DIR, { recursive: true, encoding: "utf8" })
    .filter(
      (file) => file.endsWith(".txt") && !file.startsWith(`_next${path.sep}`),
    )
    .map((file) => `/${file.split(path.sep).join("/")}`);
}

async function activeWorkerUrl(page: Page): Promise<string | null> {
  return page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    const active = registration?.active ?? null;
    return active?.state === "activated" ? active.scriptURL : null;
  });
}

async function appWorkerIsInstalled(page: Page): Promise<boolean> {
  return page.evaluate(async (releasedVersion) => {
    const registration = await navigator.serviceWorker.getRegistration();
    const worker = registration?.waiting ?? registration?.active ?? null;
    return worker != null && !worker.scriptURL.endsWith(releasedVersion);
  }, `v=${RELEASED_WORKER_VERSION}`);
}

async function waitUntilTheAppWorkerIsActive(page: Page) {
  await expect
    .poll(async () => activeWorkerUrl(page), {
      timeout: SERVICE_WORKER_INSTALL_TIMEOUT_MS,
    })
    .toMatch(/\/sw\.js\?v=(?!26\.3\.1-released)/);
  await expect
    .poll(
      () =>
        page.evaluate(async (prefix) => {
          const names = (await caches.keys()).filter((name) =>
            name.startsWith(prefix),
          );
          if (names.length !== 1) return null;
          const cache = await caches.open(names[0]!);
          return (await cache.keys()).length;
        }, APP_CACHE_PREFIX),
      { timeout: SERVICE_WORKER_INSTALL_TIMEOUT_MS },
    )
    .toBeGreaterThan(10);
}

async function startsOfflineWithItsPeriod(page: Page) {
  await page.context().setOffline(true);
  try {
    await page.reload();
    await waitUntilBootPhase(page, "ready");
    await expect(
      page.getByRole("button", { name: /^2026年分 / }),
    ).toBeVisible();
  } finally {
    await page.context().setOffline(false);
  }
}

test("starts without the network once the app worker has stored the app", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);
  await page.goto("/fiscal-periods/");
  await waitUntilTheAppWorkerIsActive(page);

  await startsOfflineWithItsPeriod(page);
});

test("shows the page of a moved or missing address without the network, as it does with the network", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);
  await page.goto("/fiscal-periods/");
  await waitUntilTheAppWorkerIsActive(page);

  await page.context().setOffline(true);
  try {
    await page.goto("/no-such-page/");
    await expect(
      page.getByRole("heading", { name: "このページはありません" }),
    ).toBeVisible();
    await page.goto("/assist/opening-carryover/");
    await expect(page).toHaveURL(/\/steps\/opening-bs\/$/);
  } finally {
    await page.context().setOffline(false);
  }
});

test("replaces the worker 26.3.1 left behind once the app is closed and opened again, keeps only the new cache and then starts without the network", async ({
  context,
  page,
}) => {
  for (const releasedOnlyPage of [
    RELEASED_WORKER_PAGE,
    ...RELEASED_ONLY_ROUTES,
  ]) {
    await context.route(`**${releasedOnlyPage}**`, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>26.3.1</title>",
      }),
    );
  }
  await context.route(`**/sw.js?v=${RELEASED_WORKER_VERSION}`, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: RELEASED_WORKER_SOURCE,
    }),
  );
  await page.goto(RELEASED_WORKER_PAGE);
  const releasedWorkerState = await page.evaluate(async (version) => {
    const registration = await navigator.serviceWorker.register(
      `/sw.js?v=${version}`,
    );
    const worker =
      registration.installing ?? registration.waiting ?? registration.active;
    if (worker == null) return "none";
    if (worker.state === "activated") return worker.state;
    return new Promise<string>((resolve) => {
      worker.addEventListener("statechange", () => {
        if (worker.state === "activated" || worker.state === "redundant") {
          resolve(worker.state);
        }
      });
    });
  }, RELEASED_WORKER_VERSION);
  expect(releasedWorkerState).toBe("activated");

  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);
  await expect
    .poll(() => appWorkerIsInstalled(page), {
      timeout: SERVICE_WORKER_INSTALL_TIMEOUT_MS,
    })
    .toBe(true);
  await page.close();
  const reopened = await context.newPage();
  await reopened
    .goto("/fiscal-periods/", { timeout: OPENING_GIVE_UP_MS })
    .catch(() => reopened.goto("/fiscal-periods/"));
  await waitUntilTheAppWorkerIsActive(reopened);

  await startsOfflineWithItsPeriod(reopened);
});

test("gives a page the screens of its own build while the worker of the next build takes over, and drops that build once no page of it is open", async ({
  context,
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);
  await page.goto("/fiscal-periods/");
  await waitUntilTheAppWorkerIsActive(page);
  const pageBuild = new URL((await activeWorkerUrl(page))!).searchParams.get(
    "v",
  );
  await page.evaluate(async (nextBuild) => {
    await navigator.serviceWorker.register(`/sw.js?v=${nextBuild}`);
  }, NEXT_BUILD);
  await expect
    .poll(() => activeWorkerUrl(page), {
      timeout: SERVICE_WORKER_INSTALL_TIMEOUT_MS,
    })
    .toContain(`v=${NEXT_BUILD}`);
  const appCaches = () =>
    page.evaluate(
      async (prefix) =>
        (await caches.keys()).filter((name) => name.startsWith(prefix)).sort(),
      APP_CACHE_PREFIX,
    );
  expect(await appCaches()).toEqual(
    [
      `${APP_CACHE_PREFIX}${NEXT_BUILD}`,
      `${APP_CACHE_PREFIX}${pageBuild}`,
    ].sort(),
  );
  await page.evaluate(
    async ({ cacheName, paths }) => {
      const cache = await caches.open(cacheName);
      for (const pathname of paths) {
        await cache.put(pathname, new Response("not of this build"));
      }
    },
    {
      cacheName: `${APP_CACHE_PREFIX}${NEXT_BUILD}`,
      paths: screenDataPaths(),
    },
  );

  await context.route(`**/sw.js?v=${pageBuild}`, () => {});
  await reloadInApp(page);
  await waitUntilBootPhase(page, "ready");
  expect(await activeWorkerUrl(page)).toContain(`v=${NEXT_BUILD}`);
  const pageLoads: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "document") pageLoads.push(request.url());
  });
  await openFromSideMenu(page, "仕訳");
  await expect(page).toHaveURL(/\/entries\/?$/);
  await waitUntilBootPhase(page, "ready");
  expect(pageLoads).toEqual([]);

  const other = await context.newPage();
  await other.goto("/THIRD_PARTY_NOTICES.txt");
  await page.close();
  await expect
    .poll(() =>
      other.evaluate(
        async ({ prefix, nextBuild }) => {
          navigator.serviceWorker.controller?.postMessage({
            type: "openkk-page-build",
            build: nextBuild,
          });
          await new Promise((resolve) => setTimeout(resolve, 200));
          return (await caches.keys()).filter((name) =>
            name.startsWith(prefix),
          );
        },
        { prefix: APP_CACHE_PREFIX, nextBuild: NEXT_BUILD },
      ),
    )
    .toEqual([`${APP_CACHE_PREFIX}${NEXT_BUILD}`]);
});
