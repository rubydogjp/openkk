import { expect, test, type Page } from "@playwright/test";
import type { OpenkkDbPort } from "@rubydogjp/openkk-engine";
import { archivedPeriodZip, storedText } from "../archived-period";
import {
  BOOK_OWNER_USER_ID,
  clickButton,
  expectStep,
  gotoInApp,
  openFixedAssets,
  pickDateMonthsAway,
  reloadInApp,
  removeTempFiles,
  startApp,
  waitUntilBooksStored,
  waitUntilSettled,
  writeBookFile,
} from "../helpers";

test.beforeEach(async ({ page }) => {
  await startApp(page);
});

test.afterEach(removeTempFiles);

type EntryInput = Parameters<OpenkkDbPort["entries"]["create"]>[2];

async function closedYear2026(
  db: OpenkkDbPort,
  entries: readonly EntryInput[],
): Promise<{ fiscalPeriodId: string; entryIds: string[] }> {
  const year2026 = await db.fiscalPeriods.create(BOOK_OWNER_USER_ID, {
    name: "2026年分",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
  });
  await db.fiscalPeriods.start(year2026.id);
  await db.fiscalPeriods.patch(year2026.id, {
    openingBalancesCompleted: true,
    openingBalanceLines: [
      { id: "a:現金", accountId: "a:現金", amount: 300_000 },
      { id: "l:元入金", accountId: "l:元入金", amount: 300_000 },
    ],
  });
  const entryIds: string[] = [];
  for (const entry of entries) {
    entryIds.push(
      (await db.entries.create(BOOK_OWNER_USER_ID, year2026.id, entry)).id,
    );
  }
  await db.preClosings.run(year2026.id);
  await db.closings.run(year2026.id, []);
  await db.fiscalPeriods.patch(year2026.id, {
    documentsReceivedCompleted: true,
  });
  return { fiscalPeriodId: year2026.id, entryIds };
}

async function bookOfClosedYearAndNextYear(
  nextYear: "not started" | "started" | "closed",
): Promise<string> {
  return writeBookFile("帳簿.openkk", async (db) => {
    await closedYear2026(db, []);
    const year2027 = await db.fiscalPeriods.create(BOOK_OWNER_USER_ID, {
      name: "2027年分",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
    });
    if (nextYear === "not started") return;
    await db.fiscalPeriods.start(year2027.id);
    await db.fiscalPeriods.patch(year2027.id, {
      openingBalancesCompleted: true,
      openingBalanceLines: [],
    });
    if (nextYear === "started") return;
    await db.preClosings.run(year2027.id);
    await db.closings.run(year2027.id, []);
    await db.fiscalPeriods.patch(year2027.id, {
      documentsReceivedCompleted: true,
    });
  });
}

async function bookWithReversalCarriedInto2027(): Promise<string> {
  const line = (side: "debit" | "credit", bookAccountId: string) => ({
    side,
    bookAccountId,
    amount: 50_000,
    partnerName: "",
    taxCategoryId: "tax_10",
    businessCategoryId: "",
  });
  return writeBookFile("帳簿.openkk", async (db) => {
    const year2026 = await closedYear2026(db, [
      {
        date: "2026-12-20",
        description: "12 月分の外注費 (未払)",
        localId: null,
        businessRate: 1,
        lines: [
          line("debit", "acct_expense_外注費"),
          line("credit", "acct_accrued_expense"),
        ],
      },
    ]);
    await db.fiscalPeriods.createNext(BOOK_OWNER_USER_ID, {
      sourceFiscalPeriodId: year2026.fiscalPeriodId,
      name: "2027年分",
      startDate: "2027-01-01",
      endDate: "2027-12-31",
      carryBalances: true,
      reversalEntryIds: year2026.entryIds,
      carryFixedAssets: true,
    });
  });
}

async function openTheStepAfterClosingOf2026(
  page: Page,
  nextYear: "not started" | "started" | "closed",
) {
  await gotoInApp(page, "/fiscal-periods");
  await page
    .getByLabel("開くファイル")
    .setInputFiles(await bookOfClosedYearAndNextYear(nextYear));
  await expect(page).toHaveURL(/\/steps/);
  await gotoInApp(page, "/fiscal-periods");
  await page.getByRole("button", { name: /^2026年分 / }).click();
  await page.getByRole("button", { name: /^手順 6 / }).click();
  await expectStep(page, "次の期間へ");
}

test("opens a started next period at its opening BS, where the carryover is, from the step after closing", async ({
  page,
}) => {
  await openTheStepAfterClosingOf2026(page, "started");
  await expect(
    page.getByText(
      "この期間からの引き継ぎは、次の期間の期首のBSの手順で行えます。",
      { exact: false },
    ),
  ).toBeVisible();

  await clickButton(page, "次の期間を開く");

  await expectStep(page, "期首のBSを入力");
  await expect(page.getByRole("complementary")).toContainText("2027年分");
  await expect(
    page.getByRole("button", { name: "前の期間から引き継ぐ" }),
  ).toBeVisible();
  await waitUntilSettled(page);
  await waitUntilBooksStored(page);
  await expectStep(page, "期首のBSを入力");
  await page.getByRole("button", { name: /^手順 3 / }).click();
  await expectStep(page, "日々の仕訳");
});

test("opens a next period at its opening BS even when it is on the same step as the period it is opened from, and stays on the step chosen after that", async ({
  page,
}) => {
  await openTheStepAfterClosingOf2026(page, "closed");

  await clickButton(page, "次の期間を開く");

  await expectStep(page, "期首のBSを入力");
  await expect(page.getByRole("complementary")).toContainText("2027年分");
  await waitUntilSettled(page);
  await waitUntilBooksStored(page);
  await expectStep(page, "期首のBSを入力");
  await page.getByRole("button", { name: /^手順 6 / }).click();
  await expectStep(page, "次の期間へ");
  await waitUntilSettled(page);
  await waitUntilBooksStored(page);
  await expectStep(page, "次の期間へ");
});

test("starts a period whose start was moved past its carried reversal, saying first that the reversal outside is dropped", async ({
  page,
}) => {
  await gotoInApp(page, "/fiscal-periods");
  await page
    .getByLabel("開くファイル")
    .setInputFiles(await bookWithReversalCarriedInto2027());
  await expect(page).toHaveURL(/\/steps/);
  await gotoInApp(page, "/fiscal-periods");
  await page.getByRole("button", { name: /^2027年分 / }).click();
  await expectStep(page, "期間を開始");
  const confirmation = page.getByRole("alertdialog", { name: "期間の開始" });
  const droppedNotice =
    "期間外のデータ (再振替 1 件) は破棄されます。引き継いだデータに注意してください。";

  await page.getByRole("button", { name: "開始する" }).click();
  await expect(confirmation).toBeVisible();
  await expect(confirmation).not.toContainText(droppedNotice);
  await confirmation.getByRole("button", { name: "キャンセル" }).click();
  await pickDateMonthsAway(page, "開始日", 3, "4月1日");
  await page.getByRole("button", { name: "開始する" }).click();
  await expect(confirmation).toContainText(droppedNotice);
  await confirmation.getByRole("button", { name: "開始する" }).click();

  await expectStep(page, "期首のBSを入力");
});

test("opens a next period that is not started at its first step", async ({
  page,
}) => {
  await openTheStepAfterClosingOf2026(page, "not started");

  await clickButton(page, "次の期間を開く");

  await expectStep(page, "期間を開始");
  await expect(page.getByRole("complementary")).toContainText("2027年分");
});

test("carries long text from an archive zip into the next period kept in the browser, keeps it when editing, and shows the carried reversal read-only", async ({
  page,
}) => {
  await gotoInApp(page, "/fiscal-periods");
  await page.getByLabel("開くファイル").setInputFiles({
    name: "2026.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(await archivedPeriodZip()),
  });
  await expectStep(page, "次の期間へ");
  const reversal = page.getByRole("checkbox", { name: new RegExp(storedText) });
  await reversal.locator("..").click();
  await expect(reversal).toBeChecked();
  await clickButton(page, "次の期間を作成");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  await reloadInApp(page);
  await expectStep(page, "期首のBSを入力");

  await openFixedAssets(page);
  await page.getByText(storedText, { exact: true }).click();
  const asset = page.getByRole("dialog", { name: "固定資産の編集" });
  await expect(asset.getByLabel("名称")).toHaveValue(storedText);
  await expect(asset.getByLabel("期首の未償却残高")).toHaveValue("90,000");
  await expect(asset).toContainText("0.250");
  await asset.getByLabel("耐用年数 (年)").fill("5");
  await expect(asset).toContainText("0.200");
  await clickButton(page, "保存");
  await expect(asset).not.toBeVisible();
  await page.getByText(storedText, { exact: true }).click();
  await expect(asset.getByLabel("名称")).toHaveValue(storedText);
  await expect(asset.getByLabel("耐用年数 (年)")).toHaveValue("5");
  await asset.getByRole("button", { name: "キャンセル" }).click();
  await expect(asset).not.toBeVisible();

  const carriedDescription = `再振替: ${storedText}`
    .slice(0, 400)
    .replace(/[\uD800-\uDBFF]$/, "");
  await gotoInApp(page, "/entries");
  await page
    .getByRole("row", {
      name: new RegExp(`再振替: ${storedText.slice(0, 20)}`),
    })
    .first()
    .click();
  const carried = page.getByRole("dialog", { name: "再振替" });
  await expect(carried).toContainText(carriedDescription);
  await expect(carried.getByRole("button", { name: "保存" })).toHaveCount(0);
  await expect(carried.getByRole("textbox")).toHaveCount(0);
});

test("overwrites an opened period's opening BS and fixed assets from a chosen source", async ({
  page,
}) => {
  await gotoInApp(page, "/fiscal-periods");
  await page.getByLabel("開くファイル").setInputFiles({
    name: "2026.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(await archivedPeriodZip()),
  });
  await expectStep(page, "次の期間へ");
  await page.getByText("期末のBS → 翌期首のBS").click();
  await page.getByText("固定資産データ").click();
  await clickButton(page, "次の期間を作成");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");

  await clickButton(page, "前の期間から引き継ぐ");
  const panel = page.getByRole("dialog", { name: "前の期間から引き継ぐ" });
  await panel.getByRole("button", { name: /^2026年/ }).click();
  await expect(panel.getByLabel("固定資産データ")).toBeChecked();
  await clickButton(page, "引き継いで上書き");
  await clickButton(page, "上書きする");

  await expect(
    page.getByText("仮締めまでの間は、いつでも金額を編集したり"),
  ).toBeVisible();
  await expectStep(page, "期首のBSを入力");
  const liabilities = page.getByRole("region", { name: "負債・純資産の部" });
  await expect(liabilities.getByText("未払金", { exact: true })).toBeVisible();
  await expect(liabilities.getByText("1,000", { exact: true })).toBeVisible();
  await waitUntilSettled(page);
  await waitUntilBooksStored(page);
  await expectStep(page, "期首のBSを入力");
  await clickButton(page, "次の手順へ");
  await expectStep(page, "日々の仕訳");

  await openFixedAssets(page);
  await expect(page.getByText(storedText, { exact: true })).toBeVisible();
});

test("leaves the opening BS with one Back after the carryover window overwrote the amounts typed under it and closed", async ({
  page,
}) => {
  await gotoInApp(page, "/fiscal-periods");
  await page.getByLabel("開くファイル").setInputFiles({
    name: "2026.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(await archivedPeriodZip()),
  });
  await expectStep(page, "次の期間へ");
  await page.getByText("期末のBS → 翌期首のBS").click();
  await clickButton(page, "次の期間を作成");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  await page.getByLabel("現金 金額", { exact: true }).fill("1234");

  await clickButton(page, "前の期間から引き継ぐ");
  const panel = page.getByRole("dialog", { name: "前の期間から引き継ぐ" });
  await panel.getByRole("button", { name: /^2026年/ }).click();
  await clickButton(page, "引き継いで上書き");
  await clickButton(page, "上書きする");
  await expect(panel).not.toBeVisible();
  await waitUntilSettled(page);
  await page.goBack();

  await expect(page).not.toHaveURL(/\/steps\/opening-bs/);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("names the fixed assets changed in the period when they are carried over again", async ({
  page,
}) => {
  await gotoInApp(page, "/fiscal-periods");
  await page.getByLabel("開くファイル").setInputFiles({
    name: "2026.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(await archivedPeriodZip()),
  });
  await expectStep(page, "次の期間へ");
  await clickButton(page, "次の期間を作成");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  await openFixedAssets(page);
  await page.getByText(storedText, { exact: true }).click();
  const asset = page.getByRole("dialog", { name: "固定資産の編集" });
  await asset.getByLabel("名称").fill("仕事用のパソコン");
  await asset.getByRole("button", { name: "保存", exact: true }).click();
  await expect(asset).toHaveCount(0);

  await gotoInApp(page, "/steps/opening-bs/");
  await expectStep(page, "期首のBSを入力");
  await clickButton(page, "前の期間から引き継ぐ");
  const panel = page.getByRole("dialog", { name: "前の期間から引き継ぐ" });
  await panel.getByRole("button", { name: /^2026年/ }).click();
  const fixed = panel.getByLabel("固定資産データ");
  if (!(await fixed.isChecked())) await fixed.locator("..").click();
  await clickButton(page, "引き継いで上書き");
  const confirmation = page.getByRole("alertdialog", {
    name: "前の期間からの引き継ぎ",
  });
  await expect(confirmation).toContainText(
    "内容が異なるものは上書きされます (仕事用のパソコン)。",
  );
  await confirmation.getByRole("button", { name: "上書きする" }).click();
  await openFixedAssets(page);
  await expect(page.getByText(storedText, { exact: true })).toBeVisible();
  await expect(page.getByText("仕事用のパソコン")).toHaveCount(0);
});

test("points a carried fixed asset to its sale or disposal when it is deleted", async ({
  page,
}) => {
  await gotoInApp(page, "/fiscal-periods");
  await page.getByLabel("開くファイル").setInputFiles({
    name: "2026.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(await archivedPeriodZip()),
  });
  await expectStep(page, "次の期間へ");
  await clickButton(page, "次の期間を作成");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  await openFixedAssets(page);
  await page.getByText(storedText, { exact: true }).click();
  const asset = page.getByRole("dialog", { name: "固定資産の編集" });
  await asset.getByRole("button", { name: "削除", exact: true }).click();

  const confirmation = page.getByRole("alertdialog", {
    name: "固定資産の削除",
  });
  await expect(confirmation).toContainText(
    "前の年からの資産を売った・捨てたときは、削除せずに「売却・廃棄」で記録してください。",
  );
  await confirmation.getByRole("button", { name: "キャンセル" }).click();
  await expect(asset).toBeVisible();
});
