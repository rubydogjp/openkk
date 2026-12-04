import { expect, test } from "@playwright/test";
import {
  advanceToJournalizing,
  clickButton,
  createFiscalPeriod,
  expectStep,
  gotoInApp,
  openFromSideMenu,
  reloadInApp,
  startApp,
  TODAY_IN_2026,
} from "../helpers";

test.use({ timezoneId: "Asia/Tokyo" });

test("updates the current date across midnight without reloading", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-12-31T23:59:50+09:00") });
  await startApp(page);
  await gotoInApp(page, "/fiscal-periods");
  await page.getByRole("button", { name: "新規" }).click();
  await expect(page.getByPlaceholder("例: 2026年分")).toHaveValue("2026年分");
  await page.getByRole("button", { name: "キャンセル" }).click();

  await page.clock.fastForward(20_000);

  await page.getByRole("button", { name: "新規" }).click();
  await expect(page.getByPlaceholder("例: 2026年分")).toHaveValue("2027年分");
});

test("dates a new entry in the month shown, and today only while today's month is shown", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-11-22T10:00:00+09:00") });
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await advanceToJournalizing(page);
  await openFromSideMenu(page, "仕訳");
  const create = page.getByRole("dialog", { name: "仕訳の新規作成" });
  const dateButton = create.getByRole("button", { name: "日付" });

  await expect(page.getByText("2026年11月").first()).toBeVisible();
  await page.getByRole("button", { name: "追加" }).click();
  await expect(dateButton).toContainText("2026/11/22");
  await create.getByRole("button", { name: "キャンセル" }).click();

  await gotoInApp(page, "/entries/?month=2026-03");
  await page.getByRole("button", { name: "追加" }).click();
  await expect(dateButton).toContainText("2026/03/01");
  await create.getByLabel("摘要").fill("3 月の領収書");
  await create.getByLabel("借方金額").first().fill("1000");
  await create.getByLabel("貸方金額").last().fill("1000");
  await create.getByRole("button", { name: "作成", exact: true }).click();
  await expect(create).not.toBeVisible();
  await expect(page.getByText("2026年3月").first()).toBeVisible();
  await expect(page.getByRole("row", { name: /3 月の領収書/ })).toBeVisible();
});

test("asks before pre-closing a period of the calendar year in the middle of it, saying it is usually done in the February after", async ({
  page,
}) => {
  await page.clock.install({ time: TODAY_IN_2026 });
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await advanceToJournalizing(page);
  await expect(
    page.getByText(
      "翌2月ごろに今期の取引が全て確定したら仮締めを実行してください。",
    ),
  ).toBeVisible();

  await clickButton(page, "仮締めを実行");
  await clickButton(page, "実行する");
  const warning = page.getByRole("alertdialog", { name: "終わる前の仮締め" });
  await expect(warning).toContainText(
    "この期間はまだ終わっていません (ふつうは翌2月ごろに行います)。",
  );
  await warning.getByRole("button", { name: "キャンセル" }).click();

  await expect(warning).toHaveCount(0);
  await expectStep(page, "日々の仕訳");
});

test("asks again before pre-closing a period that has not started yet, as it would for one in progress", async ({
  page,
}) => {
  await page.clock.install({ time: TODAY_IN_2026 });
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await advanceToJournalizing(page);

  await page.clock.setSystemTime(new Date("2025-12-15T10:00:00+09:00"));
  await reloadInApp(page);
  await expectStep(page, "日々の仕訳");
  await clickButton(page, "仮締めを実行");
  await clickButton(page, "実行する");

  const warning = page.getByRole("alertdialog", { name: "終わる前の仮締め" });
  await expect(warning).toContainText("この期間はまだ終わっていません (");
  await warning.getByRole("button", { name: "キャンセル" }).click();
  await expectStep(page, "日々の仕訳");
});

test("pre-closes and closes a period after it has ended with one question each and no in-period warning", async ({
  page,
}) => {
  await page.clock.install({ time: TODAY_IN_2026 });
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await advanceToJournalizing(page);

  await page.clock.setSystemTime(new Date("2027-01-15T10:00:00+09:00"));
  await reloadInApp(page);
  await expectStep(page, "日々の仕訳");
  await clickButton(page, "仮締めを実行");
  await clickButton(page, "実行する");

  await expect(page.getByText("記録終了")).toBeVisible();
  await expect(
    page.getByRole("alertdialog", { name: "終わる前の仮締め" }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "次の手順へ" }).click();
  await expectStep(page, "本締め");
  await clickButton(page, "本締めを実行");
  await clickButton(page, "実行する");

  await expect(page.getByText("財務諸表の概要")).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByRole("alertdialog", { name: "終わる前の本締め" }),
  ).toHaveCount(0);
});
