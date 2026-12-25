import { test, expect, type Page } from "@playwright/test";

import {
  advanceToJournalizing,
  createFiscalPeriod,
  expectStep,
  gotoInApp,
  openFromSideMenu,
  SERVICE_WORKER_INSTALL_TIMEOUT_MS,
  startApp,
  waitUntilBootPhase,
  waitUntilSettled,
} from "../helpers";

const ROUTES = [
  "/",
  "/steps",
  "/steps/fiscal-period-settings",
  "/steps/opening-bs",
  "/steps/journalizing",
  "/steps/journalizing/analytics",
  "/steps/document-receive",
  "/steps/closing",
  "/steps/next-fiscal-period",
  "/entries",
  "/assist",
  "/assist/fixed-assets",
  "/fiscal-periods",
  "/fiscal-periods/new",
  "/debug",
];
const INSTALL_ROUTE = "/install";

test("built app: every route loads its assets without JavaScript errors", async ({
  page,
}) => {
  const failed: string[] = [];
  const pageErrors: string[] = [];
  page.on("response", (response) => {
    if (response.status() >= 400) {
      failed.push(`${response.status()} ${response.url()}`);
    }
  });
  page.on("pageerror", (error) => pageErrors.push(String(error)));

  for (const route of ROUTES) {
    await page.goto(route, { waitUntil: "networkidle" });
    await waitUntilBootPhase(page, "ready");
    await waitUntilSettled(page);
  }
  await page.goto(INSTALL_ROUTE, { waitUntil: "networkidle" });
  await expect(
    page.getByRole("heading", { name: "オープン会計をインストール" }),
  ).toBeVisible();

  expect(failed, `failed requests:\n${failed.join("\n")}`).toEqual([]);
  expect(pageErrors, `page errors:\n${pageErrors.join("\n")}`).toEqual([]);
});

test("built app: sends the address of the opening carryover page of 26.3.1 to the opening BS step, and tells in Japanese that an unknown page is not there", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await advanceToJournalizing(page);

  await gotoInApp(page, "/assist/opening-carryover?carryover=fp-1");
  await waitUntilBootPhase(page, "ready");
  await expectStep(page, "期首のBSを入力");

  await gotoInApp(page, "/no-such-page");
  await waitUntilBootPhase(page, "ready");
  await expect(
    page.getByRole("heading", { name: "このページはありません" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "ホームへ" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("built app: tells in Japanese that a page could not be drawn, and lets the user back up, try again or leave", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await advanceToJournalizing(page);
  await openFromSideMenu(page, "仕訳");
  await page.getByRole("button", { name: "最初の仕訳を作成" }).click();
  const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
  await drawer.getByLabel("摘要").fill("表示できない画面の仕訳");
  await drawer.getByLabel("借方金額").first().fill("1000");
  await drawer.getByLabel("貸方金額").last().fill("1000");
  await drawer.getByRole("button", { name: "作成", exact: true }).click();
  await expect(drawer).toHaveCount(0);

  await failToDrawAmountsOfTheSheet(page);
  await page.getByRole("button", { name: "シート", exact: true }).click();
  const failure = page.getByRole("alert").filter({
    has: page.getByRole("heading", { name: "この画面を表示できませんでした" }),
  });
  await expect(failure).toBeVisible();
  await expect(
    page
      .getByRole("complementary")
      .getByRole("button", { name: "バックアップ", exact: true }),
  ).toBeVisible();

  await setDrawingFails(page, false);
  await failure.getByRole("button", { name: "もう一度表示する" }).click();
  await expect(page.getByRole("table", { name: "仕訳のシート" })).toBeVisible();
  await expect(failure).toHaveCount(0);

  await page.getByRole("button", { name: "月ごと", exact: true }).click();
  await setDrawingFails(page, true);
  await page.getByRole("button", { name: "シート", exact: true }).click();
  await failure.getByRole("link", { name: "ホームへ" }).click();
  await expectStep(page, "日々の仕訳");
  await expect(failure).toHaveCount(0);
});

test("built app: serves the licence texts of the third-party works at /THIRD_PARTY_NOTICES.txt while the service worker runs", async ({
  page,
}) => {
  await page.goto("/", { waitUntil: "networkidle" });
  await waitUntilBootPhase(page, "ready");
  await expect
    .poll(
      () => page.evaluate(() => navigator.serviceWorker.controller != null),
      { timeout: SERVICE_WORKER_INSTALL_TIMEOUT_MS },
    )
    .toBe(true);

  const response = await page.goto("/THIRD_PARTY_NOTICES.txt");

  expect(response?.headers()["content-type"] ?? "").toContain("text/plain");
  const text = await page.locator("body").innerText();
  expect(text).toContain("# 第三者の著作物");
  expect(text).toContain(
    "TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION",
  );
  expect(text).toContain("SIL OPEN FONT LICENSE Version 1.1");
});

test("built app: a second tab waits until the first one is closed, then opens by itself", async ({
  page: firstTab,
  context,
}) => {
  await firstTab.goto("/", { waitUntil: "networkidle" });
  await waitUntilBootPhase(firstTab, "ready");

  const secondTab = await context.newPage();
  await secondTab.goto("/", { waitUntil: "networkidle" });
  await waitUntilBootPhase(secondTab, "waiting-for-another-tab");
  await expect(secondTab.getByRole("status")).toContainText(
    "別のタブで開いています",
  );

  await firstTab.close();
  await waitUntilBootPhase(secondTab, "ready");
});

test("built app: a reload does not take the same tab for another one", async ({
  page,
}) => {
  await page.goto("/fiscal-periods", { waitUntil: "networkidle" });
  await waitUntilBootPhase(page, "ready");
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await page.reload();
    await waitUntilBootPhase(page, "ready");
  }
});

async function failToDrawAmountsOfTheSheet(page: Page) {
  await page.evaluate(() => {
    const formatNumber = Number.prototype.toLocaleString;
    Number.prototype.toLocaleString = function (...options) {
      if (document.documentElement.dataset.e2eDrawing === "fails") {
        throw new Error("the page could not be drawn");
      }
      return formatNumber.apply(this, options);
    };
  });
  await setDrawingFails(page, true);
}

async function setDrawingFails(page: Page, fails: boolean) {
  await page.evaluate(
    (value) => {
      document.documentElement.dataset.e2eDrawing = value;
    },
    fails ? "fails" : "works",
  );
}
