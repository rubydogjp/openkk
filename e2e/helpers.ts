import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import type { OpenkkDbPort } from "@rubydogjp/openkk-engine";

const STORAGE_NOTICE_SEEN_KEY = "openkk.book-storage-notice.seen";

export const BOOK_OWNER_USER_ID = "openkk-original-user";

export const SERVICE_WORKER_INSTALL_TIMEOUT_MS = 30_000;

export type PeriodInput = { name: string; startDate: string; endDate: string };

const tempFileDirs: string[] = [];

export function tempFilePath(fileName: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-e2e-"));
  tempFileDirs.push(dir);
  return path.join(dir, fileName);
}

export function removeTempFiles(): void {
  for (const dir of tempFileDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export async function writeBookFile(
  fileName: string,
  write: (db: OpenkkDbPort) => Promise<void>,
): Promise<string> {
  const { openBookFile } = await import("@rubydogjp/openkk-file-adapter");
  const filePath = tempFilePath(fileName);
  const adapter = await openBookFile(filePath, null);
  try {
    await write(adapter.db);
  } finally {
    adapter.close();
  }
  return filePath;
}

export async function writeBookFileOfPeriods(
  fileName: string,
  periods: readonly PeriodInput[],
): Promise<string> {
  return writeBookFile(fileName, async (db) => {
    for (const period of periods) {
      await db.fiscalPeriods.create(BOOK_OWNER_USER_ID, period);
    }
  });
}

export async function pickDateMonthsAway(
  page: Page,
  field: string,
  months: number,
  day: string,
) {
  await page.getByRole("button", { name: new RegExp(`^${field} `) }).click();
  const picker = page.getByRole("dialog", { name: "日付を選択" });
  const step = months < 0 ? "前の月" : "次の月";
  for (let moved = 0; moved < Math.abs(months); moved += 1) {
    await picker.getByRole("button", { name: step }).click();
  }
  await picker.getByRole("button", { name: day, exact: true }).click();
  await picker.getByRole("button", { name: "選択する" }).click();
  await expect(picker).not.toBeVisible();
}

export const TODAY_IN_2026 = new Date("2026-11-23T10:00:00+09:00");

export async function skipStorageNotice(page: Page) {
  await page.addInitScript((key) => {
    window.localStorage.setItem(key, "1");
  }, STORAGE_NOTICE_SEEN_KEY);
}

export async function startApp(page: Page) {
  await skipStorageNotice(page);
  await page.goto("/");
  await waitUntilBootPhase(page, "ready");
  await waitUntilMovedFromTheStartPage(page);
}

export async function waitUntilMovedFromTheStartPage(page: Page) {
  await expect(page).toHaveURL(
    /\/(?:fiscal-periods|steps\/[a-z-]+)\/?(?:[?#].*)?$/,
    { timeout: 15_000 },
  );
}

export async function waitUntilBooksStored(page: Page) {
  await waitForStorageStatus(page, false);
}

async function waitUntilNothingIsBeingStored(page: Page) {
  await waitForStorageStatus(page, true);
}

async function waitForStorageStatus(
  page: Page,
  appWithoutBooksPasses: boolean,
) {
  await page.waitForFunction(
    (withoutBooksPasses) => {
      const status = document.documentElement.getAttribute(
        "data-openkk-storage",
      );
      return status === "saved" || (withoutBooksPasses && status == null);
    },
    appWithoutBooksPasses,
    { timeout: 15_000 },
  );
}

export async function openFromSideMenu(page: Page, name: string) {
  const menuButton = page.getByRole("button", { name: "メニューを開く" });
  if (await menuButton.isVisible()) await menuButton.click();
  await page.getByRole("link", { name }).click();
}

export async function gotoInApp(page: Page, url: string) {
  await waitUntilNothingIsBeingStored(page);
  await page.goto(url);
}

export async function dismissWithEscape(page: Page, layer: Locator) {
  await expect
    .poll(() =>
      layer.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);
  await page.keyboard.press("Escape");
}

export async function reloadInApp(page: Page) {
  await waitUntilNothingIsBeingStored(page);
  await page.reload();
}

export async function createFiscalPeriod(page: Page, name: string) {
  await gotoInApp(page, "/fiscal-periods");
  await page.getByRole("button", { name: "新規" }).click();
  await expect(page.getByRole("heading", { name: "新しい期間" })).toBeVisible();
  await page.getByPlaceholder("例: 2026年分").fill(name);
  await clickButton(page, "作成する");
  await waitUntilMovedToAStepPage(page);
}

async function waitUntilMovedToAStepPage(page: Page) {
  await expect(page).toHaveURL(/\/steps\/[a-z-]+\/?(?:[?#].*)?$/);
}

export async function advanceToJournalizing(page: Page) {
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");

  await expectStep(page, "期首のBSを入力");
  await clickButton(page, "保存して次へ");
  await expectStep(page, "日々の仕訳");
}

const STEP_PATHS_BY_TITLE = {
  期間を開始: "/steps/fiscal-period-settings",
  期首のBSを入力: "/steps/opening-bs",
  日々の仕訳: "/steps/journalizing",
  本締め: "/steps/closing",
  書類を受け取る: "/steps/document-receive",
  次の期間へ: "/steps/next-fiscal-period",
} as const;

type StepTitle = keyof typeof STEP_PATHS_BY_TITLE;

export async function expectStep(page: Page, title: StepTitle) {
  await expect(page.getByRole("heading", { name: title })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page).toHaveURL(
    new RegExp(`${STEP_PATHS_BY_TITLE[title]}/?(?:[?#].*)?$`),
  );
}

export async function waitUntilBootPhase(
  page: Page,
  phase: "starting" | "waiting-for-another-tab" | "ready" | "failed",
) {
  await expect(page.locator("html")).toHaveAttribute(
    "data-openkk-boot",
    phase,
    {
      timeout: 30_000,
    },
  );
}

export async function waitUntilSettled(page: Page) {
  await page.waitForSelector('html[data-openkk-busy="0"]', {
    timeout: 60_000,
  });
}

export async function clickButton(page: Page, name: string) {
  await waitUntilSettled(page);

  const dialog = page.getByRole("alertdialog");
  if (await dialog.isVisible().catch(() => false)) {
    await dialog.getByRole("button", { name, exact: true }).click();
    return;
  }
  await page.getByRole("button", { name, exact: true }).last().click();
}

export async function openFixedAssets(page: Page) {
  const menuButton = page.getByRole("button", { name: "メニューを開く" });
  if (await menuButton.isVisible()) await menuButton.click();
  await page
    .locator(".bk-shell-sidebar")
    .getByRole("link", { name: "補助" })
    .click();
  await page
    .getByRole("button", { name: /固定資産 数年かけて費用になる資産/ })
    .click();
}

export async function addFixedAsset(
  page: Page,
  input: {
    name: string;
    acquisitionDate: string;
    acquisitionCost: string;
    usefulLife: string;
    openingBookValue: string | null;
  },
) {
  await page.getByRole("button", { name: "追加" }).click();
  const drawer = page.getByRole("dialog", { name: "固定資産の追加" });
  await expect(drawer).toBeVisible();
  await drawer.getByLabel("名称").fill(input.name);
  await drawer.getByLabel("取得日").fill(input.acquisitionDate);
  await drawer.getByLabel("取得価額").fill(input.acquisitionCost);
  await drawer.getByLabel("耐用年数 (年)").fill(input.usefulLife);
  if (input.openingBookValue != null) {
    await drawer.getByLabel("期首の未償却残高").fill(input.openingBookValue);
  }
  await clickButton(page, "作成");
  await expect(drawer).not.toBeVisible({ timeout: 5_000 });
  await expect(page.getByText(input.name)).toBeVisible();
}

export async function openJournalSheet(page: Page) {
  const sheetButton = page.getByRole("button", { name: "シート", exact: true });
  const sheet = page.getByRole("region", { name: "シート", exact: true });
  await expect(sheetButton.or(sheet)).toBeVisible();
  if (await sheetButton.isVisible()) await sheetButton.click();
  await expect(page.getByRole("table", { name: "仕訳のシート" })).toBeVisible();
}

export async function closeJournalSheet(page: Page) {
  await page.getByRole("button", { name: "月ごと", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "シート", exact: true }),
  ).toBeVisible();
}

export async function importEntriesFile(
  page: Page,
  kind: "json" | "csv",
  file: Parameters<Page["setInputFiles"]>[1],
) {
  await openJournalSheet(page);
  await page.getByRole("button", { name: "ファイル", exact: true }).click();
  await page
    .locator(`input[type="file"][accept*=".${kind}"]`)
    .setInputFiles(file);
}

export async function saveScreenshot(
  page: Page,
  directory: string,
  name: string,
) {
  await page.screenshot({ path: `${directory}/${name}.png`, fullPage: true });
}

export async function goToMonth(page: Page, label: string) {
  const target = page.getByText(label).first();
  const previousMonthButton = page.getByRole("button", { name: "前の月" });
  const nextMonthButton = page.getByRole("button", { name: "次の月" });
  const monthSwitcher = previousMonthButton.locator("..");
  for (const monthButton of [previousMonthButton, nextMonthButton]) {
    for (let i = 0; i < 24; i += 1) {
      if (await target.isVisible().catch(() => false)) return;
      if (await monthButton.isDisabled().catch(() => true)) break;
      const shownMonth = await monthSwitcher.innerText();
      await monthButton.click();
      await expect(monthSwitcher).not.toHaveText(shownMonth);
    }
  }
  await expect(target).toBeVisible();
}

type WindowKeepingPrintedReports = Window & {
  openkkPrintedReports: string[];
};

const PRINTED_REPORT_TIMEOUT_MS = 10_000;

export async function readPrintedReport(
  page: Page,
  tileLabel: string,
): Promise<string> {
  await page.evaluate(() => {
    const scope = window as unknown as WindowKeepingPrintedReports;
    scope.openkkPrintedReports = [];
    new MutationObserver((records, observer) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (
            node instanceof HTMLIFrameElement &&
            node.getAttribute("aria-hidden") === "true"
          ) {
            scope.openkkPrintedReports.push(node.srcdoc);
            observer.disconnect();
            return;
          }
        }
      }
    }).observe(document.body, { childList: true });
  });
  await page
    .getByText(tileLabel, { exact: true })
    .locator("xpath=../..")
    .getByRole("button")
    .click();
  const printed = await page.waitForFunction(
    () =>
      (window as unknown as WindowKeepingPrintedReports)
        .openkkPrintedReports[0],
    null,
    { timeout: PRINTED_REPORT_TIMEOUT_MS },
  );
  return (await printed.jsonValue()) as string;
}

export function extractReportAmounts(html: string): string[] {
  const text = html.replace(/<[^>]*>/g, " ");
  return (text.match(/\d{1,3}(?:,\d{3})+/g) ?? []).sort();
}

const CLOSING_ENTRY_LOCAL_ID_PREFIX = "virtual:";

export type BackedUpPeriod = {
  name: string;
  phase: string;
  documentsReceivedCompleted: boolean;
  entryCount: number;
  closingEntryDescriptions: string[];
  fixedAssets: Array<{ name: string; openingBookValue: number | null }>;
};

export async function readBackedUpPeriods(
  filePath: string,
): Promise<BackedUpPeriod[]> {
  const { openBookFileToRead } = await import("@rubydogjp/openkk-file-adapter");
  const { PORTABLE_BOOK_OWNER_USER_ID } =
    await import("@rubydogjp/openkk-driver");
  const book = await openBookFileToRead(filePath);
  try {
    const periods = await book.db.fiscalPeriods.getAll(
      PORTABLE_BOOK_OWNER_USER_ID,
    );
    return await Promise.all(
      periods.map(async (period) => {
        const entries = await book.db.entries.getAll(period.id);
        const fixedAssets = await book.db.fixedAssets.getAll(period.id);
        return {
          name: period.name,
          phase: period.phase,
          documentsReceivedCompleted: period.documentsReceivedCompleted,
          entryCount: entries.length,
          closingEntryDescriptions: entries
            .filter(
              (entry) =>
                entry.localId?.startsWith(CLOSING_ENTRY_LOCAL_ID_PREFIX) ??
                false,
            )
            .map((entry) => entry.description),
          fixedAssets: fixedAssets.map((asset) => ({
            name: asset.name,
            openingBookValue: asset.openingBookValue,
          })),
        };
      }),
    );
  } finally {
    book.close();
  }
}
