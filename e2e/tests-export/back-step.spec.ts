import { expect, test, type Page } from "@playwright/test";
import {
  addFixedAsset,
  advanceToJournalizing,
  clickButton,
  createFiscalPeriod,
  expectStep,
  gotoInApp,
  openFixedAssets,
  openFromSideMenu,
  reloadInApp,
  startApp,
  TODAY_IN_2026,
  waitUntilBooksStored,
} from "../helpers";

const DISCARD_TITLE = "入力の破棄";
const BACK_STEP_STATE_KEY = "openkkBackStep";

async function historyLength(page: Page): Promise<number> {
  return page.evaluate(() => window.history.length);
}

async function currentBackStep(page: Page): Promise<string | null> {
  return page.evaluate((key) => {
    const state: unknown = window.history.state;
    if (typeof state !== "object" || state === null) return null;
    const step = (state as Record<string, unknown>)[key];
    return typeof step === "string" ? step : null;
  }, BACK_STEP_STATE_KEY);
}

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: TODAY_IN_2026 });
  await startApp(page);
  await createFiscalPeriod(page, "2026年分");
  await advanceToJournalizing(page);
});

test("keeps asking before Back drops input, and opens rows, after a reload with a window open", async ({
  page,
}) => {
  await openFixedAssets(page);
  await addFixedAsset(page, {
    name: "再読み込みで確かめる机",
    acquisitionDate: "2026-02-01",
    acquisitionCost: "120000",
    usefulLife: "4",
    openingBookValue: null,
  });
  await waitUntilBooksStored(page);
  await page.getByRole("button", { name: "追加" }).click();
  await expect(
    page.getByRole("dialog", { name: "固定資産の追加" }),
  ).toBeVisible();
  await reloadInApp(page);

  await page.getByText("再読み込みで確かめる机").click();
  const edit = page.getByRole("dialog", { name: "固定資産の編集" });
  await expect(edit).toBeVisible();
  await edit.getByLabel("名称").fill("書きかけの机");
  await page.goBack();

  const discard = page.getByRole("alertdialog", { name: DISCARD_TITLE });
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "キャンセル" }).click();
  await expect(edit.getByLabel("名称")).toHaveValue("書きかけの机");
  await page.goBack();
  await discard.getByRole("button", { name: "破棄する" }).click();
  await expect(edit).not.toBeVisible();
  await expect(page).toHaveURL(/\/assist\/fixed-assets/);
  await page.getByText("再読み込みで確かめる机").click();
  await expect(edit).toBeVisible();
});

test("does not open a window again on Back after it was reloaded and closed", async ({
  page,
}) => {
  await openFromSideMenu(page, "仕訳");
  await page.getByRole("button", { name: "追加" }).click();
  const create = page.getByRole("dialog", { name: "仕訳の新規作成" });
  await create.getByLabel("摘要").fill("開き直さない仕訳");
  await create.getByLabel("借方金額").first().fill("1000");
  await create.getByLabel("貸方金額").last().fill("1000");
  await create.getByRole("button", { name: "作成", exact: true }).click();
  await expect(create).not.toBeVisible();
  await waitUntilBooksStored(page);
  await page
    .getByRole("row", { name: /開き直さない仕訳/ })
    .first()
    .click();
  const edit = page.getByRole("dialog", { name: "仕訳の編集" });
  await expect(edit).toBeVisible();
  await reloadInApp(page);
  await expect(edit).toBeVisible();

  await edit.getByRole("button", { name: "閉じる" }).click();
  await expect(edit).not.toBeVisible();
  await page.goBack();

  await expect(page).not.toHaveURL(/\/entries\/?/);
  await expect(edit).not.toBeVisible();
});

test("does not add history that Back cannot leave when a window is closed with Back and opened again with Forward", async ({
  page,
}) => {
  await openFromSideMenu(page, "仕訳");
  await page.getByRole("button", { name: "追加" }).click();
  const create = page.getByRole("dialog", { name: "仕訳の新規作成" });
  await create.getByLabel("摘要").fill("進む戻るの仕訳");
  await create.getByLabel("借方金額").first().fill("1000");
  await create.getByLabel("貸方金額").last().fill("1000");
  await create.getByRole("button", { name: "作成", exact: true }).click();
  await expect(create).not.toBeVisible();
  await page
    .getByRole("row", { name: /進む戻るの仕訳/ })
    .first()
    .click();
  const edit = page.getByRole("dialog", { name: "仕訳の編集" });
  await expect(edit).toBeVisible();
  const lengthWithWindow = await historyLength(page);

  for (let cycle = 0; cycle < 3; cycle += 1) {
    await page.goBack();
    await expect(edit).not.toBeVisible();
    await page.goForward();
    await expect(edit).toBeVisible();
  }

  expect(await historyLength(page)).toBe(lengthWithWindow);
});

test("keeps asking before Back drops input after a closed window is reached again with Forward", async ({
  page,
}) => {
  await openFixedAssets(page);
  const add = page.getByRole("dialog", { name: "固定資産の追加" });
  await page.getByRole("button", { name: "追加" }).click();
  await expect(add).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(add).not.toBeVisible();
  await expect.poll(() => currentBackStep(page)).toBeNull();
  await page.goForward();
  await expect.poll(() => currentBackStep(page)).not.toBeNull();
  await page.getByRole("button", { name: "追加" }).click();
  await expect(add).toBeVisible();
  await add.getByLabel("名称").fill("進んでから書いた机");
  await page.goBack();

  const discard = page.getByRole("alertdialog", { name: DISCARD_TITLE });
  await expect(discard).toBeVisible();
  await discard.getByRole("button", { name: "キャンセル" }).click();
  await expect(add.getByLabel("名称")).toHaveValue("進んでから書いた机");
});

async function typeTheNameOfANewPeriod(page: Page, name: string) {
  await gotoInApp(page, "/fiscal-periods");
  await page.getByRole("button", { name: "新規" }).click();
  await expect(page.getByRole("heading", { name: "新しい期間" })).toBeVisible();
  await page.getByPlaceholder("例: 2026年分").fill(name);
  await expect.poll(() => currentBackStep(page)).not.toBeNull();
}

test("goes back from the steps of a period created with a typed name to the new period page, and then to the list", async ({
  page,
}) => {
  await typeTheNameOfANewPeriod(page, "打ち直した 2027年分");
  await clickButton(page, "作成する");
  await expectStep(page, "期間を開始");

  await page.goBack();
  await expect(page.getByRole("heading", { name: "新しい期間" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "期間の選択" })).toBeVisible();
});

test("asks once when Back drops the typed name of a new period, and keeps that page ahead for Forward", async ({
  page,
}) => {
  await typeTheNameOfANewPeriod(page, "打ちかけの 2027年分");
  await page.goBack();
  const discard = page.getByRole("alertdialog", { name: DISCARD_TITLE });
  await discard.getByRole("button", { name: "破棄する" }).click();
  await expect(page.getByRole("heading", { name: "期間の選択" })).toBeVisible();
  await expect.poll(() => currentBackStep(page)).toBeNull();
  await expect(discard).toHaveCount(0);

  await page.goForward();
  await expect(page.getByRole("heading", { name: "新しい期間" })).toBeVisible();
});

test("suggests the period after the ones there are when the new period page is opened by its address", async ({
  page,
}) => {
  await gotoInApp(page, "/fiscal-periods/new");

  await expect(page.getByRole("heading", { name: "新しい期間" })).toBeVisible();
  await expect(page.getByPlaceholder("例: 2026年分")).toHaveValue("2027年分");
  await expect(
    page.getByText("ほかの会計期間と日付が重なっています"),
  ).toHaveCount(0);
});

test("closes the question about dropping input on Back instead of asking again", async ({
  page,
}) => {
  await typeTheNameOfANewPeriod(page, "打ちかけの 2027年分");
  await page.locator(".bk-fiscal-period-trigger").click();
  await page.getByRole("menuitem", { name: "期間の選択を開く" }).click();
  const discard = page.getByRole("alertdialog", { name: DISCARD_TITLE });
  await expect(discard).toHaveCount(1);

  await page.goBack();

  await expect(discard).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "新しい期間" })).toBeVisible();
  await expect(page.getByPlaceholder("例: 2026年分")).toHaveValue(
    "打ちかけの 2027年分",
  );
  await page.goBack();
  await expect(discard).toHaveCount(1);
  await discard.getByRole("button", { name: "破棄する" }).click();
  await expect(page.getByRole("heading", { name: "期間の選択" })).toBeVisible();
  await expect(discard).toHaveCount(0);
});
