import { expect, test } from "@playwright/test";
import { clickButton, createFiscalPeriod, expectStep } from "../helpers";

test("does not offer 「この期間を削除」 on the start step once the period has started", async ({
  page,
}) => {
  await createFiscalPeriod(page, `開始済みの期間 ${Date.now()}`);
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");

  await page
    .getByRole("button", { name: /^手順 \d+ 期間を開始 / })
    .first()
    .click();
  await expectStep(page, "期間を開始");
  await expect(
    page.getByRole("button", { name: "この期間を削除" }),
  ).toHaveCount(0);
});
