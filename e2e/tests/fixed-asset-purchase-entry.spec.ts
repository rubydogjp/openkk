import { expect, test, type Page } from "@playwright/test";

import {
  advanceToJournalizing,
  clickButton,
  closeJournalSheet,
  createFiscalPeriod,
  expectStep,
  goToMonth,
  importEntriesFile,
  openFixedAssets,
  readPrintedReport,
} from "../helpers";

const ENTRY_BOUGHT_BY_HAND = "e2e/fixtures/fixed-asset-purchase-entries.json";

test.describe("the purchase entry of a fixed asset", () => {
  test("books an asset bought in the period against what paid for it, in the journal and through the final closing", async ({
    page,
  }) => {
    await createFiscalPeriod(page, `購入の仕訳検証 ${Date.now()}`);
    await advanceToJournalizing(page);
    await openFixedAssets(page);
    await addAssetWithPurchaseEntry(page, {
      name: "購入検証プリンター",
      paidFrom: "クレジットカード・後払い (未払金)",
    });

    await page.getByText("購入検証プリンター", { exact: true }).click();
    const edit = page.getByRole("dialog", { name: "固定資産の編集" });
    await expect(edit.getByLabel("購入の仕訳")).toHaveValue("payable");
    await edit.getByRole("button", { name: "キャンセル" }).click();
    await expect(edit).not.toBeVisible();

    await openJournalMonth(page, "2026年5月");
    await expect(
      page.getByText("購入検証プリンターの購入").first(),
    ).toBeVisible();
    await expect(page.getByText("未払金").first()).toBeVisible();

    await page.getByRole("link", { name: "手順" }).click();
    await expectStep(page, "日々の仕訳");
    await clickButton(page, "仮締めを実行");
    await clickButton(page, "実行する");
    await clickButton(page, "終わる前に仮締めする");
    await clickButton(page, "次の手順へ");
    await expectStep(page, "本締め");
    const draftJournal = await readPrintedReport(page, "仮_仕訳帳.pdf");
    expect(draftJournal).toContain("購入検証プリンターの購入");
    expect(draftJournal).toContain("300,000");

    await clickButton(page, "本締めを実行");
    await clickButton(page, "実行する");
    await clickButton(page, "終わる前に本締めする");
    await expect(page.getByText("財務諸表の概要")).toBeVisible({
      timeout: 30_000,
    });
    await page.getByRole("link", { name: "手順" }).click();
    await expectStep(page, "書類を受け取る");
    const finalJournal = await readPrintedReport(page, "仕訳帳.pdf");
    expect(finalJournal).toContain("購入検証プリンターの購入");

    await openFixedAssets(page);
    await page.getByText("購入検証プリンター", { exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "固定資産の内容" }),
    ).toContainText("クレジットカード・後払い (未払金)");
  });

  test("asks before making a purchase entry that a saved entry already books, and makes none when told not to", async ({
    page,
  }) => {
    await createFiscalPeriod(page, `購入の仕訳の重複検証 ${Date.now()}`);
    await advanceToJournalizing(page);
    await page.getByRole("link", { name: "仕訳" }).click();
    await importEntriesFile(page, "json", ENTRY_BOUGHT_BY_HAND);
    await expect(page.getByText(/取り込みました \(1 件/)).toBeVisible();
    await closeJournalSheet(page);

    await openFixedAssets(page);
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "固定資産の追加" });
    await fillAsset(drawer, "複合機");
    await drawer
      .getByLabel("購入の仕訳")
      .selectOption({ label: "事業用の口座 (普通預金)" });
    await clickButton(page, "作成");
    const overlap = page.getByRole("alertdialog", {
      name: "仕訳の重複の可能性",
    });
    await expect(overlap).toContainText(
      "科目と金額が同じ仕訳がすでに存在します。保存すると重複する可能性があります。",
    );
    await expect(overlap).toContainText(
      "2026-05-10「複合機の購入 (手入力の仕訳)」",
    );
    await expect(
      overlap.getByRole("button", { name: "保存する", exact: true }),
    ).toBeVisible();
    await overlap.getByRole("button", { name: "キャンセル" }).click();
    await expect(overlap).not.toBeVisible();
    await expect(drawer).toBeVisible();

    await drawer
      .getByLabel("購入の仕訳")
      .selectOption({ label: "作らない (仕訳で入れる)" });
    await clickButton(page, "作成");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });

    await openJournalMonth(page, "2026年5月");
    await expect(
      page.getByText("複合機の購入 (手入力の仕訳)").first(),
    ).toBeVisible();
    await expect(page.getByText("複合機の購入", { exact: true })).toHaveCount(
      0,
    );
  });

  test("tells before pre-closing that an asset bought in the period has no purchase entry, until the ledger books it", async ({
    page,
  }) => {
    await createFiscalPeriod(page, `購入の仕訳の知らせ検証 ${Date.now()}`);
    await advanceToJournalizing(page);
    await openFixedAssets(page);
    await addAssetWithPurchaseEntry(page, {
      name: "知らせ検証プリンター",
      paidFrom: "作らない (仕訳で入れる)",
    });
    const mismatch =
      "補助 > 固定資産 で今期に買った資産 (工具器具備品) は 300,000 円、仕訳では 0 円です。購入の記録が不足していないか確認してください。";

    await page.getByRole("link", { name: "手順" }).click();
    await expectStep(page, "日々の仕訳");
    await expect(page.getByText(mismatch)).toBeVisible();

    await openFixedAssets(page);
    await page.getByText("知らせ検証プリンター", { exact: true }).click();
    const edit = page.getByRole("dialog", { name: "固定資産の編集" });
    await edit
      .getByLabel("購入の仕訳")
      .selectOption({ label: "事業用の口座 (普通預金)" });
    await clickButton(page, "保存");
    await expect(edit).not.toBeVisible({ timeout: 5_000 });

    await page.getByRole("link", { name: "手順" }).click();
    await expectStep(page, "日々の仕訳");
    await expect(
      page.getByRole("button", { name: "仮締めを実行" }),
    ).toBeVisible();
    await expect(page.getByText(mismatch)).toHaveCount(0);
  });

  test("tells before pre-closing the first day the cash goes negative, until the purchase is paid from elsewhere", async ({
    page,
  }) => {
    await createFiscalPeriod(page, `現金の残高の知らせ検証 ${Date.now()}`);
    await advanceToJournalizing(page);
    await openFixedAssets(page);
    await addAssetWithPurchaseEntry(page, {
      name: "現金払い検証プリンター",
      paidFrom: "現金",
    });
    const shortage =
      "現金の残高が 2026-05-12 に △300,000 円になります。入金の記録の不足や、支払いの重複がないか確認してください。";

    await page.getByRole("link", { name: "手順" }).click();
    await expectStep(page, "日々の仕訳");
    await expect(page.getByText(shortage)).toBeVisible();

    await openFixedAssets(page);
    await page.getByText("現金払い検証プリンター", { exact: true }).click();
    const edit = page.getByRole("dialog", { name: "固定資産の編集" });
    await edit
      .getByLabel("購入の仕訳")
      .selectOption({ label: "事業用の口座 (普通預金)" });
    await clickButton(page, "保存");
    await expect(edit).not.toBeVisible({ timeout: 5_000 });

    await page.getByRole("link", { name: "手順" }).click();
    await expectStep(page, "日々の仕訳");
    await expect(
      page.getByRole("button", { name: "仮締めを実行" }),
    ).toBeVisible();
    await expect(page.getByText(shortage)).toHaveCount(0);
  });
});

async function openJournalMonth(page: Page, month: string) {
  await page.getByRole("link", { name: "仕訳" }).click();
  await expect(page.getByRole("button", { name: "前の月" })).toBeVisible();
  await goToMonth(page, month);
}

async function fillAsset(drawer: ReturnType<Page["getByRole"]>, name: string) {
  await drawer.getByLabel("名称").fill(name);
  await drawer.getByLabel("取得日").fill("2026-05-12");
  await drawer.getByLabel("取得価額").fill("300000");
  await drawer.getByLabel("耐用年数 (年)").fill("5");
}

async function addAssetWithPurchaseEntry(
  page: Page,
  input: { name: string; paidFrom: string },
) {
  await page.getByRole("button", { name: "追加" }).click();
  const drawer = page.getByRole("dialog", { name: "固定資産の追加" });
  await expect(drawer).toBeVisible();
  await fillAsset(drawer, input.name);
  await drawer.getByLabel("購入の仕訳").selectOption({ label: input.paidFrom });
  await clickButton(page, "作成");
  await expect(drawer).not.toBeVisible({ timeout: 5_000 });
  await expect(page.getByText(input.name, { exact: true })).toBeVisible();
}
