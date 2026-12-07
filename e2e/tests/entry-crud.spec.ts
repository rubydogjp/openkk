import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  advanceToJournalizing,
  clickButton,
  createFiscalPeriod,
  openFromSideMenu,
  openJournalSheet,
} from "../helpers";

const PROBLEM_BORDER_COLOR = "rgb(220, 38, 38)";

test.describe("entry CRUD", () => {
  test.beforeEach(async ({ page }) => {
    await createFiscalPeriod(page, `仕訳CRUD検証 ${Date.now()}`);
    await advanceToJournalizing(page);
    await openFromSideMenu(page, "仕訳");
    await expect(page).toHaveURL(/\/entries\/?/);
  });

  test("creates an entry once when 作成 is pressed again while its window is closing", async ({
    page,
  }) => {
    await page.evaluate(() => {
      const goBack = window.history.back.bind(window.history);
      window.history.back = () => {
        document.documentElement.dataset.e2eBackRequested = "true";
        setTimeout(goBack, 800);
      };
    });
    await page.getByRole("button", { name: "最初の仕訳を作成" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await drawer.getByLabel("摘要").fill("閉じる途中の二度押し");
    await drawer.getByLabel("借方金額").first().fill("50000");
    await drawer.getByLabel("貸方金額").last().fill("50000");
    const create = drawer.getByRole("button", { name: /^(作成|保存中…)$/ });

    await create.click();
    await expect
      .poll(
        () =>
          page.evaluate(
            () => document.documentElement.dataset.e2eBackRequested ?? null,
          ),
        { intervals: [20] },
      )
      .toBe("true");
    await create.click({ force: true });

    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(
      page.getByRole("row", { name: /閉じる途中の二度押し/ }),
    ).toHaveCount(1);
  });

  test("applies quick guide templates for additional income patterns", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();

    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await expect(drawer).toBeVisible();

    await drawer.getByRole("button", { name: "簡単入力ガイド" }).click();
    await drawer.getByRole("button", { name: "入金" }).click();
    await drawer.getByRole("button", { name: "その他の入金" }).click();
    await drawer
      .getByRole("button", { name: "前受金として受け取った" })
      .click();

    await expect(drawer.getByLabel("摘要")).toHaveValue("前受金の入金");
    await expect(drawer.getByLabel("借方科目")).toContainText("普通預金");
    await expect(drawer.getByLabel("貸方科目")).toContainText("前受金");

    await drawer.getByLabel("借方金額").first().fill("120000");
    await drawer.getByLabel("貸方金額").last().fill("120000");
    await clickButton(page, "作成");

    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(page.getByText("前受金の入金")).toBeVisible();
    await expect(page.getByText("前受金").first()).toBeVisible();
  });

  test("puts personal taxes paid by card on 事業主貸 from the guide, not on an expense", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await drawer.getByRole("button", { name: "簡単入力ガイド" }).click();
    await drawer.getByRole("button", { name: "出金" }).click();
    await drawer.getByRole("button", { name: /請求書を受け取った/ }).click();
    await drawer
      .getByRole("button", { name: /所得税・住民税・国民健康保険/ })
      .click();

    await expect(drawer.getByLabel("借方科目")).toContainText("事業主貸");
    await expect(drawer.getByLabel("貸方科目")).toContainText("未払金");
  });

  test("records a payment received after withholding as three lines from the guide", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await drawer.getByRole("button", { name: "簡単入力ガイド" }).click();
    await drawer.getByRole("button", { name: "入金" }).click();
    await drawer
      .getByRole("button", { name: /入金待ちだった報酬が口座に振り込まれた/ })
      .click();
    await drawer
      .getByRole("button", { name: /源泉徴収されて振り込まれた/ })
      .click();

    await expect(drawer.getByLabel("摘要")).toHaveValue(
      "売掛金の回収 (源泉徴収あり)",
    );
    const debitAccounts = drawer.getByRole("button", { name: /^借方科目/ });
    await expect(debitAccounts.nth(0)).toContainText("普通預金");
    await expect(debitAccounts.nth(1)).toContainText("事業主貸");
    await drawer.getByLabel("借方金額").nth(0).fill("99790");
    await drawer.getByLabel("借方金額").nth(1).fill("10210");
    await drawer.getByLabel("貸方金額").nth(0).fill("110000");
    await clickButton(page, "作成");

    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(
      page.getByText("売掛金の回収 (源泉徴収あり)").first(),
    ).toBeVisible();
  });

  test("applies the closing-inventory template from the adjustment guide", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();

    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await drawer.getByRole("button", { name: "簡単入力ガイド" }).click();
    await drawer.getByRole("button", { name: /決算・その他/ }).click();
    await drawer.getByRole("button", { name: /しーくりくりしー/ }).click();
    await drawer
      .getByRole("button", { name: /期末に残った在庫を売上原価から除く/ })
      .click();

    await expect(drawer.getByLabel("摘要")).toHaveValue(
      "期末商品棚卸高への振替",
    );
    await expect(drawer.getByLabel("借方科目")).toContainText("棚卸資産");
    await expect(drawer.getByLabel("貸方科目")).toContainText("期末商品棚卸高");

    await drawer.getByLabel("借方金額").first().fill("25000");
    await drawer.getByLabel("貸方金額").last().fill("25000");
    await clickButton(page, "作成");

    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(page.getByText("期末商品棚卸高への振替")).toBeVisible();
  });

  test("asks before a template replaces the lines that were typed", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await drawer.getByLabel("借方金額").first().fill("3000");
    await drawer.getByRole("button", { name: "簡単入力ガイド" }).click();
    await drawer.getByRole("button", { name: /決算・その他/ }).click();
    await drawer.getByRole("button", { name: /しーくりくりしー/ }).click();
    const template = drawer.getByRole("button", {
      name: /期末に残った在庫を売上原価から除く/,
    });

    await template.click();
    const replace = page.getByRole("alertdialog", {
      name: "テンプレートの適用",
    });
    await expect(replace).toContainText("入力した行は消えます。");
    await replace.getByRole("button", { name: "キャンセル" }).click();
    await expect(replace).toHaveCount(0);
    await expect(drawer).toContainText("¥3,000");

    await template.click();
    await replace.getByRole("button", { name: "適用する" }).click();
    await expect(drawer.getByLabel("借方科目")).toContainText("棚卸資産");
    await expect(drawer.getByLabel("借方金額").first()).toHaveValue("");
  });

  test("edits an entry and the change is reflected in the list", async ({
    page,
  }) => {
    await createEntryViaDrawer(page, {
      description: "編集前の摘要",
      amount: "10000",
    });

    await page
      .getByRole("row", { name: /編集前の摘要/ })
      .first()
      .click();
    const drawer = page.getByRole("dialog", { name: "仕訳の編集" });
    await expect(drawer).toBeVisible();

    await drawer.getByLabel("摘要").fill("編集後の摘要");
    await clickButton(page, "保存");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });

    await expect(page.getByText("編集後の摘要")).toBeVisible();
    await expect(page.getByText("編集前の摘要")).not.toBeVisible();
  });

  test("validates a decimal business rate and keeps categories outside the list as custom ones, even when saved again", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();

    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await drawer.getByLabel("摘要").fill("任意区分と小数割合");
    await drawer.getByLabel("借方金額").first().fill("12000");
    await drawer.getByLabel("貸方金額").last().fill("12000");

    await setSuggestionValue(drawer, "事業割合 (%)", "abc");
    await clickButton(page, "作成");
    await expect(drawer).toContainText(
      "事業割合は 0、または 1 から 100 までの数 (小数は 2 桁まで) で入力してください",
    );

    await setSuggestionValue(drawer, "事業割合 (%)", "33.5");
    await setSuggestionValue(drawer, "税区分", "独自課税区分");
    await setSuggestionValue(drawer, "事業区分", "独自事業区分");
    await clickButton(page, "作成");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });

    await page
      .getByRole("row", { name: /任意区分と小数割合/ })
      .first()
      .click();
    const reopened = page.getByRole("dialog", { name: "仕訳の編集" });
    await expect(suggestionButton(reopened, "事業割合 (%)")).toHaveText("33.5");
    await expect(suggestionButton(reopened, "税区分")).toHaveText(
      "カスタム値(独自課税区分)",
    );
    await expect(suggestionButton(reopened, "事業区分")).toHaveText(
      "カスタム値(独自事業区分)",
    );
    await clickButton(page, "保存");
    await expect(reopened).not.toBeVisible({ timeout: 5_000 });
    await page
      .getByRole("row", { name: /任意区分と小数割合/ })
      .first()
      .click();
    await expect(suggestionButton(reopened, "税区分")).toHaveText(
      "カスタム値(独自課税区分)",
    );

    await suggestionButton(reopened, "事業区分").click();
    await reopened
      .getByRole("dialog", { name: "事業区分", exact: true })
      .getByRole("textbox")
      .fill("保存で確定する区分");
    await reopened.getByRole("button", { name: "保存", exact: true }).click();
    await expect(reopened).not.toBeVisible({ timeout: 5_000 });
    await page
      .getByRole("row", { name: /任意区分と小数割合/ })
      .first()
      .click();
    await expect(suggestionButton(reopened, "事業区分")).toHaveText(
      "カスタム値(保存で確定する区分)",
    );
  });

  test("takes the only category the typed text narrows to, by Enter or by saving, instead of keeping the text as a custom one", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await drawer.getByLabel("摘要").fill("区分を絞って選ぶ");
    await drawer.getByLabel("借方金額").first().fill("1000");
    await drawer.getByLabel("貸方金額").last().fill("1000");

    await suggestionButton(drawer, "税区分").click();
    const taxPopup = drawer.getByRole("dialog", {
      name: "税区分",
      exact: true,
    });
    await taxPopup.getByRole("textbox").fill("課税10");
    await expect(taxPopup).toContainText("確定すると「課税 10%」になります");
    await taxPopup.getByRole("textbox").press("Enter");
    await expect(suggestionButton(drawer, "税区分")).toHaveText("課税 10%");
    await suggestionButton(drawer, "事業区分").click();
    await drawer
      .getByRole("dialog", { name: "事業区分", exact: true })
      .getByRole("textbox")
      .fill("サービス");
    await drawer.getByRole("button", { name: "作成", exact: true }).click();
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });

    await page
      .getByRole("row", { name: /区分を絞って選ぶ/ })
      .first()
      .click();
    const reopened = page.getByRole("dialog", { name: "仕訳の編集" });
    await expect(suggestionButton(reopened, "税区分")).toHaveText("課税 10%");
    await expect(suggestionButton(reopened, "事業区分")).toHaveText(
      "第5種（サービス業等）",
    );
  });

  test("does not show a rounded balance for an amount it will not save", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });

    for (const amount of ["1.5", "-500"]) {
      await drawer.getByLabel("借方金額").first().fill(amount);
      await drawer.getByLabel("貸方金額").last().fill(amount);
      await expect(drawer).toContainText(
        "金額は 1 以上の整数で入力してください",
      );
      await expect(drawer).not.toContainText("貸借一致");
    }
    await drawer.getByLabel("借方金額").first().fill("1500");
    await drawer.getByLabel("貸方金額").last().fill("1500");
    await expect(drawer).toContainText("貸借一致 ¥1,500");
  });

  test("shows the checks one at a time with the count of the rest, and keeps the same room under the fields with or without them", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await page.setViewportSize({ width: 375, height: 667 });
    const fieldsHeight = () =>
      drawer.evaluate((element) => {
        const body = [...element.querySelectorAll<HTMLElement>("*")].find(
          (node) => getComputedStyle(node).overflowY === "auto",
        );
        if (body == null) return null;
        body.scrollTop = body.scrollHeight;
        return body.scrollHeight;
      });
    await drawer.getByLabel("借方金額").first().fill("1200");
    const heightWithoutChecks = await fieldsHeight();

    await setSuggestionValue(drawer, "事業割合 (%)", "abc");
    await clickButton(page, "作成");
    const checks = drawer.getByRole("alert");
    await expect(checks).toContainText(
      "事業割合は 0、または 1 から 100 までの数 (小数は 2 桁まで) で入力してください",
    );
    await expect(checks).toContainText("ほか 2 件");
    await expect(checks).not.toContainText("摘要を入力してください");
    expect(await fieldsHeight()).toBe(heightWithoutChecks);
    const lastField = (await suggestionButton(
      drawer,
      "事業区分",
    ).boundingBox())!;
    expect(lastField.y + lastField.height).toBeLessThanOrEqual(
      (await checks.boundingBox())!.y,
    );

    await setSuggestionValue(drawer, "事業割合 (%)", "100");
    await expect(checks).toContainText("摘要を入力してください");
    await expect(checks).toContainText("ほか 1 件");
    await drawer.getByLabel("摘要").fill("確かめの順");
    await expect(checks).toContainText(
      "借方金額と貸方金額の合計を一致させてください。",
    );
    await expect(checks).not.toContainText(/ほか \d+ 件/);
  });

  test("marks every field with a problem in red once 作成 is pressed, moves no field, and takes each mark away as its field is put right", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    const marked = drawer.locator('[aria-invalid="true"]');
    const fields = () => [
      drawer.getByRole("button", { name: /^日付 / }),
      drawer.getByRole("button", { name: /^借方科目 / }),
      drawer.getByRole("button", { name: /^貸方科目 / }),
      drawer.getByLabel("借方金額"),
      drawer.getByLabel("貸方金額"),
      drawer.getByLabel("摘要"),
      suggestionButton(drawer, "事業割合 (%)"),
    ];
    const boxes = async () => {
      const all = await Promise.all(
        fields().map((field) => field.boundingBox()),
      );
      const top = all[0]!.y;
      return all.map((box) => ({ ...box!, y: box!.y - top }));
    };
    const borderColor = (field: Locator) =>
      field.evaluate((element) => getComputedStyle(element).borderTopColor);
    await setSuggestionValue(drawer, "事業割合 (%)", "abc");
    await expect(marked).toHaveCount(0);
    const boxesBefore = await boxes();

    await clickButton(page, "作成");

    const [date, , , debitAmount, creditAmount, description, businessRate] =
      fields();
    for (const field of [
      debitAmount,
      creditAmount,
      description,
      businessRate,
    ]) {
      await expect(field!).toHaveAttribute("aria-invalid", "true");
      await expect.poll(() => borderColor(field!)).toBe(PROBLEM_BORDER_COLOR);
    }
    await expect(marked).toHaveCount(4);
    await expect.poll(() => borderColor(date!)).not.toBe(PROBLEM_BORDER_COLOR);
    expect(await boxes()).toEqual(boxesBefore);

    await description!.fill("印を消す");
    await expect(description!).not.toHaveAttribute("aria-invalid");
    await page.keyboard.press("Tab");
    await expect
      .poll(() => borderColor(description!))
      .not.toBe(PROBLEM_BORDER_COLOR);
    await expect(marked).toHaveCount(3);

    await debitAmount!.fill("1200");
    await expect(marked).toHaveCount(1);
    await setSuggestionValue(drawer, "事業割合 (%)", "50");
    await expect(marked).toHaveCount(0);
    expect(await boxes()).toEqual(boxesBefore);
  });

  test("keeps a business rate and a partner typed without pressing the check mark when the entry is created", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await drawer.getByLabel("摘要").fill("確定を押さずに入れた割合");
    await drawer.getByLabel("借方金額").first().fill("10000");
    await drawer.getByLabel("貸方金額").last().fill("10000");

    await suggestionButton(drawer, "事業割合 (%)").click();
    await drawer
      .getByRole("dialog", { name: "事業割合 (%)", exact: true })
      .getByRole("textbox")
      .fill("50");
    await suggestionButton(drawer, "取引先").click();
    await drawer
      .getByRole("dialog", { name: "取引先", exact: true })
      .getByRole("textbox")
      .fill("電力会社");
    await clickButton(page, "作成");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });

    await page
      .getByRole("row", { name: /確定を押さずに入れた割合/ })
      .first()
      .click();
    const reopened = page.getByRole("dialog", { name: "仕訳の編集" });
    await expect(suggestionButton(reopened, "事業割合 (%)")).toHaveText("50");
    await expect(suggestionButton(reopened, "取引先")).toHaveText("電力会社");
  });

  test("keeps a typed value when its window is left by the keyboard or closed with its own button, and drops it with Escape", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await drawer.getByLabel("摘要").fill("窓の閉じ方");
    await drawer.getByLabel("借方金額").first().fill("3000");
    await drawer.getByLabel("貸方金額").last().fill("3000");

    const partnerWindow = drawer.getByRole("dialog", {
      name: "取引先",
      exact: true,
    });
    await suggestionButton(drawer, "取引先").click();
    await partnerWindow.getByRole("textbox").fill("取り消す取引先");
    await page.keyboard.press("Escape");
    await expect(partnerWindow).not.toBeVisible();
    await expect(drawer).toBeVisible();
    await expect(suggestionButton(drawer, "取引先")).toHaveAttribute(
      "aria-label",
      "取引先 未選択",
    );

    await suggestionButton(drawer, "取引先").click();
    await expect(partnerWindow.getByRole("textbox")).toHaveValue("");
    await partnerWindow.getByRole("textbox").fill("ボタンで閉じた取引先");
    await suggestionButton(drawer, "取引先").click();
    await expect(partnerWindow).not.toBeVisible();
    await expect(suggestionButton(drawer, "取引先")).toHaveText(
      "ボタンで閉じた取引先",
    );

    await suggestionButton(drawer, "事業割合 (%)").click();
    await drawer
      .getByRole("dialog", { name: "事業割合 (%)", exact: true })
      .getByRole("textbox")
      .fill("30");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(suggestionButton(drawer, "事業割合 (%)")).toHaveText("30");
    await expect(
      drawer.getByRole("dialog", { name: "事業割合 (%)", exact: true }),
    ).not.toBeVisible();
    await expect(suggestionButton(drawer, "事業割合 (%)")).not.toBeFocused();

    await clickButton(page, "作成");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await page
      .getByRole("row", { name: /窓の閉じ方/ })
      .first()
      .click();
    const reopened = page.getByRole("dialog", { name: "仕訳の編集" });
    await expect(suggestionButton(reopened, "事業割合 (%)")).toHaveText("30");
    await expect(suggestionButton(reopened, "取引先")).toHaveText(
      "ボタンで閉じた取引先",
    );
  });

  test("keeps the values of an entry when its field windows are only looked at, filtered or emptied, and changes them only by what was chosen or typed as a value", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const createDrawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await createDrawer.getByLabel("摘要").fill("窓を眺めるだけ");
    await createDrawer.getByLabel("借方金額").first().fill("4000");
    await createDrawer.getByLabel("貸方金額").last().fill("4000");
    await setSuggestionValue(createDrawer, "事業割合 (%)", "50");
    await setSuggestionValue(createDrawer, "税区分", "課税 10%");
    await setSuggestionValue(createDrawer, "取引先", "電力会社");
    await clickButton(page, "作成");
    await expect(createDrawer).not.toBeVisible({ timeout: 5_000 });

    await page
      .getByRole("row", { name: /窓を眺めるだけ/ })
      .first()
      .click();
    const drawer = page.getByRole("dialog", { name: "仕訳の編集" });
    const windowOf = (label: string) =>
      drawer.getByRole("dialog", { name: label, exact: true });
    const description = drawer.getByLabel("摘要");

    await suggestionButton(drawer, "事業割合 (%)").click();
    const rateBox = windowOf("事業割合 (%)").getByRole("textbox");
    await expect(rateBox).toHaveValue("");
    await expect(
      windowOf("事業割合 (%)").getByRole("button", { name: "100" }),
    ).toBeVisible();
    await description.click();
    await expect(windowOf("事業割合 (%)")).not.toBeVisible();
    await expect(suggestionButton(drawer, "事業割合 (%)")).toHaveText("50");

    await suggestionButton(drawer, "事業割合 (%)").click();
    await rateBox.fill("5");
    await expect(suggestionButton(drawer, "事業割合 (%)")).toHaveText("5");
    await rateBox.fill("");
    await expect(suggestionButton(drawer, "事業割合 (%)")).toHaveText("50");
    await description.click();
    await expect(suggestionButton(drawer, "事業割合 (%)")).toHaveText("50");

    await suggestionButton(drawer, "税区分").click();
    const taxBox = windowOf("税区分").getByRole("textbox");
    await taxBox.fill("自由な区分");
    await expect(windowOf("税区分")).toContainText(
      "候補はありません。自由に入力してください。",
    );
    await expect(taxBox).toHaveAccessibleDescription(
      "まだ確定していません。✓ か Enter、または保存で確定します。",
    );
    await taxBox.fill("課税");
    await description.click();
    await expect(windowOf("税区分")).not.toBeVisible();
    await expect(suggestionButton(drawer, "税区分")).toHaveText("課税 10%");

    await suggestionButton(drawer, "税区分").click();
    await windowOf("税区分").getByRole("textbox").fill("非課税");
    await suggestionButton(drawer, "税区分").focus();
    await page.keyboard.press("Escape");
    await expect(windowOf("税区分")).not.toBeVisible();
    await expect(drawer).toBeVisible();
    await expect(suggestionButton(drawer, "税区分")).toHaveText("課税 10%");

    await suggestionButton(drawer, "取引先").click();
    await windowOf("取引先").getByRole("textbox").press("Enter");
    await expect(suggestionButton(drawer, "取引先")).toHaveText("電力会社");

    await suggestionButton(drawer, "税区分").click();
    await windowOf("税区分").getByRole("textbox").fill("対象外");
    await expect(suggestionButton(drawer, "税区分")).toHaveText("対象外");
    await page.keyboard.press("Escape");
    await expect(suggestionButton(drawer, "税区分")).toHaveText("課税 10%");
    await suggestionButton(drawer, "税区分").click();
    await windowOf("税区分")
      .getByRole("button", { name: "課税 10%", exact: true })
      .click();
    await suggestionButton(drawer, "税区分").click();
    await windowOf("税区分")
      .getByRole("button", { name: "非課税", exact: true })
      .click();
    await expect(suggestionButton(drawer, "税区分")).toHaveText("非課税");
    await suggestionButton(drawer, "税区分").click();
    await windowOf("税区分")
      .getByRole("button", { name: "課税 10%", exact: true })
      .click();
    await suggestionButton(drawer, "事業割合 (%)").click();
    await windowOf("事業割合 (%)")
      .getByRole("button", { name: "100", exact: true })
      .click();
    await suggestionButton(drawer, "事業割合 (%)").click();
    await windowOf("事業割合 (%)")
      .getByRole("button", { name: "50", exact: true })
      .click();
    await expect(suggestionButton(drawer, "事業割合 (%)")).toHaveText("50");

    await description.focus();
    await page.keyboard.press("Escape");
    await expect(drawer).not.toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);

    await page
      .getByRole("row", { name: /窓を眺めるだけ/ })
      .first()
      .click();
    await suggestionButton(drawer, "事業割合 (%)").click();
    await rateBox.fill("5");
    await suggestionButton(drawer, "事業割合 (%)").click();
    await expect(windowOf("事業割合 (%)")).not.toBeVisible();
    await expect(suggestionButton(drawer, "事業割合 (%)")).toHaveText("5");
    await description.focus();
    await page.keyboard.press("Escape");
    await page
      .getByRole("alertdialog", { name: "入力の破棄" })
      .getByRole("button", { name: "破棄する" })
      .click();
    await expect(drawer).not.toBeVisible();

    await page
      .getByRole("row", { name: /窓を眺めるだけ/ })
      .first()
      .click();
    await suggestionButton(drawer, "取引先").click();
    await windowOf("取引先")
      .getByRole("button", { name: "取引先なし" })
      .click();
    await expect(suggestionButton(drawer, "取引先")).toHaveAttribute(
      "aria-label",
      "取引先 未選択",
    );
    await suggestionButton(drawer, "税区分").click();
    await windowOf("税区分").getByRole("textbox").fill("非課税");
    await description.click();
    await expect(suggestionButton(drawer, "税区分")).toHaveText("非課税");
    await clickButton(page, "保存");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });

    await page
      .getByRole("row", { name: /窓を眺めるだけ/ })
      .first()
      .click();
    await expect(suggestionButton(drawer, "事業割合 (%)")).toHaveText("50");
    await expect(suggestionButton(drawer, "税区分")).toHaveText("非課税");
    await expect(suggestionButton(drawer, "取引先")).toHaveAttribute(
      "aria-label",
      "取引先 未選択",
    );
  });

  test("replaces an amount when the field is entered with Tab and typed over", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const createDrawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await createDrawer.getByLabel("摘要").fill("金額を打ち直す");
    await createDrawer.getByLabel("借方金額").first().fill("10000");
    await createDrawer.getByLabel("貸方金額").last().fill("10000");
    await clickButton(page, "作成");
    await expect(createDrawer).not.toBeVisible({ timeout: 5_000 });

    await page
      .getByRole("row", { name: /金額を打ち直す/ })
      .first()
      .click();
    const drawer = page.getByRole("dialog", { name: "仕訳の編集" });
    const debit = drawer.getByLabel("借方金額").first();
    const credit = drawer.getByLabel("貸方金額").first();
    await expect(debit).toHaveValue("10,000");
    for (const amount of [debit, credit]) {
      for (let presses = 0; presses < 40; presses += 1) {
        if (await amount.evaluate((field) => field === document.activeElement))
          break;
        await page.keyboard.press("Tab");
      }
      await expect(amount).toBeFocused();
      await page.keyboard.type("12000");
    }
    await page.keyboard.press("Tab");
    await expect(debit).toHaveValue("12,000");
    await expect(credit).toHaveValue("12,000");

    await drawer.getByLabel("摘要").click();
    await debit.click();
    await expect(debit).toHaveValue("12,000");
    await moveCaretTo(page, debit, 2);
    await page.keyboard.type("9");
    await expect(debit).toHaveValue("129,000");
    await page.keyboard.type("8");
    await expect(debit).toHaveValue("1298,000");
    await page.keyboard.press("Escape");
    const discard = page.getByRole("alertdialog", { name: "入力の破棄" });
    await discard.getByRole("button", { name: "キャンセル" }).click();
    await expect(debit).toBeFocused();
    await moveCaretTo(page, debit, "end");
    await page.keyboard.type("7");
    await expect(debit).toHaveValue("1,298,0007");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("12000");
    await page.keyboard.press("Tab");
    await expect(debit).toHaveValue("12,000");

    await drawer.getByLabel("摘要").click();
    const amountBox = (await debit.boundingBox())!;
    for (const fromRight of [14, 30, 44]) {
      await drawer.getByLabel("摘要").click();
      await page.mouse.dblclick(
        amountBox.x + amountBox.width - fromRight,
        amountBox.y + amountBox.height / 2,
      );
      await page.keyboard.type("12000");
      await expect(debit).toHaveValue("12000");
    }
    await page.keyboard.press("Tab");
    await expect(debit).toHaveValue("12,000");

    await page.keyboard.press("Shift+Tab");
    await expect(debit).toBeFocused();
    await page.keyboard.type("9");
    await expect(debit).toHaveValue("9");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(debit).toHaveValue("12,000");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(debit).toHaveValue("9");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(debit).toHaveValue("12,000");
    await moveCaretTo(page, debit, "end");
    await page.keyboard.type("5");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(debit).toHaveValue("12,000");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(debit).toHaveValue("12,0005");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("3");
    await expect(debit).toHaveValue("3");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("12000");
    await page.keyboard.press("Tab");
    await expect(debit).toHaveValue("12,000");
    await clickButton(page, "保存");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await expect(
      page.getByRole("row", { name: /金額を打ち直す/ }).first(),
    ).toContainText("12,000");

    await page
      .getByRole("row", { name: /金額を打ち直す/ })
      .first()
      .click();
    await expect(debit).toHaveValue("12,000");
    await debit.focus();
    await page.keyboard.press("End");
    await page.keyboard.type("5");
    await page.keyboard.press("Backspace");
    await expect(debit).toHaveValue("12,000");
    await page.keyboard.press("Escape");
    await expect(drawer).not.toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  });

  test("closes the account window when the keyboard leaves it in either direction", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    const picker = page.getByRole("dialog", { name: "勘定科目を選択" });
    const debitAccount = drawer
      .getByRole("button", { name: /^借方科目/ })
      .first();

    await debitAccount.click();
    await expect(picker).toBeVisible();
    await expect(picker.getByPlaceholder("勘定科目を検索")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(debitAccount).toBeFocused();
    await expect(picker).toBeVisible();
    await page.keyboard.press("Shift+Tab");
    await expect(picker).toHaveCount(0);
    await expect(drawer).toBeVisible();

    await debitAccount.click();
    await expect(picker).toBeVisible();
    for (let presses = 0; presses < 400; presses += 1) {
      if ((await picker.count()) === 0) break;
      await page.keyboard.press("Tab");
    }
    await expect(picker).toHaveCount(0);
    await expect(drawer).toBeVisible();
  });

  test("picks the account left alone in the search with Enter, and leaves a search with more accounts open", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    const picker = page.getByRole("dialog", { name: "勘定科目を選択" });
    const debitAccount = drawer
      .getByRole("button", { name: /^借方科目/ })
      .first();
    await debitAccount.click();
    const search = picker.getByPlaceholder("勘定科目を検索");

    await search.fill("事業主");
    await search.press("Enter");
    await expect(picker).toBeVisible();

    await search.fill("雑収");
    await search.press("Enter");
    await expect(picker).toHaveCount(0);
    await expect(debitAccount).toContainText("雑収入");
  });

  test("creates an entry whose sides have different numbers of lines", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await drawer.getByLabel("摘要").fill("2 行と 1 行の仕訳");
    await drawer.getByLabel("借方金額").first().fill("8979");
    await drawer.getByLabel("貸方金額").first().fill("10000");
    await drawer.getByRole("button", { name: "行を追加" }).click();
    await drawer.getByLabel("借方金額").nth(1).fill("1021");

    await clickButton(page, "作成");
    await expect(drawer).not.toBeVisible({ timeout: 5_000 });
    await page
      .getByRole("row", { name: /2 行と 1 行の仕訳/ })
      .first()
      .click();
    const reopened = page.getByRole("dialog", { name: "仕訳の編集" });
    await expect(reopened.getByLabel("借方金額").nth(0)).toHaveValue("8,979");
    await expect(reopened.getByLabel("借方金額").nth(1)).toHaveValue("1,021");
    await expect(reopened.getByLabel("貸方金額").first()).toHaveValue("10,000");
  });

  test("deletes an entry and it disappears from the list", async ({ page }) => {
    await createEntryViaDrawer(page, {
      description: "削除対象の仕訳",
      amount: "3000",
    });

    await expect(page.getByText("削除対象の仕訳")).toBeVisible();

    await page
      .getByRole("row", { name: /削除対象の仕訳/ })
      .first()
      .click();
    const drawer = page.getByRole("dialog", { name: "仕訳の編集" });
    await expect(drawer).toBeVisible();

    await drawer.getByRole("button", { name: "削除", exact: true }).click();
    const confirmDialog = page.getByRole("alertdialog", { name: "仕訳の削除" });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "削除する" }).click();

    await expect(page.getByText("削除対象の仕訳")).not.toBeVisible({
      timeout: 5_000,
    });
    await expect(page.getByRole("table", { name: "仕訳" })).toBeFocused();
  });

  test("opens a window focused on itself and returns focus to the sheet after deleting from it", async ({
    page,
  }) => {
    await createEntryViaDrawer(page, {
      description: "シートから消す仕訳",
      amount: "3000",
    });
    await openJournalSheet(page);
    await page
      .getByRole("row", { name: /シートから消す仕訳/ })
      .first()
      .click();
    const drawer = page.getByRole("dialog", { name: "仕訳の編集" });
    await expect(drawer).toBeFocused();

    await drawer.getByRole("button", { name: "削除", exact: true }).click();
    await page
      .getByRole("alertdialog", { name: "仕訳の削除" })
      .getByRole("button", { name: "削除する" })
      .click();

    await expect(page.getByText("シートから消す仕訳")).not.toBeVisible({
      timeout: 5_000,
    });
    await expect(
      page.getByRole("table", { name: "仕訳のシート" }),
    ).toBeFocused();
  });

  test("asks before going back drops a half-typed entry, and closes an empty window without leaving", async ({
    page,
  }) => {
    const entriesUrl = page.url();
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await expect(drawer).toBeVisible();
    await page.goBack();
    await expect(drawer).not.toBeVisible();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    expect(page.url()).toBe(entriesUrl);

    await page.getByRole("button", { name: "追加" }).click();
    await drawer.getByLabel("摘要").fill("戻るで消したくない仕訳");
    await page.goBack();
    const discard = page.getByRole("alertdialog", { name: "入力の破棄" });
    await expect(discard).toBeVisible();
    await discard.getByRole("button", { name: "キャンセル" }).click();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByLabel("摘要")).toHaveValue(
      "戻るで消したくない仕訳",
    );
    expect(page.url()).toBe(entriesUrl);

    await page.goBack();
    await expect(discard).toBeVisible();
    await discard.getByRole("button", { name: "破棄する" }).click();
    await expect(drawer).not.toBeVisible();
    expect(page.url()).toBe(entriesUrl);

    await page.getByRole("button", { name: "追加" }).click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "閉じる" }).click();
    await expect(drawer).not.toBeVisible();
    await page.goBack();
    await expect(page).not.toHaveURL(/\/entries\/?/);
  });

  test("asks before × or キャンセル throws away what was typed", async ({
    page,
  }) => {
    await page.getByRole("button", { name: "追加" }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
    await drawer.getByLabel("摘要").fill("閉じるで消したくない仕訳");
    const discard = page.getByRole("alertdialog", { name: "入力の破棄" });

    await drawer.getByRole("button", { name: "閉じる" }).click();
    await expect(discard).toBeVisible();
    await discard.getByRole("button", { name: "キャンセル" }).click();
    await expect(drawer.getByLabel("摘要")).toHaveValue(
      "閉じるで消したくない仕訳",
    );

    await drawer.getByRole("button", { name: "キャンセル" }).click();
    await expect(discard).toBeVisible();
    await discard.getByRole("button", { name: "破棄する" }).click();
    await expect(drawer).not.toBeVisible();
  });

  test("keeps focus and Escape within the topmost dialog", async ({ page }) => {
    await createEntryViaDrawer(page, {
      description: "モーダル操作対象",
      amount: "3000",
    });
    await page.getByRole("row", { name: /モーダル操作対象/ }).click();
    const drawer = page.getByRole("dialog", { name: "仕訳の編集" });
    const dateButton = drawer.getByRole("button", { name: "日付" });

    await dateButton.click();
    const dateDialog = page.getByRole("dialog", { name: "日付を選択" });
    await expect(dateDialog).toBeVisible();
    await expect(
      dateDialog.getByRole("button", { name: "キャンセル" }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dateDialog).not.toBeVisible();
    await expect(drawer).toBeVisible();
    await expect(dateButton).toBeFocused();

    await dateButton.click();
    await expect(dateDialog).toBeVisible();
    const dialogBox = (await dateDialog.boundingBox())!;
    await page.mouse.click(
      dialogBox.x + dialogBox.width / 2,
      dialogBox.y + dialogBox.height + 12,
    );
    await expect(dateDialog).not.toBeVisible();
    await expect(dateButton).toBeFocused();

    const deleteButton = drawer.getByRole("button", {
      name: "削除",
      exact: true,
    });
    await deleteButton.click();
    const deleteDialog = page.getByRole("alertdialog", {
      name: "仕訳の削除",
    });
    const cancelButton = deleteDialog.getByRole("button", {
      name: "キャンセル",
    });
    const confirmButton = deleteDialog.getByRole("button", {
      name: "削除する",
    });
    await expect(cancelButton).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(confirmButton).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(cancelButton).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(deleteDialog).not.toBeVisible();
    await expect(drawer).toBeVisible();
    await expect(deleteButton).toBeFocused();
  });

  test("moves between the items of a menu with the arrow keys, Home and End", async ({
    page,
  }) => {
    const sideMenuButton = page.getByRole("button", { name: "メニューを開く" });
    if (await sideMenuButton.isVisible()) await sideMenuButton.click();
    const fiscalPeriodButton = page.getByRole("button", {
      name: /仕訳CRUD検証/,
    });
    await fiscalPeriodButton.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    const items = menu.locator('[role="menuitem"], [role="menuitemradio"]');
    expect(await items.count()).toBeGreaterThan(2);

    await expect(items.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(items.last()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(items.last()).toBeFocused();
    await page.keyboard.press("Home");
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(fiscalPeriodButton).toBeFocused();
  });

  test("restores focus when shell menus close with Escape", async ({
    page,
  }) => {
    const sideMenuButton = page.getByRole("button", { name: "メニューを開く" });
    if (await sideMenuButton.isVisible()) await sideMenuButton.click();
    const fiscalPeriodButton = page.getByRole("button", {
      name: /仕訳CRUD検証/,
    });
    await fiscalPeriodButton.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(fiscalPeriodButton).toHaveAttribute("aria-expanded", "false");
    await expect(fiscalPeriodButton).toBeFocused();

    const accountButton = page.getByRole("button", {
      name: "アカウントメニュー",
    });
    await accountButton.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(accountButton).toHaveAttribute("aria-expanded", "false");
    await expect(accountButton).toBeFocused();
  });
});

async function createEntryViaDrawer(
  page: Page,
  opts: {
    description: string;
    amount: string;
  },
) {
  await page.getByRole("button", { name: "追加" }).click();
  const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
  await expect(drawer).toBeVisible();

  await drawer.getByLabel("摘要").fill(opts.description);
  await drawer.getByLabel("借方金額").first().fill(opts.amount);
  await drawer.getByLabel("貸方金額").last().fill(opts.amount);

  await clickButton(page, "作成");
  await expect(drawer).not.toBeVisible({ timeout: 5_000 });
}

function suggestionButton(drawer: Locator, label: string) {
  return drawer.getByRole("button", {
    name: new RegExp(`^${label.replace(/[()%]/g, "\\$&")} `),
  });
}

async function setSuggestionValue(
  drawer: Locator,
  label: string,
  value: string,
) {
  await suggestionButton(drawer, label).click();
  const popup = drawer.getByRole("dialog", { name: label, exact: true });
  await popup.getByRole("textbox").fill(value);
  await popup.getByRole("button", { name: "この値で確定" }).click();
}

async function moveCaretTo(page: Page, field: Locator, offset: number | "end") {
  const length = (await field.inputValue()).length;
  for (let press = 0; press <= length; press += 1) {
    await page.keyboard.press("ArrowLeft");
  }
  const steps = offset === "end" ? length : offset;
  for (let press = 0; press < steps; press += 1) {
    await page.keyboard.press("ArrowRight");
  }
}
