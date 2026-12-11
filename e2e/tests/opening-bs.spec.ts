import { expect, test } from "@playwright/test";
import { closedPeriodZipWithOpeningUnderRowNames } from "../archived-period";
import {
  addFixedAsset,
  clickButton,
  expectStep,
  openFixedAssets,
  readPrintedReport,
} from "../helpers";

test("asks before the typed name of a new period, or the dates of one not started, are dropped", async ({
  page,
}) => {
  await page.goto("/fiscal-periods");
  await page.getByRole("button", { name: "新規" }).click();
  const nameBox = page.getByPlaceholder("例: 2026年分");
  await nameBox.fill("打ちかけの名前 2026年分");
  await page.getByRole("button", { name: "キャンセル" }).click();
  const discard = page.getByRole("alertdialog", { name: "入力の破棄" });
  await discard.getByRole("button", { name: "キャンセル" }).click();
  await expect(nameBox).toHaveValue("打ちかけの名前 2026年分");
  await page.goBack();
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "キャンセル" }).click();
  await expect(nameBox).toHaveValue("打ちかけの名前 2026年分");
  await clickButton(page, "作成する");
  await expectStep(page, "期間を開始");

  await page.getByLabel("期間の名称").fill("名前を打ち直した 2026年分");
  await page.getByRole("link", { name: "仕訳" }).click();
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "キャンセル" }).click();
  await expectStep(page, "期間を開始");
  await expect(page.getByLabel("期間の名称")).toHaveValue(
    "名前を打ち直した 2026年分",
  );
});

test("asks before typed opening amounts are dropped by the steps, the menu, the period menu or Back, and keeps them when not dropped", async ({
  page,
}) => {
  await page.goto("/fiscal-periods");
  await page.getByRole("button", { name: "新規" }).click();
  await page.getByPlaceholder("例: 2026年分").fill("打ちかけの期首 2026年分");
  await clickButton(page, "作成する");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  const cash = page.getByLabel("現金 金額", { exact: true });
  await cash.fill("50000");
  await cash.blur();
  const discard = page.getByRole("alertdialog", { name: "入力の破棄" });
  const stay = async () => {
    await expect(discard).toBeVisible();
    await discard.getByRole("button", { name: "キャンセル" }).click();
    await expectStep(page, "期首のBSを入力");
    await expect(cash).toHaveValue(/50,?000/);
  };

  await page.getByRole("button", { name: /^手順 1 / }).click();
  await stay();
  await page.getByRole("link", { name: "仕訳" }).click();
  await stay();
  await page.locator(".bk-fiscal-period-trigger").click();
  await page.getByRole("menuitem", { name: "期間の選択を開く" }).click();
  await stay();
  await page.goBack();
  await stay();

  await page.getByRole("button", { name: /^手順 1 / }).click();
  await discard.getByRole("button", { name: "破棄する" }).click();
  await expectStep(page, "期間を開始");
});

test("tells that an opening amount is too large, not that it is not a whole number", async ({
  page,
}) => {
  await page.goto("/fiscal-periods");
  await page.getByRole("button", { name: "新規" }).click();
  await page.getByPlaceholder("例: 2026年分").fill("大きすぎる期首 2026年分");
  await clickButton(page, "作成する");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  const cash = page.getByLabel("現金 金額", { exact: true });

  await cash.fill("9007199254740993");
  await cash.blur();

  await expect(
    page.getByText("金額や合計が大きすぎます。9,007 兆円以下にしてください。", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText(/0 以上の整数で入力してください/)).toHaveCount(0);
});

test("tells the opening book value of the fixed asset register until the opening balance sheet matches it", async ({
  page,
}) => {
  await page.goto("/fiscal-periods");
  await page.getByRole("button", { name: "新規" }).click();
  await page.getByPlaceholder("例: 2026年分").fill("台帳と期首 2026年分");
  await clickButton(page, "作成する");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");

  await expectStep(page, "期首のBSを入力");
  await page.getByLabel("現金 金額", { exact: true }).fill("100000");
  await page.getByLabel("元入金 金額", { exact: true }).fill("100000");
  await clickButton(page, "保存して次へ");
  await expectStep(page, "日々の仕訳");

  await openFixedAssets(page);
  await addFixedAsset(page, {
    name: "前の年に買ったパソコン",
    acquisitionDate: "2025-01-01",
    acquisitionCost: "240001",
    usefulLife: "4",
    openingBookValue: "180001",
  });

  await page.getByRole("link", { name: "手順" }).click();
  await page
    .getByRole("button", { name: /^手順 2 / })
    .first()
    .click();
  await expectStep(page, "期首のBSを入力");
  const registerNote = page.getByText(
    "補助 > 固定資産 では、期首の未償却残高は 工具器具備品 180,001 です",
  );
  await expect(page.getByText("保存済み")).toBeVisible();
  await expect(registerNote).toHaveCount(0);
  const nextStepButton = page.getByRole("button", { name: "次の手順へ" });
  const buttonTopWhileViewing = (await nextStepButton.boundingBox())!.y;

  await clickButton(page, "編集する");
  await expect(registerNote).toBeVisible();
  expect(
    (await page.getByRole("button", { name: "上書き保存" }).boundingBox())!.y,
  ).toBe(buttonTopWhileViewing);
  await page.setViewportSize({ width: 375, height: 800 });
  const overwrite = page.getByRole("button", { name: "上書き保存" });
  const openingTable = page.getByRole("region", {
    name: "資産の部",
    exact: true,
  });
  const buttonBelowTable = async () =>
    (await overwrite.boundingBox())!.y - (await openingTable.boundingBox())!.y;
  const buttonBelowTableWithNote = await buttonBelowTable();
  await page.getByLabel("工具器具備品 金額", { exact: true }).fill("180001");
  await expect(registerNote).not.toBeVisible();
  expect(await buttonBelowTable()).toBe(buttonBelowTableWithNote);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByLabel("元入金 金額", { exact: true }).fill("280001");
  await clickButton(page, "上書き保存");
  await expectStep(page, "日々の仕訳");

  await page
    .getByRole("button", { name: /^手順 2 / })
    .first()
    .click();
  await expectStep(page, "期首のBSを入力");
  await expect(page.getByText("保存済み")).toBeVisible();
  await expect(
    page.getByRole("region", { name: "資産の部", exact: true }),
  ).toContainText("180,001");
});

test("carries the rows of the closing balance sheet into the next year, and the ledger brings them forward under the names of the rows", async ({
  page,
}) => {
  await page.goto("/fiscal-periods");
  await expect(page.getByText("期間がありません")).toBeVisible();
  await page.getByLabel("開くファイル").setInputFiles({
    name: "2025.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(
      await closedPeriodZipWithOpeningUnderRowNames({
        entriesUseTheRowNamedAccount: false,
      }),
    ),
  });

  await expectStep(page, "次の期間へ");
  await clickButton(page, "次の期間を作成");
  await expectStep(page, "期間を開始");
  await expect(
    page.getByText(
      "期首の残高や、期首より前に取得した固定資産があるため、開始日は変えられません",
      { exact: false },
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^開始日 / })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^終了日 / })).toBeVisible();
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  const assets = page.getByRole("region", { name: "資産の部", exact: true });
  const liabilities = page.getByRole("region", {
    name: "負債・純資産の部",
    exact: true,
  });
  await expect(assets).toContainText("400,000");
  await expect(assets).toContainText(/棚卸資産\s*80,000/);
  await expect(assets).not.toContainText("500,000");
  await expect(liabilities).toContainText("480,000");
  await expect(liabilities).not.toContainText("普通預金");
  await expect(liabilities).not.toContainText("100,000");

  await page
    .getByRole("button", { name: /^手順 3 / })
    .first()
    .click();
  await expectStep(page, "日々の仕訳");
  await clickButton(page, "仮締めを実行");
  await clickButton(page, "実行する");
  await clickButton(page, "終わる前に仮締めする");
  await clickButton(page, "次の手順へ");
  await expectStep(page, "本締め");
  const ledgerText = (
    await readPrintedReport(page, "仮_総勘定元帳.pdf")
  ).replace(/<[^>]*>/g, " ");
  expect(ledgerText).toMatch(/前期繰越\s+400,000/);
  expect(ledgerText).not.toMatch(/前期繰越\s+500,000/);
  expect(ledgerText).toContain("その他の預金");
  expect(ledgerText).not.toContain("普通預金");
  const statementsText = (
    await readPrintedReport(page, "仮_財務諸表.pdf")
  ).replace(/<[^>]*>/g, " ");
  expect(statementsText).toContain("400,000");
  expect(statementsText).not.toContain("500,000");
});

test("carries several accounts of one row as the one amount the closing balance sheet showed", async ({
  page,
}) => {
  await page.goto("/fiscal-periods");
  await expect(page.getByText("期間がありません")).toBeVisible();
  await page.getByLabel("開くファイル").setInputFiles({
    name: "2025.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(
      await closedPeriodZipWithOpeningUnderRowNames({
        entriesUseTheRowNamedAccount: true,
      }),
    ),
  });

  await expectStep(page, "次の期間へ");
  await clickButton(page, "次の期間を作成");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  const assets = page.getByRole("region", { name: "資産の部", exact: true });
  const liabilities = page.getByRole("region", {
    name: "負債・純資産の部",
    exact: true,
  });
  await expect(assets).toContainText("420,000");
  await expect(assets).toContainText("50,000");
  await expect(liabilities).toContainText("470,000");
  await expect(liabilities).not.toContainText("貯蓄預金");
  await page
    .getByRole("button", { name: /^手順 3 / })
    .first()
    .click();
  await expectStep(page, "日々の仕訳");
  await clickButton(page, "仮締めを実行");
  await clickButton(page, "実行する");
  await clickButton(page, "終わる前に仮締めする");
  await clickButton(page, "次の手順へ");
  await expectStep(page, "本締め");
  const ledgerText = (
    await readPrintedReport(page, "仮_総勘定元帳.pdf")
  ).replace(/<[^>]*>/g, " ");
  expect(ledgerText).toMatch(/前期繰越\s+420,000/);
  expect(ledgerText).toMatch(/前期繰越\s+50,000/);
  expect(ledgerText).toContain("その他の預金");
  expect(ledgerText).not.toContain("普通預金");
  expect(ledgerText).not.toContain("貯蓄預金");
});

test("asks before the typed next period of step 6, or amounts typed over a saved opening balance sheet, are dropped", async ({
  page,
}) => {
  await page.goto("/fiscal-periods");
  await expect(page.getByText("期間がありません")).toBeVisible();
  await page.getByLabel("開くファイル").setInputFiles({
    name: "2025.zip",
    mimeType: "application/zip",
    buffer: Buffer.from(
      await closedPeriodZipWithOpeningUnderRowNames({
        entriesUseTheRowNamedAccount: false,
      }),
    ),
  });
  await expectStep(page, "次の期間へ");
  const discard = page.getByRole("alertdialog", { name: "入力の破棄" });
  const nextName = page.getByLabel("次の期間の名称");
  await nextName.fill("打ちかけの次の期間");
  await page.getByRole("link", { name: "仕訳" }).click();
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "キャンセル" }).click();
  await expectStep(page, "次の期間へ");
  await expect(nextName).toHaveValue("打ちかけの次の期間");
  await page.goBack();
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "キャンセル" }).click();
  await expect(nextName).toHaveValue("打ちかけの次の期間");

  await clickButton(page, "次の期間を作成");
  await expectStep(page, "期間を開始");
  await clickButton(page, "開始する");
  await clickButton(page, "開始する");
  await expectStep(page, "期首のBSを入力");
  await clickButton(page, "編集する");
  const cash = page.getByLabel("現金 金額", { exact: true });
  await cash.fill("12345");
  await cash.blur();
  await page.getByRole("button", { name: "キャンセル", exact: true }).click();
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "キャンセル" }).click();
  await expect(cash).toHaveValue(/12,?345/);
  await page.getByRole("button", { name: "キャンセル", exact: true }).click();
  await discard.getByRole("button", { name: "破棄する" }).click();
  await expect(page.getByRole("button", { name: "編集する" })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "資産の部", exact: true }),
  ).not.toContainText("12,345");
});
