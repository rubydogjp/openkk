import { expect, test } from "@playwright/test";

import {
  advanceToJournalizing,
  gotoInApp,
  removeTempFiles,
  startApp,
  TODAY_IN_2026,
  writeBookFileOfPeriods,
} from "../helpers";

const MONTHS_FROM_MID_APRIL = [
  "4月",
  "5月",
  "6月",
  "7月",
  "8月",
  "9月",
  "10月",
  "11月",
  "12月",
  "1月",
  "2月",
  "3月",
  "4月",
];
test.afterEach(removeTempFiles);

async function bookOfPeriodFromMidApril(): Promise<string> {
  return writeBookFileOfPeriods("2026年度.openkk", [
    { name: "2026年度", startDate: "2026-04-15", endDate: "2027-04-14" },
  ]);
}

test("shows every month of a period that starts in the middle of a month in the trend chart, without scrolling it, and names no month for closing it", async ({
  page,
}) => {
  await page.clock.install({ time: TODAY_IN_2026 });
  await startApp(page);
  await gotoInApp(page, "/fiscal-periods");
  await page
    .getByLabel("開くファイル")
    .setInputFiles(await bookOfPeriodFromMidApril());
  await expect(page).toHaveURL(/\/steps/);
  await advanceToJournalizing(page);

  await expect(
    page.getByText(
      "期間が終わったあとに今期の取引が全て確定したら仮締めを実行してください。",
    ),
  ).toBeVisible();
  const chart = page.getByRole("img", { name: "収益・費用・利益の推移" });
  await expect(chart.locator("text")).toHaveText(MONTHS_FROM_MID_APRIL);
  expect(
    await chart.evaluate((svg) => {
      const plot = svg.parentElement!;
      return plot.scrollWidth <= plot.clientWidth;
    }),
  ).toBe(true);
});
