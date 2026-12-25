import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  advanceToJournalizing,
  BOOK_OWNER_USER_ID,
  clickButton,
  createFiscalPeriod,
  expectStep,
  gotoInApp,
  openFixedAssets,
  pickDateMonthsAway,
  reloadInApp,
  removeTempFiles,
  skipStorageNotice,
  startApp,
  importEntriesFile,
  tempFilePath,
  TODAY_IN_2026,
  waitUntilBootPhase,
  waitUntilBooksStored,
  waitUntilSettled,
  writeBookFile,
  writeBookFileOfPeriods,
  type PeriodInput,
} from "../helpers";
import {
  LEGACY_SEED_PATH,
  readLegacyDatabase,
  RELEASE_FIXTURE_DIR,
  schemaVersionOf,
  seedLegacyDatabase,
  seedLegacyDatabaseWithUnfinishedWrite,
  UNFINISHED_WRITE_MARK,
} from "../legacy-seed";

const DAY_MS = 24 * 60 * 60 * 1000;
const INDEXES_THE_LAST_RELEASE_MADE = [
  "DROP INDEX idx_entries_fp_date_created",
  "CREATE INDEX idx_entries_fp_date_created_id ON entries(fiscal_period_id, date, created_at, id)",
  "DROP INDEX idx_fixed_assets_fp_created",
  "CREATE INDEX idx_fixed_assets_fp_created_id ON fixed_assets(fiscal_period_id, created_at, id)",
];
const UNSAVED_STATUS = "バックアップしていない変更があります";
const SAME_MESSAGE = "今のデータと同じです";
const BACKUP_DOWNLOADED_MESSAGE =
  "バックアップをダウンロードしました。ファイルが保存されたか、ブラウザのダウンロードの一覧で確かめてください";
const OVERWRITE_TITLE = "ファイルでの上書き";
const KEPT_IN_BROWSER_MESSAGE = "データはこのブラウザの中だけにあります";
const CHANGED_OUTSIDE_MESSAGE =
  "ファイルを優先して、アプリの中の「2026年分」を上書きします。";
const UNSAVED_CHANGES_MESSAGE =
  "アプリの中の「2026年分」に、バックアップしていない変更があります。ファイルを優先して上書きすると失われます。";
const UNMOVED_NOTICE = "前の版から移せなかった会計期間が 1 件あります";
const LEGACY_DATABASE_FILE = "前の版のデータ.openkk";
const SET_ASIDE_FISCAL_PERIODS_KEY =
  "openkk.legacy-book.set-aside-fiscal-periods";
const UNREADABLE_NOTICE = "読み込めない会計期間が 1 件あります";

type FakeSavePicker = {
  opened: number;
  closesUnpicked: boolean;
  written: number[][];
};

type FakeSavePickerHost = {
  fakeSavePicker: FakeSavePicker;
  showSaveFilePicker: () => Promise<{
    createWritable(): Promise<{
      write(bytes: Uint8Array): Promise<void>;
      close(): Promise<void>;
      abort(): Promise<void>;
    }>;
  }>;
};

test.afterEach(removeTempFiles);

const year2026: PeriodInput = {
  name: "2026年分",
  startDate: "2026-01-01",
  endDate: "2026-12-31",
};

test("tells where the data is kept until the notice is closed", async ({
  page,
}) => {
  await page.goto("/");
  await waitUntilBootPhase(page, "ready");
  const notice = page
    .getByRole("status")
    .filter({ hasText: KEPT_IN_BROWSER_MESSAGE });
  await expect(notice).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.reload();
  await waitUntilBootPhase(page, "ready");
  await expect(notice).toBeVisible();

  await notice.getByRole("button", { name: "閉じる" }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await waitUntilBootPhase(page, "ready");
  await expect(page.getByRole("heading", { name: "期間の選択" })).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test("shows on each period of the list whether it is backed up, keeping the rows the same height", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2025-12-28T10:00:00+09:00") });
  await startApp(page);
  await createFiscalPeriod(page, "2025年分");
  await waitUntilBooksStored(page);
  await saveBook(page, "2025年分.openkk");
  await page.clock.setSystemTime(TODAY_IN_2026);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);
  await gotoInApp(page, "/fiscal-periods");

  const rowOf = (name: string) =>
    page.locator(".bk-fiscal-period-row").filter({ hasText: name });
  await expect(
    rowOf("2025年分").locator(".bk-fiscal-period-backup"),
  ).toHaveText("前回 2025/12/28");
  await expect(
    rowOf("2026年分").locator(".bk-fiscal-period-backup"),
  ).toHaveText("未バックアップ");
  const heights = await Promise.all(
    ["2025年分", "2026年分"].map(
      async (name) =>
        (await rowOf(name).locator("button").first().boundingBox())!.height,
    ),
  );
  expect(heights[0]).toBe(heights[1]);
});

test("saves the current period to a file named after it and shows the save state", async ({
  page,
}) => {
  await startApp(page);
  await expect(saveButton(page)).toBeDisabled();
  await expect(saveStatus(page)).toHaveText("");
  await createFiscalPeriod(page, "2026年分");
  await expect(saveStatus(page)).toHaveText(UNSAVED_STATUS);

  const savedPath = await saveBook(page, "2026年分.openkk");

  await expect(saveStatus(page)).toHaveText(/^前回 \d{1,2}\/\d{1,2}$/);
  expect(await readBookPeriods(savedPath)).toEqual([
    { name: "2026年分", phase: "pre_opening" },
  ]);
  await reloadInApp(page);
  await expect(saveStatus(page)).toHaveText(/^前回 \d{1,2}\/\d{1,2}$/);

  await startOpenedPeriod(page);
  await expect(saveStatus(page)).toHaveText(UNSAVED_STATUS);
  expect(await countStoredBooks(page)).toBe(1);
});

test("leaves the period unsaved when the save picker is closed and marks it saved once the file is written", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const picker: FakeSavePicker = {
      opened: 0,
      closesUnpicked: true,
      written: [],
    };
    const host = window as unknown as FakeSavePickerHost;
    host.fakeSavePicker = picker;
    host.showSaveFilePicker = async () => {
      picker.opened += 1;
      if (picker.closesUnpicked) throw new DOMException("closed", "AbortError");
      return {
        createWritable: async () => ({
          write: async (bytes) => {
            picker.written.push(Array.from(bytes));
          },
          close: async () => {},
          abort: async () => {},
        }),
      };
    };
  });
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);

  await saveButton(page).click();
  await page.waitForFunction(
    () => (window as unknown as FakeSavePickerHost).fakeSavePicker.opened === 1,
  );
  await expect(saveButton(page)).toBeEnabled();
  await expect(saveStatus(page)).toHaveText(UNSAVED_STATUS);

  await page.evaluate(() => {
    (window as unknown as FakeSavePickerHost).fakeSavePicker.closesUnpicked =
      false;
  });
  await saveButton(page).click();

  await expect(saveStatus(page)).toHaveText(/^前回 \d{1,2}\/\d{1,2}$/);
  const written = await page.evaluate(
    () => (window as unknown as FakeSavePickerHost).fakeSavePicker.written,
  );
  expect(written).toHaveLength(1);
  expect(Buffer.from(written[0]!.slice(0, 15)).toString("utf8")).toBe(
    "SQLite format 3",
  );
});

test("keeps each period in its own book and removes the book with its period", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "残す期間");
  const otherPath = await writeBookFileOfPeriods("other.openkk", [
    { name: "消す期間", startDate: "2090-01-01", endDate: "2090-12-31" },
  ]);
  await importBook(page, otherPath);
  await expectImported(page);
  await expectStep(page, "期間を開始");
  await waitUntilBooksStored(page);
  expect(await countStoredBooks(page)).toBe(2);

  await clickButton(page, "この期間を削除");
  await clickButton(page, "削除する");
  await expect(page).toHaveURL(/\/fiscal-periods\/?$/);
  await expect(page.getByText("残す期間")).toBeVisible();
  await expect(page.getByText("消す期間")).toHaveCount(0);
  await waitUntilBooksStored(page);

  expect(await countStoredBooks(page)).toBe(1);
  await reloadInApp(page);
  await expect(page.getByText("残す期間")).toBeVisible();
  await expect(page.getByText("消す期間")).toHaveCount(0);
});

test("removes a started period from the list, saying first whether it was backed up, and backs it up from the same menu", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  await gotoInApp(page, "/fiscal-periods");
  const startedRow = page
    .locator(".bk-fiscal-period-row")
    .filter({ hasText: "2026年分" });
  await expect(startedRow).toContainText("記帳中");
  await waitUntilBooksStored(page);

  await chooseFromRowMenu(startedRow, "リストから削除");
  const confirmation = page.getByRole("alertdialog", {
    name: "リストから削除",
  });
  await expect(confirmation).toContainText(
    "「2026年分」をこの端末から消すと、バックアップしていない変更は戻せません。",
  );
  await confirmation.getByRole("button", { name: "キャンセル" }).click();
  await expect(startedRow).toBeVisible();

  await downloadFrom(page, "2026年分.openkk", () =>
    chooseFromRowMenu(startedRow, "バックアップ"),
  );
  await expect(
    page.getByRole("status").filter({ hasText: BACKUP_DOWNLOADED_MESSAGE }),
  ).toBeVisible();
  await expect(startedRow).not.toContainText("未バックアップ");
  await chooseFromRowMenu(startedRow, "リストから削除");
  await expect(confirmation).toContainText(
    "「2026年分」をこの端末から消します。バックアップのファイルが保存されているかを確かめてから消してください (ファイルがあれば「開く」で戻せます)。",
  );
  await confirmation.getByRole("button", { name: "削除する" }).click();
  await expect(startedRow).toHaveCount(0);
  await expect(page.getByText("期間がありません")).toBeVisible();
  await waitUntilBooksStored(page);
  expect(await countStoredBooks(page)).toBe(0);
  await reloadInApp(page);
  await expect(page.getByText("期間がありません")).toBeVisible();
});

test("warns before the page is left while a change is not stored", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);
  const [bookName] = await storedBookNames(page);
  await holdStoredBook(page, bookName!);

  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expect(page.locator("html")).toHaveAttribute(
    "data-openkk-storage",
    "failed",
  );
  const warned = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const dialog = await warned;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
});

test("does nothing when the saved file is taken in again unchanged", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  const savedPath = await saveBook(page, "2026年分.openkk");

  await importBook(page, savedPath);

  await expect(
    page.getByRole("status").filter({ hasText: SAME_MESSAGE }),
  ).toBeVisible();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("restores a saved file after asking, with only cancel and overwrite to choose", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  const beforeStart = await saveBook(page, "2026年分.openkk");
  await startOpenedPeriod(page);
  const afterStart = await saveBook(page, "2026年分.openkk");
  await clickButton(page, "保存して次へ");
  await expectStep(page, "日々の仕訳");

  await importBook(page, beforeStart);
  const dialog = page.getByRole("alertdialog", { name: OVERWRITE_TITLE });
  await expect(dialog).toContainText(UNSAVED_CHANGES_MESSAGE);
  await expect(dialog.getByRole("button")).toHaveText([
    "キャンセル",
    "上書きする",
  ]);
  await dialog.getByRole("button", { name: "上書きする" }).click();

  await expectImported(page);
  await expectStep(page, "期間を開始");
  expect(await readBookPeriods(afterStart)).toEqual([
    { name: "2026年分", phase: "journalizing" },
  ]);
  expect(await countStoredBooks(page)).toBe(1);

  await importBook(page, afterStart);
  await expect(dialog).toContainText(CHANGED_OUTSIDE_MESSAGE);
  await dialog.getByRole("button", { name: "上書きする" }).click();
  await expectImported(page);
  await expectStep(page, "期首のBSを入力");
  await expect(saveStatus(page)).toHaveText(/^前回 /);
});

test("keeps the current data when the confirmation is cancelled", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  const beforeStart = await saveBook(page, "2026年分.openkk");
  await startOpenedPeriod(page);

  await importBook(page, beforeStart);
  const dialog = page.getByRole("alertdialog", { name: OVERWRITE_TITLE });
  await dialog.getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog).toHaveCount(0);

  await reloadInApp(page);
  await page.getByRole("button", { name: /^2026年分 / }).click();
  await expectStep(page, "期首のBSを入力");
});

test("takes in a book the CLI changed and tells where the changes were made", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  const savedPath = await saveBook(page, "2026年分.openkk");
  await renamePeriodLikeCli(savedPath, "CLIで直した2026年分");

  await importBook(page, savedPath);
  const dialog = page.getByRole("alertdialog", { name: OVERWRITE_TITLE });
  await expect(dialog).toContainText(CHANGED_OUTSIDE_MESSAGE);
  await dialog.getByRole("button", { name: "キャンセル" }).click();

  await page.getByRole("button", { name: /^2026年分 / }).click();
  await startOpenedPeriod(page);
  await importBook(page, savedPath);
  await expect(dialog).toContainText(UNSAVED_CHANGES_MESSAGE);
  await dialog.getByRole("button", { name: "上書きする" }).click();

  await expectImported(page);
  await expectStep(page, "期間を開始");
  await gotoInApp(page, "/fiscal-periods");
  await expect(
    page.getByRole("button", { name: /^CLIで直した2026年分 / }),
  ).toBeVisible();
  expect(await countStoredBooks(page)).toBe(1);
});

test("adds a period from a file without asking", async ({ page }) => {
  await page.clock.install({ time: TODAY_IN_2026 });
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  const otherPath = await writeBookFileOfPeriods("2027.openkk", [
    { name: "2027年分", startDate: "2027-01-01", endDate: "2027-12-31" },
  ]);

  await importBook(page, otherPath);

  await expectImported(page);
  await expectStep(page, "期間を開始");
  await expect(saveStatus(page)).toHaveText(/^前回 /);
  await gotoInApp(page, "/fiscal-periods");
  await expect(page.getByRole("button", { name: /^2026年分 / })).toBeVisible();
  await expect(page.getByRole("button", { name: /^2027年分 / })).toBeVisible();
  expect(await countStoredBooks(page)).toBe(2);
});

test("splits a file that holds several periods into one book each", async ({
  page,
}) => {
  await startApp(page);
  const bothPath = await writeBookFileOfPeriods("both.openkk", [
    year2026,
    { name: "2027年分", startDate: "2027-01-01", endDate: "2027-12-31" },
  ]);

  await importBook(page, bothPath);

  await expectImported(page);
  await gotoInApp(page, "/fiscal-periods");
  await expect(page.getByRole("button", { name: /^2026年分 / })).toBeVisible();
  await expect(page.getByRole("button", { name: /^2027年分 / })).toBeVisible();
  expect(await countStoredBooks(page)).toBe(2);
  await importBook(page, bothPath);
  await expect(
    page.getByRole("status").filter({ hasText: SAME_MESSAGE }),
  ).toBeVisible();
});

test("replaces a separately made book of the same dates after asking", async ({
  page,
}) => {
  await page.clock.install({ time: TODAY_IN_2026 });
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  const otherPath = await writeBookFileOfPeriods("other.openkk", [
    { ...year2026, name: "別に作った2026年分" },
  ]);

  await importBook(page, otherPath);
  const dialog = page.getByRole("alertdialog", { name: OVERWRITE_TITLE });
  await expect(dialog).toContainText(
    "アプリの中の「2026年分」とは別に作られた帳簿です。ファイルを優先して上書きすると、今の帳簿は失われます。",
  );
  await dialog.getByRole("button", { name: "上書きする" }).click();

  await expectImported(page);
  await gotoInApp(page, "/fiscal-periods");
  await expect(
    page.getByRole("button", { name: /^別に作った2026年分 / }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^2026年分 / })).toHaveCount(0);
  expect(await countStoredBooks(page)).toBe(1);
});

test("refuses a book whose dates overlap another period, and a file that is not a book", async ({
  page,
}) => {
  await page.clock.install({ time: TODAY_IN_2026 });
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  const overlappingPath = await writeBookFileOfPeriods("overlap.openkk", [
    { name: "2026年度", startDate: "2026-04-01", endDate: "2027-03-31" },
  ]);
  const textPath = tempFilePath("memo.openkk");
  fs.writeFileSync(textPath, "これは帳簿ではありません");

  await importBook(page, overlappingPath);
  await expect(
    page.getByText(
      "期間が重なる会計期間 (2026年分) があるため、「2026年度」を取り込めません",
    ),
  ).toBeVisible();
  await importBook(page, textPath);
  await expect(
    page.getByText("このファイルはオープン会計の帳簿ではありません。"),
  ).toBeVisible();

  expect(await countStoredBooks(page)).toBe(1);
  await expect(page.getByRole("button", { name: /^2026年分 / })).toBeVisible();
});

test("refuses a book over the same period that a newer version of the app wrote on this device, asks to update the app and leaves that book alone", async ({
  page,
}) => {
  await startApp(page);
  const bookPath = await writeBookFileOfPeriods("2026.openkk", [
    { name: "2026年分", startDate: "2026-01-01", endDate: "2026-12-31" },
  ]);
  const newerPath = tempFilePath("newer.openkk");
  fs.copyFileSync(bookPath, newerPath);
  markMadeByNewerVersion(newerPath);
  await putBookIntoBrowser(
    page,
    "from-newer-version.openkk",
    fs.readFileSync(newerPath),
  );
  await gotoInApp(page, "/fiscal-periods");
  await waitUntilBootPhase(page, "ready");
  await expect(
    page
      .locator(".bk-fiscal-period-row--unavailable")
      .filter({ hasText: "2026年分" }),
  ).toContainText("非互換");

  await importBook(page, bookPath);

  await expect(
    page.getByText("互換がありません。アプリを更新してください。"),
  ).toBeVisible();
  expect(await storedBookNames(page)).toEqual(["from-newer-version.openkk"]);
  expect(
    (await readStoredBook(page, "from-newer-version.openkk")).equals(
      fs.readFileSync(newerPath),
    ),
  ).toBe(true);
});

test("refuses a book on the dates of a period in a book this version cannot read, naming that period, and leaves that book alone", async ({
  page,
}) => {
  await startApp(page);
  const newerPath = await writeBookFileOfPeriods("newer.openkk", [
    { name: "2026年分", startDate: "2026-01-01", endDate: "2026-12-31" },
  ]);
  markMadeByNewerVersion(newerPath);
  await putBookIntoBrowser(
    page,
    "from-newer-version.openkk",
    fs.readFileSync(newerPath),
  );
  const overlappingPath = await writeBookFileOfPeriods("2026-fy.openkk", [
    { name: "2026年度", startDate: "2026-04-01", endDate: "2027-03-31" },
  ]);
  await gotoInApp(page, "/fiscal-periods");
  await waitUntilBootPhase(page, "ready");

  await importBook(page, overlappingPath);

  await expect(
    page.getByText(
      "期間が重なる会計期間 (2026年分) があるため、「2026年度」を取り込めません",
    ),
  ).toBeVisible();
  expect(await storedBookNames(page)).toEqual(["from-newer-version.openkk"]);
  expect(
    (await readStoredBook(page, "from-newer-version.openkk")).equals(
      fs.readFileSync(newerPath),
    ),
  ).toBe(true);
});

test("takes in a compressed file written by 26.3.1 and downloads a backup as a plain book", async ({
  page,
}) => {
  await startApp(page);
  await gotoInApp(page, "/fiscal-periods");
  await page.getByLabel("開くファイル").setInputFiles({
    name: "2024.zip",
    mimeType: "application/zip",
    buffer: fs.readFileSync(
      path.join(RELEASE_FIXTURE_DIR, "archive-2024-closed.zip"),
    ),
  });

  await expectStep(page, "次の期間へ");
  await expect(saveStatus(page)).toHaveText(UNSAVED_STATUS);
  const backupPath = await downloadFrom(page, "2024年分.openkk", () =>
    page.getByRole("button", { name: "バックアップをダウンロード" }).click(),
  );

  await expect(
    page.getByRole("status").filter({ hasText: BACKUP_DOWNLOADED_MESSAGE }),
  ).toBeVisible();
  await expect(saveStatus(page)).toHaveText(/^前回 /);
  expect(await readBookPeriods(backupPath)).toEqual([
    { name: "2024年分", phase: "post_closing" },
  ]);
  await importBook(page, backupPath);
  await expect(
    page.getByRole("status").filter({ hasText: SAME_MESSAGE }),
  ).toBeVisible();
  expect(await countStoredBooks(page)).toBe(1);
});

test("reminds to save a period that was changed and not saved for 30 days", async ({
  page,
}) => {
  const start = Date.now();
  await page.clock.setFixedTime(start);
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  const reminder = page
    .getByRole("status")
    .filter({ hasText: "まだバックアップしていません" });
  await waitUntilSettled(page);
  await waitUntilBooksStored(page);
  await expect(reminder).toHaveCount(0);

  await page.clock.setFixedTime(start + 31 * DAY_MS);
  await reloadInApp(page);
  await expect(reminder).toBeVisible();
  await downloadFrom(page, "2026年分.openkk", () =>
    reminder.getByRole("button", { name: "バックアップ" }).click(),
  );
  await expect(reminder).toHaveCount(0);

  await page.clock.setFixedTime(start + 80 * DAY_MS);
  await reloadInApp(page);
  await waitUntilBootPhase(page, "ready");
  await expectStep(page, "期間を開始");
  await expect(page.getByText("30 日以上バックアップしていません")).toHaveCount(
    0,
  );
  await startOpenedPeriod(page);
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "30 日以上バックアップしていません" }),
  ).toBeVisible();
});

test("moves the periods the previous version kept in this browser into one book each", async ({
  page,
}) => {
  const legacyPath = await createPreviousVersionDatabase([
    { name: "2025年分", startDate: "2025-01-01", endDate: "2025-12-31" },
    year2026,
  ]);
  const legacyBytes = fs.readFileSync(legacyPath);
  await seedLegacyDatabase(page, legacyBytes);
  const oldVersionTab = await holdLegacyDatabaseInAnotherTab(page);

  await page.goto("/");
  await waitUntilBootPhase(page, "waiting-for-another-tab");
  await expect(page.getByRole("status")).toContainText(
    "別のタブで開いています",
  );
  await oldVersionTab.close();
  await waitUntilBootPhase(page, "ready");

  await expect(
    page.getByRole("status").filter({ hasText: KEPT_IN_BROWSER_MESSAGE }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^2025年分 / })).toBeVisible();
  await expect(page.getByRole("button", { name: /^2026年分 / })).toBeVisible();
  await waitUntilBooksStored(page);
  expect(await countStoredBooks(page)).toBe(2);
  await expectLegacyDatabaseKept(page, legacyBytes);

  await page.getByRole("button", { name: /^2025年分 / }).click();
  await page.getByRole("link", { name: "仕訳" }).click();
  await expect(page.getByText("2025年分の売上")).toBeVisible();
  await expect(saveStatus(page)).toHaveText(UNSAVED_STATUS);
  const savedPath = await saveBook(page, "2025年分.openkk");
  expect(await readBookPeriods(savedPath)).toEqual([
    { name: "2025年分", phase: "journalizing" },
  ]);

  await gotoInApp(page, "/fiscal-periods");
  await expect(page.getByRole("button", { name: /^2025年分 / })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^2026年分 / })).toHaveCount(1);
  expect(await countStoredBooks(page)).toBe(2);
});

test("tells once that the previous version removed a period after the move, keeps the period here and stays quiet after the notice is closed", async ({
  page,
}) => {
  const legacyPath = await createPreviousVersionDatabase([
    { name: "2025年分", startDate: "2025-01-01", endDate: "2025-12-31" },
    year2026,
  ]);
  await seedLegacyDatabase(page, fs.readFileSync(legacyPath));
  await startApp(page);
  await waitUntilBooksStored(page);
  const withoutTheLaterYear = tempFilePath("openkk.sqlite3");
  fs.copyFileSync(legacyPath, withoutTheLaterYear);
  const database = new DatabaseSync(withoutTheLaterYear);
  try {
    database.exec("PRAGMA foreign_keys = ON");
    database
      .prepare(
        "DELETE FROM fiscal_periods WHERE json_extract(data, '$.name') = ?",
      )
      .run(year2026.name);
  } finally {
    database.close();
  }
  await seedLegacyDatabase(page, fs.readFileSync(withoutTheLaterYear));

  await startApp(page);
  const removedNotice = page.getByRole("status").filter({
    hasText: `前の版で「${year2026.name}」が消えています。こちらは消していません。`,
  });
  await expect(removedNotice).toBeVisible();
  await expect(
    page.getByRole("button", { name: new RegExp(`^${year2026.name} `) }),
  ).toBeVisible();
  await removedNotice.getByRole("button", { name: "閉じる" }).click();
  await expect(removedNotice).toHaveCount(0);

  await reloadInApp(page);
  await waitUntilBootPhase(page, "ready");
  await expect(
    page.getByRole("button", { name: new RegExp(`^${year2026.name} `) }),
  ).toBeVisible();
  await expect(removedNotice).toHaveCount(0);
});

test("removes a period whose data was deleted in 26.3.1 from the list of periods", async ({
  page,
}) => {
  const legacyBytes = fs.readFileSync(
    path.join(RELEASE_FIXTURE_DIR, "openkk.sqlite3"),
  );
  await seedLegacyDatabase(page, legacyBytes);
  await startApp(page);
  const purgedRow = page
    .locator(".bk-fiscal-period-row")
    .filter({ hasText: "2021年分" });
  await expect(purgedRow).toContainText("データ削除済み");
  await waitUntilBooksStored(page);
  expect(await countStoredBooks(page)).toBe(5);
  const purgedRowMenu = purgedRow.getByRole("button", { name: "その他の操作" });
  await purgedRowMenu.click();
  await expect(purgedRow.getByRole("menuitem")).toHaveText(["リストから削除"]);
  await purgedRowMenu.click();
  await expect(purgedRow.getByRole("menuitem")).toHaveCount(0);

  await purgedRow.click();
  await clickButton(page, "この期間を削除");
  const confirmation = page.getByRole("alertdialog", { name: "期間の削除" });
  await expect(confirmation).toContainText(
    "「2021年分」を期間の一覧から消します。",
  );
  await confirmation.getByRole("button", { name: "削除する" }).click();

  await expect(page.getByRole("heading", { name: "期間の選択" })).toBeVisible();
  await expect(purgedRow).toHaveCount(0);
  await waitUntilBooksStored(page);
  expect(await countStoredBooks(page)).toBe(4);
  await reloadInApp(page);
  await expect(page.getByRole("heading", { name: "期間の選択" })).toBeVisible();
  await expect(
    page.locator(".bk-fiscal-period-row").filter({ hasText: "2021年分" }),
  ).toHaveCount(0);
});

test("starts and tells nothing could be moved when the schema of the previous version's database is damaged, and leaves that database as it was", async ({
  page,
}) => {
  const SQLITE_HEADER_SIZE = 100;
  const PAGE_SIZE_OFFSET = 16;
  const legacyBytes = Buffer.from(
    fs.readFileSync(path.join(RELEASE_FIXTURE_DIR, "openkk.sqlite3")),
  );
  const pageSize = legacyBytes.readUInt16BE(PAGE_SIZE_OFFSET);
  expect(pageSize).toBeGreaterThanOrEqual(512);
  legacyBytes.fill(0xff, SQLITE_HEADER_SIZE, pageSize);
  await seedLegacyDatabase(page, legacyBytes);

  await startApp(page);

  await expect(
    page.getByRole("status").filter({ hasText: UNMOVED_NOTICE }),
  ).toBeVisible();
  await expect(
    page.locator(".bk-fiscal-period-row--unavailable").first(),
  ).toContainText("破損");
  await waitUntilBooksStored(page);
  expect(await countStoredBooks(page)).toBe(0);
  const kept = await readLegacyDatabase(page);
  expect(kept.names).toEqual(["/openkk.sqlite3"]);
  expect(Buffer.from(kept.bytes).equals(legacyBytes)).toBe(true);

  await startApp(page);
  await createFiscalPeriod(page, "壊れた DB のあとで作る期間");
  await reloadInApp(page);
  await waitUntilBootPhase(page, "ready");
  await expectStep(page, "期間を開始");
  await expect(
    page.getByRole("button", { name: /壊れた DB のあとで作る期間/ }).first(),
  ).toBeVisible();
  expect(await countStoredBooks(page)).toBe(1);
});

test("moves the opening balances the previous version kept under the names of rows as they are", async ({
  page,
}) => {
  const legacyPath = await createPreviousVersionDatabase([year2026]);
  const legacy = new DatabaseSync(legacyPath);
  try {
    const { id } = legacy.prepare("SELECT id FROM fiscal_periods").get() as {
      id: string;
    };
    const insertLine = legacy.prepare(
      "INSERT INTO opening_balance_lines(fiscal_period_id, id, account_id, amount, position) VALUES(?, ?, ?, ?, ?)",
    );
    const lines: Array<[accountId: string, amount: number]> = [
      ["a:その他の預金", 500_000],
      ["a:棚卸資産", 80_000],
      ["l:元入金", 580_000],
    ];
    lines.forEach(([accountId, amount], position) =>
      insertLine.run(id, accountId, accountId, amount, position),
    );
  } finally {
    legacy.close();
  }
  await seedLegacyDatabase(page, fs.readFileSync(legacyPath));

  await startApp(page);

  await page.getByRole("button", { name: /^2026年分 / }).click();
  await page
    .getByRole("button", { name: /^手順 2 / })
    .first()
    .click();
  await expectStep(page, "期首のBSを入力");
  const assets = page.getByRole("region", { name: "資産の部", exact: true });
  await expect(assets).toContainText("500,000");
  await expect(assets).toContainText("80,000");
  await waitUntilBooksStored(page);
  const backupPath = await saveBook(page, "2026年分.openkk");
  const { openBookFile: openBackup } =
    await import("@rubydogjp/openkk-file-adapter");
  const backupBook = await openBackup(backupPath, null);
  const [saved] = await backupBook.db.fiscalPeriods.getAll(BOOK_OWNER_USER_ID);
  backupBook.close();
  expect(
    saved!.opening.balanceLines.map((line) => [line.accountId, line.amount]),
  ).toEqual([
    ["a:その他の預金", 500_000],
    ["a:棚卸資産", 80_000],
    ["l:元入金", 580_000],
  ]);
});

test("rolls back a write the previous version left unfinished before it moves the periods", async ({
  page,
}) => {
  const poolFileNames = await seedLegacyDatabaseWithUnfinishedWrite(
    page,
    fs.readFileSync(path.join(RELEASE_FIXTURE_DIR, "openkk.sqlite3")),
  );
  expect(poolFileNames).toContain("/openkk.sqlite3-journal");

  await startApp(page);

  const movedPeriod = page.getByRole("button", { name: /^2025年分 / });
  await expect(movedPeriod).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "移せなかった" }),
  ).toHaveCount(0);
  await movedPeriod.click();
  const backupPath = await saveBook(page, "2025年分.openkk");
  const { openBookFile } = await import("@rubydogjp/openkk-file-adapter");
  const backup = await openBookFile(backupPath, null);
  const [moved] = await backup.db.fiscalPeriods.getAll(BOOK_OWNER_USER_ID);
  const entries = await backup.db.entries.getAll(moved!.id);
  backup.close();
  expect(entries.length).toBeGreaterThan(0);
  expect(
    entries.flatMap((entry) => [
      entry.description,
      ...entry.lines.map((line) => line.partnerName),
    ]),
  ).not.toContainEqual(expect.stringContaining(UNFINISHED_WRITE_MARK));
});

test.describe("without the service worker", () => {
  test.use({ serviceWorkers: "block" });

  test("offers the stored books, not the previous version's data, when the start fails after the move, and another browser takes a book of the zip in", async ({
    page,
    browser,
  }) => {
    const legacyBytes = fs.readFileSync(
      path.join(RELEASE_FIXTURE_DIR, "openkk.sqlite3"),
    );
    await seedLegacyDatabase(page, legacyBytes);
    await startApp(page);
    await waitUntilBooksStored(page);
    let failTheStart = false;
    await page.context().route(/sqlite3.*\.wasm$/, async (route) => {
      if (failTheStart && !route.request().url().includes(LEGACY_SEED_PATH)) {
        await route.abort("connectionreset");
        return;
      }
      await route.fallback();
    });

    failTheStart = true;
    await page.reload({ waitUntil: "commit" });
    await waitUntilBootPhase(page, "failed");
    failTheStart = false;

    await expect(page.locator("html")).toHaveAttribute(
      "data-openkk-boot-rescue",
      "offered",
    );
    const saveStoredBooks = page.getByRole("button", {
      name: "保存されている帳簿をファイルに保存",
    });
    await expect(saveStoredBooks).toBeVisible();
    await expect(
      page.getByRole("button", { name: "前の版のデータをファイルに保存" }),
    ).toHaveCount(0);
    const storedBookCount = await countStoredBooks(page);
    const zipPath = await downloadFrom(page, "帳簿.zip", () =>
      saveStoredBooks.click(),
    );
    await expect(
      page.getByRole("status").filter({ hasText: "保存しました" }),
    ).toBeVisible();

    const { readStoredZip } = await import("@rubydogjp/openkk-driver");
    const books = [...readStoredZip(fs.readFileSync(zipPath), null).entries()];
    expect(books).toHaveLength(storedBookCount);
    expect(books.map(([name]) => name).sort()).toEqual([
      "2021年分.openkk",
      "2023年分.openkk",
      "2024年分.openkk",
      "2025年分.openkk",
      "2027年分.openkk",
    ]);

    const book2025 = tempFilePath("2025年分.openkk");
    fs.writeFileSync(
      book2025,
      books.find(([name]) => name === "2025年分.openkk")![1],
    );
    const otherBrowser = await browser.newContext({
      baseURL: new URL(page.url()).origin,
    });
    try {
      const otherPage = await otherBrowser.newPage();
      await startApp(otherPage);
      await gotoInApp(otherPage, "/fiscal-periods");
      await otherPage.getByLabel("開くファイル").setInputFiles(book2025);
      await expectImported(otherPage);
      await gotoInApp(otherPage, "/fiscal-periods");
      await expect(
        otherPage.getByRole("button", { name: /^2025年分 / }),
      ).toBeVisible();
    } finally {
      await otherBrowser.close();
    }
  });
});

const SAVED_AS_STORED_LOG =
  "the previous version's database could not be read through SQLite";

function logsSavingTheStoredFileAsItIs(page: Page): string[] {
  const logs: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes(SAVED_AS_STORED_LOG)) logs.push(message.text());
  });
  return logs;
}

test("saves the previous version's stored file as it is when SQLite cannot be loaded at all", async ({
  page,
}) => {
  const legacyBytes = fs.readFileSync(
    path.join(RELEASE_FIXTURE_DIR, "openkk.sqlite3"),
  );
  await seedLegacyDatabase(page, legacyBytes);
  await page.context().route(/sqlite3.*\.wasm$/, async (route) => {
    if (route.request().url().includes(LEGACY_SEED_PATH)) {
      await route.fallback();
      return;
    }
    await route.abort("connectionreset");
  });
  const savedAsStored = logsSavingTheStoredFileAsItIs(page);

  await skipStorageNotice(page);
  await page.goto("/");
  await waitUntilBootPhase(page, "failed");
  const savedPath = await downloadFrom(page, LEGACY_DATABASE_FILE, () =>
    page
      .getByRole("button", { name: "前の版のデータをファイルに保存" })
      .click(),
  );

  expect(fs.readFileSync(savedPath).equals(legacyBytes)).toBe(true);
  await expect(page.getByText("保存しました", { exact: true })).toBeVisible();
  expect(savedAsStored).toHaveLength(1);
});

test("offers to save the previous version's data when the start fails before the move, and another browser takes that file in as the move would: merging the periods of the same dates, taking in a period of the first user id, and setting aside an entry outside its period", async ({
  page,
  browser,
}) => {
  const legacyPath = tempFilePath("openkk.sqlite3");
  fs.copyFileSync(path.join(RELEASE_FIXTURE_DIR, "openkk.sqlite3"), legacyPath);
  const legacy = new DatabaseSync(legacyPath);
  try {
    legacy.exec(
      "UPDATE entries SET date = '2024-12-31' WHERE description = '売掛金の入金'",
    );
    legacy.exec(
      "UPDATE fiscal_periods SET user_id = 'openkk-prod-user' WHERE json_extract(data, '$.name') = '2027年分'",
    );
  } finally {
    legacy.close();
  }
  const legacyBytes = fs.readFileSync(legacyPath);
  await seedLegacyDatabase(page, legacyBytes);
  let failTheStart = true;
  await page.context().route(/sqlite3.*\.wasm$/, async (route) => {
    if (failTheStart && !route.request().url().includes(LEGACY_SEED_PATH)) {
      await route.abort("connectionreset");
      return;
    }
    await route.fallback();
  });
  const savedAsStored = logsSavingTheStoredFileAsItIs(page);

  await skipStorageNotice(page);
  await page.goto("/");
  await waitUntilBootPhase(page, "failed");
  failTheStart = false;
  await expect(
    page.getByText(
      "データを準備できませんでした。画面を再読み込みしてください。",
    ),
  ).toBeVisible();
  const savedPath = await downloadFrom(page, LEGACY_DATABASE_FILE, () =>
    page
      .getByRole("button", { name: "前の版のデータをファイルに保存" })
      .click(),
  );
  expect(fs.readFileSync(savedPath).equals(legacyBytes)).toBe(true);
  await expect(page.getByText("保存しました", { exact: true })).toBeVisible();
  expect(savedAsStored).toEqual([]);

  const otherBrowser = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const otherPage = await otherBrowser.newPage();
    await startApp(otherPage);
    await gotoInApp(otherPage, "/fiscal-periods");
    await otherPage.getByLabel("開くファイル").setInputFiles(savedPath);
    await expectImported(otherPage);
    await waitUntilBooksStored(otherPage);
    await reloadInApp(otherPage);
    await waitUntilBootPhase(otherPage, "ready");
    await gotoInApp(otherPage, "/fiscal-periods");
    for (const name of ["2023年分", "2024年分", "2025年分", "2027年分"]) {
      await expect(
        otherPage.getByRole("button", { name: new RegExp(`^${name} `) }),
      ).toHaveCount(1);
    }
    await expect(
      otherPage
        .locator(".bk-fiscal-period-row")
        .filter({ hasText: "2021年分" }),
    ).toContainText("データ削除済み");
    await expect(
      otherPage.locator(".bk-fiscal-period-row--unavailable"),
    ).toHaveCount(0);
    expect(await countStoredBooks(otherPage)).toBe(5);
    const setAsideNotice = otherPage
      .getByRole("status")
      .filter({ hasText: "2025年分の仕訳 1 件を前の版から移せませんでした" });
    await expect(setAsideNotice).toBeVisible();
    const csvPath = await downloadFrom(otherPage, "2025年分_仕訳.csv", () =>
      setAsideNotice.getByRole("button", { name: "CSV を保存" }).click(),
    );
    expect(fs.readFileSync(csvPath, "utf8")).toContain("2024-12-31");
    await expect(
      otherPage.getByRole("status").filter({
        hasText: "前の版で「2023年分」が 2 つあったので、1 つにまとめました",
      }),
    ).toBeVisible();
  } finally {
    await otherBrowser.close();
  }
});

test("opens a database file of the previous version holding two different periods of the same dates, takes in the first, and lists the other as not moved without offering data this browser does not hold", async ({
  page,
}) => {
  const legacyPath = tempFilePath(LEGACY_DATABASE_FILE);
  fs.copyFileSync(path.join(RELEASE_FIXTURE_DIR, "openkk.sqlite3"), legacyPath);
  const legacy = new DatabaseSync(legacyPath);
  try {
    legacy.exec(
      "UPDATE entries SET description = description || ' (直した)' WHERE fiscal_period_id = (SELECT id FROM fiscal_periods WHERE json_extract(data, '$.name') = '2023年分' ORDER BY created_at DESC LIMIT 1)",
    );
  } finally {
    legacy.close();
  }
  await startApp(page);

  await importBook(page, legacyPath);
  await expectImported(page);
  await waitUntilBooksStored(page);
  await gotoInApp(page, "/fiscal-periods");

  for (const name of ["2023年分", "2024年分", "2025年分", "2027年分"]) {
    await expect(
      page.getByRole("button", { name: new RegExp(`^${name} `) }),
    ).toHaveCount(1);
  }
  expect(await countStoredBooks(page)).toBe(5);
  const unmovedRow = page.locator(".bk-fiscal-period-row--unavailable");
  await expect(unmovedRow).toHaveCount(1);
  await expect(unmovedRow).toContainText("2023年分");
  await expect(unmovedRow).toContainText("2023-01-01 〜 2023-12-31");
  const unmovedNotice = page
    .getByRole("status")
    .filter({ hasText: UNMOVED_NOTICE });
  await expect(unmovedNotice).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "1 つにまとめました" }),
  ).toHaveCount(0);

  await unmovedRow.getByRole("button", { name: "その他の操作" }).click();
  await expect(unmovedRow.getByRole("menuitem")).toHaveText(["リストから削除"]);
  await unmovedRow.getByRole("menuitem", { name: "リストから削除" }).click();
  const confirmation = page.getByRole("alertdialog", {
    name: "リストから削除",
  });
  await expect(confirmation).toContainText(
    "「2023年分」をリストから消します。",
  );
  await confirmation.getByRole("button", { name: "削除する" }).click();
  await expect(unmovedRow).toHaveCount(0);
  await expect(unmovedNotice).toHaveCount(0);
  expect(await countStoredBooks(page)).toBe(5);
});

test("shows the notice of the periods not moved again in the same start, when a file opened after the notice was closed lists one more and the page is not loaded again", async ({
  page,
}) => {
  const first = await createPreviousVersionDatabase([
    { name: "2021年分", startDate: "2021-01-01", endDate: "2021-12-31" },
    { name: "2022年分", startDate: "2022-01-01", endDate: "2022-12-31" },
  ]);
  makeUnreadableForThisVersion(first, "2022年分");
  const second = await createPreviousVersionDatabase([
    { name: "2023年分", startDate: "2023-01-01", endDate: "2023-12-31" },
    { name: "2024年分", startDate: "2024-01-01", endDate: "2024-12-31" },
  ]);
  makeUnreadableForThisVersion(second, "2024年分");
  const unmovedNotice = (count: number) =>
    page.getByRole("status").filter({
      hasText: `前の版から移せなかった会計期間が ${count} 件あります`,
    });
  const openPeriodList = async () => {
    await page.locator(".bk-fiscal-period-trigger").click();
    await page.getByRole("menuitem", { name: "期間の選択を開く" }).click();
  };
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);
  const [bookOf2026] = await storedBookNames(page);
  await importBook(page, first);
  await expectImported(page);
  await waitUntilBooksStored(page);
  await unmovedNotice(1).getByRole("button", { name: "閉じる" }).click();
  await expect(unmovedNotice(1)).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as { markOfThisStart: string }).markOfThisStart = "kept";
  });
  await holdStoredBook(page, bookOf2026!);
  await openPeriodList();
  await page.getByRole("button", { name: /^2026年分 / }).click();
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expect(
    page.getByRole("alert").filter({
      hasText: "「2026年分」をブラウザに保存できませんでした",
    }),
  ).toBeVisible();

  await openPeriodList();
  await page.getByLabel("開くファイル").setInputFiles(second);

  await expect(unmovedNotice(2)).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as unknown as { markOfThisStart: string }).markOfThisStart,
    ),
  ).toBe("kept");
});

test("moves a database written by 26.3.1 into one book per period, merges a period imported back from its archive, and leaves that database as it was", async ({
  page,
}) => {
  const legacyBytes = fs.readFileSync(
    path.join(RELEASE_FIXTURE_DIR, "openkk.sqlite3"),
  );
  await seedLegacyDatabase(page, legacyBytes);

  await startApp(page);

  await expect(
    page.locator(".bk-fiscal-period-row").filter({ hasText: "2021年分" }),
  ).toContainText("データ削除済み");
  for (const name of ["2024年分", "2025年分", "2027年分"]) {
    await expect(
      page.getByRole("button", { name: new RegExp(`^${name} `) }),
    ).toHaveCount(1);
  }
  await expect(page.getByRole("button", { name: /^2023年分 / })).toHaveCount(1);
  await waitUntilBooksStored(page);
  expect(await countStoredBooks(page)).toBe(5);
  expect(
    await page.evaluate(() =>
      localStorage.getItem("openkk.legacy-book.merged-fiscal-periods"),
    ),
  ).toBe(
    JSON.stringify([
      { name: "2023年分", startDate: "2023-01-01", endDate: "2023-12-31" },
    ]),
  );
  const mergedNotice = page.getByRole("status").filter({
    hasText: "前の版で「2023年分」が 2 つあったので、1 つにまとめました",
  });
  await expect(mergedNotice).toBeVisible();
  await mergedNotice.getByRole("button", { name: "閉じる" }).click();
  await expect(mergedNotice).toHaveCount(0);
  await reloadInApp(page);
  await expect(page.getByRole("heading", { name: "期間の選択" })).toBeVisible();
  await expect(mergedNotice).toHaveCount(0);

  await page.getByRole("button", { name: /^2024年分 / }).click();
  await page.getByRole("link", { name: "仕訳" }).click();
  await expect(page.getByText("2024年12月", { exact: true })).toBeVisible();
  for (const description of ["ノートパソコンの減価償却", "家事按分の振替"]) {
    await expect(
      page.getByText(description, { exact: true }).first(),
    ).toBeVisible();
  }
  await showEarlierJournalMonth(page, 2024, 12, 8);
  await expect(page.getByText(/^まとめて取り込んだ仕訳 /)).toHaveText([
    "まとめて取り込んだ仕訳 A",
    "まとめて取り込んだ仕訳 B",
    "まとめて取り込んだ仕訳 C",
  ]);
  await showEarlierJournalMonth(page, 2024, 8, 5);
  await expect(page.getByText(/^同じ日の仕訳 /)).toHaveText([
    "同じ日の仕訳 1",
    "同じ日の仕訳 2",
    "同じ日の仕訳 4",
    "同じ日の仕訳 5",
    "同じ日の仕訳 6",
  ]);
  await expect(page.getByText(/^長い摘要のための文章です。/)).toHaveCount(1);
  await showEarlierJournalMonth(page, 2024, 5, 1);
  await expect(
    page.getByText("再振替: 年末の外注費 (未払)", { exact: true }),
  ).toBeVisible();

  await expectLegacyDatabaseKept(page, legacyBytes);
});

test("moves again a period the previous version changed after the move, and asks first when the app changed it too", async ({
  page,
}) => {
  const fixture = fs.readFileSync(
    path.join(RELEASE_FIXTURE_DIR, "openkk.sqlite3"),
  );
  await seedLegacyDatabase(page, fixture);
  await startApp(page);
  await expect(page.getByRole("button", { name: /^2025年分 / })).toHaveCount(1);
  await waitUntilBooksStored(page);
  const changedNotice = page.getByRole("status").filter({
    hasText: "前の版で「2025年分」が変わっています",
  });
  await expect(changedNotice).toHaveCount(0);

  await seedLegacyDatabase(
    page,
    legacyFixtureWithSales(fixture, ["前の版で足した売上 1"]),
  );
  await startApp(page);
  await clickAndWaitForAppReopened(
    page,
    changedNotice.getByRole("button", { name: "移し直す" }),
  );
  await expect(changedNotice).toHaveCount(0);
  const sheet = await openSheetOf2025(page);
  await expect(sheet).toContainText("前の版で足した売上 1");

  await page.getByRole("button", { name: "月ごと", exact: true }).click();
  await page.getByRole("button", { name: "追加", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
  await drawer.getByLabel("摘要").fill("アプリで足した売上");
  await drawer.getByLabel("借方金額").first().fill("1000");
  await drawer.getByLabel("貸方金額").last().fill("1000");
  await clickButton(page, "作成");
  await expect(drawer).not.toBeVisible();
  await waitUntilBooksStored(page);

  await seedLegacyDatabase(
    page,
    legacyFixtureWithSales(fixture, [
      "前の版で足した売上 1",
      "前の版で足した売上 2",
    ]),
  );
  await startApp(page);
  const overwrite = page.getByRole("alertdialog", {
    name: "前の版での上書き",
  });
  await changedNotice.getByRole("button", { name: "移し直す" }).click();
  await expect(overwrite).toContainText(
    "アプリの中の「2025年分」に移したあとで入れた変更は、前の版で上書きすると失われます。",
  );
  await overwrite.getByRole("button", { name: "キャンセル" }).click();
  await expect(overwrite).toHaveCount(0);
  await expect(changedNotice).toBeVisible();
  const kept = await openSheetOf2025(page);
  await expect(kept).toContainText("アプリで足した売上");
  await expect(kept).not.toContainText("前の版で足した売上 2");

  await changedNotice.getByRole("button", { name: "移し直す" }).click();
  await clickAndWaitForAppReopened(
    page,
    overwrite.getByRole("button", { name: "上書きする" }),
  );
  await expect(changedNotice).toHaveCount(0);
  const replaced = await openSheetOf2025(page);
  await expect(replaced).toContainText("前の版で足した売上 2");
  await expect(replaced).not.toContainText("アプリで足した売上");
});

test("shows a period the previous version archived as an ordinary closed period that counts when dates overlap, so a new period starts after it", async ({
  page,
}) => {
  await page.clock.install({ time: TODAY_IN_2026 });
  const thisYear = TODAY_IN_2026.getFullYear();
  const legacyPath = await createPreviousVersionDatabase([
    {
      name: "圧縮保存した期間",
      startDate: `${thisYear}-01-01`,
      endDate: `${thisYear}-12-31`,
    },
  ]);
  markArchivedByPreviousVersion(legacyPath);
  await seedLegacyDatabase(page, fs.readFileSync(legacyPath));

  await startApp(page);

  await expect(
    page.getByRole("button", { name: /^圧縮保存した期間 / }),
  ).toContainText("本締め済み");
  await page.getByRole("button", { name: "新規" }).click();
  await expect(
    page.getByRole("button", {
      name: new RegExp(`^開始日 ${thisYear + 1}年1月1日`),
    }),
  ).toBeVisible();
  await pickDateMonthsAway(page, "終了日", -12, "12月31日");
  await pickDateMonthsAway(page, "開始日", -12, "1月1日");
  await expect(
    page.getByText("ほかの会計期間と日付が重なっています"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "作成する" })).toBeDisabled();
});

test("moves the periods it can read and shows the one it could not move", async ({
  page,
}) => {
  const legacyPath = await createPreviousVersionDatabase([
    { name: "2025年分", startDate: "2025-01-01", endDate: "2025-12-31" },
    year2026,
  ]);
  makeUnreadableForThisVersion(legacyPath, "2025年分");
  const legacyBytes = fs.readFileSync(legacyPath);
  await seedLegacyDatabase(page, legacyBytes);

  await startApp(page);

  const unmovedNotice = page
    .getByRole("status")
    .filter({ hasText: UNMOVED_NOTICE });
  const unmovedRow = page
    .locator(".bk-fiscal-period-row--unavailable")
    .filter({ hasText: "2025年分" });
  await expect(page.getByRole("button", { name: /^2026年分 / })).toBeVisible();
  await expect(page.getByRole("button", { name: /^2025年分 / })).toHaveCount(0);
  await expect(unmovedRow).toContainText("2025-01-01 〜 2025-12-31");
  await expect(unmovedRow).toContainText("破損");
  await expect(unmovedNotice).toBeVisible();
  await waitUntilBooksStored(page);
  expect(await countStoredBooks(page)).toBe(1);
  await expectLegacyDatabaseKept(page, legacyBytes);
  const savedLegacyPath = await downloadFrom(page, LEGACY_DATABASE_FILE, () =>
    chooseFromRowMenu(unmovedRow, "前の版のデータを保存"),
  );
  expect(fs.readFileSync(savedLegacyPath).equals(legacyBytes)).toBe(true);
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "前の版のデータをファイルに保存しました" }),
  ).toBeVisible();

  const oldVersionTab = await holdLegacyDatabaseInAnotherTab(page);
  const waitingNotice = page
    .getByRole("status")
    .filter({ hasText: "別のタブを閉じると、保存します" });
  const savedAfterWaiting = page.waitForEvent("download");
  await chooseFromRowMenu(unmovedRow, "前の版のデータを保存");
  await expect(waitingNotice).toBeVisible();
  await page.getByRole("button", { name: /^2026年分 / }).click();
  await expect(page).toHaveURL(/\/steps(\/|$)/);
  await expect(waitingNotice).toBeVisible();
  await oldVersionTab.close();
  await savedAfterWaiting;
  await expect(waitingNotice).toHaveCount(0);
  await gotoInApp(page, "/fiscal-periods");

  await unmovedNotice.getByRole("button", { name: "閉じる" }).click();
  await expect(unmovedNotice).toHaveCount(0);
  await reloadInApp(page);
  await waitUntilBootPhase(page, "ready");
  await expect(page.getByRole("button", { name: /^2026年分 / })).toBeVisible();
  await expect(unmovedRow).toBeVisible();
  await expect(unmovedNotice).toHaveCount(0);
  expect(await countStoredBooks(page)).toBe(1);

  await chooseFromRowMenu(unmovedRow, "リストから削除");
  const confirmation = page.getByRole("alertdialog", {
    name: "リストから削除",
  });
  await expect(confirmation).toContainText(
    "「2025年分」をリストから消します (前の版のデータを残すときは、先に「前の版のデータを保存」してください)。",
  );
  await confirmation.getByRole("button", { name: "削除する" }).click();
  await expect(unmovedRow).toHaveCount(0);
  await reloadInApp(page);
  await waitUntilBootPhase(page, "ready");
  await expect(page.getByRole("button", { name: /^2026年分 / })).toBeVisible();
  await expect(unmovedRow).toHaveCount(0);
  await expectLegacyDatabaseKept(page, legacyBytes);
});

test("moves a period of the previous version holding an entry the rules refuse, hands that entry over in a CSV, adds it once fixed there, and keeps handing it over from the row of the period after the notice is closed", async ({
  page,
}) => {
  const legacyPath = tempFilePath("openkk.sqlite3");
  fs.copyFileSync(path.join(RELEASE_FIXTURE_DIR, "openkk.sqlite3"), legacyPath);
  const legacy = new DatabaseSync(legacyPath);
  try {
    legacy.exec("PRAGMA ignore_check_constraints = ON");
    legacy.exec(
      "UPDATE entries SET description = '' WHERE description = '売掛金の入金'",
    );
    legacy.exec(
      "INSERT INTO entries(id, fiscal_period_id, date, local_id, description, business_rate, created_at, updated_at) SELECT 'entry-outside-2027', id, '2026-12-31', '', '期間の外の仕訳', 1, 1, 1 FROM fiscal_periods WHERE json_extract(data, '$.name') = '2027年分'",
    );
    legacy.exec(
      "INSERT INTO entry_lines(entry_id, id, side, book_account_id, amount, partner_name, tax_category_id, business_category_id, position) VALUES('entry-outside-2027', 'l-1', 'debit', 'acct_cash', 1000, '', 'tax_out_of_scope', '', 0), ('entry-outside-2027', 'l-2', 'credit', 'acct_sales', 1000, '', 'tax_out_of_scope', '', 1)",
    );
  } finally {
    legacy.close();
  }
  await seedLegacyDatabase(page, fs.readFileSync(legacyPath));
  await startApp(page);

  const notice = page
    .getByRole("status")
    .filter({ hasText: "2025年分の仕訳 1 件を前の版から移せませんでした" });
  await expect(notice).toBeVisible();
  await expect(page.getByRole("button", { name: /^2025年分 / })).toBeVisible();
  await expect(page.locator(".bk-fiscal-period-row--unavailable")).toHaveCount(
    0,
  );
  const csvPath = await downloadFrom(page, "2025年分_仕訳.csv", () =>
    notice.getByRole("button", { name: "CSV を保存" }).click(),
  );
  const [header, setAside, ...rest] = fs
    .readFileSync(csvPath, "utf8")
    .split("\n");
  const columns = setAside!.split(",");
  expect(columns[0]).toBe("2025-02-28");
  expect(columns[5]).toBe("");
  expect(columns[10]).toBe("前の版-1");
  expect(rest.join("\n")).toContain("記帳中の期間の売上");
  columns[5] = "売掛金の入金 (摘要を入れた)";

  await page.getByRole("button", { name: /^2025年分 / }).click();
  await expect(page).toHaveURL(/\/steps(\/|$)/);
  await page.getByRole("link", { name: "仕訳" }).click();
  await importEntriesFile(page, "csv", {
    name: "2025年分_仕訳.csv",
    mimeType: "text/csv",
    buffer: Buffer.from([header, columns.join(","), ...rest].join("\n")),
  });
  const confirmation = page.getByRole("alertdialog", {
    name: "CSV での上書き",
  });
  await expect(confirmation).toContainText(
    "追加 1 件・変更 0 件・削除 0 件 (そのまま 1 件)",
  );
  await confirmation.getByRole("button", { name: "上書きする" }).click();
  await expect(page.getByRole("table", { name: "仕訳のシート" })).toContainText(
    "売掛金の入金 (摘要を入れた)",
  );

  await notice.getByRole("button", { name: "閉じる" }).click();
  await expect(notice).toHaveCount(0);
  const next = page
    .getByRole("status")
    .filter({ hasText: "2027年分の仕訳 1 件を前の版から移せませんでした" });
  await expect(next).toBeVisible();
  await next.getByRole("button", { name: "閉じる" }).click();
  await expect(next).toHaveCount(0);
  await reloadInApp(page);
  await waitUntilBootPhase(page, "ready");
  await gotoInApp(page, "/fiscal-periods");
  await expect(page.getByRole("button", { name: /^2025年分 / })).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(next).toHaveCount(0);

  const row2027 = page
    .locator(".bk-fiscal-period-row")
    .filter({ hasText: "2027年分" });
  const keptCsvPath = await downloadFrom(page, "2027年分_仕訳.csv", () =>
    chooseFromRowMenu(row2027, "外した仕訳の CSV を保存"),
  );
  expect(fs.readFileSync(keptCsvPath, "utf8")).toContain("期間の外の仕訳");
  const rowWithoutSetAside = page
    .locator(".bk-fiscal-period-row")
    .filter({ hasText: "2024年分" });
  await rowWithoutSetAside
    .getByRole("button", { name: "その他の操作" })
    .click();
  await expect(rowWithoutSetAside.getByRole("menuitem")).toHaveText([
    "バックアップ",
    "リストから削除",
  ]);
  await page.keyboard.press("Escape");

  await chooseFromRowMenu(row2027, "リストから削除");
  await page
    .getByRole("alertdialog", { name: "リストから削除" })
    .getByRole("button", { name: "削除する" })
    .click();
  await expect(row2027).toHaveCount(0);
  expect(
    await page.evaluate(
      (key) =>
        (
          JSON.parse(localStorage.getItem(key) ?? "[]") as { name: string }[]
        ).map((period) => period.name),
      SET_ASIDE_FISCAL_PERIODS_KEY,
    ),
  ).toEqual(["2025年分"]);
});

test("does not close a period while a sale the previous version recorded on land would go unbooked, and closes once that land is removed", async ({
  page,
}) => {
  const legacyPath = tempFilePath("openkk.sqlite3");
  fs.copyFileSync(path.join(RELEASE_FIXTURE_DIR, "openkk.sqlite3"), legacyPath);
  const legacy = new DatabaseSync(legacyPath);
  try {
    const period2025 = legacy
      .prepare(
        "SELECT id FROM fiscal_periods WHERE json_extract(data, '$.name') = '2025年分' AND json_extract(data, '$.phase') = 'journalizing'",
      )
      .get()?.id as string;
    legacy
      .prepare(
        "INSERT INTO fixed_assets(id, fiscal_period_id, data, created_at, updated_at) VALUES('fa_land', ?, ?, 1, 1)",
      )
      .run(
        period2025,
        JSON.stringify({
          id: "fa_land",
          fiscalPeriodId: period2025,
          name: "店舗の土地",
          acquisitionDate: "2020-04-01",
          acquisitionCost: 5000000,
          usefulLife: 1,
          depreciationMethod: "straight_line",
          businessRate: 1,
          status: "sold",
          disposalDate: "2025-09-30",
          disposalPrice: 6000000,
          bookAccountId: "acct_land",
        }),
      );
  } finally {
    legacy.close();
  }
  await seedLegacyDatabase(page, fs.readFileSync(legacyPath));
  await startApp(page);
  await page.getByRole("button", { name: /^2025年分 / }).click();
  await expect(page).toHaveURL(/\/steps(\/|$)/);
  const blocked = page.getByText(
    "「店舗の土地」の売却は本締めで仕訳になりません。仕訳で入れてから資産を消してください。",
  );
  const preClose = async () => {
    await gotoInApp(page, "/steps");
    await clickButton(page, "仮締めを実行");
    await clickButton(page, "実行する");
    await clickButton(page, "次の手順へ");
    await expectStep(page, "本締め");
  };

  await preClose();
  await expect(blocked).toBeVisible();
  await expect(
    page.getByRole("button", { name: "本締めを実行" }),
  ).toBeDisabled();

  await clickButton(page, "取り消す");
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "取り消す" })
    .click();
  await expectStep(page, "日々の仕訳");
  await openFixedAssets(page);
  await page.getByText("店舗の土地").click();
  const window = page.getByRole("dialog", { name: "固定資産の内容" });
  await window.getByRole("button", { name: "削除" }).click();
  await page
    .getByRole("alertdialog", { name: "固定資産の削除" })
    .getByRole("button", { name: "削除する" })
    .click();
  await expect(page.getByText("店舗の土地")).toHaveCount(0);

  await preClose();
  await expect(blocked).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "本締めを実行" }),
  ).toBeEnabled();
});

test("shows a book it cannot read as a row and tells so until the notice is closed", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);
  const newerPath = await writeBookFileOfPeriods("newer.openkk", [
    { name: "2030年分", startDate: "2030-01-01", endDate: "2030-12-31" },
  ]);
  markMadeByNewerVersion(newerPath);
  await putBookIntoBrowser(
    page,
    "from-newer-version.openkk",
    fs.readFileSync(newerPath),
  );

  await gotoInApp(page, "/fiscal-periods");
  await waitUntilBootPhase(page, "ready");

  const unreadableNotice = page
    .getByRole("status")
    .filter({ hasText: UNREADABLE_NOTICE });
  const unreadableRow = page
    .locator(".bk-fiscal-period-row--unavailable")
    .filter({ hasText: "2030年分" });
  await expect(page.getByRole("button", { name: /^2026年分 / })).toBeVisible();
  await expect(unreadableRow).toContainText("2030-01-01 〜 2030-12-31");
  await expect(unreadableRow).toContainText("非互換");
  await expect(unreadableNotice).toBeVisible();
  expect(await countStoredBooks(page)).toBe(2);

  await unreadableNotice.getByRole("button", { name: "閉じる" }).focus();
  await page.keyboard.press("Enter");
  await expect(unreadableNotice).toHaveCount(0);
  await expect(page.locator(".bk-shell-content")).toBeFocused();
  await page.getByRole("button", { name: /^2026年分 / }).click();
  await expectStep(page, "期間を開始");
  await expect(unreadableNotice).toHaveCount(0);

  await gotoInApp(page, "/fiscal-periods");
  await waitUntilBootPhase(page, "ready");
  await expect(unreadableRow).toBeVisible();
  await expect(unreadableNotice).toBeVisible();
  await unreadableNotice.getByRole("button", { name: "閉じる" }).click();
  await expect(unreadableNotice).toHaveCount(0);
  await expect(page.locator(".bk-shell-content")).not.toBeFocused();

  await gotoInApp(page, "/fiscal-periods");
  await waitUntilBootPhase(page, "ready");
  await expect(unreadableNotice).toBeVisible();

  const savedPath = await downloadFrom(page, "2030年分.openkk", () =>
    chooseFromRowMenu(unreadableRow, "ファイルに保存"),
  );
  expect(fs.readFileSync(savedPath).equals(fs.readFileSync(newerPath))).toBe(
    true,
  );
  await chooseFromRowMenu(unreadableRow, "リストから削除");
  const confirmation = page.getByRole("alertdialog", {
    name: "リストから削除",
  });
  await expect(confirmation).toContainText(
    "「2030年分」の帳簿を消すと戻せません (新しい版のアプリなら読めるので",
  );
  await confirmation.getByRole("button", { name: "削除する" }).click();
  await expect(unreadableRow).toHaveCount(0);
  await expect(unreadableNotice).toHaveCount(0);
  expect(await countStoredBooks(page)).toBe(1);
  await reloadInApp(page);
  await waitUntilBootPhase(page, "ready");
  await expect(page.getByRole("button", { name: /^2026年分 / })).toBeVisible();
  await expect(unreadableRow).toHaveCount(0);
  await expect(unreadableNotice).toHaveCount(0);
});

test("shows the unused copy of a period as 古いコピー without counting it as unreadable, and saves it under that name", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);
  const [stored] = await storedBookNames(page);
  await putBookIntoBrowser(
    page,
    "0-copy.openkk",
    await readStoredBook(page, stored!),
  );

  await gotoInApp(page, "/fiscal-periods");
  await waitUntilBootPhase(page, "ready");

  const copyRow = page
    .locator(".bk-fiscal-period-row--unavailable")
    .filter({ hasText: "2026年分" });
  await expect(copyRow).toContainText("古いコピー");
  await expect(page.getByRole("button", { name: /^2026年分 / })).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "読み込めない会計期間" }),
  ).toHaveCount(0);
  await downloadFrom(page, "2026年分-古いコピー.openkk", () =>
    chooseFromRowMenu(copyRow, "ファイルに保存"),
  );
});

test("names the period whose book could not be stored in the browser", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);
  const [bookName] = await storedBookNames(page);

  await holdStoredBook(page, bookName!);
  await advanceToJournalizing(page);

  await expect(
    page.getByRole("alert").filter({
      hasText:
        "「2026年分」をブラウザに保存できませんでした。閉じる前にバックアップしてください。",
    }),
  ).toBeVisible();
});

test("keeps a notice usable beside an open window on a wide screen and under a confirmation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await advanceToJournalizing(page);
  await waitUntilBooksStored(page);
  const newerPath = await writeBookFileOfPeriods("newer.openkk", [
    { name: "2030年分", startDate: "2030-01-01", endDate: "2030-12-31" },
  ]);
  markMadeByNewerVersion(newerPath);
  await putBookIntoBrowser(
    page,
    "from-newer-version.openkk",
    fs.readFileSync(newerPath),
  );
  await gotoInApp(page, "/assist/fixed-assets");
  await waitUntilBootPhase(page, "ready");
  const notice = page
    .getByRole("status")
    .filter({ hasText: UNREADABLE_NOTICE });
  await expect(notice).toBeVisible();
  const close = notice.getByRole("button", { name: "閉じる" });
  const isOnTop = (target: Locator) =>
    target.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height / 2,
      );
      return hit != null && (hit === element || element.contains(hit));
    });

  await page.getByRole("button", { name: "追加" }).click();
  const drawer = page.getByRole("dialog", { name: "固定資産の追加" });
  await expect(drawer).toBeVisible();
  expect(await isOnTop(close)).toBe(true);
  const noticeBox = await notice.boundingBox();
  const drawerBox = await drawer.boundingBox();
  expect(noticeBox!.x + noticeBox!.width).toBeLessThanOrEqual(drawerBox!.x);

  await drawer.getByLabel("名称").fill("書きかけ");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("alertdialog", { name: "入力の破棄" }),
  ).toBeVisible();
  expect(await isOnTop(close)).toBe(false);
});

test("keeps the same room under the list so the last row can be scrolled above a notice on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await startApp(page);
  for (const year of [2020, 2021, 2022, 2023, 2024, 2025, 2026]) {
    const bookPath = await writeBookFileOfPeriods(`${year}.openkk`, [
      {
        name: `${year}年分`,
        startDate: `${year}-01-01`,
        endDate: `${year}-12-31`,
      },
    ]);
    await putBookIntoBrowser(page, `${year}.openkk`, fs.readFileSync(bookPath));
  }
  const newerPath = await writeBookFileOfPeriods("newer.openkk", [
    { name: "2030年分", startDate: "2030-01-01", endDate: "2030-12-31" },
  ]);
  markMadeByNewerVersion(newerPath);
  await putBookIntoBrowser(page, "newer.openkk", fs.readFileSync(newerPath));
  await gotoInApp(page, "/fiscal-periods");
  await waitUntilBootPhase(page, "ready");

  const notice = page
    .getByRole("status")
    .filter({ hasText: UNREADABLE_NOTICE });
  await expect(notice).toBeVisible();
  const list = page.locator(".bk-fiscal-periods-scroll");
  const lastMenuButton = page
    .locator(".bk-fiscal-period-row--unavailable")
    .getByRole("button", { name: "その他の操作" });
  const scrollToEnd = () =>
    list.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return element.scrollHeight;
    });
  const coveredByNotice = () =>
    lastMenuButton.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.x + box.width / 2,
        box.y + box.height / 2,
      );
      return hit?.closest(".bk-notice-layer") != null;
    });

  const roomWithNotice = await scrollToEnd();
  expect(await coveredByNotice()).toBe(false);
  await lastMenuButton.click();
  await expect(
    page.getByRole("menuitem", { name: "リストから削除" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await notice.getByRole("button", { name: "閉じる" }).click();
  await expect(notice).toHaveCount(0);
  expect(await scrollToEnd()).toBe(roomWithNotice);
});

test("restores a book it cannot read from a backup of the same period, in place of the broken one", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  const backup = await saveBook(page, "2026年分.openkk");
  const broken = tempFilePath("broken.openkk");
  fs.copyFileSync(backup, broken);
  makeUnreadableForThisVersion(broken, "2026年分");
  await overwriteStoredBooks(page, fs.readFileSync(broken));

  await gotoInApp(page, "/fiscal-periods");
  await waitUntilBootPhase(page, "ready");
  const unreadableRow = page
    .locator(".bk-fiscal-period-row--unavailable")
    .filter({ hasText: "2026年分" });
  await expect(unreadableRow).toContainText("破損");

  await importBook(page, backup);
  const dialog = page.getByRole("alertdialog", { name: OVERWRITE_TITLE });
  await expect(dialog).toContainText(
    "アプリの中の「2026年分」は読めない帳簿です。ファイルを優先して上書きすると、その帳簿は戻せません (残すときは先に、期間の選択の行の「ファイルに保存」をしてください)。",
  );
  await dialog.getByRole("button", { name: "上書きする" }).click();

  await expectImported(page);
  await expectStep(page, "期間を開始");
  expect(await countStoredBooks(page)).toBe(1);
  await gotoInApp(page, "/fiscal-periods");
  await waitUntilBootPhase(page, "ready");
  await expect(page.getByRole("button", { name: /^2026年分 / })).toBeVisible();
  await expect(unreadableRow).toHaveCount(0);
  await expect(
    page.getByRole("status").filter({ hasText: UNREADABLE_NOTICE }),
  ).toHaveCount(0);
});

function saveButton(page: Page) {
  return page
    .getByRole("complementary")
    .getByRole("button", { name: "バックアップ", exact: true });
}

function saveStatus(page: Page) {
  return page.getByRole("complementary").getByRole("status");
}

async function chooseFromRowMenu(row: Locator, item: string) {
  await row.getByRole("button", { name: "その他の操作" }).click();
  await row.getByRole("menuitem", { name: item }).click();
}

async function downloadFrom(
  page: Page,
  fileName: string,
  start: () => Promise<void>,
) {
  const downloadPromise = page.waitForEvent("download");
  await start();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(fileName);
  const filePath = tempFilePath(fileName);
  await download.saveAs(filePath);
  return filePath;
}

async function saveBook(page: Page, fileName: string) {
  await waitUntilBooksStored(page);
  return downloadFrom(page, fileName, () => saveButton(page).click());
}

async function expectImported(page: Page) {
  await expect(page).toHaveURL(/\/steps(\/|$)/, { timeout: 15_000 });
  await waitUntilBootPhase(page, "ready");
}

async function importBook(page: Page, filePath: string) {
  await gotoInApp(page, "/fiscal-periods");
  await expect(page.getByRole("heading", { name: "期間の選択" })).toBeVisible();
  await page.getByLabel("開くファイル").setInputFiles(filePath);
}

async function startOpenedPeriod(page: Page) {
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  await waitUntilBooksStored(page);
}

async function countStoredBooks(page: Page) {
  return (await storedBookNames(page)).length;
}

async function storedBookNames(page: Page) {
  return page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const books = await root.getDirectoryHandle("openkk-books", {
      create: true,
    });
    const names: string[] = [];
    for await (const name of (
      books as unknown as { keys(): AsyncIterable<string> }
    ).keys()) {
      names.push(name);
    }
    if (names.some((name) => !name.endsWith(".openkk"))) {
      throw new Error(`unfinished book files: ${names.join(", ")}`);
    }
    return names.sort();
  });
}

async function expectLegacyDatabaseKept(page: Page, seeded: Buffer) {
  const kept = await readLegacyDatabase(page);
  expect(kept.names).toEqual(["/openkk.sqlite3"]);
  expect(Buffer.from(kept.bytes).equals(seeded)).toBe(true);
  expect(schemaVersionOf(kept.bytes)).toBe("5");
}

function legacyFixtureWithSales(
  fixture: Buffer,
  descriptions: readonly string[],
): Buffer {
  const filePath = tempFilePath("openkk.sqlite3");
  fs.writeFileSync(filePath, fixture);
  const database = new DatabaseSync(filePath);
  try {
    const { id: fiscalPeriodId } = database
      .prepare(
        "SELECT id FROM fiscal_periods WHERE json_extract(data, '$.name') = ?",
      )
      .get("2025年分") as { id: string };
    descriptions.forEach((description, index) => {
      const entryId = `entry_changed_in_previous_version_${index}`;
      const at = Date.parse("2025-07-01T00:00:00.000Z") + index;
      database
        .prepare(
          "INSERT INTO entries (id, fiscal_period_id, date, local_id, description, business_rate, created_at, updated_at) VALUES (?, ?, '2025-07-01', NULL, ?, 1, ?, ?)",
        )
        .run(entryId, fiscalPeriodId, description, at, at);
      for (const [position, side, account] of [
        [0, "debit", "acct_cash"],
        [1, "credit", "acct_sales"],
      ] as const) {
        database
          .prepare(
            "INSERT INTO entry_lines (entry_id, id, side, book_account_id, amount, partner_name, tax_category_id, business_category_id, position) VALUES (?, ?, ?, ?, 3000, '', 'tax_10', 'biz_5', ?)",
          )
          .run(entryId, `${entryId}_${side}`, side, account, position);
      }
    });
  } finally {
    database.close();
  }
  return fs.readFileSync(filePath);
}

async function clickAndWaitForAppReopened(page: Page, trigger: Locator) {
  const reopened = page.waitForEvent("load");
  await trigger.click();
  await reopened;
  await waitUntilBootPhase(page, "ready");
  await expect(page.getByRole("complementary")).toBeVisible();
}

async function openSheetOf2025(page: Page) {
  await gotoInApp(page, "/fiscal-periods");
  await page.getByRole("button", { name: /^2025年分 / }).click();
  await page.getByRole("link", { name: "仕訳", exact: true }).click();
  await page.getByRole("button", { name: "シート", exact: true }).click();
  const sheet = page.getByRole("table", { name: "仕訳のシート" });
  await expect(sheet).toBeVisible();
  return sheet;
}

async function showEarlierJournalMonth(
  page: Page,
  year: number,
  fromMonth: number,
  toMonth: number,
) {
  for (let month = fromMonth - 1; month >= toMonth; month -= 1) {
    await page.getByRole("button", { name: "前の月" }).click();
    await expect(
      page.getByText(`${year}年${month}月`, { exact: true }),
    ).toBeVisible();
  }
}

async function holdLegacyDatabaseInAnotherTab(page: Page) {
  const otherTab = await page.context().newPage();
  await otherTab.goto(LEGACY_SEED_PATH);
  await otherTab.evaluate(() => {
    void navigator.locks.request(
      "openkk-db:openkk.sqlite3",
      () => new Promise<void>(() => {}),
    );
  });
  return otherTab;
}

async function createPreviousVersionDatabase(periods: PeriodInput[]) {
  const filePath = await writeBookFile("openkk.sqlite3", async (db) => {
    for (const period of periods) {
      const created = await db.fiscalPeriods.create(BOOK_OWNER_USER_ID, period);
      await db.fiscalPeriods.start(created.id);
      await db.fiscalPeriods.patch(created.id, {
        openingBalancesCompleted: true,
      });
      await db.entries.create(BOOK_OWNER_USER_ID, created.id, {
        date: period.endDate,
        description: `${period.name}の売上`,
        localId: null,
        businessRate: 1,
        lines: [
          { side: "debit" as const, bookAccountId: "acct_cash" },
          { side: "credit" as const, bookAccountId: "acct_sales" },
        ].map((line) => ({
          ...line,
          amount: 1000,
          partnerName: "",
          taxCategoryId: "",
          businessCategoryId: "",
        })),
      });
    }
  });
  const database = new DatabaseSync(filePath);
  try {
    database.exec(
      "UPDATE openkk_meta SET value = '5' WHERE key = 'schema_version'",
    );
    database.exec("DELETE FROM openkk_meta WHERE key = 'last_changed_at'");
    database.exec(
      "UPDATE fiscal_periods SET data = json_remove(data, '$.masterSetId')",
    );
    database.exec(
      "UPDATE fixed_assets SET data = json_remove(data, '$.depreciationRate', '$.openingBookValue', '$.disposalProceedsTo')",
    );
    for (const statement of INDEXES_THE_LAST_RELEASE_MADE) {
      database.exec(statement);
    }
  } finally {
    database.close();
  }
  return filePath;
}

function markMadeByNewerVersion(filePath: string) {
  const database = new DatabaseSync(filePath);
  try {
    database.exec(
      "UPDATE openkk_meta SET value = '999' WHERE key = 'schema_version'",
    );
  } finally {
    database.close();
  }
}

async function holdStoredBook(page: Page, bookName: string) {
  await page.evaluate(async (name) => {
    const source = `
      self.onmessage = async (event) => {
        const root = await navigator.storage.getDirectory();
        const books = await root.getDirectoryHandle("openkk-books");
        const file = await books.getFileHandle(event.data);
        self.held = await file.createSyncAccessHandle();
        self.postMessage("held");
      };
    `;
    const worker = new Worker(
      URL.createObjectURL(new Blob([source], { type: "text/javascript" })),
    );
    (window as unknown as { bookHolder: Worker }).bookHolder = worker;
    await new Promise<void>((resolve) => {
      worker.onmessage = () => resolve();
      worker.postMessage(name);
    });
  }, bookName);
}

async function readStoredBook(page: Page, name: string): Promise<Buffer> {
  const bytes = await page.evaluate(async (bookName) => {
    const root = await navigator.storage.getDirectory();
    const books = await root.getDirectoryHandle("openkk-books");
    const file = await (await books.getFileHandle(bookName)).getFile();
    return [...new Uint8Array(await file.arrayBuffer())];
  }, name);
  return Buffer.from(bytes);
}

async function putBookIntoBrowser(page: Page, name: string, bytes: Buffer) {
  await page.evaluate(
    async ({ bookName, data }) => {
      const root = await navigator.storage.getDirectory();
      const books = await root.getDirectoryHandle("openkk-books", {
        create: true,
      });
      const file = await books.getFileHandle(bookName, { create: true });
      const writable = await (
        file as unknown as {
          createWritable(): Promise<{
            write(content: Uint8Array): Promise<void>;
            close(): Promise<void>;
          }>;
        }
      ).createWritable();
      await writable.write(new Uint8Array(data));
      await writable.close();
    },
    { bookName: name, data: [...bytes] },
  );
}

async function overwriteStoredBooks(page: Page, bytes: Buffer) {
  await page.evaluate(
    async ({ data }) => {
      const root = await navigator.storage.getDirectory();
      const books = await root.getDirectoryHandle("openkk-books", {
        create: true,
      });
      const names: string[] = [];
      for await (const name of (
        books as unknown as { keys(): AsyncIterable<string> }
      ).keys()) {
        names.push(name);
      }
      for (const name of names) {
        const file = await books.getFileHandle(name, { create: false });
        const writable = await (
          file as unknown as {
            createWritable(): Promise<{
              write(content: Uint8Array): Promise<void>;
              close(): Promise<void>;
            }>;
          }
        ).createWritable();
        await writable.write(new Uint8Array(data));
        await writable.close();
      }
    },
    { data: [...bytes] },
  );
}

function makeUnreadableForThisVersion(filePath: string, periodName: string) {
  const database = new DatabaseSync(filePath);
  try {
    database.exec("PRAGMA ignore_check_constraints = ON");
    database
      .prepare(
        "UPDATE fiscal_periods SET data = json_set(data, '$.phase', 'unknown_phase') WHERE json_extract(data, '$.name') = ?",
      )
      .run(periodName);
  } finally {
    database.close();
  }
}

function markArchivedByPreviousVersion(filePath: string) {
  const database = new DatabaseSync(filePath);
  try {
    database.exec(
      `UPDATE fiscal_periods SET data = json_set(
        data,
        '$.phase', 'post_closing',
        '$.documentsReceivedCompleted', json('true'),
        '$.archiveStatus', 'archived',
        '$.archivedAt', '2027-03-01T00:00:00.000Z'
      )`,
    );
  } finally {
    database.close();
  }
}

async function renamePeriodLikeCli(filePath: string, name: string) {
  const { openBookFile } = await import("@rubydogjp/openkk-file-adapter");
  const adapter = await openBookFile(filePath, null);
  try {
    const [period] = await adapter.db.fiscalPeriods.getAll(BOOK_OWNER_USER_ID);
    if (period == null) throw new Error("the book holds no fiscal period");
    await adapter.db.fiscalPeriods.patch(period.id, { name });
  } finally {
    adapter.close();
  }
}

async function readBookPeriods(
  filePath: string,
): Promise<Array<{ name: string; phase: string }>> {
  const { openBookFile } = await import("@rubydogjp/openkk-file-adapter");
  const adapter = await openBookFile(filePath, null);
  try {
    return (await adapter.db.fiscalPeriods.getAll(BOOK_OWNER_USER_ID)).map(
      ({ name, phase }) => ({ name, phase }),
    );
  } finally {
    adapter.close();
  }
}
