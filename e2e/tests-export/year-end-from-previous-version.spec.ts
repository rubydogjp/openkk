import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

import {
  addFixedAsset,
  clickButton,
  closeJournalSheet,
  expectStep,
  extractReportAmounts,
  gotoInApp,
  importEntriesFile,
  openFixedAssets,
  readPrintedReport,
  removeTempFiles,
  startApp,
  tempFilePath,
  waitUntilBootPhase,
  waitUntilBooksStored,
  waitUntilSettled,
  dismissWithEscape,
} from "../helpers";
import { RELEASE_FIXTURE_DIR, seedLegacyDatabase } from "../legacy-seed";

const YEAR_END_TEST_TIMEOUT_MS = 240_000;
const CLOSING_DAY = new Date("2026-02-15T10:00:00+09:00");
const LAPTOP = "ノートパソコン";
const LAPTOP_DEPRECIATION_2025 = "60,000";
const LAPTOP_BOOK_VALUE_AT_2026 = "65,000";
const PRINTER = {
  name: "業務用プリンター",
  acquisitionDate: "2025-07-01",
  acquisitionCost: "100000",
  usefulLife: "4",
  openingBookValue: null,
};
const PRINTER_DEPRECIATION_2025 = "12,500";
const PRINTER_BOOK_VALUE_AT_2026 = "87,500";
const CASH_AT_THE_END_OF_2025 = "138,500";
const EQUIPMENT_ON_THE_CREDIT_SIDE_AT_THE_END_OF_2025 = "537,499";
const ENTRIES_OF_2025 = {
  schema: "openkk-journal-v1",
  entries: [
    {
      localId: "year-end-printer",
      date: PRINTER.acquisitionDate,
      debit: "工具器具備品",
      debitType: "asset",
      debitAmount: PRINTER.acquisitionCost,
      credit: "普通預金",
      creditType: "asset",
      creditAmount: PRINTER.acquisitionCost,
      description: "業務用プリンターの購入",
      partner: "検証事務機店",
      businessRate: "100",
      taxCategory: "課税 10%",
      businessCategory: "対象外",
    },
    {
      localId: "year-end-sale",
      date: "2025-12-10",
      debit: "現金",
      debitType: "asset",
      debitAmount: "50000",
      credit: "売上",
      creditType: "revenue",
      creditAmount: "50000",
      description: "年末の現金売上",
      partner: "検証商店",
      businessRate: "100",
      taxCategory: "課税 10%",
      businessCategory: "第5種（サービス業等）",
    },
  ],
};

test.afterEach(removeTempFiles);

test("closes a period moved from 26.3.1 with an added entry and asset, carries it into the next period, and opens both backups elsewhere with the same numbers", async ({
  page,
  browser,
}) => {
  test.setTimeout(YEAR_END_TEST_TIMEOUT_MS);
  await page.clock.install({ time: CLOSING_DAY });
  await seedLegacyDatabase(
    page,
    fs.readFileSync(path.join(RELEASE_FIXTURE_DIR, "openkk.sqlite3")),
  );
  await startApp(page);
  await page.getByRole("button", { name: /^2025年分 / }).click();
  await expectStep(page, "日々の仕訳");

  await page.getByRole("link", { name: "仕訳" }).click();
  await importEntriesFile(page, "json", {
    name: "2025.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(ENTRIES_OF_2025)),
  });
  await expect(page.getByText(/取り込みました \(2 件/)).toBeVisible();
  await closeJournalSheet(page);
  await openFixedAssets(page);
  await expect(page.getByText(LAPTOP, { exact: true })).toBeVisible();
  await addFixedAsset(page, PRINTER);

  await page.getByRole("link", { name: "手順" }).click();
  await expectStep(page, "日々の仕訳");
  await clickButton(page, "仮締めを実行");
  await clickButton(page, "実行する");
  await expect(page.getByText("記録終了")).toBeVisible();
  await waitUntilSettled(page);
  await page.getByRole("button", { name: "次の手順へ" }).click();
  await expectStep(page, "本締め");
  const provisionalJournal = textOf(
    await readPrintedReport(page, "仮_仕訳帳.pdf"),
  );
  expectDepreciation(provisionalJournal, LAPTOP, LAPTOP_DEPRECIATION_2025);
  expectDepreciation(
    provisionalJournal,
    PRINTER.name,
    PRINTER_DEPRECIATION_2025,
  );
  const provisionalStatements = extractReportAmounts(
    await readPrintedReport(page, "仮_財務諸表.pdf"),
  );

  await clickButton(page, "本締めを実行");
  await clickButton(page, "実行する");
  await expect(page.getByText("財務諸表の概要")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("link", { name: "仕訳" }).click();
  await page.getByRole("link", { name: "手順" }).click();
  await expectStep(page, "書類を受け取る");
  const journal = textOf(await readPrintedReport(page, "仕訳帳.pdf"));
  expectDepreciation(journal, LAPTOP, LAPTOP_DEPRECIATION_2025);
  expectDepreciation(journal, PRINTER.name, PRINTER_DEPRECIATION_2025);
  const statements = extractReportAmounts(
    await readPrintedReport(page, "財務諸表.pdf"),
  );
  expect(statements).toContain(CASH_AT_THE_END_OF_2025);
  expect(statements).toEqual(provisionalStatements);
  await clickButton(page, "すべて受け取りました");

  await expectStep(page, "次の期間へ");
  await clickButton(page, "次の期間を作成");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  await expectNumbersCarriedInto2026(page);

  const book2026 = await backUpTheSelectedPeriod(page, "2026年分.openkk");
  await gotoInApp(page, "/fiscal-periods");
  await page.getByRole("button", { name: /^2025年分 / }).click();
  await expectStep(page, "次の期間へ");
  const book2025 = await backUpTheSelectedPeriod(page, "2025年分.openkk");

  const elsewhere = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const other = await elsewhere.newPage();
    await startApp(other);
    await openBook(other, book2025);
    await openBook(other, book2026);
    await expectStep(other, "日々の仕訳");
    await expectNumbersCarriedInto2026(other);
    await gotoInApp(other, "/fiscal-periods");
    await other.getByRole("button", { name: /^2025年分 / }).click();
    await expectStep(other, "次の期間へ");
    await other
      .getByRole("button", { name: /^手順 5 書類を受け取る / })
      .first()
      .click();
    await expectStep(other, "書類を受け取る");
    expect(
      extractReportAmounts(await readPrintedReport(other, "財務諸表.pdf")),
    ).toEqual(statements);
  } finally {
    await elsewhere.close();
  }
});

function textOf(html: string): string {
  return html.replace(/<[^>]*>/g, " ");
}

function expectDepreciation(
  journalText: string,
  assetName: string,
  amount: string,
) {
  expect(journalText).toMatch(
    new RegExp(
      `減価償却費\\s+${amount}\\s+工具器具備品\\s+${amount}\\s+${assetName}の減価償却`,
    ),
  );
}

async function expectNumbersCarriedInto2026(page: Page) {
  await page
    .getByRole("button", { name: /^手順 2 期首のBSを入力 / })
    .first()
    .click();
  await expectStep(page, "期首のBSを入力");
  await expect(savedOpeningAmount(page, "資産の部", "現金")).toHaveText(
    CASH_AT_THE_END_OF_2025,
  );
  await expect(
    savedOpeningAmount(page, "負債・純資産の部", "工具器具備品"),
  ).toHaveText(EQUIPMENT_ON_THE_CREDIT_SIDE_AT_THE_END_OF_2025);

  await openFixedAssets(page);
  for (const [name, bookValue] of [
    [LAPTOP, LAPTOP_BOOK_VALUE_AT_2026],
    [PRINTER.name, PRINTER_BOOK_VALUE_AT_2026],
  ] as const) {
    await page.getByText(name, { exact: true }).click();
    const asset = page.getByRole("dialog", { name: "固定資産の編集" });
    await expect(asset.getByLabel("期首の未償却残高")).toHaveValue(bookValue);
    await dismissWithEscape(page, asset);
    await expect(asset).not.toBeVisible();
  }
}

function savedOpeningAmount(page: Page, section: string, accountName: string) {
  return page
    .getByRole("region", { name: section, exact: true })
    .locator(".bk-opening-bs-row")
    .filter({ has: page.getByText(accountName, { exact: true }) })
    .locator(":scope > *")
    .nth(1);
}

async function backUpTheSelectedPeriod(page: Page, fileName: string) {
  await waitUntilBooksStored(page);
  const downloadPromise = page.waitForEvent("download");
  await page
    .getByRole("complementary")
    .getByRole("button", { name: "バックアップ", exact: true })
    .click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(fileName);
  const filePath = tempFilePath(fileName);
  await download.saveAs(filePath);
  return filePath;
}

async function openBook(page: Page, filePath: string) {
  await gotoInApp(page, "/fiscal-periods");
  await page.getByLabel("開くファイル").setInputFiles(filePath);
  await expect(page).toHaveURL(/\/steps(\/|$)/, { timeout: 15_000 });
  await waitUntilBootPhase(page, "ready");
  await waitUntilBooksStored(page);
}
