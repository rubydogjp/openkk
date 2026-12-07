import { expect, test } from "@playwright/test";
import { SIM_TODAY } from "../../packages/bundle-sim/app/sim-today";
import {
  addFixedAsset,
  advanceToJournalizing,
  clickButton,
  createFiscalPeriod,
  openFixedAssets,
  dismissWithEscape,
} from "../helpers";

const BOOK_VALUE_ON_THE_SIM_TODAY = "67,500 円";

test.describe("fixed asset CRUD", () => {
  test.beforeEach(async ({ page }) => {
    await createFiscalPeriod(page, `固定資産CRUD検証 ${Date.now()}`);
    await advanceToJournalizing(page);
    await openFixedAssets(page);
  });

  test("adds a fixed asset and it appears in the list", async ({ page }) => {
    await expect(page.getByText("まだ固定資産がありません")).toBeVisible();

    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "固定資産の追加" });
    await expect(drawer).toBeVisible();

    await drawer.getByLabel("名称").fill("テスト用ノートPC");
    await drawer.getByLabel("取得日").fill("2026-04-01");
    await drawer.getByLabel("取得価額").fill("300000");
    await drawer.getByLabel("耐用年数 (年)").fill("4");
    await expect(
      drawer.getByLabel("勘定科目").locator("option:checked"),
    ).toHaveText("工具器具備品");
    await drawer.getByLabel("勘定科目").selectOption("機械装置");
    await clickButton(page, "作成");

    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(page.getByText("テスト用ノートPC")).toBeVisible();
    await expect(page.getByText("償却中", { exact: true })).toBeVisible();
  });

  test("asks for a useful life of two years or more", async ({ page }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "固定資産の追加" });
    await drawer.getByLabel("名称").fill("作業用の椅子");
    await drawer.getByLabel("取得日").fill("2026-04-01");
    await drawer.getByLabel("取得価額").fill("150000");
    await drawer.getByLabel("耐用年数 (年)").fill("1");
    await clickButton(page, "作成");

    await expect(drawer).toContainText("耐用年数は 2 年以上にしてください");
    await expect(drawer).toBeVisible();
    await drawer.getByLabel("耐用年数 (年)").fill("2");
    await clickButton(page, "作成");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(page.getByText("作業用の椅子")).toBeVisible();
  });

  test("asks for the opening book value of an asset bought before the period, and depreciates from it", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "固定資産の追加" });
    await drawer.getByLabel("名称").fill("前の年からの複合機");
    await drawer.getByLabel("取得価額").fill("120000");
    await drawer.getByLabel("耐用年数 (年)").fill("4");
    await expect(drawer).toContainText("今期に取得した資産にはありません");
    await drawer.getByLabel("取得日").fill("2025-01-10");
    await clickButton(page, "作成");
    await expect(drawer).toContainText(
      "期首の未償却残高は 1 円以上、取得価額以下で入力してください",
    );

    await drawer.getByLabel("期首の未償却残高").fill("90000");
    expect(SIM_TODAY).toEqual(new Date(2026, 8, 5));
    await expect(drawer).toContainText(BOOK_VALUE_ON_THE_SIM_TODAY);
    await clickButton(page, "作成");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await page.getByText("前の年からの複合機", { exact: true }).click();
    const edit = page.getByRole("dialog", { name: "固定資産の編集" });
    await expect(edit.getByLabel("期首の未償却残高")).toHaveValue("90,000");
  });

  test("works out the book value again when the account changes, as an intangible asset goes down to zero", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "固定資産の追加" });
    await drawer.getByLabel("名称").fill("古い会計ソフト");
    await drawer.getByLabel("取得日").fill("2020-01-10");
    await drawer.getByLabel("取得価額").fill("150000");
    await drawer.getByLabel("耐用年数 (年)").fill("5");
    await drawer.getByLabel("期首の未償却残高").fill("1");
    const bookValue = drawer
      .getByText("帳簿価額", { exact: true })
      .locator("..");
    await expect(bookValue).toContainText("1 円");

    await drawer.getByLabel("勘定科目").selectOption("ソフトウエア");

    await expect(bookValue).toContainText("0 円");
    await clickButton(page, "作成");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
  });

  test("takes the business rate as a number typed like in the journal, up to two decimals", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "固定資産の追加" });
    await drawer.getByLabel("名称").fill("半分を家で使うカメラ");
    await drawer.getByLabel("取得日").fill("2026-04-01");
    await drawer.getByLabel("取得価額").fill("200000");
    await drawer.getByLabel("耐用年数 (年)").fill("5");
    await expect(drawer.getByLabel("事業割合 (%)")).toHaveValue("100");

    await drawer.getByLabel("事業割合 (%)").fill("33.333");
    await clickButton(page, "作成");
    await expect(drawer).toContainText(
      "事業割合は 0、または 1 から 100 までの数 (小数は 2 桁まで) で入力してください",
    );

    await drawer.getByLabel("事業割合 (%)").fill("３３。５");
    await clickButton(page, "作成");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });

    await page.getByText("半分を家で使うカメラ").click();
    const reopened = page.getByRole("dialog", { name: "固定資産の編集" });
    await expect(reopened.getByLabel("事業割合 (%)")).toHaveValue("33.5");
  });

  test("asks before going back drops a change to a fixed asset, and keeps the list on screen", async ({
    page,
  }) => {
    await addFixedAsset(page, {
      name: "戻るで確かめるプリンター",
      acquisitionDate: "2026-02-01",
      acquisitionCost: "120000",
      usefulLife: "4",
      openingBookValue: null,
    });
    const listUrl = page.url();
    await page.getByText("戻るで確かめるプリンター").click();
    const drawer = page.getByRole("dialog", { name: "固定資産の編集" });
    await expect(drawer).toBeVisible();
    await drawer.getByLabel("名称").fill("名前を変えかけたプリンター");

    await page.goBack();
    const discard = page.getByRole("alertdialog", { name: "入力の破棄" });
    await expect(discard).toBeVisible();
    await discard.getByRole("button", { name: "キャンセル" }).click();
    await expect(drawer.getByLabel("名称")).toHaveValue(
      "名前を変えかけたプリンター",
    );

    await page.goBack();
    await discard.getByRole("button", { name: "破棄する" }).click();
    await expect(drawer).not.toBeVisible();
    await expect(page.getByText("戻るで確かめるプリンター")).toBeVisible();
    expect(page.url()).toBe(listUrl);
  });

  test("records a sale through the guide, shows it read-only, and takes it back", async ({
    page,
  }) => {
    await addFixedAsset(page, {
      name: "売る予定のカメラ",
      acquisitionDate: "2026-02-01",
      acquisitionCost: "240000",
      usefulLife: "4",
      openingBookValue: null,
    });

    await page
      .getByRole("button", { name: "売る予定のカメラの売却・廃棄" })
      .click();
    const guide = page.getByRole("dialog", {
      name: "売る予定のカメラの売却・廃棄",
    });
    await expect(
      guide.getByRole("heading", { name: "どうしましたか？" }),
    ).toBeVisible();
    await guide.getByRole("button", { name: "売った" }).click();
    await expect(
      guide.getByRole("heading", { name: "いつ・いくらで売りましたか？" }),
    ).toBeVisible();
    await guide.getByLabel("売った日").fill("2027-01-01");
    await guide.getByLabel("売った金額 (円)").fill("100000");
    await guide.getByRole("button", { name: "次へ" }).click();
    await expect(guide).toContainText("処分日は会計期間内にしてください");
    await guide.getByLabel("売った日").fill("2026-08-31");
    await guide.getByRole("button", { name: "次へ" }).click();
    await guide.getByRole("button", { name: "個人の口座・財布" }).click();
    const preview = guide.getByRole("table", {
      name: "売る予定のカメラの売却",
      exact: true,
    });
    await expect(preview).toContainText("事業主貸");
    await expect(preview).toContainText("100,000");
    await expect(
      guide.getByRole("table", {
        name: "売る予定のカメラの売却 (帳簿価額との差)",
      }),
    ).toContainText("事業主貸");
    await guide.getByRole("button", { name: "戻る" }).click();
    await expect(
      guide.getByRole("heading", { name: "代金はどこに入りましたか？" }),
    ).toBeVisible();
    await guide.getByRole("button", { name: "現金" }).click();
    await expect(preview).toContainText("現金");
    await guide.getByRole("button", { name: "戻る" }).click();
    await guide
      .getByRole("button", { name: "まだ受け取っていない・下取り (未収入金)" })
      .click();
    await expect(preview).toContainText("未収入金");
    await expect(preview).toContainText("100,000");
    await guide.getByRole("button", { name: "記録する" }).click();
    await expect(guide).not.toBeVisible({ timeout: 5_000 });

    await expect(page.getByText("売却済み", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "売る予定のカメラの売却・廃棄" }),
    ).toHaveCount(0);

    await expect(
      page.getByRole("button", { name: "売る予定のカメラを開く" }),
    ).toHaveCount(1);
    await page.getByText("売る予定のカメラ", { exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "固定資産の編集" });
    await expect(drawer).toContainText(
      "まだ受け取っていない・下取り (未収入金)",
    );
    await expect(drawer).toContainText("2026-08-31");
    await expect(drawer.getByLabel("状態", { exact: true })).toHaveCount(0);
    await drawer.getByRole("button", { name: "売却・廃棄の取り消し" }).click();
    const confirm = page.getByRole("alertdialog", {
      name: "売却・廃棄の取り消し",
    });
    await expect(confirm).toContainText("償却中に戻します。");
    await confirm.getByRole("button", { name: "取り消す" }).click();
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(page.getByText("償却中", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "売る予定のカメラの売却・廃棄" }),
    ).toBeVisible();
  });

  test("keeps a sale taken back when 保存 is pressed while the window is closing", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const goBack = window.history.back.bind(window.history);
      window.history.back = () => {
        document.documentElement.dataset.e2eBackRequested = "true";
        setTimeout(goBack, 800);
      };
    });
    await addFixedAsset(page, {
      name: "売ってから戻すカメラ",
      acquisitionDate: "2026-02-01",
      acquisitionCost: "240000",
      usefulLife: "4",
      openingBookValue: null,
    });
    await page
      .getByRole("button", { name: "売ってから戻すカメラの売却・廃棄" })
      .click();
    const guide = page.getByRole("dialog", {
      name: "売ってから戻すカメラの売却・廃棄",
    });
    await guide.getByRole("button", { name: "売った" }).click();
    await guide.getByLabel("売った日").fill("2026-08-31");
    await guide.getByLabel("売った金額 (円)").fill("100000");
    await guide.getByRole("button", { name: "次へ" }).click();
    await guide.getByRole("button", { name: "個人の口座・財布" }).click();
    await guide.getByRole("button", { name: "記録する" }).click();
    await expect(guide).not.toBeVisible({ timeout: 5_000 });
    await page.evaluate(() => {
      delete document.documentElement.dataset.e2eBackRequested;
    });

    await page.getByText("売ってから戻すカメラ", { exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "固定資産の編集" });
    await drawer.getByRole("button", { name: "売却・廃棄の取り消し" }).click();
    await page
      .getByRole("alertdialog", { name: "売却・廃棄の取り消し" })
      .getByRole("button", { name: "取り消す" })
      .click();
    await expect
      .poll(
        () =>
          page.evaluate(
            () => document.documentElement.dataset.e2eBackRequested ?? null,
          ),
        { intervals: [20] },
      )
      .toBe("true");
    await drawer
      .getByRole("button", { name: /^(保存|保存中…)$/ })
      .click({ force: true });

    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(page.getByText("償却中", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "売ってから戻すカメラの売却・廃棄" }),
    ).toBeVisible();
  });

  test("records the disposal of a fully depreciated asset and takes it back to fully depreciated", async ({
    page,
  }) => {
    await addFixedAsset(page, {
      name: "償却が済んだパソコン",
      acquisitionDate: "2020-01-01",
      acquisitionCost: "200000",
      usefulLife: "4",
      openingBookValue: "1",
    });
    await page.getByText("償却が済んだパソコン", { exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "固定資産の編集" });
    await drawer
      .getByRole("combobox", { name: "状態" })
      .selectOption({ label: "償却済み" });
    await clickButton(page, "保存");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(
      page.getByText("償却済み", { exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByText("償却中", { exact: true })).toHaveCount(0);

    await page
      .getByRole("button", { name: "償却が済んだパソコンの売却・廃棄" })
      .click();
    const guide = page.getByRole("dialog", {
      name: "償却が済んだパソコンの売却・廃棄",
    });
    await guide.getByRole("button", { name: "捨てた" }).click();
    await guide.getByLabel("捨てた日").fill("2026-06-30");
    await guide.getByRole("button", { name: "次へ" }).click();
    await expect(guide.getByRole("table")).toHaveCount(1);
    const preview = guide.getByRole("table", {
      name: "償却が済んだパソコンの除却",
    });
    await expect(preview).toContainText("固定資産除却損");
    await guide.getByRole("button", { name: "記録する" }).click();
    await expect(guide).not.toBeVisible({ timeout: 5_000 });
    await expect(page.getByText("廃棄済み", { exact: true })).toBeVisible();

    await page.getByText("償却が済んだパソコン", { exact: true }).click();
    await drawer.getByRole("button", { name: "売却・廃棄の取り消し" }).click();
    const confirm = page.getByRole("alertdialog", {
      name: "売却・廃棄の取り消し",
    });
    await expect(confirm).toContainText("償却済みに戻します。");
    await confirm.getByRole("button", { name: "取り消す" }).click();
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(
      page.getByText("償却済み", { exact: true }).first(),
    ).toBeVisible();
    await expect(page.getByText("償却中", { exact: true })).toHaveCount(0);
  });

  test("asks before キャンセル throws away what was typed, and leaves no fixed asset behind", async ({
    page,
  }) => {
    await expect(page.getByText("まだ固定資産がありません")).toBeVisible();

    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "固定資産の追加" });
    await expect(drawer).toBeVisible();

    await drawer.getByLabel("名称").fill("キャンセルされる固定資産");
    await drawer.getByRole("button", { name: "キャンセル" }).click();
    const discard = page.getByRole("alertdialog", { name: "入力の破棄" });
    await discard.getByRole("button", { name: "キャンセル" }).click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "キャンセル" }).click();
    await discard.getByRole("button", { name: "破棄する" }).click();

    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(page.getByText("まだ固定資産がありません")).toBeVisible();
    await expect(page.getByText("キャンセルされる固定資産")).not.toBeVisible();
  });

  test("asks before Escape throws away what was typed", async ({ page }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "固定資産の追加" });
    await expect(drawer).toBeVisible();
    await dismissWithEscape(page, drawer);
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });

    await page.getByRole("button", { name: "追加" }).click();
    await drawer.getByLabel("名称").fill("消える前の資産");
    await page.keyboard.press("Escape");
    const discard = page.getByRole("alertdialog", { name: "入力の破棄" });
    await expect(discard).toContainText("入力した内容は保存されません。");
    await discard.getByRole("button", { name: "キャンセル" }).click();
    await expect(drawer.getByLabel("名称")).toHaveValue("消える前の資産");
    await page.keyboard.press("Escape");
    await discard.getByRole("button", { name: "破棄する" }).click();
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
  });

  test("edits an existing fixed asset and the change is reflected", async ({
    page,
  }) => {
    await addFixedAsset(page, {
      name: "編集前の資産名",
      acquisitionDate: "2026-04-01",
      acquisitionCost: "200000",
      usefulLife: "4",
      openingBookValue: null,
    });

    await page.getByText("編集前の資産名").click();
    const drawer = page.getByRole("dialog", { name: "固定資産の編集" });
    await expect(drawer).toBeVisible();

    await drawer.getByLabel("名称").fill("編集後の資産名");
    await clickButton(page, "保存");

    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(page.getByText("編集後の資産名")).toBeVisible();
    await expect(page.getByText("編集前の資産名")).not.toBeVisible();
  });

  test("deletes an existing fixed asset and it disappears from the list", async ({
    page,
  }) => {
    await addFixedAsset(page, {
      name: "削除対象の固定資産",
      acquisitionDate: "2026-04-01",
      acquisitionCost: "180000",
      usefulLife: "4",
      openingBookValue: null,
    });

    await expect(page.getByText("削除対象の固定資産")).toBeVisible();

    await page.getByText("削除対象の固定資産").click();
    const drawer = page.getByRole("dialog", { name: "固定資産の編集" });
    await expect(drawer).toBeVisible();

    await drawer.getByRole("button", { name: "削除", exact: true }).click();
    const confirmDialog = page.getByRole("alertdialog", {
      name: "固定資産の削除",
    });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog
      .getByRole("button", { name: "削除する", exact: true })
      .click();

    await expect(page.getByText("削除対象の固定資産")).not.toBeVisible({
      timeout: 5_000,
    });
    await expect(page.getByText("まだ固定資産がありません")).toBeVisible();
  });
});
