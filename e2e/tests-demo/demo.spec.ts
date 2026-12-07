import { test, expect } from "@playwright/test";
import {
  buildDemoEntries,
  demoFixedAssetItems,
} from "../../packages/bundle-demo/demo/demo-content";
import { clickButton, expectStep, readBackedUpPeriods } from "../helpers";

test("lets entries and the opening BS be changed, and goes back to the sample on reload", async ({
  page,
}) => {
  const errors: string[] = [];
  const writes: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (!["GET", "HEAD"].includes(request.method())) writes.push(request.url());
  });
  await page.goto("/");
  await expectStep(page, "日々の仕訳");
  await expect(
    page.getByRole("button", { name: "仮締めを実行" }),
  ).toBeEnabled();
  await expect(page.getByRole("note")).toContainText(
    "再読み込みするとサンプルデータに戻ります。",
  );

  await page.getByRole("button", { name: /^手順 \d+ 期首のBSを入力 / }).click();
  await expect(
    page.getByRole("region", { name: "資産の部", exact: true }),
  ).toContainText("4,280,964");
  await page.getByRole("button", { name: "編集する", exact: true }).click();
  for (const [account, value] of [
    ["現金", "330000"],
    ["元入金", "3522964"],
  ] as const) {
    const amount = page.getByLabel(`${account} 金額`, { exact: true });
    await amount.click();
    await amount.press("ControlOrMeta+A");
    await amount.pressSequentially(value);
    await expect(amount).toHaveValue(value);
  }
  await clickButton(page, "上書き保存");
  await expectStep(page, "日々の仕訳");
  await page.getByRole("button", { name: /^手順 \d+ 期首のBSを入力 / }).click();
  await expect(
    page.getByRole("region", { name: "資産の部", exact: true }),
  ).toContainText("4,290,964");

  await page.getByRole("link", { name: "仕訳", exact: true }).click();
  await page.getByRole("button", { name: "追加", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "仕訳の新規作成" });
  await drawer.getByLabel("摘要").fill("デモ版の入力テスト");
  await drawer.getByLabel("借方金額").first().fill("1000");
  await drawer.getByLabel("貸方金額").last().fill("1000");
  await clickButton(page, "作成");
  await expect(drawer).not.toBeVisible();
  await expect(page.getByText("デモ版の入力テスト")).toBeVisible();
  await page.reload();
  await expect(page.getByText("秋キャンペーン制作 - B商店")).toBeVisible();
  await expect(page.getByText("デモ版の入力テスト")).toHaveCount(0);
  await page.getByRole("link", { name: "手順", exact: true }).click();
  await expectStep(page, "日々の仕訳");
  await page.getByRole("button", { name: /^手順 \d+ 期首のBSを入力 / }).click();
  await expect(
    page.getByRole("region", { name: "資産の部", exact: true }),
  ).toContainText("4,280,964");
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("lets the closing and the carryover to the next period be tried on the sample", async ({
  page,
}) => {
  await page.goto("/");
  await expectStep(page, "日々の仕訳");
  await clickButton(page, "仮締めを実行");
  await clickButton(page, "実行する");
  await clickButton(page, "終わる前に仮締めする");
  await clickButton(page, "次の手順へ");
  await expectStep(page, "本締め");
  await clickButton(page, "本締めを実行");
  await clickButton(page, "実行する");
  await clickButton(page, "終わる前に本締めする");
  await expect(page.getByText("財務諸表の概要")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("link", { name: "手順", exact: true }).click();
  await expectStep(page, "書類を受け取る");
  await clickButton(page, "すべて受け取りました");
  await expectStep(page, "次の期間へ");
  await clickButton(page, "次の期間を作成");
  await expectStep(page, "期間を開始");
  await expect(page.getByRole("textbox").first()).toHaveValue("2027年分");

  await page
    .getByRole("complementary")
    .getByRole("button", { name: /2027年分/ })
    .click();
  await page.getByRole("menuitemradio", { name: /デモ期間2026年分/ }).click();
  await expectStep(page, "次の期間へ");
  await expect(page.getByText("作成済みです")).toBeVisible();
  await expect(page.getByText(/日付が重なっています/)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "次の期間を作成" }),
  ).toHaveCount(0);
  await clickButton(page, "次の期間を開く");
  await expectStep(page, "期間を開始");
  await expect(page.getByRole("textbox").first()).toHaveValue("2027年分");
  await page.reload();
  await page.getByRole("link", { name: "手順", exact: true }).click();
  await expectStep(page, "日々の仕訳");
});

test("keeps the accounts and amounts of the opening BS from overlapping at narrow widths and at the sidebar breakpoint", async ({
  page,
}) => {
  await page.goto("/steps/opening-bs");
  await expect(
    page.getByRole("region", { name: "資産の部", exact: true }),
  ).toBeVisible();
  for (const width of [320, 390, 640, 641, 768, 800, 880, 900, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const violations = await page
      .locator(".bk-opening-bs-row")
      .evaluateAll((rows) =>
        rows.flatMap((row) => {
          const rect = row.getBoundingClientRect();
          if (!rect.height) return [];
          const label = row.children[0]!.getBoundingClientRect();
          const amount = row.children[1]!.getBoundingClientRect();
          const problems = [];
          if (label.right > amount.left) problems.push("科目と金額が重なる");
          if (amount.right > rect.right || label.left < rect.left)
            problems.push("表からはみ出す");
          for (const child of row.querySelectorAll("div, span")) {
            if (child.scrollWidth > child.clientWidth + 1)
              problems.push(`文字が切れる: ${child.textContent}`);
          }
          return problems;
        }),
      );
    expect(violations, `viewport ${width}`).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
});

test("does not warn about losing data on the install screen, as the demo keeps no data", async ({
  page,
}) => {
  await page.goto("/install");
  await expect(
    page.getByRole("heading", { name: "オープン会計をインストール" }),
  ).toBeVisible();
  await expect(
    page.getByText("ブラウザが帳簿のデータを消すことがある", {
      exact: false,
    }),
  ).toHaveCount(0);
  await expect(
    page.getByText("ブラウザで使っていた帳簿を移すとき"),
  ).toHaveCount(0);
});

test("serves the favicon and the icons for the app and the home screen", async ({
  page,
  request,
}) => {
  await page.goto("/");
  const icon = page.locator('img[src="/images/openkk-icon.png"]');
  await expect(icon).toBeVisible();
  await expect
    .poll(() =>
      icon.evaluate((element: HTMLImageElement) => element.naturalWidth),
    )
    .toBeGreaterThan(0);
  const svgUrl = await page
    .locator('link[rel="icon"][type="image/svg+xml"]')
    .first()
    .getAttribute("href");
  const svg = await request.get(svgUrl!);
  expect(svg.ok()).toBe(true);
  expect(await svg.text()).toMatch(/^<svg /);
  const favicon = await request.get("/favicon.ico");
  const faviconHeader = (await favicon.body()).subarray(0, 4);
  expect([...faviconHeader]).toEqual([0, 0, 1, 0]);
  const manifest = await (await request.get("/manifest.json")).json();
  for (const { src } of manifest.icons)
    expect((await request.get(src)).ok()).toBe(true);
});

test("backs up the current period from the period menu at any time", async ({
  page,
}) => {
  await page.goto("/");
  await expectStep(page, "日々の仕訳");
  await expect(
    page
      .getByRole("complementary")
      .getByRole("button", { name: "バックアップ", exact: true }),
  ).toHaveCount(0);

  await page
    .getByRole("button", { name: /デモ期間2026年分/ })
    .first()
    .click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "バックアップ" }).click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toBe("デモ期間2026年分.openkk");
  await expect(
    page.getByRole("status").filter({
      hasText:
        "バックアップをダウンロードしました。ファイルが保存されたか、ブラウザのダウンロードの一覧で確かめてください",
    }),
  ).toBeVisible();
  const [backup, ...others] = await readBackedUpPeriods(
    (await download.path())!,
  );
  expect(others).toEqual([]);
  expect(backup?.name).toBe("デモ期間2026年分");
  expect(backup?.entryCount).toBe(buildDemoEntries().length);
  expect(backup?.fixedAssets.map((asset) => asset.name).sort()).toEqual(
    demoFixedAssetItems.map((asset) => asset.name).sort(),
  );
});

test("closes the menu at phone width when the page already shown is chosen in it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/entries");
  await expect(page).toHaveURL(/\/entries\/$/);
  const openMenu = page.getByRole("button", { name: "メニューを開く" });
  const menu = page.getByRole("dialog", { name: "ナビゲーションメニュー" });

  await openMenu.click();
  await expect(menu).toBeVisible();
  await menu.getByRole("link", { name: "仕訳", exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect(page).toHaveURL(/\/entries\/$/);
});
