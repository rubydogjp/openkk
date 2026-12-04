import {
  createFiscalPeriod,
  readBackedUpPeriods,
  reloadInApp,
  removeTempFiles,
  skipStorageNotice,
  startApp,
  tempFilePath,
  waitUntilBootPhase,
  waitUntilBooksStored,
} from "../helpers";
import { expect, PAGE_OUTSIDE_THE_APP, test } from "./persistent-context";

const PERIOD_ROW = /^2026年分 \d{4}-/;

test.afterEach(removeTempFiles);

test("keeps a period across a reload and backs it up as a file that opens as a book", async ({
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);
  await reloadInApp(page);
  await waitUntilBootPhase(page, "ready");
  await page.goto("/fiscal-periods/");
  await page.getByRole("button", { name: PERIOD_ROW }).click();
  await waitUntilBooksStored(page);

  const downloading = page.waitForEvent("download");
  await page
    .getByRole("complementary")
    .getByRole("button", { name: "バックアップ", exact: true })
    .click();
  const download = await downloading;
  const filePath = tempFilePath(download.suggestedFilename());
  await download.saveAs(filePath);

  expect(
    (await readBackedUpPeriods(filePath)).map((period) => period.name),
  ).toEqual(["2026年分"]);
  await expect(page.getByRole("complementary").getByRole("status")).toHaveText(
    /^前回 /,
  );
});

test("waits in a second tab while the first holds the books, and never gives two working tabs after Back", async ({
  context,
  page,
}) => {
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await waitUntilBooksStored(page);
  const second = await context.newPage();
  await skipStorageNotice(second);
  await second.goto("/");
  await waitUntilBootPhase(second, "waiting-for-another-tab");

  await page.goto(PAGE_OUTSIDE_THE_APP);
  await waitUntilBootPhase(second, "ready");
  await page.goBack();

  await waitUntilBootPhase(page, "waiting-for-another-tab");
  await expect(second.locator("html")).toHaveAttribute(
    "data-openkk-boot",
    "ready",
  );
});
