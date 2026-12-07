import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { archivedPeriodZip } from "../archived-period";
import {
  addFixedAsset,
  clickButton,
  expectStep,
  goToMonth,
  closeJournalSheet,
  importEntriesFile,
  openFixedAssets,
  readBackedUpPeriods,
  readPrintedReport,
  waitUntilSettled,
  dismissWithEscape,
} from "../helpers";

const YEAR_ENTRIES_FIXTURE = "e2e/fixtures/dev-closing-entries.json";
const IMPORTED_ENTRY_COUNT = 16;
const SCENARIO_ASSET_NAME = "検証用固定資産 長い名称のノートPC兼撮影機材";
const SCENARIO_ASSET_DEPRECIATION = `${SCENARIO_ASSET_NAME}の減価償却`;
const SCENARIO_ASSET_DEPRECIATION_2026 = "78,750";
const SCENARIO_ASSET_BOOK_VALUE_AT_2027 = "341,250";
const CASH_AT_THE_END_OF_2026 = "72,000";
const OTHER_DEPOSITS_AT_THE_END_OF_2026 = "78,400";
const BOOK_OWNER_USER_ID = "openkk-original-user";
const BOOK_2024 = {
  name: "2024年分",
  startDate: "2024-01-01",
  endDate: "2024-12-31",
};
const tempDirs: string[] = [];

test.afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test.describe("openkk closing flow", () => {
  test("creates a period, imports entries, and completes closing", async ({
    page,
  }) => {
    await createDevFiscalPeriodFromZero(page);

    await expectStep(page, "期間を開始");
    await clickButton(page, "開始する");
    await clickButton(page, "開始する");

    await expectStep(page, "期首のBSを入力");
    await fillOpeningAmount(page, "現金", "100000");
    await fillOpeningAmount(page, "その他の預金", "150000");
    await fillOpeningAmount(page, "元入金", "250000");
    await clickButton(page, "保存して次へ");

    await expectStep(page, "日々の仕訳");
    await importYearEntries(page);
    await createFixedAssetDuringScenario(page);
    await expectAccountingScenarioRows(page);

    await page.getByRole("link", { name: "手順" }).click();
    await expectStep(page, "日々の仕訳");
    await clickButton(page, "仮締めを実行");
    await clickButton(page, "実行する");
    await clickButton(page, "終わる前に仮締めする");
    await expect(page.getByText("記録終了")).toBeVisible();
    await waitUntilSettled(page);
    await page.getByRole("button", { name: "次の手順へ" }).click();

    await expectStep(page, "本締め");
    await expect(page.getByText("仮_仕訳帳.pdf")).toBeVisible();
    const provisionalJournalText = (
      await readPrintedReport(page, "仮_仕訳帳.pdf")
    ).replace(/<[^>]*>/g, " ");
    expect(provisionalJournalText).toMatch(
      new RegExp(
        `減価償却費\\s+${SCENARIO_ASSET_DEPRECIATION_2026}\\s+工具器具備品\\s+${SCENARIO_ASSET_DEPRECIATION_2026}\\s+${SCENARIO_ASSET_DEPRECIATION}`,
      ),
    );
    await expect(page.getByText("仮_総勘定元帳.pdf")).toBeVisible();
    await expect(page.getByText("仮_財務諸表.pdf")).toBeVisible();
    const provisionalDetailsText = (
      await readPrintedReport(page, "仮_決算書の内訳.pdf")
    ).replace(/<[^>]*>/g, " ");
    expect(provisionalDetailsText).toContain(
      "○月別売上（収入）金額及び仕入金額",
    );
    expect(provisionalDetailsText).toContain("○減価償却費の計算");
    expect(provisionalDetailsText).toMatch(
      new RegExp(
        `${SCENARIO_ASSET_NAME}[\\s\\S]*?${SCENARIO_ASSET_DEPRECIATION_2026}`,
      ),
    );
    await clickButton(page, "本締めを実行");
    await clickButton(page, "実行する");
    await clickButton(page, "終わる前に本締めする");
    await expect(page.getByText("財務諸表の概要")).toBeVisible({
      timeout: 30_000,
    });

    await page.getByRole("link", { name: "仕訳" }).click();
    await expect(page.getByText("2026年9月")).toBeVisible();
    await goToMonth(page, "2026年12月");
    await expect(
      page.getByText("MacBook Pro 14インチ相当の減価償却"),
    ).toBeVisible();
    await page
      .getByRole("row", { name: /MacBook Pro 14インチ相当の減価償却/ })
      .first()
      .click();
    const readOnly = page.getByRole("dialog", { name: "仕訳の内容" });
    await expect(readOnly).toBeVisible();
    await expect(readOnly).toContainText("MacBook Pro 14インチ相当の減価償却");
    await expect(readOnly).toContainText("本締めした期間は編集できません。");
    await expect(readOnly.getByRole("button", { name: "保存" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(readOnly).not.toBeVisible();
    const ledgerDepreciationRow = page.getByRole("row", {
      name: new RegExp(SCENARIO_ASSET_DEPRECIATION),
    });
    await expect(ledgerDepreciationRow).toContainText(
      SCENARIO_ASSET_DEPRECIATION_2026,
    );
    await ledgerDepreciationRow.first().click();
    await expect(readOnly).toBeVisible();
    await expect(readOnly).toContainText(SCENARIO_ASSET_DEPRECIATION);
    await expect(readOnly).toContainText(SCENARIO_ASSET_DEPRECIATION_2026);
    await dismissWithEscape(page, readOnly);
    await expect(readOnly).not.toBeVisible();
    await openFixedAssets(page);
    await page.getByText(SCENARIO_ASSET_NAME, { exact: true }).click();
    const closedAsset = page.getByRole("dialog", { name: "固定資産の内容" });
    await expect(closedAsset).toContainText("420,000 円");
    await expect(closedAsset).toContainText("0.250");
    await expect(closedAsset).toContainText(
      `${SCENARIO_ASSET_DEPRECIATION_2026} 円`,
    );
    await expect(closedAsset).toContainText(
      `${SCENARIO_ASSET_BOOK_VALUE_AT_2027} 円`,
    );
    await expect(closedAsset).toContainText("本締めした期間は編集できません。");
    await expect(closedAsset.getByRole("button", { name: "保存" })).toHaveCount(
      0,
    );
    await page.keyboard.press("Escape");
    await expect(closedAsset).not.toBeVisible();

    await page.getByRole("link", { name: "手順" }).click();
    await expectStep(page, "書類を受け取る");
    await expect(page.getByText("仕訳帳.pdf")).toBeVisible();
    await expect(page.getByText("総勘定元帳.pdf")).toBeVisible();
    await expect(page.getByText("財務諸表.pdf")).toBeVisible();
    await expect(page.getByText("決算書の内訳.pdf")).toBeVisible();
    const ledgerText = (
      await readPrintedReport(page, "総勘定元帳.pdf")
    ).replace(/<[^>]*>/g, " ");
    expect(ledgerText).toMatch(/前期繰越\s+150,000/);
    expect(ledgerText).toContain("その他の預金");
    const statementsText = (
      await readPrintedReport(page, "財務諸表.pdf")
    ).replace(/<[^>]*>/g, " ");
    expect(statementsText).toContain("その他の預金");
    expect(statementsText).not.toContain("普通預金");
    await clickButton(page, "すべて受け取りました");

    await expectStep(page, "次の期間へ");
    await expect(page.getByText("期末のBS → 翌期首のBS")).toBeVisible();
    await expect(page.getByText("期末の振替 → 翌期首の再振替")).toBeVisible();
    await expect(page.getByText("固定資産データ")).toBeVisible();
    await expect(page.getByText("次の期間を作成")).toBeVisible();

    await page
      .getByRole("button", { name: /^手順 \d+ 本締め / })
      .first()
      .click();
    await expectStep(page, "本締め");
    await page
      .getByRole("button", { name: /^手順 \d+ 書類を受け取る / })
      .first()
      .click();
    await expectStep(page, "書類を受け取る");
    await page
      .getByRole("button", { name: /^手順 6 次の期間へ / })
      .first()
      .click();
    await expectStep(page, "次の期間へ");

    const reversal = page.getByRole("checkbox", {
      name: /12月分の配送費/,
    });
    await expect(reversal).toHaveCount(1);
    await expect(reversal).not.toBeChecked();
    await reversal.press("Space");
    await expect(reversal).toBeChecked();
    await expect(
      page.getByRole("checkbox", { name: /秋商材の仕入と配送費/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("checkbox", { name: /支払済みの通信費/ }),
    ).toHaveCount(0);

    await clickButton(page, "次の期間を作成");
    await expectStep(page, "期間を開始");
    await clickButton(page, "開始する");
    await clickButton(page, "開始する");
    await expectStep(page, "期首のBSを入力");
    await expect(savedOpeningAssetAmount(page, "現金")).toHaveText(
      CASH_AT_THE_END_OF_2026,
    );
    await expect(savedOpeningAssetAmount(page, "その他の預金")).toHaveText(
      OTHER_DEPOSITS_AT_THE_END_OF_2026,
    );

    await page.getByRole("link", { name: "仕訳" }).click();
    await expect(page.getByText("2027年1月")).toBeVisible();
    await expect(
      page.getByText(/再振替: 12月分の配送費/).first(),
    ).toBeVisible();
    await expect(page.getByText(/再振替: 秋商材の仕入と配送費/)).toHaveCount(0);
    await expect(page.getByText(/再振替: 支払済みの通信費/)).toHaveCount(0);

    await openFixedAssets(page);
    await page.getByText(SCENARIO_ASSET_NAME, { exact: true }).click();
    const carriedAsset = page.getByRole("dialog", { name: "固定資産の編集" });
    await expect(carriedAsset.getByLabel("期首の未償却残高")).toHaveValue(
      SCENARIO_ASSET_BOOK_VALUE_AT_2027,
    );
    await dismissWithEscape(page, carriedAsset);
    await expect(carriedAsset).not.toBeVisible();

    await openFiscalPeriodList(page);
    await page
      .getByRole("button", {
        name: /検証用 2026年分 長い名称 ABCDEFGHIJKLMNOPQRSTUVWXYZ/,
      })
      .click();
    await expectStep(page, "次の期間へ");
    const downloadPromise = page.waitForEvent("download");
    await clickButton(page, "バックアップをダウンロード");
    const download = await downloadPromise;
    const backupPath = await download.path();
    expect(backupPath).not.toBeNull();
    expect(download.suggestedFilename()).toMatch(/\.openkk$/);
    await expectStep(page, "次の期間へ");
    await expect(
      page.getByText(
        "バックアップをダウンロードしました。ファイルが保存されたか、ブラウザのダウンロードの一覧で確かめてください",
      ),
    ).toBeVisible();
    const [backup, ...others] = await readBackedUpPeriods(backupPath!);
    expect(others).toEqual([]);
    expect(backup?.name).toContain("検証用 2026年分");
    expect(backup?.phase).toBe("post_closing");
    expect(backup?.documentsReceivedCompleted).toBe(true);
    expect(backup?.closingEntryDescriptions).toContain(
      SCENARIO_ASSET_DEPRECIATION,
    );
    expect(backup!.entryCount - backup!.closingEntryDescriptions.length).toBe(
      IMPORTED_ENTRY_COUNT,
    );
    expect(backup?.fixedAssets.map((asset) => asset.name)).toEqual([
      SCENARIO_ASSET_NAME,
    ]);

    await openFiscalPeriodList(page);
    await page.getByLabel("開くファイル").setInputFiles(backupPath!);
    await expect(page.getByText(/期間が重なる会計期間/)).toBeVisible();
  });

  test("opens a backup and an archive zip as new periods", async ({ page }) => {
    await page.goto("/fiscal-periods");
    await expect(page.getByText("期間がありません")).toBeVisible();

    await page
      .getByLabel("開くファイル")
      .setInputFiles(await createBookFile("2024年分.openkk", BOOK_2024));
    await expectStep(page, "期間を開始");
    await openFiscalPeriodList(page);
    await expect(
      page.getByRole("button", { name: /2024-01-01/ }),
    ).toBeVisible();

    await page.getByLabel("開くファイル").setInputFiles({
      name: "2026.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(await archivedPeriodZip()),
    });
    await page.getByRole("link", { name: "仕訳" }).click();
    await expect(page).toHaveURL(/\/entries\/?/);
    await expect(
      page.getByRole("button", { name: "2026年", exact: true }),
    ).toBeVisible();
  });
});

async function createDevFiscalPeriodFromZero(page: Page) {
  await page.goto("/fiscal-periods");
  await expect(page.getByText("期間がありません")).toBeVisible();
  await page.getByRole("button", { name: "新規" }).click();
  await expect(page.getByRole("heading", { name: "新しい期間" })).toBeVisible();
  await page
    .getByPlaceholder("例: 2026年分")
    .fill("検証用 2026年分 長い名称 ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  await clickButton(page, "作成する");
  await expect(page).toHaveURL(/\/steps/);
}

function savedOpeningAssetAmount(page: Page, accountName: string) {
  return page
    .getByRole("region", { name: "資産の部", exact: true })
    .locator(".bk-opening-bs-row")
    .filter({ has: page.getByText(accountName, { exact: true }) })
    .locator(":scope > *")
    .nth(1);
}

async function openFiscalPeriodList(page: Page) {
  await waitUntilSettled(page);
  const periodMenuButton = page
    .getByRole("button", { name: /年分|期間 未選択/ })
    .first();
  await periodMenuButton.click();
  await expect(periodMenuButton).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("menuitem", { name: "期間の選択を開く" }).click();
  await expect(page.getByRole("heading", { name: "期間の選択" })).toBeVisible();
}

async function importYearEntries(page: Page) {
  await page.getByRole("link", { name: "仕訳" }).click();
  await importEntriesFile(page, "json", YEAR_ENTRIES_FIXTURE);
  await expect(
    page.getByText(new RegExp(`取り込みました \\(${IMPORTED_ENTRY_COUNT} 件`)),
  ).toBeVisible();
  await closeJournalSheet(page);
}

async function fillOpeningAmount(
  page: Page,
  accountName: string,
  value: string,
) {
  await page.getByLabel(`${accountName} 金額`, { exact: true }).fill(value);
}

async function createFixedAssetDuringScenario(page: Page) {
  await openFixedAssets(page);
  await expect(page.getByText("まだ固定資産がありません")).toBeVisible();
  await addFixedAsset(page, {
    name: "検証用固定資産 長い名称のノートPC兼撮影機材",
    acquisitionDate: "2026-04-01",
    acquisitionCost: "420000",
    usefulLife: "4",
    openingBookValue: null,
  });
}

async function expectAccountingScenarioRows(page: Page) {
  await page.getByRole("link", { name: "仕訳" }).click();
  await expect(page.getByText("2026年9月")).toBeVisible();
  await expect(page.getByText("秋商材の仕入と配送費").first()).toBeVisible();
  await expect(page.getByText("仕入", { exact: true }).first()).toBeVisible();
  await expect(
    page.getByText("荷造運賃", { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText("未払金").first()).toBeVisible();
  await expect(page.getByText("168,000").first()).toBeVisible();
  await expect(page.getByText("42,000").first()).toBeVisible();

  await goToMonth(page, "2026年12月");
  const macbookDepreciationRow = page.getByRole("row", {
    name: /MacBook Pro 14インチ相当の減価償却/,
  });
  await expect(macbookDepreciationRow).toBeVisible();
  await expect(macbookDepreciationRow).toContainText("減価償却費");
  await expect(macbookDepreciationRow).toContainText("94,500");

  await openFixedAssets(page);
  await expect(
    page.getByText("検証用固定資産 長い名称のノートPC兼撮影機材"),
  ).toBeVisible();
}

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openkk-sim-e2e-"));
  tempDirs.push(dir);
  return dir;
}

async function createBookFile(
  fileName: string,
  period: { name: string; startDate: string; endDate: string },
) {
  const { openBookFile } = await import("@rubydogjp/openkk-file-adapter");
  const filePath = path.join(makeTempDir(), fileName);
  const adapter = await openBookFile(filePath, null);
  try {
    await adapter.db.fiscalPeriods.create(BOOK_OWNER_USER_ID, period);
  } finally {
    adapter.close();
  }
  return filePath;
}
